"""HTTP integration tests for Forwarding Alias setup & Gmail verification (#145)."""

from __future__ import annotations

import asyncio
import datetime as dt

import httpx
import jwt

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository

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
    webhook_secret: str | None = TEST_WEBHOOK_SECRET,
):
    return create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=repo or InMemoryRepository(),
        email_webhook_secret=webhook_secret,
    )


def _request(
    app,
    method: str,
    path: str,
    *,
    json: dict | None = None,
    headers: dict[str, str] | None = None,
):
    async def run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, json=json, headers=headers)

    return asyncio.run(run())


def test_get_and_regenerate_forwarding_alias_are_opaque_and_idempotent():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-uuid-12345')}"}

    first = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers)
    assert first.status_code == 200
    first_body = first.json()
    alias1 = first_body["alias_email"]
    assert alias1.endswith("@ingest.carenta.app")
    assert "student-uuid-12345" not in alias1
    assert first_body["verification"] is None
    assert first_body["created_at"]

    second = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers)
    assert second.status_code == 200
    assert second.json()["alias_email"] == alias1

    regen = _request(app, "POST", "/api/v1/ingest/forwarding-alias/regenerate", headers=headers)
    assert regen.status_code == 200
    alias2 = regen.json()["alias_email"]
    assert alias2 != alias1
    assert alias2.endswith("@ingest.carenta.app")
    assert "student-uuid-12345" not in alias2

    after = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers)
    assert after.status_code == 200
    assert after.json()["alias_email"] == alias2


def test_webhook_rejects_unconfigured_missing_and_invalid_secret():
    unconfigured_app = _build_app(webhook_secret=None)
    resp = _request(
        unconfigured_app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": "unknown@ingest.carenta.app",
            "from": "sender@example.com",
            "subject": "hello",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "EMAIL_WEBHOOK_SECRET_UNCONFIGURED"

    app = _build_app()
    missing = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": "unknown@ingest.carenta.app",
            "from": "sender@example.com",
            "subject": "hello",
        },
    )
    assert missing.status_code == 403
    assert missing.json()["error"]["code"] == "EMAIL_WEBHOOK_FORBIDDEN"

    wrong = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": "unknown@ingest.carenta.app",
            "from": "sender@example.com",
            "subject": "hello",
        },
        headers={"X-Webhook-Secret": "wrong-secret"},
    )
    assert wrong.status_code == 403
    assert wrong.json()["error"]["code"] == "EMAIL_WEBHOOK_FORBIDDEN"


def test_webhook_ignores_unknown_revoked_and_non_verification_emails():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    alias1 = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers
    ).json()["alias_email"]

    # Non-verification mail to active alias returns 200 ignored
    non_verif = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias1,
            "from": "newsletter@example.com",
            "subject": "Weekly digest",
            "text_body": "Nothing to parse here.",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert non_verif.status_code == 200
    assert non_verif.json() == {"status": "ignored", "reason": "non_shopee_non_verification"}

    # Unknown alias returns 200 ignored
    unknown = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": "carenta-doesnotexist@ingest.carenta.app",
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail Forwarding Confirmation",
            "text_body": "Confirmation code: 123456789",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert unknown.status_code == 200
    assert unknown.json() == {"status": "ignored", "reason": "unknown_alias"}

    # Regenerate revokes alias1 immediately
    _request(app, "POST", "/api/v1/ingest/forwarding-alias/regenerate", headers=headers)
    revoked = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias1,
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail Forwarding Confirmation",
            "text_body": "Confirmation code: 999888777",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert revoked.status_code == 200
    assert revoked.json() == {"status": "ignored", "reason": "unknown_alias"}


def test_gmail_verification_extraction_surface_clear_and_regenerate_reset():
    app = _build_app()
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    alias_a = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_a
    ).json()["alias_email"]
    alias_b = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_b
    ).json()["alias_email"]
    assert alias_a != alias_b

    verif_resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": f"CARENTA <{alias_a.upper()}>",
            "from": "Gmail Team <forwarding-noreply@google.com>",
            "subject": "Gmail Forwarding Confirmation - Receive Mail from student@gmail.com",
            "text_body": (
                "Confirmation code: 48291034\n"
                "Please click the link below to confirm:\n"
                "https://mail-settings.google.com/mail/vf-%5Bcarenta%5D-abc123\n"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert verif_resp.status_code == 200
    assert verif_resp.json() == {
        "status": "verification_stored",
        "reason": "gmail_verification",
    }

    # Student A sees the extracted code & link; Student B does not
    state_a = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_a
    ).json()
    assert state_a["verification"]["code"] == "48291034"
    assert (
        state_a["verification"]["link"]
        == "https://mail-settings.google.com/mail/vf-%5Bcarenta%5D-abc123"
    )
    assert state_a["verification"]["received_at"] is not None

    state_b = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_b
    ).json()
    assert state_b["verification"] is None

    # Clear verification removes it for Student A
    cleared = _request(
        app, "DELETE", "/api/v1/ingest/forwarding-alias/verification", headers=headers_a
    )
    assert cleared.status_code == 200
    assert cleared.json() == {"cleared": True, "alias_email": alias_a}

    after_clear = _request(
        app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers_a
    ).json()
    assert after_clear["verification"] is None

    # Store again, then regenerate -> verification state is cleared
    _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias_a,
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail Forwarding Confirmation",
            "html_body": "<p>Mã xác nhận: 77766655</p>",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    regen = _request(
        app, "POST", "/api/v1/ingest/forwarding-alias/regenerate", headers=headers_a
    ).json()
    assert regen["alias_email"] != alias_a
    assert regen["verification"] is None


def test_non_shopee_short_circuits_before_parser_and_shopee_redacts_pii():
    from app.email_ingest import EmailParserInput, ParsedOrderItem, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyEmailParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ABC123",
                merchant="Shopee",
                order_date=dt.date(2026, 12, 10),
                total_paid=185000,
                shipping_fee=15000,
                discount_total=10000,
                payment_method="shopeepay",
                items=[
                    ParsedOrderItem(
                        name="Bút bi Thiên Long (hộp 10 cây)",
                        quantity=1,
                        unit_price=80000,
                        line_total=80000,
                        item_category="study",
                    ),
                    ParsedOrderItem(
                        name="Cà phê sữa đá gói",
                        quantity=2,
                        unit_price=50000,
                        line_total=100000,
                        item_category="snacks_drinks",
                    ),
                ],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyEmailParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()[
        "alias_email"
    ]

    # 1. Unrelated email & manual Fwd without Shopee order markers must NOT invoke parser
    for from_addr, subj, body in [
        ("no-reply@grab.com", "Chuyến đi GrabCar của bạn", "Cảm ơn bạn đã đi Grab"),
        ("friend@gmail.com", "Fwd: Lịch họp nhóm CS252", "Họp lúc 9h sáng nhé"),
    ]:
        ignored = _request(
            app,
            "POST",
            "/api/v1/ingest/email-webhook",
            json={
                "to": alias,
                "from": from_addr,
                "subject": subj,
                "text_body": body,
                "message_id": f"<ignored-{hash(subj)}@mail.gmail.com>",
            },
            headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
        )
        assert ignored.status_code == 200
        assert ignored.json() == {
            "status": "ignored",
            "reason": "non_shopee_non_verification",
        }
    assert len(seen_inputs) == 0

    # 2. Gmail auto-forwarded Shopee email with HTML boilerplate + PII
    shopee_html = """
    <html><head><style>.hdr{color:red}</style><script>track()</script></head>
    <body>
      <div class="hdr">Shopee Vietnam</div>
      <p>Xin chào Nguyễn Văn An,</p>
      <p>Tên người nhận: Nguyễn Văn An</p>
      <p>Số điện thoại: 0901 234 567</p>
      <p>Địa chỉ nhận hàng: 227 Nguyễn Văn Cừ, Phường 4, Quận 5, TP. Hồ Chí Minh</p>
      <p>Mã đơn hàng: 261210ABC123</p>
      <p>Tổng thanh toán: 185.000đ</p>
    </body></html>
    """
    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn #261210ABC123 cho Nguyễn Văn An - 0901 234 567",
            "html_body": shopee_html,
            "message_id": "<shopee-1@mail.shopee.vn>",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "pending_capture_created"

    assert len(seen_inputs) == 1
    parser_subject = seen_inputs[0].subject
    assert "Nguyễn Văn An" not in parser_subject
    assert "0901 234 567" not in parser_subject
    assert parser_subject == "#261210ABC123"

    from app.shopee_parser import strip_html_and_redact_pii

    addr_redacted = strip_html_and_redact_pii(
        subject="Địa chỉ: 227 Nguyễn Văn Cừ, Q5",
        html_body=None,
        text_body="Mã đơn hàng: 261210ABC123",
    )
    assert "227 Nguyễn Văn Cừ" not in addr_redacted.subject
    assert addr_redacted.subject == ""

    parser_text = seen_inputs[0].redacted_text
    assert "<script>" not in parser_text
    assert "track()" not in parser_text
    assert "Nguyễn Văn An" not in parser_text
    assert "0901 234 567" not in parser_text
    assert "227 Nguyễn Văn Cừ" not in parser_text
    assert "[REDACTED_NAME]" in parser_text
    assert "[REDACTED_PHONE]" in parser_text
    assert "[REDACTED_ADDRESS]" in parser_text
    assert "261210ABC123" in parser_text


def test_manual_fwd_shopee_cod_idempotency_and_safe_to_spend_isolation():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    # Seed opening balance so Safe-to-Spend is non-zero and measurable
    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 1_000_000, "unpaid_commitments": 200_000},
        headers=headers,
    )
    baseline_budget = _request(app, "GET", "/api/v1/budget/summary", headers=headers).json()
    assert baseline_budget["safe_to_spend"] == 800_000

    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()[
        "alias_email"
    ]

    # Manual Fwd: Shopee Vietnam COD email using the built-in deterministic parser
    manual_fwd_payload = {
        "to": alias,
        "from": "student.personal@gmail.com",
        "subject": "Fwd: Xác nhận đơn hàng Shopee #261210COD99",
        "message_id": "<fwd-msg-001@mail.gmail.com>",
        "text_body": (
            "---------- Forwarded message ---------\n"
            "From: Shopee <order@shopee.vn>\n"
            "Tên người nhận: Trần Thị Bình\n"
            "SĐT: 0987654321\n"
            "Địa chỉ giao hàng: 12 Lý Thường Kiệt, Quận 10, TP.HCM\n"
            "Mã đơn hàng: 261210COD99\n"
            "- Tai nghe có dây Baseus x1 - 120.000đ\n"
            "- Sữa rửa mặt Simple 150ml x1 - 95.000đ\n"
            "Phí vận chuyển: 15.000đ\n"
            "Giảm giá Voucher Shopee: 10.000đ\n"
            "Phương thức thanh toán: Thanh toán khi nhận hàng (COD)\n"
            "Tổng thanh toán: 220.000đ\n"
        ),
    }
    first = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json=manual_fwd_payload,
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert first.status_code == 200
    assert first.json()["status"] == "pending_capture_created"

    # Duplicate message_id is deduplicated idempotently
    dup_msg = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json=manual_fwd_payload,
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert dup_msg.status_code == 200
    assert dup_msg.json()["status"] == "deduplicated"
    assert dup_msg.json()["reason"] == "duplicate_message_id"

    # Different message_id with same external_order_id is also deduplicated
    dup_order_payload = {
        **manual_fwd_payload,
        "message_id": "<fwd-msg-002@mail.gmail.com>",
    }
    dup_order = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json=dup_order_payload,
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert dup_order.status_code == 200
    assert dup_order.json()["status"] == "deduplicated"
    assert dup_order.json()["reason"] == "duplicate_external_order_id"

    # Pending captures list has exactly 1 capture with COD & 2 categorized Order Items
    pending = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers)
    assert pending.status_code == 200
    body = pending.json()
    assert body["total_count"] == 1
    assert body["total_amount"] == 220_000
    cap = body["items"][0]
    assert cap["external_order_id"] == "261210COD99"
    assert cap["payment_method"] == "cod"
    assert cap["total_paid"] == 220_000
    assert cap["needs_review"] is False
    assert [i["item_category"] for i in cap["order_items"]] == [
        "tech_accessories",
        "personal_care",
    ]

    # Cash, Protected Funds, Safe-to-Spend, and Transactions are completely untouched
    after_budget = _request(app, "GET", "/api/v1/budget/summary", headers=headers).json()
    assert after_budget["cash"] == baseline_budget["cash"]
    assert after_budget["protected"] == baseline_budget["protected"]
    assert after_budget["safe_to_spend"] == baseline_budget["safe_to_spend"]
    txs = _request(app, "GET", "/api/v1/transactions", headers=headers).json()
    assert txs["total"] == 0


def test_math_cross_check_flags_needs_review_over_2000_vnd_or_empty_items():
    from app.email_ingest import EmailParserInput, ParsedOrderItem, ParsedShopeeEmail

    responses = iter(
        [
            # Within 2,000đ tolerance -> needs_review = False
            ParsedShopeeEmail(
                external_order_id="ORD-OK-2000",
                total_paid=102_000,
                shipping_fee=0,
                discount_total=0,
                payment_method="shopeepay",
                items=[
                    ParsedOrderItem(
                        name="Vở Campus",
                        quantity=1,
                        unit_price=100_000,
                        line_total=100_000,
                        item_category="study",
                    )
                ],
            ),
            # Over 2,000đ tolerance -> needs_review = True, math_mismatch
            ParsedShopeeEmail(
                external_order_id="ORD-BAD-2001",
                total_paid=102_001,
                shipping_fee=0,
                discount_total=0,
                payment_method="shopeepay",
                items=[
                    ParsedOrderItem(
                        name="Vở Campus",
                        quantity=1,
                        unit_price=100_000,
                        line_total=100_000,
                        item_category="study",
                    )
                ],
            ),
            # Empty items -> needs_review = True, empty_items
            ParsedShopeeEmail(
                external_order_id="ORD-EMPTY",
                total_paid=55_000,
                shipping_fee=0,
                discount_total=0,
                payment_method="cod",
                items=[],
            ),
        ]
    )

    class SequenceParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            return next(responses)

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SequenceParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()[
        "alias_email"
    ]

    for idx in range(3):
        resp = _request(
            app,
            "POST",
            "/api/v1/ingest/email-webhook",
            json={
                "to": alias,
                "from": "order@shopee.vn",
                "subject": f"Xác nhận đơn hàng #{idx}",
                "text_body": f"Mã đơn hàng: ORD{idx}\nTổng thanh toán: 100000đ",
                "message_id": f"<math-{idx}@shopee.vn>",
            },
            headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
        )
        assert resp.status_code == 200

    items = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()[
        "items"
    ]
    by_order = {item["external_order_id"]: item for item in items}
    assert by_order["ORD-OK-2000"]["needs_review"] is False
    assert by_order["ORD-OK-2000"]["review_reason"] is None
    assert by_order["ORD-BAD-2001"]["needs_review"] is True
    assert by_order["ORD-BAD-2001"]["review_reason"] == "math_mismatch"
    assert by_order["ORD-EMPTY"]["needs_review"] is True
    assert by_order["ORD-EMPTY"]["review_reason"] == "empty_items"


def test_sample_test_order_endpoint_and_owner_isolation():
    app = _build_app()
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    first = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers_a)
    assert first.status_code == 201
    cap1 = first.json()
    assert cap1["source"] == "sample_test"
    assert cap1["merchant"] == "Shopee"
    assert cap1["total_paid"] == 135_000
    assert cap1["payment_method"] == "shopeepay"
    assert cap1["needs_review"] is False
    assert len(cap1["order_items"]) == 2
    assert {item["item_category"] for item in cap1["order_items"]} == {
        "study",
        "tech_accessories",
    }

    second = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers_a)
    assert second.status_code == 201
    assert second.json()["id"] != cap1["id"]

    list_a = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers_a)
    assert list_a.status_code == 200
    assert list_a.json()["total_count"] == 2
    assert list_a.json()["total_amount"] == 270_000

    list_b = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers_b)
    assert list_b.status_code == 200
    assert list_b.json()["total_count"] == 0
    assert list_b.json()["total_amount"] == 0


def test_confirm_pending_capture_creates_one_transaction_links_items_and_updates_safe_to_spend():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    cfg = _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 1_000_000, "unpaid_commitments": 200_000, "savings_reserved": 100_000},
        headers=headers,
    )
    assert cfg.status_code == 200
    before_summary = _request(app, "GET", "/api/v1/budget/summary", headers=headers).json()
    assert before_summary["safe_to_spend"] == 700_000

    created = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers)
    assert created.status_code == 201
    capture = created.json()
    capture_id = capture["id"]

    # Pending capture does not change Safe-to-Spend before confirmation.
    still_before = _request(app, "GET", "/api/v1/budget/summary", headers=headers).json()
    assert still_before["safe_to_spend"] == 700_000

    review = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={"action": "CONFIRM"},
        headers=headers,
    )
    assert review.status_code == 200
    body = review.json()
    tx = body["transaction"]
    assert tx is not None
    assert tx["amount"] == 135_000
    assert tx["kind"] == "expense"
    assert tx["category"] == "shopping"
    assert body["pending_capture"]["status"] == "confirmed"
    assert body["pending_capture"]["confirmed_transaction_id"] == tx["id"]
    assert len(body["pending_capture"]["order_items"]) == 2
    assert all(item["transaction_id"] == tx["id"] for item in body["pending_capture"]["order_items"])
    assert body["budget_summary"]["safe_to_spend"] == 565_000

    # Exactly 1 confirmed transaction created, and pending inbox is now empty.
    tx_list = _request(app, "GET", "/api/v1/transactions", headers=headers).json()
    assert tx_list["total"] == 1
    assert tx_list["items"][0]["id"] == tx["id"]
    pending_list = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()
    assert pending_list["total_count"] == 0
    assert pending_list["total_amount"] == 0


def test_confirm_pending_capture_applies_edits_and_validates_atomically():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 20_000_000},
        headers=headers,
    )
    capture = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers).json()
    capture_id = capture["id"]
    item_a, item_b = capture["order_items"][0], capture["order_items"][1]

    # Invalid item_category outside closed 7-key taxonomy -> 422, capture remains pending.
    bad_cat = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={"action": "CONFIRM", "item_categories": {item_a["id"]: "not_in_taxonomy"}},
        headers=headers,
    )
    assert bad_cat.status_code == 422

    # Unknown order_item_id -> 422, capture remains pending.
    bad_item = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={"action": "CONFIRM", "item_categories": {"nonexistent-item": "other"}},
        headers=headers,
    )
    assert bad_item.status_code == 422
    assert bad_item.json()["error"]["code"] == "INVALID_ORDER_ITEM_ID"

    # MU01 large amount without confirm_large_amount -> 422, capture remains pending.
    large_unconfirmed = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={"action": "CONFIRM", "amount": 10_000_000},
        headers=headers,
    )
    assert large_unconfirmed.status_code == 422
    assert large_unconfirmed.json()["error"]["code"] == "LARGE_AMOUNT_CONFIRMATION_REQUIRED"
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 1

    # Valid edited confirm succeeds and applies all field & item_category edits.
    today_iso = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).date().isoformat()
    edited = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={
            "action": "CONFIRM",
            "amount": 142_000,
            "category": "education",
            "date": today_iso,
            "note": "Sách giáo trình + phụ kiện",
            "item_categories": {
                item_a["id"]: "dorm_living",
                item_b["id"]: "snacks_drinks",
            },
        },
        headers=headers,
    )
    assert edited.status_code == 200
    body = edited.json()
    assert body["transaction"]["amount"] == 142_000
    assert body["transaction"]["category"] == "education"
    assert body["transaction"]["date"] == today_iso
    assert body["transaction"]["note"] == "Sách giáo trình + phụ kiện"
    cats_by_id = {it["id"]: it["item_category"] for it in body["pending_capture"]["order_items"]}
    assert cats_by_id[item_a["id"]] == "dorm_living"
    assert cats_by_id[item_b["id"]] == "snacks_drinks"
    assert body["budget_summary"]["safe_to_spend"] == 20_000_000 - 142_000


def test_ignore_pending_capture_removes_from_inbox_without_changing_safe_to_spend():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 1_000_000, "unpaid_commitments": 100_000, "savings_reserved": 100_000},
        headers=headers,
    )
    capture_id = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers).json()["id"]

    ignored = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture_id}/review",
        json={"action": "IGNORE"},
        headers=headers,
    )
    assert ignored.status_code == 200
    body = ignored.json()
    assert body["pending_capture"]["status"] == "ignored"
    assert body["transaction"] is None
    assert body["budget_summary"]["safe_to_spend"] == 800_000

    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 0
    assert _request(app, "GET", "/api/v1/transactions", headers=headers).json()["total"] == 0


def test_re_review_already_resolved_pending_capture_returns_409():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    cap1 = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers).json()["id"]
    assert (
        _request(
            app,
            "POST",
            f"/api/v1/ingest/pending-captures/{cap1}/review",
            json={"action": "CONFIRM"},
            headers=headers,
        ).status_code
        == 200
    )
    for action in ("CONFIRM", "IGNORE"):
        retry = _request(
            app,
            "POST",
            f"/api/v1/ingest/pending-captures/{cap1}/review",
            json={"action": action},
            headers=headers,
        )
        assert retry.status_code == 409
        assert retry.json()["error"]["code"] == "PENDING_CAPTURE_ALREADY_RESOLVED"

    cap2 = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers).json()["id"]
    assert (
        _request(
            app,
            "POST",
            f"/api/v1/ingest/pending-captures/{cap2}/review",
            json={"action": "IGNORE"},
            headers=headers,
        ).status_code
        == 200
    )
    retry_confirm = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap2}/review",
        json={"action": "CONFIRM"},
        headers=headers,
    )
    assert retry_confirm.status_code == 409
    assert retry_confirm.json()["error"]["code"] == "PENDING_CAPTURE_ALREADY_RESOLVED"


def test_duplicate_detection_matches_same_amount_within_calendar_day_for_same_student_only():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).date()
    yesterday = (today - dt.timedelta(days=1)).isoformat()
    two_days_ago = (today - dt.timedelta(days=2)).isoformat()

    # Student B has a matching-amount expense today -> must NEVER match Student A.
    b_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": today.isoformat(),
            "note": "Student B Shopee",
            "idempotency_key": "b-tx-1",
        },
        headers=headers_b,
    )
    assert b_tx.status_code == 201

    # Student A has:
    # 1) an old expense (2 days ago, outside ±1 calendar day)
    # 2) an income with same amount today (not an expense)
    # 3) a different-amount expense today
    for _idx, payload in enumerate(
        [
            {
                "amount": 135_000,
                "kind": "expense",
                "category": "shopping",
                "date": two_days_ago,
                "note": "Old order",
                "idempotency_key": "a-old",
            },
            {
                "amount": 135_000,
                "kind": "income",
                "category": "other",
                "date": today.isoformat(),
                "note": "Refund",
                "idempotency_key": "a-income",
            },
            {
                "amount": 135_001,
                "kind": "expense",
                "category": "shopping",
                "date": today.isoformat(),
                "note": "Off by 1 VND",
                "idempotency_key": "a-diff-amt",
            },
        ]
    ):
        resp = _request(app, "POST", "/api/v1/transactions", json=payload, headers=headers_a)
        assert resp.status_code == 201

    # Create sample test order (total_paid = 135_000, order_date = today) -> no duplicate yet.
    cap_resp = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers_a)
    assert cap_resp.status_code == 201
    cap = cap_resp.json()
    assert cap["matched_transaction_id"] is None
    assert cap["duplicate_candidate"] is None

    # Now Student A logs an expense of 135_000 yesterday (within ±1 calendar day).
    match_tx_resp = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": yesterday,
            "note": "ShopeePay manual entry",
            "idempotency_key": "a-match-yesterday",
        },
        headers=headers_a,
    )
    assert match_tx_resp.status_code == 201
    match_tx = match_tx_resp.json()

    # Fetch pending captures -> dynamically detects the ±1 calendar day duplicate candidate.
    listed = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers_a)
    assert listed.status_code == 200
    fetched = listed.json()["items"][0]
    assert fetched["matched_transaction_id"] == match_tx["id"]
    assert fetched["duplicate_candidate"] == {
        "id": match_tx["id"],
        "amount": 135_000,
        "category": "shopping",
        "date": yesterday,
        "note": "ShopeePay manual entry",
    }

    # Creating a new sample test order now also detects the duplicate on creation.
    cap2_resp = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers_a)
    assert cap2_resp.status_code == 201
    cap2 = cap2_resp.json()
    assert cap2["matched_transaction_id"] == match_tx["id"]
    assert cap2["duplicate_candidate"]["id"] == match_tx["id"]


def test_attach_pending_capture_links_order_items_without_creating_transaction_or_changing_safe_to_spend():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 1_000_000, "unpaid_commitments": 100_000},
        headers=headers,
    )
    today_iso = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).date().isoformat()
    existing_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": today_iso,
            "note": "Shopee manual",
            "idempotency_key": "manual-shopee-1",
        },
        headers=headers,
    ).json()

    before_budget = _request(app, "GET", "/api/v1/budget/summary", headers=headers).json()
    assert before_budget["safe_to_spend"] == 765_000

    capture = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers).json()
    assert capture["matched_transaction_id"] == existing_tx["id"]
    item_a, item_b = capture["order_items"][0], capture["order_items"][1]

    attach = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture['id']}/review",
        json={
            "action": "ATTACH",
            "target_transaction_id": existing_tx["id"],
            "item_categories": {
                item_a["id"]: "dorm_living",
                item_b["id"]: "fashion",
            },
        },
        headers=headers,
    )
    assert attach.status_code == 200
    body = attach.json()
    assert body["pending_capture"]["status"] == "attached"
    assert body["pending_capture"]["confirmed_transaction_id"] == existing_tx["id"]
    assert body["transaction"]["id"] == existing_tx["id"]
    assert body["budget_summary"]["safe_to_spend"] == 765_000

    items_by_id = {it["id"]: it for it in body["pending_capture"]["order_items"]}
    assert items_by_id[item_a["id"]]["transaction_id"] == existing_tx["id"]
    assert items_by_id[item_a["id"]]["item_category"] == "dorm_living"
    assert items_by_id[item_b["id"]]["transaction_id"] == existing_tx["id"]
    assert items_by_id[item_b["id"]]["item_category"] == "fashion"

    # Still exactly 1 transaction and Safe-to-Spend unchanged; pending inbox is empty.
    tx_list = _request(app, "GET", "/api/v1/transactions", headers=headers).json()
    assert tx_list["total"] == 1
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 0

    # Re-reviewing an attached capture returns 409.
    retry = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{capture['id']}/review",
        json={"action": "CONFIRM"},
        headers=headers,
    )
    assert retry.status_code == 409
    assert retry.json()["error"]["code"] == "PENDING_CAPTURE_ALREADY_RESOLVED"


def test_attach_enforces_student_identity_ownership_and_validates_target_transaction():
    repo = InMemoryRepository()
    app = _build_app(repo=repo)
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    today_iso = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).date().isoformat()
    tx_b = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": today_iso,
            "note": "Student B expense",
            "idempotency_key": "tx-b-own",
        },
        headers=headers_b,
    ).json()
    income_a = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "income",
            "category": "other",
            "date": today_iso,
            "note": "Student A income",
            "idempotency_key": "tx-a-inc",
        },
        headers=headers_a,
    ).json()

    cap_a = _request(app, "POST", "/api/v1/ingest/test-order", headers=headers_a).json()

    # Missing target_transaction_id -> 422
    missing = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_a['id']}/review",
        json={"action": "ATTACH"},
        headers=headers_a,
    )
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "TARGET_TRANSACTION_REQUIRED"

    # Cross-owner target_transaction_id (Student B's tx) -> 404
    cross_tx = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_a['id']}/review",
        json={"action": "ATTACH", "target_transaction_id": tx_b["id"]},
        headers=headers_a,
    )
    assert cross_tx.status_code == 404
    assert cross_tx.json()["error"]["code"] == "TARGET_TRANSACTION_NOT_FOUND"

    # Nonexistent target_transaction_id -> 404
    nonexistent = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_a['id']}/review",
        json={"action": "ATTACH", "target_transaction_id": "does-not-exist"},
        headers=headers_a,
    )
    assert nonexistent.status_code == 404

    # Income transaction cannot be attached to -> 422
    income_attach = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_a['id']}/review",
        json={"action": "ATTACH", "target_transaction_id": income_a["id"]},
        headers=headers_a,
    )
    assert income_attach.status_code == 422
    assert income_attach.json()["error"]["code"] == "INVALID_TARGET_TRANSACTION"

    # Cross-owner capture_id (Student B trying to attach Student A's capture) -> 404
    cross_cap = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_a['id']}/review",
        json={"action": "ATTACH", "target_transaction_id": tx_b["id"]},
        headers=headers_b,
    )
    assert cross_cap.status_code == 404
    assert cross_cap.json()["error"]["code"] == "PENDING_CAPTURE_NOT_FOUND"

    # Capture remains pending for Student A.
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers_a).json()["total_count"] == 1


def test_multipart_email_prefers_html_body_without_duplicating_items():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-mime-1')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    # Both text_body and html_body carry the same purchase.
    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210MIME1",
            "message_id": "<mime-1@shopee.vn>",
            "text_body": (
                "Mã đơn hàng: 261210MIME1\n"
                "- Sổ tay A5 x1 - 55.000đ\n"
                "Tổng thanh toán: 55.000đ"
            ),
            "html_body": (
                "<html><body>"
                "<p>Mã đơn hàng: 261210MIME1</p>"
                "<p>- Sổ tay A5 x1 - 55.000đ</p>"
                "<p>Tổng thanh toán: 55.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "pending_capture_created"

    captures = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["items"]
    assert len(captures) == 1
    assert len(captures[0]["order_items"]) == 1
    assert captures[0]["order_items"][0]["line_total"] == 55_000

    # Fallback to text_body when html_body has only empty/boilerplate tags.
    resp_fallback = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210MIME2",
            "message_id": "<mime-2@shopee.vn>",
            "text_body": (
                "Mã đơn hàng: 261210MIME2\n"
                "- Bút bi xanh x1 - 15.000đ\n"
                "- Bút bi xanh x1 - 15.000đ\n"
                "Tổng thanh toán: 30.000đ"
            ),
            "html_body": "<html><body><script>track()</script></body></html>",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp_fallback.status_code == 200
    captures = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["items"]
    fallback_cap = next(c for c in captures if c["external_order_id"] == "261210MIME2")
    # Two identical lines within the same representation are preserved.
    assert len(fallback_cap["order_items"]) == 2


def test_multiline_delivery_address_continuations_redacted_before_parser():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR1",
                total_paid=55_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-1')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR1",
            "message_id": "<addr-1@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: KTX<br>123 Đường Mẫu<br>Phường Mẫu</p>"
                "<p>Mã đơn hàng: 261210ADDR1</p>"
                "<p>- Sổ tay A5 x1 - 55.000đ</p>"
                "<p>Tổng thanh toán: 55.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "KTX" not in redacted
    assert "123 Đường Mẫu" not in redacted
    assert "Phường Mẫu" not in redacted
    assert "[REDACTED_ADDRESS]" in redacted
    assert "261210ADDR1" in redacted
    assert "Sổ tay A5" in redacted
    assert "55.000đ" in redacted


def test_forwarded_header_display_names_redacted_before_parser():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210FWD1",
                total_paid=55_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-fwd-hdr')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "friend@gmail.com",
            "subject": "Fwd: Xác nhận đơn hàng Shopee #261210FWD1",
            "message_id": "<fwd-hdr-1@gmail.com>",
            "text_body": (
                "---------- Forwarded message ---------\n"
                "From: Trần Thị Mẫu <sender@example.com>\n"
                "To: Nguyễn Văn Mẫu <student@example.com>\n"
                "Mã đơn hàng: 261210FWD1\n"
                "- Sổ tay A5 x1 - 55.000đ\n"
                "Tổng thanh toán: 55.000đ"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "Nguyễn Văn Mẫu" not in redacted
    assert "Trần Thị Mẫu" not in redacted
    assert "student@example.com" not in redacted
    assert "sender@example.com" not in redacted
    assert "261210FWD1" in redacted


def test_boundary_order_dates_do_not_break_pending_inbox_listing():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-boundary-date')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    for suffix, order_date in [("MIN", "0001-01-01"), ("MAX", "9999-12-31")]:
        resp = _request(
            app,
            "POST",
            "/api/v1/ingest/email-webhook",
            json={
                "to": alias,
                "from": "Shopee <order@shopee.vn>",
                "subject": f"Xác nhận đơn hàng #261210DATE{suffix}",
                "date": order_date,
                "message_id": f"<boundary-{suffix}@shopee.vn>",
                "text_body": (
                    f"Mã đơn hàng: 261210DATE{suffix}\n"
                    "- Sổ tay A5 x1 - 55.000đ\n"
                    "Tổng thanh toán: 55.000đ"
                ),
            },
            headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "pending_capture_created"

    inbox = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers)
    assert inbox.status_code == 200
    assert inbox.json()["total_count"] == 2


def test_mid_subject_recipient_name_excluded_from_parser_input():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210SUBJ1",
                total_paid=55_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-subj-pii')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng cho Lê Minh Khôi #261210SUBJ1",
            "message_id": "<subj-pii-1@shopee.vn>",
            "text_body": (
                "- Sổ tay A5 x1 - 55.000đ\n"
                "Tổng thanh toán: 55.000đ"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    assert "Lê Minh Khôi" not in seen_inputs[0].subject
    assert "Lê Minh Khôi" not in seen_inputs[0].redacted_text
    assert "261210SUBJ1" in seen_inputs[0].subject


def test_unclosed_script_openers_and_large_html_do_not_stall_event_loop():
    import time

    from app.shopee_parser import MAX_HTML_BODY_CHARS, _html_to_plain_lines

    malicious_html = ("<script>" * 10_000) + ("x" * 20_000)
    started = time.perf_counter()
    _html_to_plain_lines(malicious_html)
    elapsed = time.perf_counter() - started
    assert elapsed < 0.5

    # Closed script/style/head blocks are still stripped, and oversized HTML is bounded.
    oversized = (
        "<html><head><style>.a{}</style></head><body>"
        "<script>track()</script>"
        "<p>Mã đơn hàng: 261210HTML1</p>"
        + ("a" * (MAX_HTML_BODY_CHARS + 50_000))
        + "<p>TRAILING_MARKER_SHOULD_BE_TRUNCATED</p></body></html>"
    )
    plain = _html_to_plain_lines(oversized)
    assert "track()" not in plain
    assert ".a{}" not in plain
    assert "261210HTML1" in plain
    assert "TRAILING_MARKER_SHOULD_BE_TRUNCATED" not in plain


def test_shopee_newsletter_with_footer_domain_only_is_ignored():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-newsletter')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <newsletter@shopee.vn>",
            "subject": "Flash Sale 12.12 giảm đến 50%",
            "message_id": "<newsletter-1@shopee.vn>",
            "html_body": "<html><body><p>Mua ngay hôm nay!</p><footer>shopee.vn</footer></body></html>",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert resp.json() == {"status": "ignored", "reason": "non_shopee_non_verification"}

    inbox = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()
    assert inbox["total_count"] == 0


async def _post_concurrent_duplicate_while_in_flight(
    client: httpx.AsyncClient,
    *,
    payload: dict[str, str],
    wh_headers: dict[str, str],
    entered: asyncio.Event,
    release: asyncio.Event,
) -> tuple[httpx.Response, httpx.Response]:
    t1 = asyncio.create_task(
        client.post("/api/v1/ingest/email-webhook", json=payload, headers=wh_headers)
    )
    try:
        await asyncio.wait_for(entered.wait(), timeout=2.0)
        r2 = await asyncio.wait_for(
            client.post("/api/v1/ingest/email-webhook", json=payload, headers=wh_headers),
            timeout=2.0,
        )
        release.set()
        r1 = await asyncio.wait_for(t1, timeout=2.0)
        return r1, r2
    finally:
        release.set()
        if not t1.done():
            t1.cancel()
            await asyncio.gather(t1, return_exceptions=True)


def test_concurrent_same_message_id_without_order_id_creates_single_capture_and_releases_on_error():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    async def _run():
        entered = asyncio.Event()
        release = asyncio.Event()
        should_fail = True
        parse_calls = 0

        class PausingParser:
            async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
                nonlocal should_fail, parse_calls
                if should_fail:
                    raise RuntimeError("transient parser error")
                parse_calls += 1
                entered.set()
                await release.wait()
                return ParsedShopeeEmail(
                    external_order_id=None,
                    total_paid=55_000,
                    items=[],
                )

        app = create_app(
            auth_config=AuthConfig(
                supabase_url="https://proj.supabase.co",
                jwt_secret=TEST_SECRET,
                local_dev_auth=False,
            ),
            repository=InMemoryRepository(),
            email_webhook_secret=TEST_WEBHOOK_SECRET,
            email_parser=PausingParser(),
        )
        headers = {"Authorization": f"Bearer {_make_token('student-race-msg')}"}
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            alias = (
                await client.get("/api/v1/ingest/forwarding-alias", headers=headers)
            ).json()["alias_email"]
            payload = {
                "to": alias,
                "from": "Shopee <order@shopee.vn>",
                "subject": "Xác nhận đơn hàng Shopee",
                "message_id": "<race-msg-1@shopee.vn>",
                "text_body": "Đơn hàng của bạn\nTổng thanh toán: 55.000đ",
            }
            wh_headers = {"X-Webhook-Secret": TEST_WEBHOOK_SECRET}

            # 1. First attempt fails in parser -> reservation must be released.
            failed_resp = await client.post("/api/v1/ingest/email-webhook", json=payload, headers=wh_headers)
            assert failed_resp.status_code == 500
            should_fail = False

            # 2. Concurrent deliveries of the same message_id -> only 1 creates a capture.
            r1, r2 = await _post_concurrent_duplicate_while_in_flight(
                client,
                payload=payload,
                wh_headers=wh_headers,
                entered=entered,
                release=release,
            )

            assert parse_calls == 1
            assert r1.status_code == 200
            assert r1.json()["status"] == "pending_capture_created"
            assert r2.status_code == 503
            assert r2.json()["error"]["code"] == "MESSAGE_IN_FLIGHT"

            # Subsequent retry after first parse committed -> 200 deduplicated.
            r3 = await client.post("/api/v1/ingest/email-webhook", json=payload, headers=wh_headers)
            assert r3.status_code == 200
            assert r3.json()["status"] == "deduplicated"

            inbox = (
                await client.get("/api/v1/ingest/pending-captures", headers=headers)
            ).json()
            assert inbox["total_count"] == 1

    asyncio.run(_run())


def test_gmail_verification_empty_preserves_existing_and_revoked_alias_ignored():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-gmail-edge')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]
    wh_headers = {"X-Webhook-Secret": TEST_WEBHOOK_SECRET}

    # First valid verification stores code & href-only link.
    r1 = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail Forwarding Confirmation",
            "message_id": "<gmail-href-1@google.com>",
            "html_body": (
                '<p>Code: #88776655</p>'
                '<a href="https://mail-settings.google.com/mail/vf-abc123">Confirm</a>'
            ),
        },
        headers=wh_headers,
    )
    assert r1.status_code == 200
    assert r1.json()["status"] == "verification_stored"

    alias_state = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()
    assert alias_state["verification"]["code"] == "88776655"
    assert alias_state["verification"]["link"] == "https://mail-settings.google.com/mail/vf-abc123"
    first_received_at = alias_state["verification"]["received_at"]

    # Empty Gmail verification does not overwrite existing code/link or timestamp.
    r2 = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail notice without code or link",
            "message_id": "<gmail-empty-1@google.com>",
            "text_body": "Please review your forwarding settings.",
        },
        headers=wh_headers,
    )
    assert r2.status_code == 200
    assert r2.json() == {"status": "ignored", "reason": "gmail_verification_empty"}
    after_empty = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()
    assert after_empty["verification"]["code"] == "88776655"
    assert after_empty["verification"]["received_at"] == first_received_at

    # Revoked alias during store_verification returns ignored instead of verification_stored.
    from pydantic import SecretStr
    from app.email_ingest import (
        EmailIngestService,
        EmailWebhookPayload,
        InMemoryForwardingAliasStore,
        extract_gmail_verification,
    )

    # Embedded Google URL inside a non-Google href host must not be accepted.
    _code_evil, link_evil = extract_gmail_verification(
        "Confirm",
        '<a href="https://evil.example/?next=https://mail-settings.google.com/mail/vf-123">Click</a>',
        None,
    )
    assert link_evil is None

    class _RevokingStore(InMemoryForwardingAliasStore):
        def resolve_active_owner(self, recipient_email: str) -> str | None:
            return "student-revoked"

        def store_verification(self, recipient_email: str, *, code: str | None, link: str | None) -> bool:
            return False

    svc2 = EmailIngestService(store=_RevokingStore(), webhook_secret=SecretStr("sec"))
    res = asyncio.run(
        svc2.handle_webhook(
            EmailWebhookPayload(
                to="revoked@ingest.carenta.vn",
                **{"from": "forwarding-noreply@google.com"},
                subject="Code #12345678",
                message_id="<gmail-revoked@google.com>",
                text_body="Confirmation code: 12345678",
            ),
            "sec",
        )
    )
    assert res.status == "ignored"
    assert res.reason == "alias_revoked"


def test_claimed_transaction_excluded_from_suggestions_and_rejected_on_second_attach():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-claim')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]
    wh_headers = {"X-Webhook-Secret": TEST_WEBHOOK_SECRET}

    tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 90_000,
            "kind": "expense",
            "category": "shopping",
            "date": "2026-12-10",
            "note": "Manual Shopee order",
            "idempotency_key": "claim-tx-1",
        },
        headers=headers,
    ).json()

    for idx in (1, 2):
        r = _request(
            app,
            "POST",
            "/api/v1/ingest/email-webhook",
            json={
                "to": alias,
                "from": "Shopee <order@shopee.vn>",
                "subject": f"Xác nhận đơn hàng #261210CLM{idx}",
                "date": "2026-12-10",
                "message_id": f"<claim-{idx}@shopee.vn>",
                "text_body": f"Mã đơn hàng: 261210CLM{idx}\n- Sổ tay x1 - 90.000đ\nTổng thanh toán: 90.000đ",
            },
            headers=wh_headers,
        )
        assert r.status_code == 200

    inbox1 = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()
    assert inbox1["total_count"] == 2
    cap1_id = inbox1["items"][0]["id"]
    cap2_id = inbox1["items"][1]["id"]
    assert inbox1["items"][0]["matched_transaction_id"] == tx["id"]
    assert inbox1["items"][1]["matched_transaction_id"] == tx["id"]

    # Attach cap1 to tx -> succeeds.
    att1 = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap1_id}/review",
        json={"action": "ATTACH", "target_transaction_id": tx["id"]},
        headers=headers,
    )
    assert att1.status_code == 200

    # Remaining pending capture no longer suggests the already-claimed tx.
    inbox2 = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()
    assert inbox2["total_count"] == 1
    assert inbox2["items"][0]["matched_transaction_id"] is None
    assert inbox2["items"][0]["duplicate_candidate"] is None

    # Attempting to attach cap2 to the same tx -> 409 TARGET_TRANSACTION_ALREADY_CLAIMED.
    att2 = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap2_id}/review",
        json={"action": "ATTACH", "target_transaction_id": tx["id"]},
        headers=headers,
    )
    assert att2.status_code == 409
    assert att2.json()["error"]["code"] == "TARGET_TRANSACTION_ALREADY_CLAIMED"


def test_confirm_out_of_range_default_amount_returns_422_and_allows_valid_override():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    class OverLimitParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            return ParsedShopeeEmail(
                external_order_id="261210HUGE1",
                total_paid=2_000_000_000_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=OverLimitParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-overlimit')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    wh = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210HUGE1",
            "date": "2026-12-10",
            "message_id": "<overlimit-1@shopee.vn>",
            "text_body": "Mã đơn hàng: 261210HUGE1\nTổng thanh toán: 2000000000000đ",
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert wh.status_code == 200
    cap_id = wh.json()["pending_capture_id"]

    bad_confirm = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        json={"action": "CONFIRM", "confirm_large_amount": True},
        headers=headers,
    )
    assert bad_confirm.status_code == 422
    assert bad_confirm.json()["error"]["code"] == "INVALID_TRANSACTION_AMOUNT"

    ok_confirm = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        json={"action": "CONFIRM", "amount": 150_000},
        headers=headers,
    )
    assert ok_confirm.status_code == 200
    assert ok_confirm.json()["transaction"]["amount"] == 150_000


def test_shopee_parser_edge_cases_and_redaction():
    from app.shopee_parser import (
        DeterministicShopeeEmailParser,
        is_shopee_vietnam_order_email,
        strip_html_and_redact_pii,
    )

    # 1. #FLASHSALE hashtag alone is not an order marker.
    assert not is_shopee_vietnam_order_email(
        from_address="no-reply@shopee.vn",
        subject="Siêu sale #FLASHSALE hôm nay!",
        html_body=None,
        text_body="Mua ngay #FLASHSALE giảm 50%",
    )

    # 2. Text-body fallback when HTML lacks order data, plus HTML paragraph preservation,
    # standalone address label, folded forwarded header, and nested unclosed ignored tags.
    html_separate_blocks = (
        "<style><script>ignored()</style>"
        "<p>Message-ID: &lt;abc@shopee.vn&gt;</p>"
        "<p>Đến:\n  Nguyễn Văn A &lt;a@example.com&gt;</p>"
        "<p>Địa chỉ nhận hàng:</p>"
        "<p>123 Đường Lê Lợi<br>Phường Bến Nghé</p>"
        "<p>Bút bi Thiên Long x2 - 20.000đ</p>"
        "<p>Tổng thanh toán: 20.000đ</p>"
    )
    redacted = strip_html_and_redact_pii(
        subject="Fwd: Xác nhận đơn hàng #261210EDGE1",
        html_body=html_separate_blocks,
        text_body=None,
        date="2026-12-10T20:00:00Z",
    )
    assert "ignored()" not in redacted.redacted_text
    assert "Message-ID: <abc@shopee.vn>" in redacted.redacted_text
    assert "Nguyễn Văn A" not in redacted.redacted_text
    assert "a@example.com" not in redacted.redacted_text
    assert "123 Đường Lê Lợi" not in redacted.redacted_text
    assert "Phường Bến Nghé" not in redacted.redacted_text
    assert "Bút bi Thiên Long x2 - 20.000đ" in redacted.redacted_text

    # 3. Text-body fallback when HTML is promotional boilerplate without order markers.
    selected_text = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng",
        html_body="<p>Shopee Banner</p>",
        text_body="Mã đơn hàng: 261210TXT01\n- Cà phê x1 - 35.000đ\nTổng thanh toán: 35.000đ",
        date="2026-12-10",
    )
    assert "261210TXT01" in selected_text.redacted_text

    # 4. Zero-quantity item does not raise ZeroDivisionError & UTC timestamp converts to LOCAL_TZ (+7).
    parser = DeterministicShopeeEmailParser()
    zero_qty_input = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng #261210ZERO1",
        html_body=None,
        text_body="Mã đơn hàng: 261210ZERO1\n- Quà tặng x0 - 10.000đ\nTổng thanh toán: 10.000đ",
        date="2026-12-10T20:00:00Z",
    )
    parsed = asyncio.run(parser.parse(zero_qty_input))
    assert parsed.extraction_partial is True
    assert parsed.items == []
    assert str(parsed.order_date) == "2026-12-11"


def test_orchestrator_insight_cache_skips_stale_write_after_invalidation():
    import datetime as dt
    from app.orchestrator import AssistantOrchestrator
    from app.email_ingest import ItemizedStatsResponse
    from app.scheduler import AssistantStateStore, BackgroundJobScheduler

    repo = InMemoryRepository()
    state_store = AssistantStateStore()
    user_id = "student-insight-gen"
    orch = AssistantOrchestrator(
        repo=repo,
        state_store=state_store,
        scheduler=BackgroundJobScheduler(repo=repo, state_store=state_store),
        clock=lambda: dt.datetime(2026, 12, 10, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=7))),
    )

    def _invalidating_provider(uid: str, today: dt.date) -> ItemizedStatsResponse:
        # Simulate an ATTACH completing while insight is being built.
        orch.invalidate_insights(uid)
        return ItemizedStatsResponse(
            period="month",
            start_date=today.isoformat(),
            end_date=today.isoformat(),
            total_amount=0,
            total_items=0,
            order_count=0,
            categories=[],
            top_items=[],
        )

    orch.set_itemized_summary_provider(_invalidating_provider)
    orch.get_snapshot(user_id)
    assert user_id not in orch._insight_cache


def test_attach_enforces_same_amount_and_calendar_day_date_window():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-attach-match')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    # Ingest a 135,000 VND capture dated 2026-12-10.
    wh = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ATT1",
            "date": "2026-12-10",
            "message_id": "<att-match-1@shopee.vn>",
            "text_body": (
                "Mã đơn hàng: 261210ATT1\n"
                "- Tai nghe x1 - 135.000đ\n"
                "Tổng thanh toán: 135.000đ"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert wh.status_code == 200
    cap_id = wh.json()["pending_capture_id"]

    wrong_amt_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 10_000,
            "kind": "expense",
            "category": "shopping",
            "date": "2026-12-10",
            "note": "Wrong amount",
            "idempotency_key": "att-wrong-amt",
        },
        headers=headers,
    ).json()

    wrong_date_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": "2026-12-05",
            "note": "Out of window",
            "idempotency_key": "att-wrong-date",
        },
        headers=headers,
    ).json()

    matching_tx = _request(
        app,
        "POST",
        "/api/v1/transactions",
        json={
            "amount": 135_000,
            "kind": "expense",
            "category": "shopping",
            "date": "2026-12-11",
            "note": "Matching within ±1 calendar day",
            "idempotency_key": "att-match",
        },
        headers=headers,
    ).json()

    # Wrong amount -> 422 and stays pending
    res_amt = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        json={"action": "ATTACH", "target_transaction_id": wrong_amt_tx["id"]},
        headers=headers,
    )
    assert res_amt.status_code == 422
    assert res_amt.json()["error"]["code"] == "TARGET_TRANSACTION_MISMATCH"
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 1

    # Out of ±1 calendar day window -> 422 and stays pending
    res_date = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        json={"action": "ATTACH", "target_transaction_id": wrong_date_tx["id"]},
        headers=headers,
    )
    assert res_date.status_code == 422
    assert res_date.json()["error"]["code"] == "TARGET_TRANSACTION_MISMATCH"
    assert "±1 calendar day" in res_date.json()["error"]["message"]
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 1

    # Matching ±1 calendar day same-amount expense -> 200 attached
    res_ok = _request(
        app,
        "POST",
        f"/api/v1/ingest/pending-captures/{cap_id}/review",
        json={"action": "ATTACH", "target_transaction_id": matching_tx["id"]},
        headers=headers,
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["pending_capture"]["status"] == "attached"
    assert _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()["total_count"] == 0


def test_multiline_address_continuation_starting_with_hiep_is_redacted():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR2",
                total_paid=120_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-hiep')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR2",
            "message_id": "<addr-hiep@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: 42 Đường Số 8<br>Hiệp Bình Chánh, TP. Thủ Đức<br>TP. Hồ Chí Minh</p>"
                "<p>Mã đơn hàng: 261210ADDR2</p>"
                "<p>- Bàn phím cơ x1 - 120.000đ</p>"
                "<p>Tổng thanh toán: 120.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "Hiệp Bình Chánh" not in redacted
    assert "Thủ Đức" not in redacted
    assert "Hồ Chí Minh" not in redacted
    assert "Bàn phím cơ" in redacted
    assert "120.000đ" in redacted


def test_multiline_address_with_bulleted_continuation_is_redacted_while_preserving_items():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR3",
                total_paid=150_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-bullet')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR3",
            "message_id": "<addr-bullet@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: KTX<br>- 123 Đường Mẫu<br>Phường Mẫu<br>- Áo thun cotton x2 - 150.000đ</p>"
                "<p>Mã đơn hàng: 261210ADDR3</p>"
                "<p>Tổng thanh toán: 150.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "KTX" not in redacted
    assert "123 Đường Mẫu" not in redacted
    assert "Phường Mẫu" not in redacted
    assert "Áo thun cotton" in redacted
    assert "150.000đ" in redacted


def test_multiline_address_with_postal_code_continuation_is_redacted_while_preserving_items():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR4",
                total_paid=195_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-postal')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR4",
            "message_id": "<addr-postal@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: 123 Nguyễn Huệ<br>- Phường Bến Nghé - 70000<br>- Đường số 5 - 10.000<br>Quận 1, TP.HCM<br>- Túi zip x2 - 50.000<br>- Áo thun cotton x2 - 150.000đ<br>- Cà phê sữa đá - 45.000đ</p>"
                "<p>Mã đơn hàng: 261210ADDR4</p>"
                "<p>Tổng thanh toán: 195.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "123 Nguyễn Huệ" not in redacted
    assert "Phường Bến Nghé" not in redacted
    assert "70000" not in redacted
    assert "Đường số 5" not in redacted
    assert "10.000" not in redacted
    assert "Quận 1" not in redacted
    assert "TP.HCM" not in redacted
    assert "Túi zip" in redacted
    assert "50.000" in redacted
    assert "Áo thun cotton" in redacted
    assert "150.000đ" in redacted
    assert "Cà phê sữa đá" in redacted
    assert "45.000đ" in redacted


def test_html_address_continuation_in_sibling_paragraph_is_redacted_while_item_survives():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR5",
                total_paid=15_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-sibling')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR5",
            "message_id": "<addr-sibling@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: 123 Nguyễn Huệ</p>"
                "<p>- Phường Bến Nghé - 70000</p>"
                "<p>Quận 1, TP. Hồ Chí Minh</p>"
                "<p>- Bút bi - 15.000đ</p>"
                "<p>Mã đơn hàng: 261210ADDR5</p>"
                "<p>Tổng thanh toán: 15.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "123 Nguyễn Huệ" not in redacted
    assert "Phường Bến Nghé" not in redacted
    assert "70000" not in redacted
    assert "Quận 1" not in redacted
    assert "Hồ Chí Minh" not in redacted
    assert "- Bút bi - 15.000đ" in redacted
    assert "261210ADDR5" in redacted
    assert "15.000đ" in redacted


def test_html_unhinted_address_continuation_in_sibling_paragraph_is_redacted_while_item_survives():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210ADDR6",
                total_paid=15_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-addr-unhinted')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "Shopee <order@shopee.vn>",
            "subject": "Xác nhận đơn hàng #261210ADDR6",
            "message_id": "<addr-unhinted@shopee.vn>",
            "html_body": (
                "<html><body>"
                "<p>Địa chỉ giao hàng: Phường Bến Nghé</p>"
                "<p>123 Nguyễn Huệ - 70000</p>"
                "<p>- Nguyễn Huệ - 70000</p>"
                "<p>Chi tiết đơn hàng:</p>"
                "<p>- Bút bi - 15000</p>"
                "<p>Mã đơn hàng: 261210ADDR6</p>"
                "<p>Tổng thanh toán: 15.000đ</p>"
                "</body></html>"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    assert "Phường Bến Nghé" not in redacted
    assert "123 Nguyễn Huệ" not in redacted
    assert "Nguyễn Huệ" not in redacted
    assert "70000" not in redacted
    assert "- Bút bi - 15000" in redacted
    assert "261210ADDR6" in redacted
    assert "15.000đ" in redacted


def test_forwarded_multi_recipient_header_redacts_all_personal_display_names():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210FWD2",
                total_paid=55_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-fwd-multi')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "friend@gmail.com",
            "subject": "Fwd: Xác nhận đơn hàng Shopee #261210FWD2",
            "message_id": "<fwd-multi-1@gmail.com>",
            "text_body": (
                "---------- Forwarded message ---------\n"
                "From: Shopee <order@shopee.vn>\n"
                "To: Nguyễn Văn A <a@example.com>, Trần Thị B <b@example.com>\n"
                'Cc: "Lê, Văn C" <c@example.com>, Phạm Thị D <d@example.com>\n'
                "Ghi chú: Trần Thị B đã xác nhận\n"
                "Mã đơn hàng: 261210FWD2\n"
                "- Sổ tay A5 x1 - 55.000đ\n"
                "Tổng thanh toán: 55.000đ"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    for pii in [
        "Nguyễn Văn A",
        "Trần Thị B",
        "Lê, Văn C",
        "Phạm Thị D",
        "a@example.com",
        "b@example.com",
        "c@example.com",
        "d@example.com",
    ]:
        assert pii not in redacted
    assert "Shopee <order@shopee.vn>" in redacted
    assert "261210FWD2" in redacted


def test_forwarded_multiline_header_continuation_and_shopee_spoofed_display_name_are_redacted():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    seen_inputs: list[EmailParserInput] = []

    class SpyParser:
        async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
            seen_inputs.append(parser_input)
            return ParsedShopeeEmail(
                external_order_id="261210FWD3",
                total_paid=55_000,
                items=[],
            )

    app = create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_SECRET,
            local_dev_auth=False,
        ),
        repository=InMemoryRepository(),
        email_webhook_secret=TEST_WEBHOOK_SECRET,
        email_parser=SpyParser(),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-fwd-multiline')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    resp = _request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        json={
            "to": alias,
            "from": "friend@gmail.com",
            "subject": "Fwd: Xác nhận đơn hàng Shopee #261210FWD3",
            "message_id": "<fwd-multiline-1@gmail.com>",
            "text_body": (
                "---------- Forwarded message ---------\n"
                "From: Shopee Nguyễn Văn Mẫu <order@shopee.vn>\n"
                "Reply-To: Shopee <support@shopee.vn>\n"
                "To: Nguyễn Văn A <a@example.com>,\n"
                "Trần Thị B\n"
                "<b@example.com>\n"
                "Cc: Lê Văn C <c@example.com>\n"
                "  Phạm Thị D <d@example.com>,\n"
                "Khách hàng E <e@example.com>\n"
                "Message-ID: <msg-id-keep@gmail.com>\n"
                "Ghi chú: Trần Thị B và Shopee Nguyễn Văn Mẫu đã xác nhận\n"
                "Mã đơn hàng: 261210FWD3\n"
                "- Sổ tay A5 x1 - 55.000đ\n"
                "Tổng thanh toán: 55.000đ"
            ),
        },
        headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
    )
    assert resp.status_code == 200
    assert len(seen_inputs) == 1
    redacted = seen_inputs[0].redacted_text
    for pii in [
        "Nguyễn Văn A",
        "Trần Thị B",
        "Lê Văn C",
        "Phạm Thị D",
        "Khách hàng E",
        "Nguyễn Văn Mẫu",
        "Shopee Nguyễn Văn Mẫu",
        "a@example.com",
        "b@example.com",
        "c@example.com",
        "d@example.com",
        "e@example.com",
    ]:
        assert pii not in redacted
    assert "Message-ID:" in redacted
    assert "Shopee <support@shopee.vn>" in redacted
    assert "<order@shopee.vn>" in redacted
    assert "Sổ tay A5" in redacted
    assert "55.000đ" in redacted


def test_shopee_promo_newsletter_with_generic_don_hang_is_ignored():
    app = _build_app()
    headers = {"Authorization": f"Bearer {_make_token('student-promo-don-hang')}"}
    alias = _request(app, "GET", "/api/v1/ingest/forwarding-alias", headers=headers).json()["alias_email"]

    for idx, sender in enumerate(["Shopee <marketing@shopee.vn>", "Shopee <order@shopee.vn>"]):
        resp = _request(
            app,
            "POST",
            "/api/v1/ingest/email-webhook",
            json={
                "to": alias,
                "from": sender,
                "subject": "Ưu đãi cuối tuần",
                "message_id": f"<promo-don-hang-{idx}@shopee.vn>",
                "text_body": "Giảm giá 50% cho đơn hàng đầu tiên tại Shopee!",
            },
            headers={"X-Webhook-Secret": TEST_WEBHOOK_SECRET},
        )
        assert resp.status_code == 200
        assert resp.json() == {"status": "ignored", "reason": "non_shopee_non_verification"}

    inbox = _request(app, "GET", "/api/v1/ingest/pending-captures", headers=headers).json()
    assert inbox["total_count"] == 0


def test_overlapping_duplicate_message_id_returns_retryable_503_when_first_parse_fails():
    from app.shopee_parser import EmailParserInput, ParsedShopeeEmail

    async def _run():
        entered = asyncio.Event()
        release = asyncio.Event()
        fail_first = True

        class FailFirstPausingParser:
            async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
                nonlocal fail_first
                if fail_first:
                    fail_first = False
                    entered.set()
                    await release.wait()
                    raise RuntimeError("transient parser error")
                return ParsedShopeeEmail(
                    external_order_id=None,
                    total_paid=55_000,
                    items=[],
                )

        app = create_app(
            auth_config=AuthConfig(
                supabase_url="https://proj.supabase.co",
                jwt_secret=TEST_SECRET,
                local_dev_auth=False,
            ),
            repository=InMemoryRepository(),
            email_webhook_secret=TEST_WEBHOOK_SECRET,
            email_parser=FailFirstPausingParser(),
        )
        headers = {"Authorization": f"Bearer {_make_token('student-inflight-fail')}"}
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            alias = (
                await client.get("/api/v1/ingest/forwarding-alias", headers=headers)
            ).json()["alias_email"]
            payload = {
                "to": alias,
                "from": "Shopee <order@shopee.vn>",
                "subject": "Xác nhận đơn hàng Shopee",
                "message_id": "<inflight-fail-1@shopee.vn>",
                "text_body": "Tổng thanh toán: 55.000đ",
            }
            wh_headers = {"X-Webhook-Secret": TEST_WEBHOOK_SECRET}

            r1, r2 = await _post_concurrent_duplicate_while_in_flight(
                client,
                payload=payload,
                wh_headers=wh_headers,
                entered=entered,
                release=release,
            )
            assert r2.status_code == 503
            assert r2.json()["error"]["code"] == "MESSAGE_IN_FLIGHT"
            assert r1.status_code == 500

            # Worker retries after 503 -> succeeds and creates the single capture.
            r3 = await client.post("/api/v1/ingest/email-webhook", json=payload, headers=wh_headers)
            assert r3.status_code == 200
            assert r3.json()["status"] == "pending_capture_created"

            inbox = (
                await client.get("/api/v1/ingest/pending-captures", headers=headers)
            ).json()
            assert inbox["total_count"] == 1

    asyncio.run(_run())


def test_deterministic_parser_extracts_html_table_items_from_shopee_fixture():
    from email import message_from_bytes
    from pathlib import Path

    from app.shopee_parser import (
        DeterministicShopeeEmailParser,
        evaluate_math_cross_check,
        strip_html_and_redact_pii,
    )

    fixture_path = (
        Path(__file__).resolve().parents[2]
        / "carenta-email-worker"
        / "test"
        / "fixtures"
        / "shopee-order.eml"
    )
    msg = message_from_bytes(fixture_path.read_bytes())
    text_body = None
    html_body = None
    for part in msg.walk():
        ctype = part.get_content_type()
        payload = part.get_payload(decode=True)
        if not payload:
            continue
        decoded = payload.decode(part.get_content_charset() or "utf-8")
        if ctype == "text/plain":
            text_body = decoded
        elif ctype == "text/html":
            html_body = decoded

    redacted = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng Shopee #261210ABC",
        html_body=html_body,
        text_body=text_body,
        date=msg.get("Date"),
    )
    assert "Nguyễn Văn A" not in redacted.redacted_text
    assert "student@gmail.com" not in redacted.redacted_text

    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.external_order_id == "261210ABC"
    assert parsed.total_paid == 85_000
    assert len(parsed.items) == 2
    assert parsed.items[0].name == "Bút bi Thiên Long TL-027"
    assert parsed.items[0].quantity == 2
    assert parsed.items[0].unit_price == 15_000
    assert parsed.items[0].line_total == 30_000
    assert parsed.items[1].name == "Sổ tay A5 Campus"
    assert parsed.items[1].quantity == 1
    assert parsed.items[1].unit_price == 55_000
    assert parsed.items[1].line_total == 55_000
    assert evaluate_math_cross_check(parsed) == (False, None)


def test_select_preferred_body_chooses_plain_text_over_html_confirmation_heading():
    from app.shopee_parser import DeterministicShopeeEmailParser, strip_html_and_redact_pii

    redacted = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng #261210TXT",
        html_body="<p>Xác nhận đơn hàng #261210TXT</p>",
        text_body=(
            "Mã đơn hàng: 261210TXT\n"
            "- Sổ tay A5 x1 - 45.000đ\n"
            "Tổng thanh toán: 45.000đ"
        ),
    )
    assert "Sổ tay A5" in redacted.redacted_text
    assert "Tổng thanh toán: 45.000đ" in redacted.redacted_text
    assert "Xác nhận đơn hàng #261210TXT" not in redacted.redacted_text

    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.external_order_id == "261210TXT"
    assert parsed.total_paid == 45_000
    assert len(parsed.items) == 1
    assert parsed.items[0].name == "Sổ tay A5"


def test_plaintext_address_redaction_persists_across_consecutive_blank_lines():
    from app.shopee_parser import DeterministicShopeeEmailParser, strip_html_and_redact_pii

    redacted = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng #261210BLK",
        html_body=None,
        text_body=(
            "Địa chỉ nhận hàng: 123 Nguyễn Trãi\n\n\n"
            "Phường 5, Quận 5, TP.HCM\n\n\n"
            "Mã đơn hàng: 261210BLK\n"
            "- Sổ tay A5 x1 - 45.000đ\n"
            "Tổng thanh toán: 45.000đ"
        ),
    )
    assert "123 Nguyễn Trãi" not in redacted.redacted_text
    assert "Phường 5" not in redacted.redacted_text
    assert "Quận 5" not in redacted.redacted_text
    assert "Mã đơn hàng: 261210BLK" in redacted.redacted_text
    assert "- Sổ tay A5 x1 - 45.000đ" in redacted.redacted_text
    assert "Tổng thanh toán: 45.000đ" in redacted.redacted_text

    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.external_order_id == "261210BLK"
    assert parsed.total_paid == 45_000
    assert len(parsed.items) == 1
    assert parsed.items[0].name == "Sổ tay A5"


def test_forwarded_empty_header_redacts_recipient_across_structural_blank_and_stops_at_non_recipient():
    from app.shopee_parser import strip_html_and_redact_pii

    # Case 1: HTML-split header with structural blank line before recipient
    redacted_html = strip_html_and_redact_pii(
        subject="Fwd: Xác nhận đơn hàng #261210FWD",
        html_body=(
            "<p>To:</p>"
            "<p>Tran Minh Khanh &lt;khanh.student@gmail.com&gt;</p>"
            "<p>Mã đơn hàng: 261210FWD</p>"
            "<p>Tổng thanh toán: 50.000đ</p>"
        ),
        text_body=None,
    )
    assert "Tran Minh Khanh" not in redacted_html.redacted_text
    assert "khanh.student@gmail.com" not in redacted_html.redacted_text
    assert "[REDACTED_NAME]" in redacted_html.redacted_text
    assert "[REDACTED_EMAIL]" in redacted_html.redacted_text
    assert "Mã đơn hàng: 261210FWD" in redacted_html.redacted_text

    # Case 2: Empty header followed by blank line then non-recipient header/order section
    redacted_plain = strip_html_and_redact_pii(
        subject="Fwd: Xác nhận đơn hàng #261210FWD",
        html_body=None,
        text_body=(
            "Cc:\n\n"
            "Date: Thu, 10 Dec 2026\n"
            "Mã đơn hàng: 261210FWD\n"
            "Tổng thanh toán: 50.000đ"
        ),
    )
    assert "Date: Thu, 10 Dec 2026" in redacted_plain.redacted_text
    assert "Mã đơn hàng: 261210FWD" in redacted_plain.redacted_text


def test_list_pending_captures_reads_pending_and_claimed_under_single_lock():
    from app.email_ingest import (
        EmailIngestService,
        InMemoryForwardingAliasStore,
        InMemoryPendingCaptureStore,
        PendingCaptureReviewRequest,
    )
    from app.schemas import TransactionCreate
    from app.shopee_parser import ParsedOrderItem, ParsedShopeeEmail

    repo = InMemoryRepository()
    owner_id = "student-single-lock"
    tx = repo.create_transaction(
        owner_id,
        TransactionCreate(
            amount=85_000,
            kind="expense",
            category="shopping",
            date=dt.date(2026, 12, 10),
            note="Shopee order",
            idempotency_key="tx-single-lock-1",
        ),
        today=dt.date(2026, 12, 10),
    )

    pending_store = InMemoryPendingCaptureStore()
    service = EmailIngestService(
        store=InMemoryForwardingAliasStore(),
        webhook_secret=None,
        pending_store=pending_store,
        repo=repo,
    )

    def _make_parsed(order_id: str) -> ParsedShopeeEmail:
        return ParsedShopeeEmail(
            external_order_id=order_id,
            merchant="Shopee",
            order_date=dt.date(2026, 12, 10),
            total_paid=85_000,
            shipping_fee=0,
            discount_total=0,
            payment_method="cod",
            items=[
                ParsedOrderItem(
                    name="Bút bi",
                    quantity=1,
                    unit_price=85_000,
                    line_total=85_000,
                    item_category="study",
                )
            ],
        )

    cap_attached, _ = pending_store.create_pending_capture(
        owner_id=owner_id,
        source="shopee_email",
        platform="shopee",
        message_id="<m-att@test>",
        parsed=_make_parsed("ORDERATT1"),
        needs_review=False,
        review_reason=None,
    )
    assert cap_attached is not None
    service.review_pending_capture(
        owner_id,
        cap_attached.id,
        PendingCaptureReviewRequest(action="ATTACH", target_transaction_id=tx.id),
    )

    cap_pending, _ = pending_store.create_pending_capture(
        owner_id=owner_id,
        source="shopee_email",
        platform="shopee",
        message_id="<m-pend@test>",
        parsed=_make_parsed("ORDERPEND2"),
        needs_review=False,
        review_reason=None,
    )
    assert cap_pending is not None

    class CountingLock:
        def __init__(self, inner):
            self._inner = inner
            self.enter_count = 0

        def __enter__(self):
            self.enter_count += 1
            return self._inner.__enter__()

        def __exit__(self, exc_type, exc_val, exc_tb):
            return self._inner.__exit__(exc_type, exc_val, exc_tb)

    counting_lock = CountingLock(pending_store._lock)
    pending_store._lock = counting_lock  # type: ignore[assignment]

    res = service.list_pending_captures(owner_id)
    assert counting_lock.enter_count == 1
    assert res.total_count == 1
    assert res.items[0].id == cap_pending.id
    assert res.items[0].duplicate_candidate is None


def test_attach_coordinates_with_repository_delete_lock():
    from app.email_ingest import (
        ApiHttpError,
        EmailIngestService,
        InMemoryForwardingAliasStore,
        InMemoryPendingCaptureStore,
        PendingCaptureReviewRequest,
    )
    from app.schemas import TransactionCreate
    from app.shopee_parser import ParsedOrderItem, ParsedShopeeEmail

    repo = InMemoryRepository()
    owner_id = "student-delete-race"
    tx = repo.create_transaction(
        owner_id,
        TransactionCreate(
            amount=85_000,
            kind="expense",
            category="shopping",
            date=dt.date(2026, 12, 10),
            note="Shopee order",
            idempotency_key="tx-delete-race-1",
        ),
        today=dt.date(2026, 12, 10),
    )

    pending_store = InMemoryPendingCaptureStore()
    service = EmailIngestService(
        store=InMemoryForwardingAliasStore(),
        webhook_secret=None,
        pending_store=pending_store,
        repo=repo,
    )
    cap, _ = pending_store.create_pending_capture(
        owner_id=owner_id,
        source="shopee_email",
        platform="shopee",
        message_id="<m-del-race@test>",
        parsed=ParsedShopeeEmail(
            external_order_id="ORDERDEL1",
            merchant="Shopee",
            order_date=dt.date(2026, 12, 10),
            total_paid=85_000,
            shipping_fee=0,
            discount_total=0,
            payment_method="cod",
            items=[
                ParsedOrderItem(
                    name="Bút bi",
                    quantity=1,
                    unit_price=85_000,
                    line_total=85_000,
                    item_category="study",
                )
            ],
        ),
        needs_review=False,
        review_reason=None,
    )
    assert cap is not None

    # Simulate a concurrent DELETE attempting to run right after ATTACH's first repo._lock exit.
    # If ATTACH releases repo._lock before committing owner_list[target_idx], DELETE removes tx
    # while ATTACH still reports success! With proper lock coordination, ATTACH holds repo._lock
    # through commit, so DELETE runs only after ATTACH commits (and delete returns True on the committed tx),
    # OR if DELETE ran first, ATTACH sees tx is gone and leaves capture pending.
    original_lock = repo._lock
    deleted_during_attach = False

    class DeleteOnFirstExitLock:
        def __init__(self):
            self.exits = 0

        def __enter__(self):
            return original_lock.__enter__()

        def __exit__(self, exc_type, exc_val, exc_tb):
            nonlocal deleted_during_attach
            res = original_lock.__exit__(exc_type, exc_val, exc_tb)
            self.exits += 1
            if self.exits == 1 and not deleted_during_attach:
                deleted_during_attach = True
                # Capture must ALREADY be attached before repo._lock was released!
                attached_now = any(
                    c.id == cap.id and c.status == "attached"
                    for c in pending_store._captures_by_owner.get(owner_id, [])
                )
                assert attached_now is True
                assert repo.delete_transaction(owner_id, tx.id) is True
            return res

    repo._lock = DeleteOnFirstExitLock()  # type: ignore[assignment]
    review_res = service.review_pending_capture(
        owner_id,
        cap.id,
        PendingCaptureReviewRequest(action="ATTACH", target_transaction_id=tx.id),
    )
    assert review_res.pending_capture.status == "attached"

    # Also verify: when tx is deleted before ATTACH acquires repo._lock, ATTACH fails 404 and stays pending.
    cap2, _ = pending_store.create_pending_capture(
        owner_id=owner_id,
        source="shopee_email",
        platform="shopee",
        message_id="<m-del-race-2@test>",
        parsed=ParsedShopeeEmail(
            external_order_id="ORDERDEL2",
            merchant="Shopee",
            order_date=dt.date(2026, 12, 10),
            total_paid=85_000,
            shipping_fee=0,
            discount_total=0,
            payment_method="cod",
            items=[
                ParsedOrderItem(
                    name="Bút bi",
                    quantity=1,
                    unit_price=85_000,
                    line_total=85_000,
                    item_category="study",
                )
            ],
        ),
        needs_review=False,
        review_reason=None,
    )
    assert cap2 is not None
    repo._lock = original_lock
    tx2 = repo.create_transaction(
        owner_id,
        TransactionCreate(
            amount=85_000,
            kind="expense",
            category="shopping",
            date=dt.date(2026, 12, 10),
            note="Shopee order 2",
            idempotency_key="tx-delete-race-2",
        ),
        today=dt.date(2026, 12, 10),
    )
    assert repo.delete_transaction(owner_id, tx2.id) is True
    try:
        service.review_pending_capture(
            owner_id,
            cap2.id,
            PendingCaptureReviewRequest(action="ATTACH", target_transaction_id=tx2.id),
        )
        raise AssertionError("Expected TARGET_TRANSACTION_NOT_FOUND")
    except ApiHttpError as exc:
        assert exc.status_code == 404
        assert exc.code == "TARGET_TRANSACTION_NOT_FOUND"
    assert pending_store.list_pending(owner_id).total_count == 1


def test_deterministic_parser_accepts_colon_before_table_cell_separator():
    import asyncio

    from app.shopee_parser import DeterministicShopeeEmailParser, strip_html_and_redact_pii

    html_body = """
    <html><body>
      <p>Đơn hàng #261210COL01 đã được xác nhận</p>
      <table>
        <tr><td>Bút gel Thiên Long</td><td>2</td><td>40.000₫</td></tr>
        <tr><td>Phí vận chuyển:</td><td>15.000₫</td></tr>
        <tr><td>Giảm giá:</td><td>-10.000₫</td></tr>
        <tr><td>Tổng thanh toán:</td><td>85.000₫</td></tr>
      </table>
    </body></html>
    """
    redacted = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng #261210COL01",
        html_body=html_body,
        text_body=None,
        date="2026-12-10",
    )
    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.total_paid == 85_000
    assert parsed.shipping_fee == 15_000
    assert parsed.discount_total == 10_000
    assert len(parsed.items) == 1
    assert parsed.items[0].line_total == 80_000


def test_body_selection_prefers_usable_total_and_preserves_cross_alternative_marker():
    import asyncio

    from app.shopee_parser import (
        DeterministicShopeeEmailParser,
        _select_preferred_body,
        is_shopee_vietnam_order_email,
        strip_html_and_redact_pii,
    )

    # 1. HTML has only an item row; text has order ID + usable payment total.
    html_item_only = "<table><tr><td>Bút bi</td><td>1</td><td>45.000₫</td></tr></table>"
    text_total_and_id = "Mã đơn hàng: 261210TOT01\nTổng thanh toán: 45.000đ"
    assert (
        is_shopee_vietnam_order_email(
            from_address="order@shopee.vn",
            subject="Thông báo giao dịch",
            html_body=html_item_only,
            text_body=text_total_and_id,
        )
        is True
    )
    redacted = strip_html_and_redact_pii(
        subject="Thông báo giao dịch",
        html_body=html_item_only,
        text_body=text_total_and_id,
        date="2026-12-10",
    )
    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.total_paid == 45_000

    # 2. HTML has only an order confirmation heading (marker); text has total + item (no marker).
    html_marker_only = "<p>Xác nhận đơn hàng Shopee</p>"
    text_total_and_item = "Bút bi x1 - 45.000đ\nTotal paid: 45.000đ"
    assert (
        is_shopee_vietnam_order_email(
            from_address="order@shopee.vn",
            subject="Thông báo mới",
            html_body=None,
            text_body=text_total_and_item,
        )
        is False
    )
    assert (
        is_shopee_vietnam_order_email(
            from_address="order@shopee.vn",
            subject="Thông báo mới",
            html_body=html_marker_only,
            text_body=text_total_and_item,
        )
        is True
    )
    selected = _select_preferred_body(
        html_body=html_marker_only,
        text_body=text_total_and_item,
    )
    assert "45.000đ" in selected

    # 3. Both HTML and text have usable total + items -> HTML wins tie-break.
    html_complete = (
        "<p>Đơn hàng #261210TIE01</p>"
        "<table><tr><td>Bút bi HTML</td><td>1</td><td>45.000₫</td></tr>"
        "<tr><td>Tổng thanh toán</td><td>45.000₫</td></tr></table>"
    )
    text_complete = "Đơn hàng #261210TIE01\nBút bi Text x1 - 45.000đ\nTổng thanh toán: 45.000đ"
    selected_tie = _select_preferred_body(html_body=html_complete, text_body=text_complete)
    assert "Bút bi HTML" in selected_tie


def test_forwarded_header_blank_run_is_linear_and_preserves_unrelated_headers():
    import time

    from app.shopee_parser import strip_html_and_redact_pii

    # 1. Many consecutive blank lines between `To:` and recipient should finish in linear time.
    blank_run = "\n" * 1000
    text_many_blanks = (
        f"To:{blank_run}Nguyen Van A <nguyenvana@gmail.com>\n"
        "Subject: Fwd: Đơn hàng #261210LNR01\n"
        "Tổng thanh toán: 50.000đ"
    )
    started = time.perf_counter()
    redacted = strip_html_and_redact_pii(
        subject="Fwd: Đơn hàng #261210LNR01",
        html_body=None,
        text_body=text_many_blanks,
        date="2026-12-10",
    )
    elapsed = time.perf_counter() - started
    assert elapsed < 1.0
    assert "nguyenvana@gmail.com" not in redacted.redacted_text
    assert "Nguyen Van A" not in redacted.redacted_text
    assert "[REDACTED_EMAIL]" in redacted.redacted_text

    # 2. Blank lines followed by an unrelated header must not consume that header.
    text_unrelated = (
        "To:\n\n\n"
        "Mã đơn hàng: 261210LNR02\n"
        "Tổng thanh toán: 60.000đ"
    )
    redacted_unrelated = strip_html_and_redact_pii(
        subject="Fwd: Đơn hàng #261210LNR02",
        html_body=None,
        text_body=text_unrelated,
        date="2026-12-10",
    )
    assert "Mã đơn hàng: 261210LNR02" in redacted_unrelated.redacted_text


def test_parse_item_line_preserves_product_names_containing_summary_tokens():
    import asyncio

    from app.shopee_parser import DeterministicShopeeEmailParser, strip_html_and_redact_pii

    html_body = """
    <html><body>
      <p>Đơn hàng #261210VCH01 đã được xác nhận</p>
      <table>
        <tr><td>Voucher sticker</td><td>2</td><td>15.000₫</td></tr>
        <tr><td>Áo giảm giá mùa hè</td><td>1</td><td>99.000₫</td></tr>
        <tr><td>Phí vận chuyển</td><td>0₫</td></tr>
        <tr><td>Voucher Shopee</td><td>-10.000₫</td></tr>
        <tr><td>Tổng thanh toán</td><td>119.000₫</td></tr>
      </table>
    </body></html>
    """
    redacted = strip_html_and_redact_pii(
        subject="Xác nhận đơn hàng #261210VCH01",
        html_body=html_body,
        text_body=None,
        date="2026-12-10",
    )
    parsed = asyncio.run(DeterministicShopeeEmailParser().parse(redacted))
    assert parsed.total_paid == 119_000
    assert parsed.discount_total == 10_000
    assert [item.name for item in parsed.items] == [
        "Voucher sticker",
        "Áo giảm giá mùa hè",
    ]
    assert [item.line_total for item in parsed.items] == [30_000, 99_000]


def test_confirm_coordinates_with_repository_delete_lock():
    from app.email_ingest import (
        EmailIngestService,
        InMemoryForwardingAliasStore,
        InMemoryPendingCaptureStore,
        PendingCaptureReviewRequest,
    )
    from app.shopee_parser import ParsedOrderItem, ParsedShopeeEmail

    repo = InMemoryRepository()
    owner_id = "student-confirm-lock"
    pending_store = InMemoryPendingCaptureStore()
    callback_events: list[tuple[str, bool, bool]] = []

    class TrackingLock:
        def __init__(self, inner):
            self._inner = inner
            self.depth = 0
            self.exits = 0

        def __enter__(self):
            res = self._inner.__enter__()
            self.depth += 1
            return res

        def __exit__(self, exc_type, exc_val, exc_tb):
            self.depth -= 1
            res = self._inner.__exit__(exc_type, exc_val, exc_tb)
            self.exits += 1
            if self.exits == 1:
                confirmed_now = any(
                    c.status == "confirmed" and c.confirmed_transaction_id is not None
                    for c in pending_store._captures_by_owner.get(owner_id, [])
                )
                assert confirmed_now is True
            return res

    tracking_repo_lock = TrackingLock(repo._lock)
    repo._lock = tracking_repo_lock  # type: ignore[assignment]

    def _on_tx(uid: str, tx) -> None:
        # Callback must run outside both repo._lock and pending_store._lock.
        acquired_pending = pending_store._lock.acquire(blocking=False)
        if acquired_pending:
            pending_store._lock.release()
        callback_events.append((tx.id, tracking_repo_lock.depth > 0, acquired_pending))

    service = EmailIngestService(
        store=InMemoryForwardingAliasStore(),
        webhook_secret=None,
        pending_store=pending_store,
        repo=repo,
        on_transaction_recorded=_on_tx,
    )
    cap, _ = pending_store.create_pending_capture(
        owner_id=owner_id,
        source="shopee_email",
        platform="shopee",
        message_id="<m-cfm-race@test>",
        parsed=ParsedShopeeEmail(
            external_order_id="ORDERCFM1",
            merchant="Shopee",
            order_date=dt.date(2026, 12, 10),
            total_paid=85_000,
            shipping_fee=0,
            discount_total=0,
            payment_method="cod",
            items=[
                ParsedOrderItem(
                    name="Bút bi",
                    quantity=1,
                    unit_price=85_000,
                    line_total=85_000,
                    item_category="study",
                )
            ],
        ),
        needs_review=False,
        review_reason=None,
    )
    assert cap is not None

    review_res = service.review_pending_capture(
        owner_id,
        cap.id,
        PendingCaptureReviewRequest(action="CONFIRM"),
    )
    assert review_res.pending_capture.status == "confirmed"
    assert review_res.transaction is not None
    assert callback_events == [(review_res.transaction.id, False, True)]






