import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Header } from '../src/components/Header';
import type { ReportPeriod } from '../src/api/contracts';
import { AiCoachingCard } from '../src/components/reports/AiCoachingCard';
import { SpendingChartsCard } from '../src/components/reports/SpendingChartsCard';
import { SolutionPanel } from '../src/components/solutions/SolutionPanel';
import { AdviceStatus } from '../src/components/solutions/AdviceStatus';
import { useLedger } from '../src/context/LedgerContext';
import { useAppActions } from '../src/planner/useAppActions';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import { hasGeminiAdvice, useSpendingAdvice } from '../src/reports/useSpendingAdvice';
import { todayInVietnam } from '../src/savings/goal';
import { typography } from '../src/theme';
import { type ComponentColors, useThemedStyles } from '../src/context/ThemeContext';

export default function ReportsScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const { historyTransactions: transactions } = useLedger();
  const appActions = useAppActions();
  const [period, setPeriod] = useState<ReportPeriod>('week');
  const advice = useSpendingAdvice(period, { analyze: appActions?.refresh });
  const referenceToday = todayInVietnam();
  const localReport = useMemo(
    () => buildLocalSpendingReport(transactions, period, referenceToday),
    [transactions, period, referenceToday]
  );

  const activeReport = advice.report ?? localReport;
  const isFromGemini = hasGeminiAdvice(activeReport);

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <Header title="Thống kê & Trợ lý AI" onBack={() => router.back()} backTestID="reports-back-button" />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="reports-screen-scroll"
      >
        <SpendingChartsCard period={period} onChangePeriod={setPeriod} report={activeReport} />
        {/* Until Gemini answers, or without it, the solutions come from the phone's own calculation. */}
        {isFromGemini ? (
          <AdviceStatus advice={advice} source="Gemini phân tích chi tiêu của bạn" />
        ) : appActions ? (
          <View style={styles.solutions}>
            <Text accessibilityRole="header" style={styles.heading}>Giải pháp cho bạn</Text>
            <SolutionPanel advice={advice} />
          </View>
        ) : null}
        <AiCoachingCard
          appActions={appActions}
          nudges={activeReport.coaching_nudges}
          engine={activeReport.engine}
          loading={advice.isLoading}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 36 },
  solutions: { gap: 10 },
  heading: { ...typography.bodyBold, color: colors.text },
});
