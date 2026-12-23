import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { formatVnd } from '../../format';
import type { SavingsPlan } from '../../savings/plan';
import { radius, typography } from '../../theme';
import { formatShortDate } from '../../types/transaction';
import { AppIcon } from '../AppIcon';
import { PressableScale } from '../PressableScale';

/** What the goal asks for each day and month, and what is left to do today. */
export function SavingsPlanCard({ plan, deadline, isTodayKnown, dailyLimitVnd, disabled, isAutomatic = false, onSave }: {
  plan: SavingsPlan; deadline: string;
  /** False while the deposits of today have not been read; asking to save again would be wrong then. */
  isTodayKnown: boolean; dailyLimitVnd: number | null; disabled: boolean;
  /** The day's share goes into the jar by itself when the day ends. */
  isAutomatic?: boolean;
  onSave: (amountVnd: number) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  if (plan.status === 'completed') return null;

  if (plan.dailyVnd === null || plan.monthlyVnd === null) {
    return (
      <View style={styles.card} testID="savings-plan-card">
        <Text accessibilityRole="header" style={styles.title}>Mục tiêu đã quá hạn</Text>
        <Text style={styles.body}>
          Còn thiếu {formatVnd(plan.remainingVnd)}, hạn {formatShortDate(deadline)} đã qua. Nhắn trợ lý “dời hạn mục tiêu đến …” để tính lại
          số tiền mỗi ngày.
        </Text>
      </View>
    );
  }

  const isSavedToday = plan.missingTodayVnd === 0;
  return (
    <View style={styles.card} testID="savings-plan-card">
      <Text accessibilityRole="header" style={styles.title}>Dự kiến cần để dành</Text>
      <View style={styles.tiles}>
        <Tile label="Mỗi ngày" value={plan.dailyVnd} testID="savings-plan-daily" />
        <Tile label="Mỗi tháng" value={plan.monthlyVnd} testID="savings-plan-monthly" />
      </View>
      <Text style={styles.body}>
        {plan.savingDays > 0 ? `Còn ${plan.savingDays} ngày để đủ thêm ${formatVnd(plan.remainingVnd)}.` : `Hôm nay là hạn, còn thiếu ${formatVnd(plan.remainingVnd)}.`}
        {plan.expectedDate ? ` Theo nhịp gần đây, bạn đạt mục tiêu khoảng ${formatShortDate(plan.expectedDate)}.` : ''}
      </Text>

      <Text style={styles.subtitle}>Việc cần làm hôm nay</Text>
      {isTodayKnown ? <Task
        done={isSavedToday}
        text={
          isSavedToday
            ? `Đã cất ${formatVnd(plan.savedTodayVnd)}, đủ cho hôm nay`
            : isAutomatic
              ? `Còn dư thì cuối ngày heo tự cất ${formatVnd(plan.missingTodayVnd)}`
            : plan.savedTodayVnd > 0
              ? `Cất thêm ${formatVnd(plan.missingTodayVnd)} (đã cất ${formatVnd(plan.savedTodayVnd)})`
              : `Cất ${formatVnd(plan.missingTodayVnd)} vào heo`
        }
      /> : null}
      {dailyLimitVnd === null ? null : dailyLimitVnd === 0 ? (
        <Task done={false} text="Hôm nay không còn tiền để chi: heo và khoản cố định đang giữ hết" />
      ) : <Task done={false} text={`Chi không quá ${formatVnd(dailyLimitVnd)}`} />}
      {isTodayKnown ? <Text style={styles.body}>Tháng này đã cất {formatVnd(plan.savedThisMonthVnd)}.</Text> : null}

      {isSavedToday || !isTodayKnown || isAutomatic ? null : (
        <PressableScale
          testID="savings-plan-save"
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => onSave(plan.missingTodayVnd)}
          style={[styles.button, disabled && styles.disabled]}
        >
          <Text style={styles.buttonText}>Cất phần của hôm nay</Text>
        </PressableScale>
      )}
    </View>
  );
}

function Tile({ label, value, testID }: { label: string; value: number; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text testID={testID} style={styles.tileValue}>{formatVnd(value)}</Text>
    </View>
  );
}

function Task({ done, text }: { done: boolean; text: string }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  return (
    <View style={styles.task}>
      <View style={[styles.box, done && styles.boxDone]}>
        {done ? <AppIcon name="check" size={13} color={palette.onPrimary} /> : null}
      </View>
      <Text style={styles.taskText}>{text}</Text>
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
    title: { ...typography.bodyBold, color: colors.text },
    subtitle: { ...typography.captionBold, color: colors.text },
    body: { ...typography.caption, color: colors.muted },
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    tile: { flexGrow: 1, flexBasis: 130, backgroundColor: colors.primaryTint, borderRadius: radius.md, padding: 12, gap: 2 },
    tileLabel: { ...typography.caption, color: colors.muted },
    tileValue: { ...typography.subheading, color: colors.primary },
    task: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    box: {
      width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center',
      justifyContent: 'center',
    },
    boxDone: { backgroundColor: colors.primary },
    taskText: { ...typography.body, color: colors.text, flex: 1 },
    button: {
      minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryTint,
      alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
    },
    buttonText: { ...typography.bodyBold, color: colors.primary },
    disabled: { opacity: 0.5 },
  });
