"""Opaque Forwarding Alias management, Gmail verification, and Shopee email ingestion (#145, #147)."""

from __future__ import annotations

import asyncio
import datetime as dt
import hmac
import html
import re
import secrets
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Literal

from fastapi import APIRouter, Depends, Header, status
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.auth import AuthIdentity
from app.errors import ApiHttpError
from app.forwarding_alias_store import (
    ClearVerificationResponse,
    ForwardingAliasResponse,
    ForwardingAliasStore,
    GmailVerificationState,
    SupabaseForwardingAliasStore,
    build_forwarding_alias_candidate,
)
from app.reports import _period_bounds
from app.repository import (
    DeletedIdempotencyKeyError,
    IdempotencyConflictError,
    InMemoryRepository,
    get_current_date,
)
from app.schemas import BudgetSummaryResponse, ReportPeriod, TransactionCreate, TransactionResponse
from app.settings import DEFAULT_FORWARDING_DOMAIN
from app.validation import MAX_AMOUNT_VND, FinancialInputError
from app.shopee_parser import (
    ITEM_TAXONOMY,
    LOCAL_TZ,
    MAX_HTML_BODY_CHARS,
    DeterministicShopeeEmailParser,
    EmailParserInput,
    EmailParserProtocol,
    ItemCategory,
    ParsedOrderItem,
    ParsedShopeeEmail,
    PaymentMethod,
    build_sample_shopee_email_payload,
    evaluate_math_cross_check,
    is_shopee_vietnam_order_email,
    normalize_email_address,
    strip_html_and_redact_pii,
)

__all__ = [
    "ClearVerificationResponse",
    "DuplicateCandidateSummary",
    "EmailIngestService",
    "EmailParserInput",
    "EmailParserProtocol",
    "EmailWebhookPayload",
    "EmailWebhookResponse",
    "ForwardingAliasResponse",
    "ForwardingAliasStore",
    "GmailVerificationState",
    "InMemoryForwardingAliasStore",
    "InMemoryPendingCaptureStore",
    "SupabaseForwardingAliasStore",
    "ITEM_CATEGORY_LABELS",
    "ItemCategory",
    "ItemizedCategoryBreakdown",
    "ItemizedStatsResponse",
    "OrderItemResponse",
    "ParsedOrderItem",
    "ParsedShopeeEmail",
    "PaymentMethod",
    "PendingCaptureListResponse",
    "PendingCaptureResponse",
    "PendingCaptureReviewAction",
    "PendingCaptureReviewRequest",
    "PendingCaptureReviewResponse",
    "PendingCaptureStatus",
    "TopPurchasedItem",
    "build_email_ingest_router",
]

GMAIL_FORWARDING_SENDER = "forwarding-noreply@google.com"

_GMAIL_LINK_RE = re.compile(
    r"https://(?:mail-settings|isolated\.mail|mail)\.google\.com/mail/[^\s\"'<>]+",
    re.IGNORECASE,
)
_GMAIL_CODE_RE = re.compile(
    r"(?:confirmation\s*code|mã\s*xác\s*nhận|verification\s*code)\s*[:#-]?\s*(\d{6,12})"
    r"|#(\d{6,12})\b",
    re.IGNORECASE,
)
_GMAIL_STANDALONE_CODE_RE = re.compile(r"\b(\d{8,10})\b")
_HTML_TAG_RE = re.compile(r"<[^>]+>")

PendingCaptureStatus = Literal["pending", "confirmed", "attached", "ignored"]


class EmailWebhookPayload(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    to: str
    from_address: str = Field(alias="from")
    subject: str = ""
    date: str | None = None
    message_id: str | None = None
    html_body: str | None = None
    text_body: str | None = None


class EmailWebhookResponse(BaseModel):
    status: str
    reason: str | None = None
    pending_capture_id: str | None = None


class OrderItemResponse(BaseModel):
    id: str
    name: str
    quantity: int
    unit_price: int
    line_total: int
    item_category: ItemCategory
    transaction_id: str | None = None


class DuplicateCandidateSummary(BaseModel):
    id: str
    amount: int
    category: str
    date: str
    note: str | None = None


class PendingCaptureResponse(BaseModel):
    id: str
    source: Literal["shopee_email", "sample_test"]
    platform: str
    external_order_id: str | None = None
    merchant: str
    order_date: str
    total_paid: int
    shipping_fee: int
    discount_total: int
    payment_method: PaymentMethod
    needs_review: bool
    review_reason: str | None = None
    status: PendingCaptureStatus
    confirmed_transaction_id: str | None = None
    matched_transaction_id: str | None = None
    duplicate_candidate: DuplicateCandidateSummary | None = None
    order_items: list[OrderItemResponse]
    created_at: str


class PendingCaptureListResponse(BaseModel):
    items: list[PendingCaptureResponse]
    total_count: int
    total_amount: int


PendingCaptureReviewAction = Literal["CONFIRM", "IGNORE", "ATTACH"]


class PendingCaptureReviewRequest(BaseModel):
    action: PendingCaptureReviewAction
    amount: int | None = Field(default=None, gt=0, le=MAX_AMOUNT_VND, strict=True)
    category: str | None = Field(default=None, min_length=1, max_length=50)
    date: dt.date | None = None
    note: str | None = Field(default=None, max_length=255)
    confirm_large_amount: bool = Field(default=False, strict=True)
    item_categories: dict[str, ItemCategory] = Field(default_factory=dict)
    target_transaction_id: str | None = None


class PendingCaptureReviewResponse(BaseModel):
    pending_capture: PendingCaptureResponse
    transaction: TransactionResponse | None = None
    budget_summary: BudgetSummaryResponse | None = None


ITEM_CATEGORY_LABELS: dict[ItemCategory, str] = {
    "study": "Học tập",
    "snacks_drinks": "Ăn vặt & Đồ uống",
    "fashion": "Thời trang",
    "tech_accessories": "Phụ kiện & Công nghệ",
    "personal_care": "Chăm sóc cá nhân",
    "dorm_living": "Đồ dùng phòng trọ",
    "other": "Khác",
}


class ItemizedCategoryBreakdown(BaseModel):
    category: ItemCategory
    label: str
    amount: int
    item_count: int
    percentage: float


class TopPurchasedItem(BaseModel):
    name: str
    item_category: ItemCategory
    quantity: int
    total_amount: int
    order_count: int


class ItemizedStatsResponse(BaseModel):
    period: ReportPeriod
    start_date: str
    end_date: str
    total_amount: int
    total_items: int
    order_count: int
    categories: list[ItemizedCategoryBreakdown]
    top_items: list[TopPurchasedItem]


@dataclass
class _AliasRecord:
    owner_id: str
    alias_local_part: str
    alias_email: str
    created_at: dt.datetime
    is_active: bool = True
    revoked_at: dt.datetime | None = None
    verification_code: str | None = None
    verification_link: str | None = None
    verification_received_at: dt.datetime | None = None

    def to_response(self) -> ForwardingAliasResponse:
        verification: GmailVerificationState | None = None
        if (
            self.verification_code is not None
            or self.verification_link is not None
            or self.verification_received_at is not None
        ):
            verification = GmailVerificationState(
                code=self.verification_code,
                link=self.verification_link,
                received_at=(
                    self.verification_received_at.isoformat()
                    if self.verification_received_at is not None
                    else None
                ),
            )
        return ForwardingAliasResponse(
            alias_email=self.alias_email,
            created_at=self.created_at.isoformat(),
            verification=verification,
        )


@dataclass(frozen=True)
class InboundEmailEventRecord:
    """Audit/dedup record; intentionally contains NO raw HTML or text email body."""

    id: str
    owner_id: str | None
    alias_email: str
    message_id: str | None
    external_order_id: str | None
    status: str
    reason: str | None
    received_at: dt.datetime


@dataclass
class _TopItemAccumulator:
    name: str
    quantity: int
    total_amount: int
    orders: set[str]


def normalize_message_id(raw: str | None) -> str | None:
    cleaned = (raw or "").strip().strip("<>").strip().lower()
    return cleaned or None


class _AnchorHrefExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "a":
            return
        for attr_name, attr_val in attrs:
            if attr_name.lower() == "href" and attr_val:
                self.hrefs.append(html.unescape(attr_val.strip()))


def extract_gmail_verification(
    subject: str,
    html_body: str | None,
    text_body: str | None,
) -> tuple[str | None, str | None]:
    """Extract Gmail forwarding confirmation (code, link) from body/subject without retaining raw text."""
    href_link: str | None = None
    bounded_html = html_body[:MAX_HTML_BODY_CHARS] if html_body else None
    if bounded_html:
        extractor = _AnchorHrefExtractor()
        extractor.feed(bounded_html)
        extractor.close()
        for href in extractor.hrefs:
            href_match = _GMAIL_LINK_RE.fullmatch(href)
            if href_match:
                href_link = href_match.group(0).rstrip(".,);")
                break

    pieces: list[str] = [subject or ""]
    if text_body:
        pieces.append(text_body)
    if bounded_html:
        stripped = _HTML_TAG_RE.sub(" ", html.unescape(bounded_html))
        pieces.append(stripped)
    combined = "\n".join(pieces)

    link = href_link
    if link is None:
        link_match = _GMAIL_LINK_RE.search(combined)
        link = link_match.group(0).rstrip(".,);") if link_match else None

    code: str | None = None
    code_match = _GMAIL_CODE_RE.search(combined)
    if code_match:
        code = code_match.group(1) or code_match.group(2)
    else:
        standalone = _GMAIL_STANDALONE_CODE_RE.search(combined)
        if standalone:
            code = standalone.group(1)

    return code, link


def verify_email_webhook_secret(
    configured_secret: SecretStr | None,
    provided_secret: str | None,
) -> None:
    """Verify X-Webhook-Secret using constant-time comparison; fail closed if unconfigured."""
    if configured_secret is None:
        raise ApiHttpError(
            503,
            "EMAIL_WEBHOOK_SECRET_UNCONFIGURED",
            "Email webhook secret is not configured.",
        )
    expected = configured_secret.get_secret_value()
    candidate = (provided_secret or "").strip()
    if not candidate or not hmac.compare_digest(candidate, expected):
        raise ApiHttpError(
            403,
            "EMAIL_WEBHOOK_FORBIDDEN",
            "Invalid or missing webhook secret.",
        )


class InMemoryForwardingAliasStore:
    """Thread-safe in-memory store for opaque Forwarding Aliases and transient verification state."""

    def __init__(
        self,
        *,
        domain: str = DEFAULT_FORWARDING_DOMAIN,
        now_fn: Callable[[], dt.datetime] | None = None,
    ) -> None:
        self._domain = domain.strip().lower() or DEFAULT_FORWARDING_DOMAIN
        self._now_fn = now_fn or (lambda: dt.datetime.now(dt.timezone.utc))
        self._lock = threading.Lock()
        self._active_by_owner: dict[str, _AliasRecord] = {}
        self._active_by_email: dict[str, _AliasRecord] = {}

    def _generate_unique_record(self, owner_id: str, now: dt.datetime) -> _AliasRecord:
        while True:
            local_part, alias_email = build_forwarding_alias_candidate(self._domain)
            if alias_email not in self._active_by_email:
                return _AliasRecord(
                    owner_id=owner_id,
                    alias_local_part=local_part,
                    alias_email=alias_email,
                    created_at=now,
                )

    def get_or_create_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            existing = self._active_by_owner.get(owner_id)
            if existing is not None:
                return existing.to_response()
            now = self._now_fn()
            record = self._generate_unique_record(owner_id, now)
            self._active_by_owner[owner_id] = record
            self._active_by_email[record.alias_email] = record
            return record.to_response()

    def regenerate_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            now = self._now_fn()
            previous = self._active_by_owner.pop(owner_id, None)
            if previous is not None:
                previous.is_active = False
                previous.revoked_at = now
                previous.verification_code = None
                previous.verification_link = None
                previous.verification_received_at = None
                self._active_by_email.pop(previous.alias_email, None)

            record = self._generate_unique_record(owner_id, now)
            self._active_by_owner[owner_id] = record
            self._active_by_email[record.alias_email] = record
            return record.to_response()

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            record = self._active_by_owner.get(owner_id)
            if record is None:
                now = self._now_fn()
                record = self._generate_unique_record(owner_id, now)
                self._active_by_owner[owner_id] = record
                self._active_by_email[record.alias_email] = record
                return ClearVerificationResponse(cleared=False, alias_email=record.alias_email)

            had_state = (
                record.verification_code is not None
                or record.verification_link is not None
                or record.verification_received_at is not None
            )
            record.verification_code = None
            record.verification_link = None
            record.verification_received_at = None
            return ClearVerificationResponse(cleared=had_state, alias_email=record.alias_email)

    def resolve_active_owner(self, recipient_email: str) -> str | None:
        normalized = normalize_email_address(recipient_email)
        if not normalized:
            return None
        with self._lock:
            record = self._active_by_email.get(normalized)
            if record is None or not record.is_active:
                return None
            return record.owner_id

    def store_verification(
        self,
        recipient_email: str,
        *,
        code: str | None,
        link: str | None,
    ) -> bool:
        normalized = normalize_email_address(recipient_email)
        if not normalized:
            return False
        with self._lock:
            record = self._active_by_email.get(normalized)
            if record is None or not record.is_active:
                return False
            record.verification_code = code
            record.verification_link = link
            record.verification_received_at = self._now_fn()
            return True


def _duplicate_date_window(order_date: dt.date) -> tuple[dt.date, dt.date]:
    window_start = dt.date.min if order_date == dt.date.min else order_date - dt.timedelta(days=1)
    window_end = dt.date.max if order_date == dt.date.max else order_date + dt.timedelta(days=1)
    return window_start, window_end


def _matches_duplicate_transaction(
    capture: PendingCaptureResponse,
    tx: TransactionResponse,
    *,
    claimed_transaction_ids: set[str] | None = None,
) -> bool:
    """Return True if tx is an unclaimed expense matching capture's total_paid within ±1 calendar day."""
    if claimed_transaction_ids and tx.id in claimed_transaction_ids:
        return False
    if tx.kind != "expense" or tx.amount != capture.total_paid:
        return False
    order_date = dt.date.fromisoformat(capture.order_date)
    window_start, window_end = _duplicate_date_window(order_date)
    return window_start <= tx.date <= window_end


def _find_duplicate_candidate(
    owner_id: str,
    capture: PendingCaptureResponse,
    repo: InMemoryRepository,
    *,
    claimed_transaction_ids: set[str] | None = None,
) -> DuplicateCandidateSummary | None:
    """Find an owner-scoped unclaimed confirmed expense with the exact same VND amount within ±1 calendar day."""
    order_date = dt.date.fromisoformat(capture.order_date)
    window_start, window_end = _duplicate_date_window(order_date)
    candidates = [
        tx
        for tx in repo.list_transactions(
            owner_id,
            start_date=window_start,
            end_date=window_end,
            kind="expense",
        )
        if _matches_duplicate_transaction(
            capture, tx, claimed_transaction_ids=claimed_transaction_ids
        )
    ]
    if not candidates:
        return None
    best = min(candidates, key=lambda tx: abs((tx.date - order_date).days))
    return DuplicateCandidateSummary(
        id=best.id,
        amount=best.amount,
        category=best.category,
        date=best.date.isoformat(),
        note=best.note,
    )


def _with_duplicate_candidate(
    owner_id: str,
    capture: PendingCaptureResponse,
    repo: InMemoryRepository,
    *,
    claimed_transaction_ids: set[str] | None = None,
) -> PendingCaptureResponse:
    candidate = _find_duplicate_candidate(
        owner_id,
        capture,
        repo,
        claimed_transaction_ids=claimed_transaction_ids,
    )
    return capture.model_copy(
        update={
            "matched_transaction_id": candidate.id if candidate is not None else None,
            "duplicate_candidate": candidate,
        }
    )


class InMemoryPendingCaptureStore:
    """Thread-safe owner-scoped store for Pending Captures, Order Items, and audit events."""

    def __init__(self, *, now_fn: Callable[[], dt.datetime] | None = None) -> None:
        self._now_fn = now_fn or (lambda: dt.datetime.now(dt.timezone.utc))
        self._lock = threading.Lock()
        self._events: list[InboundEmailEventRecord] = []
        self._seen_message_ids: set[tuple[str, str]] = set()
        self._inflight_message_ids: set[tuple[str, str]] = set()
        self._captures_by_owner: dict[str, list[PendingCaptureResponse]] = {}
        self._seen_order_ids: dict[tuple[str, str, str], str] = {}

    def has_message_id(self, owner_id: str, message_id: str | None) -> bool:
        if not owner_id or not message_id:
            return False
        with self._lock:
            return (owner_id, message_id) in self._seen_message_ids

    def try_reserve_message_id(
        self, owner_id: str, message_id: str | None
    ) -> Literal["reserved", "committed", "inflight"]:
        """Atomically reserve (owner_id, message_id) before async parsing."""
        if not owner_id or not message_id:
            return "reserved"
        key = (owner_id, message_id)
        with self._lock:
            if key in self._seen_message_ids:
                return "committed"
            if key in self._inflight_message_ids:
                return "inflight"
            self._inflight_message_ids.add(key)
            return "reserved"

    def release_message_id(self, owner_id: str, message_id: str | None) -> None:
        if not owner_id or not message_id:
            return
        with self._lock:
            self._inflight_message_ids.discard((owner_id, message_id))

    def record_event(
        self,
        *,
        owner_id: str | None,
        alias_email: str,
        message_id: str | None,
        external_order_id: str | None,
        status: str,
        reason: str | None,
    ) -> InboundEmailEventRecord:
        with self._lock:
            event = InboundEmailEventRecord(
                id=str(uuid.uuid4()),
                owner_id=owner_id,
                alias_email=alias_email,
                message_id=message_id,
                external_order_id=external_order_id,
                status=status,
                reason=reason,
                received_at=self._now_fn(),
            )
            self._events.append(event)
            if owner_id and message_id:
                key = (owner_id, message_id)
                self._seen_message_ids.add(key)
                self._inflight_message_ids.discard(key)
            return event

    def list_events(self) -> list[InboundEmailEventRecord]:
        with self._lock:
            return list(self._events)

    def create_pending_capture(
        self,
        *,
        owner_id: str,
        source: Literal["shopee_email", "sample_test"],
        platform: str,
        parsed: ParsedShopeeEmail,
        needs_review: bool,
        review_reason: str | None,
        message_id: str | None = None,
    ) -> tuple[PendingCaptureResponse | None, str | None]:
        """Persist Pending Capture + Order Items; return (capture, existing_id_if_deduplicated)."""
        with self._lock:
            if message_id and (owner_id, message_id) in self._seen_message_ids:
                return None, None
            order_key = (
                (owner_id, platform, parsed.external_order_id.strip().upper())
                if parsed.external_order_id and parsed.external_order_id.strip()
                else None
            )
            if order_key is not None and order_key in self._seen_order_ids:
                return None, self._seen_order_ids[order_key]

            now = self._now_fn()
            capture_id = str(uuid.uuid4())
            order_date = (parsed.order_date or now.astimezone(LOCAL_TZ).date()).isoformat()
            order_items = [
                OrderItemResponse(
                    id=str(uuid.uuid4()),
                    name=item.name,
                    quantity=item.quantity,
                    unit_price=item.unit_price,
                    line_total=item.line_total,
                    item_category=item.item_category,
                )
                for item in parsed.items
            ]
            capture = PendingCaptureResponse(
                id=capture_id,
                source=source,
                platform=platform,
                external_order_id=parsed.external_order_id.strip().upper()
                if parsed.external_order_id and parsed.external_order_id.strip()
                else None,
                merchant=parsed.merchant,
                order_date=order_date,
                total_paid=parsed.total_paid,
                shipping_fee=parsed.shipping_fee,
                discount_total=parsed.discount_total,
                payment_method=parsed.payment_method,
                needs_review=needs_review,
                review_reason=review_reason,
                status="pending",
                order_items=order_items,
                created_at=now.isoformat(),
            )
            owner_list = self._captures_by_owner.setdefault(owner_id, [])
            owner_list.insert(0, capture)
            if order_key is not None:
                self._seen_order_ids[order_key] = capture_id
            if message_id:
                key = (owner_id, message_id)
                self._seen_message_ids.add(key)
                self._inflight_message_ids.discard(key)
            return capture, None

    def _claimed_transaction_ids_unlocked(self, owner_id: str) -> set[str]:
        return {
            item.confirmed_transaction_id
            for item in self._captures_by_owner.get(owner_id, [])
            if item.status in ("attached", "confirmed") and item.confirmed_transaction_id
        }

    def list_claimed_transaction_ids(self, owner_id: str) -> set[str]:
        with self._lock:
            return self._claimed_transaction_ids_unlocked(owner_id)

    def list_pending(self, owner_id: str) -> PendingCaptureListResponse:
        pending, _ = self.list_pending_with_claimed_ids(owner_id)
        return pending

    def list_pending_with_claimed_ids(
        self, owner_id: str
    ) -> tuple[PendingCaptureListResponse, set[str]]:
        with self._lock:
            items = [
                item
                for item in self._captures_by_owner.get(owner_id, [])
                if item.status == "pending"
            ]
            pending = PendingCaptureListResponse(
                items=items,
                total_count=len(items),
                total_amount=sum(item.total_paid for item in items),
            )
            claimed = self._claimed_transaction_ids_unlocked(owner_id)
            return pending, claimed

    def review_capture(
        self,
        owner_id: str,
        capture_id: str,
        payload: PendingCaptureReviewRequest,
        *,
        repo: InMemoryRepository,
        on_transaction_recorded: Callable[[str, TransactionResponse], None] | None = None,
        on_items_attached: Callable[[str], None] | None = None,
    ) -> PendingCaptureReviewResponse:
        with self._lock:
            owner_list = self._captures_by_owner.get(owner_id, [])
            target_idx = next(
                (idx for idx, item in enumerate(owner_list) if item.id == capture_id),
                None,
            )
            if target_idx is None:
                raise ApiHttpError(
                    404,
                    "PENDING_CAPTURE_NOT_FOUND",
                    "Pending Capture not found.",
                )

            capture = owner_list[target_idx]
            if capture.status != "pending":
                raise ApiHttpError(
                    409,
                    "PENDING_CAPTURE_ALREADY_RESOLVED",
                    f"Pending Capture is already {capture.status}.",
                )

            valid_item_ids = {item.id for item in capture.order_items}
            for item_id in payload.item_categories:
                if item_id not in valid_item_ids:
                    raise ApiHttpError(
                        422,
                        "INVALID_ORDER_ITEM_ID",
                        f"Order Item {item_id} does not belong to this Pending Capture.",
                    )

            if payload.action == "ATTACH":
                target_tx_id = (payload.target_transaction_id or "").strip()
                if not target_tx_id:
                    raise ApiHttpError(
                        422,
                        "TARGET_TRANSACTION_REQUIRED",
                        "target_transaction_id is required when action is ATTACH.",
                    )

                def _validate_and_commit_attach(
                    target_tx: TransactionResponse | None,
                ) -> tuple[PendingCaptureResponse, TransactionResponse]:
                    if target_tx is None:
                        raise ApiHttpError(
                            404,
                            "TARGET_TRANSACTION_NOT_FOUND",
                            "Target transaction not found.",
                        )
                    if target_tx.kind != "expense":
                        raise ApiHttpError(
                            422,
                            "INVALID_TARGET_TRANSACTION",
                            "Order Items can only be attached to an expense transaction.",
                        )
                    claimed_tx_ids = self._claimed_transaction_ids_unlocked(owner_id)
                    if target_tx.id in claimed_tx_ids:
                        raise ApiHttpError(
                            409,
                            "TARGET_TRANSACTION_ALREADY_CLAIMED",
                            "Target transaction is already linked to another captured order.",
                        )
                    if not _matches_duplicate_transaction(
                        capture, target_tx, claimed_transaction_ids=claimed_tx_ids
                    ):
                        raise ApiHttpError(
                            422,
                            "TARGET_TRANSACTION_MISMATCH",
                            "Target transaction must match capture amount within ±1 calendar day.",
                        )

                    updated_items = [
                        item.model_copy(
                            update={
                                "item_category": payload.item_categories.get(
                                    item.id, item.item_category
                                ),
                                "transaction_id": target_tx.id,
                            }
                        )
                        for item in capture.order_items
                    ]
                    updated_capture = capture.model_copy(
                        update={
                            "status": "attached",
                            "confirmed_transaction_id": target_tx.id,
                            "order_items": updated_items,
                        }
                    )
                    owner_list[target_idx] = updated_capture
                    return updated_capture, target_tx

                updated_capture, target_tx = repo.run_with_transaction_lock(
                    owner_id, target_tx_id, _validate_and_commit_attach
                )
                attached_response = PendingCaptureReviewResponse(
                    pending_capture=updated_capture,
                    transaction=target_tx,
                    budget_summary=repo.get_budget_summary(owner_id),
                )
            else:
                attached_response = None

            if attached_response is None:
                if payload.action == "IGNORE":
                    updated = capture.model_copy(update={"status": "ignored"})
                    owner_list[target_idx] = updated
                    return PendingCaptureReviewResponse(
                        pending_capture=updated,
                        transaction=None,
                        budget_summary=repo.get_budget_summary(owner_id),
                    )

                # action == "CONFIRM": create 1 confirmed Transaction atomically before marking confirmed.
                resolved_amount = payload.amount if payload.amount is not None else capture.total_paid
                resolved_category = (
                    payload.category.strip()
                    if payload.category is not None and payload.category.strip()
                    else "shopping"
                )
                resolved_date = payload.date or dt.date.fromisoformat(capture.order_date)
                default_note = (
                    f"{capture.merchant} #{capture.external_order_id}"
                    if capture.external_order_id
                    else capture.merchant
                )
                resolved_note = (
                    payload.note.strip()
                    if payload.note is not None and payload.note.strip()
                    else default_note
                )[:255]

                if resolved_amount <= 0 or resolved_amount > MAX_AMOUNT_VND:
                    raise ApiHttpError(
                        422,
                        "INVALID_TRANSACTION_AMOUNT",
                        f"Transaction amount must be between 1 and {MAX_AMOUNT_VND:,} VND.",
                    )

                tx_create = TransactionCreate(
                    amount=resolved_amount,
                    kind="expense",
                    category=resolved_category,
                    date=resolved_date,
                    note=resolved_note,
                    idempotency_key=f"pending-capture:{capture.id}",
                    confirm_large_amount=payload.confirm_large_amount,
                )
                def _commit_confirmed_capture(created: TransactionResponse) -> PendingCaptureResponse:
                    updated_items = [
                        item.model_copy(
                            update={
                                "item_category": payload.item_categories.get(
                                    item.id, item.item_category
                                ),
                                "transaction_id": created.id,
                            }
                        )
                        for item in capture.order_items
                    ]
                    confirmed = capture.model_copy(
                        update={
                            "status": "confirmed",
                            "confirmed_transaction_id": created.id,
                            "order_items": updated_items,
                        }
                    )
                    owner_list[target_idx] = confirmed
                    return confirmed

                try:
                    created_tx, updated_capture = repo.create_transaction_and_run(
                        owner_id, tx_create, _commit_confirmed_capture
                    )
                except IdempotencyConflictError as exc:
                    raise ApiHttpError(409, "IDEMPOTENCY_CONFLICT", str(exc)) from exc
                except DeletedIdempotencyKeyError as exc:
                    raise ApiHttpError(410, "IDEMPOTENCY_KEY_DELETED", str(exc)) from exc
                except FinancialInputError as exc:
                    raise ApiHttpError(422, exc.code, exc.message) from exc

        if attached_response is not None:
            if on_items_attached is not None:
                on_items_attached(owner_id)
            return attached_response

        if on_transaction_recorded is not None:
            on_transaction_recorded(owner_id, created_tx)

        return PendingCaptureReviewResponse(
            pending_capture=updated_capture,
            transaction=created_tx,
            budget_summary=repo.get_budget_summary(owner_id),
        )

    def get_itemized_stats(
        self,
        owner_id: str,
        *,
        repo: InMemoryRepository,
        period: ReportPeriod = "month",
        today: dt.date | None = None,
        start_date: dt.date | None = None,
        end_date: dt.date | None = None,
        top_limit: int = 5,
    ) -> ItemizedStatsResponse:
        if (start_date is None) != (end_date is None):
            raise ApiHttpError(
                422,
                "INVALID_DATE_RANGE",
                "Both start_date and end_date are required together.",
            )
        if start_date is not None and end_date is not None:
            if start_date > end_date:
                raise ApiHttpError(
                    422,
                    "INVALID_DATE_RANGE",
                    "start_date must be on or before end_date.",
                )
            range_start, range_end = start_date, end_date
        else:
            ref_date = today or get_current_date()
            range_start, range_end, _, _ = _period_bounds(period, ref_date)

        with self._lock:
            captures = list(self._captures_by_owner.get(owner_id, []))

        cat_amounts: dict[ItemCategory, int] = {cat: 0 for cat in ITEM_TAXONOMY}
        cat_counts: dict[ItemCategory, int] = {cat: 0 for cat in ITEM_TAXONOMY}
        top_agg: dict[tuple[str, ItemCategory], _TopItemAccumulator] = {}
        order_ids_included: set[str] = set()
        total_amount = 0
        total_items = 0

        for capture in captures:
            if capture.status not in ("confirmed", "attached"):
                continue

            tx_id = capture.confirmed_transaction_id
            if tx_id is None:
                tx_id = next(
                    (it.transaction_id for it in capture.order_items if it.transaction_id),
                    None,
                )
            if tx_id is None:
                continue

            linked_tx = repo.get_transaction(owner_id, tx_id)
            if linked_tx is None:
                continue
            effective_date = linked_tx.date
            if not (range_start <= effective_date <= range_end):
                continue

            order_ids_included.add(capture.id)
            for item in capture.order_items:
                item_tx_id = item.transaction_id or capture.confirmed_transaction_id
                if item_tx_id is None:
                    continue
                cat = item.item_category
                cat_amounts[cat] += item.line_total
                cat_counts[cat] += item.quantity
                total_amount += item.line_total
                total_items += item.quantity

                agg_key = (item.name.strip().lower(), cat)
                entry = top_agg.get(agg_key)
                if entry is None:
                    top_agg[agg_key] = _TopItemAccumulator(
                        name=item.name.strip(),
                        quantity=item.quantity,
                        total_amount=item.line_total,
                        orders={capture.id},
                    )
                else:
                    entry.quantity += item.quantity
                    entry.total_amount += item.line_total
                    entry.orders.add(capture.id)

        categories: list[ItemizedCategoryBreakdown] = []
        for cat in ITEM_TAXONOMY:
            amt = cat_amounts[cat]
            pct = round((amt / total_amount) * 100.0, 1) if total_amount > 0 else 0.0
            categories.append(
                ItemizedCategoryBreakdown(
                    category=cat,
                    label=ITEM_CATEGORY_LABELS[cat],
                    amount=amt,
                    item_count=cat_counts[cat],
                    percentage=pct,
                )
            )

        sorted_top = sorted(
            top_agg.items(),
            key=lambda pair: (
                -pair[1].total_amount,
                -pair[1].quantity,
                pair[1].name.lower(),
            ),
        )[: max(1, top_limit)]

        top_items = [
            TopPurchasedItem(
                name=entry.name,
                item_category=key[1],
                quantity=entry.quantity,
                total_amount=entry.total_amount,
                order_count=len(entry.orders),
            )
            for key, entry in sorted_top
        ]

        return ItemizedStatsResponse(
            period=period,
            start_date=range_start.isoformat(),
            end_date=range_end.isoformat(),
            total_amount=total_amount,
            total_items=total_items,
            order_count=len(order_ids_included),
            categories=categories,
            top_items=top_items,
        )


class EmailIngestService:
    """Coordinates Forwarding Alias lifecycle, PII-redacted Shopee ingestion, and Pending Captures."""

    def __init__(
        self,
        *,
        store: ForwardingAliasStore,
        webhook_secret: SecretStr | None,
        email_parser: EmailParserProtocol | None = None,
        pending_store: InMemoryPendingCaptureStore | None = None,
        repo: InMemoryRepository | None = None,
        on_transaction_recorded: Callable[[str, TransactionResponse], None] | None = None,
        on_items_attached: Callable[[str], None] | None = None,
    ) -> None:
        self._store = store
        self._webhook_secret = webhook_secret
        self._email_parser: EmailParserProtocol = email_parser or DeterministicShopeeEmailParser()
        self._pending_store = pending_store or InMemoryPendingCaptureStore()
        self._repo = repo or InMemoryRepository()
        self._on_transaction_recorded = on_transaction_recorded
        self._on_items_attached = on_items_attached

    def set_email_parser(self, parser: EmailParserProtocol) -> None:
        self._email_parser = parser

    @property
    def pending_store(self) -> InMemoryPendingCaptureStore:
        return self._pending_store

    def get_forwarding_alias(self, owner_id: str) -> ForwardingAliasResponse:
        return self._store.get_or_create_alias(owner_id)

    def regenerate_forwarding_alias(self, owner_id: str) -> ForwardingAliasResponse:
        return self._store.regenerate_alias(owner_id)

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse:
        return self._store.clear_verification(owner_id)

    def list_pending_captures(self, owner_id: str) -> PendingCaptureListResponse:
        pending, claimed_tx_ids = self._pending_store.list_pending_with_claimed_ids(owner_id)
        enriched = [
            _with_duplicate_candidate(
                owner_id,
                item,
                self._repo,
                claimed_transaction_ids=claimed_tx_ids,
            )
            for item in pending.items
        ]
        return PendingCaptureListResponse(
            items=enriched,
            total_count=pending.total_count,
            total_amount=pending.total_amount,
        )

    def review_pending_capture(
        self, owner_id: str, capture_id: str, payload: PendingCaptureReviewRequest
    ) -> PendingCaptureReviewResponse:
        return self._pending_store.review_capture(
            owner_id,
            capture_id,
            payload,
            repo=self._repo,
            on_transaction_recorded=self._on_transaction_recorded,
            on_items_attached=self._on_items_attached,
        )

    def get_itemized_stats(
        self,
        owner_id: str,
        *,
        period: ReportPeriod = "month",
        today: dt.date | None = None,
        start_date: dt.date | None = None,
        end_date: dt.date | None = None,
        top_limit: int = 5,
    ) -> ItemizedStatsResponse:
        return self._pending_store.get_itemized_stats(
            owner_id,
            repo=self._repo,
            period=period,
            today=today,
            start_date=start_date,
            end_date=end_date,
            top_limit=top_limit,
        )

    async def _ingest_shopee_email(
        self,
        *,
        owner_id: str,
        alias_email: str,
        subject: str,
        date: str | None,
        message_id: str | None,
        html_body: str | None,
        text_body: str | None,
        source: Literal["shopee_email", "sample_test"],
    ) -> tuple[PendingCaptureResponse | None, EmailWebhookResponse]:
        # Strip HTML & redact PII in memory; raw bodies are not passed to parser or persisted.
        redacted_input = strip_html_and_redact_pii(
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            date=date,
        )
        parsed = await self._email_parser.parse(redacted_input)
        needs_review, review_reason = evaluate_math_cross_check(parsed)

        created, existing_id = self._pending_store.create_pending_capture(
            owner_id=owner_id,
            source=source,
            platform="shopee_vn",
            parsed=parsed,
            needs_review=needs_review,
            review_reason=review_reason,
            message_id=message_id,
        )
        if created is None:
            self._pending_store.record_event(
                owner_id=owner_id,
                alias_email=alias_email,
                message_id=message_id,
                external_order_id=parsed.external_order_id,
                status="deduplicated",
                reason="duplicate_external_order_id",
            )
            return None, EmailWebhookResponse(
                status="deduplicated",
                reason="duplicate_external_order_id",
                pending_capture_id=existing_id,
            )

        claimed_tx_ids = self._pending_store.list_claimed_transaction_ids(owner_id)
        enriched = _with_duplicate_candidate(
            owner_id,
            created,
            self._repo,
            claimed_transaction_ids=claimed_tx_ids,
        )
        self._pending_store.record_event(
            owner_id=owner_id,
            alias_email=alias_email,
            message_id=message_id,
            external_order_id=enriched.external_order_id,
            status="pending_capture_created",
            reason=review_reason,
        )
        return enriched, EmailWebhookResponse(
            status="pending_capture_created",
            reason=review_reason,
            pending_capture_id=enriched.id,
        )

    async def create_sample_test_order(self, owner_id: str) -> PendingCaptureResponse:
        alias = await asyncio.to_thread(self._store.get_or_create_alias, owner_id)
        unique_suffix = secrets.token_hex(6)
        sample = build_sample_shopee_email_payload(
            alias_email=alias.alias_email,
            unique_suffix=unique_suffix,
        )
        created, _ = await self._ingest_shopee_email(
            owner_id=owner_id,
            alias_email=alias.alias_email,
            subject=sample["subject"],
            date=None,
            message_id=normalize_message_id(sample["message_id"]),
            html_body=sample["html_body"],
            text_body=None,
            source="sample_test",
        )
        if created is None:
            raise ApiHttpError(
                500,
                "SAMPLE_TEST_ORDER_FAILED",
                "Could not create sample test Pending Capture.",
            )
        return created

    async def handle_webhook(
        self,
        payload: EmailWebhookPayload,
        provided_secret: str | None,
    ) -> EmailWebhookResponse:
        verify_email_webhook_secret(self._webhook_secret, provided_secret)

        alias_email = normalize_email_address(payload.to)
        message_id = normalize_message_id(payload.message_id)
        owner_id = await asyncio.to_thread(self._store.resolve_active_owner, payload.to)
        if owner_id is None:
            self._pending_store.record_event(
                owner_id=None,
                alias_email=alias_email,
                message_id=message_id,
                external_order_id=None,
                status="ignored",
                reason="unknown_alias",
            )
            return EmailWebhookResponse(status="ignored", reason="unknown_alias")

        reservation = self._pending_store.try_reserve_message_id(owner_id, message_id)
        if reservation == "committed":
            return EmailWebhookResponse(
                status="deduplicated",
                reason="duplicate_message_id",
            )
        if reservation == "inflight":
            raise ApiHttpError(
                503,
                "MESSAGE_IN_FLIGHT",
                "Inbound email is currently being processed; retry shortly.",
            )

        def _ignore(reason: str) -> EmailWebhookResponse:
            self._pending_store.record_event(
                owner_id=owner_id,
                alias_email=alias_email,
                message_id=message_id,
                external_order_id=None,
                status="ignored",
                reason=reason,
            )
            return EmailWebhookResponse(status="ignored", reason=reason)

        try:
            sender = normalize_email_address(payload.from_address)
            if sender == GMAIL_FORWARDING_SENDER:
                code, link = extract_gmail_verification(
                    payload.subject,
                    payload.html_body,
                    payload.text_body,
                )
                if code is None and link is None:
                    return _ignore("gmail_verification_empty")
                stored = await asyncio.to_thread(
                    self._store.store_verification,
                    payload.to,
                    code=code,
                    link=link,
                )
                if not stored:
                    return _ignore("alias_revoked")
                self._pending_store.record_event(
                    owner_id=owner_id,
                    alias_email=alias_email,
                    message_id=message_id,
                    external_order_id=None,
                    status="verification_stored",
                    reason="gmail_verification",
                )
                return EmailWebhookResponse(status="verification_stored", reason="gmail_verification")

            if not is_shopee_vietnam_order_email(
                from_address=payload.from_address,
                subject=payload.subject,
                html_body=payload.html_body,
                text_body=payload.text_body,
            ):
                return _ignore("non_shopee_non_verification")

            _, response = await self._ingest_shopee_email(
                owner_id=owner_id,
                alias_email=alias_email,
                subject=payload.subject,
                date=payload.date,
                message_id=message_id,
                html_body=payload.html_body,
                text_body=payload.text_body,
                source="shopee_email",
            )
            return response
        finally:
            self._pending_store.release_message_id(owner_id, message_id)


def build_email_ingest_router(
    get_current_identity: Callable[..., AuthIdentity],
    service: EmailIngestService,
) -> APIRouter:
    router = APIRouter()

    @router.get("/ingest/forwarding-alias", response_model=ForwardingAliasResponse)
    def get_forwarding_alias(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ForwardingAliasResponse:
        return service.get_forwarding_alias(identity.user_id)

    @router.post("/ingest/forwarding-alias/regenerate", response_model=ForwardingAliasResponse)
    def regenerate_forwarding_alias(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ForwardingAliasResponse:
        return service.regenerate_forwarding_alias(identity.user_id)

    @router.delete("/ingest/forwarding-alias/verification", response_model=ClearVerificationResponse)
    def clear_forwarding_verification(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ClearVerificationResponse:
        return service.clear_verification(identity.user_id)

    @router.get("/ingest/pending-captures", response_model=PendingCaptureListResponse)
    def list_pending_captures(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> PendingCaptureListResponse:
        return service.list_pending_captures(identity.user_id)

    @router.post(
        "/ingest/pending-captures/{capture_id}/review",
        response_model=PendingCaptureReviewResponse,
    )
    def review_pending_capture(
        capture_id: str,
        payload: PendingCaptureReviewRequest,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> PendingCaptureReviewResponse:
        return service.review_pending_capture(identity.user_id, capture_id, payload)

    @router.get("/ingest/itemized-stats", response_model=ItemizedStatsResponse)
    def get_itemized_stats(
        period: ReportPeriod = "month",
        today: dt.date | None = None,
        start_date: dt.date | None = None,
        end_date: dt.date | None = None,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ItemizedStatsResponse:
        return service.get_itemized_stats(
            identity.user_id,
            period=period,
            today=today,
            start_date=start_date,
            end_date=end_date,
        )

    @router.post(
        "/ingest/test-order",
        response_model=PendingCaptureResponse,
        status_code=status.HTTP_201_CREATED,
    )
    async def create_sample_test_order(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> PendingCaptureResponse:
        return await service.create_sample_test_order(identity.user_id)

    @router.post(
        "/ingest/email-webhook",
        response_model=EmailWebhookResponse,
        response_model_exclude_none=True,
    )
    async def receive_email_webhook(
        payload: EmailWebhookPayload,
        x_webhook_secret: str | None = Header(default=None, alias="X-Webhook-Secret"),
    ) -> EmailWebhookResponse:
        return await service.handle_webhook(payload, x_webhook_secret)

    return router
