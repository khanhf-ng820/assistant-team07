export const DEFAULT_MAX_VND_INPUT_DIGITS = 9;
export const MAX_VALIDATION_VND_INPUT_DIGITS = 13;

function groupDigitsWithDots(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function hasRoomForTripleZero(digits: string, maxDigits: number): boolean {
  return digits.length > 0 && digits !== '0' && digits.length + 3 <= maxDigits;
}

/** Format an integer amount with dot thousand separators (e.g. -1250000 -> "-1.250.000"). */
export function formatVndDigits(value: number): string {
  const sign = value < 0 ? '-' : '';
  const grouped = groupDigitsWithDots(String(Math.abs(Math.trunc(value))));
  return `${sign}${grouped}`;
}

/** Format integer VND as "1.250.000 ₫" without relying on device Intl data. */
export function formatVnd(value: number): string {
  return `${formatVndDigits(value)} ₫`;
}

/**
 * Strip non-digits, collapse leading zeros to a single "0", and cap length
 * without converting to Number (safe for 13-digit VND validation inputs).
 */
export function sanitizeVndInputDigits(
  raw: string,
  maxDigits: number = DEFAULT_MAX_VND_INPUT_DIGITS
): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+/, '') || '0';
  return normalized.slice(0, maxDigits);
}

/** Format raw VND input text with dot thousand separators ("" stays ""). */
export function formatVndInput(
  raw: string,
  maxDigits: number = DEFAULT_MAX_VND_INPUT_DIGITS
): string {
  const digits = sanitizeVndInputDigits(raw, maxDigits);
  return digits ? groupDigitsWithDots(digits) : '';
}

/** True when appending "000" yields a positive value within maxDigits. */
export function canAppendTripleZero(
  raw: string,
  maxDigits: number = DEFAULT_MAX_VND_INPUT_DIGITS
): boolean {
  return hasRoomForTripleZero(sanitizeVndInputDigits(raw, maxDigits), maxDigits);
}

/** Append "000" to a sanitized VND input string when allowed; otherwise keep formatted value. */
export function appendTripleZero(
  raw: string,
  maxDigits: number = DEFAULT_MAX_VND_INPUT_DIGITS
): string {
  const digits = sanitizeVndInputDigits(raw, maxDigits);
  if (!hasRoomForTripleZero(digits, maxDigits)) {
    return digits ? groupDigitsWithDots(digits) : '';
  }
  return groupDigitsWithDots(`${digits}000`);
}
