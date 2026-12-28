import { MAX_DRAFT_AMOUNT_VND } from '../../types/aiDraft';
import { CATEGORIES, type CategoryId } from '../../types/transaction';
import type { NotificationSourceConfig } from './sources';

export const MAX_NOTIFICATION_TEXT_LENGTH = 2000;
const MAX_NOTE_LENGTH = 120;

export interface RawAndroidNotification {
  readonly packageName: string;
  readonly title?: string | null;
  readonly text?: string | null;
  readonly bigText?: string | null;
  readonly postTime: number;
}

export interface ParsedExpenseNotification {
  readonly amount: number;
  readonly category: CategoryId;
  readonly categoryLabel: string;
  readonly note: string;
  readonly normalizedText: string;
}

const OTP_KEYWORDS = [
  'otp',
  'smartotp',
  'smart otp',
  'mã xác thực',
  'ma xac thuc',
  'mã bảo mật',
  'ma bao mat',
  'verification code',
  'không chia sẻ mã',
  'khong chia se ma',
];

const LOGIN_SECURITY_KEYWORDS = [
  'đăng nhập',
  'dang nhap',
  'login',
  'thiết bị mới',
  'thiet bi moi',
  'mật khẩu',
  'mat khau',
  'password',
  'đổi mã pin',
  'doi ma pin',
  'khóa thẻ',
  'khoa the',
  'mở khóa thẻ',
  'mo khoa the',
];

const PROMO_KEYWORDS = [
  'khuyến mãi',
  'khuyen mai',
  'ưu đãi',
  'uu dai',
  'hoàn tiền lên đến',
  'hoan tien len den',
  'voucher',
  'mã giảm giá',
  'ma giam gia',
  'giảm ngay',
  'giam ngay',
  'quà tặng',
  'qua tang',
  'tặng ngay',
  'tang ngay',
  'trúng thưởng',
  'trung thuong',
  'cashback',
  'săn deal',
  'san deal',
  'flash sale',
  'tích điểm',
  'tich diem',
  'giới thiệu bạn',
  'gioi thieu ban',
];

const FAILED_OR_REQUEST_KEYWORDS = [
  'thất bại',
  'that bai',
  'không thành công',
  'khong thanh cong',
  'bị từ chối',
  'bi tu choi',
  'yêu cầu thanh toán',
  'yeu cau thanh toan',
  'đến hạn',
  'den han thanh toan',
  'den han ngay',
];

/** Unaccented "den han" also reads as "to Han", so it only signals a reminder on unsigned amounts. */
const UNSIGNED_ONLY_REQUEST_KEYWORDS = ['den han'];

const INCOME_VERBS = [
  'nhận được',
  'nhan duoc',
  'nhận tiền',
  'nhan tien',
  'được cộng',
  'duoc cong',
  'cộng tiền',
  'cong tien',
  'tiền vào',
  'tien vao',
  'ghi có',
  'ghi co',
  'hoàn tiền thành công',
  'hoan tien thanh cong',
  'hoàn tiền vào ví',
  'hoan tien vao vi',
  'nạp tiền vào ví',
  'nap tien vao vi',
];

const DIRECTIONAL_INCOME_PHRASES = [
  'chuyển đến tài khoản',
  'chuyen den tai khoan',
];

const POSITIVE_AMOUNT_PATTERN =
  /(?:^|[\s:(\[])\+\s*(?:\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()[\]])|(?:^|[\s:(\[])\+\s*\d{1,3}(?:[.,]\d{3})+(?=$|[\s.,;:!?()[\]])/iu;

/** Phrases that mark an unsigned amount as a completed debit rather than an offer. */
const COMPLETED_DEBIT_PHRASES = [
  'đã thanh toán',
  'da thanh toan',
  'vừa thanh toán',
  'vua thanh toan',
  'ghi nợ',
  'ghi no',
  'bị trừ',
  'bi tru',
];

const DEBIT_VERBS = [
  ...COMPLETED_DEBIT_PHRASES,
  'thanh toán',
  'thanh toan',
  'trừ',
  'tru',
  'chuyển tiền',
  'chuyen tien',
  'chuyển khoản',
  'chuyen khoan',
  'rút tiền',
  'rut tien',
  'mua hàng',
  'mua hang',
  'chi tiêu',
  'chi tieu',
  'trả tiền',
  'tra tien',
];

const BALANCE_CLAUSE_PATTERN =
  /(?:số dư(?: hiện tại| ví| khả dụng| cuối| tài khoản)?|so du(?: hien tai| vi| kha dung| cuoi| tai khoan)?|sd)\s*[:-]?\s*[+-]?\s*\d[\d.,]*\s*(?:vn[dđ]|đ|₫|d)?|(?<!biến động |bien dong )(?:số dư|so du)(?:\s+(?:\d{1,2}:\d{2}(?::\d{2})?|[\p{L}\p{N}]+(?!:\d{2}(?::\d{2})?:))){1,4}\s*:\s*[+-]?\s*\d[\d.,]*\s*(?:vn[dđ]|đ|₫|d)?/giu;

const MEMO_CLAUSE_PATTERN = /(?:nội dung|noi dung|nd)\s*:\s*[^.;\n]*/giu;

const MERCHANT_CLAUSE_PATTERN =
  /(?:^|[\s.,;:(])(?:tại|tai)\s+[^.,;\n]*?(?=$|[.,;\n]|\s+(?:để|de|nhận|nhan|với|voi|giảm\s+ngay|giam\s+ngay|hoàn\s+tiền|hoan\s+tien|nhập\s+mã|nhap\s+ma|voucher|mã\s+giảm\s+giá|ma\s+giam\s+gia|khuyến\s+mãi|khuyen\s+mai|ưu\s+đãi|uu\s+dai|tặng\s+ngay|tang\s+ngay|cashback|săn\s+deal|san\s+deal|flash\s+sale|trúng\s+thưởng|trung\s+thuong|tích\s+điểm|tich\s+diem|giới\s+thiệu\s+bạn|gioi\s+thieu\s+ban)(?![\p{L}\p{N}]))/giu;

const UNSUPPORTED_CURRENCY_TOKENS =
  '(?:usd|eur|gbp|jpy|krw|sgd|aud|cad|chf|cny|rmb|thb|hkd|twd|myr|idr|php|inr|[$€£¥₩฿])';

const UNSUPPORTED_CURRENCY_SUFFIX_PATTERN = new RegExp(
  `^\\s*${UNSUPPORTED_CURRENCY_TOKENS}(?=$|[\\s.,;:!?()[\\]])`,
  'iu'
);

const UNSUPPORTED_CURRENCY_PRECEDING_PATTERN = new RegExp(
  `(?:^|[\\s:(\\[,;])${UNSUPPORTED_CURRENCY_TOKENS}[\\s:(\\[,;]*$`,
  'iu'
);

const AMOUNT_PATTERN =
  /(?:^|[\s:(\[,;])([+\-−])?(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()[\]])|(?:^|[\s:(\[,;])([+\-−])(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)(?=$|[\s.,;:!?()[\]])|(?<=\bgd\s*:)\s+([-−])\s+(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()[\]])/giu;

const NOTE_MARKER_PATTERN =
  /(?:nội dung|noi dung|nd)\s*:\s*([^.;\n]+)|(?:ref\s+[a-z0-9-]+\s+[-:]?\s*)([^.;\n]+)|(?:^|[\s.,;:(])(?:tại|tai|cho|đến|den)\s+([^.;\n]+)/iu;

const TRAILING_NOISE_PATTERN =
  /\s*(?:số dư|so du|\bsd\b|vào lúc|vao luc|lúc|luc\s+\d|thời gian|thoi gian|\bngày\b|\bngay\b).*$/iu;

function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += value[i];
    } else {
      out += ' ';
    }
  }
  return out;
}

function cleanAlreadyBoundedText(value: string): string {
  return stripControlChars(value).replace(/\s+/g, ' ').trim();
}

function cleanDisplayText(value: string): string {
  return cleanAlreadyBoundedText(value.slice(0, MAX_NOTIFICATION_TEXT_LENGTH));
}

const KEYWORD_REGEX_CACHE = new Map<string, RegExp>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsKeyword(text: string, keyword: string): boolean {
  let regex = KEYWORD_REGEX_CACHE.get(keyword);
  if (!regex) {
    regex = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(keyword)}(?![\\p{L}\\p{N}])`, 'u');
    KEYWORD_REGEX_CACHE.set(keyword, regex);
  }
  return regex.test(text);
}

function normalizeBoundedText(value: string): string {
  return cleanAlreadyBoundedText(value).toLowerCase();
}

function containsAnyKeyword(text: string, keywords: readonly string[]): boolean {
  return keywords.some((kw) => containsKeyword(text, kw));
}

/** Bounds untrusted input to linear time, collapses whitespace, trims, and lowercases. */
export function normalizeNotificationText(value: string): string {
  return cleanDisplayText(value).toLowerCase();
}

function selectNotificationBody(payload: RawAndroidNotification): string {
  const bigText = payload.bigText?.trim() ?? '';
  if (bigText.length > 0) return bigText;
  return payload.text?.trim() ?? '';
}

function parseIntegerVnd(rawDigits: string): number | null {
  const digitsOnly = rawDigits.replace(/[.,]/g, '');
  if (!/^\d+$/.test(digitsOnly)) return null;
  const amount = Number(digitsOnly);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_DRAFT_AMOUNT_VND) {
    return null;
  }
  return amount;
}

function extractAmount(strippedText: string): { amount: number; hasNegativeSign: boolean } | null {
  AMOUNT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AMOUNT_PATTERN.exec(strippedText)) !== null) {
    const full = match[0];
    const sign = match[1] ?? match[3] ?? match[5] ?? '';
    const rawNumber = match[2] ?? match[4] ?? match[6] ?? '';
    const hasCurrency = match[2] !== undefined || match[5] !== undefined;
    const hasNegativeSign = sign === '-' || sign === '−';
    if (!hasCurrency && !hasNegativeSign) continue;
    if (!hasCurrency) {
      const signOffset = full.search(/[+\-−]/);
      const preceding = strippedText.slice(0, match.index + (signOffset >= 0 ? signOffset : 0));
      const trailing = strippedText.slice(match.index + full.length);
      if (
        UNSUPPORTED_CURRENCY_PRECEDING_PATTERN.test(preceding) ||
        UNSUPPORTED_CURRENCY_SUFFIX_PATTERN.test(trailing)
      ) {
        continue;
      }
    }
    const amount = parseIntegerVnd(rawNumber);
    if (amount !== null) {
      return { amount, hasNegativeSign };
    }
  }
  return null;
}

function extractNote(rawBody: string, rawTitle: string, source: NotificationSourceConfig): string {
  const withoutBalance = rawBody.replace(BALANCE_CLAUSE_PATTERN, ' ');
  const markerMatch = NOTE_MARKER_PATTERN.exec(withoutBalance);
  const candidate = markerMatch?.[1] ?? markerMatch?.[2] ?? markerMatch?.[3] ?? '';
  const cleanedCandidate = cleanDisplayText(candidate.replace(TRAILING_NOISE_PATTERN, ''))
    .replace(/^[-:,\s]+|[-:.,\s]+$/g, '')
    .slice(0, MAX_NOTE_LENGTH)
    .trim();
  if (cleanedCandidate.length > 0) return cleanedCandidate;

  const fallback = cleanDisplayText(
    (withoutBalance || rawTitle).replace(TRAILING_NOISE_PATTERN, '')
  )
    .slice(0, MAX_NOTE_LENGTH)
    .trim();
  return fallback.length > 0 ? fallback : source.displayName;
}

const CATEGORY_RULES: readonly { readonly category: CategoryId; readonly keywords: readonly string[] }[] = [
  {
    category: 'food',
    keywords: [
      'grabfood',
      'shopeefood',
      'befood',
      'baemin',
      'highlands',
      'phuc long',
      'phúc long',
      'starbucks',
      'katinat',
      'the coffee house',
      'coffee',
      'cà phê',
      'ca phe',
      'trà sữa',
      'tra sua',
      'cơm',
      'com tam',
      'bánh mì',
      'banh mi',
      'phở',
      'bún',
      'quán ăn',
      'quan an',
      'nhà hàng',
      'nha hang',
      'kfc',
      'lotteria',
      'jollibee',
      'circle k',
      'ministop',
      'gs25',
      'familymart',
      '7-eleven',
      'canteen',
    ],
  },
  {
    category: 'transport',
    keywords: [
      'grabbike',
      'grabcar',
      'grab',
      'xanh sm',
      'xanhsm',
      'be bike',
      'be car',
      'gojek',
      'uber',
      'taxi',
      'vinasun',
      'mai linh',
      'petrolimex',
      'xăng',
      'xang dau',
      'vé xe',
      've xe',
      'metro',
      'bus',
      'xe buýt',
      'gửi xe',
      'gui xe',
    ],
  },
  {
    category: 'shopping',
    keywords: [
      'shopeepay',
      'shopee',
      'lazada',
      'tiki',
      'tiktok shop',
      'uniqlo',
      'zara',
      'hasaki',
      'guardian',
      'coopmart',
      'winmart',
      'bach hoa xanh',
      'bách hóa xanh',
      'aeon',
      'lottemart',
      'mua sắm',
      'mua sam',
    ],
  },
  {
    category: 'bills',
    keywords: [
      'evn',
      'evnhcmc',
      'evnhanoi',
      'evnspc',
      'evncpc',
      'evnnpc',
      'tiền điện',
      'tien dien',
      'tiền nước',
      'tien nuoc',
      'internet',
      'fpt telecom',
      'vnpt',
      'viettel',
      'mobifone',
      'vinaphone',
      'phòng trọ',
      'phong tro',
      'tiền nhà',
      'tien nha',
      'hóa đơn',
      'hoa don',
      'điện thoại',
      'dien thoai',
    ],
  },
  {
    category: 'education',
    keywords: [
      'fahasa',
      'nhà sách',
      'nha sach',
      'học phí',
      'hoc phi',
      'giáo trình',
      'giao trinh',
      'coursera',
      'udemy',
      'ielts',
      'toeic',
      'khóa học',
      'khoa hoc',
      'trường đại học',
      'dai hoc',
      'in ấn',
      'photocopy',
    ],
  },
  {
    category: 'entertainment',
    keywords: [
      'cgv',
      'lotte cinema',
      'galaxy cinema',
      'bhd star',
      'netflix',
      'spotify',
      'youtube',
      'steam',
      'karaoke',
      'rạp phim',
      'rap phim',
      'game',
      'concert',
      'vé xem phim',
    ],
  },
];

/** Deterministic keyword-to-category heuristic with `Khác` fallback. */
export function classifyExpenseCategory(text: string): {
  category: CategoryId;
  categoryLabel: string;
} {
  const normalized = normalizeNotificationText(text);
  if (normalized) {
    for (const rule of CATEGORY_RULES) {
      if (containsAnyKeyword(normalized, rule.keywords)) {
        return {
          category: rule.category,
          categoryLabel: CATEGORIES[rule.category].name,
        };
      }
    }
  }
  return { category: 'other', categoryLabel: CATEGORIES.other.name };
}

export function parseExpenseNotification(
  payload: RawAndroidNotification,
  source: NotificationSourceConfig
): ParsedExpenseNotification | null {
  const rawTitle = cleanDisplayText(payload.title ?? '');
  const rawBody = cleanDisplayText(selectNotificationBody(payload));
  const combinedRaw = [rawTitle, rawBody].filter((part) => part.length > 0).join(' ');
  if (!combinedRaw) return null;

  const normalizedText = normalizeBoundedText(combinedRaw);
  if (
    containsAnyKeyword(normalizedText, OTP_KEYWORDS) ||
    containsAnyKeyword(normalizedText, LOGIN_SECURITY_KEYWORDS)
  ) {
    return null;
  }

  const strippedRaw = combinedRaw.replace(BALANCE_CLAUSE_PATTERN, ' ');
  const strippedNormalized = normalizeBoundedText(strippedRaw);
  if (POSITIVE_AMOUNT_PATTERN.test(strippedRaw)) {
    return null;
  }

  const extracted = extractAmount(strippedRaw);
  if (!extracted) return null;

  const memoStrippedRaw = strippedRaw.replace(MEMO_CLAUSE_PATTERN, ' ');
  const memoStrippedNormalized = normalizeBoundedText(memoStrippedRaw);
  if (
    containsAnyKeyword(memoStrippedNormalized, INCOME_VERBS) ||
    (!extracted.hasNegativeSign &&
      containsAnyKeyword(memoStrippedNormalized, DIRECTIONAL_INCOME_PHRASES))
  ) {
    return null;
  }

  if (
    containsAnyKeyword(memoStrippedNormalized, FAILED_OR_REQUEST_KEYWORDS) ||
    (!extracted.hasNegativeSign &&
      containsAnyKeyword(memoStrippedNormalized, UNSIGNED_ONLY_REQUEST_KEYWORDS))
  ) {
    return null;
  }

  const hasDebitVerb = containsAnyKeyword(strippedNormalized, DEBIT_VERBS);
  if (!extracted.hasNegativeSign && !hasDebitVerb) {
    return null;
  }

  const promoSource =
    extracted.hasNegativeSign ||
    containsAnyKeyword(memoStrippedNormalized, COMPLETED_DEBIT_PHRASES)
      ? memoStrippedRaw.replace(MERCHANT_CLAUSE_PATTERN, ' ')
      : memoStrippedRaw;
  const promoCheckText = normalizeBoundedText(promoSource);
  if (containsAnyKeyword(promoCheckText, PROMO_KEYWORDS)) {
    return null;
  }

  const note = extractNote(rawBody, rawTitle, source);
  const { category, categoryLabel } = classifyExpenseCategory(`${combinedRaw} ${note}`);

  return {
    amount: extracted.amount,
    category,
    categoryLabel,
    note,
    normalizedText: strippedNormalized,
  };
}
