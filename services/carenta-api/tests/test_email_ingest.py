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
