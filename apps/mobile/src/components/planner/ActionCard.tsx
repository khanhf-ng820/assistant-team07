import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { BUDGET_READ_ONLY_MESSAGE, useOptionalLedger } from '../../context/LedgerContext';
import { describeAction, writesBudget } from '../../planner/appActions';
import type { AppAction } from '../../planner/commands';
import type { AppActions, RunOptions } from '../../planner/useAppActions';
import { radius, typography } from '../../theme';
import { AppIcon, type AppIconName } from '../AppIcon';
import { PressableScale } from '../PressableScale';
import { HabitEditorSheet, PlanEditorSheet } from './PlannerSheets';

const ICONS: Record<AppAction['type'], AppIconName> = {
  navigate: 'route', set_goal: 'target', set_daily_limit: 'wallet', add_plan: 'calendar', add_habit: 'repeat',
  update_habit: 'repeat', remove_habit: 'trash', record: 'receipt',
};

type Status = 'open' | 'busy' | 'done' | 'cancelled';

/** One proposed change from chat or voice. Nothing is saved before the student confirms. */
export function ActionCard({ action, actionId, actions, source, onDone, onCancel, cancelLabel = 'Hủy' }: {
  action: AppAction; actionId: string; actions: AppActions; source: RunOptions['source'];
  onDone?: () => void; onCancel?: () => void; cancelLabel?: string;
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
  // State updates one render late, so a double tap needs its own guard.
  const isRunning = useRef(false);
  const isNavigation = action.type === 'navigate';
  const isReadOnly = writesBudget(action) && Boolean(ledger?.isBudgetReadOnly);
  const canConfirm = !(action.type === 'set_goal' && summary.rows.length === 0);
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
    const result = await actions.run(action, { key: actionId, source, confirmLargeAmount: confirmLarge });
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
              accessibilityRole="button" accessibilityState={{ disabled: status === 'busy' || isReadOnly }}
              disabled={status === 'busy' || isReadOnly} onPress={() => void confirm()}
              style={[styles.button, action.type === 'remove_habit' ? styles.danger : styles.primary, isReadOnly && styles.disabled]}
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
