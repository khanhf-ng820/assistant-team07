import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ReportPeriod } from '../src/api/contracts';
import { AiCoachingCard } from '../src/components/reports/AiCoachingCard';
import { SpendingChartsCard } from '../src/components/reports/SpendingChartsCard';
import { useLedger } from '../src/context/LedgerContext';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import { colors, type } from '../src/theme';

export default function ReportsScreen() {
  const router = useRouter();
  const { transactions, selectedDate } = useLedger();
  const [period, setPeriod] = useState<ReportPeriod>('week');

  const report = useMemo(
    () => buildLocalSpendingReport(transactions, period, selectedDate),
    [transactions, period, selectedDate]
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={styles.backButton}
          testID="reports-back-button"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </Pressable>
        <Text style={styles.screenTitle}>Thống kê & Trợ lý AI</Text>
        <View style={styles.spacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="reports-screen-scroll"
      >
        <SpendingChartsCard period={period} onChangePeriod={setPeriod} report={report} />
        <AiCoachingCard nudges={report.coaching_nudges} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  backText: { ...type.bodyBold, color: colors.primary, fontSize: 15 },
  screenTitle: { ...type.bodyBold, color: colors.text, fontSize: 16, fontWeight: '700' },
  spacer: { width: 64 },
  scrollContent: { padding: 20, gap: 16, paddingBottom: 36 },
});
