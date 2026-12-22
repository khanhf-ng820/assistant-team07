import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import { type } from '../../theme';
import { formatVND } from '../../types/transaction';
import { daysRemainingInMonth } from '../../onboarding/financialOnboarding';
import { todayInVietnam } from '../../savings/goal';
import { PressableScale } from '../PressableScale';
import { ThemeToggleButton } from '../ThemeToggleButton';
import { AppIcon } from '../AppIcon';
import { PiggyMascot } from '../PiggyIllustration';

interface GreetingHeaderProps {
  userName?: string;
  today?: string;
  onWalletPress?: () => void;
  onNotificationsPress?: () => void;
  onProfilePress?: () => void;
  showThemeToggle?: boolean;
}

export function GreetingHeader({
  userName = 'Minh',
  today,
  onWalletPress,
  onNotificationsPress,
  onProfilePress,
  showThemeToggle = true,
}: GreetingHeaderProps) {
  const { availableBalance, isBalanceVisible, toggleBalanceVisibility } = useLedger();
  const daysLeft = daysRemainingInMonth(today ?? todayInVietnam());
  const { palette } = useThemeMode();
  const isNegativeBalance = availableBalance < 0;

  return (
    <View style={styles.container} testID="greeting-header">
      {/* Top Greeting Bar */}
      <View style={styles.topRow}>
        <View style={styles.greetingTextContainer}>
          <Text
            accessibilityRole="header"
            style={[styles.greetingTitle, { color: palette.text }]}
          >
            Xin chào, {userName}!
          </Text>
          <Text style={[styles.greetingSubtitle, { color: palette.muted }]}>
            Từng bước nhỏ. Thêm tự do.
          </Text>
        </View>

        <View style={styles.headerActions}>
          {showThemeToggle ? <ThemeToggleButton variant="icon" /> : null}
          {onNotificationsPress ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Thông báo"
              onPress={onNotificationsPress}
              hitSlop={8}
              style={({ pressed }) => [
                styles.headerIconButton,
                {
                  backgroundColor: palette.primaryTint,
                  borderColor: palette.primaryLight,
                },
                pressed && styles.pressed,
              ]}
              testID="notifications-button"
            >
              <AppIcon name="bell" color={palette.primary} />
            </PressableScale>
          ) : null}

          {onProfilePress ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Thông tin cá nhân"
              onPress={onProfilePress}
              hitSlop={8}
              style={({ pressed }) => [
                styles.headerIconButton,
                {
                  backgroundColor: palette.primaryTint,
                  borderColor: palette.primaryLight,
                },
                pressed && styles.pressed,
              ]}
              testID="profile-button"
            >
              <PiggyMascot size={42} />
            </PressableScale>
          ) : null}

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={
              onWalletPress ? 'Ví tài chính' : 'Ví tài chính — Sắp ra mắt'
            }
            accessibilityState={{ disabled: !onWalletPress }}
            disabled={!onWalletPress}
            onPress={onWalletPress}
            hitSlop={8}
            style={({ pressed }) => [
              styles.headerIconButton,
              {
                backgroundColor: palette.primaryTint,
                borderColor: palette.primaryLight,
              },
              !onWalletPress && styles.headerIconButtonDisabled,
              pressed && styles.pressed,
            ]}
            testID="wallet-button"
          >
            <AppIcon name="wallet" color={palette.primary} />
          </PressableScale>
        </View>
      </View>

      {/* Recorded Balance Card (displays availableBalance labeled 'Số dư còn lại trong tháng') */}
      <View
        style={[
          styles.balanceCard,
          {
            backgroundColor: palette.surfaceCard,
            borderColor: palette.borderSubtle,
            shadowColor: palette.shadow,
          },
        ]}
        testID="greeting-balance-card"
      >
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.balanceLabel, { color: palette.muted }]}>
            Số dư còn lại trong tháng
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={isBalanceVisible ? 'Ẩn số dư' : 'Hiện số dư'}
            onPress={toggleBalanceVisibility}
            hitSlop={8}
            style={({ pressed }) => [styles.eyeButton, pressed && styles.pressed]}
            testID="toggle-balance-visibility"
          >
            <AppIcon name={isBalanceVisible ? 'eye' : 'eyeOff'} color={palette.muted} size={20} />
          </PressableScale>
        </View>

        <Text
          style={[
            styles.balanceAmount,
            { color: isNegativeBalance ? palette.dangerText : palette.text },
          ]}
          testID="balance-amount-display"
          accessibilityLabel={`Số dư: ${isBalanceVisible ? formatVND(availableBalance) : 'Đã ẩn'}`}
        >
          {isBalanceVisible ? formatVND(availableBalance) : '•••••••• ₫'}
        </Text>

        {/* Status Message Badge */}
        <View style={[styles.statusBadge, { borderTopColor: palette.borderSubtle }]}>
          <View
            style={[
              styles.checkCircle,
              {
                backgroundColor: isNegativeBalance ? palette.dangerSoft : palette.successSoft,
              },
            ]}
          >
            <Text
              style={[
                styles.checkIcon,
                { color: isNegativeBalance ? palette.dangerText : palette.successText },
              ]}
            >
              {isNegativeBalance ? '!' : '✓'}
            </Text>
          </View>
          <View style={styles.statusTextGroup}>
            <Text
              style={[
                styles.statusTitle,
                { color: isNegativeBalance ? palette.dangerText : palette.successText },
              ]}
            >
              {isNegativeBalance
                ? 'Số dư âm — cần đối soát thu chi'
                : 'Bạn đang chi tiêu rất hợp lý'}
            </Text>
            <Text style={[styles.statusSubtitle, { color: palette.subtle }]}>
              Còn {daysLeft} ngày trong tháng (tính cả hôm nay)
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  greetingTextContainer: {
    flex: 1,
    gap: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  greetingTitle: {
    ...type.title,
    fontSize: 24,
    fontWeight: '800',
  },
  greetingSubtitle: {
    ...type.caption,
    fontSize: 13,
  },
  headerIconButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconButtonDisabled: {
    opacity: 0.7,
  },
  balanceCard: {
    borderRadius: 18,
    padding: 14,
    gap: 7,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 12,
    elevation: 2,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  balanceLabel: {
    ...type.body,
    fontSize: 14,
  },
  eyeButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  balanceAmount: {
    ...type.amountHero,
    fontSize: 31,
    fontWeight: '800',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkIcon: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusTextGroup: {
    gap: 2,
  },
  statusTitle: {
    ...type.captionBold,
    fontSize: 12,
  },
  statusSubtitle: {
    ...type.caption,
    fontSize: 11,
  },
  pressed: {
    opacity: 0.7,
  },
});
