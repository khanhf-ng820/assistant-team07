import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CoachingNudgeItem } from '../../api/contracts';
import { colors, type } from '../../theme';

interface AiCoachingCardProps {
  nudges: CoachingNudgeItem[];
}

export function AiCoachingCard({ nudges }: AiCoachingCardProps) {
  return (
    <View style={styles.card} testID="ai-coaching-card">
      <View style={styles.header}>
        <Text style={styles.title}>Trợ lý AI tài chính</Text>
        <Text style={styles.badge}>Từ dữ liệu đã xác nhận</Text>
      </View>
      <View style={styles.list}>
        {nudges.map((nudge) => {
          const isWarning = nudge.severity === 'warning';
          const isPositive = nudge.severity === 'positive';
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
              <Text style={styles.nudgeTitle}>{nudge.title}</Text>
              <Text style={styles.nudgeMessage}>{nudge.message}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  title: { ...type.bodyBold, color: colors.text, fontSize: 15, fontWeight: '700' },
  badge: {
    ...type.caption,
    color: colors.primary,
    backgroundColor: colors.primaryTint,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    fontSize: 11,
    fontWeight: '600',
  },
  list: { gap: 10 },
  nudgeBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 14,
    padding: 14,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  warningBox: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.amber,
  },
  positiveBox: {
    backgroundColor: colors.successLight,
    borderColor: colors.successBorder,
  },
  nudgeTitle: { ...type.bodyBold, color: colors.text, fontSize: 14, fontWeight: '700' },
  nudgeMessage: { ...type.body, color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
});
