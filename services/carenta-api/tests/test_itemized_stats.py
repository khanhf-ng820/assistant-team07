"""HTTP integration tests for itemized analytics & Assistant Snapshot coaching (#150)."""

from __future__ import annotations

import asyncio
import datetime as dt

import httpx
import jwt

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository
from tests.conftest import MutableClock

TEST_SECRET = "test-hmac-secret-at-least-32-bytes-long"
TEST_ISSUER = "https://proj.supabase.co/auth/v1"
TEST_WEBHOOK_SECRET = "webhook-secret-at-least-32-bytes-long"


def _make_token(sub: str = "student-a") -> str:
    now = dt.datetime.now(dt.timezone.utc)
    claims = {
        "sub": sub,
        "email": f"{sub}@hcmus.edu.vn",
        "role": "authenticated",
        "aud": "authenticated",
        "iss": TEST_ISSUER,
        "iat": int(now.timestamp()),
        "exp": int((now + dt.timedelta(seconds=3600)).timestamp()),
    }
    return jwt.encode(claims, TEST_SECRET, algorithm="HS256")


def _build_app(
    *,
    repo: InMemoryRepository | None = None,
    clock: MutableClock | None = None,
    insight_provider=None,
):
    return create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=repo or InMemoryRepository(),
        clock=clock,
        insight_provider=insight_provider,
        email_webhook_secret=TEST_WEBHOOK_SECRET,
    )


def _request(
    app,
    method: str,
    path: str,
    *,
    json: dict | None = None,
    params: dict | None = None,
    headers: dict[str, str] | None = None,
):
    async def run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(
                method, path, json=json, params=params, headers=headers
            )

    return asyncio.run(run())


def _ingest_shopee_order(
    app,
    alias_email: str,
    *,
    order_id: str,
    date_str: str,
    total_paid: int,
    items_text: str,
    message_id: str,
) -> str:
    res = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
        json={
            "to": alias_email,
            "from": "no-reply@shopee.vn",
            "subject": f"Xác nhận đơn hàng #{order_id}",
            "date": date_str,
            "message_id": message_id,
            "text_body": (
                f"Mã đơn hàng: {order_id}\n"
                f"{items_text}\n"
                f"Tổng thanh toán: {total_paid:,}đ\n"
            ).replace(",", "."),
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "pending_capture_created"
    return body["pending_capture_id"]


def test_itemized_stats_empty_state_returns_all_seven_canonical_categories():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    res = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"period": "month", "today": "2026-12-10"},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["period"] == "month"
    assert body["start_date"] == "2026-12-01"
    assert body["end_date"] == "2026-12-31"
    assert body["total_amount"] == 0
    assert body["total_items"] == 0
    assert body["order_count"] == 0
    assert body["top_items"] == []
    assert [c["category"] for c in body["categories"]] == [
        "study",
        "snacks_drinks",
        "fashion",
        "tech_accessories",
        "personal_care",
        "dorm_living",
        "other",
    ]
    assert [c["label"] for c in body["categories"]] == [
        "Học tập",
        "Ăn vặt & Đồ uống",
        "Thời trang",
        "Phụ kiện & Công nghệ",
        "Chăm sóc cá nhân",
        "Đồ dùng phòng trọ",
        "Khác",
    ]


def test_itemized_stats_aggregates_confirmed_only_and_isolates_student_identity():
    app = _build_app()
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    alias_a = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_a
    ).json()["alias_email"]
    alias_b = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_b
    ).json()["alias_email"]

    # 1. Confirmed order for Student A (Dec 10)
    cap_confirm = _ingest_shopee_order(
        app,
        alias_a,
        order_id="261210CONF01",
        date_str="2026-12-10",
        total_paid=145000,
        items_text="- Sách bài tập Giải tích x1 - 45.000đ\n- Cáp sạc USB-C x1 - 100.000đ",
        message_id="<msg-conf-1@shopee.vn>",
    )
    # 2. Ignored order for Student A (must NOT appear)
    cap_ignore = _ingest_shopee_order(
        app,
        alias_a,
        order_id="261210IGN002",
        date_str="2026-12-10",
        total_paid=99000,
        items_text="- Áo thun trơn x1 - 99.000đ",
        message_id="<msg-ign-2@shopee.vn>",
    )
    # 3. Pending order for Student A (must NOT appear)
    _ingest_shopee_order(
        app,
        alias_a,
        order_id="261210PEND03",
        date_str="2026-12-10",
        total_paid=55000,
        items_text="- Trà sữa đóng chai x1 - 55.000đ",
        message_id="<msg-pend-3@shopee.vn>",
    )
    # 4. Confirmed order for Student B (must NOT leak to Student A)
    cap_b = _ingest_shopee_order(
        app,
        alias_b,
        order_id="261210STUB04",
        date_str="2026-12-10",
        total_paid=200000,
        items_text="- Tai nghe Bluetooth x1 - 200.000đ",
        message_id="<msg-b-4@shopee.vn>",
    )

    pending_a = _request(
        app, "GET", "/api/v1/ingest/pending-captures", headers=headers_a
    ).json()["items"]
    cap_1_obj = next(item for item in pending_a if item["id"] == cap_confirm)
    item_ids = [item["id"] for item in cap_1_obj["order_items"]]

    confirm_res = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_confirm}/review",
        headers=headers_a,
        json={
            "action": "CONFIRM",
            "item_categories": {
                item_ids[0]: "study",
                item_ids[1]: "tech_accessories",
            },
        },
    )
    assert confirm_res.status_code == 200

    ignore_res = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_ignore}/review",
        headers=headers_a,
        json={"action": "IGNORE"},
    )
    assert ignore_res.status_code == 200

    confirm_b = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_b}/review",
        headers=headers_b,
        json={"action": "CONFIRM"},
    )
    assert confirm_b.status_code == 200

    # Query via both /api/v1 and /v1
    stats_res = _request(
        app,
        "GET",
        "/v1/ingest/itemized-stats",
        params={"period": "month", "today": "2026-12-10"},
        headers=headers_a,
    )
    assert stats_res.status_code == 200
    body = stats_res.json()
    assert body["total_amount"] == 145000
    assert body["total_items"] == 2
    assert body["order_count"] == 1

    by_cat = {c["category"]: c for c in body["categories"]}
    assert by_cat["tech_accessories"]["amount"] == 100000
    assert by_cat["tech_accessories"]["item_count"] == 1
    assert by_cat["study"]["amount"] == 45000
    assert by_cat["study"]["item_count"] == 1
    assert by_cat["fashion"]["amount"] == 0
    assert by_cat["snacks_drinks"]["amount"] == 0

    assert len(body["top_items"]) == 2
    assert body["top_items"][0]["name"] == "Cáp sạc USB-C"
    assert body["top_items"][0]["total_amount"] == 100000
    assert body["top_items"][1]["name"] == "Sách bài tập Giải tích"
    assert body["top_items"][1]["total_amount"] == 45000


def test_itemized_stats_period_bounds_date_range_and_top_items_aggregation():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}
    alias = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers
    ).json()["alias_email"]

    # Order 1: Dec 02 (same month, previous week relative to Dec 10)
    cap1 = _ingest_shopee_order(
        app,
        alias,
        order_id="261202DEC001",
        date_str="2026-12-02",
        total_paid=50000,
        items_text="- Bút gel Deli x2 - 50.000đ",
        message_id="<msg-dec02@shopee.vn>",
    )
    # Order 2: Dec 10 (current week Dec 07..Dec 13)
    cap2 = _ingest_shopee_order(
        app,
        alias,
        order_id="261210DEC002",
        date_str="2026-12-10",
        total_paid=75000,
        items_text="- Bút gel Deli x3 - 75.000đ",
        message_id="<msg-dec10@shopee.vn>",
    )

    pending = _request(
        app, "GET", "/api/v1/ingest/pending-captures", headers=headers
    ).json()["items"]
    for cap_id in (cap1, cap2):
        cap_obj = next(item for item in pending if item["id"] == cap_id)
        item_id = cap_obj["order_items"][0]["id"]
        confirm_res = _request(
            app,
            "POST",
            f"/api/v1/ingest/pending-captures/{cap_id}/review",
            headers=headers,
            json={"action": "CONFIRM", "item_categories": {item_id: "study"}},
        )
        assert confirm_res.status_code == 200

    # Month view includes both orders and aggregates "Bút gel Deli"
    month_res = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"period": "month", "today": "2026-12-10"},
        headers=headers,
    )
    assert month_res.status_code == 200
    month_body = month_res.json()
    assert month_body["total_amount"] == 125000
    assert month_body["total_items"] == 5
    assert month_body["order_count"] == 2
    assert month_body["top_items"][0] == {
        "name": "Bút gel Deli",
        "item_category": "study",
        "quantity": 5,
        "total_amount": 125000,
        "order_count": 2,
    }

    # Week view (Dec 07..Dec 13) includes only Order 2
    week_res = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"period": "week", "today": "2026-12-10"},
        headers=headers,
    )
    assert week_res.status_code == 200
    week_body = week_res.json()
    assert week_body["start_date"] == "2026-12-07"
    assert week_body["end_date"] == "2026-12-13"
    assert week_body["total_amount"] == 75000
    assert week_body["order_count"] == 1

    # Explicit date range works and invalid range returns 422
    range_res = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"start_date": "2026-12-01", "end_date": "2026-12-05"},
        headers=headers,
    )
    assert range_res.status_code == 200
    assert range_res.json()["total_amount"] == 50000

    bad_range = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"start_date": "2026-12-10", "end_date": "2026-12-01"},
        headers=headers,
    )
    assert bad_range.status_code == 422


class _ItemizedAwareInsightProvider:
    def __init__(self) -> None:
        self.received_itemized_summaries = []

    def generate_insight(
        self,
        *,
        user_id: str,
        budget_summary,
        ledger_revision: int,
        today: dt.date,
        itemized_summary=None,
    ) -> str:
        del user_id, ledger_revision, today
        self.received_itemized_summaries.append(itemized_summary)
        if itemized_summary is not None and itemized_summary.total_amount > 0:
            top_cat = max(itemized_summary.categories, key=lambda c: c.amount)
            return (
                f"Safe-to-Spend {budget_summary.safe_to_spend}đ; "
                f"nhóm mua sắm nổi bật: {top_cat.label} ({top_cat.amount}đ)."
            )
        return f"Safe-to-Spend {budget_summary.safe_to_spend}đ."


def test_assistant_snapshot_receives_monthly_itemized_summary_without_altering_safe_to_spend():
    clock = MutableClock(dt.datetime(2026, 12, 10, 10, 0, tzinfo=dt.timezone.utc))
    provider = _ItemizedAwareInsightProvider()

    for use_custom_provider in (False, True):
        app = _build_app(
            clock=clock,
            insight_provider=provider if use_custom_provider else None,
        )
        headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

        cfg = _request(
            app,
            "POST",
            "/api/v1/budget/config",
            headers=headers,
            json={"opening_balance": 1000000, "unpaid_commitments": 0, "savings_reserved": 0},
        )
        assert cfg.status_code == 200

        alias = _request(
            app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers
        ).json()["alias_email"]

        cap_id = _ingest_shopee_order(
            app,
            alias,
            order_id="261210COACH1",
            date_str="2026-12-10",
            total_paid=160000,
            items_text="- Bánh tráng trộn x2 - 120.000đ\n- Vở ghi chép x1 - 40.000đ",
            message_id="<msg-coach-1@shopee.vn>",
        )
        pending = _request(
            app, "GET", "/api/v1/ingest/pending-captures", headers=headers
        ).json()["items"]
        item_ids = [it["id"] for it in pending[0]["order_items"]]
        confirm_res = _request(
            app,
            "POST",
            f"/api/v1/ingest/pending-captures/{cap_id}/review",
            headers=headers,
            json={
                "action": "CONFIRM",
                "item_categories": {
                    item_ids[0]: "snacks_drinks",
                    item_ids[1]: "study",
                },
            },
        )
        assert confirm_res.status_code == 200

        snap_res = _request(
            app, "GET", "/api/v1/assistant/snapshot", headers=headers
        )
        assert snap_res.status_code == 200
        snap = snap_res.json()
        assert snap["budget_summary"]["safe_to_spend"] == 840000
        assert "Ăn vặt & Đồ uống" in snap["insight"]["summary"]

    assert len(provider.received_itemized_summaries) == 1
    received = provider.received_itemized_summaries[0]
    assert received is not None
    assert received.total_amount == 160000
    assert received.order_count == 1


def test_itemized_stats_includes_attached_pending_captures():
    from app.email_ingest import (
        InMemoryPendingCaptureStore,
        OrderItemResponse,
        PendingCaptureResponse,
    )
    from app.schemas import TransactionCreate

    repo = InMemoryRepository()
    store = InMemoryPendingCaptureStore()
    tx = repo.create_transaction(
        "student-a",
        TransactionCreate(
            amount=85000,
            kind="expense",
            category="shopping",
            date=dt.date(2026, 12, 10),
            note="Shopee attached",
            idempotency_key="tx-attach-1",
        ),
    )

    store._captures_by_owner["student-a"] = [
        PendingCaptureResponse(
            id="cap-attached-1",
            source="shopee_email",
            platform="shopee_vn",
            external_order_id="261210ATT001",
            merchant="Shopee",
            order_date="2026-12-10",
            total_paid=85000,
            shipping_fee=0,
            discount_total=0,
            payment_method="shopeepay",
            needs_review=False,
            review_reason=None,
            status="attached",
            confirmed_transaction_id=tx.id,
            order_items=[
                OrderItemResponse(
                    id="oi-att-1",
                    name="Móc khóa phòng trọ",
                    quantity=1,
                    unit_price=85000,
                    line_total=85000,
                    item_category="dorm_living",
                    transaction_id=tx.id,
                )
            ],
            created_at="2026-12-10T10:00:00+07:00",
        )
    ]

    stats = store.get_itemized_stats(
        "student-a",
        repo=repo,
        period="month",
        today=dt.date(2026, 12, 10),
    )
    assert stats.total_amount == 85000
    assert stats.order_count == 1
    assert stats.total_items == 1
    by_cat = {c.category: c for c in stats.categories}
    assert by_cat["dorm_living"].amount == 85000
    assert stats.top_items[0].name == "Móc khóa phòng trọ"


def test_attach_invalidates_assistant_snapshot_insight_cache():
    clock = MutableClock(dt.datetime(2026, 12, 10, 10, 0, tzinfo=dt.timezone.utc))
    provider = _ItemizedAwareInsightProvider()
    app = _build_app(clock=clock, insight_provider=provider)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    cfg = _request(
        app,
        "POST",
        "/api/v1/budget/config",
        headers=headers,
        json={"opening_balance": 1_000_000, "unpaid_commitments": 0, "savings_reserved": 0},
    )
    assert cfg.status_code == 200

    existing_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        headers=headers,
        json={
            "amount": 160000,
            "kind": "expense",
            "category": "shopping",
            "date": "2026-12-10",
            "note": "Shopee manual",
            "idempotency_key": "tx-existing-attach-cache",
        },
    )
    assert existing_tx.status_code == 201
    tx_id = existing_tx.json()["id"]

    # Prime and cache the assistant insight before ATTACH (no itemized orders yet).
    snap_before = _request(app, "GET", "/api/v1/assistant/snapshot", headers=headers)
    assert snap_before.status_code == 200
    assert snap_before.json()["budget_summary"]["safe_to_spend"] == 840000
    assert len(provider.received_itemized_summaries) == 1
    assert provider.received_itemized_summaries[0] is not None
    assert provider.received_itemized_summaries[0].order_count == 0

    alias = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers
    ).json()["alias_email"]
    cap_id = _ingest_shopee_order(
        app,
        alias,
        order_id="261210ATTACHCACHE",
        date_str="2026-12-10",
        total_paid=160000,
        items_text="- Bánh tráng trộn x2 - 120.000đ\n- Vở ghi chép x1 - 40.000đ",
        message_id="<msg-attach-cache@shopee.vn>",
    )

    attach_res = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        headers=headers,
        json={"action": "ATTACH", "target_transaction_id": tx_id},
    )
    assert attach_res.status_code == 200

    # Next snapshot must rebuild the insight with the newly attached itemized summary
    # while leaving Safe-to-Spend unchanged.
    snap_after = _request(app, "GET", "/api/v1/assistant/snapshot", headers=headers)
    assert snap_after.status_code == 200
    assert snap_after.json()["budget_summary"]["safe_to_spend"] == 840000
    assert len(provider.received_itemized_summaries) == 2
    refreshed = provider.received_itemized_summaries[1]
    assert refreshed is not None
    assert refreshed.order_count == 1
    assert refreshed.total_amount == 160000


def test_itemized_stats_excludes_items_when_linked_expense_deleted():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-deleted-tx')}"}
    alias = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers
    ).json()["alias_email"]

    cap_id = _ingest_shopee_order(
        app,
        alias,
        order_id="261210DEL001",
        date_str="2026-12-10",
        total_paid=55000,
        items_text="- Sổ tay A5 x1 - 55.000đ",
        message_id="<msg-del-tx@shopee.vn>",
    )
    confirm_res = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        headers=headers,
        json={"action": "CONFIRM"},
    )
    assert confirm_res.status_code == 200
    tx_id = confirm_res.json()["transaction"]["id"]

    before_stats = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"period": "month", "today": "2026-12-10"},
        headers=headers,
    )
    assert before_stats.status_code == 200
    assert before_stats.json()["total_amount"] == 55000
    assert before_stats.json()["order_count"] == 1

    del_res = _request(app, "DELETE", f"/api/v1/transactions/{tx_id}", headers=headers)
    assert del_res.status_code in (200, 204)

    after_stats = _request(
        app,
        "GET",
        "/api/v1/ingest/itemized-stats",
        params={"period": "month", "today": "2026-12-10"},
        headers=headers,
    )
    assert after_stats.status_code == 200
    assert after_stats.json()["total_amount"] == 0
    assert after_stats.json()["total_items"] == 0
    assert after_stats.json()["order_count"] == 0





