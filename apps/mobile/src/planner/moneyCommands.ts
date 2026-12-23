import type { AmountMatch, DateRangeMatch } from './vietnamese';

/** Sentences about the savings jar and about the limit of one day, read on the device. */
export type MoneyAction =
  | { readonly type: 'save_money'; readonly amountVnd: number }
  /** Without a reason the card asks for one; savings never go out without it. */
  | { readonly type: 'withdraw_savings'; readonly amountVnd: number; readonly reason?: string }
  | { readonly type: 'set_day_limit'; readonly date: string; readonly amountVnd: number | null };

export type MoneyCommand = MoneyAction | { readonly type: 'ask'; readonly question: string };

interface Sentence {
  readonly original: string;
  readonly folded: string;
  readonly today: string;
  readonly amount: AmountMatch | null;
  readonly range: DateRangeMatch | null;
  /** "Mỗi ngày", "hằng tuần": about a routine, not about one deposit or one day. */
  readonly recurring: boolean;
}

const has = (folded: string, words: string) => new RegExp(`(?<![a-z])(?:${words})(?![a-z])`).test(folded);

const JAR = 'heo|heo dat|ong heo|con heo|hu tiet kiem|quy tiet kiem|tien tiet kiem|khoan tiet kiem|tiet kiem|tien de danh|de danh';
const INTO_JAR = '(?:vao|cho|vo|qua|sang) (?:con |ong |hu |quy |tien |khoan |phan )*(?:heo|tiet kiem|muc tieu|de danh)';
const FEED_JAR = '(?:dut|nuoi|bo|cho|nhet) (?:tien )?(?:vao )?(?:con |ong )?heo';
const PUT_ASIDE = '(?:de danh|tiet kiem|cat|cat rieng)(?: them| duoc| lai| rieng| ra)?';
const TAKE_OUT = 'rut|dap heo|mo heo|lay (?:tien )?(?:tu |trong |ra |bot )*(?:heo|tiet kiem|quy)|(?:dung|xai|tieu) tien (?:tiet kiem|de danh|trong heo)';
/** Cash from a bank machine is not the savings of this app. */
const BANK = 'atm|ngan hang|the|tai khoan ngan hang|cay rut tien';

const LIMIT = 'han muc|gioi han|muc chi|ngan sach|toi da|khong qua|khong vuot|duoc phep|duoc (?:chi|tieu|xai)(?: tieu)?|cho phep|cho (?:minh |toi |em |tui |phep )?(?:chi|tieu|xai)(?: tieu)?|muon (?:chi|tieu|xai)(?: tieu)?|noi (?:han muc|muc chi)';
/** "Chỉ" (only) is a limit and "chi" (spend) is not, so this one needs the accent. */
const ONLY = /(?<!\p{L})chỉ (?:được |nên |muốn |cho )?(?:mình |tôi |em )?(?:chi|tiêu|xài|dùng)/iu;

const REASON = /(?<!\p{L})(?:để(?! dành)|vì|do|tại|cho việc|lý do(?: là)?|lí do(?: là)?|bởi vì)\s*:?\s+(\S.*)$/iu;

function findReason(original: string): string | undefined {
  const reason = REASON.exec(original)?.[1].replace(/[.!\s]+$/, '').trim().slice(0, 200);
  return reason && reason.length >= 3 ? reason[0].toUpperCase() + reason.slice(1) : undefined;
}

export function readMoneyCommand({ original, folded, today, amount, range, recurring }: Sentence): MoneyCommand | null {
  // Out of the jar first: "rút tiết kiệm" also names the jar.
  if (has(folded, TAKE_OUT) && !has(folded, BANK) && !has(folded, 'rut kinh nghiem|rut gon')) {
    if (!amount) return { type: 'ask', question: 'Bạn muốn rút bao nhiêu từ tiền tiết kiệm? Ví dụ: 200k.' };
    const reason = findReason(original);
    return { type: 'withdraw_savings', amountVnd: amount.value, ...(reason ? { reason } : {}) };
  }

  // One day: "riêng hôm nay", "ngày mai". "Mỗi ngày" is the usual limit and is read elsewhere.
  const isOneDay = range !== null && !range.isRange && range.startDate >= today && !recurring;
  if (isOneDay && (has(folded, LIMIT) || ONLY.test(original))) {
    if (!amount) {
      return has(folded, 'bo|xoa|huy|tat|tro lai|tro ve|nhu cu')
        ? { type: 'set_day_limit', date: range.startDate, amountVnd: null }
        : null;
    }
    return { type: 'set_day_limit', date: range.startDate, amountVnd: amount.value };
  }

  if (recurring || (range && range.startDate > today)) return null;
  const isDeposit =
    has(folded, FEED_JAR) ||
    (has(folded, INTO_JAR) && has(folded, 'them|cong|bo|cat|nap|gui|dut|trich|chuyen|gop|de|dua|tiet kiem')) ||
    (has(folded, PUT_ASIDE) && !has(folded, 'muc tieu|de mua|de di|cho den|truoc'));
  if (!isDeposit) return null;
  if (amount) return { type: 'save_money', amountVnd: amount.value };
  return has(folded, JAR) && has(folded, `${FEED_JAR}|them|nap|gop|bo them`)
    ? { type: 'ask', question: 'Bạn muốn thêm bao nhiêu vào tiền tiết kiệm? Ví dụ: 50k.' }
    : null;
}
