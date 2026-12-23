import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SavingsMovementResponse } from '../../api/contracts';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { formatVnd } from '../../format';
import { typography } from '../../theme';
import { formatShortDate } from '../../types/transaction';
import { AppIcon } from '../AppIcon';
import { PressableScale } from '../PressableScale';

const SHOWN = 5;

/** Every deposit and withdrawal. A withdrawal shows the reason the student gave. */
export function SavingsHistory({ movements, error = null, onRetry }: {
  movements: readonly SavingsMovementResponse[] | null;
  /** The last refresh failed; what is shown may be out of date. */
  error?: string | null;
  onRetry?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? (movements ?? []) : (movements ?? []).slice(0, SHOWN);

  return (
    <View style={styles.card} testID="savings-history">
      {error ? (
        <View style={styles.errorRow} accessibilityLiveRegion="polite" testID="savings-history-error">
          <Text style={styles.errorText}>
            {movements === null ? 'Chưa tải được lịch sử tiết kiệm.' : 'Lịch sử có thể chưa mới nhất.'} {error}
          </Text>
          {onRetry ? (
            <PressableScale
              accessibilityRole="button" accessibilityLabel="Tải lại lịch sử tiết kiệm" onPress={onRetry} style={styles.retry}
              testID="savings-history-retry"
            >
              <Text style={styles.moreText}>Thử lại</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
      {movements === null ? (
        error ? null : <Text style={styles.empty}>Đang tải lịch sử tiết kiệm…</Text>
      ) : movements.length === 0 ? (
        <Text style={styles.empty}>Chưa có lần nạp hoặc rút nào.</Text>
      ) : null}
      {shown.map((movement) => {
        const isDeposit = movement.kind === 'deposit';
        return (
          <View key={movement.id} style={styles.row} testID={`savings-movement-${movement.kind}`}>
            <View style={[styles.icon, !isDeposit && styles.iconOut]}>
              <AppIcon name={isDeposit ? 'piggy' : 'wallet'} size={18} color={isDeposit ? palette.primary : palette.warningText} />
            </View>
            <View style={styles.details}>
              <Text style={styles.title}>{isDeposit ? 'Cất vào heo' : `Rút: ${movement.reason ?? 'không rõ lý do'}`}</Text>
              <Text style={styles.meta}>{formatShortDate(movement.date)} · còn {formatVnd(movement.balance_after)}</Text>
            </View>
            <Text style={[styles.amount, !isDeposit && styles.amountOut]}>
              {isDeposit ? '+' : '−'}{formatVnd(movement.amount)}
            </Text>
          </View>
        );
      })}
      {(movements?.length ?? 0) > SHOWN ? (
        <PressableScale accessibilityRole="button" onPress={() => setShowAll((value) => !value)} style={styles.more} testID="savings-history-more">
          <Text style={styles.moreText}>{showAll ? 'Thu gọn' : `Xem tất cả (${movements?.length})`}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 12 },
    empty: { ...typography.caption, color: colors.muted },
    errorRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    errorText: { ...typography.caption, color: colors.warningText, flex: 1 },
    retry: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    iconOut: { backgroundColor: colors.warningSoft },
    details: { flex: 1, gap: 2 },
    title: { ...typography.captionBold, color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    amount: { ...typography.captionBold, color: colors.primary },
    amountOut: { color: colors.warningText },
    more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    moreText: { ...typography.captionBold, color: colors.primary },
  });
