"""Transport Recommendation orchestration service."""

from __future__ import annotations

import datetime as dt
from typing import Literal

from app.repository import InMemoryRepository
from app.transport.advisor import (
    ADVISOR_TIMEOUT_SECONDS,
    TransportAdvisorProtocol,
    phrase_with_fallback,
)
from app.transport.cache import Clock, RouteMetricCache
from app.transport.provider import MockProvider, RoutingProvider
from app.transport.ridehail import estimate_ridehail_options
from app.transport.schemas import (
    TransportAiRecommendation,
    TransportAutocompleteResponse,
    TransportBudgetContext,
    TransportOption,
    TransportPlaceDetail,
    TransportRecommendRequest,
    TransportRecommendResponse,
)
from app.transport.transit import find_transit_options
from app.transport.walking import WALKING_MAX_METERS, estimate_walking_option

PRICING_DISCLAIMER = (
    "Giá ước tính tham khảo theo biểu giá công khai; chưa bao gồm mã giảm giá cá nhân "
    "hoặc phụ phí tăng giá (surge) thực tế trên ứng dụng."
)


def _format_vnd(amount: int) -> str:
    return f"{amount:,}".replace(",", ".") + " đ"


def _needs_long_walk(opt: TransportOption) -> bool:
    """True for a transit option with more walking than CARENTA suggests for a trip on foot."""
    return sum(leg.distance_meters for leg in opt.legs if leg.mode == "walk") >= WALKING_MAX_METERS


def _apply_budget_and_badges(
    options: list[TransportOption],
    safe_to_spend_vnd: int,
    *,
    is_urgent: bool = False,
    is_raining: bool = False,
) -> None:
    if not options:
        return

    fastest_opt = min(options, key=lambda opt: (opt.duration_minutes, opt.fare.min_vnd))
    fastest_max_fare = fastest_opt.fare.max_vnd
    cheapest_id = min(options, key=lambda opt: (opt.fare.min_vnd, opt.duration_minutes)).id
    fastest_id = fastest_opt.id

    for opt in options:
        opt.budget_fit = (
            "within_budget"
            if (opt.fare.max_vnd == 0 or opt.fare.max_vnd <= safe_to_spend_vnd)
            else "over_budget"
        )
        if safe_to_spend_vnd > 0:
            opt.budget_impact_percent = round(opt.fare.max_vnd * 100 / safe_to_spend_vnd)
        else:
            opt.budget_impact_percent = 0 if opt.fare.max_vnd == 0 else 100
        opt.savings_vs_fastest_vnd = max(0, fastest_max_fare - opt.fare.max_vnd)

    within_budget = [opt for opt in options if opt.budget_fit == "within_budget"]
    # A bus with a far stop stays in the list, but is recommended only when nothing else fits.
    within_budget = [opt for opt in within_budget if not _needs_long_walk(opt)] or within_budget
    recommended_id: str | None = None
    if is_urgent:
        pool = within_budget or options
        recommended_id = min(pool, key=lambda opt: (opt.duration_minutes, opt.fare.min_vnd)).id
    elif is_raining:
        dry_within = [opt for opt in within_budget if opt.mode != "walk"]
        pool = dry_within or within_budget or options
        recommended_id = min(pool, key=lambda opt: (opt.fare.min_vnd, opt.duration_minutes)).id
    else:
        pool = within_budget or options
        recommended_id = min(pool, key=lambda opt: (opt.fare.min_vnd, opt.duration_minutes)).id

    for opt in options:
        badges: list[Literal["cheapest", "fastest", "recommended"]] = []
        if opt.id == cheapest_id:
            badges.append("cheapest")
        if opt.id == fastest_id:
            badges.append("fastest")
        if opt.id == recommended_id:
            badges.append("recommended")
        opt.badges = badges

    options.sort(
        key=lambda opt: (
            0 if "recommended" in opt.badges else 1,
            opt.fare.min_vnd,
            opt.duration_minutes,
        )
    )


def _format_fare_label(opt: TransportOption) -> str:
    if opt.fare.min_vnd == opt.fare.max_vnd:
        return _format_vnd(opt.fare.min_vnd)
    return f"{_format_vnd(opt.fare.min_vnd)} – {_format_vnd(opt.fare.max_vnd)}"


def _build_template_recommendation(
    options: list[TransportOption],
    safe_to_spend_vnd: int,
    *,
    is_raining: bool,
) -> TransportAiRecommendation:
    if not options:
        return TransportAiRecommendation(
            summary=(
                "Chưa tìm thấy phương án di chuyển phù hợp. "
                f"Ngân sách Safe-to-Spend hiện tại của bạn là {_format_vnd(safe_to_spend_vnd)}."
            ),
            fallback_used=True,
            recommended_option_id=None,
        )

    best = next((opt for opt in options if "recommended" in opt.badges), options[0])
    fare_label = _format_fare_label(best)
    savings_note = (
        f" (tiết kiệm {_format_vnd(best.savings_vs_fastest_vnd)} so với phương án nhanh nhất)"
        if best.savings_vs_fastest_vnd > 0
        else ""
    )
    rain_note = (
        " Lưu ý trời đang mưa, giá xe ôm công nghệ có thể biến động và đi bộ sẽ bất tiện."
        if is_raining
        else ""
    )
    return TransportAiRecommendation(
        summary=(
            f"Gợi ý {best.title} (~{best.duration_minutes} phút, ước tính {fare_label}){savings_note} "
            f"so với Safe-to-Spend {_format_vnd(safe_to_spend_vnd)}.{rain_note}"
        ),
        fallback_used=True,
        recommended_option_id=best.id,
    )


class TransportService:
    """Coordinates RoutingProvider, walking estimation, and Safe-to-Spend evaluation."""

    def __init__(
        self,
        repo: InMemoryRepository,
        routing_provider: RoutingProvider | None = None,
        *,
        clock: Clock | None = None,
        route_cache: RouteMetricCache | None = None,
        advisor: TransportAdvisorProtocol | None = None,
        advisor_timeout_seconds: float = ADVISOR_TIMEOUT_SECONDS,
    ) -> None:
        self._repo = repo
        self._routing_provider: RoutingProvider = routing_provider or MockProvider()
        self._clock: Clock = clock or (lambda: dt.datetime.now(dt.timezone.utc))
        self._route_cache = route_cache or RouteMetricCache(clock=self._clock)
        self._advisor: TransportAdvisorProtocol | None = advisor
        self._advisor_timeout_seconds = advisor_timeout_seconds

    def set_advisor(self, advisor: TransportAdvisorProtocol | None) -> None:
        self._advisor = advisor

    async def autocomplete(self, query: str) -> TransportAutocompleteResponse:
        items = await self._routing_provider.autocomplete(query)
        return TransportAutocompleteResponse(
            items=items,
            provider_mode=self._routing_provider.provider_mode,
        )

    async def place_detail(self, ref_id: str) -> TransportPlaceDetail:
        return await self._routing_provider.place_detail(ref_id)

    async def recommend(
        self,
        user_id: str,
        payload: TransportRecommendRequest,
    ) -> TransportRecommendResponse:
        budget_summary = self._repo.get_budget_summary(user_id)
        budget_context = TransportBudgetContext(
            safe_to_spend_vnd=budget_summary.safe_to_spend,
            remaining_today_vnd=budget_summary.remaining_today,
            daily_budget_vnd=budget_summary.daily_budget,
            is_period_exhausted=budget_summary.is_period_exhausted,
        )

        # Serve repeated lookups within the same ~100 m grid + 15-min bucket from TTL cache.
        provider_mode = self._routing_provider.provider_mode
        effective_departure = payload.departure_time or self._clock()
        metric = self._route_cache.get(
            provider_mode,
            payload.origin,
            payload.destination,
            effective_departure,
        )
        if metric is None:
            metric = await self._routing_provider.route_motorcycle(
                payload.origin,
                payload.destination,
                departure_time=effective_departure,
            )
            self._route_cache.set(
                provider_mode,
                payload.origin,
                payload.destination,
                effective_departure,
                metric,
            )

        straight_line_meters, walking_option = estimate_walking_option(
            payload.origin,
            payload.destination,
            is_raining=payload.is_raining,
        )
        transit_options, transit_notice = find_transit_options(
            payload.origin,
            payload.destination,
            departure_time=effective_departure,
            is_student=payload.is_student,
            has_bus_monthly_pass=payload.has_bus_monthly_pass,
            has_metro_monthly_pass=payload.has_metro_monthly_pass,
        )
        ridehail_options = estimate_ridehail_options(
            metric,
            departure_time=effective_departure,
            is_raining=payload.is_raining,
        )
        options: list[TransportOption] = []
        if walking_option is not None:
            options.append(walking_option)
        options.extend(transit_options)
        options.extend(ridehail_options)

        _apply_budget_and_badges(
            options,
            budget_context.safe_to_spend_vnd,
            is_urgent=payload.is_urgent,
            is_raining=payload.is_raining,
        )

        fallback_recommendation = _build_template_recommendation(
            options,
            budget_context.safe_to_spend_vnd,
            is_raining=payload.is_raining,
        )
        recommendation = await phrase_with_fallback(
            self._advisor,
            options=options,
            budget_context=budget_context,
            fallback=fallback_recommendation,
            is_raining=payload.is_raining,
            is_urgent=payload.is_urgent,
            transit_notice=transit_notice,
            timeout_seconds=self._advisor_timeout_seconds,
        )

        return TransportRecommendResponse(
            origin=payload.origin,
            destination=payload.destination,
            straight_line_distance_meters=straight_line_meters,
            budget_context=budget_context,
            options=options,
            recommendation=recommendation,
            pricing_disclaimer=PRICING_DISCLAIMER,
            provider_mode=self._routing_provider.provider_mode,
            transit_notice=transit_notice,
        )
