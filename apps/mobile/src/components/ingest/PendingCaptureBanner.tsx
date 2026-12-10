import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PendingCaptureListResponse } from '../../api/contracts';
import { useAuth } from '../../auth/AuthContext';
import { colors, radius, spacing, type } from '../../theme';
import { formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

interface PendingCaptureBannerProps {
  onPress?: () => void;
}

export function PendingCaptureBanner({ onPress }: PendingCaptureBannerProps) {
  const { apiClient, status, isApiConfigured } = useAuth();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');

  const [summary, setSummary] = useState<PendingCaptureListResponse | null>(null);

  const loadPending = useCallback(async () => {
    if (!isApiSessionReady) {
      setSummary(null);
      return;
    }
    try {
      const result = await apiClient.listPendingCaptures();
      setSummary(result);
    } catch {
      // Non-blocking compact banner on Stats tab; keep UI quiet if unavailable.
    }
  }, [apiClient, isApiSessionReady]);

  useEffect(() => {
    void loadPending();
  }, [loadPending]);

  if (!summary || summary.total_count <= 0) {
    return null;
  }

  return (
    <View style={styles.wrapper}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${summary.total_count} đơn Shopee chờ duyệt, tổng ${formatVND(summary.total_amount)}`}
        onPress={onPress}
        style={styles.banner}
        testID="pending-capture-banner"
      >
        <View style={styles.textGroup}>
          <Text style={styles.title} testID="pending-capture-banner-count">
            {summary.total_count} đơn Shopee chờ duyệt
          </Text>
          <Text style={styles.subtitle}>
            Chưa ảnh hưởng Safe-to-Spend cho đến khi bạn xác nhận
          </Text>
        </View>
        <View style={styles.amountPill}>
          <Text style={styles.amountText} testID="pending-capture-banner-amount">
            {formatVND(summary.total_amount)}
          </Text>
        </View>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 20,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.warningLight,
    borderWidth: 1,
    borderColor: colors.warning,
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...type.bodyBold,
    color: colors.text,
  },
  subtitle: {
    ...type.caption,
    color: colors.muted,
  },
  amountPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  amountText: {
    ...type.bodyBold,
    color: colors.primary,
  },
});
