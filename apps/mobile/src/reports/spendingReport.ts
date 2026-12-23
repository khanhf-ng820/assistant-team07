import type {
  CategoryBreakdownItem,
  CoachingNudgeItem,
  ReportBarItem,
  ReportPeriod,
  SpendingReportResponse,
} from '../api/contracts';
import { formatVnd } from '../format';
import { CATEGORIES, isIncomeTransaction, type CategoryId, type Transaction } from '../types/transaction';

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

function parseIsoDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function getPeriodBounds(period: ReportPeriod, refIso: string) {
  const ref = parseIsoDate(refIso);
  if (period === 'week') {
    const mondayOffset = (ref.getUTCDay() + 6) % 7;
    const start = addDays(ref, -mondayOffset);
    const end = addDays(start, 6);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(start, -1);
    return {
      start: toIsoDate(start),
      end: toIsoDate(end),
      prevStart: toIsoDate(prevStart),
      prevEnd: toIsoDate(prevEnd),
      days: 7,
    };
  }
  if (period === 'month') {
    const start = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1));
    const end = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, 0));
    const prevEnd = addDays(start, -1);
    const prevStart = new Date(Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1));
    return {
      start: toIsoDate(start),
      end: toIsoDate(end),
      prevStart: toIsoDate(prevStart),
      prevEnd: toIsoDate(prevEnd),
      days: end.getUTCDate(),
    };
  }
  const y = ref.getUTCFullYear();
  return {
    start: `${y}-01-01`,
    end: `${y}-12-31`,
    prevStart: `${y - 1}-01-01`,
    prevEnd: `${y - 1}-12-31`,
    days: 365,
  };
}

function buildBars(period: ReportPeriod, startIso: string, endIso: string, txs: Transaction[]): ReportBarItem[] {
  const buckets: { label: string; start: string; end: string }[] = [];
  if (period === 'week') {
    const start = parseIsoDate(startIso);
    for (let i = 0; i < 7; i += 1) {
      const iso = toIsoDate(addDays(start, i));
      buckets.push({ label: WEEKDAY_LABELS[i], start: iso, end: iso });
    }
  } else if (period === 'month') {
    let cursor = parseIsoDate(startIso);
    const end = parseIsoDate(endIso);
    let idx = 1;
    while (cursor <= end) {
      const candidateEnd = addDays(cursor, 6);
      const bucketEnd = candidateEnd <= end ? candidateEnd : end;
      buckets.push({ label: `T${idx}`, start: toIsoDate(cursor), end: toIsoDate(bucketEnd) });
      cursor = addDays(bucketEnd, 1);
      idx += 1;
    }
  } else {
    const year = parseIsoDate(startIso).getUTCFullYear();
    for (let m = 0; m < 12; m += 1) {
      const mStart = new Date(Date.UTC(year, m, 1));
      const mEnd = new Date(Date.UTC(year, m + 1, 0));
      buckets.push({ label: `Th${m + 1}`, start: toIsoDate(mStart), end: toIsoDate(mEnd) });
    }
  }

  return buckets.map((b) => ({
    label: b.label,
    start_date: b.start,
    end_date: b.end,
    total_expense: txs
      .filter((t) => !isIncomeTransaction(t) && t.date >= b.start && t.date <= b.end)
      .reduce((sum, t) => sum + t.amount, 0),
    total_income: txs
      .filter((t) => isIncomeTransaction(t) && t.date >= b.start && t.date <= b.end)
      .reduce((sum, t) => sum + t.amount, 0),
  }));
}

function resolveCategoryName(categoryId: CategoryId): string {
  return CATEGORIES[categoryId]?.name ?? categoryId;
}

export function buildLocalSpendingReport(
  transactions: Transaction[],
  period: ReportPeriod,
  referenceDate: string
): SpendingReportResponse {
  const { start, end, prevStart, prevEnd, days } = getPeriodBounds(period, referenceDate);
  // Rent day is not a day of overspending; the monthly totals on Thống kê include pay and bills.
  const daily = transactions.filter((t) => !t.fixed);
  const inPeriod = daily.filter((t) => t.date >= start && t.date <= end);
  const inPrev = daily.filter((t) => t.date >= prevStart && t.date <= prevEnd);

  const periodExpenses = inPeriod.filter((t) => !isIncomeTransaction(t));
  const previousExpenses = inPrev.filter((t) => !isIncomeTransaction(t));
  const totalExpense = periodExpenses.reduce((sum, t) => sum + t.amount, 0);
  const totalIncome = inPeriod.filter((t) => isIncomeTransaction(t)).reduce((sum, t) => sum + t.amount, 0);
  const prevTotalExpense = previousExpenses.reduce((sum, t) => sum + t.amount, 0);

  const catTotals = new Map<string, number>();
  for (const t of periodExpenses) {
    const name = resolveCategoryName(t.categoryId);
    catTotals.set(name, (catTotals.get(name) ?? 0) + t.amount);
  }

  const prevCatTotals = new Map<string, number>();
  for (const t of previousExpenses) {
    const name = resolveCategoryName(t.categoryId);
    prevCatTotals.set(name, (prevCatTotals.get(name) ?? 0) + t.amount);
  }

  const categories: CategoryBreakdownItem[] = Array.from(catTotals.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: totalExpense > 0 ? Math.round(((amount * 100) / totalExpense) * 10) / 10 : 0,
    }));

  const periodLabel = period === 'week' ? 'Tuần này' : period === 'month' ? 'Tháng này' : 'Năm nay';
  const nudges: CoachingNudgeItem[] = [];
  const coveredCategories = new Set<string>();

  if (totalExpense === 0) {
    nudges.push({
      id: 'empty-period',
      title: 'Chưa có chi tiêu trong kỳ',
      message: 'Chưa ghi nhận khoản chi nào trong khoảng thời gian này.',
      advice: 'Ghi lại giao dịch đầu tiên để xem biểu đồ và nhận gợi ý tiết kiệm từ AI.',
      severity: 'positive',
      badge_label: 'Tiếp tục phát huy',
      category: null,
      suggested_daily_cut: 0,
    });
  } else {
    for (const cat of categories) {
      const prev = prevCatTotals.get(cat.category) ?? 0;
      if (prev > 0 && cat.amount > prev) {
        const pct = Math.round(((cat.amount - prev) * 100) / prev);
        if (pct >= 15) {
          const dailyCut = Math.max(5000, Math.floor((cat.amount - prev) / days / 1000) * 1000);
          nudges.push({
            id: `spike-${cat.category}`,
            title: `${cat.category} tăng ${pct}%`,
            message: `${periodLabel} bạn chi cho ${cat.category} tăng ${pct}% so với kỳ trước (${formatVnd(cat.amount)}).`,
            advice: `Hãy giảm khoảng ${formatVnd(dailyCut)}/ngày ở nhóm ${cat.category} để giữ ngân sách.`,
            severity: 'warning',
            badge_label: 'Cần điều chỉnh gấp',
            category: cat.category,
            suggested_daily_cut: dailyCut,
          });
          coveredCategories.add(cat.category);
          if (nudges.length >= 2) break;
        }
      }
    }

    if (nudges.length === 0 && categories.length > 1 && categories[0].percentage >= 45) {
      const top = categories[0];
      const dailyCut = Math.max(5000, Math.floor(top.amount / (days * 4) / 1000) * 1000);
      nudges.push({
        id: `concentrated-${top.category}`,
        title: `${top.category} chiếm ${top.percentage.toFixed(1)}% tổng chi`,
        message: `${periodLabel} chi tiêu đang tập trung nhiều vào ${top.category} (${formatVnd(top.amount)}).`,
        advice: `Cân nhắc đặt hạn mức riêng cho ${top.category} và giảm ${formatVnd(dailyCut)}/ngày.`,
        severity: 'warning',
        badge_label: 'Cần điều chỉnh gấp',
        category: top.category,
        suggested_daily_cut: dailyCut,
      });
      coveredCategories.add(top.category);
    }

    for (const cat of categories) {
      if (coveredCategories.has(cat.category)) continue;
      const prev = prevCatTotals.get(cat.category) ?? 0;
      if (prev > 0 && cat.amount < prev) {
        const pctDrop = Math.round(((prev - cat.amount) * 100) / prev);
        if (pctDrop >= 10) {
          const saved = prev - cat.amount;
          nudges.push({
            id: `improved-${cat.category}`,
            title: `${cat.category} giảm ${pctDrop}%`,
            message: `Bạn đã chi ít hơn ${formatVnd(saved)} cho ${cat.category} so với kỳ trước.`,
            advice: 'Tiếp tục duy trì thói quen tốt này và chuyển phần dư vào Hũ tiết kiệm.',
            severity: 'positive',
            badge_label: 'Tiếp tục phát huy',
            category: cat.category,
            suggested_daily_cut: 0,
          });
          coveredCategories.add(cat.category);
          break;
        }
      }
    }

    if (
      prevTotalExpense > 0 &&
      totalExpense <= prevTotalExpense &&
      !nudges.some((n) => n.severity === 'positive') &&
      categories.length > 0
    ) {
      const top = categories[0];
      nudges.push({
        id: 'on-track',
        title: 'Chi tiêu trong tầm kiểm soát',
        message: `${periodLabel} tổng chi ${formatVnd(totalExpense)} thấp hơn hoặc bằng kỳ trước (${formatVnd(prevTotalExpense)}).`,
        advice: `Duy trì nhịp chi tiêu hiện tại và để ý nhóm chi chính (${top.category}).`,
        severity: 'positive',
        badge_label: 'Tiếp tục phát huy',
        category: top.category,
        suggested_daily_cut: 0,
      });
    }

    if (categories.length > 0 && nudges.length < 3) {
      const watchCat = categories.find((c) => !coveredCategories.has(c.category)) ?? categories[0];
      const dailyAvg = Math.round(watchCat.amount / Math.max(1, days));
      nudges.push({
        id: `watch-${watchCat.category}`,
        title: `Theo dõi nhóm ${watchCat.category}`,
        message: `${watchCat.category} chiếm ${watchCat.percentage.toFixed(1)}% tổng chi (${formatVnd(watchCat.amount)}, ~${formatVnd(dailyAvg)}/ngày).`,
        advice: `Ghi chú rõ các khoản nhỏ trong nhóm ${watchCat.category} để tránh dồn chi cuối kỳ.`,
        severity: 'info',
        badge_label: 'Theo dõi',
        category: watchCat.category,
        suggested_daily_cut: 0,
      });
    }
  }

  return {
    period,
    start_date: start,
    end_date: end,
    total_expense: totalExpense,
    total_income: totalIncome,
    previous_total_expense: prevTotalExpense,
    change_percent:
      prevTotalExpense > 0
        ? Math.round((((totalExpense - prevTotalExpense) * 100) / prevTotalExpense) * 10) / 10
        : null,
    bars: buildBars(period, start, end, inPeriod),
    categories,
    coaching_nudges: nudges,
    engine: 'deterministic_zero_llm_math',
  };
}
