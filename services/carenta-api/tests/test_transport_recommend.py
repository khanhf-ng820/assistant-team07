"""HTTP seam tests for Transport Recommendation (#128)."""

from __future__ import annotations

import asyncio
import datetime as dt

import httpx
import jwt

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository
from app.transport.schemas import (
    TransportPlaceDetail,
    TransportPlaceSuggestion,
    TransportPoint,
    TransportRouteMetric,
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


def _make_app(repo: InMemoryRepository | None = None, routing_provider=None):
    config = AuthConfig(
        supabase_url="https://proj.supabase.co",
        jwt_secret=TEST_SECRET,
        local_dev_auth=False,
    )
    return create_app(
        auth_config=config,
        repository=repo or InMemoryRepository(),
        routing_provider=routing_provider,
    )


def test_short_walk_under_2km_returns_deterministic_option_and_fallback_recommendation():
    repo = InMemoryRepository()
    app = _make_app(repo=repo)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    # Seed Safe-to-Spend = 500,000 VND
    cfg = _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 500_000},
        headers=headers,
    )
    assert cfg.status_code == 200

    # ĐH KHTN CS1 -> Công viên 23/9 (~1,338 m straight-line, ~1,739 m walking with x1.3 detour)
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
            "destination": {"lat": 10.7689, "lng": 106.6928, "label": "Công viên 23/9"},
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()

    assert body["provider_mode"] == "mock"
    assert 1330 <= body["straight_line_distance_meters"] <= 1345
    assert body["budget_context"]["safe_to_spend_vnd"] == 500_000
    assert body["budget_context"]["is_period_exhausted"] is False

    assert len(body["options"]) == 1
    walk = body["options"][0]
    assert walk["mode"] == "walk"
    assert 1730 <= walk["distance_meters"] <= 1750
    assert walk["duration_minutes"] == 23
    assert walk["fare"] == {
        "min_vnd": 0,
        "max_vnd": 0,
        "is_exact": True,
        "currency": "VND",
    }
    assert walk["budget_fit"] == "within_budget"
    assert walk["budget_impact_percent"] == 0
    assert walk["savings_vs_fastest_vnd"] == 0
    assert set(walk["badges"]) == {"cheapest", "fastest", "recommended"}
    assert walk["warnings"] == []
    assert len(walk["legs"]) == 1
    assert walk["legs"][0]["mode"] == "walk"

    assert body["recommendation"]["fallback_used"] is True
    assert body["recommendation"]["recommended_option_id"] == walk["id"]
    assert isinstance(body["recommendation"]["summary"], str)
    assert len(body["recommendation"]["summary"]) > 0
    assert isinstance(body["pricing_disclaimer"], str)
    assert len(body["pricing_disclaimer"]) > 0


def test_long_trip_at_or_above_2km_omits_walking_option():
    app = _make_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    # ĐH KHTN CS1 -> Làng ĐH Thủ Đức (~18 km)
    res = _request(
        app,
        "POST",
        "/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
            "destination": {"lat": 10.8753, "lng": 106.8007, "label": "Làng ĐH Thủ Đức"},
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()

    assert body["options"] == []
    assert body["recommendation"]["fallback_used"] is True
    assert body["recommendation"]["recommended_option_id"] is None
    assert len(body["recommendation"]["summary"]) > 0
    assert len(body["pricing_disclaimer"]) > 0


def test_rain_toggle_adds_vietnamese_rain_warning_to_walking_option():
    app = _make_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
            "is_raining": True,
        },
        headers=headers,
    )
    assert res.status_code == 200
    walk = res.json()["options"][0]
    assert len(walk["warnings"]) >= 1
    assert any("mưa" in w.lower() for w in walk["warnings"])


def test_student_identity_isolation_for_safe_to_spend_and_unauth_rejection():
    repo = InMemoryRepository()
    app = _make_app(repo=repo)
    headers_a = {"Authorization": f"Bearer {_make_token('student-a')}"}
    headers_b = {"Authorization": f"Bearer {_make_token('student-b')}"}

    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": 500_000},
        headers=headers_a,
    )

    payload = {
        "origin": {"lat": 10.7629, "lng": 106.6822},
        "destination": {"lat": 10.7689, "lng": 106.6928},
    }

    res_a = _request(app, "POST", "/api/v1/transport/recommend", json=payload, headers=headers_a)
    res_b = _request(app, "POST", "/api/v1/transport/recommend", json=payload, headers=headers_b)
    assert res_a.status_code == 200
    assert res_b.status_code == 200
    assert res_a.json()["budget_context"]["safe_to_spend_vnd"] == 500_000
    assert res_b.json()["budget_context"]["safe_to_spend_vnd"] == 0

    unauth = _request(app, "POST", "/api/v1/transport/recommend", json=payload)
    assert unauth.status_code == 401
    assert unauth.json()["error"]["code"] == "AUTH_REQUIRED"


def test_swappable_routing_provider_protocol_seam_is_invoked():
    class SpyProvider:
        provider_mode = "vietmap"

        def __init__(self) -> None:
            self.calls: list[tuple[TransportPoint, TransportPoint]] = []

        async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
            return []

        async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
            return TransportPlaceDetail(
                ref_id=ref_id,
                name="Spy",
                address="HCMC",
                lat=10.7629,
                lng=106.6822,
            )

        async def route_motorcycle(
            self,
            origin: TransportPoint,
            destination: TransportPoint,
            departure_time: dt.datetime | None = None,
        ) -> TransportRouteMetric:
            self.calls.append((origin, destination))
            return TransportRouteMetric(
                distance_meters=1500,
                duration_minutes=5,
                congestion_level="low",
                has_toll=False,
            )

    spy = SpyProvider()
    app = _make_app(routing_provider=spy)
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
        },
        headers=headers,
    )
    assert res.status_code == 200
    assert res.json()["provider_mode"] == "vietmap"
    assert len(spy.calls) == 1


def test_transport_recommend_validates_coordinates_and_rejects_extra_fields():
    app = _make_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    bad_lat = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 120.0, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
        },
        headers=headers,
    )
    assert bad_lat.status_code == 422

    extra_field = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
            "unknown_flag": True,
        },
        headers=headers,
    )
    assert extra_field.status_code == 422
