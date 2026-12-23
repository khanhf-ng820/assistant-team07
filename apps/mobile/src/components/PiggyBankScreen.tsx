import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { computeAllocatablePool, useLedger } from '../context/LedgerContext';
import { useThemeMode } from '../context/ThemeContext';
import { formatVndDigits } from '../format';
import { formatVnd, parseVnd, progressPercent, todayInVietnam } from '../savings/goal';
import { type, type ThemePalette } from '../theme';
import { formatShortDate } from '../types/transaction';
import { AppIcon, type AppIconName } from './AppIcon';
import type { GoalSaveResult } from './GoalEditorModal';
import { PiggyIllustration, PiggyMascot } from './PiggyIllustration';
import { SavingsHistory } from './savings/SavingsHistory';
import { SavingsPlanCard } from './savings/SavingsPlanCard';
import { useMovementKey } from './savings/useMovementKey';
import { WithdrawSavingsModal } from './savings/WithdrawSavingsModal';
import { VndAmountInput } from './VndAmountInput';
import { buildSavingsPlan } from '../savings/plan';

type Props = { today?: string; onOpenFinancialSetup?: () => void; isFocused?: boolean };

const ALLOCATION_PRESETS = [50_000, 100_000, 200_000] as const;

/** Piggy Bank savings screen ("Heo tiết kiệm") backed by live LedgerContext state. */
export function PiggyBankScreen({ today, onOpenFinancialSetup, isFocused = true }: Props) {
  const effectiveToday = useMemo(() => today ?? todayInVietnam(), [today]);
  const {
    activeGoal,
    availableBalance,
    safeToSpend,
    protectedFunds,
    savingsAllocated,
    savingsReserved,
    unpaidCommitments,
    spentToday,
    dailyBudgetLimit,
    isOfflineFallback,
    budgetSyncError,
    isBudgetAvailable,
    isBudgetReadOnly,
    isHydratingBudget,
    refreshBudgetAndGoal,
    allocateToActiveGoal,
    withdrawFromActiveGoal,
    savingsMovements,
    refreshSavingsMovements,
    savingsHistoryError,
  } = useLedger();
  const [allocating, setAllocating] = useState(false);
  /** Amount the form starts with, when the student taps "Cất phần của hôm nay". */
  const [suggestedVnd, setSuggestedVnd] = useState<number | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  // Another screen or the assistant may have moved money since the last visit.
  useEffect(() => {
    if (isFocused) void refreshSavingsMovements();
  }, [isFocused, refreshSavingsMovements]);
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const savedVnd = activeGoal?.allocated_amount ?? savingsAllocated;
  const percent = activeGoal ? progressPercent(activeGoal.target_amount, savedVnd) : 0;
  const isCompleted =
    activeGoal !== null &&
    (activeGoal.is_completed || activeGoal.allocated_amount >= activeGoal.target_amount);
  const allocatablePoolVnd = computeAllocatablePool(
    availableBalance,
    unpaidCommitments,
    savingsAllocated
  );
  const plan = activeGoal
    ? buildSavingsPlan({
        targetVnd: activeGoal.target_amount, savedVnd, deadline: activeGoal.deadline, today: effectiveToday,
        movements: savingsMovements ?? [],
      })
    : null;
  const startSaving = (amountVnd: number | null) => {
    setSuggestedVnd(amountVnd === null ? null : Math.min(amountVnd, Math.max(0, allocatablePoolVnd)) || null);
    setAllocating(true);
  };
  // Never present fixture/initial values as financial data before a real or cached budget loads.
  const shown = (value: number): number | null => (isBudgetAvailable ? value : null);

  async function handleAllocate(amountVnd: number, key: string): Promise<GoalSaveResult> {
    const result = await allocateToActiveGoal(amountVnd, effectiveToday, key);
    if (result.ok) {
      setAllocating(false);
      return { ok: true };
    }
    return { ok: false, error: result.error };
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text accessibilityRole="header" style={styles.title}>Tiết kiệm cùng heo đất</Text>
            <Text style={styles.caption}>Từng bước nhỏ, đến gần mục tiêu.</Text>
          </View>
          <PiggyMascot size={42} />
        </View>

        {isBudgetReadOnly && (isOfflineFallback || Boolean(budgetSyncError)) ? (
          <View
            testID="offline-fallback-banner"
            accessibilityRole="alert"
            style={styles.offlineBanner}
          >
            <View style={styles.offlineTextBlock}>
              <Text style={styles.offlineTitle}>Đang ở chế độ chỉ đọc</Text>
              <Text style={styles.offlineMessage}>
                {budgetSyncError ?? 'Không thể kết nối máy chủ. Đang hiển thị dữ liệu gần nhất.'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Thử lại"
              disabled={isHydratingBudget}
              onPress={() => {
                void refreshBudgetAndGoal();
                void refreshSavingsMovements();
              }}
              style={[styles.retryButton, isHydratingBudget && styles.disabled]}
            >
              <Text style={styles.retryText}>{isHydratingBudget ? 'Đang tải...' : 'Thử lại'}</Text>
            </Pressable>
          </View>
        ) : null}

        {activeGoal ? (
          <View style={styles.pigCard}>
            <View style={styles.goalHeaderRow}>
              <View style={styles.goalHeaderText}>
                <Text style={styles.goalTitle}>Mục tiêu hiện tại</Text>
                <Text style={styles.goalName}>{activeGoal.title}</Text>
              </View>
              {isCompleted ? (
                <View testID="goal-completed-badge" style={styles.completedBadge}>
                  <AppIcon name="check" color={palette.successText} size={14} />
                  <Text style={styles.completedText}>Đã đạt mục tiêu</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.pigContent}>
              <View style={styles.pig}><PiggyIllustration progress={percent} animate={isFocused} width={160} height={112} /></View>
              <View style={styles.savedRow}>
                <View style={styles.savedColumn}>
                  <Text style={styles.saved}>{formatVnd(savedVnd)}</Text>
                  <Text style={styles.caption}>Đã tiết kiệm được</Text>
                </View>
                <View style={styles.percentColumn}>
                  <Text style={styles.percent}>{percent}%</Text>
                  <Text style={styles.caption}>Hoàn thành mục tiêu</Text>
                </View>
              </View>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel="Tiến độ tiết kiệm"
                accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
                style={styles.track}
              >
                <View style={[styles.fill, { width: `${percent}%` }]} />
              </View>
              <Text style={styles.body}>
                trên mục tiêu {formatVnd(activeGoal.target_amount)} · hạn {formatShortDate(activeGoal.deadline)}
              </Text>
            </View>

            <View style={styles.goalActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đút heo"
                accessibilityState={{ disabled: isBudgetReadOnly }}
                disabled={isBudgetReadOnly}
                onPress={() => startSaving(null)}
                style={[styles.primaryAction, isBudgetReadOnly && styles.disabled]}
              >
                <Text style={styles.primaryActionText}>+ Đút heo</Text>
              </Pressable>
              <Pressable
                testID="withdraw-savings-button"
                accessibilityRole="button"
                accessibilityLabel="Rút tiền tiết kiệm"
                accessibilityState={{ disabled: isBudgetReadOnly || savedVnd <= 0 }}
                disabled={isBudgetReadOnly || savedVnd <= 0}
                onPress={() => setWithdrawing(true)}
                style={[styles.secondaryAction, (isBudgetReadOnly || savedVnd <= 0) && styles.disabled]}
              >
                <Text style={styles.secondaryActionText}>Rút tiền</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View testID="empty-goal-card" style={styles.pigCard}>
            <Text style={styles.goalTitle}>Chưa có mục tiêu tiết kiệm</Text>
            <Text style={styles.body}>
              Đặt một mục tiêu để theo dõi tiến độ và tự động bảo vệ khoản tiền dành dụm của bạn.
            </Text>
            <View style={styles.pig}><PiggyIllustration animate={isFocused} /></View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mở thiết lập tài chính"
              accessibilityState={{ disabled: isBudgetReadOnly || !onOpenFinancialSetup }}
              disabled={isBudgetReadOnly || !onOpenFinancialSetup}
              onPress={onOpenFinancialSetup}
              style={[styles.primaryAction, isBudgetReadOnly && styles.disabled]}
            >
              <Text style={styles.primaryActionText}>Mở thiết lập tài chính</Text>
            </Pressable>
          </View>
        )}

        {activeGoal && plan ? (
          <SavingsPlanCard
            plan={plan}
            deadline={activeGoal.deadline}
            isTodayKnown={savingsMovements !== null && savingsHistoryError === null}
            dailyLimitVnd={shown(dailyBudgetLimit)}
            disabled={isBudgetReadOnly}
            onSave={startSaving}
          />
        ) : null}

        <Text accessibilityRole="header" style={styles.heading}>Chỉ số tài chính hôm nay</Text>
        <View style={styles.metrics}>
          <Metric label="Tiền còn lại (Safe-to-Spend)" shortLabel="Tiền còn lại" value={shown(safeToSpend)} icon="wallet" tone={palette.primary} />
          <Metric label="Tiền đã chi hôm nay" shortLabel="Đã chi" value={shown(spentToday)} icon="receipt" tone={palette.warningText} />
          <Metric label="Hạn mức trong ngày" shortLabel="Hạn mức" value={shown(dailyBudgetLimit)} icon="target" tone={palette.accentPurple} />
        </View>

        <Text accessibilityRole="header" style={styles.heading}>Quỹ được bảo vệ</Text>
        <View testID="protected-funds-card" style={styles.protectedCard}>
          <BreakdownRow label="Đã đút heo" value={shown(savingsAllocated)} />
          <BreakdownRow label="Dự phòng tiết kiệm kỳ này" value={shown(savingsReserved)} />
          <BreakdownRow label="Khoản cố định chưa thanh toán" value={shown(unpaidCommitments)} />
          <View style={styles.divider} />
          <BreakdownRow label="Tổng quỹ được bảo vệ" value={shown(protectedFunds)} emphasize />
        </View>

        {activeGoal ? (
          <>
            <Text accessibilityRole="header" style={styles.heading}>Lịch sử nạp và rút</Text>
            <SavingsHistory
              movements={savingsMovements}
              error={savingsHistoryError}
              // While the whole budget is offline, the banner above retries both.
              onRetry={isBudgetReadOnly ? undefined : () => void refreshSavingsMovements()}
            />
          </>
        ) : null}
      </ScrollView>

      {allocating && activeGoal ? (
        <AllocateSavingsModal
          goalTitle={activeGoal.title}
          allocatablePoolVnd={allocatablePoolVnd}
          safeToSpendVnd={safeToSpend}
          savingsReservedVnd={savingsReserved}
          initialVnd={suggestedVnd}
          onCancel={() => setAllocating(false)}
          onConfirm={handleAllocate}
        />
      ) : null}
      {withdrawing && activeGoal ? (
        <WithdrawSavingsModal
          goalTitle={activeGoal.title}
          targetVnd={activeGoal.target_amount}
          savedVnd={savedVnd}
          deadline={activeGoal.deadline}
          today={effectiveToday}
          onCancel={() => setWithdrawing(false)}
          onConfirm={async (amountVnd, reason, key) => {
            const result = await withdrawFromActiveGoal(amountVnd, reason, effectiveToday, key);
            if (result.ok) setWithdrawing(false);
            return result;
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

function AllocateSavingsModal({
  goalTitle,
  allocatablePoolVnd,
  safeToSpendVnd,
  savingsReservedVnd,
  initialVnd,
  onCancel,
  onConfirm,
}: {
  goalTitle: string;
  allocatablePoolVnd: number;
  safeToSpendVnd: number;
  savingsReservedVnd: number;
  initialVnd: number | null;
  onCancel: () => void;
  onConfirm: (amountVnd: number, key: string) => Promise<GoalSaveResult>;
}) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [amountText, setAmountText] = useState(initialVnd ? formatVndDigits(initialVnd) : '');
  const { key, renew } = useMovementKey();
  const changeAmount = (text: string) => {
    setAmountText(text);
    renew();
    if (submitError) setSubmitError(null);
  };
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const parsedAmount = parseVnd(amountText);
  const poolEmpty = allocatablePoolVnd <= 0;
  const validationError = poolEmpty
    ? 'Hiện không còn tiền khả dụng (0 ₫) để đút heo.'
    : amountText.trim().length > 0 && parsedAmount === null
      ? 'Nhập số tiền nguyên dương hợp lệ (VND).'
      : parsedAmount !== null && parsedAmount > allocatablePoolVnd
        ? `Số tiền vượt quá mức khả dụng (${formatVnd(allocatablePoolVnd)}).`
        : null;
  const canConfirm = !poolEmpty && parsedAmount !== null && validationError === null && !isSubmitting;

  async function handleSubmit() {
    if (!canConfirm || parsedAmount === null) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await onConfirm(parsedAmount, key);
      if (!result.ok) {
        setSubmitError(result.error ?? 'Không thể đút heo lúc này.');
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message
          ? error.message
          : 'Không thể đút heo lúc này.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      testID="allocate-savings-modal"
      visible
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isSubmitting) onCancel();
      }}
    >
      <View style={styles.modalOverlay}>
        <View accessibilityViewIsModal style={styles.modalSheet}>
          <Text accessibilityRole="header" style={styles.heading}>Thêm tiền vào heo</Text>
          <Text style={styles.body}>Cộng vào mục tiêu “{goalTitle}”.</Text>
          {parsedAmount !== null ? <Text style={styles.poolHint}>+{formatVnd(parsedAmount)}</Text> : null}
          <Text style={styles.poolHint}>
            Khả dụng để đút heo: {formatVnd(allocatablePoolVnd)}
          </Text>
          <Text style={styles.caption}>
            {safeToSpendVnd + savingsReservedVnd === allocatablePoolVnd
              ? `(Safe-to-Spend ${formatVnd(safeToSpendVnd)} + dự phòng tiết kiệm ${formatVnd(savingsReservedVnd)})`
              : 'Giới hạn bởi tiền mặt còn lại sau khoản cố định và tiền đã đút heo.'}
          </Text>

          <VndAmountInput
            accessibilityLabel="Số tiền đút heo"
            placeholder="Nhập số tiền VND"
            placeholderTextColor={palette.muted}
            value={amountText}
            onChangeText={changeAmount}
            editable={!isSubmitting && !poolEmpty}
            style={styles.input}
          />

          <View style={styles.presetRow}>
            {ALLOCATION_PRESETS.map((preset) => (
              <Pressable
                key={preset}
                accessibilityRole="button"
                accessibilityLabel={`Chọn ${formatVnd(preset)}`}
                disabled={isSubmitting || poolEmpty}
                onPress={() => changeAmount(formatVndDigits(preset))}
                style={[styles.presetChip, (isSubmitting || poolEmpty) && styles.disabled]}
              >
                <Text style={styles.presetText}>{formatVnd(preset)}</Text>
              </Pressable>
            ))}
          </View>

          {validationError ? (
            <Text accessibilityRole="alert" style={styles.errorText}>{validationError}</Text>
          ) : null}
          {submitError ? (
            <Text accessibilityRole="alert" style={styles.errorText}>{submitError}</Text>
          ) : null}

          <View style={styles.modalActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hủy đút heo"
              disabled={isSubmitting}
              onPress={onCancel}
              style={styles.secondaryAction}
            >
              <Text style={styles.secondaryActionText}>Hủy</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Xác nhận đút heo"
              accessibilityState={{ disabled: !canConfirm, busy: isSubmitting }}
              disabled={!canConfirm}
              onPress={() => {
                void handleSubmit();
              }}
              style={[styles.primaryAction, !canConfirm && styles.disabled]}
            >
              <Text style={styles.primaryActionText}>
                {isSubmitting ? 'Đang lưu...' : 'Xác nhận đút heo'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const UNAVAILABLE_LABEL = 'chưa có dữ liệu';
const UNAVAILABLE_VALUE = '—';

function Metric({ label, shortLabel, value, icon, tone }: { label: string; shortLabel: string; value: number | null; icon: AppIconName; tone: string }) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View accessibilityLabel={`${label}: ${value === null ? UNAVAILABLE_LABEL : formatVnd(value)}`} style={styles.metric}>
      <View style={[styles.metricIcon, { backgroundColor: palette.primaryTint }]}><AppIcon name={icon} color={tone} size={17} /></View>
      <Text style={[styles.caption, { color: tone }]} numberOfLines={1}>{shortLabel}</Text>
      <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value === null ? UNAVAILABLE_VALUE : formatVnd(value)}</Text>
    </View>
  );
}

function BreakdownRow({
  label,
  value,
  emphasize = false,
}: {
  label: string;
  value: number | null;
  emphasize?: boolean;
}) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View accessibilityLabel={`${label}: ${value === null ? UNAVAILABLE_LABEL : formatVnd(value)}`} style={styles.breakdownRow}>
      <Text style={emphasize ? styles.breakdownLabelBold : styles.breakdownLabel}>{label}</Text>
      <Text style={emphasize ? styles.breakdownValueBold : styles.breakdownValue}>{value === null ? UNAVAILABLE_VALUE : formatVnd(value)}</Text>
    </View>
  );
}

const makeStyles = (palette: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  content: { padding: 16, gap: 12, paddingBottom: 42 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerText: { flex: 1, gap: 2 },
  title: { ...type.title, fontSize: 21, lineHeight: 27, color: palette.text },
  heading: { ...type.subheading, fontWeight: '700', color: palette.text },
  body: { ...type.caption, color: palette.muted },
  caption: { ...type.caption, fontSize: 11, lineHeight: 16, color: palette.muted },
  goalHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  goalHeaderText: { flex: 1, gap: 2 },
  goalTitle: { ...type.bodyBold, color: palette.text },
  goalName: { ...type.caption, color: palette.muted },
  completedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: palette.successSoft, borderColor: palette.successText, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  completedText: { ...type.captionBold, fontSize: 11, color: palette.successText },
  pigCard: { backgroundColor: palette.surface, borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: palette.borderStrong },
  pigContent: { gap: 7 },
  pig: { minHeight: 120, paddingVertical: 4, borderRadius: 13, backgroundColor: palette.primarySoft, alignItems: 'center', justifyContent: 'center' },
  savedRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  savedColumn: { flex: 1, gap: 3 },
  percentColumn: { alignItems: 'flex-end', gap: 3 },
  saved: { ...type.title, fontSize: 25, lineHeight: 31, color: palette.text },
  track: { alignSelf: 'stretch', height: 9, borderRadius: 5, backgroundColor: palette.borderStrong, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: palette.primary, borderRadius: 5 },
  percent: { ...type.title, fontSize: 24, lineHeight: 30, color: palette.primary },
  goalActions: { flexDirection: 'row', gap: 8 },
  primaryAction: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: palette.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryActionText: { ...type.bodyBold, color: palette.surface },
  secondaryAction: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: palette.primaryTint, borderWidth: 1, borderColor: palette.primaryLight, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryActionText: { ...type.bodyBold, color: palette.primary },
  disabled: { opacity: 0.5 },
  offlineBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: palette.warningSoft, borderWidth: 1, borderColor: palette.warningText, borderRadius: 14, padding: 12 },
  offlineTextBlock: { flex: 1, gap: 2 },
  offlineTitle: { ...type.captionBold, color: palette.warningText },
  offlineMessage: { ...type.caption, color: palette.text },
  retryButton: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.warningText, alignItems: 'center', justifyContent: 'center' },
  retryText: { ...type.captionBold, color: palette.warningText },
  metrics: { flexDirection: 'row', gap: 7 },
  metric: { flex: 1, minWidth: 0, backgroundColor: palette.surface, borderRadius: 13, padding: 9, gap: 5, borderWidth: 1, borderColor: palette.border },
  metricIcon: { width: 29, height: 29, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  metricValue: { ...type.bodyBold, fontSize: 13, color: palette.text },
  protectedCard: { backgroundColor: palette.surface, borderRadius: 14, padding: 14, gap: 9, borderWidth: 1, borderColor: palette.borderStrong },
  breakdownRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  breakdownLabel: { ...type.caption, color: palette.muted, flex: 1 },
  breakdownValue: { ...type.body, fontWeight: '600', color: palette.text, fontSize: 13 },
  breakdownLabelBold: { ...type.bodyBold, color: palette.text, flex: 1 },
  breakdownValueBold: { ...type.bodyBold, color: palette.primary, fontSize: 14 },
  divider: { height: 1, backgroundColor: palette.border },
  modalOverlay: { flex: 1, backgroundColor: palette.overlay, justifyContent: 'center', padding: 16 },
  modalSheet: { backgroundColor: palette.surface, borderRadius: 18, padding: 16, gap: 10, borderWidth: 1, borderColor: palette.borderStrong },
  poolHint: { ...type.bodyBold, color: palette.primary },
  input: { ...type.body, minHeight: 48, borderWidth: 1, borderColor: palette.borderStrong, backgroundColor: palette.background, borderRadius: 12, paddingHorizontal: 12, color: palette.text },
  presetRow: { flexDirection: 'row', gap: 6 },
  presetChip: { flex: 1, minHeight: 48, borderRadius: 10, backgroundColor: palette.primaryTint, borderWidth: 1, borderColor: palette.primaryLight, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  presetText: { ...type.captionBold, fontSize: 11, color: palette.primary },
  errorText: { ...type.caption, color: palette.dangerText },
  modalActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
});
