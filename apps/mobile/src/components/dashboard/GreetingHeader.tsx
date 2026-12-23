import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import { type } from '../../theme';
import { formatVND } from '../../types/transaction';
import { daysLeftInFinancialMonth } from '../../budget/financialMonth';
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
  const {
    availableBalance, dailyBudgetLimit, isBalanceVisible, payday, remainingBalance, spentToday, toggleBalanceVisibility,
  } = useLedger();
  const daysLeft = daysLeftInFinancialMonth(today ?? todayInVietnam(), payday);
  const { palette } = useThemeMode();
  const isNegativeBalance = remainingBalance < 0;
  const isOverLimit = spentToday > dailyBudgetLimit;
  const isWarning = isNegativeBalance || isOverLimit || remainingBalance === 0;
  const status = isNegativeBalance
    ? availableBalance >= 0
      ? 'Heo và khoản cố định đang giữ nhiều hơn số tiền bạn có'
      : 'Bạn đã chi nhiều hơn số tiền nhận được'
    : remainingBalance === 0
      ? 'Tháng này đã hết tiền để chi'
      : isOverLimit ? 'Hôm nay đã chi quá định mức' : 'Bạn đang chi tiêu rất hợp lý';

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

      {/* What is left to spend until the next payday, after savings and bills */}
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
          accessibilityLabel={`Số dư: ${isBalanceVisible ? formatVND(remainingBalance) : 'Đã ẩn'}`}
        >
          {isBalanceVisible ? formatVND(remainingBalance) : '•••••••• ₫'}
        </Text>

        {/* Status Message Badge */}
        <View style={[styles.statusBadge, { borderTopColor: palette.borderSubtle }]}>
          <View
            style={[
              styles.checkCircle,
              {
                backgroundColor: isWarning ? palette.dangerSoft : palette.successSoft,
              },
            ]}
          >
            {isWarning ? (
              <Text style={[styles.checkIcon, { color: palette.dangerText }]}>!</Text>
            ) : (
              <AppIcon name="check" size={14} color={palette.successText} />
            )}
          </View>
          <View style={styles.statusTextGroup}>
            <Text
              style={[
                styles.statusTitle,
                { color: isWarning ? palette.dangerText : palette.successText },
              ]}
              testID="balance-status"
            >
              {status}
            </Text>
            <Text style={[styles.statusSubtitle, { color: palette.subtle }]}>
              Còn {daysLeft} ngày {payday === 1 ? 'trong tháng' : 'đến kỳ lương'} (tính cả hôm nay)
            </Text>
            <Text style={[styles.statusSubtitle, { color: palette.subtle }]}>Đã trừ tiền trong heo và khoản cố định.</Text>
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
