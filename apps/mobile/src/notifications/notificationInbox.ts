import type { CoachEntry, CoachKind } from '../coach/types';
import type { HabitSuggestionItem, PlannedOccurrence } from '../planner/types';
import type { DayResult } from '../savings/dayClose';
import { vietnamDateOf } from '../savings/goal';
import { formatShortDate, formatVND, isDailyExpense, shiftIsoDate, Transaction } from '../types/transaction';

export type NotificationInboxCategory = 'ai' | 'transaction' | 'alert' | 'goal' | 'reminder';

export type NotificationFilterTab = 'all' | 'unread' | 'transaction' | 'ai';

export type NotificationGroup = 'today' | 'yesterday' | 'earlier';

export interface NotificationInboxItem {
  readonly id: string;
  readonly category: NotificationInboxCategory;
  readonly title: string;
  readonly timestampLabel: string;
  readonly body: string;
  readonly group: NotificationGroup;
  readonly isUnread: boolean;
  readonly targetRoute?: '/reports' | '/transactions' | '/savings' | '/capture/manual' | '/' | '/plans';
}

export interface NotificationInboxGroupSection {
  readonly key: NotificationGroup;
  readonly label: string;
  readonly items: readonly NotificationInboxItem[];
}

export const NOTIFICATION_GROUP_LABELS: Record<NotificationGroup, string> = {
  today: 'HÔM NAY',
  yesterday: 'HÔM QUA',
  earlier: 'TRƯỚC ĐÓ',
};

export function buildNotificationInboxItems(params: {
  availableBalance: number;
  todaySpentVnd: number;
  transactions: readonly Transaction[];
}): NotificationInboxItem[] {
  const latestTx = params.transactions[0];
  const todaySpentText = formatVND(params.todaySpentVnd);
  const latestAmount = latestTx ? formatVND(latestTx.amount) : todaySpentText;
  const balanceText = formatVND(params.availableBalance);
  const latestNote = latestTx?.note ?? 'Grab Bike';

  return [
    {
      id: 'notif-ai-summary',
      category: 'ai',
      title: 'Trợ lý AI',
      timestampLabel: '08:30',
      body: `Bạn đã chi ${todaySpentText} hôm nay, còn ${balanceText} trong ngân sách tháng.`,
      group: 'today',
      isUnread: true,
      targetRoute: '/reports',
    },
    {
      id: 'notif-budget-alert',
      category: 'alert',
      title: 'Cảnh báo chi tiêu',
      timestampLabel: '07:15',
      body: 'Ăn uống tuần này đã vượt 80% hạn mức ngân sách dự kiến của bạn. Cần điều chỉnh nhịp chi tiêu nhé.',
      group: 'today',
      isUnread: true,
      targetRoute: '/reports',
    },
    {
      id: 'notif-goal-piggy',
      category: 'goal',
      title: 'Mục tiêu Heo đất',
      timestampLabel: 'Vừa xong',
      body: 'Heo đất đã đạt 68% mục tiêu mua Laptop. Cố gắng tiết kiệm thêm 2 ngày nữa nhé!',
      group: 'today',
      isUnread: false,
      targetRoute: '/savings',
    },
    {
      id: 'notif-tx-auto',
      category: 'transaction',
      title: 'Bản nháp giao dịch',
      timestampLabel: '18:45',
      body: `Bản nháp "${latestNote}" trị giá ${latestAmount} đang chờ bạn xác nhận trước khi lưu vào sổ chi tiêu.`,
      group: 'yesterday',
      isUnread: false,
      targetRoute: '/transactions',
    },
    {
      id: 'notif-evening-reminder',
      category: 'reminder',
      title: 'Nhắc nhở',
      timestampLabel: '21:00',
      body: 'Bạn chưa ghi lại chi tiêu cho buổi tối hôm qua. Chạm để bổ sung nhanh.',
      group: 'yesterday',
      isUnread: false,
      targetRoute: '/capture/manual',
    },
  ];
}

/** Inbox built only from what the ledger, goal and planner really contain. */
export function buildLiveInboxItems(params: {
  today: string;
  /** False while a server budget has not been read; money from the ledger is left out until then. */
  isBudgetAvailable: boolean;
  /** What is left until the next payday, after savings and bills; can be negative. */
  remainingBalance: number;
  savings?: { readonly waiting: readonly DayResult[]; readonly savedYesterdayVnd: number };
  dailyLimitVnd: number;
  transactions: readonly Transaction[];
  goal: { readonly title: string; readonly targetVnd: number; readonly savedVnd: number } | null;
  suggestions: readonly HabitSuggestionItem[];
  /** Scheduled entries for tomorrow. */
  upcoming: readonly PlannedOccurrence[];
}): NotificationInboxItem[] {
  const expensesOn = (date: string) =>
    params.transactions.filter((tx) => tx.date === date && isDailyExpense(tx));
  const sum = (items: readonly Transaction[]) => items.reduce((total, tx) => total + tx.amount, 0);
  const spentToday = sum(expensesOn(params.today));
  const yesterdayExpenses = expensesOn(shiftIsoDate(params.today, -1));
  const items: NotificationInboxItem[] = [];
  const add = (item: Omit<NotificationInboxItem, 'timestampLabel' | 'group'>, group: NotificationGroup = 'today') =>
    items.push({ ...item, group, timestampLabel: '' });

  if (params.isBudgetAvailable && params.dailyLimitVnd > 0 && spentToday > params.dailyLimitVnd) {
    add({
      id: `live-over-${params.today}`, category: 'alert', title: 'Vượt hạn mức hôm nay', isUnread: true, targetRoute: '/reports',
      body: `Bạn đã chi ${formatVND(spentToday)}, vượt hạn mức ngày ${formatVND(spentToday - params.dailyLimitVnd)}.`,
    });
  }
  for (const day of params.savings?.waiting ?? []) {
    add({
      id: `live-short-${day.date}`, category: 'goal', title: 'Heo đang chờ bạn quyết định', isUnread: true, targetRoute: '/savings',
      body: `Ngày ${formatShortDate(day.date)} dư ${formatVND(day.amountVnd)}, ít hơn mục tiêu ${formatVND(day.targetVnd)}. Đút hết hay để chi tiêu?`,
    });
  }
  if (params.savings && params.savings.savedYesterdayVnd > 0) {
    add({
      id: `live-saved-${params.today}`, category: 'goal', title: 'Heo đã được cho ăn', isUnread: false, targetRoute: '/savings',
      body: `Hôm qua có ${formatVND(params.savings.savedYesterdayVnd)} vào heo.`,
    }, 'yesterday');
  }
  const dueToday = params.suggestions.filter((item) => item.when === 'today');
  if (dueToday.length > 0) {
    add({
      id: `live-habits-${params.today}`, category: 'ai', title: 'Khoản thường có hôm nay', isUnread: true, targetRoute: '/',
      body: `${dueToday.map((item) => item.habit.title).join(', ')}. Mở Menu để xác nhận, sửa hoặc bỏ qua.`,
    });
  }
  if (params.isBudgetAvailable) {
    add({
      id: `live-summary-${params.today}`, category: 'ai', title: 'Tổng kết hôm nay', isUnread: false, targetRoute: '/reports',
      body: `Bạn đã chi ${formatVND(spentToday)} hôm nay. Số dư còn lại trong tháng là ${formatVND(params.remainingBalance)}.`,
    });
  }
  if (params.upcoming.length > 0) {
    add({
      id: `live-plans-${params.today}`, category: 'reminder', title: 'Đã lên lịch cho ngày mai', isUnread: false, targetRoute: '/plans',
      body: params.upcoming.map(({ plan }) => `${plan.title} ${plan.kind === 'income' ? '+' : '−'}${formatVND(plan.amountVnd)}`).join(', '),
    });
  }
  if (!params.isBudgetAvailable) return items;
  if (params.goal && params.goal.targetVnd > 0) {
    const { title, savedVnd, targetVnd } = params.goal;
    add({
      id: 'live-goal', category: 'goal', title: 'Mục tiêu heo đất', isUnread: false, targetRoute: '/savings',
      body: savedVnd >= targetVnd
        ? `Bạn đã đủ tiền cho mục tiêu "${title}".`
        : `Heo đất đã đạt ${Math.floor((savedVnd / targetVnd) * 100)}% mục tiêu "${title}", còn ${formatVND(targetVnd - savedVnd)}.`,
    });
  }
  if (yesterdayExpenses.length > 0) {
    add({
      id: `live-yesterday-${params.today}`, category: 'transaction', title: 'Chi tiêu hôm qua', isUnread: false, targetRoute: '/transactions',
      body: `Bạn đã chi ${formatVND(sum(yesterdayExpenses))} cho ${yesterdayExpenses.length} khoản.`,
    }, 'yesterday');
  } else {
    add({
      id: `live-missing-${params.today}`, category: 'reminder', title: 'Hôm qua chưa ghi khoản nào', isUnread: false, targetRoute: '/capture/manual',
      body: 'Nếu có chi tiêu, bạn bổ sung để số liệu đúng hơn nhé.',
    }, 'yesterday');
  }
  return items;
}

const COACH_CATEGORIES: Record<CoachKind, NotificationInboxCategory> = {
  large_transaction: 'alert', over_budget: 'alert', meal: 'reminder', day_review: 'reminder', digest: 'ai', app_usage: 'ai',
};

/** Reminders of the AI spending manager that were already delivered, newest first. */
export function buildCoachInboxItems(entries: readonly CoachEntry[], today: string, now: Date): NotificationInboxItem[] {
  return entries
    .filter((entry) => new Date(entry.at) <= now)
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((entry) => {
      const at = new Date(entry.at);
      const date = vietnamDateOf(at);
      const time = new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);
      return {
        id: `coach-${entry.id}`,
        category: COACH_CATEGORIES[entry.kind],
        title: entry.isTest ? `[Thử] ${entry.title}` : entry.title,
        body: entry.body,
        timestampLabel: date >= shiftIsoDate(today, -1) ? time : formatShortDate(date),
        group: date >= today ? 'today' : date === shiftIsoDate(today, -1) ? 'yesterday' : 'earlier',
        isUnread: date >= today,
        targetRoute: entry.route,
      };
    });
}

/** Filters inbox items by tab: `'transaction'` includes alerts; `'ai'` includes goal updates and reminders. */
export function filterNotificationItems(
  items: readonly NotificationInboxItem[],
  filter: NotificationFilterTab
): NotificationInboxItem[] {
  if (filter === 'all') {
    return [...items];
  }
  if (filter === 'unread') {
    return items.filter((item) => item.isUnread);
  }
  if (filter === 'transaction') {
    return items.filter((item) => item.category === 'transaction' || item.category === 'alert');
  }
  return items.filter(
    (item) => item.category === 'ai' || item.category === 'goal' || item.category === 'reminder'
  );
}

export function groupNotificationItems(
  items: readonly NotificationInboxItem[]
): NotificationInboxGroupSection[] {
  const order: NotificationGroup[] = ['today', 'yesterday', 'earlier'];
  const sections: NotificationInboxGroupSection[] = [];

  for (const key of order) {
    const grouped = items.filter((item) => item.group === key);
    if (grouped.length > 0) {
      sections.push({
        key,
        label: NOTIFICATION_GROUP_LABELS[key],
        items: grouped,
      });
    }
  }
  return sections;
}

export function countUnreadNotifications(items: readonly NotificationInboxItem[]): number {
  return items.reduce((count, item) => count + (item.isUnread ? 1 : 0), 0);
}
