import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import type { CoachingNudgeItem } from '../../api/contracts';
import { type } from '../../theme';
import { useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { AppActions } from '../../planner/useAppActions';
import { SolutionCard } from '../solutions/SolutionCard';
import { toSolution } from '../solutions/useSolutions';

interface AiCoachingCardProps {
  nudges: CoachingNudgeItem[];
  engine?: string;
  loading?: boolean;
  /** Lets a card carry out its own advice after the student confirms. */
  appActions?: AppActions | null;
}

function resolveBadgeLabel(nudge: CoachingNudgeItem): string {
  if (nudge.badge_label?.trim()) {
    return nudge.badge_label.trim();
  }
  if (nudge.severity === 'warning') return 'Cần điều chỉnh gấp';
  if (nudge.severity === 'positive') return 'Tiếp tục phát huy';
  return 'Theo dõi';
}

export function AiCoachingCard({
  nudges,
  engine = 'deterministic_zero_llm_math',
  loading = false,
  appActions = null,
}: AiCoachingCardProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const isGemini = engine === 'gemini_report_coach';
  const [cardId] = useState(() => `coach-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);

  return (
    <View style={styles.card} testID="ai-coaching-card">
      <View style={styles.header}>
        <Text style={styles.title}>Trợ lý AI tài chính</Text>
        <View style={styles.headerRight}>
          {loading ? (
            <ActivityIndicator size="small" color={colors.primary} testID="ai-coaching-loading" />
          ) : null}
          <Text
            style={[styles.badge, isGemini && styles.geminiBadge]}
            testID="ai-coaching-source-badge"
          >
            {isGemini ? 'Gemini AI' : 'Phân tích tự động'}
          </Text>
        </View>
      </View>

      <View style={styles.list}>
        {nudges.map((nudge) => {
          // Cards with steps are solutions; the older ones only describe the numbers.
          if (nudge.steps?.length) {
            return (
              <View key={nudge.id} testID={`coaching-nudge-${nudge.id}`}>
                <SolutionCard solution={toSolution(nudge)} groupId={`${cardId}-${nudge.id}`} appActions={appActions} />
              </View>
            );
          }
          const isWarning = nudge.severity === 'warning';
          const isPositive = nudge.severity === 'positive';
          const badgeLabel = resolveBadgeLabel(nudge);

          return (
            <View
              key={nudge.id}
              style={[
                styles.nudgeBox,
                isWarning && styles.warningBox,
                isPositive && styles.positiveBox,
              ]}
              testID={`coaching-nudge-${nudge.id}`}
            >
              <View style={styles.nudgeTopRow}>
                <View
                  style={[
                    styles.statusPill,
                    isWarning
                      ? styles.warningPill
                      : isPositive
                        ? styles.positivePill
                        : styles.infoPill,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      isWarning
                        ? styles.warningPillText
                        : isPositive
                          ? styles.positivePillText
                          : styles.infoPillText,
                    ]}
                  >
                    {badgeLabel}
                  </Text>
                </View>
                {nudge.category ? (
                  <Text style={styles.categoryChip}>{nudge.category}</Text>
                ) : null}
              </View>

              <Text style={styles.nudgeTitle}>{nudge.title}</Text>
              <Text style={styles.nudgeMessage}>{nudge.message}</Text>

              {nudge.advice?.trim() ? (
                <View style={styles.adviceBox} testID={`coaching-advice-${nudge.id}`}>
                  <Text style={styles.adviceLabel}>Lời khuyên điều chỉnh</Text>
                  <Text style={styles.adviceText}>{nudge.advice.trim()}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: { ...type.bodyBold, color: colors.text, fontSize: 15, fontWeight: '700' },
  badge: {
    ...type.caption,
    color: colors.primaryDark,
    backgroundColor: colors.primaryTint,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    fontSize: 11,
    fontWeight: '700',
  },
  geminiBadge: {
    color: colors.blue,
    backgroundColor: colors.infoSoft,
  },
  list: { gap: 12 },
  nudgeBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  warningBox: {
    backgroundColor: colors.warningLight,
    borderColor: colors.warningBorder,
  },
  positiveBox: {
    backgroundColor: colors.successLight,
    borderColor: colors.successBorder,
  },
  nudgeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  warningPill: {
    backgroundColor: colors.dangerSoft,
  },
  positivePill: {
    backgroundColor: colors.successSoft,
  },
  infoPill: {
    backgroundColor: colors.infoSoft,
  },
  statusPillText: {
    ...type.captionBold,
    fontSize: 11,
    fontWeight: '700',
  },
  warningPillText: { color: colors.dangerText },
  positivePillText: { color: colors.successText },
  infoPillText: { color: colors.blue },
  categoryChip: {
    ...type.caption,
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  nudgeTitle: { ...type.bodyBold, color: colors.text, fontSize: 14, fontWeight: '700' },
  nudgeMessage: { ...type.body, color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  adviceBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    gap: 3,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  adviceLabel: {
    ...type.captionBold,
    color: colors.primaryDark,
    fontSize: 11,
    fontWeight: '700',
  },
  adviceText: {
    ...type.body,
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },
});
