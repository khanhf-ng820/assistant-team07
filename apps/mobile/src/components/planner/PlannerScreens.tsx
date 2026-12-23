import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../BackButton';
import { useLedger } from '../../context/LedgerContext';
import { type ComponentColors, useComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { countOccurrences } from '../../planner/engine';
import { usePlanner } from '../../planner/PlannerContext';
import { readHabitReminders, reminderOwner, setHabitReminders, syncHabitReminders } from '../../planner/reminders';
import type { Habit, PlannedEntry } from '../../planner/types';
import { formatWeekdays, PART_OF_DAY_LABELS } from '../../planner/vietnamese';
import { addDays } from '../../savings/goal';
import { useOptionalSession } from '../../session/SessionContext';
import { radius, spacing, typography } from '../../theme';
import { formatShortDate, formatVND } from '../../types/transaction';
import { AppIcon, type AppIconName, CATEGORY_ICONS } from '../AppIcon';
import { Button } from '../Button';
import { PressableScale } from '../PressableScale';
import { PlanPostingNotice } from './PlanPostingNotice';
import { HabitEditorSheet, PlanEditorSheet } from './PlannerSheets';

function ScreenFrame({ title, onBack, onAdd, addLabel, children, testID }: {
  title: string; onBack: () => void; onAdd: () => void; addLabel: string; children: React.ReactNode; testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen} testID={testID}>
      <View style={styles.header}>
        <BackButton onPress={onBack} />
        <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
        <PressableScale accessibilityRole="button" accessibilityLabel={addLabel} onPress={onAdd} style={styles.headerButton} testID={`${testID}-add`}>
          <AppIcon name="plus" color={palette.primary} size={22} />
        </PressableScale>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>{children}</ScrollView>
    </SafeAreaView>
  );
}

function IconAction({ icon, label, onPress, testID }: { icon: AppIconName; label: string; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.iconAction} testID={testID}>
      <AppIcon name={icon} color={palette.muted} size={19} />
    </PressableScale>
  );
}

function lastRunLabel(lastAnalyzedAt: string | null): string {
  if (!lastAnalyzedAt) return 'Chưa phân tích lần nào';
  const at = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(lastAnalyzedAt)).replace('-', '/');
  return `Lần gần nhất: ${at}`;
}

export function HabitsScreen({ onBack }: { onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const planner = usePlanner();
  const { showSuccessToast } = useLedger();
  const owner = reminderOwner(useOptionalSession()?.scope ?? 'local');
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reminders, setReminders] = useState<boolean | 'unreadable' | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const active = planner.habits.filter((habit) => habit.status === 'active');
  const paused = planner.habits.filter((habit) => habit.status === 'paused');

  useEffect(() => {
    let cancelled = false;
    readHabitReminders(owner).then(
      (enabled) => { if (!cancelled) setReminders(enabled); },
      () => { if (!cancelled) setReminders('unreadable'); }
    );
    return () => { cancelled = true; };
  }, [owner, readAttempt]);

  const analyze = async () => {
    setIsAnalyzing(true);
    const before = planner.habits.length;
    const result = await planner.analyzeNow();
    setIsAnalyzing(false);
    setError(result.ok ? null : result.error);
    if (result.ok) showSuccessToast(before === 0 ? 'Đã phân tích chi tiêu của bạn' : 'Đã cập nhật thói quen');
  };
  const toggleReminders = async (next: boolean) => {
    setReminders(next);
    try {
      const enabled = await setHabitReminders(owner, next);
      setReminders(enabled);
      await syncHabitReminders(owner, planner.habits, planner.today);
      setError(next && !enabled ? 'Điện thoại đang chặn thông báo của CARENTA. Bật lại trong phần Cài đặt.' : null);
    } catch {
      setReminders(!next);
      setError('Chưa đổi được cài đặt nhắc. Vui lòng thử lại.');
    }
  };
  const remove = (habit: Habit) =>
    Alert.alert('Xóa thói quen', `Xóa “${habit.title}”? CARENTA sẽ không tự thêm lại thói quen này.`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa', style: 'destructive',
        onPress: () => void planner.removeHabit(habit.id).then((result) => setError(result.ok ? null : result.error)),
      },
    ]);

  const renderHabit = (habit: Habit) => (
    <View key={habit.id} style={styles.card} testID={`habit-${habit.id}`}>
      <View style={styles.row}>
        <View style={styles.iconBox}>
          <AppIcon name={CATEGORY_ICONS[habit.categoryId]} color={habit.status === 'active' ? palette.primary : palette.muted} size={21} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.title} numberOfLines={2}>{habit.title}</Text>
          <Text style={styles.meta}>
            {formatWeekdays(habit.weekdays)}{habit.partOfDay ? `, ${PART_OF_DAY_LABELS[habit.partOfDay].toLowerCase()}` : ''}
          </Text>
        </View>
        <Text style={habit.amountVnd === null ? styles.meta : styles.amount}>
          {habit.amountVnd === null ? 'Chưa rõ giá' : formatVND(habit.amountVnd)}
        </Text>
      </View>
      <View style={styles.cardFooter}>
        <Text style={[styles.source, styles.flex]}>
          {habit.source === 'learned' ? 'AI nhận ra từ sổ chi' : habit.source === 'chat' ? 'Học từ trò chuyện' : 'Bạn đã chỉnh'}
        </Text>
        <IconAction
          icon={habit.status === 'active' ? 'pause' : 'play'}
          label={`${habit.status === 'active' ? 'Tạm dừng' : 'Bật lại'} ${habit.title}`}
          onPress={() => void planner.setHabitActive(habit.id, habit.status !== 'active').then((result) => setError(result.ok ? null : result.error))}
        />
        <IconAction icon="edit" label={`Sửa ${habit.title}`} onPress={() => setEditing(habit)} testID={`habit-edit-${habit.id}`} />
        <IconAction icon="trash" label={`Xóa ${habit.title}`} onPress={() => remove(habit)} testID={`habit-remove-${habit.id}`} />
      </View>
    </View>
  );

  return (
    <ScreenFrame testID="habits-screen" title="Thói quen" onBack={onBack} onAdd={() => setEditing('new')} addLabel="Thêm thói quen">
      <View style={styles.infoCard}>
        <View style={styles.row}>
          <AppIcon name="spark" color={palette.primary} size={22} />
          <View style={styles.flex}>
            <Text style={styles.title}>Tự phân tích mỗi giờ</Text>
            <Text style={styles.meta}>{lastRunLabel(planner.lastAnalyzedAt)}</Text>
          </View>
          <Button title="Phân tích ngay" size="sm" variant="secondary" loading={isAnalyzing} onPress={() => void analyze()} testID="habits-analyze" textStyle={styles.smallButtonText} />
        </View>
        <View style={styles.row}>
          <Text style={[styles.meta, styles.flex]}>
            {reminders === 'unreadable' ? 'Không thể đọc cài đặt nhắc nhở.' : 'Nhắc trên điện thoại khi đến buổi'}
          </Text>
          {reminders === 'unreadable' ? (
            <Button
              title="Thử đọc lại" size="sm" variant="secondary" textStyle={styles.smallButtonText} testID="habits-reminders-retry"
              onPress={() => { setReminders(null); setReadAttempt((count) => count + 1); }}
            />
          ) : (
            <Switch
              testID="habits-reminders" accessibilityLabel="Nhắc thói quen trên điện thoại" value={reminders === true} disabled={reminders === null}
              onValueChange={(next) => void toggleReminders(next)} trackColor={{ false: colors.borderStrong, true: palette.primary }} thumbColor="#FFFFFF"
            />
          )}
        </View>
      </View>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      {planner.habits.length === 0 ? (
        <View style={styles.empty}>
          <AppIcon name="repeat" color={palette.muted} size={34} />
          <Text style={styles.title}>Chưa có thói quen nào</Text>
          <Text style={[styles.meta, styles.center]}>Ghi chi tiêu vài tuần để CARENTA nhận ra, hoặc tự thêm ngay.</Text>
          <Button title="Thêm thói quen" onPress={() => setEditing('new')} />
        </View>
      ) : null}
      {active.map(renderHabit)}
      {paused.length > 0 ? <Text style={styles.sectionTitle}>Đang tạm dừng</Text> : null}
      {paused.map(renderHabit)}
      {editing ? (
        <HabitEditorSheet
          key={editing === 'new' ? 'new' : editing.id} habit={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)} onSaved={(title) => showSuccessToast(`Đã lưu “${title}”`)}
        />
      ) : null}
    </ScreenFrame>
  );
}

const shortDate = (date: string) => formatShortDate(date).slice(0, 5);

export function PlansScreen({ onBack }: { onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const planner = usePlanner();
  const { showSuccessToast } = useLedger();
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upcoming = planner.occurrences(addDays(planner.today, 1), addDays(planner.today, 30));
  const total = (kind: 'expense' | 'income') =>
    upcoming.reduce((sum, { plan }) => (plan.kind === kind ? sum + plan.amountVnd : sum), 0);
  const current = planner.plans.filter((plan) => plan.endDate >= planner.today);
  const isDone = (plan: PlannedEntry) => plan.postedDates.length + plan.skippedDates.length >= countOccurrences(plan);

  const remove = (plan: PlannedEntry) =>
    Alert.alert('Xóa lịch', `Xóa “${plan.title}”? Những ngày đã ghi vào sổ vẫn được giữ.`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa', style: 'destructive',
        onPress: () => void planner.removePlan(plan.id).then((result) => setError(result.ok ? null : result.error)),
      },
    ]);

  return (
    <ScreenFrame testID="plans-screen" title="Chi tiêu tương lai" onBack={onBack} onAdd={() => setIsAdding(true)} addLabel="Đặt lịch thu chi">
      <View style={styles.infoCard}>
        <Text style={styles.meta}>30 ngày tới</Text>
        <View style={styles.totals}>
          <View style={styles.flex}>
            <Text style={styles.meta}>Sẽ chi</Text>
            <Text testID="plans-expense-total" style={[styles.total, { color: palette.dangerText }]}>{total('expense') > 0 ? '−' : ''}{formatVND(total('expense'))}</Text>
          </View>
          <View style={styles.flex}>
            <Text style={styles.meta}>Sẽ nhận</Text>
            <Text style={[styles.total, { color: palette.successText }]}>{total('income') > 0 ? '+' : ''}{formatVND(total('income'))}</Text>
          </View>
        </View>
      </View>
      <PlanPostingNotice planner={planner} />
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      {current.length === 0 ? (
        <View style={styles.empty}>
          <AppIcon name="calendar" color={palette.muted} size={34} />
          <Text style={styles.title}>Chưa đặt lịch khoản nào</Text>
          <Text style={[styles.meta, styles.center]}>
            Chạm một ngày trên lịch, hoặc nói “3 tuần tới mỗi ngày 6 nghìn tiền xe bus”.
          </Text>
          <Button title="Đặt lịch thu chi" onPress={() => setIsAdding(true)} />
        </View>
      ) : null}
      {current.map((plan) => (
        <View key={plan.id} style={styles.card} testID={`plan-${plan.id}`}>
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <AppIcon name={plan.kind === 'income' ? 'wallet' : CATEGORY_ICONS[plan.categoryId]} color={palette.primary} size={21} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.title} numberOfLines={2}>{plan.title}</Text>
              <Text style={styles.meta}>
                {plan.startDate === plan.endDate
                  ? shortDate(plan.startDate)
                  : `${shortDate(plan.startDate)} – ${shortDate(plan.endDate)}, ${formatWeekdays(plan.weekdays).toLowerCase()}`}
              </Text>
            </View>
            <Text style={[styles.amount, { color: plan.kind === 'income' ? palette.successText : palette.text }]}>
              {plan.kind === 'income' ? '+' : ''}{formatVND(plan.amountVnd)}
            </Text>
          </View>
          <View style={styles.cardFooter}>
            <Text style={[styles.source, styles.flex]}>
              {isDone(plan) ? 'Đã ghi xong' : `Đã ghi ${plan.postedDates.length}/${countOccurrences(plan) - plan.skippedDates.length} lần`}
            </Text>
            <IconAction icon="trash" label={`Xóa lịch ${plan.title}`} onPress={() => remove(plan)} />
          </View>
        </View>
      ))}
      {isAdding ? (
        <PlanEditorSheet
          startDate={addDays(planner.today, 1)} onClose={() => setIsAdding(false)}
          onSaved={(title) => showSuccessToast(`Đã đặt lịch “${title}”`)}
        />
      ) : null}
    </ScreenFrame>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    center: { textAlign: 'center' },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
    headerButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { ...typography.heading, fontSize: 18, fontWeight: '700', color: colors.text, flex: 1, textAlign: 'center' },
    content: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md, paddingBottom: 40 },
    infoCard: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: spacing.sm },
    card: {
      backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border,
      paddingTop: 14, paddingHorizontal: 14, paddingBottom: 2, gap: 4,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
    iconBox: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    title: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    amount: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    cardFooter: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: colors.border, minHeight: 48 },
    source: { ...typography.caption, fontSize: 12, color: colors.muted },
    iconAction: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
    smallButtonText: { fontSize: 13, lineHeight: 18 },
    sectionTitle: { ...typography.captionBold, color: colors.muted, marginTop: spacing.sm },
    totals: { flexDirection: 'row', gap: spacing.md },
    total: { ...typography.bodyBold, fontSize: 18, lineHeight: 26 },
    empty: { alignItems: 'center', gap: spacing.sm, paddingVertical: 32, borderRadius: radius.lg },
    error: { ...typography.caption, color: colors.dangerText },
  });
