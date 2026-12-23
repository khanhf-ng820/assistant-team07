import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { useAppActions } from '../../planner/useAppActions';
import { radius, typography } from '../../theme';
import { AppIcon } from '../AppIcon';
import { PressableScale } from '../PressableScale';
import { SolutionCard } from './SolutionCard';
import { useSolutions } from './useSolutions';

/** Solutions for the student's current numbers, each with the change that carries it out. */
export function SolutionPanel({ limit, askGemini, onAskPlan }: {
  limit?: number; askGemini?: boolean; onAskPlan?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const appActions = useAppActions();
  const { items, isFromGemini } = useSolutions(appActions, askGemini);
  // Keeps the write key of a change stable while the panel is open, and different the next time.
  const [panelId] = useState(() => `solution-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);

  return (
    <View style={styles.panel} testID="solution-panel">
      {items.length === 0 ? (
        <Text style={styles.empty}>Đang chờ dữ liệu ngân sách.</Text>
      ) : (
        <Text style={styles.source} testID="solution-source">
          {isFromGemini ? 'Gemini phân tích chi tiêu tuần này' : 'Tính từ sổ chi của bạn'}
        </Text>
      )}
      {items.slice(0, limit).map((solution) => (
        <SolutionCard
          // New numbers make a new card, so an old confirmation never stays under new advice.
          key={`${solution.id}-${solution.title}`}
          solution={solution}
          groupId={`${panelId}-${solution.id}`}
          appActions={appActions}
        />
      ))}
      {onAskPlan ? (
        <PressableScale testID="solution-ask-plan" accessibilityRole="button" onPress={onAskPlan} style={styles.ask}>
          <AppIcon name="spark" size={18} color={palette.primary} />
          <Text style={styles.askText}>Nhờ trợ lý lập kế hoạch</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    panel: { gap: 10 },
    source: { ...typography.caption, color: colors.muted },
    empty: { ...typography.caption, color: colors.muted },
    ask: {
      minHeight: 48, flexDirection: 'row', gap: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
      alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, paddingHorizontal: 12,
    },
    askText: { ...typography.captionBold, color: colors.primary },
  });
