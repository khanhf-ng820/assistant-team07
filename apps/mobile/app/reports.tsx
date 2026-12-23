import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../src/components/BackButton';
import type { ReportPeriod, SpendingReportResponse } from '../src/api/contracts';
import { useOptionalAuth } from '../src/auth/AuthContext';
import { AiCoachingCard } from '../src/components/reports/AiCoachingCard';
import { SpendingChartsCard } from '../src/components/reports/SpendingChartsCard';
import { useLedger } from '../src/context/LedgerContext';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import { todayInVietnam } from '../src/savings/goal';
import { type } from '../src/theme';
import { type ComponentColors, useThemedStyles } from '../src/context/ThemeContext';

export default function ReportsScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const auth = useOptionalAuth();
  const { historyTransactions: transactions } = useLedger();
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
  const requestKey = `${period}:${referenceToday}:${txFingerprint}`;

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
      .getSpendingReport({ period, today: referenceToday }, { allowOfflineFallback: false })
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
  }, [auth, isApiSessionReady, period, referenceToday, requestKey]);

  const serverReport = serverEntry?.key === requestKey ? serverEntry.report : null;
  const loadingAi = isApiSessionReady && serverReport === null && failedKey !== requestKey;
  const activeReport = serverReport ?? localReport;

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topBar}>
        <BackButton onPress={() => router.back()} testID="reports-back-button" />
        <Text style={styles.screenTitle}>Thống kê & Trợ lý AI</Text>
        <View style={styles.spacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="reports-screen-scroll"
      >
        <SpendingChartsCard period={period} onChangePeriod={setPeriod} report={activeReport} />
        <AiCoachingCard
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
  screenTitle: { ...type.heading, color: colors.text, fontSize: 18, fontWeight: '700', flex: 1, textAlign: 'center' },
  spacer: { width: 48 },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 36 },
});
