"""HTTP seam tests for local HCMC bus & Metro Line 1 router (#131)."""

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
from app.transport.transit import load_transit_network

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


class StubRouteProvider:
    provider_mode = "mock"

    async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
        return []

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
        return TransportPlaceDetail(
            ref_id=ref_id,
            name="Stub",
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
        return TransportRouteMetric(
            distance_meters=5_000,
            duration_minutes=14,
            congestion_level="low",
            has_toll=False,
        )


def _make_app(*, safe_to_spend: int = 100_000):
    repo = InMemoryRepository()
    config = AuthConfig(
        supabase_url="https://proj.supabase.co",
        jwt_secret=TEST_SECRET,
        local_dev_auth=False,
    )
    app = create_app(
        auth_config=config,
        repository=repo,
        routing_provider=StubRouteProvider(),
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


def test_curated_hcmc_transit_dataset_has_30_to_40_bus_routes_and_14_metro_stations():
    network = load_transit_network()
    bus_routes = network["bus_routes"]
    assert 30 <= len(bus_routes) <= 40

    route_codes = {r["code"] for r in bus_routes}
    assert "109" in route_codes
    bus_109 = next(r for r in bus_routes if r["code"] == "109")
    assert bus_109["is_subsidized"] is False

    metro = network["metro_line_1"]
    assert len(metro["station_ids"]) == 14
    assert metro["station_ids"][0] == "L1-01"
    assert metro["station_ids"][-1] == "L1-14"
    assert min(metro["cashless_fare_by_hops"].values()) == 6_000
    assert max(metro["cashless_fare_by_hops"].values()) == 19_000
    assert metro["cash_surcharge_vnd"] == 1_000


def test_direct_subsidized_bus_fares_for_student_regular_and_monthly_pass():
    app, headers = _make_app()
    payload = {
        "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
        "destination": {"lat": 10.7725, "lng": 106.6980, "label": "Chợ Bến Thành"},
        "departure_time": "2026-12-06T03:00:00Z",  # 10:00 UTC+7
    }

    student_res = _request(
        app, "POST", "/api/v1/transport/recommend",
        json={**payload, "is_student": True}, headers=headers,
    )
    assert student_res.status_code == 200
    student_bus = next(
        o for o in student_res.json()["options"]
        if o["mode"] == "bus" and o["id"] != "bus_109"
    )
    assert student_bus["fare"] == {
        "min_vnd": 3_000,
        "max_vnd": 3_000,
        "is_exact": True,
        "currency": "VND",
    }
    assert "bus" in [leg["mode"] for leg in student_bus["legs"]]
    assert any(leg["route_code"] for leg in student_bus["legs"] if leg["mode"] == "bus")

    regular_res = _request(
        app, "POST", "/api/v1/transport/recommend",
        json={**payload, "is_student": False}, headers=headers,
    )
    assert regular_res.status_code == 200
    regular_bus = next(
        o for o in regular_res.json()["options"]
        if o["mode"] == "bus" and o["id"] == student_bus["id"]
    )
    assert regular_bus["fare"]["min_vnd"] in (5_000, 6_000, 7_000)
    assert regular_bus["fare"]["is_exact"] is True

    pass_res = _request(
        app, "POST", "/api/v1/transport/recommend",
        json={**payload, "is_student": True, "has_bus_monthly_pass": True}, headers=headers,
    )
    assert pass_res.status_code == 200
    pass_bus = next(
        o for o in pass_res.json()["options"]
        if o["mode"] == "bus" and o["id"] == student_bus["id"]
    )
    assert pass_bus["fare"]["min_vnd"] == 0
    assert pass_bus["fare"]["max_vnd"] == 0


def test_non_subsidized_airport_bus_109_ignores_student_and_bus_pass_discounts():
    app, headers = _make_app()
    # Công viên 23/9 -> Sân bay Tân Sơn Nhất (served by non-subsidized Bus 109)
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7689, "lng": 106.6928, "label": "Công viên 23/9"},
            "destination": {"lat": 10.8185, "lng": 106.6588, "label": "Sân bay Tân Sơn Nhất"},
            "departure_time": "2026-12-06T03:00:00Z",
            "is_student": True,
            "has_bus_monthly_pass": True,
        },
        headers=headers,
    )
    assert res.status_code == 200
    bus_109 = next(o for o in res.json()["options"] if o["id"] == "bus_109")
    assert bus_109["fare"] == {
        "min_vnd": 15_000,
        "max_vnd": 15_000,
        "is_exact": True,
        "currency": "VND",
    }


def test_direct_metro_line_1_exact_fare_and_monthly_pass():
    app, headers = _make_app()
    # Ga Bến Thành (L1-01) -> Ga Đại học Quốc gia (L1-13)
    payload = {
        "origin": {"lat": 10.7714, "lng": 106.6985, "label": "Ga Metro Bến Thành"},
        "destination": {"lat": 10.8732, "lng": 106.8035, "label": "Ga Đại học Quốc gia"},
        "departure_time": "2026-12-06T03:00:00Z",
    }

    res = _request(app, "POST", "/api/v1/transport/recommend", json=payload, headers=headers)
    assert res.status_code == 200
    metro = next(o for o in res.json()["options"] if o["mode"] == "metro")
    assert metro["fare"]["is_exact"] is True
    assert 6_000 <= metro["fare"]["min_vnd"] <= 19_000
    assert metro["fare"]["min_vnd"] == metro["fare"]["max_vnd"]
    assert any(leg["mode"] == "metro" and leg["route_code"] == "M1" for leg in metro["legs"])

    pass_res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={**payload, "has_metro_monthly_pass": True},
        headers=headers,
    )
    assert pass_res.status_code == 200
    metro_pass = next(o for o in pass_res.json()["options"] if o["mode"] == "metro")
    assert metro_pass["fare"]["min_vnd"] == 0
    assert metro_pass["fare"]["max_vnd"] == 0


def test_one_transfer_bus_to_metro_sums_multi_leg_fares_accurately():
    app, headers = _make_app()
    # ĐH KHTN CS1 (Q.5) -> Ga Thảo Điền (L1-06): bus to Bến Thành, transfer to Metro M1
    payload = {
        "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
        "destination": {"lat": 10.8045, "lng": 106.7335, "label": "Ga Thảo Điền"},
        "departure_time": "2026-12-06T03:00:00Z",
        "is_student": True,
    }
    res = _request(app, "POST", "/api/v1/transport/recommend", json=payload, headers=headers)
    assert res.status_code == 200
    transfer_opt = next(
        o for o in res.json()["options"]
        if any(leg["mode"] == "bus" for leg in o["legs"])
        and any(leg["mode"] == "metro" for leg in o["legs"])
    )
    # 3,000 VND student bus + >= 6,000 VND Metro = >= 9,000 VND exact
    assert transfer_opt["fare"]["is_exact"] is True
    assert transfer_opt["fare"]["min_vnd"] >= 9_000

    # With bus monthly pass only, bus leg becomes 0 VND and total drops by 3,000 VND
    pass_res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={**payload, "has_bus_monthly_pass": True},
        headers=headers,
    )
    assert pass_res.status_code == 200
    transfer_pass = next(
        o for o in pass_res.json()["options"]
        if o["id"] == transfer_opt["id"]
    )
    assert transfer_pass["fare"]["min_vnd"] == transfer_opt["fare"]["min_vnd"] - 3_000


def test_late_night_departure_omits_transit_and_returns_explanation():
    app, headers = _make_app()
    # 23:30 UTC+7 = 16:30Z (after bus & Metro operating hours)
    res = _request(
        app,
        "POST",
        "/api/v1/transport/recommend",
        json={
            "origin": {"lat": 10.7629, "lng": 106.6822, "label": "ĐH KHTN CS1"},
            "destination": {"lat": 10.7725, "lng": 106.6980, "label": "Chợ Bến Thành"},
            "departure_time": "2026-12-06T16:30:00Z",
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert all(o["mode"] not in ("bus", "metro") for o in body["options"])
    assert isinstance(body["transit_notice"], str)
    assert len(body["transit_notice"]) > 0
