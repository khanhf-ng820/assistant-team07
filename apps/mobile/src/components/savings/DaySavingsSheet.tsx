import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLedger } from '../../context/LedgerContext';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { formatVnd } from '../../format';
import type { WriteResult } from '../../planner/types';
import type { DayResult } from '../../savings/dayClose';
import { useOptionalDayClose } from '../../savings/DayCloseContext';
import { spacing, typography } from '../../theme';
import { formatShortDate } from '../../types/transaction';
import { AppIcon } from '../AppIcon';
import { Button } from '../Button';
import { PiggyMascot } from '../PiggyIllustration';
import { ShortDayQuestion } from './ShortDayQuestion';

const MAX_ROWS = 7;

function describe({ status, amountVnd }: DayResult): string {
  if (status === 'saved') return amountVnd > 0 ? `Heo tự cất ${formatVnd(amountVnd)}` : 'Bạn đã cất đủ từ trước';
  return status === 'short' ? `Đã xong phần dư ${formatVnd(amountVnd)}` : 'Không còn dư nên chưa đút heo, mất chuỗi';
}

/** Shown when the app opens on a new day: what the finished days put into the jar. */
export function DaySavingsSheet() {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const dayClose = useOptionalDayClose();
  const { activeGoal, dailyBudgetLimit } = useLedger();
  const [isHidden, setIsHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!dayClose || isHidden || dayClose.isClosing) return null;

  const needsConsent = dayClose.autoSave === null && activeGoal !== null;
  if (!needsConsent && dayClose.unseen.length === 0) return null;
  const isWaiting = (day: DayResult) => dayClose.pending.some(({ date }) => date === day.date);
  const settled = dayClose.unseen.filter((day) => !isWaiting(day));
  const questions = dayClose.unseen.filter(isWaiting);
  const rows = settled.slice(-MAX_ROWS);
  const { current } = dayClose.streak;

  const finish = (action: Promise<WriteResult>) => void action.then((result) => setError(result.ok ? null : result.error));
  // An unanswered day stays on the savings screen, so closing the sheet loses nothing.
  const close = () => (needsConsent ? setIsHidden(true) : finish(dayClose.acknowledge()));

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close} testID="day-savings-sheet" statusBarTranslucent navigationBarTranslucent>
      <View style={styles.overlay}>
        <SafeAreaView accessibilityViewIsModal edges={['bottom']} style={styles.sheet}>
          <View style={styles.header}>
            <PiggyMascot size={52} />
            <View style={styles.flex}>
              <Text accessibilityRole="header" style={styles.title}>{needsConsent ? 'Tự động đút heo?' : 'Heo đất báo cáo'}</Text>
              <Text style={styles.meta}>
                {needsConsent
                  ? 'Hết ngày còn dư thì CARENTA cất đúng mục tiêu ngày vào heo rồi báo bạn vào hôm sau.'
                  : current > 0 ? `Chuỗi đút heo: ${current} ngày` : 'Đút heo hôm nay để bắt đầu chuỗi mới.'}
              </Text>
            </View>
          </View>
          {needsConsent ? null : (
            <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
              {settled.length > rows.length ? <Text style={styles.meta}>Và {settled.length - rows.length} ngày trước đó.</Text> : null}
              {rows.map((day) => (
                <View key={day.date} style={styles.row} testID={`day-result-${day.date}`}>
                  <AppIcon name={day.status === 'none' ? 'close' : 'check'} size={18} color={day.status === 'none' ? palette.warningText : palette.primary} />
                  <Text style={styles.text}>{formatShortDate(day.date).slice(0, 5)}</Text>
                  <Text style={[styles.text, styles.flex]}>{describe(day)}</Text>
                </View>
              ))}
              {questions.map((day) => <ShortDayQuestion key={day.date} day={day} dayClose={dayClose} />)}
              <Text style={styles.meta}>Hôm nay bạn chi tối đa {formatVnd(dailyBudgetLimit)}.</Text>
            </ScrollView>
          )}
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          {needsConsent ? (
            <>
              <Button testID="auto-save-on" title="Bật tự động đút heo" size="lg" onPress={() => finish(dayClose.setAutoSave(true))} />
              <Button testID="auto-save-off" title="Để tôi tự đút" variant="ghost" onPress={() => finish(dayClose.setAutoSave(false))} />
            </>
          ) : (
            <Button testID="day-savings-done" title={questions.length > 0 ? 'Để sau' : 'Đã hiểu'} size="lg" variant={questions.length > 0 ? 'outline' : 'primary'} onPress={close} />
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlayBackdrop },
    sheet: {
      maxHeight: '88%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
      padding: spacing.lg, gap: 12,
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    title: { ...typography.heading, fontSize: 19, fontWeight: '700', color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    body: { gap: 10, paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
    text: { ...typography.body, fontSize: 14, color: colors.text },
    error: { ...typography.caption, color: colors.dangerText },
  });
