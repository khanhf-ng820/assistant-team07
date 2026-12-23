"""A bus with a far stop stays in the list but is not the recommended option when another fits."""

from __future__ import annotations

from app.transport.schemas import FareEstimate, TransitLeg, TransportOption
from app.transport.service import _apply_budget_and_badges


def _option(option_id: str, *, fare: int, walk_m: int, minutes: int) -> TransportOption:
    return TransportOption(
        id=option_id,
        mode="bus",
        provider="",
        title=option_id,
        distance_meters=walk_m,
        duration_minutes=minutes,
        fare=FareEstimate(min_vnd=fare, max_vnd=fare, is_exact=True),
        budget_fit="within_budget",
        budget_impact_percent=0,
        savings_vs_fastest_vnd=0,
        badges=[],
        warnings=[],
        legs=[TransitLeg(mode="walk", instruction="", distance_meters=walk_m, duration_minutes=1)],
    )


def _recommended(safe_to_spend: int) -> str:
    options = [
        _option("far_bus", fare=3_000, walk_m=3_400, minutes=90),
        _option("near_bus", fare=6_000, walk_m=400, minutes=40),
    ]
    _apply_budget_and_badges(options, safe_to_spend)
    assert {option.id for option in options} == {"far_bus", "near_bus"}
    return next(option.id for option in options if "recommended" in option.badges)


def test_a_far_stop_is_recommended_only_when_nothing_else_fits_the_budget():
    assert _recommended(50_000) == "near_bus"
    assert _recommended(4_000) == "far_bus"
