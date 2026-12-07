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


def _make_app(repo: InMemoryRepository | None = None, routing_provider=None, clock=None):
    config = AuthConfig(
        supabase_url="https://proj.supabase.co",
        jwt_secret=TEST_SECRET,
        local_dev_auth=False,
    )
    return create_app(
        auth_config=config,
        repository=repo or InMemoryRepository(),
        routing_provider=routing_provider,
        clock=clock,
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

    option_ids = {opt["id"] for opt in body["options"]}
    assert {"walk", "grabbike", "bebike", "xanhsm_bike"}.issubset(option_ids)
    walk = next(opt for opt in body["options"] if opt["id"] == "walk")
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
    assert walk["savings_vs_fastest_vnd"] > 0
    assert "cheapest" in walk["badges"]
    assert "recommended" in walk["badges"]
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

    assert all(opt["mode"] != "walk" for opt in body["options"])
    assert {"grabbike", "bebike", "xanhsm_bike"}.issubset(
        {opt["id"] for opt in body["options"]}
    )
    assert body["recommendation"]["fallback_used"] is True
    assert body["recommendation"]["recommended_option_id"] is not None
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
    walk = next(opt for opt in res.json()["options"] if opt["id"] == "walk")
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


def test_autocomplete_and_place_detail_proxy_endpoints_with_mock_provider():
    app = _make_app()
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    ac_res = _request(app, "GET", "/api/v1/transport/autocomplete?q=KHTN", headers=headers)
    assert ac_res.status_code == 200
    ac_body = ac_res.json()
    assert ac_body["provider_mode"] == "mock"
    assert len(ac_body["items"]) >= 1
    assert ac_body["items"][0]["ref_id"] == "mock-khtn-cs1"

    short_res = _request(app, "GET", "/api/v1/transport/autocomplete?q=K", headers=headers)
    assert short_res.status_code == 422

    place_res = _request(
        app, "GET", "/v1/transport/place?ref_id=mock-khtn-cs1", headers=headers
    )
    assert place_res.status_code == 200
    place_body = place_res.json()
    assert place_body["ref_id"] == "mock-khtn-cs1"
    assert place_body["lat"] == 10.7629
    assert place_body["lng"] == 106.6822

    missing_res = _request(
        app, "GET", "/api/v1/transport/place?ref_id=unknown-ref", headers=headers
    )
    assert missing_res.status_code == 404
    assert missing_res.json()["error"]["code"] == "TRANSPORT_PLACE_NOT_FOUND"


def test_in_process_ttl_cache_deduplicates_within_100m_grid_and_15min_bucket():
    class CountingProvider:
        provider_mode = "vietmap"

        def __init__(self) -> None:
            self.route_calls = 0

        async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
            return []

        async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
            return TransportPlaceDetail(
                ref_id=ref_id,
                name="Counting",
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
            self.route_calls += 1
            return TransportRouteMetric(
                distance_meters=1500,
                duration_minutes=5,
                congestion_level="low",
                has_toll=False,
            )

    current_time = [dt.datetime(2026, 12, 6, 14, 1, 0, tzinfo=dt.timezone.utc)]
    spy = CountingProvider()
    app = _make_app(routing_provider=spy, clock=lambda: current_time[0])
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}

    # First call: grid (10.763, 106.682) -> (10.769, 106.693) at 14:01
    res1 = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
        },
        headers=headers,
    )
    assert res1.status_code == 200
    assert spy.route_calls == 1

    # Second call within ~100 m (same round(..., 3) cell) and same 15-min bucket (14:05): cache hit
    current_time[0] = dt.datetime(2026, 12, 6, 14, 5, 0, tzinfo=dt.timezone.utc)
    res2 = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7631, "lng": 106.6824},
            "destination": {"lat": 10.7691, "lng": 106.6929},
        },
        headers=headers,
    )
    assert res2.status_code == 200
    assert spy.route_calls == 1

    # Advance 16 minutes (next 15-min bucket): cache miss
    current_time[0] = dt.datetime(2026, 12, 6, 14, 17, 0, tzinfo=dt.timezone.utc)
    res3 = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7631, "lng": 106.6824},
            "destination": {"lat": 10.7691, "lng": 106.6929},
        },
        headers=headers,
    )
    assert res3.status_code == 200
    assert spy.route_calls == 2

    # Move origin to another ~100 m grid cell: cache miss
    res4 = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7650, "lng": 106.6850},
            "destination": {"lat": 10.7691, "lng": 106.6929},
        },
        headers=headers,
    )
    assert res4.status_code == 200
    assert spy.route_calls == 3
