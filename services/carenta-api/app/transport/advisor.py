"""Gemini Compute-to-Phrase Vietnamese budget advisor with 3-second timeout and fallback (#132)."""

from __future__ import annotations

import asyncio
import logging
from typing import Protocol

from google import genai
from google.genai import types

from app.settings import DEFAULT_GEMINI_MODEL
from app.transport.schemas import (
    TransportAiRecommendation,
    TransportBudgetContext,
    TransportOption,
)

ADVISOR_TIMEOUT_SECONDS = 3.0
logger = logging.getLogger(__name__)


class TransportAdvisorProtocol(Protocol):
    """Protocol seam for Compute-to-Phrase phrasing after deterministic fare calculation."""

    async def phrase(
        self,
        *,
        options: list[TransportOption],
        budget_context: TransportBudgetContext,
        recommended_option_id: str | None,
        is_raining: bool,
        is_urgent: bool,
        transit_notice: str | None,
    ) -> str: ...


def _fmt_vnd(amount: int) -> str:
    return f"{amount:,}".replace(",", ".") + " đ"


def build_compute_to_phrase_prompt(
    *,
    options: list[TransportOption],
    budget_context: TransportBudgetContext,
    recommended_option_id: str | None,
    is_raining: bool,
    is_urgent: bool,
    transit_notice: str | None,
) -> str:
    """Build a strict Compute-to-Phrase prompt containing only already-computed numbers."""
    lines: list[str] = [
        "Bạn là trợ lý tài chính sinh viên CARENTA tại TP.HCM.",
        "Hãy viết đúng 2–3 câu tiếng Việt ngắn gọn, tự nhiên để khuyên sinh viên chọn phương án di chuyển.",
        "QUY TẮC BẮT BUỘC: KHÔNG tự bịa, KHÔNG thay đổi bất kỳ con số giá vé, thời gian hay ngân sách nào.",
        "Chỉ được dùng đúng các số liệu đã tính sẵn dưới đây:",
        f"- Safe-to-Spend hiện tại: {_fmt_vnd(budget_context.safe_to_spend_vnd)}",
        f"- Hạn mức còn lại hôm nay: {_fmt_vnd(budget_context.remaining_today_vnd)}",
        f"- Trời đang mưa: {'Có' if is_raining else 'Không'}",
        f"- Cần đi gấp: {'Có' if is_urgent else 'Không'}",
    ]
    if transit_notice:
        lines.append(f"- Lưu ý tuyến công cộng: {transit_notice}")
    if recommended_option_id:
        lines.append(f"- Phương án đề xuất (recommended_option_id): {recommended_option_id}")

    lines.append("Các phương án đã tính:")
    for opt in options[:5]:
        fare_str = (
            _fmt_vnd(opt.fare.min_vnd)
            if opt.fare.min_vnd == opt.fare.max_vnd
            else f"{_fmt_vnd(opt.fare.min_vnd)} – {_fmt_vnd(opt.fare.max_vnd)}"
        )
        badges = ", ".join(opt.badges) if opt.badges else "none"
        lines.append(
            f"  * {opt.title} (id={opt.id}, mode={opt.mode}): {fare_str}, "
            f"~{opt.duration_minutes} phút, {opt.budget_fit}, "
            f"tiết kiệm {_fmt_vnd(opt.savings_vs_fastest_vnd)}, badges=[{badges}]"
        )

    return "\n".join(lines)


class GeminiTransportAdvisor:
    """Calls Gemini Flash-Lite strictly for phrasing computed transport options."""

    def __init__(
        self,
        client: genai.Client,
        model: str = DEFAULT_GEMINI_MODEL,
        timeout_seconds: float = ADVISOR_TIMEOUT_SECONDS,
    ) -> None:
        self._client = client
        self._model = model
        self._timeout_seconds = timeout_seconds

    async def phrase(
        self,
        *,
        options: list[TransportOption],
        budget_context: TransportBudgetContext,
        recommended_option_id: str | None,
        is_raining: bool,
        is_urgent: bool,
        transit_notice: str | None,
    ) -> str:
        prompt = build_compute_to_phrase_prompt(
            options=options,
            budget_context=budget_context,
            recommended_option_id=recommended_option_id,
            is_raining=is_raining,
            is_urgent=is_urgent,
            transit_notice=transit_notice,
        )
        response = await asyncio.wait_for(
            self._client.aio.models.generate_content(
                model=self._model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=0.2,
                    max_output_tokens=220,
                ),
            ),
            timeout=self._timeout_seconds,
        )
        return (getattr(response, "text", None) or "").strip()


async def phrase_with_fallback(
    advisor: TransportAdvisorProtocol | None,
    *,
    options: list[TransportOption],
    budget_context: TransportBudgetContext,
    fallback: TransportAiRecommendation,
    is_raining: bool,
    is_urgent: bool,
    transit_notice: str | None,
    timeout_seconds: float = ADVISOR_TIMEOUT_SECONDS,
) -> TransportAiRecommendation:
    """Invoke advisor with strict timeout; return deterministic fallback on any failure."""
    if advisor is None:
        return fallback
    try:
        phrased = await asyncio.wait_for(
            advisor.phrase(
                options=options,
                budget_context=budget_context,
                recommended_option_id=fallback.recommended_option_id,
                is_raining=is_raining,
                is_urgent=is_urgent,
                transit_notice=transit_notice,
            ),
            timeout=timeout_seconds,
        )
    except Exception as exc:
        logger.warning("Transport advisor fell back to template (%s)", type(exc).__name__)
        return fallback

    cleaned = (phrased or "").strip()
    if not cleaned:
        return fallback
    return TransportAiRecommendation(
        summary=cleaned,
        fallback_used=False,
        recommended_option_id=fallback.recommended_option_id,
    )
