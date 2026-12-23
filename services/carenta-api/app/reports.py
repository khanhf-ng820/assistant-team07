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

_REPORT_CATEGORY_LABELS: dict[str, str] = {
    "food": "Ăn uống",
    "transport": "Di chuyển",
    "shopping": "Mua sắm",
    "bills": "Hóa đơn",
    "education": "Học tập",
    "entertainment": "Giải trí",
    "other": "Khác",
}


def resolve_report_category_label(category: str) -> str:
    cleaned = category.strip()
    return _REPORT_CATEGORY_LABELS.get(cleaned.lower(), cleaned)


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
                message="Chưa ghi nhận khoản chi nào trong khoảng thời gian này.",
                advice="Ghi lại giao dịch đầu tiên bằng nhập tay, quét hóa đơn hoặc giọng nói để Gemini AI phân tích thói quen chi tiêu.",
                severity="positive",
                badge_label="Tiếp tục phát huy",
                category=None,
                suggested_daily_cut=0,
            )
        ]

    period_label = {"week": "Tuần này", "month": "Tháng này", "year": "Năm nay"}[period]
    nudges: list[CoachingNudgeItem] = []
    covered_categories: set[str] = set()

    # 1. Urgent adjustment cards: categories spiking >= 15% vs previous period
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
                            f"so với kỳ trước ({cat.amount:,} ₫)."
                        ).replace(",", "."),
                        advice=(
                            f"Hãy thử cắt giảm khoảng {daily_cut:,} ₫/ngày ở nhóm {cat.category} "
                            "và ưu tiên các lựa chọn tiết kiệm hơn trong vài ngày tới."
                        ).replace(",", "."),
                        severity="warning",
                        badge_label="Cần điều chỉnh gấp",
                        category=cat.category,
                        suggested_daily_cut=daily_cut,
                    )
                )
                covered_categories.add(cat.category)
                if len(nudges) >= 2:
                    break

    # 2. Concentration warning if no spike detected yet and top category dominates (> 45%)
    if not nudges and categories and categories[0].percentage >= 45 and len(categories) > 1:
        top = categories[0]
        daily_cut = max(5000, ((top.amount // max(1, period_days * 4)) // 1000) * 1000)
        nudges.append(
            CoachingNudgeItem(
                id=f"concentrated-{top.category}",
                title=f"{top.category} chiếm {top.percentage:.1f}% tổng chi",
                message=(
                    f"{period_label} chi tiêu tập trung cao vào {top.category} ({top.amount:,} ₫)."
                ).replace(",", "."),
                advice=(
                    f"Cân nhắc chia nhỏ hạn mức cho {top.category} và giảm khoảng "
                    f"{daily_cut:,} ₫/ngày để cân đối các nhóm khác."
                ).replace(",", "."),
                severity="warning",
                badge_label="Cần điều chỉnh gấp",
                category=top.category,
                suggested_daily_cut=daily_cut,
            )
        )
        covered_categories.add(top.category)

    # 3. Positive "keep up" cards: categories that decreased >= 10% or controlled total spend
    for cat in categories:
        if cat.category in covered_categories:
            continue
        prev_amount = prev_cat_totals.get(cat.category, 0)
        if prev_amount > 0 and cat.amount < prev_amount:
            pct_decrease = round(((prev_amount - cat.amount) * 100) / prev_amount)
            if pct_decrease >= 10:
                saved = prev_amount - cat.amount
                nudges.append(
                    CoachingNudgeItem(
                        id=f"improved-{cat.category}",
                        title=f"{cat.category} giảm {pct_decrease}%",
                        message=(
                            f"Bạn đã tiết kiệm được {saved:,} ₫ ở nhóm {cat.category} so với kỳ trước."
                        ).replace(",", "."),
                        advice="Tiếp tục duy trì thói quen này và chuyển phần dư vào Hũ tiết kiệm.",
                        severity="positive",
                        badge_label="Tiếp tục phát huy",
                        category=cat.category,
                        suggested_daily_cut=0,
                    )
                )
                covered_categories.add(cat.category)
                break

    if prev_total_expense > 0 and total_expense <= prev_total_expense and not any(
        n.severity == "positive" for n in nudges
    ):
        top = categories[0]
        nudges.append(
            CoachingNudgeItem(
                id="on-track",
                title="Tổng chi tiêu đang trong tầm kiểm soát",
                message=(
                    f"{period_label} tổng chi {total_expense:,} ₫ thấp hơn hoặc bằng kỳ trước "
                    f"({prev_total_expense:,} ₫)."
                ).replace(",", "."),
                advice=f"Giữ vững kỷ luật chi tiêu và theo dõi nhóm lớn nhất ({top.category}).",
                severity="positive",
                badge_label="Tiếp tục phát huy",
                category=top.category,
                suggested_daily_cut=0,
            )
        )

    # 4. Watch / top-category guidance card so user always receives balanced multi-card coaching
    if categories and len(nudges) < 3:
        watch_cat = next((c for c in categories if c.category not in covered_categories), categories[0])
        daily_avg = round(watch_cat.amount / max(1, period_days))
        nudges.append(
            CoachingNudgeItem(
                id=f"watch-{watch_cat.category}",
                title=f"Theo dõi nhóm {watch_cat.category}",
                message=(
                    f"{watch_cat.category} chiếm {watch_cat.percentage:.1f}% tổng chi "
                    f"({watch_cat.amount:,} ₫, trung bình ~{daily_avg:,} ₫/ngày)."
                ).replace(",", "."),
                advice=(
                    f"Ghi chú rõ từng khoản {watch_cat.category} nhỏ trong ngày để tránh cộng dồn vượt hạn mức."
                ),
                severity="info",
                badge_label="Theo dõi",
                category=watch_cat.category,
                suggested_daily_cut=0,
            )
        )

    return nudges[:4]


def build_spending_report(
    transactions: list[TransactionResponse],
    period: ReportPeriod = "week",
    today: dt.date | None = None,
) -> SpendingReportResponse:
    """Compute bounded period report, category breakdown, and deterministic coaching nudges.

    Fixed pay and bills are left out: rent day is not a day of overspending.
    """
    transactions = [t for t in transactions if not t.is_fixed]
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
            label = resolve_report_category_label(t.category)
            cat_totals[label] = cat_totals.get(label, 0) + t.amount

    prev_cat_totals: dict[str, int] = {}
    for t in in_prev:
        if t.kind == "expense":
            label = resolve_report_category_label(t.category)
            prev_cat_totals[label] = prev_cat_totals.get(label, 0) + t.amount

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
