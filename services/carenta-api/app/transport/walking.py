"""Deterministic Haversine walking estimator (ADR-0004)."""

from __future__ import annotations

import math

from app.transport.schemas import (
    FareEstimate,
    TransitLeg,
    TransportOption,
    TransportPoint,
)

EARTH_RADIUS_METERS = 6_371_000
WALKING_DETOUR_FACTOR = 1.3
WALKING_SPEED_KMH = 4.5
WALKING_MAX_METERS = 2_000


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> int:
    """Compute great-circle distance in integer meters between two coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(EARTH_RADIUS_METERS * c)


def estimate_walking_option(
    origin: TransportPoint,
    destination: TransportPoint,
    *,
    is_raining: bool = False,
) -> tuple[int, TransportOption | None]:
    """Return (straight_line_meters, walking_option_or_none) for trips < 2 km."""
    straight_line_meters = haversine_meters(
        origin.lat, origin.lng, destination.lat, destination.lng
    )
    walking_distance_meters = round(straight_line_meters * WALKING_DETOUR_FACTOR)
    if walking_distance_meters >= WALKING_MAX_METERS:
        return straight_line_meters, None

    meters_per_minute = WALKING_SPEED_KMH * 1000.0 / 60.0
    duration_minutes = (
        0
        if walking_distance_meters == 0
        else max(1, round(walking_distance_meters / meters_per_minute))
    )

    dest_label = destination.label or "điểm đến"
    warnings: list[str] = []
    if is_raining:
        warnings.append(
            "Trời đang mưa, đi bộ có thể bất tiện; cân nhắc áo mưa hoặc phương tiện có mái che."
        )

    option = TransportOption(
        id="walk",
        mode="walk",
        provider="Đi bộ",
        title="Đi bộ",
        distance_meters=walking_distance_meters,
        duration_minutes=duration_minutes,
        fare=FareEstimate(min_vnd=0, max_vnd=0, is_exact=True, currency="VND"),
        budget_fit="within_budget",
        budget_impact_percent=0,
        savings_vs_fastest_vnd=0,
        badges=[],
        warnings=warnings,
        legs=[
            TransitLeg(
                mode="walk",
                instruction=f"Đi bộ khoảng {walking_distance_meters} m đến {dest_label}",
                distance_meters=walking_distance_meters,
                duration_minutes=duration_minutes,
                from_stop=origin.label,
                to_stop=destination.label,
            )
        ],
    )
    return straight_line_meters, option
