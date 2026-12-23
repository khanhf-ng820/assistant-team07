import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { formatVndDigits } from '../../format';
import { type FixedItem, nextFixedDate, SALARY_TITLE } from '../../planner/fixedItems';
import { usePlanner } from '../../planner/PlannerContext';
import { inferCategory } from '../../planner/vietnamese';
import { parseVnd } from '../../savings/goal';
import { radius, typography } from '../../theme';
import { type CategoryId, formatShortDate, formatVND, type TransactionKind } from '../../types/transaction';
import { AppIcon, CATEGORY_ICONS } from '../AppIcon';
import { AmountField, CategoryField, Field, FormSheet, TitleField } from '../planner/PlannerForm';
import { useSubmit } from '../planner/useSubmit';
import { PressableScale } from '../PressableScale';

const MONTH_DAYS = Array.from({ length: 31 }, (_, index) => index + 1);

/** Day of the month, 1 to 31. */
export function MonthDayField({ label, value, onChange }: { label: string; value: number; onChange: (day: number) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Field label={label}>
      <View style={styles.days}>
        {MONTH_DAYS.map((day) => {
          const selected = day === value;
          return (
            <PressableScale
              key={day} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={`Ngày ${day} hằng tháng`}
              onPress={() => onChange(day)} style={[styles.day, selected && styles.dayOn]} testID={`month-day-${day}`}
            >
              <Text style={[styles.dayText, selected && styles.dayTextOn]}>{day}</Text>
            </PressableScale>
          );
        })}
      </View>
      {value > 28 ? <Text style={styles.hint}>Tháng không có ngày {value} thì tính vào ngày cuối tháng.</Text> : null}
    </Field>
  );
}

/** Mount with a `key` per item so the form always starts from the one being edited. */
export function FixedItemSheet({ kind, item, onClose, onSaved }: {
  kind: TransactionKind; item?: FixedItem; onClose: () => void; onSaved: (message: string) => void;
}) {
  const planner = usePlanner();
  const isSalary = kind === 'income';
  const [title, setTitle] = useState(item?.title ?? (isSalary ? SALARY_TITLE : ''));
  const [amount, setAmount] = useState(item ? formatVndDigits(item.amountVnd) : '');
  const [monthDay, setMonthDay] = useState(item?.monthDay ?? 5);
  const [categoryId, setCategoryId] = useState<CategoryId | null>(item?.categoryId ?? null);
  const inferred = inferCategory(title);
  const category = categoryId ?? (inferred === 'other' ? 'bills' : inferred);
  const { busy, error, setError, submit } = useSubmit(() => {
    onSaved(isSalary ? `Đã đặt ngày nhận lương là ngày ${monthDay}` : `Đã lưu “${title.trim()}”`);
    onClose();
  });
  const save = () => {
    const amountVnd = parseVnd(amount);
    if (amountVnd === null) return setError('Nhập số tiền lớn hơn 0.');
    void submit(() => planner.saveFixedItem({ title, kind, amountVnd, monthDay, categoryId: category }, item?.id));
  };
  return (
    <FormSheet
      visible testID="fixed-editor" title={isSalary ? 'Lương hằng tháng' : item ? 'Sửa khoản cố định' : 'Thêm khoản cố định'}
      subtitle={
        isSalary ? 'Ngày nhận lương là ngày đầu tháng tài chính của bạn.' : 'Tự ghi vào sổ mỗi tháng, không tính vào ngân sách ngày.'
      }
      submitLabel="Lưu" busy={busy} error={error} onClose={onClose} onSubmit={save}
    >
      <TitleField testID="fixed-title" value={title} onChange={setTitle} placeholder={isSalary ? SALARY_TITLE : 'Ví dụ: Tiền trọ'} />
      <AmountField testID="fixed-amount" label="Số tiền mỗi tháng" value={amount} onChange={setAmount} />
      <MonthDayField label={isSalary ? 'Ngày nhận lương' : 'Ngày trừ tiền'} value={monthDay} onChange={setMonthDay} />
      {isSalary ? null : <CategoryField value={category} onChange={setCategoryId} />}
    </FormSheet>
  );
}

/** Monthly pay and bills: what they are, their day, and when they come next. */
export function FixedItemsCard({ onMessage }: { onMessage: (message: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const planner = usePlanner();
  const [editing, setEditing] = useState<{ readonly kind: TransactionKind; readonly item?: FixedItem } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bills = planner.fixedItems.filter(({ kind }) => kind === 'expense').sort((a, b) => a.monthDay - b.monthDay);

  const remove = (item: FixedItem) =>
    Alert.alert('Xóa khoản cố định', `Xóa “${item.title}”? Những tháng đã ghi vào sổ vẫn được giữ.`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa', style: 'destructive',
        onPress: () => void planner.removePlan(item.id).then((result) => setError(result.ok ? null : result.error)),
      },
    ]);

  const row = (item: FixedItem) => {
    const next = nextFixedDate(item, planner.today);
    return (
      <View key={item.id} style={styles.row} testID={`fixed-${item.id}`}>
        <PressableScale
          accessibilityRole="button" accessibilityLabel={`Sửa ${item.title}, ${formatVND(item.amountVnd)}, ngày ${item.monthDay} hằng tháng`}
          onPress={() => setEditing({ kind: item.kind, item })} style={styles.rowMain}
        >
          <View style={styles.icon}>
            <AppIcon name={item.kind === 'income' ? 'wallet' : CATEGORY_ICONS[item.categoryId]} color={palette.primary} size={20} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
            <Text style={styles.meta}>Ngày {item.monthDay}{next ? `, lần tới ${formatShortDate(next).slice(0, 5)}` : ' hằng tháng'}</Text>
          </View>
          <Text style={[styles.amount, item.kind === 'income' && { color: palette.successText }]}>
            {item.kind === 'income' ? '+' : '−'}{formatVND(item.amountVnd)}
          </Text>
        </PressableScale>
        {/* Clearing the pay would silently move the start of the month, so it can be changed but not removed. */}
        {item.kind === 'expense' ? (
          <PressableScale accessibilityRole="button" accessibilityLabel={`Xóa ${item.title}`} onPress={() => remove(item)} style={styles.delete}>
            <AppIcon name="trash" color={palette.muted} size={18} />
          </PressableScale>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.card} testID="fixed-items-card">
      <Text accessibilityRole="header" style={styles.heading}>Cố định hằng tháng</Text>
      {planner.salary ? row(planner.salary) : (
        <PressableScale testID="fixed-set-salary" accessibilityRole="button" onPress={() => setEditing({ kind: 'income' })} style={styles.add}>
          <AppIcon name="wallet" color={palette.primary} size={18} />
          <Text style={styles.addText}>Đặt ngày nhận lương</Text>
        </PressableScale>
      )}
      {bills.map(row)}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <PressableScale testID="fixed-add-bill" accessibilityRole="button" onPress={() => setEditing({ kind: 'expense' })} style={styles.add}>
        <AppIcon name="plus" color={palette.primary} size={18} />
        <Text style={styles.addText}>Thêm khoản cố định</Text>
      </PressableScale>
      {editing ? (
        <FixedItemSheet
          key={editing.item?.id ?? editing.kind} kind={editing.kind} item={editing.item}
          onClose={() => setEditing(null)} onSaved={onMessage}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 6 },
    heading: { ...typography.bodyBold, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center' },
    rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
    icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    title: { ...typography.body, color: colors.text },
    meta: { ...typography.caption, fontSize: 12, color: colors.muted },
    amount: { ...typography.bodyBold, fontSize: 14, color: colors.text },
    delete: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
    add: {
      minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radius.md,
      borderWidth: 1, borderColor: colors.border,
    },
    addText: { ...typography.captionBold, color: colors.primary },
    error: { ...typography.caption, color: colors.dangerText },
    days: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    day: {
      width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, borderWidth: 1,
      borderColor: colors.border, backgroundColor: colors.background,
    },
    dayOn: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
    dayText: { ...typography.caption, color: colors.text },
    dayTextOn: { color: colors.primary, fontWeight: '700' },
    hint: { ...typography.caption, color: colors.muted },
  });
