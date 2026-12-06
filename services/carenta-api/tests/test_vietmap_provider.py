"""Adapter seam tests for VietMapProvider using httpx.MockTransport (#129)."""

from __future__ import annotations

import asyncio
import datetime as dt

import httpx
import pytest
from pydantic import SecretStr

from app.errors import ApiHttpError
from app.settings import VietMapSettings, load_vietmap_settings
from app.transport.schemas import TransportPoint
from app.transport.vietmap import VietMapProvider


def _settings(api_key: str = "secret-vietmap-key-123") -> VietMapSettings:
    return VietMapSettings(
        api_key=SecretStr(api_key),
        base_url="https://maps.vietmap.vn/api",
        timeout_ms=5_000,
    )


def test_load_vietmap_settings_returns_none_when_unset_and_wraps_secret():
    assert load_vietmap_settings({}) is None
    assert load_vietmap_settings({"VIETMAP_API_KEY": "   "}) is None

    loaded = load_vietmap_settings({"VIETMAP_API_KEY": "vm-test-key"})
    assert loaded is not None
    assert loaded.api_key.get_secret_value() == "vm-test-key"
    assert "vm-test-key" not in repr(loaded)


def test_vietmap_autocomplete_sends_v4_params_and_parses_suggestions():
    seen_urls: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(request.url)
        return httpx.Response(
            200,
            json=[
                {
                    "ref_id": "auto:khtn-1",
                    "name": "ĐH Khoa học Tự nhiên",
                    "address": "227 Nguyễn Văn Cừ, Q.5, TP.HCM",
                    "display": "ĐH Khoa học Tự nhiên, 227 Nguyễn Văn Cừ, Q.5",
                }
            ],
        )

    provider = VietMapProvider(_settings(), transport=httpx.MockTransport(handler))
    results = asyncio.run(provider.autocomplete("KHTN"))

    assert provider.provider_mode == "vietmap"
    assert len(seen_urls) == 1
    url = seen_urls[0]
    assert url.path == "/api/autocomplete/v4"
    assert url.params["apikey"] == "secret-vietmap-key-123"
    assert url.params["text"] == "KHTN"
    assert "focus" in url.params

    assert len(results) == 1
    assert results[0].ref_id == "auto:khtn-1"
    assert results[0].name == "ĐH Khoa học Tự nhiên"
    assert results[0].address == "227 Nguyễn Văn Cừ, Q.5, TP.HCM"


def test_vietmap_place_detail_uses_lowercase_refid_param():
    seen_urls: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(request.url)
        return httpx.Response(
            200,
            json={
                "ref_id": "auto:khtn-1",
                "name": "ĐH Khoa học Tự nhiên",
                "display": "227 Nguyễn Văn Cừ, Phường 4, Quận 5, TP.HCM",
                "lat": 10.7629,
                "lng": 106.6822,
            },
        )

    provider = VietMapProvider(_settings(), transport=httpx.MockTransport(handler))
    detail = asyncio.run(provider.place_detail("auto:khtn-1"))

    assert len(seen_urls) == 1
    url = seen_urls[0]
    assert url.path == "/api/place/v4"
    assert url.params["apikey"] == "secret-vietmap-key-123"
    assert url.params["refid"] == "auto:khtn-1"
    assert "ref_id" not in url.params

    assert detail.ref_id == "auto:khtn-1"
    assert detail.name == "ĐH Khoa học Tự nhiên"
    assert detail.lat == pytest.approx(10.7629)
    assert detail.lng == pytest.approx(106.6822)


def test_vietmap_route_motorcycle_parses_ms_to_minutes_congestion_and_tolls():
    seen_urls: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(request.url)
        return httpx.Response(
            200,
            json={
                "code": "OK",
                "paths": [
                    {
                        "distance": 4250.4,
                        "time": 900_000,
                        "toll_cost": 5000,
                        "congestion": ["low", "heavy", "moderate"],
                        "congestion_distance": [1200],
                    }
                ],
            },
        )

    provider = VietMapProvider(_settings(), transport=httpx.MockTransport(handler))
    departure = dt.datetime(2026, 12, 6, 14, 30, 0, tzinfo=dt.timezone.utc)
    metric = asyncio.run(
        provider.route_motorcycle(
            TransportPoint(lat=10.7629, lng=106.6822),
            TransportPoint(lat=10.7725, lng=106.6980),
            departure_time=departure,
        )
    )

    url = seen_urls[0]
    assert url.path == "/api/route/v4"
    assert url.params["apikey"] == "secret-vietmap-key-123"
    assert url.params.get_list("point") == ["10.7629,106.6822", "10.7725,106.698"]
    assert url.params["vehicle"] == "motorcycle"
    assert url.params["annotations"] == "congestion,congestion_distance,toll"
    assert url.params["time"] == "2026-12-06T14:30:00Z"

    assert metric.distance_meters == 4250
    assert metric.duration_minutes == 15
    assert metric.congestion_level == "heavy"
    assert metric.has_toll is True


def test_vietmap_handles_zero_results_rate_limit_and_network_errors_without_leaking_key():
    api_key = "super-secret-vietmap-key-999"

    def zero_results_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"code": "ZERO_RESULTS", "paths": []})

    p_zero = VietMapProvider(_settings(api_key), transport=httpx.MockTransport(zero_results_handler))
    with pytest.raises(ApiHttpError) as exc_zero:
        asyncio.run(
            p_zero.route_motorcycle(
                TransportPoint(lat=10.7629, lng=106.6822),
                TransportPoint(lat=10.7725, lng=106.6980),
            )
        )
    assert exc_zero.value.status_code == 404
    assert exc_zero.value.code == "TRANSPORT_ROUTE_NOT_FOUND"
    assert api_key not in exc_zero.value.message

    for status_code in (423, 429):
        def rate_limit_handler(_request: httpx.Request, code=status_code) -> httpx.Response:
            return httpx.Response(code, json={"message": "quota exceeded"})

        p_rate = VietMapProvider(_settings(api_key), transport=httpx.MockTransport(rate_limit_handler))
        with pytest.raises(ApiHttpError) as exc_rate:
            asyncio.run(p_rate.autocomplete("KHTN"))
        assert exc_rate.value.status_code == 503
        assert exc_rate.value.code == "TRANSPORT_PROVIDER_RATE_LIMITED"
        assert api_key not in exc_rate.value.message

    def connect_error_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"failed for {request.url}", request=request)

    p_err = VietMapProvider(_settings(api_key), transport=httpx.MockTransport(connect_error_handler))
    with pytest.raises(ApiHttpError) as exc_err:
        asyncio.run(p_err.place_detail("auto:khtn-1"))
    assert exc_err.value.status_code == 502
    assert exc_err.value.code == "TRANSPORT_PROVIDER_ERROR"
    assert api_key not in exc_err.value.message
