"""VietMap Maps API v4 RoutingProvider implementation."""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

import httpx

from app.errors import ApiHttpError
from app.settings import VietMapSettings
from app.transport.schemas import (
    TransportPlaceDetail,
    TransportPlaceSuggestion,
    TransportPoint,
    TransportRouteMetric,
)

# HCMC center bias for autocomplete/v4
_HCMC_FOCUS = "10.7769,106.7009"


def _aggregate_congestion(raw: object) -> Literal["low", "moderate", "heavy", "unknown"]:
    if not isinstance(raw, list) or not raw:
        return "unknown"
    levels = {str(item).strip().lower() for item in raw}
    if "severe" in levels or "heavy" in levels:
        return "heavy"
    if "moderate" in levels:
        return "moderate"
    if "low" in levels:
        return "low"
    return "unknown"


class VietMapProvider:
    """Server-side VietMap Maps API v4 client behind RoutingProvider."""

    provider_mode: Literal["mock", "vietmap"] = "vietmap"

    def __init__(
        self,
        settings: VietMapSettings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport

    async def _get_json(self, path: str, params: list[tuple[str, str]]) -> Any:
        url = f"{self._settings.base_url}/{path.lstrip('/')}"
        query: tuple[tuple[str, str], ...] = (
            ("apikey", self._settings.api_key.get_secret_value()),
            *params,
        )
        timeout = httpx.Timeout(self._settings.timeout_ms / 1000.0)
        try:
            async with httpx.AsyncClient(
                transport=self._transport,
                timeout=timeout,
            ) as client:
                response = await client.get(url, params=query)
        except httpx.HTTPError as exc:
            raise ApiHttpError(
                502,
                "TRANSPORT_PROVIDER_ERROR",
                "Không thể kết nối dịch vụ bản đồ VietMap.",
            ) from exc

        if response.status_code in (423, 429):
            raise ApiHttpError(
                503,
                "TRANSPORT_PROVIDER_RATE_LIMITED",
                "Dịch vụ bản đồ tạm thời đạt giới hạn truy cập, vui lòng thử lại sau.",
            )
        if response.status_code >= 400:
            raise ApiHttpError(
                502,
                "TRANSPORT_PROVIDER_ERROR",
                "Dịch vụ bản đồ VietMap trả về lỗi.",
            )

        try:
            return response.json()
        except ValueError as exc:
            raise ApiHttpError(
                502,
                "TRANSPORT_PROVIDER_ERROR",
                "Phản hồi từ dịch vụ bản đồ không hợp lệ.",
            ) from exc

    async def autocomplete(self, query: str) -> list[TransportPlaceSuggestion]:
        payload = await self._get_json(
            "autocomplete/v4",
            [("text", query.strip()), ("focus", _HCMC_FOCUS)],
        )
        if not isinstance(payload, list):
            return []

        suggestions: list[TransportPlaceSuggestion] = []
        for item in payload:
            if not isinstance(item, dict):
                continue
            ref_id = item.get("ref_id")
            name = item.get("name") or item.get("display")
            address = item.get("address") or item.get("display") or ""
            if isinstance(ref_id, str) and ref_id and isinstance(name, str) and name:
                suggestions.append(
                    TransportPlaceSuggestion(
                        ref_id=ref_id,
                        name=name,
                        address=str(address),
                    )
                )
        return suggestions

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
        payload = await self._get_json("place/v4", [("refid", ref_id)])
        if not isinstance(payload, dict):
            raise ApiHttpError(
                404,
                "TRANSPORT_PLACE_NOT_FOUND",
                "Không tìm thấy thông tin địa điểm.",
            )
        lat = payload.get("lat")
        lng = payload.get("lng")
        if not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
            raise ApiHttpError(
                404,
                "TRANSPORT_PLACE_NOT_FOUND",
                "Địa điểm không có tọa độ hợp lệ.",
            )
        name = str(payload.get("name") or payload.get("display") or ref_id)
        address = str(payload.get("display") or payload.get("address") or name)
        return TransportPlaceDetail(
            ref_id=str(payload.get("ref_id") or ref_id),
            name=name,
            address=address,
            lat=float(lat),
            lng=float(lng),
        )

    async def route_motorcycle(
        self,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None = None,
    ) -> TransportRouteMetric:
        params: list[tuple[str, str]] = [
            ("point", f"{origin.lat},{origin.lng}"),
            ("point", f"{destination.lat},{destination.lng}"),
            ("vehicle", "motorcycle"),
            ("annotations", "congestion,congestion_distance,toll"),
            ("points_encoded", "false"),
            ("alternative", "false"),
        ]
        if departure_time is not None:
            utc_dt = (
                departure_time.replace(tzinfo=dt.timezone.utc)
                if departure_time.tzinfo is None
                else departure_time.astimezone(dt.timezone.utc)
            )
            params.append(("time", utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ")))

        payload = await self._get_json("route/v4", params)
        if not isinstance(payload, dict):
            raise ApiHttpError(
                502,
                "TRANSPORT_PROVIDER_ERROR",
                "Phản hồi định tuyến VietMap không hợp lệ.",
            )

        code = str(payload.get("code") or "").upper()
        paths = payload.get("paths")
        if code == "ZERO_RESULTS" or not isinstance(paths, list) or not paths:
            raise ApiHttpError(
                404,
                "TRANSPORT_ROUTE_NOT_FOUND",
                "Không tìm thấy tuyến đường phù hợp giữa hai điểm.",
            )

        first = paths[0]
        if not isinstance(first, dict):
            raise ApiHttpError(
                502,
                "TRANSPORT_PROVIDER_ERROR",
                "Dữ liệu tuyến đường VietMap không hợp lệ.",
            )

        distance_meters = max(0, round(float(first.get("distance") or 0)))
        time_ms = max(0.0, float(first.get("time") or 0))
        duration_minutes = 0 if distance_meters == 0 else max(1, round(time_ms / 60_000.0))
        toll_cost = float(first.get("toll_cost") or 0)
        congestion_level = _aggregate_congestion(first.get("congestion"))

        return TransportRouteMetric(
            distance_meters=distance_meters,
            duration_minutes=duration_minutes,
            congestion_level=congestion_level,
            has_toll=toll_cost > 0,
        )
