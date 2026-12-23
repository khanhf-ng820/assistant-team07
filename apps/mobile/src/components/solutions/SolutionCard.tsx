import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useOptionalLedger } from '../../context/LedgerContext';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import type { Solution } from '../../planner/solutions';
import type { AppActions } from '../../planner/useAppActions';
import { radius, typography } from '../../theme';
import { AppIcon, type AppIconName } from '../AppIcon';
import { ActionGroup } from '../planner/ActionGroup';
import { PressableScale } from '../PressableScale';

const TONES: Record<Solution['tone'], { readonly label: string; readonly icon: AppIconName }> = {
  warning: { label: 'Cần xử lý', icon: 'alert' },
  info: { label: 'Nên làm', icon: 'target' },
  positive: { label: 'Đang tốt', icon: 'check' },
};

/** A problem, how to solve it, and a button that has the app do its part. */
export function SolutionCard({ solution, groupId, appActions }: {
  solution: Solution; groupId: string; appActions: AppActions | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const [applying, setApplying] = useState(false);
  const ledger = useOptionalLedger();
  const tone = TONES[solution.tone];
  const isWarning = solution.tone === 'warning';
  const color = isWarning ? palette.warningText : palette.primary;

  return (
    <View style={styles.card} testID={`solution-${solution.id}`}>
      <View style={styles.header}>
        <View style={[styles.icon, isWarning && styles.iconWarning]}>
          <AppIcon name={tone.icon} size={20} color={color} />
        </View>
        <View style={styles.headerText}>
          <Text style={[styles.tone, { color }]}>{tone.label}</Text>
          <Text style={styles.title}>{solution.title}</Text>
        </View>
      </View>
      <Text style={styles.problem}>{solution.problem}</Text>
      {solution.steps.map((step, index) => (
        <View key={step} style={styles.step}>
          <Text style={styles.stepNumber}>{index + 1}</Text>
          <Text style={styles.stepText}>{step}</Text>
        </View>
      ))}
      {appActions && solution.actions.length > 0 ? (
        applying ? (
          <ActionGroup
            actions={solution.actions} groupId={groupId} appActions={appActions} source="chat"
            // The new numbers may replace this card at once, so the result is also shown outside it.
            onApplied={() => ledger?.showSuccessToast('Trợ lý đã áp dụng thay đổi')}
          />
        ) : (
          <PressableScale
            testID={`solution-apply-${solution.id}`}
            accessibilityRole="button"
            onPress={() => setApplying(true)}
            style={styles.apply}
          >
            <Text style={styles.applyText}>Để trợ lý làm giúp</Text>
          </PressableScale>
        )
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    iconWarning: { backgroundColor: colors.warningSoft },
    headerText: { flex: 1, gap: 2 },
    tone: { ...typography.captionBold },
    title: { ...typography.bodyBold, color: colors.text },
    problem: { ...typography.caption, color: colors.muted },
    step: { flexDirection: 'row', gap: 10 },
    stepNumber: { ...typography.captionBold, color: colors.primary, minWidth: 14 },
    stepText: { ...typography.caption, color: colors.text, flex: 1 },
    apply: {
      minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryTint,
      alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
    },
    applyText: { ...typography.bodyBold, color: colors.primary },
  });
