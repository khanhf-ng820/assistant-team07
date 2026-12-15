"""Pending Capture store protocol, shared models, and Supabase PostgREST implementation (#155)."""

from __future__ import annotations

import datetime as dt
import logging
import re
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, Protocol

import httpx
from pydantic import BaseModel, Field

from app.errors import ApiHttpError
from app.reports import _period_bounds
from app.repository import (
    InMemoryRepository,
    LargeAmountConfirmationRequired,
    get_current_date,
)
from app.schemas import BudgetSummaryResponse, ReportPeriod, TransactionResponse
from app.settings import SupabaseSettings
from app.shopee_parser import ITEM_TAXONOMY, LOCAL_TZ, ItemCategory, ParsedShopeeEmail, PaymentMethod
from app.validation import MAX_AMOUNT_VND, FinancialInputError, check_transaction_date, large_amount

logger = logging.getLogger(__name__)

_DEFAULT_TIMEOUT_SECONDS = 10.0
_CATEGORY_RE = re.compile(r"^[a-z][a-z_]{0,31}$")
_PENDING_CAPTURE_SELECT = (
    "id,source,platform,external_order_id,merchant,order_date,total_paid,"
    "shipping_fee,discount_total,payment_method,needs_review,review_reason,"
    "status,confirmed_transaction_id,created_at,"
    "order_items(id,name,quantity,unit_price,line_total,item_category,transaction_id)"
)

PendingCaptureStatus = Literal["pending", "confirmed", "attached", "ignored"]
PendingCaptureReviewAction = Literal["CONFIRM", "IGNORE", "ATTACH"]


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


class PendingCaptureStore(Protocol):
    """Persistence boundary for Pending Captures, Order Items, and inbound email audit events."""

    def try_reserve_message_id(
        self, owner_id: str, message_id: str | None
    ) -> Literal["reserved", "committed", "inflight"]: ...

    def release_message_id(self, owner_id: str, message_id: str | None) -> None: ...

    def record_event(
        self,
        *,
        owner_id: str | None,
        alias_email: str,
        message_id: str | None,
        external_order_id: str | None,
        status: str,
        reason: str | None,
    ) -> InboundEmailEventRecord: ...

    def persist_ingested_capture(
        self,
        *,
        owner_id: str,
        alias_email: str,
        source: Literal["shopee_email", "sample_test"],
        platform: str,
        parsed: ParsedShopeeEmail,
        needs_review: bool,
        review_reason: str | None,
        message_id: str | None,
        repo: InMemoryRepository,
    ) -> tuple[PendingCaptureResponse | None, EmailWebhookResponse]: ...

    def list_pending_captures(
        self, owner_id: str, *, repo: InMemoryRepository
    ) -> PendingCaptureListResponse: ...

    def review_capture(
        self,
        owner_id: str,
        capture_id: str,
        payload: PendingCaptureReviewRequest,
        *,
        repo: InMemoryRepository,
        on_transaction_recorded: Callable[[str, TransactionResponse], None] | None = None,
        on_items_attached: Callable[[str], None] | None = None,
    ) -> PendingCaptureReviewResponse: ...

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
    ) -> ItemizedStatsResponse: ...


def duplicate_date_window(order_date: dt.date) -> tuple[dt.date, dt.date]:
    window_start = dt.date.min if order_date == dt.date.min else order_date - dt.timedelta(days=1)
    window_end = dt.date.max if order_date == dt.date.max else order_date + dt.timedelta(days=1)
    return window_start, window_end


def matches_duplicate_transaction(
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
    window_start, window_end = duplicate_date_window(order_date)
    return window_start <= tx.date <= window_end


def select_best_duplicate_candidate(
    capture: PendingCaptureResponse,
    transactions: list[TransactionResponse],
    *,
    claimed_transaction_ids: set[str] | None = None,
) -> DuplicateCandidateSummary | None:
    """Pick the closest-in-date unclaimed expense matching capture's total_paid within ±1 calendar day."""
    order_date = dt.date.fromisoformat(capture.order_date)
    candidates = [
        tx
        for tx in transactions
        if matches_duplicate_transaction(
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


def resolve_itemized_date_range(
    *,
    period: ReportPeriod,
    today: dt.date | None,
    start_date: dt.date | None,
    end_date: dt.date | None,
) -> tuple[dt.date, dt.date]:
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
        return start_date, end_date
    ref_date = today or get_current_date()
    range_start, range_end, _, _ = _period_bounds(period, ref_date)
    return range_start, range_end


def build_itemized_stats_response(
    *,
    captures: list[PendingCaptureResponse],
    tx_dates_by_id: dict[str, dt.date],
    period: ReportPeriod,
    range_start: dt.date,
    range_end: dt.date,
    top_limit: int,
) -> ItemizedStatsResponse:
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

        effective_date = tx_dates_by_id.get(tx_id)
        if effective_date is None or not (range_start <= effective_date <= range_end):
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


def _unavailable_error() -> ApiHttpError:
    return ApiHttpError(
        503,
        "PENDING_CAPTURE_STORE_UNAVAILABLE",
        "Pending Capture store is temporarily unavailable.",
    )


def _extract_pg_error(response: httpx.Response) -> tuple[str | None, str]:
    try:
        payload = response.json()
    except ValueError:
        return None, ""
    if isinstance(payload, dict):
        code = payload.get("code")
        message = str(payload.get("message") or "")
        return (str(code) if code is not None else None), message
    return None, ""


def _raise_for_rpc_error(response: httpx.Response) -> None:
    pg_code, message = _extract_pg_error(response)
    if pg_code == "22P02":
        raise ApiHttpError(
            400,
            "INVALID_IDENTIFIER",
            "Invalid UUID identifier for Pending Capture operation.",
        )
    if message.startswith("PENDING_CAPTURE_NOT_FOUND"):
        raise ApiHttpError(404, "PENDING_CAPTURE_NOT_FOUND", "Pending Capture not found.")
    if message.startswith("PENDING_CAPTURE_ALREADY_RESOLVED:"):
        status_val = message.split(":", 1)[1]
        raise ApiHttpError(
            409,
            "PENDING_CAPTURE_ALREADY_RESOLVED",
            f"Pending Capture is already {status_val}.",
        )
    if message.startswith("INVALID_ORDER_ITEM_ID:"):
        item_id = message.split(":", 1)[1]
        raise ApiHttpError(
            422,
            "INVALID_ORDER_ITEM_ID",
            f"Order Item {item_id} does not belong to this Pending Capture.",
        )
    if message.startswith("TARGET_TRANSACTION_NOT_FOUND"):
        raise ApiHttpError(404, "TARGET_TRANSACTION_NOT_FOUND", "Target transaction not found.")
    if message.startswith("INVALID_TARGET_TRANSACTION"):
        raise ApiHttpError(
            422,
            "INVALID_TARGET_TRANSACTION",
            "Order Items can only be attached to an expense transaction.",
        )
    if message.startswith("TARGET_TRANSACTION_ALREADY_CLAIMED"):
        raise ApiHttpError(
            409,
            "TARGET_TRANSACTION_ALREADY_CLAIMED",
            "Target transaction is already linked to another captured order.",
        )
    if message.startswith("TARGET_TRANSACTION_MISMATCH"):
        raise ApiHttpError(
            422,
            "TARGET_TRANSACTION_MISMATCH",
            "Target transaction must match capture amount within ±1 calendar day.",
        )
    if pg_code == "23505":
        raise ApiHttpError(
            409,
            "TARGET_TRANSACTION_ALREADY_CLAIMED",
            "Target transaction is already linked to another captured order.",
        )
    raise _unavailable_error()


def _row_to_order_item(row: dict[str, Any]) -> OrderItemResponse:
    tx_id = row.get("transaction_id")
    return OrderItemResponse(
        id=str(row["id"]),
        name=str(row["name"]),
        quantity=int(row["quantity"]),
        unit_price=int(row["unit_price"]),
        line_total=int(row["line_total"]),
        item_category=row["item_category"],
        transaction_id=str(tx_id) if tx_id is not None else None,
    )


def _row_to_pending_capture(row: dict[str, Any]) -> PendingCaptureResponse:
    raw_items = row.get("order_items") or []
    order_items = [_row_to_order_item(item) for item in raw_items if isinstance(item, dict)]
    confirmed_tx_id = row.get("confirmed_transaction_id")
    return PendingCaptureResponse(
        id=str(row["id"]),
        source=row["source"],
        platform=str(row["platform"]),
        external_order_id=row.get("external_order_id"),
        merchant=str(row["merchant"]),
        order_date=str(row["order_date"]),
        total_paid=int(row["total_paid"]),
        shipping_fee=int(row["shipping_fee"]),
        discount_total=int(row["discount_total"]),
        payment_method=row["payment_method"],
        needs_review=bool(row["needs_review"]),
        review_reason=row.get("review_reason"),
        status=row["status"],
        confirmed_transaction_id=str(confirmed_tx_id) if confirmed_tx_id is not None else None,
        order_items=order_items,
        created_at=str(row["created_at"]),
    )


def _attach_duplicate_candidate(
    capture: PendingCaptureResponse,
    transactions: list[TransactionResponse],
    *,
    claimed_transaction_ids: set[str],
) -> PendingCaptureResponse:
    candidate = select_best_duplicate_candidate(
        capture, transactions, claimed_transaction_ids=claimed_transaction_ids
    )
    return capture.model_copy(
        update={
            "matched_transaction_id": candidate.id if candidate is not None else None,
            "duplicate_candidate": candidate,
        }
    )


def _row_to_transaction(row: dict[str, Any]) -> TransactionResponse:
    raw_date = row["occurred_on"]
    parsed_date = raw_date if isinstance(raw_date, dt.date) else dt.date.fromisoformat(str(raw_date))
    raw_created = row["created_at"]
    parsed_created = (
        raw_created
        if isinstance(raw_created, dt.datetime)
        else dt.datetime.fromisoformat(str(raw_created).replace("Z", "+00:00"))
    )
    return TransactionResponse(
        id=str(row["id"]),
        amount=int(row["amount_vnd"]),
        kind=row["kind"],
        category=str(row["category"]),
        date=parsed_date,
        note=row.get("note"),
        idempotency_key=str(row["idempotency_key"]),
        created_at=parsed_created,
    )


class SupabasePendingCaptureStore:
    """Supabase PostgREST/RPC-backed store for Pending Captures, Order Items, and audit events."""

    def __init__(
        self,
        settings: SupabaseSettings,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout_seconds: float = _DEFAULT_TIMEOUT_SECONDS,
        now_fn: Callable[[], dt.datetime] | None = None,
    ) -> None:
        self._base_url = settings.url.rstrip("/")
        self._service_role_key = settings.service_role_key
        self._transport = transport
        self._timeout = httpx.Timeout(timeout_seconds)
        self._now_fn = now_fn or (lambda: dt.datetime.now(dt.timezone.utc))
        self._inflight_lock = threading.Lock()
        self._inflight_message_ids: set[tuple[str, str]] = set()

    def _headers(self, *, prefer: str | None = None, json_body: bool = False) -> dict[str, str]:
        secret = self._service_role_key.get_secret_value()
        headers = {
            "apikey": secret,
            "Authorization": f"Bearer {secret}",
            "Accept": "application/json",
        }
        if json_body:
            headers["Content-Type"] = "application/json"
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: list[tuple[str, str]] | dict[str, str] | None = None,
        json_payload: dict[str, Any] | None = None,
        prefer: str | None = None,
    ) -> httpx.Response:
        url = f"{self._base_url}/rest/v1/{path.lstrip('/')}"
        query_params = (
            httpx.QueryParams(tuple(params))
            if isinstance(params, list)
            else httpx.QueryParams(params)
            if params is not None
            else None
        )
        try:
            with httpx.Client(transport=self._transport, timeout=self._timeout) as client:
                return client.request(
                    method,
                    url,
                    params=query_params,
                    json=json_payload,
                    headers=self._headers(prefer=prefer, json_body=json_payload is not None),
                )
        except httpx.HTTPError as exc:
            raise _unavailable_error() from exc

    def _decode_json(self, response: httpx.Response) -> Any:
        if response.status_code >= 400:
            _raise_for_rpc_error(response)
        try:
            return response.json()
        except ValueError as exc:
            raise _unavailable_error() from exc

    def _decode_rows(self, response: httpx.Response) -> list[dict[str, Any]]:
        data = self._decode_json(response)
        if isinstance(data, dict):
            return [data]
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict)]
        raise _unavailable_error()

    def try_reserve_message_id(
        self, owner_id: str, message_id: str | None
    ) -> Literal["reserved", "committed", "inflight"]:
        if not owner_id or not message_id:
            return "reserved"

        response = self._request(
            "GET",
            "inbound_email_events",
            params={
                "select": "id",
                "owner_id": f"eq.{owner_id}",
                "message_id": f"eq.{message_id}",
                "limit": "1",
            },
        )
        rows = self._decode_rows(response)
        if rows:
            return "committed"

        key = (owner_id, message_id)
        with self._inflight_lock:
            if key in self._inflight_message_ids:
                return "inflight"
            self._inflight_message_ids.add(key)
            return "reserved"

    def release_message_id(self, owner_id: str, message_id: str | None) -> None:
        if not owner_id or not message_id:
            return
        with self._inflight_lock:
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
        response = self._request(
            "POST",
            "inbound_email_events",
            json_payload={
                "owner_id": owner_id,
                "alias_email": alias_email,
                "message_id": message_id,
                "external_order_id": external_order_id,
                "status": status,
                "reason": reason,
            },
            prefer="return=representation",
        )
        if response.status_code == 409:
            pg_code, _ = _extract_pg_error(response)
            if pg_code == "23505":
                return InboundEmailEventRecord(
                    id=str(uuid.uuid4()),
                    owner_id=owner_id,
                    alias_email=alias_email,
                    message_id=message_id,
                    external_order_id=external_order_id,
                    status=status,
                    reason=reason,
                    received_at=self._now_fn(),
                )
        rows = self._decode_rows(response)
        if not rows:
            raise _unavailable_error()
        row = rows[0]
        raw_received = row.get("received_at")
        received_at = (
            dt.datetime.fromisoformat(str(raw_received).replace("Z", "+00:00"))
            if raw_received
            else self._now_fn()
        )
        return InboundEmailEventRecord(
            id=str(row["id"]),
            owner_id=str(row["owner_id"]) if row.get("owner_id") is not None else None,
            alias_email=str(row.get("alias_email") or alias_email),
            message_id=row.get("message_id"),
            external_order_id=row.get("external_order_id"),
            status=str(row["status"]),
            reason=row.get("reason"),
            received_at=received_at,
        )

    def _fetch_transactions_for_owner(
        self,
        owner_id: str,
        *,
        start_date: dt.date | None = None,
        end_date: dt.date | None = None,
    ) -> list[TransactionResponse]:
        params: list[tuple[str, str]] = [
            (
                "select",
                "id,kind,amount_vnd,category,occurred_on,note,idempotency_key,created_at",
            ),
            ("owner_id", f"eq.{owner_id}"),
            ("kind", "eq.expense"),
            ("deleted_at", "is.null"),
        ]
        if start_date is not None:
            params.append(("occurred_on", f"gte.{start_date.isoformat()}"))
        if end_date is not None:
            params.append(("occurred_on", f"lte.{end_date.isoformat()}"))
        response = self._request("GET", "transactions", params=params)
        rows = self._decode_rows(response)
        return [_row_to_transaction(row) for row in rows]

    def _fetch_claimed_transaction_ids(self, owner_id: str) -> set[str]:
        response = self._request(
            "GET",
            "pending_captures",
            params={
                "select": "confirmed_transaction_id",
                "owner_id": f"eq.{owner_id}",
                "status": "in.(confirmed,attached)",
                "confirmed_transaction_id": "not.is.null",
            },
        )
        rows = self._decode_rows(response)
        return {
            str(row["confirmed_transaction_id"])
            for row in rows
            if row.get("confirmed_transaction_id") is not None
        }

    def persist_ingested_capture(
        self,
        *,
        owner_id: str,
        alias_email: str,
        source: Literal["shopee_email", "sample_test"],
        platform: str,
        parsed: ParsedShopeeEmail,
        needs_review: bool,
        review_reason: str | None,
        message_id: str | None,
        repo: InMemoryRepository,
    ) -> tuple[PendingCaptureResponse | None, EmailWebhookResponse]:
        del repo  # SupabasePendingCaptureStore matches duplicates against public.transactions
        order_date = (parsed.order_date or self._now_fn().astimezone(LOCAL_TZ).date()).isoformat()
        items_payload = [
            {
                "name": item.name,
                "quantity": item.quantity,
                "unit_price": item.unit_price,
                "line_total": item.line_total,
                "item_category": item.item_category,
            }
            for item in parsed.items
        ]
        response = self._request(
            "POST",
            "rpc/create_pending_capture_with_items",
            json_payload={
                "p_owner_id": owner_id,
                "p_alias_email": alias_email,
                "p_source": source,
                "p_platform": platform,
                "p_external_order_id": parsed.external_order_id,
                "p_merchant": parsed.merchant,
                "p_order_date": order_date,
                "p_total_paid": parsed.total_paid,
                "p_shipping_fee": parsed.shipping_fee,
                "p_discount_total": parsed.discount_total,
                "p_payment_method": parsed.payment_method,
                "p_needs_review": needs_review,
                "p_review_reason": review_reason,
                "p_message_id": message_id,
                "p_items": items_payload,
            },
        )
        data = self._decode_json(response)
        if not isinstance(data, dict):
            raise _unavailable_error()

        if data.get("outcome") == "deduplicated":
            existing_id = data.get("existing_capture_id")
            return None, EmailWebhookResponse(
                status="deduplicated",
                reason=str(data.get("reason") or "duplicate_external_order_id"),
                pending_capture_id=str(existing_id) if existing_id is not None else None,
            )

        raw_capture = data.get("capture")
        if not isinstance(raw_capture, dict):
            raise _unavailable_error()
        capture = _row_to_pending_capture(raw_capture)

        parsed_order_date = dt.date.fromisoformat(capture.order_date)
        win_start, win_end = duplicate_date_window(parsed_order_date)
        txs = self._fetch_transactions_for_owner(owner_id, start_date=win_start, end_date=win_end)
        claimed_ids = self._fetch_claimed_transaction_ids(owner_id)
        enriched = _attach_duplicate_candidate(
            capture, txs, claimed_transaction_ids=claimed_ids
        )
        return enriched, EmailWebhookResponse(
            status="pending_capture_created",
            reason=review_reason,
            pending_capture_id=enriched.id,
        )

    def list_pending_captures(
        self, owner_id: str, *, repo: InMemoryRepository
    ) -> PendingCaptureListResponse:
        del repo  # Authoritative transactions live in public.transactions
        response = self._request(
            "GET",
            "pending_captures",
            params={
                "select": _PENDING_CAPTURE_SELECT,
                "owner_id": f"eq.{owner_id}",
                "status": "eq.pending",
                "order": "created_at.desc",
            },
        )
        rows = self._decode_rows(response)
        captures = [_row_to_pending_capture(row) for row in rows]
        if not captures:
            return PendingCaptureListResponse(items=[], total_count=0, total_amount=0)

        claimed_ids = self._fetch_claimed_transaction_ids(owner_id)
        dates = [dt.date.fromisoformat(c.order_date) for c in captures]
        win_start, _ = duplicate_date_window(min(dates))
        _, win_end = duplicate_date_window(max(dates))
        txs = self._fetch_transactions_for_owner(owner_id, start_date=win_start, end_date=win_end)

        enriched = [
            _attach_duplicate_candidate(cap, txs, claimed_transaction_ids=claimed_ids)
            for cap in captures
        ]

        return PendingCaptureListResponse(
            items=enriched,
            total_count=len(enriched),
            total_amount=sum(item.total_paid for item in enriched),
        )

    def _fetch_single_capture_summary(self, owner_id: str, capture_id: str) -> dict[str, Any]:
        response = self._request(
            "GET",
            "pending_captures",
            params={
                "select": "id,status,merchant,external_order_id,order_date,total_paid",
                "id": f"eq.{capture_id}",
                "owner_id": f"eq.{owner_id}",
                "limit": "1",
            },
        )
        rows = self._decode_rows(response)
        if not rows:
            raise ApiHttpError(404, "PENDING_CAPTURE_NOT_FOUND", "Pending Capture not found.")
        return rows[0]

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
        if payload.action == "IGNORE":
            response = self._request(
                "POST",
                "rpc/ignore_pending_capture",
                json_payload={
                    "p_owner_id": owner_id,
                    "p_capture_id": capture_id,
                    "p_item_categories": payload.item_categories,
                },
            )
            data = self._decode_json(response)
            if not isinstance(data, dict) or not isinstance(data.get("pending_capture"), dict):
                raise _unavailable_error()
            return PendingCaptureReviewResponse(
                pending_capture=_row_to_pending_capture(data["pending_capture"]),
                transaction=None,
                budget_summary=repo.get_budget_summary(owner_id),
            )

        if payload.action == "ATTACH":
            target_tx_id = (payload.target_transaction_id or "").strip()
            if not target_tx_id:
                raise ApiHttpError(
                    422,
                    "TARGET_TRANSACTION_REQUIRED",
                    "target_transaction_id is required when action is ATTACH.",
                )
            response = self._request(
                "POST",
                "rpc/attach_pending_capture",
                json_payload={
                    "p_owner_id": owner_id,
                    "p_capture_id": capture_id,
                    "p_target_transaction_id": target_tx_id,
                    "p_item_categories": payload.item_categories,
                },
            )
            data = self._decode_json(response)
            if (
                not isinstance(data, dict)
                or not isinstance(data.get("pending_capture"), dict)
                or not isinstance(data.get("transaction"), dict)
            ):
                raise _unavailable_error()
            updated_capture = _row_to_pending_capture(data["pending_capture"])
            target_tx = _row_to_transaction(data["transaction"])
            if on_items_attached is not None:
                on_items_attached(owner_id)
            return PendingCaptureReviewResponse(
                pending_capture=updated_capture,
                transaction=target_tx,
                budget_summary=repo.get_budget_summary(owner_id),
            )

        # action == "CONFIRM": validate financial rules in Python before invoking RPC.
        summary_row = self._fetch_single_capture_summary(owner_id, capture_id)
        if summary_row["status"] != "pending":
            raise ApiHttpError(
                409,
                "PENDING_CAPTURE_ALREADY_RESOLVED",
                f"Pending Capture is already {summary_row['status']}.",
            )

        resolved_amount = (
            payload.amount if payload.amount is not None else int(summary_row["total_paid"])
        )
        resolved_category = (
            payload.category.strip()
            if payload.category is not None and payload.category.strip()
            else "shopping"
        )
        resolved_date = payload.date or dt.date.fromisoformat(str(summary_row["order_date"]))
        ext_order_id = summary_row.get("external_order_id")
        merchant = str(summary_row["merchant"])
        default_note = f"{merchant} #{ext_order_id}" if ext_order_id else merchant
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
        if not _CATEGORY_RE.fullmatch(resolved_category):
            raise ApiHttpError(
                422,
                "INVALID_TRANSACTION_CATEGORY",
                "Category must match lowercase snake_case format.",
            )
        try:
            check_transaction_date(resolved_date, get_current_date())
            hit = large_amount("expense", resolved_amount)
            if hit is not None and not payload.confirm_large_amount:
                raise LargeAmountConfirmationRequired(hit)
        except FinancialInputError as exc:
            raise ApiHttpError(422, exc.code, exc.message) from exc

        response = self._request(
            "POST",
            "rpc/confirm_pending_capture",
            json_payload={
                "p_owner_id": owner_id,
                "p_capture_id": capture_id,
                "p_amount": resolved_amount,
                "p_category": resolved_category,
                "p_occurred_on": resolved_date.isoformat(),
                "p_note": resolved_note,
                "p_item_categories": payload.item_categories,
            },
        )
        data = self._decode_json(response)
        if (
            not isinstance(data, dict)
            or not isinstance(data.get("pending_capture"), dict)
            or not isinstance(data.get("transaction"), dict)
        ):
            raise _unavailable_error()

        updated_capture = _row_to_pending_capture(data["pending_capture"])
        created_tx = _row_to_transaction(data["transaction"])

        try:
            repo.mirror_transaction(owner_id, created_tx)
        except Exception as exc:
            logger.warning(
                "Best-effort InMemoryRepository mirror failed for transaction %s: %s",
                created_tx.id,
                exc,
            )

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
        del repo  # Authoritative transactions live in public.transactions
        range_start, range_end = resolve_itemized_date_range(
            period=period,
            today=today,
            start_date=start_date,
            end_date=end_date,
        )
        response = self._request(
            "GET",
            "pending_captures",
            params={
                "select": _PENDING_CAPTURE_SELECT,
                "owner_id": f"eq.{owner_id}",
                "status": "in.(confirmed,attached)",
            },
        )
        captures = [_row_to_pending_capture(row) for row in self._decode_rows(response)]
        if not captures:
            return build_itemized_stats_response(
                captures=[],
                tx_dates_by_id={},
                period=period,
                range_start=range_start,
                range_end=range_end,
                top_limit=top_limit,
            )

        txs = self._fetch_transactions_for_owner(
            owner_id, start_date=range_start, end_date=range_end
        )
        tx_dates_by_id = {tx.id: tx.date for tx in txs}
        return build_itemized_stats_response(
            captures=captures,
            tx_dates_by_id=tx_dates_by_id,
            period=period,
            range_start=range_start,
            range_end=range_end,
            top_limit=top_limit,
        )
