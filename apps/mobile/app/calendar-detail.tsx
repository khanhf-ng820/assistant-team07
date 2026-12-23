import { useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Header } from '../src/components/Header';
import { MonthCalendar } from '../src/components/calendar/MonthCalendar';
import { MonthlyBudgetSummaryCard } from '../src/components/dashboard/MonthlyBudgetSummaryCard';
import { StreakCard } from '../src/components/savings/StreakCard';
import { type ComponentColors, useThemedStyles } from '../src/context/ThemeContext';

export default function CalendarDetailScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.container}>
      <Header title="Lịch chi tiêu tháng" onBack={() => router.back()} backTestID="calendar-back-button" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <StreakCard />
        <MonthCalendar mode="detailed" />

        {/* Monthly Budget Summary */}
        <MonthlyBudgetSummaryCard />
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingVertical: 12,
    gap: 20,
  },
});
