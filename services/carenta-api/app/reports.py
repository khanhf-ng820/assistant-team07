"""Deterministic spending report aggregation and coaching nudges (#55)."""

from __future__ import annotations

import datetime as dt

from app.repository import get_current_date
from app.schemas import (
    CategoryBreakdownItem,
    CoachingNudgeItem,
    ReportBarItem,
    ReportPeriod,
    SpendingReportResponse,
    TransactionResponse,
)

_WEEKDAY_LABELS = ("T2", "T3", "T4", "T5", "T6", "T7", "CN")


def _period_bounds(
    period: ReportPeriod, ref_date: dt.date
) -> tuple[dt.date, dt.date, dt.date, dt.date]:
    if period == "week":
        start = ref_date - dt.timedelta(days=ref_date.weekday())
        end = start + dt.timedelta(days=6)
        prev_start = start - dt.timedelta(days=7)
        prev_end = start - dt.timedelta(days=1)
        return start, end, prev_start, prev_end

    if period == "month":
        start = ref_date.replace(day=1)
        next_month = (
            dt.date(ref_date.year + 1, 1, 1)
            if ref_date.month == 12
            else dt.date(ref_date.year, ref_date.month + 1, 1)
        )
        end = next_month - dt.timedelta(days=1)
        prev_end = start - dt.timedelta(days=1)
        prev_start = prev_end.replace(day=1)
        return start, end, prev_start, prev_end

    start = dt.date(ref_date.year, 1, 1)
    end = dt.date(ref_date.year, 12, 31)
    prev_start = dt.date(ref_date.year - 1, 1, 1)
    prev_end = dt.date(ref_date.year - 1, 12, 31)
    return start, end, prev_start, prev_end


def _build_bars(
    period: ReportPeriod,
    start: dt.date,
    end: dt.date,
    items: list[TransactionResponse],
) -> list[ReportBarItem]:
    if period == "week":
        buckets: list[tuple[str, dt.date, dt.date]] = [
            (_WEEKDAY_LABELS[i], start + dt.timedelta(days=i), start + dt.timedelta(days=i))
            for i in range(7)
        ]
    elif period == "month":
        buckets = []
        cursor = start
        idx = 1
        while cursor <= end:
            bucket_end = min(end, cursor + dt.timedelta(days=6))
            buckets.append((f"T{idx}", cursor, bucket_end))
            cursor = bucket_end + dt.timedelta(days=1)
            idx += 1
    else:
        buckets = []
        for month in range(1, 13):
            m_start = dt.date(start.year, month, 1)
            m_next = (
                dt.date(start.year + 1, 1, 1)
                if month == 12
                else dt.date(start.year, month + 1, 1)
            )
            buckets.append((f"Th{month}", m_start, m_next - dt.timedelta(days=1)))

    bars: list[ReportBarItem] = []
    for label, b_start, b_end in buckets:
        expense = sum(
            t.amount for t in items if t.kind == "expense" and b_start <= t.date <= b_end
        )
        income = sum(
            t.amount for t in items if t.kind == "income" and b_start <= t.date <= b_end
        )
        bars.append(
            ReportBarItem(
                label=label,
                start_date=b_start,
                end_date=b_end,
                total_expense=expense,
                total_income=income,
            )
        )
    return bars


def _build_coaching_nudges(
    period: ReportPeriod,
    categories: list[CategoryBreakdownItem],
    prev_cat_totals: dict[str, int],
    total_expense: int,
    prev_total_expense: int,
    period_days: int,
) -> list[CoachingNudgeItem]:
    if total_expense == 0:
        return [
            CoachingNudgeItem(
                id="empty-period",
                title="Chưa có chi tiêu trong kỳ",
                message="Ghi lại giao dịch đầu tiên để nhận phân tích xu hướng và gợi ý tiết kiệm.",
                severity="positive",
                category=None,
                suggested_daily_cut=0,
            )
        ]

    period_label = {"week": "Tuần này", "month": "Tháng này", "year": "Năm nay"}[period]
    nudges: list[CoachingNudgeItem] = []

    for cat in categories:
        prev_amount = prev_cat_totals.get(cat.category, 0)
        if prev_amount > 0 and cat.amount > prev_amount:
            pct_increase = round(((cat.amount - prev_amount) * 100) / prev_amount)
            if pct_increase >= 15:
                delta = cat.amount - prev_amount
                daily_cut = max(5000, ((delta // max(1, period_days)) // 1000) * 1000)
                nudges.append(
                    CoachingNudgeItem(
                        id=f"spike-{cat.category}",
                        title=f"{cat.category} tăng {pct_increase}%",
                        message=(
                            f"{period_label} bạn chi cho {cat.category} tăng {pct_increase}% "
                            f"so với kỳ trước ({cat.amount:,} ₫). Hãy thử giảm khoảng "
                            f"{daily_cut:,} ₫/ngày để giữ ngân sách."
                        ).replace(",", "."),
                        severity="warning",
                        category=cat.category,
                        suggested_daily_cut=daily_cut,
                    )
                )
                break

    if not nudges and categories:
        top = categories[0]
        if prev_total_expense > 0 and total_expense <= prev_total_expense:
            nudges.append(
                CoachingNudgeItem(
                    id="on-track",
                    title="Chi tiêu ổn định",
                    message=(
                        f"{period_label} tổng chi {total_expense:,} ₫ đang thấp hơn hoặc bằng kỳ trước. "
                        f"Nhóm chi cao nhất là {top.category} ({top.percentage:.1f}%)."
                    ).replace(",", "."),
                    severity="positive",
                    category=top.category,
                    suggested_daily_cut=0,
                )
            )
        else:
            daily_cut = max(5000, ((top.amount // max(1, period_days * 4)) // 1000) * 1000)
            nudges.append(
                CoachingNudgeItem(
                    id="top-category",
                    title=f"Nhóm chi chính: {top.category}",
                    message=(
                        f"{top.category} chiếm {top.percentage:.1f}% tổng chi ({top.amount:,} ₫). "
                        f"Cân nhắc tiết kiệm {daily_cut:,} ₫/ngày từ nhóm này."
                    ).replace(",", "."),
                    severity="info",
                    category=top.category,
                    suggested_daily_cut=daily_cut,
                )
            )
    return nudges


def build_spending_report(
    transactions: list[TransactionResponse],
    period: ReportPeriod = "week",
    today: dt.date | None = None,
) -> SpendingReportResponse:
    """Compute bounded period report, category breakdown, and deterministic coaching nudges."""
    ref_date = today or get_current_date()
    start, end, prev_start, prev_end = _period_bounds(period, ref_date)

    in_period = [t for t in transactions if start <= t.date <= end]
    in_prev = [t for t in transactions if prev_start <= t.date <= prev_end]

    total_expense = sum(t.amount for t in in_period if t.kind == "expense")
    total_income = sum(t.amount for t in in_period if t.kind == "income")
    prev_total_expense = sum(t.amount for t in in_prev if t.kind == "expense")

    cat_totals: dict[str, int] = {}
    for t in in_period:
        if t.kind == "expense":
            cat_totals[t.category] = cat_totals.get(t.category, 0) + t.amount

    prev_cat_totals: dict[str, int] = {}
    for t in in_prev:
        if t.kind == "expense":
            prev_cat_totals[t.category] = prev_cat_totals.get(t.category, 0) + t.amount

    categories: list[CategoryBreakdownItem] = []
    for cat, amount in sorted(cat_totals.items(), key=lambda kv: (-kv[1], kv[0])):
        pct = round((amount * 100.0) / total_expense, 1) if total_expense > 0 else 0.0
        categories.append(
            CategoryBreakdownItem(category=cat, amount=amount, percentage=pct)
        )

    change_percent: float | None = None
    if prev_total_expense > 0:
        change_percent = round(
            ((total_expense - prev_total_expense) * 100.0) / prev_total_expense, 1
        )

    period_days = (end - start).days + 1
    bars = _build_bars(period, start, end, in_period)
    nudges = _build_coaching_nudges(
        period=period,
        categories=categories,
        prev_cat_totals=prev_cat_totals,
        total_expense=total_expense,
        prev_total_expense=prev_total_expense,
        period_days=period_days,
    )

    return SpendingReportResponse(
        period=period,
        start_date=start,
        end_date=end,
        total_expense=total_expense,
        total_income=total_income,
        previous_total_expense=prev_total_expense,
        change_percent=change_percent,
        bars=bars,
        categories=categories,
        coaching_nudges=nudges,
        engine="deterministic_zero_llm_math",
    )
