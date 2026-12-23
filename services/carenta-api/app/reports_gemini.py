"""Gemini AI spending report coach with per-revision caching and safe deterministic fallback."""

from __future__ import annotations

import asyncio
import datetime as dt
import inspect
import json
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, NamedTuple, Protocol

from google import genai
from google.genai import errors as genai_errors, types
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    ValidatorFunctionWrapHandler,
    field_validator,
)

from app.reports import build_spending_report, resolve_report_category_label
from app.repository import get_current_date
from app.schemas import (
    BudgetSummaryResponse,
    CoachingAction,
    CoachingNudgeItem,
    GoalResponse,
    ReportPeriod,
    SpendingReportResponse,
    TransactionResponse,
)
from app.settings import DEFAULT_GEMINI_MODEL, GeminiSettings

logger = logging.getLogger(__name__)

_DEFAULT_BADGE_LABELS: dict[str, str] = {
    "positive": "Tiếp tục phát huy",
    "warning": "Cần điều chỉnh gấp",
    "info": "Theo dõi",
}
_MAX_CACHE_ENTRIES = 256
_MAX_STEPS = 3
_MIN_DAILY_LIMIT_VND = 10_000


@dataclass(frozen=True)
class CoachFinances:
    """The budget and goal the solutions must fit into."""

    budget: BudgetSummaryResponse
    goal: GoalResponse | None
    own_daily_limit: int | None = None

    @property
    def daily_limit(self) -> int:
        """The limit the student sees today: their own, or the one the budget allows."""
        return self.budget.daily_budget if self.own_daily_limit is None else self.own_daily_limit

    def prompt_payload(self) -> dict[str, Any]:
        goal = self.goal
        return {
            "safe_to_spend_vnd": self.budget.safe_to_spend,
            "daily_limit_vnd": self.daily_limit,
            "spent_today_vnd": self.budget.spent_today,
            "days_left_in_month": self.budget.days_remaining,
            "savings_goal": goal
            and {
                "target_vnd": goal.target_amount,
                "saved_vnd": goal.allocated_amount,
                "deadline": goal.deadline.isoformat(),
                "needed_per_day_vnd": goal.suggested_daily_saving,
            },
        }

    def allowed_action(self, action: CoachingAction | None) -> CoachingAction | None:
        """Drop an action the budget cannot carry; a solution must never invent money."""
        if action is None:
            return None
        amount = action.amount // 1_000 * 1_000
        if action.type == "set_daily_limit":
            fits = _MIN_DAILY_LIMIT_VND <= amount <= min(self.daily_limit, self.budget.daily_budget)
        else:
            fits = self.goal is not None and 0 < amount <= min(
                self.budget.safe_to_spend + self.budget.savings_reserved, self.goal.remaining_target
            )
        return CoachingAction(type=action.type, amount=amount) if fits else None


class _GeminiCoachCard(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str
    message: str
    advice: str
    severity: Literal["positive", "warning", "info"]
    badge_label: str | None = None
    category: str | None = None
    suggested_daily_cut: int = 0
    steps: list[str] = Field(default_factory=list)
    action: CoachingAction | None = None

    @field_validator("action", mode="wrap")
    @classmethod
    def ignore_invalid_action(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> CoachingAction | None:
        """One unusable action must not discard the advice of every card."""
        try:
            return handler(value)
        except ValidationError:
            return None


class _GeminiReportCoachPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    cards: list[_GeminiCoachCard]


class ReportCoachProtocol(Protocol):
    async def generate_nudges(
        self,
        *,
        report: SpendingReportResponse,
        recent_expenses: list[TransactionResponse],
        finances: CoachFinances | None = None,
    ) -> list[CoachingNudgeItem] | None: ...


def _build_coach_prompt(
    report: SpendingReportResponse,
    recent_expenses: list[TransactionResponse],
    finances: CoachFinances | None = None,
) -> str:
    summary_payload = {
        "period": report.period,
        "start_date": report.start_date.isoformat(),
        "end_date": report.end_date.isoformat(),
        "total_expense_vnd": report.total_expense,
        "total_income_vnd": report.total_income,
        "previous_total_expense_vnd": report.previous_total_expense,
        "change_percent": report.change_percent,
        "categories": [
            {
                "category": cat.category,
                "amount_vnd": cat.amount,
                "percentage": cat.percentage,
            }
            for cat in report.categories
        ],
        "recent_expenses": [
            {
                "date": tx.date.isoformat(),
                "category": resolve_report_category_label(tx.category),
                "amount_vnd": tx.amount,
                "note": tx.note or "",
            }
            for tx in recent_expenses[:20]
        ],
        "finances": finances.prompt_payload() if finances else None,
    }
    return (
        "Bạn là Trợ lý AI tài chính cá nhân cho sinh viên Việt Nam (ứng dụng CARENTA).\n"
        "Dựa CHÍNH XÁC trên dữ liệu JSON sau (tuyệt đối không bịa thêm số tiền hay giao dịch không có trong dữ liệu):\n"
        f"{json.dumps(summary_payload, ensure_ascii=False)}\n\n"
        "Nhiệm vụ chính là đưa ra GIẢI PHÁP làm được ngay, không chỉ đọc lại thống kê. "
        "Hãy tạo từ 2 đến 4 thẻ dạng JSON (trường `cards`), thẻ quan trọng nhất đứng đầu, chia rõ:\n"
        "- `severity`: 'positive' (khi có điểm tốt nên phát huy), 'warning' (khi cần điều chỉnh gấp), hoặc 'info' (cần theo dõi).\n"
        "- `badge_label`: đúng một trong 3 nhãn: 'Tiếp tục phát huy', 'Cần điều chỉnh gấp', 'Theo dõi'.\n"
        "- `title`: tiêu đề ngắn gọn, rõ ràng (tiếng Việt).\n"
        "- `message`: MỘT câu nêu vấn đề hoặc điểm tốt, kèm số tiền/tỷ lệ thực tế từ dữ liệu.\n"
        "- `advice`: giải pháp tóm gọn trong một câu, nói rõ giảm khoản nào và bao nhiêu.\n"
        f"- `steps`: tối đa {_MAX_STEPS} bước ngắn, cụ thể cho sinh viên (làm gì, thay bằng gì, khi nào), dựa trên các khoản chi thật.\n"
        "- `action`: thay đổi ứng dụng làm giúp được, hoặc null. `type` là 'set_daily_limit' (`amount`: mức chi mới mỗi ngày, "
        "không cao hơn daily_limit_vnd) hoặc 'save_money' (`amount`: số tiền cất vào heo hôm nay, không quá safe_to_spend_vnd). "
        "Chỉ dùng khi `finances` có số liệu.\n"
        "- `category`: tên danh mục liên quan hoặc null.\n"
        "- `suggested_daily_cut`: số tiền VND nguyên >= 0 gợi ý cắt giảm mỗi ngày (0 nếu là thẻ 'positive')."
    )


def _normalize_cards(
    raw_cards: list[_GeminiCoachCard], finances: CoachFinances | None = None
) -> list[CoachingNudgeItem]:
    normalized: list[CoachingNudgeItem] = []
    for idx, card in enumerate(raw_cards[:4], start=1):
        title = card.title.strip()
        message = card.message.strip()
        advice = card.advice.strip()
        if not title or not message or not advice:
            continue
        severity = card.severity
        badge = _DEFAULT_BADGE_LABELS[severity]
        daily_cut = max(0, int(card.suggested_daily_cut)) if severity != "positive" else 0
        raw_cat = card.category.strip() if isinstance(card.category, str) else ""
        normalized_category = resolve_report_category_label(raw_cat) if raw_cat else None
        normalized.append(
            CoachingNudgeItem(
                id=f"gemini-card-{idx}",
                title=title,
                message=message,
                advice=advice,
                severity=severity,
                badge_label=badge,
                category=normalized_category,
                suggested_daily_cut=daily_cut,
                steps=[step.strip() for step in card.steps if step.strip()][:_MAX_STEPS],
                action=finances.allowed_action(card.action) if finances else None,
            )
        )
    return normalized


class GeminiReportCoach:
    """Async Gemini AI financial coach producing structured multi-card nudges."""

    def __init__(
        self,
        *,
        client: Any | None = None,
        settings: GeminiSettings | None = None,
        model: str | None = None,
        timeout_seconds: float = 15.0,
    ) -> None:
        if client is None and settings is None:
            raise ValueError("Either client or settings must be provided to GeminiReportCoach.")
        if client is None and settings is not None:
            client = genai.Client(api_key=settings.api_key.get_secret_value())
        self._client = client
        self._model = model or (settings.model if settings is not None else DEFAULT_GEMINI_MODEL)
        self._timeout_seconds = timeout_seconds

    async def generate_nudges(
        self,
        *,
        report: SpendingReportResponse,
        recent_expenses: list[TransactionResponse],
        finances: CoachFinances | None = None,
    ) -> list[CoachingNudgeItem] | None:
        if self._client is None:
            return None
        prompt = _build_coach_prompt(report, recent_expenses, finances)
        try:
            async with asyncio.timeout(self._timeout_seconds):
                response = await self._client.aio.models.generate_content(
                    model=self._model,
                    contents=[prompt],
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_json_schema=_GeminiReportCoachPayload.model_json_schema(),
                        temperature=0.2,
                    ),
                )
            prompt_feedback = getattr(response, "prompt_feedback", None)
            if getattr(prompt_feedback, "block_reason", None) is not None:
                return None
            raw_text = (getattr(response, "text", None) or "").strip()
        except (TimeoutError, genai_errors.APIError, OSError, ValueError) as exc:
            logger.warning("GeminiReportCoach failed (%s): %s", type(exc).__name__, exc)
            return None
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.warning("GeminiReportCoach unexpected error (%s): %s", type(exc).__name__, exc)
            return None

        if not raw_text:
            return None

        try:
            parsed = _GeminiReportCoachPayload.model_validate_json(raw_text)
        except ValidationError as exc:
            logger.warning("GeminiReportCoach returned invalid JSON: %s", exc)
            return None

        cards = _normalize_cards(parsed.cards, finances)
        return cards or None


class ReportCoachQuotaTracker:
    """Thread-safe daily and concurrency quota tracker for AI report coaching."""

    def __init__(
        self,
        *,
        per_user_daily_limit: int = 20,
        service_daily_limit: int = 200,
        max_in_flight: int = 10,
        clock: Callable[[], dt.date] | None = None,
    ) -> None:
        if per_user_daily_limit <= 0 or service_daily_limit <= 0 or max_in_flight <= 0:
            raise ValueError("Report coach quota limits must be positive integers.")
        self._per_user_daily_limit = per_user_daily_limit
        self._service_daily_limit = service_daily_limit
        self._max_in_flight = max_in_flight
        self._clock = clock or get_current_date
        self._lock = threading.Lock()
        self._current_date: dt.date | None = None
        self._service_count = 0
        self._user_counts: dict[str, int] = {}
        self._in_flight = 0

    def try_reserve(self, user_id: str) -> bool:
        """Atomically reserve one daily and in-flight coach slot, or return False when exhausted."""
        today = self._clock()
        with self._lock:
            if today != self._current_date:
                self._current_date = today
                self._service_count = 0
                self._user_counts.clear()

            user_count = self._user_counts.get(user_id, 0)
            if (
                user_count >= self._per_user_daily_limit
                or self._service_count >= self._service_daily_limit
                or self._in_flight >= self._max_in_flight
            ):
                return False

            self._user_counts[user_id] = user_count + 1
            self._service_count += 1
            self._in_flight += 1
            return True

    def release_in_flight(self) -> None:
        """Release one in-flight slot after provider generation completes or fails."""
        with self._lock:
            self._in_flight = max(0, self._in_flight - 1)

    def cancel_reservation(self, user_id: str) -> None:
        """Undo a reservation that did not invoke the upstream provider (e.g., cache/in-flight hit)."""
        today = self._clock()
        with self._lock:
            self._in_flight = max(0, self._in_flight - 1)
            if today == self._current_date:
                self._service_count = max(0, self._service_count - 1)
                current_user = self._user_counts.get(user_id, 0)
                if current_user <= 1:
                    self._user_counts.pop(user_id, None)
                else:
                    self._user_counts[user_id] = current_user - 1


class _CacheKey(NamedTuple):
    user_id: str
    period: ReportPeriod
    today: str
    ledger_revision: int
    daily_limit: int | None


class SpendingReportService:
    """Builds spending reports with Gemini AI coaching cards + revision-scoped cache."""

    def __init__(
        self,
        coach: ReportCoachProtocol | None = None,
        quota_tracker: ReportCoachQuotaTracker | None = None,
    ) -> None:
        self._coach = coach
        self._quota_tracker = quota_tracker or ReportCoachQuotaTracker()
        self._lock = threading.Lock()
        self._cache: dict[_CacheKey, list[CoachingNudgeItem]] = {}
        self._in_flight: dict[_CacheKey, asyncio.Future[list[CoachingNudgeItem] | None]] = {}

    def set_coach(self, coach: ReportCoachProtocol | None) -> None:
        with self._lock:
            self._coach = coach
            self._cache.clear()
            self._in_flight.clear()

    async def build_report(
        self,
        *,
        user_id: str,
        transactions: list[TransactionResponse],
        ledger_revision: int,
        period: ReportPeriod = "week",
        today: dt.date | None = None,
        finances: CoachFinances | None = None,
        refresh: bool = False,
    ) -> SpendingReportResponse:
        ref_date = today or get_current_date()
        report = build_spending_report(transactions, period=period, today=ref_date)

        with self._lock:
            active_coach = self._coach

        if report.total_expense == 0 or active_coach is None:
            return report

        cache_key = _CacheKey(
            user_id, period, ref_date.isoformat(), ledger_revision, finances.own_daily_limit if finances else None
        )
        loop = asyncio.get_running_loop()
        leader_future: asyncio.Future[list[CoachingNudgeItem] | None] | None = None
        existing_future: asyncio.Future[list[CoachingNudgeItem] | None] | None = None

        with self._lock:
            # After a refresh the old advice is not repeated, even when Gemini cannot answer now:
            # the app must be able to tell that nothing new came.
            cached = None if refresh else self._cache.get(cache_key)
            if cached is not None:
                return report.model_copy(
                    update={"coaching_nudges": cached, "engine": "gemini_report_coach"}
                )
            existing = self._in_flight.get(cache_key)
            if existing is not None and existing.get_loop() is loop:
                existing_future = existing

        if existing_future is not None:
            try:
                shared_nudges = await asyncio.shield(existing_future)
            except Exception:
                return report
            if not shared_nudges:
                return report
            return report.model_copy(
                update={"coaching_nudges": shared_nudges, "engine": "gemini_report_coach"}
            )

        if not self._quota_tracker.try_reserve(user_id):
            return report

        with self._lock:
            cached = None if refresh else self._cache.get(cache_key)
            if cached is not None:
                self._quota_tracker.cancel_reservation(user_id)
                return report.model_copy(
                    update={"coaching_nudges": cached, "engine": "gemini_report_coach"}
                )
            existing = self._in_flight.get(cache_key)
            if existing is not None and existing.get_loop() is loop:
                existing_future = existing
            else:
                leader_future = loop.create_future()
                self._in_flight[cache_key] = leader_future

        if existing_future is not None:
            self._quota_tracker.cancel_reservation(user_id)
            try:
                shared_nudges = await asyncio.shield(existing_future)
            except Exception:
                return report
            if not shared_nudges:
                return report
            return report.model_copy(
                update={"coaching_nudges": shared_nudges, "engine": "gemini_report_coach"}
            )

        in_period_expenses = sorted(
            (
                tx
                for tx in transactions
                if tx.kind == "expense" and not tx.is_fixed and report.start_date <= tx.date <= report.end_date
            ),
            key=lambda tx: (tx.date, tx.created_at),
            reverse=True,
        )

        nudges: list[CoachingNudgeItem] | None = None
        try:
            maybe_nudges = active_coach.generate_nudges(
                report=report,
                recent_expenses=in_period_expenses,
                finances=finances,
            )
            nudges = await maybe_nudges if inspect.isawaitable(maybe_nudges) else maybe_nudges
            if nudges:
                with self._lock:
                    if len(self._cache) >= _MAX_CACHE_ENTRIES:
                        oldest_key = next(iter(self._cache))
                        self._cache.pop(oldest_key, None)
                    self._cache[cache_key] = nudges
        except Exception as exc:
            logger.warning("SpendingReportService coach failed (%s): %s", type(exc).__name__, exc)
            nudges = None
        finally:
            with self._lock:
                if leader_future is not None and self._in_flight.get(cache_key) is leader_future:
                    self._in_flight.pop(cache_key, None)
            if leader_future is not None and not leader_future.done():
                leader_future.set_result(nudges)
            self._quota_tracker.release_in_flight()

        if not nudges:
            return report

        return report.model_copy(
            update={"coaching_nudges": nudges, "engine": "gemini_report_coach"}
        )
