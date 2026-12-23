import { useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useComponentColors, useThemeMode } from '../../context/ThemeContext';
import { formatVndDigits } from '../../format';
import { countOccurrences } from '../../planner/engine';
import { usePlanner } from '../../planner/PlannerContext';
import {
  ALL_WEEKDAYS, type Habit, type HabitDraft, type HabitSuggestionItem, type PartOfDay, type PlanDraft, type PlannedEntry,
  type WriteResult,
} from '../../planner/types';
import { inferCategory, PART_OF_DAY_LABELS } from '../../planner/vietnamese';
import { addDays, parseVnd } from '../../savings/goal';
import { radius, spacing, typography } from '../../theme';
import { type CategoryId, formatShortDate, formatVND, type TransactionKind } from '../../types/transaction';
import { AppIcon } from '../AppIcon';
import { GoalDeadlinePickerModal } from '../onboarding/GoalDeadlinePickerModal';
import { PressableScale } from '../PressableScale';
import { AmountField, CategoryField, ChoiceRow, Field, FormSheet, TitleField, WeekdayField } from './PlannerForm';

function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates one render late, so a double tap needs its own guard.
  const isSubmitting = useRef(false);
  const submit = async (action: () => Promise<WriteResult>) => {
    if (isSubmitting.current) return;
    isSubmitting.current = true;
    setBusy(true);
    setError(null);
    const result = await action();
    isSubmitting.current = false;
    setBusy(false);
    if (result.ok) onDone();
    else setError(result.error);
  };
  return { busy, error, setError, submit };
}

const digits = (amount: number | null) => (amount === null ? '' : formatVndDigits(amount));

/** Mount with a `key` per habit so the form always starts from the habit being edited. */
export function HabitEditorSheet({ habit, initial, onClose, onSaved }: {
  habit?: Habit; initial?: HabitDraft; onClose: () => void; onSaved?: (title: string) => void;
}) {
  const planner = usePlanner();
  const start = habit ?? initial;
  const [title, setTitle] = useState(start?.title ?? '');
  const [amount, setAmount] = useState(digits(start?.amountVnd ?? null));
  const [categoryId, setCategoryId] = useState<CategoryId | null>(start?.categoryId ?? null);
  const [weekdays, setWeekdays] = useState([...(start?.weekdays ?? ALL_WEEKDAYS)]);
  const [partOfDay, setPartOfDay] = useState<PartOfDay | null>(start?.partOfDay ?? null);
  const { busy, error, setError, submit } = useSubmit(() => {
    onSaved?.(title.trim());
    onClose();
  });
  const save = () => {
    const amountVnd = amount ? parseVnd(amount) : null;
    if (amount && amountVnd === null) return setError('Số tiền không hợp lệ.');
    const draft: HabitDraft = { title, amountVnd, categoryId: categoryId ?? inferCategory(title), weekdays, partOfDay };
    void submit(() => (habit ? planner.updateHabit(habit.id, draft) : planner.addHabit(draft, 'user')));
  };
  return (
    <FormSheet
      visible testID="habit-editor" title={habit ? 'Sửa thói quen' : 'Thêm thói quen'}
      subtitle="CARENTA dùng thói quen để gợi ý khoản chi." submitLabel="Lưu thói quen"
      busy={busy} error={error} onClose={onClose} onSubmit={save}
    >
      <TitleField testID="habit-title" value={title} onChange={setTitle} placeholder="Ví dụ: Cơm sườn" />
      <AmountField testID="habit-amount" label="Số tiền mỗi lần (để trống nếu chưa rõ)" value={amount} onChange={setAmount} />
      <WeekdayField value={weekdays} onChange={setWeekdays} />
      <Field label="Buổi">
        <ChoiceRow
          options={(Object.keys(PART_OF_DAY_LABELS) as PartOfDay[]).map((value) => ({ value, label: PART_OF_DAY_LABELS[value] }))}
          value={partOfDay} onChange={(value) => setPartOfDay(value === partOfDay ? null : value)}
        />
      </Field>
      <CategoryField value={categoryId ?? inferCategory(title)} onChange={setCategoryId} />
    </FormSheet>
  );
}

type Repeat = 'once' | 'week' | 'three-weeks' | 'custom';
const REPEAT_OPTIONS: readonly { value: Repeat; label: string }[] = [
  { value: 'once', label: 'Một lần' },
  { value: 'week', label: '1 tuần' },
  { value: 'three-weeks', label: '3 tuần' },
  { value: 'custom', label: 'Tự chọn' },
];

/** Sets money aside for one future day or for a repeating stretch of days. */
export function PlanEditorSheet({ startDate, initial, source = 'user', onClose, onSaved }: {
  startDate: string; initial?: PlanDraft; source?: PlannedEntry['source']; onClose: () => void; onSaved?: (title: string) => void;
}) {
  const planner = usePlanner();
  const { palette } = useThemeMode();
  const [kind, setKind] = useState<TransactionKind>(initial?.kind ?? 'expense');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [amount, setAmount] = useState(digits(initial?.amountVnd ?? null));
  const [categoryId, setCategoryId] = useState<CategoryId | null>(initial?.categoryId ?? null);
  const [start, setStart] = useState(initial?.startDate ?? startDate);
  const [customEnd, setCustomEnd] = useState(initial?.endDate ?? addDays(startDate, 6));
  const [repeat, setRepeat] = useState<Repeat>(initial && initial.endDate !== initial.startDate ? 'custom' : 'once');
  const [weekdays, setWeekdays] = useState([...(initial?.weekdays ?? ALL_WEEKDAYS)]);
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const { busy, error, setError, submit } = useSubmit(() => {
    onSaved?.(title.trim());
    onClose();
  });
  const endDate =
    repeat === 'once' ? start
      : repeat === 'week' ? addDays(start, 6)
        : repeat === 'three-weeks' ? addDays(start, 20)
          : customEnd < start ? start : customEnd;
  const days = repeat === 'once' ? ALL_WEEKDAYS : weekdays;
  const amountVnd = amount ? parseVnd(amount) : null;
  const count = countOccurrences({ startDate: start, endDate, weekdays: days });

  const save = () => {
    if (amountVnd === null) return setError('Nhập số tiền lớn hơn 0.');
    void submit(() =>
      planner.addPlan(
        {
          title, kind, amountVnd, startDate: start, endDate, weekdays: days,
          categoryId: kind === 'income' ? 'other' : (categoryId ?? inferCategory(title)),
        },
        source
      )
    );
  };
  const dateButton = (which: 'start' | 'end', label: string, value: string) => (
    <View style={styles.flex}>
      <Field label={label}>
        <PressableScale
          testID={`plan-${which}`} accessibilityRole="button" accessibilityLabel={`${label}: ${value}. Bấm để đổi`}
          onPress={() => setPicking(which)}
          style={[styles.date, { borderColor: palette.border, backgroundColor: palette.background }]}
        >
          <Text style={[styles.dateText, { color: palette.text }]}>{formatShortDate(value)}</Text>
          <AppIcon name="calendar" size={18} color={palette.primary} />
        </PressableScale>
      </Field>
    </View>
  );
  return (
    <FormSheet
      visible testID="plan-editor" title="Đặt lịch thu chi" subtitle="Đến ngày, CARENTA tự ghi vào sổ."
      submitLabel="Lưu lịch" busy={busy} error={error} onClose={onClose} onSubmit={save}
    >
      <ChoiceRow
        testID="plan-kind" value={kind} onChange={setKind}
        options={[{ value: 'expense', label: 'Tiền ra' }, { value: 'income', label: 'Tiền vào' }]}
      />
      <TitleField testID="plan-title" value={title} onChange={setTitle} placeholder={kind === 'income' ? 'Ví dụ: Lương làm thêm' : 'Ví dụ: Xe bus'} />
      <AmountField testID="plan-amount" label="Số tiền mỗi lần" value={amount} onChange={setAmount} />
      <Field label="Lặp lại">
        <ChoiceRow testID="plan-repeat" options={REPEAT_OPTIONS} value={repeat} onChange={setRepeat} />
      </Field>
      <View style={styles.row}>
        {dateButton('start', repeat === 'once' ? 'Ngày' : 'Từ ngày', start)}
        {repeat === 'custom' ? dateButton('end', 'Đến ngày', endDate) : null}
      </View>
      {repeat !== 'once' ? <WeekdayField value={weekdays} onChange={setWeekdays} /> : null}
      {kind === 'expense' ? <CategoryField value={categoryId ?? inferCategory(title)} onChange={setCategoryId} /> : null}
      {amountVnd !== null && count > 0 ? (
        <Text testID="plan-summary" style={[styles.summary, { color: palette.textSecondary }]}>
          {count} lần, tổng cộng {formatVND(amountVnd * count)}
        </Text>
      ) : null}
      <GoalDeadlinePickerModal
        title={picking === 'end' ? 'Chọn ngày kết thúc' : 'Chọn ngày bắt đầu'}
        visible={picking !== null} selectedDate={picking === 'end' ? endDate : start}
        today={picking === 'end' ? start : planner.today}
        onConfirm={(date) => {
          if (picking === 'end') setCustomEnd(date);
          else setStart(date);
          setPicking(null);
        }}
        onCancel={() => setPicking(null)}
      />
    </FormSheet>
  );
}

export function SuggestionEditorSheet({ item, onClose, onSaved }: {
  item: HabitSuggestionItem; onClose: () => void; onSaved: (message: string) => void;
}) {
  const planner = usePlanner();
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const [title, setTitle] = useState(item.habit.title);
  const [amount, setAmount] = useState(digits(item.suggestedVnd));
  const [categoryId, setCategoryId] = useState<CategoryId>(item.habit.categoryId);
  const [remember, setRemember] = useState(false);
  /** The amount the student was warned about; changing it asks again. */
  const [largeAmount, setLargeAmount] = useState<number | null>(null);
  const { busy, error, setError, submit } = useSubmit(() => {
    onSaved(item.when === 'today' ? `Đã ghi “${title.trim()}”` : `Đã đặt lịch “${title.trim()}” cho ngày mai`);
    onClose();
  });
  const amountVnd = amount ? parseVnd(amount) : null;
  const isConfirmingLarge = amountVnd !== null && amountVnd === largeAmount;
  const save = () => {
    if (amountVnd === null) return setError('Nhập số tiền lớn hơn 0.');
    void submit(async () => {
      const result = await planner.confirmSuggestion(
        item, { title, amountVnd, categoryId, remember }, { confirmLargeAmount: isConfirmingLarge }
      );
      if (!result.ok && result.needsLargeConfirmation) setLargeAmount(amountVnd);
      return result;
    });
  };
  return (
    <FormSheet
      visible testID="suggestion-editor" title="Sửa gợi ý"
      subtitle={item.when === 'today' ? 'Khoản này sẽ được ghi vào hôm nay.' : 'Khoản này sẽ được ghi vào ngày mai.'}
      submitLabel={isConfirmingLarge ? 'Xác nhận khoản lớn' : 'Xác nhận'} busy={busy} error={error} onClose={onClose} onSubmit={save}
    >
      <TitleField testID="suggestion-title" value={title} onChange={setTitle} placeholder="Tên khoản chi" />
      <AmountField testID="suggestion-amount" label="Số tiền" value={amount} onChange={setAmount} />
      <CategoryField value={categoryId} onChange={setCategoryId} />
      <View style={styles.remember}>
        <Text style={[styles.rememberText, { color: palette.text }]}>Dùng số tiền này cho các lần sau</Text>
        <Switch
          accessibilityLabel="Dùng số tiền này cho các lần sau" value={remember} onValueChange={setRemember}
          trackColor={{ false: colors.borderStrong, true: palette.primary }} thumbColor="#FFFFFF" testID="suggestion-remember"
        />
      </View>
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: spacing.md },
  date: {
    minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 14, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between',
  },
  dateText: { ...typography.body },
  summary: { ...typography.bodyBold, textAlign: 'center' },
  remember: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  rememberText: { ...typography.body, flex: 1 },
});
