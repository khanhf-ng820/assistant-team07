"""Tests for SupabaseForwardingAliasStore and PostgREST persistence boundary (#152)."""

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
from app.errors import ApiHttpError
from app.forwarding_alias_store import SupabaseForwardingAliasStore
from app.main import create_app
from app.repository import InMemoryRepository
from app.settings import SupabaseSettings
from app.shopee_parser import build_sample_shopee_email_payload
from tests.conftest import TEST_JWT_SECRET, asgi_request, make_hs256_token


def _make_settings() -> SupabaseSettings:
    return SupabaseSettings(
        url="https://proj.supabase.co",
        anon_key=SecretStr("anon-key-placeholder"),
        service_role_key=SecretStr("service-role-secret-value"),
    )


@dataclass
class FakePostgRESTState:
    rows: list[dict] = field(default_factory=list)
    fail_with_exception: Exception | None = None
    fail_status: int | None = None
    fail_body: dict | None = None
    simulate_concurrent_insert_race: bool = False
    requests: list[tuple[str, str]] = field(default_factory=list)
    _now_counter: int = 0

    def _next_iso(self) -> str:
        self._now_counter += 1
        ts = dt.datetime(2026, 12, 15, 3, 0, self._now_counter, tzinfo=dt.timezone.utc)
        return ts.isoformat()

    def _make_row(self, owner_id: str, local_part: str, alias_email: str) -> dict:
        now_iso = self._next_iso()
        return {
            "id": str(uuid.uuid4()),
            "owner_id": owner_id,
            "alias_local_part": local_part,
            "alias_email": alias_email,
            "is_active": True,
            "verification_code": None,
            "verification_link": None,
            "verification_received_at": None,
            "revoked_at": None,
            "created_at": now_iso,
            "updated_at": now_iso,
        }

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

        if parsed.path == "/rest/v1/rpc/regenerate_forwarding_alias" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["p_owner_id"]
            local_part = body["p_alias_local_part"]
            alias_email = body["p_alias_email"].strip().lower()
            now_iso = self._next_iso()
            for row in self.rows:
                if row["owner_id"] == owner_id and row["is_active"]:
                    row["is_active"] = False
                    row["revoked_at"] = now_iso
                    row["verification_code"] = None
                    row["verification_link"] = None
                    row["verification_received_at"] = None
                    row["updated_at"] = now_iso
            for row in self.rows:
                if row["alias_email"] == alias_email:
                    return httpx.Response(409, json={"code": "23505", "message": "duplicate key"})
            new_row = self._make_row(owner_id, local_part, alias_email)
            self.rows.append(new_row)
            return httpx.Response(200, json=[dict(new_row)])

        if parsed.path != "/rest/v1/forwarding_aliases":
            return httpx.Response(404, json={"message": "not found"})

        if request.method == "GET":
            matched = [dict(r) for r in self.rows if _matches_filters(r, qs)]
            if "limit" in qs:
                matched = matched[: int(qs["limit"][0])]
            return httpx.Response(200, json=matched)

        if request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            owner_id = body["owner_id"]
            alias_email = body["alias_email"].strip().lower()
            if self.simulate_concurrent_insert_race:
                self.simulate_concurrent_insert_race = False
                race_row = {
                    "id": str(uuid.uuid4()),
                    "owner_id": owner_id,
                    "alias_local_part": "carenta-racedwinner",
                    "alias_email": "carenta-racedwinner@ingest.carenta.app",
                    "is_active": True,
                    "verification_code": None,
                    "verification_link": None,
                    "verification_received_at": None,
                    "revoked_at": None,
                    "created_at": self._next_iso(),
                    "updated_at": self._next_iso(),
                }
                self.rows.append(race_row)
                return httpx.Response(409, json={"code": "23505", "message": "duplicate active owner"})
            for row in self.rows:
                if (row["owner_id"] == owner_id and row["is_active"]) or row["alias_email"] == alias_email:
                    return httpx.Response(409, json={"code": "23505", "message": "duplicate key"})
            new_row = self._make_row(owner_id, body["alias_local_part"], alias_email)
            self.rows.append(new_row)
            return httpx.Response(201, json=[dict(new_row)])

        if request.method == "PATCH":
            body = json.loads(request.content.decode("utf-8"))
            updated = []
            for row in self.rows:
                if _matches_filters(row, qs):
                    row.update(body)
                    row["updated_at"] = self._next_iso()
                    updated.append(dict(row))
            return httpx.Response(200, json=updated)

        return httpx.Response(405, json={"message": "method not allowed"})


def _matches_filters(row: dict, qs: dict[str, list[str]]) -> bool:
    for key, values in qs.items():
        if key in {"select", "limit", "order"}:
            continue
        val = values[0]
        if val.startswith("eq."):
            expected = val[3:]
            actual = row.get(key)
            if isinstance(actual, bool):
                if actual != (expected == "true"):
                    return False
            elif str(actual) != expected:
                return False
    return True


def _make_store(
    state: FakePostgRESTState,
    *,
    token_fn=None,
) -> SupabaseForwardingAliasStore:
    return SupabaseForwardingAliasStore(
        _make_settings(),
        transport=httpx.MockTransport(state.handler),
        token_fn=token_fn,
    )


def test_get_or_create_alias_is_idempotent_and_recovers_from_concurrent_409_race():
    state = FakePostgRESTState()
    owner_id = str(uuid.uuid4())
    store = _make_store(state)

    created = store.get_or_create_alias(owner_id)
    assert created.alias_email.startswith("carenta-")
    assert created.alias_email.endswith("@ingest.carenta.app")
    assert owner_id not in created.alias_email
    assert created.verification is None

    fetched = store.get_or_create_alias(owner_id)
    assert fetched.alias_email == created.alias_email
    assert len(state.rows) == 1

    # Simulate concurrent insert race for a second owner
    state2 = FakePostgRESTState(simulate_concurrent_insert_race=True)
    owner2 = str(uuid.uuid4())
    store2 = _make_store(state2)
    raced = store2.get_or_create_alias(owner2)
    assert raced.alias_email == "carenta-racedwinner@ingest.carenta.app"


def test_regenerate_alias_calls_rpc_revokes_previous_and_clears_verification():
    state = FakePostgRESTState()
    owner_id = str(uuid.uuid4())
    store = _make_store(state)

    first = store.get_or_create_alias(owner_id)
    assert store.store_verification(first.alias_email, code="12345678", link="https://mail.google.com/mail/u/0/vf")

    regen = store.regenerate_alias(owner_id)
    assert regen.alias_email != first.alias_email
    assert regen.verification is None
    assert any("/rest/v1/rpc/regenerate_forwarding_alias" in url for _, url in state.requests)

    active_rows = [r for r in state.rows if r["owner_id"] == owner_id and r["is_active"]]
    revoked_rows = [r for r in state.rows if r["owner_id"] == owner_id and not r["is_active"]]
    assert len(active_rows) == 1
    assert len(revoked_rows) == 1
    assert revoked_rows[0]["revoked_at"] is not None
    assert revoked_rows[0]["verification_code"] is None
    assert revoked_rows[0]["verification_link"] is None
    assert revoked_rows[0]["verification_received_at"] is None


def test_store_and_clear_verification_persists_and_clears_fields():
    state = FakePostgRESTState()
    owner_id = str(uuid.uuid4())
    store = _make_store(state)

    # clear_verification on fresh owner creates an alias and returns cleared=False
    initial_clear = store.clear_verification(owner_id)
    assert initial_clear.cleared is False
    assert initial_clear.alias_email.endswith("@ingest.carenta.app")

    stored = store.store_verification(
        initial_clear.alias_email.upper(),
        code="87654321",
        link="https://mail.google.com/mail/vf-abc",
    )
    assert stored is True

    fetched = store.get_or_create_alias(owner_id)
    assert fetched.verification is not None
    assert fetched.verification.code == "87654321"
    assert fetched.verification.link == "https://mail.google.com/mail/vf-abc"
    assert fetched.verification.received_at is not None

    cleared = store.clear_verification(owner_id)
    assert cleared.cleared is True
    assert cleared.alias_email == initial_clear.alias_email

    after = store.get_or_create_alias(owner_id)
    assert after.verification is None


def test_resolve_active_owner_handles_active_revoked_and_unknown_aliases():
    state = FakePostgRESTState()
    owner_id = str(uuid.uuid4())
    store = _make_store(state)

    first = store.get_or_create_alias(owner_id)
    assert store.resolve_active_owner(f"  {first.alias_email.upper()}  ") == owner_id
    assert store.resolve_active_owner("unknown@ingest.carenta.app") is None

    second = store.regenerate_alias(owner_id)
    assert store.resolve_active_owner(first.alias_email) is None
    assert store.resolve_active_owner(second.alias_email) == owner_id


def test_supabase_errors_fail_closed_and_map_constraint_codes():
    owner_id = str(uuid.uuid4())

    # Transport error -> 503 even on resolve_active_owner
    err_state = FakePostgRESTState(fail_with_exception=httpx.ConnectError("network down"))
    err_store = _make_store(err_state)
    with pytest.raises(ApiHttpError) as exc_info:
        err_store.resolve_active_owner("carenta-abc@ingest.carenta.app")
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "FORWARDING_ALIAS_STORE_UNAVAILABLE"

    # 500 / 401 -> 503
    for status_code in (401, 403, 500):
        s = FakePostgRESTState(fail_status=status_code)
        st = _make_store(s)
        with pytest.raises(ApiHttpError) as exc_info:
            st.get_or_create_alias(owner_id)
        assert exc_info.value.status_code == 503
        assert exc_info.value.code == "FORWARDING_ALIAS_STORE_UNAVAILABLE"

    # 22P02 invalid UUID -> 400
    bad_uuid_state = FakePostgRESTState(fail_status=400, fail_body={"code": "22P02", "message": "invalid uuid"})
    with pytest.raises(ApiHttpError) as exc_info:
        _make_store(bad_uuid_state).get_or_create_alias("not-a-uuid")
    assert exc_info.value.status_code == 400
    assert exc_info.value.code == "INVALID_OWNER_ID"

    # 23503 missing profile FK -> 409
    fk_state = FakePostgRESTState(fail_status=409, fail_body={"code": "23503", "message": "fk violation"})
    with pytest.raises(ApiHttpError) as exc_info:
        _make_store(fk_state).get_or_create_alias(owner_id)
    assert exc_info.value.status_code == 409
    assert exc_info.value.code == "STUDENT_PROFILE_NOT_FOUND"


def _build_test_app(store: SupabaseForwardingAliasStore, *, repo: InMemoryRepository | None = None):
    return create_app(
        auth_config=AuthConfig(
            supabase_url="https://proj.supabase.co",
            jwt_secret=TEST_JWT_SECRET,
            local_dev_auth=False,
        ),
        repository=repo or InMemoryRepository(),
        email_webhook_secret="webhook-secret-at-least-32-bytes-long",
        forwarding_alias_store=store,
    )


def test_forwarding_alias_and_verification_survive_simulated_api_restart():
    state = FakePostgRESTState()
    owner_id = str(uuid.uuid4())
    headers = {"Authorization": f"Bearer {make_hs256_token(owner_id)}"}
    webhook_headers = {"X-Webhook-Secret": "webhook-secret-at-least-32-bytes-long"}

    # App instance 1: create alias and receive Gmail verification webhook
    app1 = _build_test_app(_make_store(state))
    created = asgi_request(app1, "GET", "/api/v1/ingest/forwarding-alias", headers=headers)
    assert created.status_code == 200
    alias_email = created.json()["alias_email"]

    gmail_res = asgi_request(
        app1,
        "POST",
        "/api/v1/ingest/email-webhook",
        headers=webhook_headers,
        json={
            "to": alias_email,
            "from": "forwarding-noreply@google.com",
            "subject": "Gmail Forwarding Confirmation",
            "text_body": "Confirmation code: 44556677\nhttps://mail-settings.google.com/mail/vf-123",
        },
    )
    assert gmail_res.status_code == 200
    assert gmail_res.json()["status"] == "verification_stored"

    # App instance 2 (simulated restart): same alias + verification still present, webhook resolves owner
    app2 = _build_test_app(_make_store(state))
    after_restart = asgi_request(app2, "GET", "/api/v1/ingest/forwarding-alias", headers=headers)
    assert after_restart.status_code == 200
    assert after_restart.json()["alias_email"] == alias_email
    assert after_restart.json()["verification"]["code"] == "44556677"

    sample_payload = build_sample_shopee_email_payload(
        alias_email=alias_email,
        unique_suffix="restart1",
    )
    shopee_res = asgi_request(
        app2,
        "POST",
        "/api/v1/ingest/email-webhook",
        headers=webhook_headers,
        json=sample_payload,
    )
    assert shopee_res.status_code == 200
    assert shopee_res.json()["status"] == "pending_capture_created"

    # Regenerate on app2: old alias is revoked, only new alias resolves
    regen = asgi_request(app2, "POST", "/api/v1/ingest/forwarding-alias/regenerate", headers=headers)
    assert regen.status_code == 200
    new_alias = regen.json()["alias_email"]
    assert new_alias != alias_email

    old_webhook = asgi_request(
        app2,
        "POST",
        "/api/v1/ingest/email-webhook",
        headers=webhook_headers,
        json={
            "to": alias_email,
            "from": "no-reply@shopee.vn",
            "subject": "Shopee order",
            "text_body": "Don hang",
            "message_id": "<revoked-alias-msg@test>",
        },
    )
    assert old_webhook.status_code == 200
    assert old_webhook.json() == {"status": "ignored", "reason": "unknown_alias"}


def test_create_app_wires_supabase_store_when_configured_and_falls_back_in_local_dev(monkeypatch):
    for var in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_JWT_SECRET"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("CARENTA_LOCAL_DEV_AUTH", "true")

    local_app = create_app()
    local_res = asgi_request(local_app, "GET", "/api/v1/ingest/forwarding-alias")
    assert local_res.status_code == 200

    monkeypatch.setenv("CARENTA_LOCAL_DEV_AUTH", "false")
    monkeypatch.setenv("SUPABASE_URL", "https://127.0.0.1:1")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key-placeholder")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret-value")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", TEST_JWT_SECRET)

    supabase_app = create_app()
    sb_res = asgi_request(
        supabase_app,
        "GET",
        "/api/v1/ingest/forwarding-alias",
        headers={
            "Authorization": f"Bearer {make_hs256_token(str(uuid.uuid4()), issuer='https://127.0.0.1:1/auth/v1')}"
        },
    )
    assert sb_res.status_code == 503
    assert sb_res.json()["error"]["code"] == "FORWARDING_ALIAS_STORE_UNAVAILABLE"

    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY")
    with pytest.raises(ValueError, match="SUPABASE_SERVICE_ROLE_KEY"):
        create_app()


def test_webhook_fails_closed_with_503_when_supabase_store_is_unavailable():
    err_state = FakePostgRESTState(fail_with_exception=httpx.ConnectError("supabase unreachable"))
    app = _build_test_app(_make_store(err_state))

    res = asgi_request(
        app,
        "POST",
        "/api/v1/ingest/email-webhook",
        headers={"X-Webhook-Secret": "webhook-secret-at-least-32-bytes-long"},
        json={
            "to": "carenta-abcdef1234567890@ingest.carenta.app",
            "from": "no-reply@shopee.vn",
            "subject": "Shopee order",
            "text_body": "Don hang",
            "message_id": "<outage-msg@test>",
        },
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "FORWARDING_ALIAS_STORE_UNAVAILABLE"
