import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { SavingsSnapshot } from '../savings/demoData';
import { formatVnd, progressPercent } from '../savings/goal';
import { type, type ThemePalette } from '../theme';
import { useThemeMode } from '../context/ThemeContext';
import { AppIcon, type AppIconName } from './AppIcon';
import { PiggyIllustration, PiggyMascot } from './PiggyIllustration';
import { GoalEditorModal, type GoalDraft } from './GoalEditorModal';

type Props = { initialSnapshot: SavingsSnapshot; today: string; isSampleData?: boolean };

/** Piggy Bank savings screen ("Heo tiết kiệm"). */
export function PiggyBankScreen({ initialSnapshot, today, isSampleData = false }: Props) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [editing, setEditing] = useState(false);
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const { goal, savedVnd } = snapshot;
  const percent = progressPercent(goal.targetVnd, savedVnd);

  function saveGoal(next: GoalDraft) {
    // Only target and deadline change; cash and saved amount are preserved.
    setSnapshot((current) => ({ ...current, goal: { ...current.goal, ...next } }));
    setEditing(false);
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text accessibilityRole="header" accessibilityLabel="Heo tiết kiệm" style={styles.title}>Tiết kiệm cùng heo đất</Text>
            <Text style={styles.caption}>Từng bước nhỏ, đến gần mục tiêu.</Text>
          </View>
          <PiggyMascot size={42} />
          <Pressable accessibilityRole="button" accessibilityLabel="Đặt/Thay đổi mục tiêu" onPress={() => setEditing(true)} style={styles.editButton}>
            <AppIcon name="calendar" color={palette.primary} size={23} />
          </Pressable>
        </View>
        {isSampleData ? <Text style={styles.caption}>Dữ liệu mẫu — chưa kết nối máy chủ</Text> : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Con heo đất ${percent}%. Chạm để thay đổi mục tiêu`}
          onPress={() => setEditing(true)}
          style={styles.pigCard}
        >
          <Text style={styles.goalTitle}>Mục tiêu hiện tại</Text>
          <Text style={styles.caption}>{goal.name}</Text>
          <View style={styles.pig}><PiggyIllustration /></View>
          <View style={styles.savedRow}>
            <View style={styles.savedColumn}>
              <Text style={styles.saved}>{formatVnd(savedVnd)}</Text>
              <Text style={styles.caption}>Đã tiết kiệm được</Text>
            </View>
            <View style={styles.percentColumn}>
              <Text style={styles.percent}>{percent}%</Text>
              <Text style={styles.caption}>Hoàn thành mục tiêu</Text>
            </View>
          </View>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Tiến độ tiết kiệm"
            accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}%` }}
            style={styles.track}
          >
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
          <Text style={styles.body}>trên mục tiêu {formatVnd(goal.targetVnd)} · hạn {goal.deadline}</Text>
        </Pressable>

        <Text accessibilityRole="header" style={styles.heading}>Chỉ số tài chính hôm nay</Text>
        <View style={styles.metrics}>
          <Metric label="Tiền còn lại (Safe-to-Spend)" shortLabel="Tiền còn lại" value={snapshot.safeToSpendVnd} icon="wallet" tone={palette.primary} />
          <Metric label="Tiền đã chi hôm nay" shortLabel="Đã chi" value={snapshot.spentTodayVnd} icon="receipt" tone={palette.warningText} />
          <Metric label="Hạn mức trong ngày" shortLabel="Hạn mức" value={snapshot.dailyBudgetVnd} icon="target" tone="#A78BFA" />
        </View>

        <Text accessibilityRole="header" style={styles.heading}>Lịch sử đút heo</Text>
        {snapshot.history.length === 0 ? (
          <Text style={styles.body}>Chưa có lần đút heo nào.</Text>
        ) : (
          snapshot.history.map((entry) => {
            const signed = entry.kind === 'allocation' ? `+${formatVnd(entry.amountVnd)}` : `-${formatVnd(entry.amountVnd)}`;
            const label = entry.kind === 'allocation' ? 'Đút heo' : 'Rút heo';
            return (
              <View key={entry.id} accessibilityLabel={`${label} ${signed} ngày ${entry.date}`} style={styles.historyRow}>
                <View style={styles.historyIcon}><AppIcon name="check" color={palette.primary} size={18} /></View>
                <View style={styles.historyDetails}>
                  <Text style={styles.historyKind}>{label}{entry.kind === 'allocation' ? ' thành công' : ''}</Text>
                  <Text style={styles.caption}>{entry.date}</Text>
                </View>
                <Text style={[styles.historyAmount, entry.kind === 'release' && styles.release]}>{signed}</Text>
              </View>
            );
          })
        )}
      </ScrollView>

      {editing ? (
        <GoalEditorModal
          goal={{ targetVnd: goal.targetVnd, deadline: goal.deadline }}
          savedVnd={savedVnd}
          cashVnd={snapshot.cashVnd}
          today={today}
          onCancel={() => setEditing(false)}
          onSave={saveGoal}
        />
      ) : null}
    </SafeAreaView>
  );
}

function Metric({ label, shortLabel, value, icon, tone }: { label: string; shortLabel: string; value: number; icon: AppIconName; tone: string }) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View accessibilityLabel={`${label}: ${formatVnd(value)}`} style={styles.metric}>
      <View style={[styles.metricIcon, { backgroundColor: palette.primaryTint }]}><AppIcon name={icon} color={tone} size={17} /></View>
      <Text style={[styles.caption, { color: tone }]} numberOfLines={1}>{shortLabel}</Text>
      <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{formatVnd(value)}</Text>
    </View>
  );
}

const makeStyles = (palette: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  content: { padding: 16, gap: 12, paddingBottom: 42 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerText: { flex: 1, gap: 2 },
  title: { ...type.title, fontSize: 21, lineHeight: 27, color: palette.text },
  heading: { ...type.subheading, fontWeight: '700', color: palette.text },
  body: { ...type.caption, color: palette.muted },
  caption: { ...type.caption, fontSize: 11, lineHeight: 16, color: palette.muted },
  goalTitle: { ...type.bodyBold, color: palette.text },
  pigCard: { backgroundColor: palette.surface, borderRadius: 18, padding: 14, gap: 7, borderWidth: 1, borderColor: palette.borderStrong },
  pig: { height: 92, borderRadius: 13, backgroundColor: '#E4F5F0', alignItems: 'center', justifyContent: 'center' },
  savedRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  savedColumn: { flex: 1, gap: 3 },
  percentColumn: { alignItems: 'flex-end', gap: 3 },
  saved: { ...type.title, fontSize: 25, lineHeight: 31, color: palette.text },
  track: { alignSelf: 'stretch', height: 9, borderRadius: 5, backgroundColor: palette.borderStrong, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: palette.primary, borderRadius: 5 },
  percent: { ...type.title, fontSize: 24, lineHeight: 30, color: palette.primary },
  editButton: { minHeight: 48, minWidth: 48, borderRadius: 13, backgroundColor: palette.primaryTint, borderWidth: 1, borderColor: palette.primaryLight, alignItems: 'center', justifyContent: 'center' },
  metrics: { flexDirection: 'row', gap: 7 },
  metric: { flex: 1, minWidth: 0, backgroundColor: palette.surface, borderRadius: 13, padding: 9, gap: 5, borderWidth: 1, borderColor: palette.border },
  metricIcon: { width: 29, height: 29, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  metricValue: { ...type.bodyBold, fontSize: 13, color: palette.text },
  historyRow: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: palette.surface, borderRadius: 12, padding: 10, minHeight: 56, borderWidth: 1, borderColor: palette.borderStrong },
  historyIcon: { width: 34, height: 34, borderRadius: 9, backgroundColor: palette.primaryTint, alignItems: 'center', justifyContent: 'center' },
  historyDetails: { flex: 1, gap: 2 },
  historyKind: { ...type.body, fontWeight: '600', color: palette.text, fontSize: 12 },
  historyAmount: { ...type.bodyBold, fontSize: 13, color: palette.primary },
  release: { color: palette.dangerText },
});
