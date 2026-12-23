"""HTTP seam tests for deterministic 2-wheel ride-hail Fare Estimates (#130)."""

from __future__ import annotations

import asyncio
import datetime as dt

import httpx
import jwt

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository
from app.transport.ridehail import load_ridehail_tariffs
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


class FixedRouteProvider:
    provider_mode = "mock"

    def __init__(self, metric: TransportRouteMetric) -> None:
        self._metric = metric

    async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
        return []

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
        return TransportPlaceDetail(
            ref_id=ref_id,
            name="Fixed",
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
        return self._metric


def _make_app(metric: TransportRouteMetric, *, safe_to_spend: int = 100_000):
    repo = InMemoryRepository()
    config = AuthConfig(
        supabase_url="https://proj.supabase.co",
        jwt_secret=TEST_SECRET,
        local_dev_auth=False,
    )
    app = create_app(
        auth_config=config,
        repository=repo,
        routing_provider=FixedRouteProvider(metric),
    )
    headers = {"Authorization": f"Bearer {_make_token('student-a')}"}
    _request(
        app,
        "POST",
        "/api/v1/budget/config",
        json={"opening_balance": safe_to_spend},
        headers=headers,
    )
    return app, headers


def test_tariff_config_includes_effective_date_and_source_metadata():
    tariffs = load_ridehail_tariffs()
    assert tariffs["region"] == "TP.HCM"
    for key in ("grabbike", "bebike", "xanhsm_bike"):
        provider = tariffs["providers"][key]
        assert provider["effective_date"]
        assert provider["source"]


def test_normal_daytime_5km_ridehail_worked_fares_rounded_to_1000_vnd():
    app, headers = _make_app(
        TransportRouteMetric(
            distance_meters=5_000,
            duration_minutes=12,
            congestion_level="low",
            has_toll=False,
        ),
        safe_to_spend=100_000,
    )

    # 10:00 UTC+7 (03:00Z): normal daytime
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7980, "lng": 106.7100},
            "departure_time": "2026-12-06T03:00:00Z",
        },
        headers=headers,
    )
    assert res.status_code == 200
    by_id = {opt["id"]: opt for opt in res.json()["options"]}
    assert {"grabbike", "bebike", "xanhsm_bike"}.issubset(by_id.keys())

    # Worked GrabBike: 12,500 + 3*4,300 + 7.2*350 + 2,000 = 29,920 -> [30,000, 33,000]
    assert by_id["grabbike"]["fare"] == {
        "min_vnd": 30_000,
        "max_vnd": 33_000,
        "is_exact": False,
        "currency": "VND",
    }
    # Worked BeBike: 13,817 + 3*4,633 = 27,716 -> [28,000, 30,000]
    assert by_id["bebike"]["fare"] == {
        "min_vnd": 28_000,
        "max_vnd": 30_000,
        "is_exact": False,
        "currency": "VND",
    }
    # Worked Xanh SM Bike: 13,200 + 3*4,200 + 7.2*275 = 27,780 -> [28,000, 31,000]
    assert by_id["xanhsm_bike"]["fare"] == {
        "min_vnd": 28_000,
        "max_vnd": 31_000,
        "is_exact": False,
        "currency": "VND",
    }

    for key in ("grabbike", "bebike", "xanhsm_bike"):
        opt = by_id[key]
        assert opt["fare"]["min_vnd"] % 1000 == 0
        assert opt["fare"]["max_vnd"] % 1000 == 0
        assert opt["budget_fit"] == "within_budget"


def test_grabbike_platform_fee_transitions_from_flat_to_7_percent_on_2027_02_26():
    app, headers = _make_app(
        TransportRouteMetric(
            distance_meters=10_000,
            duration_minutes=25,
            congestion_level="low",
            has_toll=False,
        ),
        safe_to_spend=200_000,
    )

    before = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.8500, "lng": 106.7700},
            "departure_time": "2026-12-06T03:00:00Z",
        },
        headers=headers,
    )
    after = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.8500, "lng": 106.7700},
            "departure_time": "2027-02-26T03:00:00Z",
        },
        headers=headers,
    )
    assert before.status_code == 200
    assert after.status_code == 200

    grab_before = next(o for o in before.json()["options"] if o["id"] == "grabbike")
    grab_after = next(o for o in after.json()["options"] if o["id"] == "grabbike")
    # Before: 12,500 + 8*4,300 + 20*350 + 3,000 = 56,900 -> 57,000
    assert grab_before["fare"]["min_vnd"] == 57_000
    # On/after 2027-02-26: 53,900 * 1.07 = 57,673 -> 58,000
    assert grab_after["fare"]["min_vnd"] == 58_000
    assert grab_after["fare"]["min_vnd"] > grab_before["fare"]["min_vnd"]


def test_night_peak_congestion_and_rain_adjust_ranges_and_budget_fit():
    app_normal, headers = _make_app(
        TransportRouteMetric(
            distance_meters=5_000,
            duration_minutes=12,
            congestion_level="low",
            has_toll=False,
        ),
        safe_to_spend=25_000,
    )
    # 23:00 UTC+7 = 16:00Z (night window)
    night_res = _request(
        app_normal,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7980, "lng": 106.7100},
            "departure_time": "2026-12-06T16:00:00Z",
        },
        headers=headers,
    )
    assert night_res.status_code == 200
    night_by_id = {o["id"]: o for o in night_res.json()["options"]}
    # BeBike 5 km normal 28,000 + 10,000 night surcharge = 38,000
    assert night_by_id["bebike"]["fare"]["min_vnd"] == 38_000
    assert night_by_id["grabbike"]["fare"]["min_vnd"] == 40_000
    assert night_by_id["xanhsm_bike"]["fare"]["min_vnd"] == 38_000
    # Over budget against 25,000 Safe-to-Spend
    assert all(
        night_by_id[ride]["budget_fit"] == "over_budget" for ride in ("bebike", "grabbike", "xanhsm_bike")
    )

    # Heavy congestion + peak (08:00 UTC+7 = 01:00Z) + rain
    app_heavy, headers_h = _make_app(
        TransportRouteMetric(
            distance_meters=5_000,
            duration_minutes=12,
            congestion_level="heavy",
            has_toll=False,
        ),
        safe_to_spend=100_000,
    )
    surge_res = _request(
        app_heavy,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7980, "lng": 106.7100},
            "departure_time": "2026-12-06T01:00:00Z",
            "is_raining": True,
        },
        headers=headers_h,
    )
    assert surge_res.status_code == 200
    surge_bebike = next(o for o in surge_res.json()["options"] if o["id"] == "bebike")
    assert surge_bebike["fare"]["min_vnd"] > 28_000
    assert surge_bebike["fare"]["max_vnd"] > surge_bebike["fare"]["min_vnd"]


def test_short_trip_badges_urgent_and_rain_recommendation_logic():
    app, headers = _make_app(
        TransportRouteMetric(
            distance_meters=1_700,
            duration_minutes=5,
            congestion_level="low",
            has_toll=False,
        ),
        safe_to_spend=100_000,
    )

    # Normal short trip: walk is cheapest & recommended; ride-hail is fastest
    normal_res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
            "departure_time": "2026-12-06T03:00:00Z",
        },
        headers=headers,
    )
    assert normal_res.status_code == 200
    normal_body = normal_res.json()
    normal_by_id = {o["id"]: o for o in normal_body["options"]}
    assert "cheapest" in normal_by_id["walk"]["badges"]
    assert "recommended" in normal_by_id["walk"]["badges"]
    assert normal_by_id["walk"]["savings_vs_fastest_vnd"] > 0
    assert normal_body["recommendation"]["recommended_option_id"] == "walk"

    # Urgent short trip: fastest within-budget option gets recommended
    urgent_res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
            "departure_time": "2026-12-06T03:00:00Z",
            "is_urgent": True,
        },
        headers=headers,
    )
    assert urgent_res.status_code == 200
    urgent_body = urgent_res.json()
    assert urgent_body["recommendation"]["recommended_option_id"] != "walk"
    rec_opt = next(
        o for o in urgent_body["options"]
        if o["id"] == urgent_body["recommendation"]["recommended_option_id"]
    )
    assert "fastest" in rec_opt["badges"]
    assert "recommended" in rec_opt["badges"]

    # Rain short trip: walk still has rain warning, recommended prefers ride-hail
    rain_res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822},
            "destination": {"lat": 10.7689, "lng": 106.6928},
            "departure_time": "2026-12-06T03:00:00Z",
            "is_raining": True,
        },
        headers=headers,
    )
    assert rain_res.status_code == 200
    rain_body = rain_res.json()
    rain_walk = next(o for o in rain_body["options"] if o["id"] == "walk")
    assert any("mưa" in w.lower() for w in rain_walk["warnings"])
    assert rain_body["recommendation"]["recommended_option_id"] != "walk"
