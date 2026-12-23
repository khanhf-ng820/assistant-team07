import { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useLedger } from '../../context/LedgerContext';
import { type ComponentColors, useComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { buildDemoTransactions } from '../../fixtures/demoHistory';
import { formatVndDigits } from '../../format';
import { financialMonthOf } from '../../budget/financialMonth';
import { addMonthsClamped, validateOnboardingGoal } from '../../onboarding/financialOnboarding';
import { type FixedItem, newFixedItem, SALARY_ID, SALARY_TITLE, unpaidBillsVnd } from '../../planner/fixedItems';
import { DEFAULT_STUDENT_PROFILE, validateStudentProfile, type StudentProfileData } from '../../profile/studentProfile';
import { parseVnd, todayInVietnam } from '../../savings/goal';
import { radius, spacing, typography } from '../../theme';
import { formatShortDate, formatVietnameseDate } from '../../types/transaction';
import { AppIcon } from '../AppIcon';
import { Button } from '../Button';
import { MonthDayField } from '../fixed/FixedItems';
import { GoalDeadlinePickerModal } from '../onboarding/GoalDeadlinePickerModal';
import { PiggyMascot } from '../PiggyIllustration';
import { PressableScale } from '../PressableScale';
import { ThemeToggleButton } from '../ThemeToggleButton';
import { VndAmountInput } from '../VndAmountInput';

const DEMO_GOAL = { title: 'Mua laptop mới', targetVnd: 12_000_000, savedVnd: 1_200_000, months: 10 };
const DEMO_FIXED_COSTS_VND = 1_500_000;
const FIXED_COSTS_TITLE = 'Khoản cố định hằng tháng';

export interface WelcomeSetupScreenProps {
  /** Filled in with the last account when returning after a sign-out. */
  profile: StudentProfileData | null;
  onComplete: (profile: StudentProfileData, autoSave?: boolean) => Promise<void>;
  /** Keeps the monthly pay and bills; called before the budget is written, so a retry still knows them. */
  onSaveFixedItems?: (items: readonly FixedItem[]) => Promise<void>;
  today?: string;
}

/**
 * First screen of the app and the screen sign-out returns to. Every field starts with a valid
 * value, so it can be passed with one tap (or Enter in any field).
 */
export function WelcomeSetupScreen({ profile, onComplete, onSaveFixedItems, today = todayInVietnam() }: WelcomeSetupScreenProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const auth = useOptionalAuth();
  const {
    activeGoal, onboardingProfile, applyOnboardingProfile, saveActiveGoal, budgetSummary, isBudgetReadOnly, isHydratingBudget,
  } = useLedger();
  const isReturning = profile !== null;
  const isApiMode = auth?.isApiConfigured ?? false;
  const start = profile ?? DEFAULT_STUDENT_PROFILE;

  const [fullName, setFullName] = useState(start.fullName);
  const [birthDate, setBirthDate] = useState(start.birthDate);
  const [occupation, setOccupation] = useState(start.occupation);
  const [school, setSchool] = useState(start.schoolSubtitle);
  const [income, setIncome] = useState(formatVndDigits(start.monthlyIncomeVnd));
  const [fixedCosts, setFixedCosts] = useState(formatVndDigits(DEMO_FIXED_COSTS_VND));
  // A server goal can arrive after the form is shown: untouched fields follow it, typed ones stay.
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const [typedTarget, setTypedTarget] = useState<string | null>(null);
  const [pickedDeadline, setPickedDeadline] = useState<string | null>(null);
  const goalTitle = typedTitle ?? activeGoal?.title ?? DEMO_GOAL.title;
  const goalTarget = typedTarget ?? formatVndDigits(activeGoal?.target_amount ?? DEMO_GOAL.targetVnd);
  const deadline = pickedDeadline ?? activeGoal?.deadline ?? addMonthsClamped(today, DEMO_GOAL.months);
  const isGoalEdited = typedTitle !== null || typedTarget !== null || pickedDeadline !== null;
  const [goalSaved, setGoalSaved] = useState(formatVndDigits(DEMO_GOAL.savedVnd));
  const [useSample, setUseSample] = useState(true);
  const [payday, setPayday] = useState(1);
  const [billDay, setBillDay] = useState(5);
  const [pickingDay, setPickingDay] = useState<'pay' | 'bill' | null>(null);
  const [autoSave, setAutoSave] = useState(true);
  const [isPickingDate, setIsPickingDate] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canSkipGoal, setCanSkipGoal] = useState(false);
  // A server budget can exist without a goal; setting it up again would replace the student's balance.
  const hasServerBudget =
    isApiMode && budgetSummary !== null &&
    [budgetSummary.cash, budgetSummary.unpaid_commitments, budgetSummary.savings_reserved, budgetSummary.total_income, budgetSummary.total_expense]
      .some((amount) => amount !== 0);
  const hasBudget = onboardingProfile !== null || activeGoal !== null || hasServerBudget;
  const isSubmitting = useRef(false);

  const submit = async (skipGoalAsked = false) => {
    if (isSubmitting.current || isHydratingBudget) return;
    // Offline, a returning student can still enter; their goal on the server stays as it is.
    const skipGoal = skipGoalAsked || (isReturning && isBudgetReadOnly && !isGoalEdited);
    const checked = validateStudentProfile({
      fullName, birthDate, occupation, schoolSubtitle: school, monthlyIncomeText: income,
      primaryIncomeSource: start.primaryIncomeSource,
    });
    if (!checked.ok) return setError(checked.error);
    const goal = validateOnboardingGoal({
      title: goalTitle, targetText: goalTarget, savedText: hasBudget ? '0' : goalSaved, deadline, today,
    });
    if (!goal.ok && !skipGoal) return setError(goal.error);
    if (isBudgetReadOnly && !skipGoal) {
      setCanSkipGoal(true);
      return setError('Chưa đọc được ngân sách từ máy chủ nên chưa lưu được mục tiêu. Bạn có thể vào ứng dụng rồi đặt sau.');
    }
    const fixedVnd = fixedCosts.replace(/\D/g, '') ? parseVnd(fixedCosts) ?? 0 : 0;

    isSubmitting.current = true;
    setIsSaving(true);
    setError(null);
    try {
      if (!skipGoal && goal.ok) {
        const goalChanged =
          activeGoal?.title !== goal.goal.title ||
          activeGoal?.target_amount !== goal.goal.targetVnd ||
          activeGoal?.deadline !== goal.goal.deadline;
        // Both start with this financial month, so its pay and bills are in the ledger from the first day.
        const { start } = financialMonthOf(today, payday);
        const fixedItems = [
          newFixedItem(SALARY_ID, { title: SALARY_TITLE, kind: 'income', amountVnd: checked.profile.monthlyIncomeVnd, monthDay: payday }, start),
          ...(fixedVnd > 0
            ? [newFixedItem('setup-fixed', { title: FIXED_COSTS_TITLE, kind: 'expense', amountVnd: fixedVnd, monthDay: billDay }, start)]
            : []),
        ];
        if (!hasBudget) await onSaveFixedItems?.(fixedItems);
        // An account that already has a budget keeps its balance; only the goal is updated.
        const saved = !hasBudget
          ? await applyOnboardingProfile(
              {
                monthlyAllowanceVnd: checked.profile.monthlyIncomeVnd,
                commitments: fixedVnd > 0
                  ? [{ id: 'setup-fixed', title: FIXED_COSTS_TITLE, amountVnd: fixedVnd, dueDay: billDay }]
                  : [],
                goal: goal.goal,
                completedAt: new Date().toISOString(),
              },
              today,
              {
                ...(isApiMode ? {} : { seedTransactions: useSample ? buildDemoTransactions(today) : [] }),
                // The jar was filled before this month; the pay arrives as an entry of its own.
                ...(onSaveFixedItems
                  ? { openingBalanceVnd: goal.goal.initialSavedVnd, fixed: { payday, unpaidVnd: unpaidBillsVnd(fixedItems, today) } }
                  : {}),
              }
            )
          : goalChanged
            ? await saveActiveGoal(goal.goal, today)
            : { ok: true as const };
        if (!saved.ok) {
          setCanSkipGoal(true);
          setError(saved.error);
          return;
        }
      }
      await onComplete(checked.profile, hasBudget || skipGoal ? undefined : autoSave);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Chưa lưu được hồ sơ. Vui lòng thử lại.');
    } finally {
      isSubmitting.current = false;
      setIsSaving(false);
    }
  };

  const text = (label: string, value: string, onChange: (value: string) => void, testID: string, numeric = false) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
        maxLength={100}
        keyboardType={numeric ? 'numbers-and-punctuation' : 'default'}
        placeholderTextColor={colors.muted}
        style={styles.input}
      />
    </View>
  );
  const money = (label: string, value: string, onChange: (value: string) => void, testID: string) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <VndAmountInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} style={styles.input} />
    </View>
  );

  const monthDay = (which: 'pay' | 'bill', label: string, value: number, onChange: (day: number) => void) =>
    pickingDay === which ? (
      <MonthDayField
        label={label} value={value}
        onChange={(day) => {
          onChange(day);
          setPickingDay(null);
        }}
      />
    ) : (
      <View style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <PressableScale
          testID={`setup-${which}-day`} accessibilityRole="button" accessibilityLabel={`${label}: ngày ${value}. Bấm để đổi`}
          onPress={() => setPickingDay(which)} style={styles.dateButton}
        >
          <Text style={styles.dateText}>Ngày {value} hằng tháng</Text>
          <AppIcon name="calendar" color={palette.primary} size={20} />
        </PressableScale>
      </View>
    );
  const option = (testID: string, title: string, hint: string, value: boolean, onChange: (value: boolean) => void) => (
    <View style={styles.sampleRow}>
      <View style={styles.flex}>
        <Text style={styles.sampleTitle}>{title}</Text>
        <Text style={styles.subtitle}>{hint}</Text>
      </View>
      <Switch
        testID={testID} accessibilityLabel={title} value={value} onValueChange={onChange}
        trackColor={{ false: colors.borderStrong, true: palette.primary }} thumbColor="#FFFFFF"
      />
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']} testID="welcome-setup-screen">
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.topRow}>
            <PiggyMascot size={52} />
            <View style={styles.flex}>
              <Text accessibilityRole="header" style={styles.title}>
                {isReturning ? 'Chào mừng trở lại' : 'Tạo hồ sơ của bạn'}
              </Text>
              <Text style={styles.subtitle}>
                {isReturning ? 'Kiểm tra hồ sơ rồi vào lại ứng dụng.' : 'Thông tin đã điền sẵn, bạn sửa chỗ nào cần.'}
              </Text>
            </View>
            <ThemeToggleButton variant="icon" />
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <AppIcon name="user" color={palette.primary} size={20} />
              <Text style={styles.cardTitle}>Về bạn</Text>
            </View>
            {text('Họ và tên', fullName, setFullName, 'setup-name')}
            {text('Ngày sinh (ngày/tháng/năm)', birthDate, setBirthDate, 'setup-birth', true)}
            {text('Công việc', occupation, setOccupation, 'setup-job')}
            {text('Trường, lớp', school, setSchool, 'setup-school')}
            {money('Thu nhập mỗi tháng', income, setIncome, 'setup-income')}
            {!hasBudget ? monthDay('pay', 'Ngày nhận lương, cũng là ngày đầu tháng', payday, setPayday) : null}
            {!hasBudget ? money('Khoản cố định mỗi tháng (trọ, điện nước)', fixedCosts, setFixedCosts, 'setup-fixed') : null}
            {!hasBudget ? monthDay('bill', 'Ngày trừ khoản cố định', billDay, setBillDay) : null}
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <AppIcon name="target" color={palette.primary} size={20} />
              <Text style={styles.cardTitle}>Mục tiêu tiết kiệm</Text>
            </View>
            {text('Tên mục tiêu', goalTitle, setTypedTitle, 'setup-goal-title')}
            {money('Số tiền cần có', goalTarget, setTypedTarget, 'setup-goal-target')}
            {!hasBudget ? money('Đã để dành được', goalSaved, setGoalSaved, 'setup-goal-saved') : null}
            <View style={styles.field}>
              <Text style={styles.label}>Hạn hoàn thành</Text>
              <PressableScale
                testID="setup-goal-deadline"
                accessibilityRole="button"
                accessibilityLabel={`Hạn hoàn thành ${formatVietnameseDate(deadline)}. Bấm để đổi`}
                onPress={() => setIsPickingDate(true)}
                style={styles.dateButton}
              >
                <Text style={styles.dateText}>{formatShortDate(deadline)}</Text>
                <AppIcon name="calendar" color={palette.primary} size={20} />
              </PressableScale>
            </View>
          </View>

          {!hasBudget
            ? option(
                'setup-auto-save', 'Tự động đút heo mỗi ngày',
                'Hết ngày còn dư thì CARENTA cất đúng mục tiêu ngày vào heo rồi báo bạn. Tắt được bất cứ lúc nào.', autoSave, setAutoSave
              )
            : null}
          {!isApiMode && !hasBudget
            ? option(
                'setup-sample-switch', 'Thêm 4 tuần chi tiêu mẫu',
                'Để thử gợi ý và báo cáo ngay. Khoản mẫu không trừ vào số dư của bạn.', useSample, setUseSample
              )
            : null}
        </ScrollView>

        <View style={styles.footer}>
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          <Button
            testID="setup-submit"
            title={isReturning && !isApiMode ? 'Đăng nhập' : 'Vào ứng dụng'}
            size="lg"
            loading={isSaving || isHydratingBudget}
            onPress={() => void submit()}
            style={styles.fullWidth}
          />
          {canSkipGoal ? (
            <Button title="Vào ứng dụng, đặt mục tiêu sau" variant="ghost" disabled={isSaving} onPress={() => void submit(true)} style={styles.fullWidth} />
          ) : null}
        </View>
      </KeyboardAvoidingView>
      <GoalDeadlinePickerModal
        visible={isPickingDate}
        selectedDate={deadline}
        today={today}
        onConfirm={(date) => {
          setPickedDeadline(date);
          setIsPickingDate(false);
        }}
        onCancel={() => setIsPickingDate(false)}
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    fullWidth: { width: '100%' },
    content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    title: { ...typography.heading, fontSize: 22, lineHeight: 28, color: colors.text },
    subtitle: { ...typography.caption, color: colors.muted },
    card: {
      backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
      padding: spacing.lg, gap: spacing.md,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    cardTitle: { ...typography.subheading, color: colors.text, fontWeight: '700' },
    field: { gap: 6 },
    label: { ...typography.caption, color: colors.muted },
    input: {
      ...typography.body, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
      paddingHorizontal: 14, color: colors.text, backgroundColor: colors.background,
    },
    dateButton: {
      minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14,
      backgroundColor: colors.background, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    },
    dateText: { ...typography.body, color: colors.text },
    sampleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xs, minHeight: 48 },
    sampleTitle: { ...typography.bodyBold, color: colors.text },
    footer: {
      paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.sm, borderTopWidth: 1,
      borderTopColor: colors.border, backgroundColor: colors.background,
    },
    error: { ...typography.caption, color: colors.dangerText, textAlign: 'center' },
  });
