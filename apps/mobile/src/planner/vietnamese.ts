import { addDays, parseLocalDate } from '../savings/goal';
import type { CategoryId } from '../types/transaction';
import { ALL_WEEKDAYS, type PartOfDay, type Weekday } from './types';

export interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * Lower-cases and removes diacritics one character at a time, so an index in the folded text is
 * the same index in the NFC original. Input typed without accents is understood too.
 */
export function foldVietnamese(text: string): string {
  return Array.from(text.normalize('NFC'))
    .map((char) => {
      if (char.length > 1) return ' '.repeat(char.length);
      const base = char.toLowerCase().normalize('NFD')[0];
      return base === 'đ' ? 'd' : base;
    })
    .join('');
}

const UNITS: Record<string, number> = {
  k: 1_000, nghin: 1_000, ngan: 1_000, tr: 1_000_000, trieu: 1_000_000, cu: 1_000_000,
};
const DIGIT_WORDS: Record<string, number> = {
  khong: 0, linh: 0, le: 0, mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6,
  bay: 7, tam: 8, chin: 9,
};
const WORD = 'khong|linh|le|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|muoi|chuc|tram|ruoi';

const DIGIT_AMOUNT =
  /(?<![\d/.,])(\d+(?:[.,]\d+)*)\s*(k|nghin|ngan|trieu|tr|cu)(?![a-z])(?:\s*(ruoi)(?![a-z])|\s*(\d{1,3})\s*(k|nghin|ngan)(?![a-z])|(\d{1,3})(?![\d]))?|(?<![\d/.,a-z])(\d{1,3}(?:[.,]\d{3})+|\d{4,12})(?![\d/]|[.,]\d)/g;
const COMPACT_AMOUNT = /(?<![\d/.,])(\d+)(k|tr)(\d{1,3})(?!\d)/g;
const WORD_AMOUNT = new RegExp(
  `(?<![a-z])((?:(?:${WORD})\\s+)+)(nghin|ngan|trieu|cu)(?![a-z])(?:\\s+(ruoi)(?![a-z]))?`,
  'g'
);

function readNumberWords(words: string): number | null {
  let total = 0;
  let pending = 0;
  let sawAny = false;
  for (const word of words.trim().split(/\s+/)) {
    if (word === 'muoi' || word === 'chuc') {
      total += (pending || 1) * 10;
      pending = 0;
    } else if (word === 'tram') {
      total += (pending || 1) * 100;
      pending = 0;
    } else if (word === 'ruoi') {
      total += total >= 100 ? 50 : 5;
    } else {
      total += pending;
      pending = DIGIT_WORDS[word];
    }
    sawAny = true;
  }
  const value = total + pending;
  return sawAny && value > 0 ? value : null;
}

export interface AmountMatch extends Span {
  readonly value: number;
}

/** Finds the first VND amount: "6k", "2k5", "1tr2", "35.000đ", "hai mươi nghìn", "1 triệu rưỡi". */
export function findAmount(folded: string): AmountMatch | null {
  const found: AmountMatch[] = [];
  const withCurrency = (end: number) => {
    const currency = /^\s*(?:dong|vnd|d)(?![a-z])/.exec(folded.slice(end));
    return currency ? end + currency[0].length : end;
  };
  for (const match of folded.matchAll(COMPACT_AMOUNT)) {
    const unit = UNITS[match[2]];
    const value = Number(match[1]) * unit + Number(match[3]) * (unit / 10 ** match[3].length);
    found.push({ value, start: match.index, end: withCurrency(match.index + match[0].length) });
  }
  for (const match of folded.matchAll(DIGIT_AMOUNT)) {
    const start = match.index;
    let value: number;
    if (match[2]) {
      const unit = UNITS[match[2]];
      const grouped = /^\d{1,3}(?:[.,]\d{3})+$/.test(match[1]);
      value = Number(grouped ? match[1].replace(/[.,]/g, '') : match[1].replace(',', '.')) * unit;
      if (match[3]) value += unit / 2;
      if (match[4]) value += Number(match[4]) * 1_000;
    } else {
      value = Number(match[7].replace(/[.,]/g, ''));
      // Bare years are dates, not money.
      if (/^20\d\d$/.test(match[7])) continue;
    }
    found.push({ value, start, end: withCurrency(start + match[0].length) });
  }
  for (const match of folded.matchAll(WORD_AMOUNT)) {
    const count = readNumberWords(match[1]);
    if (count === null) continue;
    const unit = UNITS[match[2]];
    found.push({
      value: count * unit + (match[3] ? unit / 2 : 0),
      start: match.index,
      end: withCurrency(match.index + match[0].length),
    });
  }
  const valid = found.filter(({ value }) => Number.isSafeInteger(value) && value > 0);
  valid.sort((a, b) => a.start - b.start || b.end - a.end);
  return valid[0] ?? null;
}

const WEEKDAY_WORDS: Record<string, Weekday> = {
  '2': 1, hai: 1, '3': 2, ba: 2, '4': 3, tu: 3, '5': 4, nam: 4, '6': 5, sau: 5, '7': 6, bay: 6,
};
const DAY = '(?:thu\\s*([2-7]|hai|ba|tu|nam|sau|bay)|t([2-7])|(chu nhat|cn))';
const NOT_MONEY = '(?![a-z\\d]|\\s*(?:k|tr|trieu|nghin|ngan)(?![a-z]))';

function toWeekday(match: RegExpMatchArray, offset: number): Weekday {
  if (match[offset + 2]) return 0;
  return WEEKDAY_WORDS[match[offset] ?? match[offset + 1]];
}

export interface WeekdayMatch {
  readonly weekdays: readonly Weekday[];
  readonly spans: readonly Span[];
  /** "mỗi ngày", "thứ 3 nào cũng", "hằng tuần": the entry repeats. */
  readonly recurring: boolean;
}

export function sortWeekdays(days: Iterable<Weekday>): Weekday[] {
  const wanted = new Set(days);
  return ALL_WEEKDAYS.filter((day) => wanted.has(day));
}

export function findWeekdays(original: string, folded: string): WeekdayMatch {
  const spans: Span[] = [];
  const days = new Set<Weekday>();
  const push = (match: RegExpMatchArray) =>
    spans.push({ start: match.index!, end: match.index! + match[0].length });

  const daily = [...folded.matchAll(
    /(?<![a-z])(?:(?:moi|hang|hang|cac) ngay|ngay nao(?: \S+)? cung|moi (?:buoi )?(?:sang|trua|chieu|toi)(?!\s*(?:thu\s*[2-7hbtns]|t[2-7]|chu nhat|cn))|(?:sang|trua|chieu|toi) nao(?: \S+)? cung)(?![a-z])/g
  )];
  const weekly = [...folded.matchAll(/(?<![a-z])(?:hang tuan|moi tuan|cac tuan)(?![a-z])/g)];
  const workdays = [...folded.matchAll(/(?<![a-z])(?:ngay thuong|ngay trong tuan|ngay di (?:hoc|lam))(?![a-z])/g)];
  const weekend = [...folded.matchAll(/(?<![a-z])(?:cuoi tuan)(?![a-z])/g)];

  let rest = folded;
  const range = new RegExp(`(?<![a-z])${DAY}\\s*(?:den|toi|-)\\s*${DAY}${NOT_MONEY}`, 'g');
  for (const match of folded.matchAll(range)) {
    const from = ALL_WEEKDAYS.indexOf(toWeekday(match, 1));
    const to = ALL_WEEKDAYS.indexOf(toWeekday(match, 4));
    if (from <= to) {
      ALL_WEEKDAYS.slice(from, to + 1).forEach((day) => days.add(day));
      push(match);
      rest = rest.slice(0, match.index) + ' '.repeat(match[0].length) + rest.slice(match.index + match[0].length);
    }
  }
  for (const match of rest.matchAll(new RegExp(`(?<![a-z])${DAY}${NOT_MONEY}`, 'g'))) {
    // "thu 5tr" is income ("thu"), only "thứ 5" is a weekday when the text carries accents.
    const written = original.slice(match.index, match.index + 3).toLowerCase();
    if (written === 'thu' && original.toLowerCase() !== folded) continue;
    days.add(toWeekday(match, 1));
    push(match);
  }
  const named = days.size > 0;
  workdays.forEach((match) => { push(match); [1, 2, 3, 4, 5].forEach((day) => days.add(day as Weekday)); });
  weekend.forEach((match) => { push(match); [6, 0].forEach((day) => days.add(day as Weekday)); });
  weekly.forEach(push);
  daily.forEach(push);
  if (daily.length > 0 && days.size === 0) ALL_WEEKDAYS.forEach((day) => days.add(day));

  const recurring =
    daily.length > 0 || weekly.length > 0 || workdays.length > 0 || days.size > 1 ||
    (named || weekend.length > 0) &&
      /(?<![a-z])(?:moi|nao(?: \S+)? cung|hang|cac|thuong|luon)(?![a-z])/.test(folded);
  return { weekdays: sortWeekdays(days), spans, recurring };
}

export function findPartOfDay(folded: string): (Span & { value: PartOfDay }) | null {
  const match = /(?<![a-z])(?:buoi )?(sang|trua|chieu|toi)(?= (?:thu|t[2-7]|chu nhat|cn|nay|mai|nao|som)|\s*$|,)|(?<![a-z])(?:moi|buoi|an) (sang|trua|chieu|toi)(?![a-z])/.exec(folded);
  if (!match) return null;
  const word = match[1] ?? match[2];
  const value = ({ sang: 'morning', trua: 'noon', chieu: 'afternoon', toi: 'evening' } as const)[
    word as 'sang' | 'trua' | 'chieu' | 'toi'
  ];
  const wordStart = match.index + match[0].lastIndexOf(word);
  return { value, start: match[0].startsWith('an ') ? wordStart + word.length : match.index, end: wordStart + word.length };
}

const COUNT: Record<string, number> = {
  mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10,
};

export interface DateRangeMatch {
  readonly startDate: string;
  readonly endDate: string;
  readonly spans: readonly Span[];
  /** The text names a stretch of several days ("3 tuần tới"), not one day. */
  readonly isRange: boolean;
}

export function weekdayOf(date: string): Weekday {
  const day = parseLocalDate(date);
  if (day === null) throw new Error(`Invalid date: ${date}`);
  return new Date(day * 86_400_000).getUTCDay() as Weekday;
}

function endOfMonth(date: string, offset = 0): string {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month + offset, 0)).toISOString().slice(0, 10);
}

function readExplicitDate(dayText: string, monthText: string | undefined, yearText: string | undefined, today: string): string | null {
  const [year, month] = today.split('-').map(Number);
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = Number(dayText);
  if (yearText) {
    const iso = `${yearText.length === 2 ? `20${yearText}` : yearText}-${pad(Number(monthText))}-${pad(day)}`;
    return parseLocalDate(iso) === null ? null : iso;
  }
  // Without a year (or month) take the next such date, so "ngày 5" said on the 22nd is next month.
  for (let step = 0; step < 13; step += 1) {
    const candidate = monthText
      ? `${year + step}-${pad(Number(monthText))}-${pad(day)}`
      : new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 8) + pad(day);
    if (parseLocalDate(candidate) !== null && candidate >= today) return candidate;
  }
  return null;
}

/** Understands "3 tuần tới", "tháng sau", "ngày mai", "thứ 7 này", "25/12", "đến ngày 30/1". */
export function findDateRange(
  folded: string,
  today: string,
  weekdays: readonly Weekday[]
): DateRangeMatch | null {
  const spanOf = (match: RegExpMatchArray): Span => ({ start: match.index!, end: match.index! + match[0].length });
  // "Từ mai", "từ hôm nay": where a longer range starts. Without it, a range starts tomorrow.
  const from = /(?<![a-z])(?:bat dau )?tu (?:(?:ngay |sang )?mai|(hom nay|bay gio))(?![a-z])/.exec(folded);
  const start = addDays(today, from?.[1] ? 0 : 1);
  const withFrom = (match: RegExpMatchArray) => (from ? [spanOf(match), spanOf(from)] : [spanOf(match)]);
  const until = /(?<![a-z])(?:den|toi|cho den|cho toi)\s+(?:het\s+)?(?:ngay\s+)?(\d{1,2})(?:\s*(?:\/|-|thang)\s*(\d{1,2}))(?:\s*(?:\/|-|nam)\s*(\d{4}|\d{2}))?(?!\d)/.exec(folded);
  if (until) {
    const endDate = readExplicitDate(until[1], until[2], until[3], today);
    if (endDate) return { startDate: start, endDate, spans: withFrom(until), isRange: true };
  }
  const duration = /(?<![a-z\d])(?<!(?:thu|ngay) )(?:trong )?(?:vong )?(\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s*(ngay|tuan|thang)(?:\s*(toi|nua|sau|tiep theo|lien tiep|lien tuc))?(?![a-z])/.exec(folded);
  if (duration && (duration[3] || /^trong/.test(duration[0]))) {
    const count = COUNT[duration[1]] ?? Number(duration[1]);
    if (count > 0) {
      const days = count * ({ ngay: 1, tuan: 7, thang: 30 } as const)[duration[2] as 'ngay' | 'tuan' | 'thang'];
      return { startDate: start, endDate: addDays(start, days - 1), spans: withFrom(duration), isRange: true };
    }
  }
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  const nextWeek = /(?<![a-z])(?:tuan (?:sau|toi))(?![a-z])/.exec(folded);
  if (nextWeek) {
    if (weekdays.length === 1) {
      const date = addDays(monday, 7 + ((weekdays[0] + 6) % 7));
      return { startDate: date, endDate: date, spans: [spanOf(nextWeek)], isRange: false };
    }
    return { startDate: addDays(monday, 7), endDate: addDays(monday, 13), spans: [spanOf(nextWeek)], isRange: true };
  }
  const nextMonth = /(?<![a-z])(?:thang (?:sau|toi))(?![a-z])/.exec(folded);
  if (nextMonth) {
    return { startDate: addDays(endOfMonth(today), 1), endDate: endOfMonth(today, 1), spans: [spanOf(nextMonth)], isRange: true };
  }
  const restOfMonth = /(?<![a-z])(?:den )?(?:het|cuoi) thang(?: nay)?(?![a-z])/.exec(folded);
  if (restOfMonth) {
    return { startDate: start, endDate: endOfMonth(today), spans: withFrom(restOfMonth), isRange: true };
  }
  const explicit =
    /(?<![a-z\d/])(?:(?:vao )?ngay\s+)?(\d{1,2})\s*(?:\/|thang)\s*(\d{1,2})(?:\s*(?:\/|nam)\s*(\d{4}))?(?![\d/])/.exec(folded) ??
    /(?<![a-z])(?:vao )?ngay\s+(\d{1,2})(?![\d/]|\s*(?:k|tr|nghin|ngan|trieu)(?![a-z]))/.exec(folded);
  if (explicit) {
    const date = readExplicitDate(explicit[1], explicit[2], explicit[3], today);
    if (date) return { startDate: date, endDate: date, spans: [spanOf(explicit)], isRange: false };
  }
  const relative = /(?<![a-z])(ngay mai|sang mai|trua mai|chieu mai|toi mai|mai|ngay mot|ngay kia|hom nay|sang nay|trua nay|chieu nay|toi nay|hom qua|toi qua)(?![a-z])/.exec(folded);
  if (relative) {
    const offset = /qua$/.test(relative[1]) ? -1 : /nay$/.test(relative[1]) ? 0 : /mot$|kia$/.test(relative[1]) ? 2 : 1;
    const date = addDays(today, offset);
    return { startDate: date, endDate: date, spans: [spanOf(relative)], isRange: false };
  }
  if (weekdays.length === 1) {
    const ahead = (weekdays[0] - weekdayOf(today) + 7) % 7;
    const date = addDays(today, ahead);
    const marker = /(?<![a-z])(?:tuan nay|nay)(?![a-z])/.exec(folded);
    return { startDate: date, endDate: date, spans: marker ? [spanOf(marker)] : [], isRange: false };
  }
  return null;
}

const CATEGORY_KEYWORDS: readonly (readonly [CategoryId, RegExp])[] = [
  ['transport', /(?<![a-z])(xe|bus|buyt|grab|xang|gui xe|ve tau|metro|taxi|di lai|be bike|xanh sm)(?![a-z])/],
  ['food', /(?<![a-z])(an|com|pho|bun|banh|tra sua|ca phe|cafe|coffee|uong|nuoc|do an|sua|chao|mi|lau|nhau|di cho|sieu thi)(?![a-z])/],
  ['bills', /(?<![a-z])(tien dien|dien nuoc|tien nuoc|internet|wifi|dien thoai|tien tro|tien nha|thue nha|hoa don|4g|netflix|spotify)(?![a-z])/],
  ['education', /(?<![a-z])(hoc phi|sach|hoc|khoa hoc|tai lieu|photo|in bai|but|vo)(?![a-z])/],
  ['entertainment', /(?<![a-z])(phim|choi|game|karaoke|du lich|ca nhac|concert|da banh|cau long|gym)(?![a-z])/],
  ['shopping', /(?<![a-z])(mua|ao|quan|giay|shopee|lazada|my pham|tui)(?![a-z])/],
];

export function inferCategory(text: string): CategoryId {
  const folded = foldVietnamese(text);
  // Rent and power bills contain words such as "nước", so they are checked before food.
  const bills = CATEGORY_KEYWORDS[2];
  if (bills[1].test(folded)) return bills[0];
  return CATEGORY_KEYWORDS.find(([, pattern]) => pattern.test(folded))?.[0] ?? 'other';
}

const FILLER = new Set(
  ('toi minh em to tui ban phai ton mat tra het tien cho moi la nhe nha giup hay dat ghi lich them tao ' +
    'truoc se can chi tieu khoan vao luc thoi quen voi gia khoang nao cung thuong hay deu nhung ko khong ' +
    'va thi luon muon len ke hoach vua moi da duoc a oi roi nua ngay tu bat dau nho luu lai mot du kien tuong lai ' +
    'hang tuan hom nay cac trong').split(' ')
);

/** Text left after the recognised spans, without filler words at the edges: "tiền xe bus" -> "Xe bus". */
export function extractTitle(original: string, spans: readonly Span[]): string {
  const text = original.normalize('NFC');
  const masked = Array.from({ length: text.length }, (_, index) =>
    spans.some(({ start, end }) => index >= start && index < end) ? '\u0000' : text[index]
  ).join('');
  const parts = masked
    .split(/[\u0000,;.!?:]+/)
    .map((segment) => {
      const words = segment.trim().split(/\s+/).filter(Boolean);
      // "Du lịch" is a purpose, although "dự" and "lịch" alone are filler.
      const isTravel = () => foldVietnamese(words.slice(0, 2).join(' ')) === 'du lich';
      while (words.length && !isTravel() && FILLER.has(foldVietnamese(words[0]))) words.shift();
      while (words.length && !(words.length === 2 && isTravel()) && FILLER.has(foldVietnamese(words[words.length - 1]))) words.pop();
      return words.join(' ');
    })
    .filter(Boolean);
  const title = parts.join(' ').slice(0, 60).trim();
  return title ? title[0].toUpperCase() + title.slice(1) : '';
}

const WEEKDAY_SHORT: Record<Weekday, string> = { 0: 'CN', 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7' };
export const PART_OF_DAY_LABELS: Record<PartOfDay, string> = {
  morning: 'Sáng', noon: 'Trưa', afternoon: 'Chiều', evening: 'Tối',
};

export function formatWeekdays(weekdays: readonly Weekday[]): string {
  const sorted = sortWeekdays(weekdays);
  if (sorted.length === 7) return 'Hằng ngày';
  if (sorted.join() === '1,2,3,4,5') return 'T2 – T6';
  if (sorted.join() === '6,0') return 'Cuối tuần';
  return sorted.map((day) => WEEKDAY_SHORT[day]).join(', ');
}

export function weekdayShortLabel(day: Weekday): string {
  return WEEKDAY_SHORT[day];
}
