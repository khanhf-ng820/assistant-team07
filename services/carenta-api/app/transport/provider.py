"""Swappable RoutingProvider protocol and deterministic MockProvider."""

from __future__ import annotations

import datetime as dt
from typing import Literal, Protocol

from app.errors import ApiHttpError
from app.transport.schemas import (
    TransportPlaceDetail,
    TransportPlaceSuggestion,
    TransportPoint,
    TransportRouteMetric,
)
from app.transport.walking import haversine_meters


class RoutingProvider(Protocol):
    """Protocol seam for VietMap v4 and offline/test MockProvider."""

    provider_mode: Literal["mock", "vietmap"]

    async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]: ...

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail: ...

    async def route_motorcycle(
        self,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None = None,
    ) -> TransportRouteMetric: ...


_MOCK_PLACES: tuple[TransportPlaceDetail, ...] = (
    TransportPlaceDetail(
        ref_id="mock-khtn-cs1",
        name="ĐH Khoa học Tự nhiên CS1",
        address="227 Nguyễn Văn Cừ, Phường 4, Quận 5, TP.HCM",
        lat=10.7629,
        lng=106.6822,
    ),
    TransportPlaceDetail(
        ref_id="mock-cv-23-9",
        name="Công viên 23/9",
        address="Phạm Ngũ Lão, Quận 1, TP.HCM",
        lat=10.7689,
        lng=106.6928,
    ),
    TransportPlaceDetail(
        ref_id="mock-ben-thanh",
        name="Chợ Bến Thành",
        address="Lê Lợi, Bến Thành, Quận 1, TP.HCM",
        lat=10.7725,
        lng=106.6980,
    ),
    TransportPlaceDetail(
        ref_id="mock-metro-ben-thanh",
        name="Ga Metro Bến Thành",
        address="Công trường Quách Thị Trang, Quận 1, TP.HCM",
        lat=10.7714,
        lng=106.6985,
    ),
    TransportPlaceDetail(
        ref_id="mock-ktx-khu-a",
        name="KTX Khu A ĐHQG TP.HCM",
        address="Linh Trung, TP. Thủ Đức, TP.HCM",
        lat=10.8781,
        lng=106.8063,
    ),
    TransportPlaceDetail(
        ref_id="mock-nvhsv",
        name="Nhà văn hóa Sinh viên (Làng ĐH Thủ Đức)",
        address="Lưu Hữu Phước, Đông Hòa, Dĩ An / Thủ Đức",
        lat=10.8753,
        lng=106.8007,
    ),
)

_MOCK_PLACES_BY_ID = {place.ref_id: place for place in _MOCK_PLACES}


class MockProvider:
    """Deterministic HCMC RoutingProvider for tests and offline demos."""

    provider_mode: Literal["mock", "vietmap"] = "mock"

    async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
        needle = query.strip().lower()
        matches = [
            place
            for place in _MOCK_PLACES
            if not needle
            or needle in place.name.lower()
            or needle in place.address.lower()
            or needle in place.ref_id.lower()
        ]
        return [
            TransportPlaceSuggestion(
                ref_id=place.ref_id,
                name=place.name,
                address=place.address,
                lat=place.lat,
                lng=place.lng,
            )
            for place in matches
        ]

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
        if ref_id in _MOCK_PLACES_BY_ID:
            return _MOCK_PLACES_BY_ID[ref_id]
        raise ApiHttpError(
            404,
            "TRANSPORT_PLACE_NOT_FOUND",
            "Không tìm thấy thông tin địa điểm.",
        )

    async def route_motorcycle(
        self,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None = None,
    ) -> TransportRouteMetric:
        straight_meters = haversine_meters(
            origin.lat, origin.lng, destination.lat, destination.lng
        )
        road_meters = round(straight_meters * 1.25)
        # Approximate 25 km/h urban HCMC motorcycle speed (~416.7 m/min)
        duration_minutes = (
            0 if road_meters == 0 else max(1, round(road_meters / (25_000.0 / 60.0)))
        )
        return TransportRouteMetric(
            distance_meters=road_meters,
            duration_minutes=duration_minutes,
            congestion_level="low",
            has_toll=False,
        )
