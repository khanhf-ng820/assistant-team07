import type { AppAction } from '../planner/commands';
import { type OnboardingProfile } from '../onboarding/financialOnboarding';
import { parseLocalDate, todayInVietnam } from '../savings/goal';
import {
  CATEGORIES,
  CategoryId,
  formatVND,
  Transaction,
} from '../types/transaction';

export interface ChatCategoryBar {
  readonly categoryId: string;
  readonly label: string;
  readonly amountVnd: number;
  readonly sharePct: number;
  readonly ratio: number;
  readonly shortAmount: string;
}

export interface AiChatMessage {
  readonly id: string;
  readonly sender: 'assistant' | 'user';
  readonly text: string;
  readonly timestampLabel: string;
  readonly statusLabel?: string;
  readonly breakdown?: readonly ChatCategoryBar[];
  /** Changes or screens offered with this message; the student decides on each one. */
  readonly actions?: readonly AppAction[];
}

export interface ChatLedgerSnapshot {
  readonly transactions: readonly Transaction[];
  readonly availableBalance: number;
  readonly dailyBudgetLimit: number;
  readonly todaySpentVnd: number;
  readonly onboardingProfile: OnboardingProfile | null;
  readonly todayIso?: string;
}

export const QUICK_CHAT_PROMPTS: readonly string[] = [
  'Chi tiêu hôm nay',
  'Còn bao nhiêu ngân sách?',
  'Gợi ý tiết kiệm',
  'Tuần này mình tiêu nhiều nhất vào đâu?',
];

/** Examples of things the assistant does, not only answers. Shown before the questions. */
export const ACTION_CHAT_PROMPTS: readonly string[] = [
  'Lập kế hoạch giúp mình',
  'Thêm 50k vào heo',
  'Hôm nay chỉ tiêu 100k',
  '3 tuần tới mỗi ngày đi xe bus 6k',
  'Sáng thứ 3 hay ăn cơm sườn 35k',
  'Tìm xe giá rẻ',
];

export function formatShortVnd(amountVnd: number): string {
  if (amountVnd >= 999_500) {
    const tr = (amountVnd / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${tr}tr`;
  }
  if (amountVnd >= 1_000) {
    return `${Math.round(amountVnd / 1_000)}k`;
  }
  return `${amountVnd}đ`;
}

export function buildWelcomeMessage(userName = 'bạn'): AiChatMessage {
  return {
    id: 'ai-msg-welcome',
    sender: 'assistant',
    text: `Chào ${userName}! Mình là trợ lý AI của bạn. Mình lập kế hoạch, ghi thu chi, thêm hoặc rút tiết kiệm, chỉnh hạn mức, lịch chi và thói quen ngay tại đây. Thay đổi về tiền luôn chờ bạn xác nhận.`,
    timestampLabel: 'Vừa xong',
  };
}

export function filterCurrentWeekTransactions(
  transactions: readonly Transaction[],
  todayIso: string
): Transaction[] {
  const todayDay = parseLocalDate(todayIso);
  if (todayDay === null) {
    return [...transactions];
  }
  const utcDayOfWeek = new Date(todayDay * 86_400_000).getUTCDay();
  const daysSinceMonday = (utcDayOfWeek + 6) % 7;
  const weekStartDay = todayDay - daysSinceMonday;
  const weekEndDay = weekStartDay + 6;

  return transactions.filter((tx) => {
    const txDay = parseLocalDate(tx.date);
    return txDay !== null && txDay >= weekStartDay && txDay <= weekEndDay;
  });
}

export function computeTopCategoryBars(
  transactions: readonly Transaction[],
  limit = 3
): ChatCategoryBar[] {
  const expenses = transactions.filter((tx) => tx.kind !== 'income' && tx.amount > 0);
  if (expenses.length === 0) {
    return [];
  }

  const totals = new Map<CategoryId, number>();
  let grandTotal = 0;

  for (const tx of expenses) {
    totals.set(tx.categoryId, (totals.get(tx.categoryId) ?? 0) + tx.amount);
    grandTotal += tx.amount;
  }

  if (grandTotal <= 0) {
    return [];
  }

  return Array.from(totals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([categoryId, amountVnd]) => {
      const rawShare = amountVnd / grandTotal;
      return {
        categoryId,
        label: CATEGORIES[categoryId]?.name ?? 'Khác',
        amountVnd,
        sharePct: Math.round(rawShare * 100),
        ratio: Math.min(1, Math.max(0.05, rawShare)),
        shortAmount: formatShortVnd(amountVnd),
      };
    });
}

export function buildAiChatReply(
  question: string,
  snapshot: ChatLedgerSnapshot,
  replyId = 'ai-reply-default'
): AiChatMessage {
  const normalized = question.trim().toLowerCase();
  const todayIso = snapshot.todayIso ?? todayInVietnam();
  const isWeeklyQuery = normalized.includes('tuần');
  const scopedTransactions = isWeeklyQuery
    ? filterCurrentWeekTransactions(snapshot.transactions, todayIso)
    : snapshot.transactions;
  const scopedTopBars = computeTopCategoryBars(scopedTransactions, 3);
  const overallTopBars = computeTopCategoryBars(snapshot.transactions, 3);

  if (
    normalized.includes('nhiều nhất') ||
    isWeeklyQuery ||
    normalized.includes('danh mục') ||
    normalized.includes('phân tích')
  ) {
    if (scopedTopBars.length === 0) {
      return {
        id: replyId,
        sender: 'assistant',
        text: isWeeklyQuery
          ? 'Tuần này bạn chưa có khoản chi tiêu nào được ghi nhận để phân tích theo danh mục. Bạn có thể bấm nút + để thêm giao dịch đầu tiên.'
          : 'Hiện chưa có khoản chi tiêu nào được ghi nhận để phân tích theo danh mục. Bạn có thể bấm nút + để thêm giao dịch đầu tiên.',
        timestampLabel: 'Vừa xong',
      };
    }

    const first = scopedTopBars[0];
    const second = scopedTopBars[1];
    const secondNote = second
      ? ` Đứng thứ hai là ${second.label}: ${formatVND(second.amountVnd)}.`
      : '';
    const scopeLabel = isWeeklyQuery ? 'Trong tuần này' : 'Trong sổ chi tiêu gần đây';

    return {
      id: replyId,
      sender: 'assistant',
      text: `${scopeLabel}, bạn chi nhiều nhất cho ${first.label}: ${formatVND(first.amountVnd)} (${first.sharePct}% tổng chi).${secondNote}`,
      timestampLabel: 'Vừa xong',
      breakdown: scopedTopBars,
    };
  }

  if (normalized.includes('hôm nay')) {
    const remainingToday = snapshot.dailyBudgetLimit - snapshot.todaySpentVnd;
    const statusText =
      remainingToday >= 0
        ? `Còn lại ${formatVND(remainingToday)} trong hạn mức ngày (${formatVND(snapshot.dailyBudgetLimit)}).`
        : `Bạn đã vượt hạn mức ngày ${formatVND(Math.abs(remainingToday))}.`;
    return {
      id: replyId,
      sender: 'assistant',
      text: `Hôm nay bạn đã chi ${formatVND(snapshot.todaySpentVnd)}. ${statusText}`,
      timestampLabel: 'Vừa xong',
    };
  }

  if (normalized.includes('ngân sách') || normalized.includes('còn bao nhiêu')) {
    return {
      id: replyId,
      sender: 'assistant',
      text: `Số tiền bạn còn chi được là ${formatVND(snapshot.availableBalance)} và hạn mức chi mỗi ngày là ${formatVND(snapshot.dailyBudgetLimit)}.`,
      timestampLabel: 'Vừa xong',
    };
  }

  if (normalized.includes('tiết kiệm') || normalized.includes('gợi ý') || normalized.includes('heo')) {
    const goalHint = snapshot.onboardingProfile
      ? ` Mục tiêu "${snapshot.onboardingProfile.goal.title}" (${formatVND(snapshot.onboardingProfile.goal.targetVnd)}) đang cần giữ kỷ luật hằng ngày.`
      : '';
    return {
      id: replyId,
      sender: 'assistant',
      text: `Gợi ý cho bạn: giảm 15.000đ–20.000đ mỗi ngày từ nhóm chi tiêu linh hoạt để cộng thêm vào Heo đất.${goalHint}`,
      timestampLabel: 'Vừa xong',
      breakdown: overallTopBars.length > 0 ? overallTopBars : undefined,
    };
  }

  return {
    id: replyId,
    sender: 'assistant',
    text: `Mình chưa hiểu ý này. Bạn còn chi được ${formatVND(snapshot.availableBalance)} và hôm nay đã chi ${formatVND(snapshot.todaySpentVnd)}. Bạn có thể nhờ mình đặt lịch chi, đổi mục tiêu hoặc mở một tính năng, ví dụ “tìm xe giá rẻ”.`,
    timestampLabel: 'Vừa xong',
  };
}
