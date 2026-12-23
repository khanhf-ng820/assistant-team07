import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Header } from '../src/components/Header';
import type { ReportPeriod, SpendingReportResponse } from '../src/api/contracts';
import { useOptionalAuth } from '../src/auth/AuthContext';
import { AiCoachingCard } from '../src/components/reports/AiCoachingCard';
import { SpendingChartsCard } from '../src/components/reports/SpendingChartsCard';
import { SolutionPanel } from '../src/components/solutions/SolutionPanel';
import { ownDailyLimit } from '../src/components/solutions/useSolutions';
import { useLedger } from '../src/context/LedgerContext';
import { useAppActions } from '../src/planner/useAppActions';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import { todayInVietnam } from '../src/savings/goal';
import { typography } from '../src/theme';
import { type ComponentColors, useThemedStyles } from '../src/context/ThemeContext';

export default function ReportsScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const auth = useOptionalAuth();
  const ledger = useLedger();
  const { historyTransactions: transactions } = ledger;
  const ownLimitVnd = ownDailyLimit(ledger);
  const appActions = useAppActions();
  const [period, setPeriod] = useState<ReportPeriod>('week');
  const [serverEntry, setServerEntry] = useState<{
    key: string;
    report: SpendingReportResponse;
  } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  const referenceToday = todayInVietnam();
  const txFingerprint = useMemo(
    () => transactions.map((t) => `${t.id}:${t.kind}:${t.amount}:${t.date}:${t.categoryId}`).join('|'),
    [transactions]
  );
  // Advice depends on the budget too, not only on the entries.
  const requestKey = `${period}:${referenceToday}:${ledger.dailyBudgetLimit}:${ledger.remainingBalance}:${txFingerprint}`;

  const localReport = useMemo(
    () => buildLocalSpendingReport(transactions, period, referenceToday),
    [transactions, period, referenceToday]
  );

  const isApiSessionReady = Boolean(
    auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev')
  );

  useEffect(() => {
    if (!isApiSessionReady || !auth) {
      return;
    }

    let cancelled = false;
    void auth.apiClient
      .getSpendingReport({ period, today: referenceToday, daily_limit: ownLimitVnd }, { allowOfflineFallback: false })
      .then((res) => {
        if (!cancelled) {
          setServerEntry({ key: requestKey, report: res.data });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedKey(requestKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [auth, isApiSessionReady, ownLimitVnd, period, referenceToday, requestKey]);

  const serverReport = serverEntry?.key === requestKey ? serverEntry.report : null;
  const loadingAi = isApiSessionReady && serverReport === null && failedKey !== requestKey;
  const activeReport = serverReport ?? localReport;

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
        {appActions && activeReport.engine !== 'gemini_report_coach' ? (
          <View style={styles.solutions}>
            <Text accessibilityRole="header" style={styles.heading}>Giải pháp cho bạn</Text>
            <SolutionPanel askGemini={false} />
          </View>
        ) : null}
        <AiCoachingCard
          appActions={appActions}
          nudges={activeReport.coaching_nudges}
          engine={activeReport.engine}
          loading={loadingAi}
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
