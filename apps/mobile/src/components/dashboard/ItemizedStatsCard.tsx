import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ITEM_CATEGORY_LABELS,
  type ItemizedStatsResponse,
  type ReportPeriod,
} from '../../api/contracts';
import { isOfflineFallbackError } from '../../api/errors';
import { useAuth } from '../../auth/AuthContext';
import { todayInVietnam } from '../../savings/goal';
import { radius, spacing, type } from '../../theme';
import { useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { formatVND } from '../../types/transaction';

type ItemizedPeriod = Extract<ReportPeriod, 'week' | 'month'>;

const PERIOD_OPTIONS: readonly { readonly value: ItemizedPeriod; readonly label: string }[] = [
  { value: 'month', label: 'Tháng' },
  { value: 'week', label: 'Tuần' },
];

interface ItemizedStatsCardProps {
  refreshTrigger?: number;
}

export function ItemizedStatsCard({ refreshTrigger = 0 }: ItemizedStatsCardProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const { apiClient, isApiConfigured, status } = useAuth();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');
  const [period, setPeriod] = useState<ItemizedPeriod>('month');
  const [stats, setStats] = useState<ItemizedStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isApiSessionReady || typeof apiClient?.getItemizedStats !== 'function') {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setLoading(true);
        setError(null);
      }
    });

    apiClient
      .getItemizedStats(
        { period, today: todayInVietnam() },
        { signal: controller.signal }
      )
      .then((res) => {
        if (!cancelled) {
          setStats(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        if (isOfflineFallbackError(err)) {
          setError('Chưa kết nối máy chủ để tải chi tiết đơn Shopee.');
          return;
        }
        setError('Không thể tải thống kê chi tiết đơn hàng.');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiClient, isApiSessionReady, period, refreshTrigger]);

  return (
    <View style={styles.card} testID="itemized-stats-card">
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>Bạn đã mua gì?</Text>
          <Text style={styles.subtitle}>
            Chi tiết sản phẩm từ đơn Shopee đã xác nhận
          </Text>
        </View>
        <View style={styles.toggleGroup}>
          {PERIOD_OPTIONS.map((opt) => {
            const active = period === opt.value;
            return (
              <Pressable
                key={opt.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setPeriod(opt.value)}
                style={[styles.toggleButton, active && styles.toggleButtonActive]}
                testID={`itemized-period-${opt.value}`}
              >
                <Text
                  style={[
                    styles.toggleButtonText,
                    active && styles.toggleButtonTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {loading && !stats ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : null}

      {error ? (
        <Text style={styles.errorText} testID="itemized-stats-error">
          {error}
        </Text>
      ) : null}

      {!loading && !error && stats && stats.order_count === 0 ? (
        <Text style={styles.emptyText} testID="itemized-stats-empty">
          Chưa có đơn hàng đã xác nhận trong kỳ này.
        </Text>
      ) : null}

      {stats && stats.order_count > 0 ? (
        <View style={styles.content}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryMeta}>
              {stats.order_count} đơn · {stats.total_items} sản phẩm
            </Text>
            <Text style={styles.summaryTotal} testID="itemized-total-amount">
              {formatVND(stats.total_amount)}
            </Text>
          </View>

          <View style={styles.section}>
            {stats.categories.map((cat) => {
              const barWidth = Math.min(100, Math.max(0, cat.percentage));
              return (
                <View key={cat.category} style={styles.categoryRow}>
                  <View style={styles.categoryLabelRow}>
                    <Text style={styles.categoryLabel}>
                      {ITEM_CATEGORY_LABELS[cat.category] ?? cat.label}
                    </Text>
                    <Text style={styles.categoryAmount}>
                      {formatVND(cat.amount)}
                    </Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${barWidth}%` },
                        cat.amount === 0 && styles.barFillEmpty,
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>

          {stats.top_items.length > 0 ? (
            <View style={styles.topItemsSection}>
              <Text style={styles.topItemsTitle}>Mặt hàng mua nhiều</Text>
              {stats.top_items.map((item, idx) => (
                <View key={`${item.name}-${idx}`} style={styles.topItemRow}>
                  <View style={styles.topItemInfo}>
                    <Text style={styles.topItemName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.topItemMeta}>
                      {ITEM_CATEGORY_LABELS[item.item_category]} · x{item.quantity}
                    </Text>
                  </View>
                  <Text style={styles.topItemAmount}>
                    {formatVND(item.total_amount)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
    marginHorizontal: spacing.xl,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    ...type.caption,
    color: colors.muted,
    fontSize: 12,
  },
  toggleGroup: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    borderRadius: radius.full,
    padding: 3,
    gap: 2,
  },
  toggleButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.full,
  },
  toggleButtonActive: {
    backgroundColor: colors.primary,
  },
  toggleButtonText: {
    ...type.caption,
    color: colors.muted,
    fontWeight: '600',
  },
  toggleButtonTextActive: {
    color: colors.surface,
  },
  centerBox: {
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  errorText: {
    ...type.caption,
    color: colors.danger,
  },
  emptyText: {
    ...type.body,
    color: colors.muted,
    fontSize: 13,
  },
  content: {
    gap: spacing.md,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryMeta: {
    ...type.caption,
    color: colors.muted,
    fontSize: 13,
  },
  summaryTotal: {
    ...type.bodyBold,
    color: colors.primary,
    fontSize: 15,
    fontWeight: '700',
  },
  section: {
    gap: spacing.sm,
  },
  categoryRow: {
    gap: 4,
  },
  categoryLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  categoryLabel: {
    ...type.caption,
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  categoryAmount: {
    ...type.caption,
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  barTrack: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  barFillEmpty: {
    width: 0,
  },
  topItemsSection: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  topItemsTitle: {
    ...type.caption,
    color: colors.muted,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  topItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  topItemInfo: {
    flex: 1,
    gap: 1,
  },
  topItemName: {
    ...type.body,
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  topItemMeta: {
    ...type.caption,
    color: colors.muted,
    fontSize: 11,
  },
  topItemAmount: {
    ...type.caption,
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
});
