import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PendingCaptureListResponse } from '../../api/contracts';
import { formatApiError } from '../../api/errors';
import { useAuth } from '../../auth/AuthContext';
import { radius, spacing, type } from '../../theme';
import { useComponentColors } from '../../context/ThemeContext';
import { formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

interface PendingCaptureBannerProps {
  onPress?: () => void;
  refreshTrigger?: number;
}

export function PendingCaptureBanner({
  onPress,
  refreshTrigger = 0,
}: PendingCaptureBannerProps) {
  const colors = useComponentColors();
  const styles = makeStyles(colors);
  const { apiClient, status, isApiConfigured } = useAuth();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');

  const [summary, setSummary] = useState<PendingCaptureListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canFetchPending =
    isApiSessionReady && typeof apiClient?.listPendingCaptures === 'function';

  const loadPending = useCallback(async () => {
    if (!canFetchPending) {
      setSummary(null);
      setError(null);
      return;
    }
    setError(null);
    try {
      const result = await apiClient.listPendingCaptures();
      setSummary(result);
    } catch (err) {
      setError(formatApiError(err, 'Không thể tải đơn Shopee chờ duyệt.'));
    }
  }, [apiClient, canFetchPending]);

  useEffect(() => {
    if (!canFetchPending) {
      return;
    }
    let cancelled = false;
    apiClient
      .listPendingCaptures()
      .then((result) => {
        if (!cancelled) {
          setSummary(result);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatApiError(err, 'Không thể tải đơn Shopee chờ duyệt.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiClient, canFetchPending, refreshTrigger]);

  if (!canFetchPending) {
    return null;
  }

  if (error) {
    return (
      <View style={styles.wrapper}>
        <View style={styles.errorBanner} testID="pending-capture-banner-error">
          <Text style={styles.errorText} numberOfLines={2}>
            {error}
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Thử lại tải đơn Shopee chờ duyệt"
            onPress={() => {
              void loadPending();
            }}
            style={styles.retryButton}
            testID="pending-capture-banner-retry"
          >
            <Text style={styles.retryButtonText}>Thử lại</Text>
          </PressableScale>
        </View>
      </View>
    );
  }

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

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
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
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.dangerLight,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  errorText: {
    ...type.caption,
    flex: 1,
    color: colors.danger,
  },
  retryButton: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  retryButtonText: {
    ...type.captionBold,
    color: colors.primary,
  },
});
