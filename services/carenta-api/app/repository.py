"""In-memory data repository for CARENTA API, partitioned per Student Identity.

Architecture Note:
    Phase 1 per-`user_id` in-memory store mirroring #42's `owner_id` isolation
    invariants (per-owner idempotency keys, one active goal per owner, isolated
    budget parameters and transactions) behind a clean repository seam until live
    Supabase Postgres persistence replaces the in-memory backend.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field, replace
import datetime as dt
import threading
import uuid
from typing import Callable, Optional, TypeVar

from app.budget import (
    calculate_budget_recovery,
    calculate_goal_projection,
    calculate_safe_to_spend,
)
from app.habits import DISMISSAL_DAYS, HISTORY_DAYS, HabitKey, HabitSuggestion, detect_habit
from app.media import MediaKind
from app.validation import (
    FinancialInputError,
    LargeAmount,
    check_ledger_totals,
    check_transaction_date,
    format_vnd,
    large_amount,
)
from app.schemas import (
    BudgetSummaryResponse,
    GoalCreate,
    GoalResponse,
    GoalUpdate,
    SavingsMovementResponse,
    TransactionCreate,
    TransactionResponse,
)

# Standard timezone for CARENTA (Asia/Ho_Chi_Minh, UTC+7)
LOCAL_TZ = dt.timezone(dt.timedelta(hours=7))


def get_current_date() -> dt.date:
    """Return the current local calendar date in Asia/Ho_Chi_Minh."""
    return dt.datetime.now(LOCAL_TZ).date()


def _payday_in(year: int, month: int, payday: int) -> dt.date:
    """The payday of one month; a month without that day pays on its last day."""
    return dt.date(year, month, min(payday, calendar.monthrange(year, month)[1]))


def calculate_days_remaining(ref_date: dt.date, payday: int = 1) -> int:
    """Days left in the financial month, ref_date included. It ends the day before the next payday."""
    next_payday = _payday_in(ref_date.year, ref_date.month, payday)
    if next_payday <= ref_date:
        year, month = (ref_date.year + 1, 1) if ref_date.month == 12 else (ref_date.year, ref_date.month + 1)
        next_payday = _payday_in(year, month, payday)
    return (next_payday - ref_date).days


class IdempotencyConflictError(Exception):
    """Raised when an idempotency key is reused with a different payload."""
    pass


class DeletedIdempotencyKeyError(Exception):
    """Raised when an idempotency key belongs to an already-deleted transaction."""
    pass


class ActiveGoalExistsError(Exception):
    """Raised when creating a goal while one is already active."""
    pass


class InsufficientSavingsError(Exception):
    """Raised when a withdrawal is larger than the savings of the active goal."""

    def __init__(self, available: int) -> None:
        super().__init__("The withdrawal is larger than the current savings")
        self.available = available


class MediaLinkError(Exception):
    """Raised when capture media cannot be linked to an expense; nothing is written."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class LargeAmountConfirmationRequired(FinancialInputError):
    """MU01: an abnormally large entry needs ``confirm_large_amount: true``."""

    def __init__(self, hit: LargeAmount) -> None:
        label = "expense" if hit.kind == "expense" else "income"
        super().__init__(
            "LARGE_AMOUNT_CONFIRMATION_REQUIRED",
            f"This {label} of {format_vnd(hit.amount)} is at or above the "
            f"{format_vnd(hit.threshold)} check. Confirm it to record it.",
        )
        self.hit = hit


@dataclass(frozen=True)
class MediaRecord:
    """Stored capture media metadata (mirrors ``public.capture_media``)."""

    id: str
    owner_id: str
    kind: MediaKind
    mime_type: str
    size_bytes: int
    sha256: str
    storage_path: str
    created_at: dt.datetime
    expires_at: Optional[dt.datetime]
    width: Optional[int] = None
    height: Optional[int] = None
    duration_ms: Optional[int] = None
    transaction_id: Optional[str] = None
    linked_at: Optional[dt.datetime] = None
    purged_at: Optional[dt.datetime] = None


@dataclass
class _OwnerLedger:
    transactions: dict[str, dict] = field(default_factory=dict)
    idempotency_map: dict[str, str] = field(default_factory=dict)  # idempotency_key -> transaction_id
    goals: dict[str, dict] = field(default_factory=dict)
    active_goal_id: Optional[str] = None
    opening_balance: int = 0
    unpaid_commitments: int = 0
    savings_reserved: int = 0
    payday: int = 1
    savings_movements: list[dict] = field(default_factory=list)
    habit_dismissed_until: dict[HabitKey, dt.date] = field(default_factory=dict)
    habit_confirmations: dict[str, str] = field(default_factory=dict)
    habit_handled_on: dt.date | None = None
    revision: int = 0
    deleted_idempotency_keys: dict[str, dict] = field(default_factory=dict)
    media: dict[str, MediaRecord] = field(default_factory=dict)


def _require_owner_id(user_id: str) -> str:
    cleaned = user_id.strip() if isinstance(user_id, str) else ""
    if not cleaned:
        raise ValueError("user_id must be a non-empty string")
    return cleaned


_T = TypeVar("_T")


class InMemoryRepository:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._ledgers: dict[str, _OwnerLedger] = {}

    def _get_or_create_ledger(self, owner_id: str) -> _OwnerLedger:
        ledger = self._ledgers.get(owner_id)
        if ledger is None:
            ledger = _OwnerLedger()
            self._ledgers[owner_id] = ledger
        return ledger

    def _active_goal_record(
        self, owner_id: str
    ) -> tuple[Optional[_OwnerLedger], Optional[dict]]:
        ledger = self._ledgers.get(owner_id)
        if ledger is None or not ledger.active_goal_id:
            return ledger, None
        return ledger, ledger.goals.get(ledger.active_goal_id)

    def reset(self) -> None:
        """Clear all stored data (useful for test isolation)."""
        with self._lock:
            self._ledgers.clear()

    def get_ledger_revision(self, user_id: str) -> int:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            return ledger.revision if ledger is not None else 0

    def list_owner_ids(self) -> list[str]:
        with self._lock:
            return sorted(self._ledgers.keys())

    def configure_budget(
        self,
        user_id: str,
        opening_balance: int | None = None,
        unpaid_commitments: int | None = None,
        savings_reserved: int | None = None,
        payday: int | None = None,
    ) -> None:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            changed = False
            if opening_balance is not None:
                ledger.opening_balance = opening_balance
                changed = True
            if unpaid_commitments is not None:
                ledger.unpaid_commitments = unpaid_commitments
                changed = True
            if savings_reserved is not None:
                ledger.savings_reserved = savings_reserved
                changed = True
            if payday is not None:
                ledger.payday = payday
                changed = True
            if changed:
                ledger.revision += 1

    # --- Transactions ---

    @staticmethod
    def _check_new_transaction(ledger: _OwnerLedger, data: TransactionCreate, today: dt.date) -> None:
        """#56 boundary guards; run only for new entries, after the idempotency lookup.

        Hard rejections come first, so a student is never asked to confirm an
        entry (MU01) that would then be refused anyway.
        """
        check_transaction_date(data.date, today)
        total_income = sum(t["amount"] for t in ledger.transactions.values() if t["kind"] == "income")
        total_expense = sum(t["amount"] for t in ledger.transactions.values() if t["kind"] == "expense")
        if data.kind == "income":
            total_income += data.amount
        else:
            total_expense += data.amount
        check_ledger_totals(total_income, total_expense)
        hit = large_amount(data.kind, data.amount)
        if hit is not None and not data.confirm_large_amount:
            raise LargeAmountConfirmationRequired(hit)

    def create_transaction(
        self, user_id: str, data: TransactionCreate, today: Optional[dt.date] = None
    ) -> TransactionResponse:
        tx, _ = self.create_transaction_and_run(user_id, data, lambda _tx: None, today=today)
        return tx

    def create_transaction_and_run(
        self,
        user_id: str,
        data: TransactionCreate,
        callback: Callable[[TransactionResponse], _T],
        today: Optional[dt.date] = None,
    ) -> tuple[TransactionResponse, _T]:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            snapshot, _ = self._create_transaction_locked(ledger, data, today or get_current_date())
            tx = TransactionResponse(**snapshot)
            result = callback(tx)
        return tx, result

    @staticmethod
    def _existing_for_key(ledger: _OwnerLedger, data: TransactionCreate) -> Optional[dict]:
        """Return the active transaction stored for this idempotency key, or raise if deleted/conflicting."""
        existing_id = ledger.idempotency_map.get(data.idempotency_key)
        is_deleted = False
        if existing_id is not None:
            record = ledger.transactions.get(existing_id)
        else:
            record = ledger.deleted_idempotency_keys.get(data.idempotency_key)
            is_deleted = record is not None
        if record is None:
            return None
        # Plan §9: A retry with mismatched payload must return a conflict
        if (
            record["amount"] != data.amount
            or record["kind"] != data.kind
            or record["category"] != data.category
            or record["date"] != data.date
            or record["note"] != data.note
        ):
            raise IdempotencyConflictError(
                "Idempotency key conflict: payload does not match the original transaction"
            )
        if is_deleted:
            raise DeletedIdempotencyKeyError(
                "Transaction for this idempotency key was already deleted"
            )
        return record

    def _create_transaction_locked(
        self, ledger: _OwnerLedger, data: TransactionCreate, today: dt.date
    ) -> tuple[dict, bool]:
        """Insert under the caller's lock; returns (snapshot, created)."""
        existing = self._existing_for_key(ledger, data)
        if existing is not None:
            return dict(existing), False

        # #56 guards run only for new entries, after the idempotency lookup, so a
        # retry of an already recorded transaction is still idempotent.
        self._check_new_transaction(ledger, data, today)

        tx_id = str(uuid.uuid4())
        now = dt.datetime.now(dt.timezone.utc)
        record = {
            "id": tx_id,
            "amount": data.amount,
            "kind": data.kind,
            "category": data.category,
            "date": data.date,
            "note": data.note,
            "is_fixed": data.is_fixed,
            "idempotency_key": data.idempotency_key,
            "created_at": now,
        }
        if data.is_fixed and data.kind == "expense":
            # The bill was protected until now. Both change together, so it is never counted twice.
            ledger.unpaid_commitments -= min(data.amount, ledger.unpaid_commitments)
        ledger.transactions[tx_id] = record
        ledger.idempotency_map[data.idempotency_key] = tx_id
        ledger.revision += 1
        return dict(record), True

    def mirror_transaction(self, user_id: str, tx: TransactionResponse) -> None:
        """Best-effort mirror of an externally committed transaction into the in-memory ledger."""
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            if tx.id in ledger.transactions:
                return
            ledger.transactions[tx.id] = {
                "id": tx.id,
                "amount": tx.amount,
                "kind": tx.kind,
                "category": tx.category,
                "date": tx.date,
                "note": tx.note,
                "is_fixed": tx.is_fixed,
                "idempotency_key": tx.idempotency_key,
                "created_at": tx.created_at,
            }
            ledger.idempotency_map[tx.idempotency_key] = tx.id
            ledger.revision += 1

    # --- Capture media (#52) ---

    def register_media(self, record: MediaRecord) -> MediaRecord:
        owner_id = _require_owner_id(record.owner_id)
        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            if record.id in ledger.media:
                raise ValueError("Duplicate media id")
            ledger.media[record.id] = record
        return record

    def get_media(self, user_id: str, media_id: str) -> Optional[MediaRecord]:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            return ledger.media.get(media_id) if ledger else None

    def create_expense_with_media(
        self,
        user_id: str,
        data: TransactionCreate,
        media_ids: list[str],
        now: Optional[dt.datetime] = None,
    ) -> TransactionResponse:
        """Atomically record a confirmed expense and link its receipt/voice media.

        Mirrors ``public.confirm_expense_with_media``: every media item must belong
        to the caller, be unlinked, unexpired and not purged, or nothing is written.
        A retry with the same idempotency key, payload and exactly the same media
        set returns the original transaction; any other set is a conflict. Linked
        media becomes due for deletion at once (plan §10: do not keep raw receipts
        or audio after success); the record keeps the link and the file hash.
        """
        owner_id = _require_owner_id(user_id)
        current = now or dt.datetime.now(dt.timezone.utc)
        today = current.astimezone(LOCAL_TZ).date() if current.tzinfo else current.date()
        wanted = list(dict.fromkeys(media_ids))
        if data.kind != "expense":
            raise MediaLinkError("MEDIA_NOT_EXPENSE", "Media can only be attached to an expense.")
        if not wanted:
            raise MediaLinkError("MEDIA_NOT_FOUND", "At least one capture media item is required.")

        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            resolved_items: list[MediaRecord] = []
            for media_id in wanted:
                record = ledger.media.get(media_id)
                if record is None:
                    raise MediaLinkError("MEDIA_NOT_FOUND", "Capture media not found.")
                resolved_items.append(record)

            existing = self._existing_for_key(ledger, data)
            if existing is not None:
                attached = {m.id for m in ledger.media.values() if m.transaction_id == existing["id"]}
                if attached == set(wanted):
                    return TransactionResponse(**dict(existing))
                raise IdempotencyConflictError(
                    "Idempotency key conflict: payload does not match the original transaction"
                )

            for item in resolved_items:
                if item.transaction_id is not None:
                    raise MediaLinkError(
                        "MEDIA_ALREADY_LINKED", "Capture media is already attached to an expense."
                    )
                if item.purged_at is not None or (
                    item.expires_at is not None and item.expires_at <= current
                ):
                    raise MediaLinkError("MEDIA_EXPIRED", "Capture media has expired; capture it again.")

            snapshot, _ = self._create_transaction_locked(ledger, data, today)
            for item in resolved_items:
                ledger.media[item.id] = replace(
                    item,
                    transaction_id=snapshot["id"],
                    linked_at=current,
                    expires_at=current,  # plan §10: purge the file once the expense is saved
                )
        return TransactionResponse(**snapshot)

    def expired_media_paths(self, now: dt.datetime) -> list[str]:
        """Storage paths of media past ``expires_at`` that have not been purged yet."""
        with self._lock:
            return [
                item.storage_path
                for ledger in self._ledgers.values()
                for item in ledger.media.values()
                if not item.purged_at and item.expires_at is not None and item.expires_at <= now
            ]

    def mark_media_purged(self, paths: list[str], now: dt.datetime) -> None:
        """After storage deletion: drop unlinked records, keep linked ones as purged."""
        wanted = set(paths)
        with self._lock:
            for ledger in self._ledgers.values():
                for media_id, item in list(ledger.media.items()):
                    if item.storage_path not in wanted:
                        continue
                    if item.transaction_id is None:
                        del ledger.media[media_id]
                    else:
                        ledger.media[media_id] = replace(item, purged_at=now)

    def list_transactions(
        self,
        user_id: str,
        start_date: Optional[dt.date] = None,
        end_date: Optional[dt.date] = None,
        kind: Optional[str] = None,
    ) -> list[TransactionResponse]:
        items, _ = self.list_transactions_with_revision(
            user_id, start_date=start_date, end_date=end_date, kind=kind
        )
        return items

    def list_transactions_with_revision(
        self,
        user_id: str,
        start_date: Optional[dt.date] = None,
        end_date: Optional[dt.date] = None,
        kind: Optional[str] = None,
    ) -> tuple[list[TransactionResponse], int]:
        """Return filtered transactions and the ledger revision from one locked snapshot."""
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            if ledger is None:
                return [], 0
            revision = ledger.revision
            items = [dict(item) for item in ledger.transactions.values()]

        if start_date:
            items = [item for item in items if item["date"] >= start_date]
        if end_date:
            items = [item for item in items if item["date"] <= end_date]
        if kind:
            items = [item for item in items if item["kind"] == kind]

        # Sort descending by date, then created_at
        items.sort(key=lambda x: (x["date"], x["created_at"]), reverse=True)
        return [TransactionResponse(**item) for item in items], revision

    def get_transaction(self, user_id: str, tx_id: str) -> Optional[TransactionResponse]:
        return self.run_with_transaction_lock(user_id, tx_id, lambda tx: tx)

    def run_with_transaction_lock(
        self,
        user_id: str,
        tx_id: str,
        callback: Callable[[Optional[TransactionResponse]], _T],
    ) -> _T:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            record = ledger.transactions.get(tx_id) if ledger is not None else None
            tx = TransactionResponse(**dict(record)) if record else None
            return callback(tx)

    def delete_transaction(self, user_id: str, tx_id: str) -> bool:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            if ledger is None or tx_id not in ledger.transactions:
                return False
            record = ledger.transactions.pop(tx_id)
            idem_key = record.get("idempotency_key")
            if isinstance(idem_key, str) and ledger.idempotency_map.get(idem_key) == tx_id:
                ledger.idempotency_map.pop(idem_key, None)
                ledger.deleted_idempotency_keys[idem_key] = dict(record)
            stale_habit_ids = [
                hid
                for hid, mapped_tx_id in ledger.habit_confirmations.items()
                if mapped_tx_id == tx_id
            ]
            for hid in stale_habit_ids:
                ledger.habit_confirmations.pop(hid, None)
            ledger.revision += 1
        return True

    # --- Recurring expenses ---

    def _habit_locked(
        self, ledger: _OwnerLedger, owner_id: str, today: dt.date,
    ) -> tuple[HabitSuggestion, HabitKey] | None:
        if ledger.habit_handled_on == today:
            return None
        first_day = today - dt.timedelta(days=HISTORY_DAYS)
        expenses = (
            TransactionResponse(**record)
            for record in ledger.transactions.values()
            if record["kind"] == "expense" and first_day <= record["date"] <= today
        )
        return detect_habit(
            expenses, owner_id=owner_id, today=today, dismissed_until=ledger.habit_dismissed_until,
        )

    def get_habit_suggestion(self, user_id: str, today: dt.date | None = None) -> HabitSuggestion | None:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            match = self._habit_locked(ledger, owner_id, today or get_current_date()) if ledger else None
            return match[0] if match else None

    def confirm_habit(
        self, user_id: str, suggestion_id: str, today: dt.date | None = None,
    ) -> TransactionResponse | None:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            if ledger is None:
                return None
            existing_id = ledger.habit_confirmations.get(suggestion_id)
            if existing_id is not None:
                if existing_id in ledger.transactions:
                    return TransactionResponse(**ledger.transactions[existing_id])
                ledger.habit_confirmations.pop(suggestion_id, None)

            current_date = today or get_current_date()
            match = self._habit_locked(ledger, owner_id, current_date)
            if not match or match[0].id != suggestion_id:
                return None
            suggestion, _ = match
            try:
                snapshot, _ = self._create_transaction_locked(ledger, TransactionCreate(
                    amount=suggestion.amount,
                    kind="expense",
                    category=suggestion.category,
                    date=suggestion.date,
                    note=suggestion.note,
                    idempotency_key=f"habit-{suggestion.id}",
                    confirm_large_amount=True,
                ), current_date)
            except DeletedIdempotencyKeyError:
                return None
            ledger.habit_confirmations[suggestion_id] = snapshot["id"]
            ledger.habit_handled_on = current_date
            return TransactionResponse(**snapshot)

    def dismiss_habit(self, user_id: str, suggestion_id: str, today: dt.date | None = None) -> bool:
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            if ledger is None:
                return False
            current_date = today or get_current_date()
            match = self._habit_locked(ledger, owner_id, current_date)
            if not match or match[0].id != suggestion_id:
                return False
            _, key = match
            ledger.habit_dismissed_until = {
                habit: until for habit, until in ledger.habit_dismissed_until.items() if until > current_date
            }
            ledger.habit_dismissed_until[key] = current_date + dt.timedelta(days=DISMISSAL_DAYS)
            ledger.habit_handled_on = current_date
            return True

    # --- Goals ---

    def set_active_goal(
        self, user_id: str, data: GoalCreate, today: Optional[dt.date] = None
    ) -> GoalResponse:
        """Create the single active goal for an owner. Rejects client-supplied balance overrides.

        Raises ActiveGoalExistsError if this owner already has an active goal, so money
        already allocated to it can never silently become spendable. Use update_active_goal.
        """
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger = self._get_or_create_ledger(owner_id)
            if ledger.active_goal_id and ledger.active_goal_id in ledger.goals:
                raise ActiveGoalExistsError(
                    "An active goal already exists; update it with PATCH /goal instead"
                )
            goal_id = str(uuid.uuid4())
            now = dt.datetime.now(dt.timezone.utc)
            record = {
                "id": goal_id,
                "title": data.title,
                "target_amount": data.target_amount,
                "deadline": data.deadline,
                "allocated_amount": 0,  # Starts strictly at 0 (reject client overrides)
                "created_at": now,
            }
            ledger.goals[goal_id] = record
            ledger.active_goal_id = goal_id
            ledger.revision += 1
            snapshot = dict(record)

        return self._format_goal(snapshot, current_date)

    def update_active_goal(
        self, user_id: str, data: GoalUpdate, today: Optional[dt.date] = None
    ) -> Optional[GoalResponse]:
        """Update owner's existing active goal while strictly preserving allocated savings."""
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger, record = self._active_goal_record(owner_id)
            if ledger is None or record is None:
                return None
            changed = False
            if data.title is not None:
                record["title"] = data.title
                changed = True
            if data.target_amount is not None:
                record["target_amount"] = data.target_amount
                changed = True
            if data.deadline is not None:
                record["deadline"] = data.deadline
                changed = True
            if changed:
                ledger.revision += 1
            snapshot = dict(record)

        return self._format_goal(snapshot, current_date)

    @staticmethod
    def _is_repeated_movement(
        ledger: _OwnerLedger, key: str | None, kind: str, amount: int, reason: str | None
    ) -> bool:
        """True when this key already moved the same savings; raises if it moved something else."""
        if key is None:
            return False
        for movement in ledger.savings_movements:
            if movement["idempotency_key"] == key:
                if (movement["kind"], movement["amount"], movement["reason"]) != (kind, amount, reason):
                    raise IdempotencyConflictError(
                        "Idempotency key conflict: payload does not match the original savings movement"
                    )
                return True
        return False

    @staticmethod
    def _add_savings_movement(
        ledger: _OwnerLedger, goal: dict, key: str | None, kind: str, amount: int, reason: str | None, date: dt.date
    ) -> None:
        ledger.savings_movements.append(
            {
                "id": str(uuid.uuid4()),
                "kind": kind,
                "amount": amount,
                "reason": reason,
                "balance_after": goal["allocated_amount"],
                "goal_title": goal["title"],
                "date": date,
                "created_at": dt.datetime.now(dt.timezone.utc),
                "idempotency_key": key,
            }
        )

    def withdraw_from_active_goal(
        self, user_id: str, amount: int, reason: str, idempotency_key: str, today: Optional[dt.date] = None
    ) -> Optional[GoalResponse]:
        """Take virtual savings out of the active goal; the money becomes spendable again.

        The reserve is left alone. Growing it back would keep the withdrawn money protected.
        """
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger, record = self._active_goal_record(owner_id)
            if ledger is None or record is None:
                return None
            if not self._is_repeated_movement(ledger, idempotency_key, "withdrawal", amount, reason):
                if amount > record["allocated_amount"]:
                    raise InsufficientSavingsError(record["allocated_amount"])
                record["allocated_amount"] -= amount
                self._add_savings_movement(
                    ledger, record, idempotency_key, "withdrawal", amount, reason, current_date
                )
                ledger.revision += 1
            snapshot = dict(record)

        return self._format_goal(snapshot, current_date)

    def list_savings_movements(self, user_id: str, limit: int = 400) -> list[SavingsMovementResponse]:
        """Return deposits and withdrawals, newest first. A year of daily deposits fits, so a streak does too."""
        owner_id = _require_owner_id(user_id)
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            records = [dict(m) for m in ledger.savings_movements[-limit:]] if ledger else []
        return [
            SavingsMovementResponse(**{k: v for k, v in record.items() if k != "idempotency_key"})
            for record in reversed(records)
        ]

    def allocate_to_active_goal(
        self,
        user_id: str,
        amount: int,
        today: Optional[dt.date] = None,
        idempotency_key: str | None = None,
    ) -> Optional[GoalResponse]:
        """Allocate virtual savings to owner's active goal.

        Plan §7: allocation moves value from the owner's still-reserved savings into
        allocated savings. Only the part above the reserve reduces discretionary funds.
        """
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger, record = self._active_goal_record(owner_id)
            if ledger is None or record is None:
                return None
            if not self._is_repeated_movement(ledger, idempotency_key, "deposit", amount, None):
                record["allocated_amount"] += amount
                ledger.savings_reserved -= min(amount, ledger.savings_reserved)
                self._add_savings_movement(
                    ledger, record, idempotency_key, "deposit", amount, None, current_date
                )
                ledger.revision += 1
            snapshot = dict(record)

        return self._format_goal(snapshot, current_date)

    def get_active_goal(self, user_id: str, today: Optional[dt.date] = None) -> Optional[GoalResponse]:
        goal, _ = self.get_active_goal_with_revision(user_id, today=today)
        return goal

    def get_active_goal_with_revision(
        self, user_id: str, today: Optional[dt.date] = None
    ) -> tuple[Optional[GoalResponse], int]:
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger, record = self._active_goal_record(owner_id)
            if ledger is None:
                return None, 0
            revision = ledger.revision
            if record is None:
                return None, revision
            snapshot = dict(record)
        return self._format_goal(snapshot, current_date), revision

    def list_goals(self, user_id: str, today: Optional[dt.date] = None) -> list[GoalResponse]:
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()
        with self._lock:
            ledger = self._ledgers.get(owner_id)
            if ledger is None:
                return []
            records = [dict(r) for r in ledger.goals.values()]
        return [self._format_goal(r, current_date) for r in records]

    def _format_goal(self, record: dict, today: dt.date) -> GoalResponse:
        proj = calculate_goal_projection(
            target=record["target_amount"],
            allocated_savings=record["allocated_amount"],
            today=today,
            deadline=record["deadline"],
        )
        return GoalResponse(
            id=record["id"],
            title=record["title"],
            target_amount=record["target_amount"],
            deadline=record["deadline"],
            allocated_amount=record["allocated_amount"],
            remaining_target=proj.remaining_target,
            saving_days=proj.saving_days,
            suggested_daily_saving=proj.suggested_daily_saving,
            status=proj.status,
            is_completed=proj.is_completed,
            created_at=record["created_at"],
        )

    # --- Budget Summary ---

    def get_budget_summary(
        self,
        user_id: str,
        today: Optional[dt.date] = None,
        days_remaining: Optional[int] = None,
    ) -> BudgetSummaryResponse:
        summary, _ = self.get_budget_summary_with_revision(
            user_id, today=today, days_remaining=days_remaining
        )
        return summary

    def get_budget_summary_with_revision(
        self,
        user_id: str,
        today: Optional[dt.date] = None,
        days_remaining: Optional[int] = None,
    ) -> tuple[BudgetSummaryResponse, int]:
        """Return a budget summary and its ledger revision from one locked snapshot."""
        owner_id = _require_owner_id(user_id)
        current_date = today or get_current_date()

        with self._lock:
            ledger, active_goal = self._active_goal_record(owner_id)
            if ledger is None:
                all_tx: list[dict] = []
                opening = 0
                commitments = 0
                reserved = 0
                savings_allocated = 0
                payday = 1
                revision = 0
            else:
                all_tx = [dict(t) for t in ledger.transactions.values()]
                opening = ledger.opening_balance
                commitments = ledger.unpaid_commitments
                reserved = ledger.savings_reserved
                savings_allocated = active_goal["allocated_amount"] if active_goal else 0
                payday = ledger.payday
                revision = ledger.revision

            if days_remaining is not None:
                effective_days = days_remaining
            else:
                effective_days = calculate_days_remaining(current_date, payday)

        # Derive cash
        total_income = sum(t["amount"] for t in all_tx if t["kind"] == "income")
        total_expense = sum(t["amount"] for t in all_tx if t["kind"] == "expense")
        cash = opening + total_income - total_expense

        # Calculate current safe to spend
        sts = calculate_safe_to_spend(
            cash=cash,
            unpaid_commitments=commitments,
            savings_allocated=savings_allocated,
            savings_reserved=reserved,
        )

        # Fixed bills were set aside before their day, so they are not part of the day's spending
        spent_today = sum(
            t["amount"]
            for t in all_tx
            if t["kind"] == "expense" and t["date"] == current_date and not t["is_fixed"]
        )

        # Compute start-of-day figure from unclamped discretionary_raw + spent_today
        # (Fixes review issue #2: prevents positive daily budget when user has shortfall)
        discretionary_raw_at_start = sts.discretionary_raw + spent_today
        safe_to_spend_at_start = max(0, discretionary_raw_at_start)

        # UC05: Budget Recovery calculation
        recovery = calculate_budget_recovery(
            safe_to_spend_at_start=safe_to_spend_at_start,
            days_remaining_inclusive=effective_days,
            spent_today=spent_today,
        )

        summary = BudgetSummaryResponse(
            cash=cash,
            total_income=total_income,
            total_expense=total_expense,
            unpaid_commitments=commitments,
            savings_allocated=savings_allocated,
            savings_reserved=reserved,
            protected=sts.protected,
            safe_to_spend=sts.safe_to_spend,
            funding_shortfall=sts.funding_shortfall,
            days_remaining=effective_days,
            payday=payday,
            daily_budget=recovery.initial_daily_allowance,
            spent_today=spent_today,
            remaining_today=recovery.remaining_today,
            is_overspent_today=recovery.is_overspent_today,
            overspent_amount_today=recovery.overspent_amount_today,
            subsequent_daily_budget=recovery.subsequent_daily_limit,
            is_period_exhausted=recovery.is_period_exhausted,
            engine="deterministic_zero_llm_math",
        )
        return summary, revision


# Global default repository instance
repository = InMemoryRepository()
