import { type OnboardingProfile } from '../onboarding/financialOnboarding';
import {
  CATEGORIES,
  CategoryId,
  formatVND,
  Transaction,
} from '../types/transaction';

export interface ChatCategoryBar {
  readonly categoryId: CategoryId;
  readonly label: string;
  readonly amountVnd: number;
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
}

export interface ChatLedgerSnapshot {
  readonly transactions: readonly Transaction[];
  readonly availableBalance: number;
  readonly dailyBudgetLimit: number;
  readonly todaySpentVnd: number;
  readonly onboardingProfile: OnboardingProfile | null;
}

export const QUICK_CHAT_PROMPTS: readonly string[] = [
  'Chi tiêu hôm nay',
  'Còn bao nhiêu ngân sách?',
  'Gợi ý tiết kiệm',
  'Tuần này mình tiêu nhiều nhất vào đâu?',
];

export function formatShortVnd(amountVnd: number): string {
  if (amountVnd >= 1_000_000) {
    const tr = (amountVnd / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${tr}tr`;
  }
  if (amountVnd >= 1_000) {
    return `${Math.round(amountVnd / 1_000)}k`;
  }
  return `${amountVnd}đ`;
}

export function buildWelcomeMessage(userName = 'Minh Anh'): AiChatMessage {
  return {
    id: 'ai-msg-welcome',
    sender: 'assistant',
    text: `Chào ${userName}! Mình có thể giúp bạn xem chi tiêu, nhắc ngân sách hoặc gợi ý tiết kiệm. Bạn cần gì hôm nay?`,
    timestampLabel: '09:41',
  };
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
    .map(([categoryId, amountVnd]) => ({
      categoryId,
      label: CATEGORIES[categoryId]?.name ?? 'Khác',
      amountVnd,
      ratio: Math.min(1, Math.max(0.05, amountVnd / grandTotal)),
      shortAmount: formatShortVnd(amountVnd),
    }));
}

export function buildAiChatReply(
  question: string,
  snapshot: ChatLedgerSnapshot,
  replyId = `ai-reply-${Date.now()}`
): AiChatMessage {
  const normalized = question.trim().toLowerCase();
  const topBars = computeTopCategoryBars(snapshot.transactions, 3);

  if (
    normalized.includes('nhiều nhất') ||
    normalized.includes('tuần') ||
    normalized.includes('danh mục') ||
    normalized.includes('phân tích')
  ) {
    if (topBars.length === 0) {
      return {
        id: replyId,
        sender: 'assistant',
        text: 'Hiện chưa có khoản chi tiêu nào được ghi nhận để phân tích theo danh mục. Bạn có thể bấm nút + để thêm giao dịch đầu tiên.',
        timestampLabel: 'Vừa xong',
      };
    }

    const first = topBars[0];
    const second = topBars[1];
    const sharePct = Math.round(first.ratio * 100);
    const secondNote = second
      ? ` Đứng thứ hai là ${second.label}: ${formatVND(second.amountVnd)}.`
      : '';

    return {
      id: replyId,
      sender: 'assistant',
      text: `Trong sổ chi tiêu gần đây, bạn chi nhiều nhất cho ${first.label}: ${formatVND(first.amountVnd)} (${sharePct}% tổng chi).${secondNote}`,
      timestampLabel: 'Vừa xong',
      breakdown: topBars,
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
      text: `Số dư khả dụng hiện tại là ${formatVND(snapshot.availableBalance)} và hạn mức chi mỗi ngày là ${formatVND(snapshot.dailyBudgetLimit)}.`,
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
      breakdown: topBars.length > 0 ? topBars : undefined,
    };
  }

  return {
    id: replyId,
    sender: 'assistant',
    text: `Mình đã ghi nhận câu hỏi "${question.trim()}". Tổng số dư khả dụng hiện là ${formatVND(snapshot.availableBalance)}, chi hôm nay ${formatVND(snapshot.todaySpentVnd)}. Bạn có thể chọn các gợi ý bên dưới để xem chi tiết hơn.`,
    timestampLabel: 'Vừa xong',
  };
}
