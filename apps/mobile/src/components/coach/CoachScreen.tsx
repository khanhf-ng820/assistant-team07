import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type CoachTest, type CoachTestResult, useOptionalCoach } from '../../coach/CoachContext';
import type { CoachKind } from '../../coach/types';
import { type ComponentColors, useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { WriteResult } from '../../planner/types';
import { spacing, typography } from '../../theme';
import { Button } from '../Button';
import { Header } from '../Header';
import { MealWindowsCard } from './MealWindowsCard';

const KINDS: readonly { readonly kind: CoachKind; readonly title: string; readonly detail: string }[] = [
  { kind: 'large_transaction', title: 'Giao dịch lớn', detail: 'Khi bắt được khoản lớn hơn hẳn các khoản bạn hay chi' },
  { kind: 'over_budget', title: 'Vượt hạn mức ngày', detail: 'Khi tổng chi hôm nay vượt hạn mức' },
  { kind: 'meal', title: 'Quên ghi bữa ăn', detail: 'Khi qua khung giờ ăn mà chưa thấy khoản nào' },
  { kind: 'day_review', title: 'Kiểm tra lúc 21:00', detail: 'Chỉ nhắc khi hôm nay có vẻ ghi thiếu' },
  { kind: 'digest', title: 'Tổng kết tuần, tháng, năm', detail: 'AI viết một dòng nhận xét vào tối cuối kỳ' },
  { kind: 'app_usage', title: 'Thời gian dùng ứng dụng', detail: 'So thời gian chơi game, mua sắm, đặt đồ ăn, gọi xe, xem video và mở ví với tiền đã chi. Nhiều nhất 2 lần mỗi tuần' },
];

const TESTS: readonly { readonly test: CoachTest; readonly title: string }[] = [
  { test: 'large_transaction', title: 'Giao dịch lớn' },
  { test: 'over_budget', title: 'Vượt hạn mức ngày' },
  { test: 'meal', title: 'Quên ghi bữa ăn' },
  { test: 'day_review', title: 'Kiểm tra lúc 21:00' },
  { test: 'digest_week', title: 'Tổng kết tuần' },
  { test: 'digest_month', title: 'Tổng kết tháng' },
  { test: 'digest_year', title: 'Tổng kết năm' },
  { test: 'app_usage', title: 'Thời gian dùng ứng dụng' },
  { test: 'scheduled', title: 'Hẹn giờ sau 1 phút' },
];

export function CoachScreen({ onBack }: { onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const coach = useOptionalCoach();
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<CoachTest | null>(null);
  const [results, setResults] = useState<Partial<Record<CoachTest, CoachTestResult>>>({});

  if (!coach || coach.status !== 'ready') {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.screen} testID="coach-screen">
        <Header title="Người quản lý chi tiêu AI" onBack={onBack} />
        <View style={styles.content}>
          <Text style={styles.meta}>
            {coach?.status === 'error' ? 'Không đọc được cài đặt đã lưu. Dữ liệu cũ vẫn được giữ nguyên.' : 'Đang mở cài đặt…'}
          </Text>
          {coach?.status === 'error' ? <Button title="Thử lại" onPress={coach.retry} testID="coach-retry" /> : null}
        </View>
      </SafeAreaView>
    );
  }

  const { settings } = coach.document;
  const save = (change: Promise<WriteResult>) => void change.then((result) => setError(result.ok ? null : result.error));
  const toggleAll = (enabled: boolean) => {
    if (!enabled) return save(coach.setEnabled(false));
    Alert.alert(
      'Bật Người quản lý chi tiêu AI?',
      'Để phân tích, CARENTA gửi các khoản chi của bạn (số tiền, danh mục, ghi chú, ngày giờ), hạn mức ngày và khung giờ ăn đến Gemini. AI chỉ viết lời nhắc, không tự ghi hay sửa khoản nào.',
      [{ text: 'Không', style: 'cancel' }, { text: 'Đồng ý và bật', onPress: () => save(coach.setEnabled(true)) }]
    );
  };
  const toggleKind = (kind: CoachKind, enabled: boolean) => {
    if (kind !== 'app_usage' || !enabled) return save(coach.setKind(kind, enabled));
    Alert.alert(
      'Cho phép đọc thời gian dùng ứng dụng?',
      'CARENTA chỉ gửi đến Gemini tổng thời gian và thời gian ban đêm trong 7 ngày của từng nhóm: game, mua sắm, đặt đồ ăn, gọi xe, xem video, ví và ngân hàng. Tên ứng dụng không rời khỏi điện thoại, và CARENTA không đọc nội dung bên trong ứng dụng nào.',
      [
        { text: 'Không', style: 'cancel' },
        {
          text: 'Đồng ý',
          onPress: () => {
            save(coach.setKind('app_usage', true));
            if (coach.usageAccess === 'denied') void coach.openUsageSettings();
          },
        },
      ]
    );
  };
  const run = async (test: CoachTest) => {
    setRunning(test);
    const result = await coach.sendTest(test);
    setResults((previous) => ({ ...previous, [test]: result }));
    setRunning(null);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen} testID="coach-screen">
      <Header title="Người quản lý chi tiêu AI" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.title}>Nhắc theo chi tiêu của bạn</Text>
              <Text style={styles.meta}>AI đọc sổ chi và chỉ nhắc khi có điều đáng nói. Khi bật, dữ liệu chi tiêu được gửi đến Gemini.</Text>
            </View>
            <Switch
              testID="coach-enabled" accessibilityLabel="Bật Người quản lý chi tiêu AI" value={settings.enabled} onValueChange={toggleAll}
              trackColor={{ false: colors.borderStrong, true: colors.primary }} thumbColor="#FFFFFF"
            />
          </View>
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error} testID="coach-error">{error}</Text> : null}
        </View>

        <Text accessibilityRole="header" style={styles.section}>Khi nào nhắc</Text>
        <View style={styles.card}>
          {KINDS.map(({ kind, title, detail }) => {
            const isUnavailable = kind === 'app_usage' && coach.usageAccess === 'unavailable';
            const isOverBudget = kind === 'over_budget';
            // The existing warning speaks without the manager, so its switch works without it too.
            const isDisabled = !settings.enabled && !(isOverBudget && coach.isWarnedElsewhere);
            return (
              <View key={kind}>
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Text style={styles.name}>{title}</Text>
                    <Text style={styles.meta}>
                      {isUnavailable ? 'Chỉ có trên Android, trong bản cài đặt đầy đủ của CARENTA'
                        : isOverBudget && coach.isWarnedElsewhere ? 'Cảnh báo này không cần AI, nên vẫn nhắc khi tắt công tắc chính. Tắt ở đây nếu không muốn nhận' : detail}
                    </Text>
                  </View>
                  <Switch
                    testID={`coach-kind-${kind}`} accessibilityLabel={title} value={isOverBudget ? coach.isOverBudgetOn : settings.kinds[kind] && !isUnavailable}
                    disabled={isDisabled || isUnavailable} onValueChange={(enabled) => toggleKind(kind, enabled)}
                    trackColor={{ false: colors.borderStrong, true: colors.primary }} thumbColor="#FFFFFF"
                  />
                </View>
                {kind === 'app_usage' && settings.kinds.app_usage && coach.usageAccess === 'denied' ? (
                  <Button
                    title="Mở cài đặt cấp quyền" size="sm" variant="secondary" testID="coach-open-usage-settings"
                    onPress={() => void coach.openUsageSettings()}
                  />
                ) : null}
              </View>
            );
          })}
        </View>

        <MealWindowsCard />

        <Text accessibilityRole="header" style={styles.section}>Thử thông báo</Text>
        <View style={styles.card}>
          <Text style={styles.meta}>
            Gửi ngay một thông báo có chữ [Thử], không cần chờ đúng giờ. Một số nút gửi dữ liệu chi tiêu đến Gemini để viết câu thật.
          </Text>
          {TESTS.map(({ test, title }) => {
            const result = results[test];
            return (
              <View key={test} style={styles.test}>
                <View style={styles.row}>
                  <Text style={[styles.name, styles.flex]}>{title}</Text>
                  <Button
                    title="Thử" size="sm" variant="secondary" testID={`coach-test-${test}`} accessibilityLabel={`Thử thông báo ${title}`}
                    loading={running === test} disabled={!settings.enabled || (running !== null && running !== test)}
                    onPress={() => void run(test)}
                  />
                </View>
                {result ? (
                  <Text accessibilityLiveRegion="polite" testID={`coach-test-result-${test}`} style={result.ok ? styles.meta : styles.error}>
                    {result.ok ? `“${result.title}” ${result.note}` : result.error}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {!settings.enabled ? <Text style={styles.meta}>Bật công tắc ở trên để dùng các nút thử.</Text> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 40 },
    card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
    title: { ...typography.bodyBold, fontSize: 16, color: colors.text },
    name: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    section: { ...typography.captionBold, color: colors.muted, marginTop: spacing.sm },
    test: { borderTopWidth: 1, borderTopColor: colors.border, paddingBottom: 4 },
    error: { ...typography.caption, color: colors.dangerText },
  });
