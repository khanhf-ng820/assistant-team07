import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Header } from '../../src/components/Header';
import { MarkdownText } from '../../src/components/MarkdownText';
import type { FareEstimate, TransitLeg, TransportOption } from '../../src/api/contracts';
import { useLedger } from '../../src/context/LedgerContext';
import { useTransport } from '../../src/context/TransportContext';
import { formatVnd } from '../../src/format';
import { radius, shadows, spacing, typography } from '../../src/theme';
import { type ComponentColors, useThemedStyles } from '../../src/context/ThemeContext';
import {
  buildTransportExpenseDraft,
  launchRideHailOption,
  openGoogleMapsDirections,
} from '../../src/transport/handoff';

const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

function formatFare(fare: FareEstimate): string {
  if (fare.min_vnd === fare.max_vnd) {
    // Without the mark, a full-route or guessed fare would look like the price to pay.
    return `${fare.is_exact ? '' : '~'}${formatVnd(fare.min_vnd)}`;
  }
  return `${formatVnd(fare.min_vnd)} – ${formatVnd(fare.max_vnd)}`;
}

function badgeLabel(badge: TransportOption['badges'][number]): string {
  if (badge === 'cheapest') return 'Rẻ nhất';
  if (badge === 'fastest') return 'Nhanh nhất';
  return 'Gợi ý';
}

function legModeLabel(mode: TransitLeg['mode']): string {
  if (mode === 'bus') return 'Xe buýt';
  if (mode === 'metro') return 'Metro';
  return 'Đi bộ';
}

export default function TransportResultsScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const { recommendation } = useTransport();
  const { updatePendingAiDraft } = useLedger();
  const [expandedOptionIds, setExpandedOptionIds] = useState<Record<string, boolean>>({});
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);

  const toggleLegs = (optionId: string) => {
    setExpandedOptionIds((prev) => ({ ...prev, [optionId]: !prev[optionId] }));
  };

  const handleOpenOption = async (opt: TransportOption) => {
    if (!recommendation) return;
    setHandoffNotice(null);
    const result =
      opt.mode === 'ride_hail'
        ? await launchRideHailOption(opt)
        : await openGoogleMapsDirections(
            recommendation.origin,
            recommendation.destination,
            opt.mode
          );
    if (!result.ok) {
      setHandoffNotice('Không thể mở ứng dụng bên ngoài trên thiết bị này.');
    }
  };

  const handleOpenMapSource = async () => {
    try {
      await Linking.openURL(OSM_COPYRIGHT_URL);
    } catch {
      setHandoffNotice('Không thể mở trình duyệt trên thiết bị này.');
    }
  };

  const handleLogOption = (opt: TransportOption) => {
    updatePendingAiDraft(buildTransportExpenseDraft(opt));
    router.push('/capture/confirm');
  };

  if (!recommendation) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Header title="Gợi ý di chuyển" onBack={() => router.back()} backTestID="transport-results-back" />
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>Chưa có dữ liệu tuyến đường.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/transport')}
            style={styles.retryButton}
          >
            <Text style={styles.retryButtonText}>Chọn điểm đi & điểm đến</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <Header title="Gợi ý di chuyển" onBack={() => router.back()} backTestID="transport-results-back" />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.budgetBanner}>
          <Text style={styles.budgetLabel}>Tiền còn lại</Text>
          <Text style={styles.budgetAmount}>
            {formatVnd(recommendation.budget_context.safe_to_spend_vnd)}
          </Text>
        </View>

        <View style={styles.recommendationCard} testID="transport-recommendation-card">
          <View style={styles.recommendationHeader}>
            <Text style={styles.recommendationTitle}>Lời khuyên theo ngân sách</Text>
            <Text
              style={
                recommendation.recommendation.fallback_used ? styles.fallbackTag : styles.aiTag
              }
              testID="transport-recommendation-badge"
            >
              {recommendation.recommendation.fallback_used ? 'Mẫu chuẩn' : 'Trợ lý AI'}
            </Text>
          </View>
          <MarkdownText text={recommendation.recommendation.summary} />
        </View>

        {recommendation.transit_notice ? (
          <View style={styles.noticeBox} testID="transport-transit-notice">
            <Text style={styles.noticeText}>{recommendation.transit_notice}</Text>
          </View>
        ) : null}

        {handoffNotice ? (
          <View style={styles.noticeBox} testID="transport-handoff-notice">
            <Text style={styles.noticeText}>{handoffNotice}</Text>
          </View>
        ) : null}

        {recommendation.options.length === 0 ? (
          <View style={styles.optionCard}>
            <Text style={styles.optionTitle}>Không có lựa chọn đi bộ (≥ 2 km)</Text>
            <Text style={styles.optionMeta}>
              Quãng đường thẳng {recommendation.straight_line_distance_meters} m. Các tuyến xe buýt,
              Metro và xe ôm công nghệ sẽ hiển thị khi được kích hoạt.
            </Text>
          </View>
        ) : (
          recommendation.options.map((opt) => {
            const isWithinBudget = opt.budget_fit === 'within_budget';
            return (
              <View
                key={opt.id}
                style={styles.optionCard}
                testID={`transport-option-card-${opt.id}`}
              >
                <View style={styles.optionHeader} testID={`transport-option-header-${opt.id}`}>
                  <View style={styles.optionTitleBlock} testID={`transport-option-title-${opt.id}`}>
                    <Text style={styles.optionTitle}>{opt.title}</Text>
                    <Text style={styles.optionMeta}>
                      {opt.distance_meters} m · {opt.duration_minutes} phút
                    </Text>
                  </View>
                  <Text style={styles.optionFare}>{formatFare(opt.fare)}</Text>
                </View>

                <View style={styles.badgeRow}>
                  <View
                    style={[
                      styles.fitBadge,
                      isWithinBudget ? styles.fitWithin : styles.fitOver,
                    ]}
                  >
                    <Text
                      style={[
                        styles.fitBadgeText,
                        isWithinBudget ? styles.fitWithinText : styles.fitOverText,
                      ]}
                    >
                      {isWithinBudget ? 'Trong hạn mức' : 'Vượt hạn mức'}
                    </Text>
                  </View>
                  {opt.badges.map((badge) => (
                    <View key={badge} style={styles.rankBadge}>
                      <Text style={styles.rankBadgeText}>{badgeLabel(badge)}</Text>
                    </View>
                  ))}
                </View>

                {opt.savings_vs_fastest_vnd > 0 ? (
                  <Text style={styles.savingsText}>
                    Tiết kiệm {formatVnd(opt.savings_vs_fastest_vnd)} so với nhanh nhất
                  </Text>
                ) : null}

                {opt.warnings.map((warning, index) => (
                  <View key={index} style={styles.warningBox}>
                    <Text style={styles.warningText}>{warning}</Text>
                  </View>
                ))}

                {opt.legs.length > 0 ? (
                  <View style={styles.legsSection}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => toggleLegs(opt.id)}
                      style={styles.legsToggleButton}
                      testID={`transport-legs-toggle-${opt.id}`}
                    >
                      <Text style={styles.legsToggleText}>
                        {expandedOptionIds[opt.id]
                          ? `Ẩn chi tiết chặng (${opt.legs.length})`
                          : `Xem chi tiết chặng (${opt.legs.length})`}
                      </Text>
                    </Pressable>
                    {expandedOptionIds[opt.id] ? (
                      <View
                        style={styles.legsTimeline}
                        testID={`transport-legs-timeline-${opt.id}`}
                      >
                        {opt.legs.map((leg, idx) => (
                          <View key={idx} style={styles.legRow}>
                            <Text style={styles.legBadge}>
                              {legModeLabel(leg.mode)}
                              {leg.route_code ? ` ${leg.route_code}` : ''}
                            </Text>
                            <View style={styles.legContent}>
                              <Text style={styles.legInstruction}>{leg.instruction}</Text>
                              <Text style={styles.legMeta}>
                                {leg.distance_meters} m · {leg.duration_minutes} phút
                              </Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                <View style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void handleOpenOption(opt);
                    }}
                    style={({ pressed }) => [styles.openActionButton, pressed && styles.pressed]}
                    testID={`transport-action-open-${opt.id}`}
                  >
                    <Text style={styles.openActionText}>
                      {opt.mode === 'ride_hail' ? `Mở ${opt.provider}` : 'Mở Google Maps'}
                    </Text>
                  </Pressable>
                  {opt.mode !== 'walk' ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => handleLogOption(opt)}
                      style={({ pressed }) => [styles.logActionButton, pressed && styles.pressed]}
                      testID={`transport-action-log-${opt.id}`}
                    >
                      <Text style={styles.logActionText}>
                        {opt.mode === 'ride_hail' ? 'Ghi chi tiêu' : 'Ghi vé'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })
        )}

        <Text style={styles.disclaimer} testID="transport-pricing-disclaimer">
          {recommendation.pricing_disclaimer}
        </Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => void handleOpenMapSource()}
          style={({ pressed }) => [styles.mapSource, pressed && styles.pressed]}
          testID="transport-map-source"
        >
          <Text style={styles.mapSourceText}>Dữ liệu xe buýt © OpenStreetMap contributors</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.lg },
  emptyText: { ...typography.body, color: colors.textSecondary },
  retryButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  retryButtonText: { ...typography.bodyBold, color: colors.surface },
  budgetBanner: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primaryLight,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  budgetLabel: { ...typography.bodyBold, color: colors.primaryDark, flex: 1 },
  budgetAmount: { ...typography.heading, color: colors.primary },
  recommendationCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.sm,
  },
  recommendationHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  recommendationTitle: { ...typography.subheading, color: colors.text, flex: 1 },
  fallbackTag: {
    ...typography.captionBold,
    color: colors.textSecondary,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  aiTag: {
    ...typography.captionBold,
    color: colors.primaryDark,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  optionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.sm,
  },
  // Route names and price ranges are both long. The name wraps next to a short price; a price range
  // that no longer fits beside it moves to its own line instead of leaving the card.
  optionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    columnGap: spacing.md,
    rowGap: spacing.xs,
  },
  optionTitleBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0 },
  optionTitle: { ...typography.subheading, color: colors.text },
  optionMeta: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  optionFare: { ...typography.heading, color: colors.primary, maxWidth: '100%' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  fitBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  fitWithin: { backgroundColor: colors.successLight, borderColor: colors.successBorder },
  fitOver: { backgroundColor: colors.dangerLight, borderColor: colors.danger },
  fitBadgeText: { ...typography.captionBold },
  fitWithinText: { color: colors.successText },
  fitOverText: { color: colors.dangerText },
  rankBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
  },
  rankBadgeText: { ...typography.captionBold, color: colors.primaryDark },
  savingsText: { ...typography.captionBold, color: colors.successText },
  warningBox: {
    backgroundColor: colors.warningLight,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  warningText: { ...typography.caption, color: colors.warningText },
  noticeBox: {
    backgroundColor: colors.warningLight,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  noticeText: { ...typography.caption, color: colors.warningText },
  legsSection: { gap: spacing.sm },
  legsToggleButton: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
  },
  legsToggleText: { ...typography.captionBold, color: colors.primary },
  legsTimeline: {
    borderLeftWidth: 2,
    borderLeftColor: colors.primaryLight,
    paddingLeft: spacing.md,
    gap: spacing.sm,
  },
  legRow: { gap: 2 },
  legBadge: { ...typography.captionBold, color: colors.primaryDark },
  legContent: { gap: 2 },
  legInstruction: { ...typography.caption, color: colors.text },
  legMeta: { ...typography.caption, color: colors.textSecondary },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  openActionButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  openActionText: { ...typography.captionBold, color: colors.surface },
  logActionButton: {
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  logActionText: { ...typography.captionBold, color: colors.primary },
  pressed: { opacity: 0.85 },
  disclaimer: { ...typography.caption, color: colors.textSecondary, textAlign: 'center' },
  mapSource: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  mapSourceText: { ...typography.captionBold, color: colors.primary, textAlign: 'center' },
});
