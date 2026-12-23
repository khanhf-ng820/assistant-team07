import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { ACTION_META } from '../../planner/actionMeta';
import type { AppAction } from '../../planner/commands';
import type { AppActions, RunOptions } from '../../planner/useAppActions';
import { radius, typography } from '../../theme';
import { PressableScale } from '../PressableScale';
import { ActionCard } from './ActionCard';

/** The cards of one answer, with one button for all steps when there are several. */
export function ActionGroup({ actions, groupId, appActions, source, onApplied }: {
  actions: readonly AppAction[]; groupId: string; appActions: AppActions; source: RunOptions['source'];
  /** Called for every step that was carried out. */
  onApplied?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  /** The step being confirmed by "Đồng ý tất cả"; the next starts when it has settled. */
  const [turn, setTurn] = useState<number | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  // A changed theme or bubble is already visible, so only screens keep a card to open them again.
  const shown = actions.filter((action) => action.type === 'navigate' || !ACTION_META[action.type].isInstant);
  const openSteps = shown.filter((action, index) => action.type !== 'navigate' && !closed.has(index)).length;
  const close = (index: number) => setClosed((previous) => new Set(previous).add(index));
  if (shown.length === 0) return null;

  return (
    <View style={styles.group}>
      {shown.map((action, index) => (
        <ActionCard
          key={`${groupId}-${index}`}
          action={action}
          actionId={`${groupId}-${index}`}
          actions={appActions}
          source={source}
          autoConfirm={turn === index}
          onSettled={() => setTurn(index + 1 < shown.length ? index + 1 : null)}
          onDone={() => {
            close(index);
            onApplied?.();
          }}
          onCancel={() => close(index)}
        />
      ))}
      {openSteps > 1 ? (
        <PressableScale
          testID="action-confirm-all"
          accessibilityRole="button"
          accessibilityState={{ disabled: turn !== null, busy: turn !== null }}
          disabled={turn !== null}
          onPress={() => setTurn(0)}
          style={[styles.all, turn !== null && styles.busy]}
        >
          <Text style={styles.allText}>{turn !== null ? 'Đang thực hiện…' : `Đồng ý cả ${openSteps} bước`}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    group: { gap: 12 },
    all: {
      minHeight: 48, borderRadius: radius.md, backgroundColor: colors.primaryButton, alignItems: 'center',
      justifyContent: 'center', paddingHorizontal: 16,
    },
    allText: { ...typography.bodyBold, color: colors.background },
    busy: { opacity: 0.6 },
  });
