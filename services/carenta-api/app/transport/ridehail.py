"""Deterministic 2-wheel ride-hail Fare Estimate calculator for TP.HCM."""

from __future__ import annotations

import datetime as dt
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.transport.schemas import (
    FareEstimate,
    TransportOption,
    TransportRouteMetric,
)

_TARIFFS_PATH = Path(__file__).resolve().parent / "data" / "hcmc_ridehail_tariffs.json"
_VN_TZ = dt.timezone(dt.timedelta(hours=7))
_MAX_SURGE_MULTIPLIER = 2.2


@lru_cache(maxsize=1)
def load_ridehail_tariffs() -> dict[str, Any]:
    """Load the versioned HCMC 2-wheel ride-hail tariff table."""
    return json.loads(_TARIFFS_PATH.read_text(encoding="utf-8"))


def _to_vn_datetime(value: dt.datetime) -> dt.datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=dt.timezone.utc).astimezone(_VN_TZ)
    return value.astimezone(_VN_TZ)


def _round_to_1000(amount: float) -> int:
    return int((max(0.0, amount) + 500.0) // 1000.0) * 1000


def _is_night_window(vn_dt: dt.datetime, start_hour: int, end_hour: int) -> bool:
    hour = vn_dt.hour
    if start_hour > end_hour:
        return hour >= start_hour or hour < end_hour
    return start_hour <= hour < end_hour


def _is_peak_window(vn_dt: dt.datetime) -> bool:
    minute_of_day = vn_dt.hour * 60 + vn_dt.minute
    morning_peak = 7 * 60 <= minute_of_day < 9 * 60
    evening_peak = 17 * 60 <= minute_of_day < 19 * 60 + 30
    return morning_peak or evening_peak


def _context_multipliers(
    vn_dt: dt.datetime,
    congestion_level: str,
    *,
    is_raining: bool,
) -> tuple[float, float, list[str]]:
    min_mult = 1.0
    max_mult = 1.1
    warnings: list[str] = []

    if _is_peak_window(vn_dt):
        min_mult += 0.10
        max_mult += 0.25
        warnings.append("Giờ cao điểm: giá xe ôm công nghệ có thể tăng nhẹ.")

    if congestion_level == "heavy":
        min_mult += 0.10
        max_mult += 0.25
        warnings.append("Tuyến đường đang ùn tắc, thời gian và phụ phí có thể tăng.")
    elif congestion_level == "moderate":
        max_mult += 0.10

    if is_raining:
        min_mult += 0.15
        max_mult += 0.35
        warnings.append("Trời đang mưa: ứng dụng có thể áp dụng phụ phí thời tiết.")

    return (
        min(min_mult, _MAX_SURGE_MULTIPLIER),
        min(max_mult, _MAX_SURGE_MULTIPLIER),
        warnings,
    )


def _compute_platform_fee(
    subtotal_vnd: float,
    total_km: float,
    vn_date: dt.date,
    platform_fee_cfg: dict[str, Any] | None,
) -> float:
    if not platform_fee_cfg:
        return 0.0
    transition_date = dt.date.fromisoformat(str(platform_fee_cfg["transition_date"]))
    if vn_date >= transition_date:
        rate = float(platform_fee_cfg["on_or_after_transition_rate"])
        return subtotal_vnd * rate
    for tier in platform_fee_cfg["before_transition_tiers"]:
        max_km = tier["max_km"]
        if max_km is None or total_km <= float(max_km):
            return float(tier["fee_vnd"])
    return 0.0


def estimate_ridehail_options(
    metric: TransportRouteMetric,
    *,
    departure_time: dt.datetime,
    is_raining: bool = False,
) -> list[TransportOption]:
    """Compute deterministic [min, max] integer-VND Fare Estimates for HCMC 2-wheel ride-hail."""
    tariffs = load_ridehail_tariffs()
    vn_dt = _to_vn_datetime(departure_time)
    vn_date = vn_dt.date()

    total_km = metric.distance_meters / 1000.0
    min_mult, max_mult, context_warnings = _context_multipliers(
        vn_dt,
        metric.congestion_level,
        is_raining=is_raining,
    )

    options: list[TransportOption] = []
    for provider_id in ("grabbike", "bebike", "xanhsm_bike"):
        cfg = tariffs["providers"][provider_id]
        base_km = float(cfg["base_km"])
        extra_km = max(0.0, total_km - base_km)
        extra_minutes = (
            metric.duration_minutes * (extra_km / total_km)
            if total_km > 0.0 and extra_km > 0.0
            else 0.0
        )

        trip_subtotal = (
            float(cfg["base_fare_vnd"])
            + extra_km * float(cfg["per_km_vnd"])
            + extra_minutes * float(cfg["per_min_vnd"])
        )
        platform_fee = _compute_platform_fee(
            trip_subtotal,
            total_km,
            vn_date,
            cfg.get("platform_fee"),
        )
        base_total = trip_subtotal + platform_fee

        is_night = _is_night_window(
            vn_dt,
            int(cfg["night_start_hour"]),
            int(cfg["night_end_hour"]),
        )
        night_surcharge = float(cfg["night_surcharge_vnd"]) if is_night else 0.0

        min_vnd = _round_to_1000(base_total * min_mult + night_surcharge)
        max_vnd = max(min_vnd, _round_to_1000(base_total * max_mult + night_surcharge))

        warnings = list(context_warnings)
        if is_night:
            warnings.append(
                f"Phụ phí ban đêm (22:00–06:00): +{int(night_surcharge):,}".replace(",", ".") + " đ."
            )

        options.append(
            TransportOption(
                id=provider_id,
                mode="ride_hail",
                provider=str(cfg["provider"]),
                title=str(cfg["title"]),
                distance_meters=metric.distance_meters,
                duration_minutes=metric.duration_minutes,
                fare=FareEstimate(
                    min_vnd=min_vnd,
                    max_vnd=max_vnd,
                    is_exact=False,
                    currency="VND",
                ),
                budget_fit="within_budget",
                budget_impact_percent=0,
                savings_vs_fastest_vnd=0,
                badges=[],
                warnings=warnings,
                legs=[],
            )
        )

    return options
