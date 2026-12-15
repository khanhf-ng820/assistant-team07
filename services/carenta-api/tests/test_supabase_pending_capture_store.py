"""Tests for SupabasePendingCaptureStore and PostgREST/RPC persistence boundary (#155)."""

from __future__ import annotations

import datetime as dt
import json
import uuid
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from pydantic import SecretStr

from app.auth import AuthConfig
from app.email_ingest import (
    PendingCaptureReviewRequest,
    build_sample_shopee_email_payload,
)
from app.errors import ApiHttpError
from app.forwarding_alias_store import SupabaseForwardingAliasStore
from app.main import create_app
from app.pending_capture_store import SupabasePendingCaptureStore
from app.repository import InMemoryRepository
from app.settings import SupabaseSettings
from app.shopee_parser import ParsedOrderItem, ParsedShopeeEmail
from tests.conftest import TEST_JWT_SECRET, asgi_request, make_hs256_token


def _make_settings() -> SupabaseSettings:
    return SupabaseSettings(
        url="https://proj.supabase.co",
        anon_key=SecretStr("anon-key-placeholder"),
        service_role_key=SecretStr("service-role-secret-value"),
    )


@dataclass
class FakePendingCapturePostgREST:
    pending_captures: list[dict] = field(default_factory=list)
    order_items: list[dict] = field(default_factory=list)
    inbound_email_events: list[dict] = field(default_factory=list)
    transactions: list[dict] = field(default_factory=list)
    forwarding_aliases: list[dict] = field(default_factory=list)
    fail_with_exception: Exception | None = None
    fail_status: int | None = None
    fail_body: dict | None = None
    requests: list[tuple[str, str]] = field(default_factory=list)
    _counter: int = 0

    def _next_iso(self) -> str:
        self._counter += 1
        return dt.datetime(2026, 12, 15, 4, 0, self._counter, tzinfo=dt.timezone.utc).isoformat()

    def _items_for_capture(self, capture_id: str) -> list[dict]:
        return [dict(it) for it in self.order_items if it["pending_capture_id"] == capture_id]

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append((request.method, str(request.url)))
        assert request.headers.get("apikey") == "service-role-secret-value"
        assert request.headers.get("authorization") == "Bearer service-role-secret-value"

        if self.fail_with_exception is not None:
            raise self.fail_with_exception
        if self.fail_status is not None:
            return httpx.Response(self.fail_status, json=self.fail_body or {"message": "error"})

        parsed = urlparse(str(request.url))
        qs = parse_qs(parsed.query)

        # --- Forwarding aliases (for E2E create_app test) ---
        if parsed.path == "/rest/v1/forwarding_aliases":
            if request.method == "GET":
                if "alias_email" in qs:
                    target = qs["alias_email"][0].removeprefix("eq.").lower()
                    matches = [
                        dict(r)
                        for r in self.forwarding_aliases
                        if r["alias_email"] == target and r["is_active"]
                    ]
                    return httpx.Response(200, json=matches)
                if "owner_id" in qs:
                    owner = qs["owner_id"][0].removeprefix("eq.")
                    matches = [
                        dict(r)
                        for r in self.forwarding_aliases
                        if r["owner_id"] == owner and r["is_active"]
                    ]
                    return httpx.Response(200, json=matches)
            if request.method == "POST":
                body = json.loads(request.content.decode("utf-8"))
                now_iso = self._next_iso()
                row = {
                    "id": str(uuid.uuid4()),
                    "owner_id": body["owner_id"],
                    "alias_local_part": body["alias_local_part"],
                    "alias_email": body["alias_email"],
                    "is_active": True,
                    "verification_code": None,
                    "verification_link": None,
                    "verification_received_at": None,
                    "revoked_at": None,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
                self.forwarding_aliases.append(row)
                return httpx.Response(201, json=[dict(row)])

        # --- inbound_email_events ---
        if parsed.path == "/rest/v1/inbound_email_events":
            if request.method == "GET":
                owner_f = qs.get("owner_id", [""])[0].removeprefix("eq.")
                msg_f = qs.get("message_id", [""])[0].removeprefix("eq.")
                matches = [
                    dict(r)
                    for r in self.inbound_email_events
                    if r.get("owner_id") == owner_f and r.get("message_id") == msg_f
                ]
                return httpx.Response(200, json=matches)
            if request.method == "POST":
                body = json.loads(request.content.decode("utf-8"))
                owner_id = body.get("owner_id")
                message_id = body.get("message_id")
                if owner_id and message_id:
                    for existing in self.inbound_email_events:
                        if existing.get("owner_id") == owner_id and existing.get("message_id") == message_id:
                            return httpx.Response(409, json={"code": "23505", "message": "duplicate key"})
                row = {
                    "id": str(uuid.uuid4()),
                    "owner_id": owner_id,
                    "alias_email": body.get("alias_email"),
                    "message_id": message_id,
                    "external_order_id": body.get("external_order_id"),
                    "status": body["status"],
                    "reason": body.get("reason"),
                    "received_at": self._next_iso(),
                }
                self.inbound_email_events.append(row)
                return httpx.Response(201, json=[dict(row)])

        # --- pending_captures ---
        if parsed.path == "/rest/v1/pending_captures" and request.method == "GET":
            owner_f = qs.get("owner_id", [""])[0].removeprefix("eq.")
            id_f = qs.get("id", [""])[0].removeprefix("eq.")
            status_raw = qs.get("status", [""])[0]
            confirmed_tx_f = qs.get("confirmed_transaction_id", [""])[0]
            rows = [r for r in self.pending_captures if r["owner_id"] == owner_f]
            if id_f:
                rows = [r for r in rows if r["id"] == id_f]
            if status_raw.startswith("eq."):
                target_status = status_raw.removeprefix("eq.")
                rows = [r for r in rows if r["status"] == target_status]
            elif status_raw.startswith("in.(") and status_raw.endswith(")"):
                allowed = {s.strip() for s in status_raw[4:-1].split(",")}
                rows = [r for r in rows if r["status"] in allowed]
            if confirmed_tx_f == "not.is.null":
                rows = [r for r in rows if r.get("confirmed_transaction_id") is not None]
            out = []
            for r in rows:
                copy = dict(r)
                copy["order_items"] = self._items_for_capture(r["id"])
                out.append(copy)
            return httpx.Response(200, json=out)

        # --- transactions ---
        if parsed.path == "/rest/v1/transactions" and request.method == "GET":
            owner_f = qs.get("owner_id", [""])[0].removeprefix("eq.")
            kind_f = qs.get("kind", [""])[0].removeprefix("eq.")
            deleted_f = qs.get("deleted_at", [""])[0]
            rows = [r for r in self.transactions if r["owner_id"] == owner_f]
            if kind_f:
                rows = [r for r in rows if r["kind"] == kind_f]
            if deleted_f == "is.null":
                rows = [r for r in rows if r.get("deleted_at") is None]
            for cond in qs.get("occurred_on", []):
                if cond.startswith("gte."):
                    bound = cond.removeprefix("gte.")
                    rows = [r for r in rows if r["occurred_on"] >= bound]
                elif cond.startswith("lte."):
                    bound = cond.removeprefix("lte.")
                    rows = [r for r in rows if r["occurred_on"] <= bound]
            return httpx.Response(200, json=[dict(r) for r in rows])

        # --- RPC: create_pending_capture_with_items ---
        if parsed.path == "/rest/v1/rpc/create_pending_capture_with_items" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["p_owner_id"]
            msg_id = (body.get("p_message_id") or "").strip() or None
            order_id_raw = (body.get("p_external_order_id") or "").strip().upper() or None
            platform = body["p_platform"]

            if msg_id:
                for ev in self.inbound_email_events:
                    if ev.get("owner_id") == owner_id and ev.get("message_id") == msg_id:
                        return httpx.Response(
                            200,
                            json={
                                "outcome": "deduplicated",
                                "reason": "duplicate_message_id",
                                "existing_capture_id": None,
                                "capture": None,
                            },
                        )

            if order_id_raw:
                for cap in self.pending_captures:
                    if (
                        cap["owner_id"] == owner_id
                        and cap["platform"] == platform
                        and cap.get("external_order_id") == order_id_raw
                    ):
                        self.inbound_email_events.append(
                            {
                                "id": str(uuid.uuid4()),
                                "owner_id": owner_id,
                                "alias_email": body["p_alias_email"].lower(),
                                "message_id": msg_id,
                                "external_order_id": order_id_raw,
                                "status": "deduplicated",
                                "reason": "duplicate_external_order_id",
                                "received_at": self._next_iso(),
                            }
                        )
                        return httpx.Response(
                            200,
                            json={
                                "outcome": "deduplicated",
                                "reason": "duplicate_external_order_id",
                                "existing_capture_id": cap["id"],
                                "capture": None,
                            },
                        )

            now_iso = self._next_iso()
            cap_id = str(uuid.uuid4())
            cap = {
                "id": cap_id,
                "owner_id": owner_id,
                "source": body["p_source"],
                "platform": platform,
                "external_order_id": order_id_raw,
                "merchant": body["p_merchant"],
                "order_date": body["p_order_date"],
                "total_paid": body["p_total_paid"],
                "shipping_fee": body["p_shipping_fee"],
                "discount_total": body["p_discount_total"],
                "payment_method": body["p_payment_method"],
                "needs_review": body["p_needs_review"],
                "review_reason": body.get("p_review_reason"),
                "status": "pending",
                "confirmed_transaction_id": None,
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            self.pending_captures.insert(0, cap)
            created_items = []
            for item in body.get("p_items") or []:
                oi = {
                    "id": str(uuid.uuid4()),
                    "owner_id": owner_id,
                    "pending_capture_id": cap_id,
                    "transaction_id": None,
                    "name": item["name"],
                    "quantity": item["quantity"],
                    "unit_price": item["unit_price"],
                    "line_total": item["line_total"],
                    "item_category": item["item_category"],
                    "created_at": now_iso,
                }
                self.order_items.append(oi)
                created_items.append(dict(oi))
            self.inbound_email_events.append(
                {
                    "id": str(uuid.uuid4()),
                    "owner_id": owner_id,
                    "alias_email": body["p_alias_email"].lower(),
                    "message_id": msg_id,
                    "external_order_id": order_id_raw,
                    "status": "pending_capture_created",
                    "reason": body.get("p_review_reason"),
                    "received_at": now_iso,
                }
            )
            payload = dict(cap)
            payload["order_items"] = created_items
            return httpx.Response(
                200,
                json={
                    "outcome": "created",
                    "reason": body.get("p_review_reason"),
                    "existing_capture_id": None,
                    "capture": payload,
                },
            )

        # --- RPC: confirm_pending_capture ---
        if parsed.path == "/rest/v1/rpc/confirm_pending_capture" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["p_owner_id"]
            cap_id = body["p_capture_id"]
            item_cats = body.get("p_item_categories") or {}
            cap = next(
                (c for c in self.pending_captures if c["id"] == cap_id and c["owner_id"] == owner_id),
                None,
            )
            if cap is None:
                return httpx.Response(400, json={"code": "P0002", "message": "PENDING_CAPTURE_NOT_FOUND"})
            if cap["status"] != "pending":
                return httpx.Response(
                    400,
                    json={"code": "P0001", "message": f"PENDING_CAPTURE_ALREADY_RESOLVED:{cap['status']}"},
                )
            valid_ids = {it["id"] for it in self.order_items if it["pending_capture_id"] == cap_id}
            for item_id in item_cats:
                if item_id not in valid_ids:
                    return httpx.Response(
                        400,
                        json={"code": "P0001", "message": f"INVALID_ORDER_ITEM_ID:{item_id}"},
                    )
            tx = {
                "id": str(uuid.uuid4()),
                "owner_id": owner_id,
                "kind": "expense",
                "amount_vnd": body["p_amount"],
                "category": body["p_category"],
                "occurred_on": body["p_occurred_on"],
                "note": body.get("p_note"),
                "source": "email",
                "idempotency_key": f"pending-capture:{cap_id}",
                "created_at": self._next_iso(),
                "deleted_at": None,
            }
            self.transactions.append(tx)
            for it in self.order_items:
                if it["pending_capture_id"] == cap_id:
                    it["transaction_id"] = tx["id"]
                    if it["id"] in item_cats:
                        it["item_category"] = item_cats[it["id"]]
            cap["status"] = "confirmed"
            cap["confirmed_transaction_id"] = tx["id"]
            cap_copy = dict(cap)
            cap_copy["order_items"] = self._items_for_capture(cap_id)
            return httpx.Response(200, json={"pending_capture": cap_copy, "transaction": dict(tx)})

        # --- RPC: attach_pending_capture ---
        if parsed.path == "/rest/v1/rpc/attach_pending_capture" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["p_owner_id"]
            cap_id = body["p_capture_id"]
            tx_id = body["p_target_transaction_id"]
            item_cats = body.get("p_item_categories") or {}
            cap = next(
                (c for c in self.pending_captures if c["id"] == cap_id and c["owner_id"] == owner_id),
                None,
            )
            if cap is None:
                return httpx.Response(400, json={"code": "P0002", "message": "PENDING_CAPTURE_NOT_FOUND"})
            if cap["status"] != "pending":
                return httpx.Response(
                    400,
                    json={"code": "P0001", "message": f"PENDING_CAPTURE_ALREADY_RESOLVED:{cap['status']}"},
                )
            valid_ids = {it["id"] for it in self.order_items if it["pending_capture_id"] == cap_id}
            for item_id in item_cats:
                if item_id not in valid_ids:
                    return httpx.Response(
                        400,
                        json={"code": "P0001", "message": f"INVALID_ORDER_ITEM_ID:{item_id}"},
                    )
            tx = next(
                (
                    t
                    for t in self.transactions
                    if t["id"] == tx_id and t["owner_id"] == owner_id and t.get("deleted_at") is None
                ),
                None,
            )
            if tx is None:
                return httpx.Response(400, json={"code": "P0002", "message": "TARGET_TRANSACTION_NOT_FOUND"})
            if tx["kind"] != "expense":
                return httpx.Response(400, json={"code": "P0001", "message": "INVALID_TARGET_TRANSACTION"})
            if any(
                c["owner_id"] == owner_id
                and c["confirmed_transaction_id"] == tx_id
                and c["status"] in ("confirmed", "attached")
                for c in self.pending_captures
            ):
                return httpx.Response(
                    400, json={"code": "P0001", "message": "TARGET_TRANSACTION_ALREADY_CLAIMED"}
                )
            order_date = dt.date.fromisoformat(cap["order_date"])
            tx_date = dt.date.fromisoformat(tx["occurred_on"])
            if tx["amount_vnd"] != cap["total_paid"] or abs((tx_date - order_date).days) > 1:
                return httpx.Response(400, json={"code": "P0001", "message": "TARGET_TRANSACTION_MISMATCH"})
            for it in self.order_items:
                if it["pending_capture_id"] == cap_id:
                    it["transaction_id"] = tx["id"]
                    if it["id"] in item_cats:
                        it["item_category"] = item_cats[it["id"]]
            cap["status"] = "attached"
            cap["confirmed_transaction_id"] = tx["id"]
            cap_copy = dict(cap)
            cap_copy["order_items"] = self._items_for_capture(cap_id)
            return httpx.Response(200, json={"pending_capture": cap_copy, "transaction": dict(tx)})

        # --- RPC: ignore_pending_capture ---
        if parsed.path == "/rest/v1/rpc/ignore_pending_capture" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["p_owner_id"]
            cap_id = body["p_capture_id"]
            item_cats = body.get("p_item_categories") or {}
            cap = next(
                (c for c in self.pending_captures if c["id"] == cap_id and c["owner_id"] == owner_id),
                None,
            )
            if cap is None:
                return httpx.Response(400, json={"code": "P0002", "message": "PENDING_CAPTURE_NOT_FOUND"})
            if cap["status"] != "pending":
                return httpx.Response(
                    400,
                    json={"code": "P0001", "message": f"PENDING_CAPTURE_ALREADY_RESOLVED:{cap['status']}"},
                )
            valid_ids = {it["id"] for it in self.order_items if it["pending_capture_id"] == cap_id}
            for item_id in item_cats:
                if item_id not in valid_ids:
                    return httpx.Response(
                        400,
                        json={"code": "P0001", "message": f"INVALID_ORDER_ITEM_ID:{item_id}"},
                    )
            cap["status"] = "ignored"
            cap_copy = dict(cap)
            cap_copy["order_items"] = self._items_for_capture(cap_id)
            return httpx.Response(200, json={"pending_capture": cap_copy, "transaction": None})

        return httpx.Response(404, json={"message": f"unhandled {request.method} {parsed.path}"})


def _parsed_order(*, order_id: str = "261215ABCXYZ", total_paid: int = 120000) -> ParsedShopeeEmail:
    return ParsedShopeeEmail(
        external_order_id=order_id,
        merchant="Shopee",
        order_date=dt.date(2026, 12, 14),
        total_paid=total_paid,
        shipping_fee=15000,
        discount_total=5000,
        payment_method="shopeepay",
        items=[
            ParsedOrderItem(
                name="Sổ tay A5",
                quantity=2,
                unit_price=55000,
                line_total=110000,
                item_category="study",
            )
        ],
    )


def test_supabase_pending_store_persists_and_deduplicates_across_restarts():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store1 = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    assert store1.try_reserve_message_id(owner_id, "msg-001") == "reserved"
    assert store1.try_reserve_message_id(owner_id, "msg-001") == "inflight"
    created, webhook_res = store1.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(),
        needs_review=False,
        review_reason=None,
        message_id="msg-001",
        repo=repo,
    )
    store1.release_message_id(owner_id, "msg-001")

    assert created is not None
    assert webhook_res.status == "pending_capture_created"
    assert len(created.order_items) == 1

    # Simulate process restart with a fresh store instance backed by the same DB state
    store2 = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    assert store2.try_reserve_message_id(owner_id, "msg-001") == "committed"

    # Different message_id with same external_order_id deduplicates against pending_captures
    dup_cap, dup_res = store2.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(),
        needs_review=False,
        review_reason=None,
        message_id="msg-002",
        repo=repo,
    )
    assert dup_cap is None
    assert dup_res.status == "deduplicated"
    assert dup_res.reason == "duplicate_external_order_id"
    assert dup_res.pending_capture_id == created.id


def test_supabase_pending_store_list_pending_matches_public_transactions():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    tx_id = str(uuid.uuid4())
    state.transactions.append(
        {
            "id": tx_id,
            "owner_id": owner_id,
            "kind": "expense",
            "amount_vnd": 120000,
            "category": "shopping",
            "occurred_on": "2026-12-15",
            "note": "Manual Shopee entry",
            "source": "manual",
            "idempotency_key": "manual-1",
            "created_at": "2026-12-15T01:00:00+00:00",
            "deleted_at": None,
        }
    )

    store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(total_paid=120000),
        needs_review=False,
        review_reason=None,
        message_id="msg-100",
        repo=repo,
    )

    pending = store.list_pending_captures(owner_id, repo=repo)
    assert pending.total_count == 1
    assert pending.total_amount == 120000
    assert pending.items[0].matched_transaction_id == tx_id
    assert pending.items[0].duplicate_candidate is not None
    assert pending.items[0].duplicate_candidate.amount == 120000


def test_supabase_pending_store_confirm_mirrors_and_validates():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    created, _ = store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(total_paid=6_000_000),
        needs_review=False,
        review_reason=None,
        message_id="msg-200",
        repo=repo,
    )
    assert created is not None

    # MU01 large amount check runs before RPC
    with pytest.raises(ApiHttpError) as exc_info:
        store.review_capture(
            owner_id,
            created.id,
            PendingCaptureReviewRequest(action="CONFIRM", confirm_large_amount=False),
            repo=repo,
        )
    assert exc_info.value.status_code == 422
    assert exc_info.value.code == "LARGE_AMOUNT_CONFIRMATION_REQUIRED"

    # Invalid category format rejected before RPC
    with pytest.raises(ApiHttpError) as cat_exc:
        store.review_capture(
            owner_id,
            created.id,
            PendingCaptureReviewRequest(
                action="CONFIRM",
                category="Invalid-Category!",
                confirm_large_amount=True,
            ),
            repo=repo,
        )
    assert cat_exc.value.status_code == 422
    assert cat_exc.value.code == "INVALID_TRANSACTION_CATEGORY"

    recorded_calls: list[str] = []
    res = store.review_capture(
        owner_id,
        created.id,
        PendingCaptureReviewRequest(
            action="CONFIRM",
            confirm_large_amount=True,
            item_categories={created.order_items[0].id: "tech_accessories"},
        ),
        repo=repo,
        on_transaction_recorded=lambda _oid, tx: recorded_calls.append(tx.id),
    )
    assert res.pending_capture.status == "confirmed"
    assert res.transaction is not None
    assert res.pending_capture.confirmed_transaction_id == res.transaction.id
    assert res.pending_capture.order_items[0].item_category == "tech_accessories"
    assert recorded_calls == [res.transaction.id]
    # Best-effort mirror into InMemoryRepository succeeded
    assert repo.get_transaction(owner_id, res.transaction.id) is not None


def test_supabase_pending_store_confirm_mirror_failure_is_non_fatal():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    created, _ = store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(),
        needs_review=False,
        review_reason=None,
        message_id="msg-201",
        repo=repo,
    )
    assert created is not None

    def _broken_mirror(_owner_id: str, _tx) -> None:
        raise RuntimeError("in-memory mirror failure")

    repo.mirror_transaction = _broken_mirror  # type: ignore[method-assign]

    res = store.review_capture(
        owner_id,
        created.id,
        PendingCaptureReviewRequest(action="CONFIRM"),
        repo=repo,
    )
    assert res.pending_capture.status == "confirmed"
    assert res.transaction is not None


def test_supabase_pending_store_attach_and_ignore_and_error_mapping():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    tx_id = str(uuid.uuid4())
    state.transactions.append(
        {
            "id": tx_id,
            "owner_id": owner_id,
            "kind": "expense",
            "amount_vnd": 120000,
            "category": "shopping",
            "occurred_on": "2026-12-15",
            "note": "Manual",
            "source": "manual",
            "idempotency_key": "manual-2",
            "created_at": "2026-12-15T01:00:00+00:00",
            "deleted_at": None,
        }
    )

    cap1, _ = store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(order_id="ORD-1", total_paid=120000),
        needs_review=False,
        review_reason=None,
        message_id="msg-301",
        repo=repo,
    )
    cap2, _ = store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(order_id="ORD-2", total_paid=120000),
        needs_review=False,
        review_reason=None,
        message_id="msg-302",
        repo=repo,
    )
    assert cap1 is not None and cap2 is not None

    attached_owners: list[str] = []
    attach_res = store.review_capture(
        owner_id,
        cap1.id,
        PendingCaptureReviewRequest(action="ATTACH", target_transaction_id=tx_id),
        repo=repo,
        on_items_attached=lambda oid: attached_owners.append(oid),
    )
    assert attach_res.pending_capture.status == "attached"
    assert attach_res.pending_capture.confirmed_transaction_id == tx_id
    assert attached_owners == [owner_id]

    # Second capture cannot claim the same transaction
    with pytest.raises(ApiHttpError) as claimed_exc:
        store.review_capture(
            owner_id,
            cap2.id,
            PendingCaptureReviewRequest(action="ATTACH", target_transaction_id=tx_id),
            repo=repo,
        )
    assert claimed_exc.value.status_code == 409
    assert claimed_exc.value.code == "TARGET_TRANSACTION_ALREADY_CLAIMED"

    # Ignore cap2
    ignore_res = store.review_capture(
        owner_id,
        cap2.id,
        PendingCaptureReviewRequest(action="IGNORE"),
        repo=repo,
    )
    assert ignore_res.pending_capture.status == "ignored"
    assert ignore_res.transaction is None


def test_supabase_pending_store_itemized_stats_and_fail_closed_503():
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    store = SupabasePendingCaptureStore(_make_settings(), transport=transport)
    repo = InMemoryRepository()
    owner_id = str(uuid.uuid4())

    cap, _ = store.persist_ingested_capture(
        owner_id=owner_id,
        alias_email="carenta-abc@ingest.carenta.app",
        source="shopee_email",
        platform="shopee_vn",
        parsed=_parsed_order(order_id="ORD-STATS", total_paid=120000),
        needs_review=False,
        review_reason=None,
        message_id="msg-401",
        repo=repo,
    )
    assert cap is not None
    store.review_capture(
        owner_id,
        cap.id,
        PendingCaptureReviewRequest(action="CONFIRM", date=dt.date(2026, 12, 14)),
        repo=repo,
    )

    stats = store.get_itemized_stats(
        owner_id,
        repo=repo,
        period="month",
        today=dt.date(2026, 12, 15),
    )
    assert stats.order_count == 1
    assert stats.total_amount == 110000
    assert stats.total_items == 2

    # Fail closed with 503 on transport error
    state.fail_with_exception = httpx.ConnectError("down")
    with pytest.raises(ApiHttpError) as exc_info:
        store.list_pending_captures(owner_id, repo=repo)
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "PENDING_CAPTURE_STORE_UNAVAILABLE"


def test_create_app_wires_supabase_pending_store_end_to_end(monkeypatch):
    state = FakePendingCapturePostgREST()
    transport = httpx.MockTransport(state.handler)
    settings = _make_settings()

    monkeypatch.setenv("SUPABASE_URL", settings.url)
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key-placeholder")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret-value")

    alias_store = SupabaseForwardingAliasStore(settings, transport=transport)
    pending_store = SupabasePendingCaptureStore(settings, transport=transport)
    app = create_app(
        auth_config=AuthConfig(
            supabase_url=settings.url,
            jwt_secret=TEST_JWT_SECRET,
            audience="authenticated",
        ),
        email_webhook_secret="webhook-secret",
        forwarding_alias_store=alias_store,
        pending_capture_store=pending_store,
    )

    owner_id = str(uuid.uuid4())
    token = make_hs256_token(sub=owner_id)
    headers = {"Authorization": f"Bearer {token}"}

    alias_resp = asgi_request(app, "GET", "/v1/ingest/forwarding-alias", headers=headers)
    assert alias_resp.status_code == 200
    alias_email = alias_resp.json()["alias_email"]

    sample = build_sample_shopee_email_payload(alias_email=alias_email, unique_suffix="e2e155")
    webhook_resp = asgi_request(
        app,
        "POST",
        "/v1/ingest/email-webhook",
        headers={"X-Webhook-Secret": "webhook-secret"},
        json={
            "to": alias_email,
            "from": "noreply@shopee.vn",
            "subject": sample["subject"],
            "message_id": sample["message_id"],
            "html_body": sample["html_body"],
        },
    )
    assert webhook_resp.status_code == 200
    assert webhook_resp.json()["status"] == "pending_capture_created"

    list_resp = asgi_request(app, "GET", "/v1/ingest/pending-captures", headers=headers)
    assert list_resp.status_code == 200
    assert list_resp.json()["total_count"] == 1
    capture_id = list_resp.json()["items"][0]["id"]

    confirm_resp = asgi_request(
        app,
        "POST",
        f"/v1/ingest/pending-captures/{capture_id}/review",
        headers=headers,
        json={"action": "CONFIRM"},
    )
    assert confirm_resp.status_code == 200
    assert confirm_resp.json()["pending_capture"]["status"] == "confirmed"
    assert confirm_resp.json()["transaction"]["amount"] > 0
