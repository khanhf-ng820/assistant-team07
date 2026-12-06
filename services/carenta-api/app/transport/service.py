"""Transport Recommendation orchestration service."""

from __future__ import annotations

from typing import Literal

from app.repository import InMemoryRepository
from app.transport.cache import Clock, RouteMetricCache
from app.transport.provider import MockProvider, RoutingProvider
from app.transport.schemas import (
    TransportAiRecommendation,
    TransportAutocompleteResponse,
    TransportBudgetContext,
    TransportOption,
    TransportPlaceDetail,
    TransportRecommendRequest,
    TransportRecommendResponse,
)
from app.transport.walking import estimate_walking_option

PRICING_DISCLAIMER = (
    "Giá ước tính tham khảo theo biểu giá công khai; chưa bao gồm mã giảm giá cá nhân "
    "hoặc phụ phí tăng giá (surge) thực tế trên ứng dụng."
)


def _format_vnd(amount: int) -> str:
    return f"{amount:,}".replace(",", ".") + " đ"


def _apply_budget_and_badges(
    options: list[TransportOption],
    safe_to_spend_vnd: int,
) -> None:
    if not options:
        return

    fastest_max_fare = min(options, key=lambda opt: opt.duration_minutes).fare.max_vnd
    cheapest_id = min(options, key=lambda opt: (opt.fare.min_vnd, opt.duration_minutes)).id
    fastest_id = min(options, key=lambda opt: (opt.duration_minutes, opt.fare.min_vnd)).id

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

        badges: list[Literal["cheapest", "fastest", "recommended"]] = []
        if opt.id == cheapest_id:
            badges.append("cheapest")
        if opt.id == fastest_id:
            badges.append("fastest")
        if opt.id == cheapest_id and opt.budget_fit == "within_budget":
            badges.append("recommended")
        opt.badges = badges


def _build_template_recommendation(
    options: list[TransportOption],
    safe_to_spend_vnd: int,
    *,
    is_raining: bool,
) -> TransportAiRecommendation:
    if not options:
        return TransportAiRecommendation(
            summary=(
                "Quãng đường từ 2 km trở lên nên không phù hợp đi bộ. "
                f"Ngân sách Safe-to-Spend hiện tại của bạn là {_format_vnd(safe_to_spend_vnd)}; "
                "các lựa chọn xe buýt, Metro và xe ôm công nghệ sẽ được bổ sung ở bước tiếp theo."
            ),
            fallback_used=True,
            recommended_option_id=None,
        )

    best = options[0]
    rain_note = (
        " Lưu ý trời đang mưa, nhớ chuẩn bị áo mưa nếu đi bộ."
        if is_raining
        else ""
    )
    return TransportAiRecommendation(
        summary=(
            f"Quãng đường ngắn ({best.distance_meters} m, khoảng {best.duration_minutes} phút): "
            f"{best.title} miễn phí (0 đ), giữ nguyên Safe-to-Spend {_format_vnd(safe_to_spend_vnd)}."
            f"{rain_note}"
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
    ) -> None:
        self._repo = repo
        self._routing_provider: RoutingProvider = routing_provider or MockProvider()
        self._route_cache = route_cache or RouteMetricCache(clock=clock)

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
        cached_metric = self._route_cache.get(
            provider_mode,
            payload.origin,
            payload.destination,
            payload.departure_time,
        )
        if cached_metric is None:
            metric = await self._routing_provider.route_motorcycle(
                payload.origin,
                payload.destination,
                departure_time=payload.departure_time,
            )
            self._route_cache.set(
                provider_mode,
                payload.origin,
                payload.destination,
                payload.departure_time,
                metric,
            )

        straight_line_meters, walking_option = estimate_walking_option(
            payload.origin,
            payload.destination,
            is_raining=payload.is_raining,
        )
        options: list[TransportOption] = [walking_option] if walking_option is not None else []
        _apply_budget_and_badges(options, budget_context.safe_to_spend_vnd)

        recommendation = _build_template_recommendation(
            options,
            budget_context.safe_to_spend_vnd,
            is_raining=payload.is_raining,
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
        )
