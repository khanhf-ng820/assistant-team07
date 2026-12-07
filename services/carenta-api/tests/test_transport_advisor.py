"""HTTP seam tests for Gemini Compute-to-Phrase Transport Advisor (#132)."""

from __future__ import annotations

import asyncio
import datetime as dt
import time

import httpx
import jwt

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository
from app.transport.advisor import ADVISOR_TIMEOUT_SECONDS, build_compute_to_phrase_prompt
from app.transport.schemas import (
    FareEstimate,
    TransportBudgetContext,
    TransportOption,
)

TEST_SECRET = "test-hmac-secret-at-least-32-bytes-long"
TEST_ISSUER = "https://proj.supabase.co/auth/v1"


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


def _make_app(*, transport_advisor=None, timeout_seconds: float = ADVISOR_TIMEOUT_SECONDS):
    repo = InMemoryRepository()
    config = AuthConfig(
        supabase_url="https://proj.supabase.co",
        jwt_secret=TEST_SECRET,
        local_dev_auth=False,
    )
    app = create_app(
        auth_config=config,
        repository=repo,
        transport_advisor=transport_advisor,
        transport_advisor_timeout_seconds=timeout_seconds,
    )
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}
    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 200_000},
        headers=headers,
    )
    return app, headers


def test_advisor_success_uses_already_computed_options_and_sets_fallback_used_false():
    captured: dict[str, object] = {}

    class StubAdvisor:
        async def phrase(
            self,
            *,
            options: list[TransportOption],
            budget_context: TransportBudgetContext,
            recommended_option_id: str | None,
            is_raining: bool,
            is_urgent: bool,
            transit_notice: str | None,
        ) -> str:
            captured["options"] = options
            captured["budget_context"] = budget_context
            captured["recommended_option_id"] = recommended_option_id
            return (
                "Bạn nên đi xe buýt với giá 3.000 đ để giữ Safe-to-Spend 200.000 đ. "
                "Nếu cần nhanh hơn, có thể cân nhắc BeBike."
            )

    app, headers = _make_app(transport_advisor=StubAdvisor())
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
            "destination": {"lat": 10.7725, "lng": 106.6980, "label": "Chợ Bến Thành"},
            "departure_time": "2026-12-06T03:00:00Z",
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["recommendation"]["fallback_used"] is False
    assert "3.000 đ" in body["recommendation"]["summary"]
    assert isinstance(captured["options"], list)
    assert len(captured["options"]) >= 2
    assert captured["budget_context"].safe_to_spend_vnd == 200_000


def test_advisor_timeout_falls_back_to_deterministic_vietnamese_template():
    class SlowAdvisor:
        async def phrase(
            self,
            *,
            options: list[TransportOption],
            budget_context: TransportBudgetContext,
            recommended_option_id: str | None,
            is_raining: bool,
            is_urgent: bool,
            transit_notice: str | None,
        ) -> str:
            await asyncio.sleep(0.5)
            return "Should never be returned"

    app, headers = _make_app(transport_advisor=SlowAdvisor(), timeout_seconds=0.05)
    started = time.monotonic()
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7725, "lng": 106.6980},
            "departure_time": "2026-12-06T03:00:00Z",
        },
        headers=headers,
    )
    elapsed = time.monotonic() - started
    assert res.status_code == 200
    assert elapsed < 0.4
    rec = res.json()["recommendation"]
    assert rec["fallback_used"] is True
    assert len(rec["summary"]) > 0


def test_advisor_error_and_unconfigured_fallback_gracefully():
    class FailingAdvisor:
        async def phrase(
            self,
            *,
            options: list[TransportOption],
            budget_context: TransportBudgetContext,
            recommended_option_id: str | None,
            is_raining: bool,
            is_urgent: bool,
            transit_notice: str | None,
        ) -> str:
            raise RuntimeError("Gemini upstream error")

    app_err, headers_err = _make_app(transport_advisor=FailingAdvisor())
    res_err = _request(
        app_err,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7725, "lng": 106.6980},
        },
        headers=headers_err,
    )
    assert res_err.status_code == 200
    assert res_err.json()["recommendation"]["fallback_used"] is True
    assert len(res_err.json()["recommendation"]["summary"]) > 0

    app_none, headers_none = _make_app(transport_advisor=None)
    res_none = _request(
        app_none,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7725, "lng": 106.6980},
        },
        headers=headers_none,
    )
    assert res_none.status_code == 200
    assert res_none.json()["recommendation"]["fallback_used"] is True


def test_compute_to_phrase_prompt_includes_numbers_and_forbids_inventing_fares():
    prompt = build_compute_to_phrase_prompt(
        options=[
            TransportOption(
                id="bus_01",
                mode="bus",
                provider="Xe buýt 01",
                title="Xe buýt 01",
                distance_meters=2500,
                duration_minutes=14,
                fare=FareEstimate(min_vnd=3000, max_vnd=3000, is_exact=True, currency="VND"),
                budget_fit="within_budget",
                budget_impact_percent=2,
                savings_vs_fastest_vnd=27000,
                badges=["cheapest", "recommended"],
                warnings=[],
                legs=[],
            )
        ],
        budget_context=TransportBudgetContext(
            safe_to_spend_vnd=150_000,
            remaining_today_vnd=50_000,
            daily_budget_vnd=50_000,
            is_period_exhausted=False,
        ),
        recommended_option_id="bus_01",
        is_raining=False,
        is_urgent=False,
        transit_notice=None,
    )
    assert "150.000" in prompt or "150000" in prompt
    assert "3.000" in prompt or "3000" in prompt
    assert "KHÔNG" in prompt.upper() or "NEVER" in prompt.upper()
