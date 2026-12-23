import type { TransactionKind } from '../api/contracts';

export { formatVnd as formatVND } from '../format';
export type { TransactionKind };

export type CategoryId =
  | 'food'
  | 'transport'
  | 'shopping'
  | 'bills'
  | 'education'
  | 'entertainment'
  | 'other';

export interface Category {
  id: CategoryId;
  name: string;
  iconSymbol: string;
  badgeLabel: string;
  color: string;
  backgroundColor: string;
}

export interface Transaction {
  id: string;
  amount: number;
  kind?: TransactionKind;
  categoryId: CategoryId;
  note: string;
  date: string; // ISO format: 'YYYY-MM-DD'
  time: string; // 'HH:mm'
  createdAt: string;
  /** Monthly pay or a monthly bill: part of the balance and history, but not of a day's spending. */
  fixed?: boolean;
}

export function isIncomeTransaction(tx: { kind?: TransactionKind }): boolean {
  return tx.kind === 'income';
}

/** Spending a day's budget is judged by: not income, and not a monthly bill. */
export function isDailyExpense(tx: { kind?: TransactionKind; fixed?: boolean }): boolean {
  return !isIncomeTransaction(tx) && !tx.fixed;
}

export interface DailyExpenseSummary {
  date: string; // 'YYYY-MM-DD'
  dayNumber: number;
  month: number;
  year: number;
  /** Without monthly bills, which are not part of the day's budget. */
  totalSpent: number;
  totalIncome: number;
  fixedSpent: number;
  isOverBudget: boolean;
  status: 'normal' | 'over_budget' | 'empty';
  transactions: Transaction[];
}

export interface MonthlyBudgetSummary {
  month: number;
  year: number;
  monthTitle: string;
  /** The financial month these totals are for. */
  startDate: string;
  endDate: string;
  /** Monthly pay and bills included, also those still to come in this financial month. */
  totalSpent: number;
  totalIncome: number;
  fixedSpent: number;
  fixedIncome: number;
  budgetLimit: number;
  daysWithinBudget: number;
  daysEvaluated: number;
  daysOverBudget: number;
  daysUnevaluated: number;
  statusMessage: string;
}

export const CATEGORIES: Record<CategoryId, Category> = {
  food: {
    id: 'food',
    name: 'Ăn uống',
    iconSymbol: '🍴',
    badgeLabel: 'Ăn uống',
    color: '#0D9488',
    backgroundColor: '#CCFBF1',
  },
  transport: {
    id: 'transport',
    name: 'Di chuyển',
    iconSymbol: '🛵',
    badgeLabel: 'Di chuyển',
    color: '#0284C7',
    backgroundColor: '#E0F2FE',
  },
  shopping: {
    id: 'shopping',
    name: 'Mua sắm',
    iconSymbol: '🛍️',
    badgeLabel: 'Mua sắm',
    color: '#D97706',
    backgroundColor: '#FEF3C7',
  },
  bills: {
    id: 'bills',
    name: 'Hóa đơn',
    iconSymbol: '⚡',
    badgeLabel: 'Hóa đơn',
    color: '#7C3AED',
    backgroundColor: '#EDE9FE',
  },
  education: {
    id: 'education',
    name: 'Học tập',
    iconSymbol: '📚',
    badgeLabel: 'Học tập',
    color: '#2563EB',
    backgroundColor: '#DBEAFE',
  },
  entertainment: {
    id: 'entertainment',
    name: 'Giải trí',
    iconSymbol: '🎮',
    badgeLabel: 'Giải trí',
    color: '#EC4899',
    backgroundColor: '#FCE7F3',
  },
  other: {
    id: 'other',
    name: 'Khác',
    iconSymbol: '🏷️',
    badgeLabel: 'Khác',
    color: '#64748B',
    backgroundColor: '#F1F5F9',
  },
};

/**
 * Formats compact amounts for detailed calendar grid (e.g., 250000 -> "250k")
 */
export function formatCompactK(amount: number): string {
  if (amount <= 0) return '';
  // Calendar cells have room for about five characters.
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
  const thousands = Math.round(amount / 1000);
  return `${thousands}k`;
}

/**
 * Shared ISO date helpers (YYYY-MM-DD)
 */
export function formatIsoDate(year: number, month: number, day: number): string {
  const m = month.toString().padStart(2, '0');
  const d = day.toString().padStart(2, '0');
  return `${year}-${m}-${d}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parseIsoDate(isoDate: string): { year: number; month: number; day: number } {
  const parts = isoDate.split('-');
  return {
    year: parseInt(parts[0] || '2024', 10),
    month: parseInt(parts[1] || '7', 10),
    day: parseInt(parts[2] || '1', 10),
  };
}

/** Shifts an ISO YYYY-MM-DD date by deltaDays using calendar arithmetic. */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const next = new Date(year, month - 1, day + deltaDays);
  return formatIsoDate(next.getFullYear(), next.getMonth() + 1, next.getDate());
}

export const VI_DAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

/** "2026-12-22" -> "22/12/2026". */
export function formatShortDate(isoDate: string): string {
  return isoDate.split('-').reverse().join('/');
}

export function formatVietnameseDate(isoDate: string): string {
  try {
    const { year, month, day } = parseIsoDate(isoDate);
    const dateObj = new Date(year, month - 1, day);
    const dayOfWeek = VI_DAYS[dateObj.getDay()];
    return `${dayOfWeek}, ${day} tháng ${month}, ${year}`;
  } catch {
    return isoDate;
  }
}
