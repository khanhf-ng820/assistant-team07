import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import {
  BUDGET_READ_ONLY_MESSAGE, MAX_WITHDRAWAL_REASON_LENGTH, MIN_WITHDRAWAL_REASON_LENGTH, useOptionalLedger,
} from '../../context/LedgerContext';
import { describeAction, writesBudget } from '../../planner/appActions';
import type { AppAction } from '../../planner/commands';
import type { AppActions, RunOptions } from '../../planner/useAppActions';
import { radius, typography } from '../../theme';
import { AppIcon, type AppIconName } from '../AppIcon';
import { PressableScale } from '../PressableScale';
import { HabitEditorSheet, PlanEditorSheet } from './PlannerSheets';

const ICONS: Record<AppAction['type'], AppIconName> = {
  navigate: 'route', set_goal: 'target', set_daily_limit: 'wallet', add_plan: 'calendar', add_habit: 'repeat',
  update_habit: 'repeat', remove_habit: 'trash', record: 'receipt', save_money: 'piggy', withdraw_savings: 'piggy',
  set_day_limit: 'clock', update_plan: 'calendar', remove_plan: 'trash', remove_entry: 'trash', set_theme: 'moon',
  set_bubble: 'spark',
};
const REMOVALS: ReadonlySet<AppAction['type']> = new Set(['remove_habit', 'remove_plan', 'remove_entry']);
/** Common reasons, so a withdrawal takes one tap more and not a typed sentence. */
export const WITHDRAWAL_REASONS = ['Đóng học phí', 'Khám bệnh', 'Việc gia đình', 'Sửa xe, sửa máy'] as const;

type Status = 'open' | 'busy' | 'done' | 'cancelled';

/** One proposed change from chat or voice. Nothing is saved before the student confirms. */
export function ActionCard({
  action, actionId, actions, source, onDone, onCancel, cancelLabel = 'Hủy', autoConfirm = false, onSettled,
}: {
  action: AppAction; actionId: string; actions: AppActions; source: RunOptions['source'];
  onDone?: () => void; onCancel?: () => void; cancelLabel?: string;
  /** Confirms this card as soon as it becomes true, as part of "Đồng ý tất cả". */
  autoConfirm?: boolean;
  /** The automatic confirmation ended, with or without a change. */
  onSettled?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const ledger = useOptionalLedger();
  // The card keeps showing what was agreed even after the change moves "before" to "after".
  const [summary] = useState(() => describeAction(action, actions.context));
  const [status, setStatus] = useState<Status>('open');
  const [error, setError] = useState<string | null>(null);
  const [confirmLarge, setConfirmLarge] = useState(false);
  const [editing, setEditing] = useState(false);
  const needsReason = action.type === 'withdraw_savings';
  const [reason, setReason] = useState(action.type === 'withdraw_savings' ? (action.reason ?? '') : '');
  const hasReason = !needsReason || reason.trim().length >= MIN_WITHDRAWAL_REASON_LENGTH;
  // State updates one render late, so a double tap needs its own guard.
  const isRunning = useRef(false);
  const isNavigation = action.type === 'navigate';
  const isReadOnly = writesBudget(action) && Boolean(ledger?.isBudgetReadOnly);
  const canConfirm = !summary.blocked && !(action.type === 'set_goal' && summary.rows.length === 0);
  const isDisabled = status === 'busy' || isReadOnly || !hasReason;
  const canEdit = action.type === 'add_plan' || action.type === 'add_habit' || action.type === 'update_habit' || (action.type === 'record' && Boolean(ledger));

  const finish = () => {
    setStatus('done');
    setError(null);
    onDone?.();
  };
  const confirm = async () => {
    if (isRunning.current) return;
    if (isNavigation) return actions.open(action);
    isRunning.current = true;
    setStatus('busy');
    setError(null);
    const result = await actions.run(action, {
      key: actionId, source, confirmLargeAmount: confirmLarge, ...(needsReason ? { reason: reason.trim() } : {}),
    });
    isRunning.current = false;
    if (result.ok) return finish();
    setStatus('open');
    setError(result.error);
    if (result.needsLargeConfirmation) setConfirmLarge(true);
  };
  const edit = () => {
    if (action.type !== 'record') return setEditing(true);
    ledger?.openManualEntry({
      amount: String(action.amountVnd), categoryId: action.categoryId, note: action.title, date: action.date, kind: action.kind,
    });
    setStatus('cancelled');
    onCancel?.();
  };
  const cancel = () => {
    setStatus('cancelled');
    onCancel?.();
  };

  // Runs after the previous step was rendered, so each step starts from the numbers the last one left.
  const settle = async () => {
    if (status === 'open' && canConfirm && !isDisabled && !isNavigation) await confirm();
    onSettled?.();
  };
  const settleRef = useRef(settle);
  useEffect(() => {
    settleRef.current = settle;
  });
  useEffect(() => {
    if (autoConfirm) void settleRef.current();
  }, [autoConfirm]);

  return (
    <View style={styles.card} testID={`action-card-${action.type}`}>
      <View style={styles.header}>
        <View style={styles.icon}>
          <AppIcon name={ICONS[action.type]} size={20} color={palette.primary} />
        </View>
        <Text style={styles.heading}>{summary.heading}</Text>
      </View>
      {summary.rows.map((row) => (
        <View key={row.label} style={styles.row}>
          <Text style={styles.label}>{row.label}</Text>
          <Text style={styles.value}>{row.value}</Text>
        </View>
      ))}
      {summary.warning && status !== 'done' ? <Text style={styles.warning}>{summary.warning}</Text> : null}
      {needsReason && canConfirm && (status === 'open' || status === 'busy') ? (
        <View style={styles.reasonBlock}>
          <Text style={styles.reasonLabel}>Lý do rút (bắt buộc)</Text>
          <View style={styles.reasonChips}>
            {WITHDRAWAL_REASONS.map((item) => (
              <PressableScale
                key={item} accessibilityRole="button" accessibilityState={{ selected: reason === item }}
                disabled={status === 'busy'} onPress={() => setReason(item)}
                style={[styles.reasonChip, reason === item && styles.reasonChipSelected]}
              >
                <Text style={[styles.reasonChipText, reason === item && styles.reasonChipTextSelected]}>{item}</Text>
              </PressableScale>
            ))}
          </View>
          <TextInput
            testID="action-reason" accessibilityLabel="Lý do rút tiết kiệm" value={reason} onChangeText={setReason}
            editable={status !== 'busy'} maxLength={MAX_WITHDRAWAL_REASON_LENGTH} multiline submitBehavior="blurAndSubmit"
            placeholder="Hoặc tự nhập lý do" placeholderTextColor={palette.muted} style={styles.reasonInput}
          />
        </View>
      ) : null}
      {isReadOnly && status === 'open' && !ledger?.isHydratingBudget ? (
        <Text style={styles.warning} testID="action-read-only">{BUDGET_READ_ONLY_MESSAGE}</Text>
      ) : null}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      {status === 'done' ? (
        <View style={styles.status} accessibilityLiveRegion="polite">
          <AppIcon name="check" size={18} color={palette.primary} />
          <Text style={styles.doneText}>{summary.doneLabel}</Text>
        </View>
      ) : status === 'cancelled' ? (
        <Text style={styles.cancelled}>Đã hủy</Text>
      ) : (
        <View style={styles.actions}>
          {isNavigation ? null : (
            <PressableScale accessibilityRole="button" disabled={status === 'busy'} onPress={cancel} style={styles.button} testID="action-cancel">
              <Text style={styles.buttonText}>{cancelLabel}</Text>
            </PressableScale>
          )}
          {canEdit ? (
            <PressableScale
              accessibilityRole="button" accessibilityState={{ disabled: status === 'busy' || isReadOnly }}
              disabled={status === 'busy' || isReadOnly} onPress={edit}
              style={[styles.button, isReadOnly && styles.disabled]} testID="action-edit"
            >
              <Text style={styles.buttonText}>Sửa</Text>
            </PressableScale>
          ) : null}
          {canConfirm ? (
            <PressableScale
              accessibilityRole="button" accessibilityState={{ disabled: isDisabled }}
              disabled={isDisabled} onPress={() => void confirm()}
              style={[styles.button, REMOVALS.has(action.type) ? styles.danger : styles.primary, (isReadOnly || !hasReason) && styles.disabled]}
              testID="action-confirm"
            >
              <Text style={[styles.buttonText, styles.primaryText]}>
                {status === 'busy' ? 'Đang lưu…' : confirmLarge ? 'Xác nhận khoản lớn' : summary.confirmLabel}
              </Text>
            </PressableScale>
          ) : null}
        </View>
      )}
      {editing && action.type === 'add_plan' ? (
        <PlanEditorSheet
          startDate={action.draft.startDate} initial={action.draft} source={source}
          onClose={() => setEditing(false)} onSaved={finish}
        />
      ) : null}
      {editing && (action.type === 'add_habit' || action.type === 'update_habit') ? (
        <HabitEditorSheet
          habit={action.type === 'update_habit' ? actions.planner.habits.find(({ id }) => id === action.habitId) : undefined}
          initial={action.draft} onClose={() => setEditing(false)} onSaved={finish}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 14, gap: 10 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    heading: { ...typography.bodyBold, color: colors.text, flex: 1 },
    row: { flexDirection: 'row', gap: 12 },
    label: { ...typography.caption, color: colors.muted, width: 78 },
    value: { ...typography.captionBold, color: colors.text, flex: 1, textAlign: 'right' },
    warning: { ...typography.caption, color: colors.warningText, backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: 10 },
    error: { ...typography.caption, color: colors.dangerText },
    reasonBlock: { gap: 8 },
    reasonLabel: { ...typography.captionBold, color: colors.text },
    reasonChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    reasonChip: {
      minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1,
      borderColor: colors.border,
    },
    reasonChipSelected: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
    reasonChipText: { ...typography.caption, color: colors.text },
    reasonChipTextSelected: { ...typography.captionBold, color: colors.primary },
    reasonInput: {
      ...typography.body, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
      paddingHorizontal: 12, paddingVertical: 10, color: colors.text, backgroundColor: colors.background,
    },
    status: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
    doneText: { ...typography.captionBold, color: colors.primary },
    cancelled: { ...typography.caption, color: colors.muted },
    actions: { flexDirection: 'row', gap: 8 },
    button: {
      flex: 1, minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center',
      justifyContent: 'center', paddingHorizontal: 6,
    },
    buttonText: { ...typography.captionBold, color: colors.text, textAlign: 'center' },
    primary: { backgroundColor: colors.primaryButton, borderColor: colors.primaryButton, flex: 1.5 },
    danger: { backgroundColor: colors.danger, borderColor: colors.danger, flex: 1.5 },
    primaryText: { color: colors.background },
    disabled: { opacity: 0.45 },
  });
