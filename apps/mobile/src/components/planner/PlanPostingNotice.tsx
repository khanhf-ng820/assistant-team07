import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { PlannerContextValue } from '../../planner/PlannerContext';
import { radius, typography } from '../../theme';
import { formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

/** Tells the student why a planned entry that is due is not in the ledger, and lets them fix it. */
export function PlanPostingNotice({ planner }: { planner: PlannerContextValue }) {
  const styles = useThemedStyles(makeStyles);
  const isSaving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const message = error ?? planner.postingError;

  const confirm = async (id: string) => {
    if (isSaving.current) return;
    isSaving.current = true;
    const result = await planner.confirmLargePlan(id);
    isSaving.current = false;
    setError(result.ok ? null : result.error);
  };

  if (!message && planner.largePlans.length === 0) return null;
  return (
    <View style={styles.box} testID="plan-posting-notice">
      {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : null}
      {planner.largePlans.map((plan) => (
        <View key={plan.id} style={styles.item}>
          <Text style={styles.text}>
            “{plan.title}” {formatVND(plan.amountVnd)} đã đến ngày. Đây là khoản lớn nên cần bạn xác nhận trước khi ghi vào sổ.
          </Text>
          <PressableScale
            accessibilityRole="button" accessibilityLabel={`Xác nhận khoản lớn ${plan.title}`} style={styles.button}
            onPress={() => void confirm(plan.id)} testID={`confirm-large-plan-${plan.id}`}
          >
            <Text style={styles.buttonText}>Xác nhận khoản lớn</Text>
          </PressableScale>
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    box: { gap: 10, backgroundColor: colors.warningSoft, borderRadius: 16, padding: 12 },
    item: { gap: 8 },
    text: { ...typography.caption, color: colors.warningText },
    error: { ...typography.caption, color: colors.dangerText },
    button: {
      minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryButton,
    },
    buttonText: { ...typography.captionBold, color: colors.background },
  });
