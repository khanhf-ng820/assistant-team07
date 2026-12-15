import { formatVND } from '../types/transaction';

export interface StudentProfileData {
  readonly fullName: string;
  readonly schoolSubtitle: string;
  readonly birthDate: string; // 'DD/MM/YYYY'
  readonly occupation: string;
  readonly monthlyIncomeVnd: number;
  readonly primaryIncomeSource: string;
}

export const DEFAULT_STUDENT_PROFILE: StudentProfileData = {
  fullName: 'Nguyễn Minh Anh',
  schoolSubtitle: 'Sinh viên năm 3 · Đại học Kinh tế',
  birthDate: '12/05/2003',
  occupation: 'Sinh viên · Part-time thu ngân',
  monthlyIncomeVnd: 5_500_000,
  primaryIncomeSource: 'Học bổng + làm thêm',
};

export function deriveProfileInitials(fullName: string): string {
  const words = fullName
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return 'SV';
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  const secondLast = words[words.length - 2];
  const last = words[words.length - 1];
  return `${secondLast[0]}${last[0]}`.toUpperCase();
}

export function isValidVietnameseBirthDate(value: string): boolean {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) {
    return false;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 1950 || year > 2020 || month < 1 || month > 12) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export type StudentProfileValidationResult =
  | { readonly ok: true; readonly profile: StudentProfileData }
  | { readonly ok: false; readonly error: string };

export function validateStudentProfile(draft: {
  fullName: string;
  schoolSubtitle: string;
  birthDate: string;
  occupation: string;
  monthlyIncomeText: string;
  primaryIncomeSource: string;
}): StudentProfileValidationResult {
  const fullName = draft.fullName.trim();
  if (fullName.length < 2) {
    return { ok: false, error: 'Vui lòng nhập họ và tên hợp lệ (ít nhất 2 ký tự).' };
  }

  const birthDate = draft.birthDate.trim();
  if (!isValidVietnameseBirthDate(birthDate)) {
    return { ok: false, error: 'Ngày sinh phải đúng định dạng DD/MM/YYYY (ví dụ: 12/05/2003).' };
  }

  const rawIncome = draft.monthlyIncomeText.trim();
  if (!/^\d[\d.,\s]*$/.test(rawIncome)) {
    return { ok: false, error: 'Thu nhập hàng tháng chỉ được nhập chữ số dương (ví dụ: 5500000).' };
  }
  const digits = rawIncome.replace(/[.,\s]/g, '');
  const monthlyIncomeVnd = digits.length > 0 ? Number(digits) : 0;
  if (!Number.isSafeInteger(monthlyIncomeVnd) || monthlyIncomeVnd <= 0) {
    return { ok: false, error: 'Thu nhập hàng tháng phải lớn hơn 0 VND.' };
  }

  const occupation = draft.occupation.trim();
  if (!occupation) {
    return { ok: false, error: 'Vui lòng nhập công việc hiện tại.' };
  }

  const primaryIncomeSource = draft.primaryIncomeSource.trim();
  if (!primaryIncomeSource) {
    return { ok: false, error: 'Vui lòng nhập nguồn thu chính.' };
  }

  return {
    ok: true,
    profile: {
      fullName,
      schoolSubtitle: draft.schoolSubtitle.trim() || DEFAULT_STUDENT_PROFILE.schoolSubtitle,
      birthDate,
      occupation,
      monthlyIncomeVnd,
      primaryIncomeSource,
    },
  };
}

export function computeGoalProgressPercent(savedVnd: number, targetVnd: number): number {
  if (targetVnd <= 0) {
    return 0;
  }
  const pct = Math.round((Math.max(0, savedVnd) / targetVnd) * 100);
  return Math.max(0, Math.min(100, pct));
}

export function formatGoalProgressLabel(savedVnd: number, targetVnd: number): string {
  const pct = computeGoalProgressPercent(savedVnd, targetVnd);
  const remaining = Math.max(0, targetVnd - Math.max(0, savedVnd));
  if (remaining === 0 && targetVnd > 0) {
    return `${pct}% · Đã hoàn thành`;
  }
  return `${pct}% · còn ${formatVND(remaining)}`;
}
