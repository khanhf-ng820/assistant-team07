import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatVndDigits } from '../format';
import { formatVnd, parseLocalDate, parseVnd, progressPercent, recommendSavings, type SavingsRecommendation } from '../savings/goal';
import { type } from '../theme';
import { useComponentColors, useThemeMode, useThemedStyles } from '../context/ThemeContext';
import { AppIcon } from './AppIcon';
import { GoalDeadlinePickerModal } from './onboarding/GoalDeadlinePickerModal';

export type GoalDraft = { title: string; targetVnd: number; deadline: string };

export type GoalSaveResult = { ok: boolean; error?: string };

type Props = {
  goal: GoalDraft;
  savedVnd: number;
  cashVnd: number;
  today: string;
  mode?: 'create' | 'edit';
  onCancel: () => void;
  onSave: (goal: GoalDraft) => Promise<GoalSaveResult | void> | GoalSaveResult | void;
};

/** Set/Edit Goal ("Đặt/Thay đổi Goal"). Cancelling discards the draft. */
export function GoalEditorModal({
  goal,
  savedVnd,
  cashVnd,
  today,
  mode = 'edit',
  onCancel,
  onSave,
}: Props) {
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
  const [title, setTitle] = useState(goal.title);
  const [targetText, setTargetText] = useState(formatVndDigits(goal.targetVnd));
  const [deadline, setDeadline] = useState(goal.deadline);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const trimmedTitle = title.trim();
  const titleError =
    trimmedTitle.length < 1 || trimmedTitle.length > 100
      ? 'Nhập tên mục tiêu (1–100 ký tự).'
      : null;
  const targetVnd = parseVnd(targetText);
  const deadlineValid = parseLocalDate(deadline) !== null;
  // An existing goal may already be past its deadline: still show its overdue
  // state, but require a new deadline before saving.
  const plan =
    targetVnd !== null && deadlineValid ? recommendSavings({ targetVnd, savedVnd, today, deadline }) : null;
  const pastDeadline = plan !== null && plan.savingDays < 0;
  const targetError = targetVnd === null ? 'Nhập số tiền mục tiêu hợp lệ (VND).' : null;
  const deadlineError = !deadlineValid
    ? 'Nhập ngày theo dạng YYYY-MM-DD.'
    : pastDeadline
      ? 'Hạn mục tiêu không được trước hôm nay.'
      : null;
  const valid = titleError === null && targetVnd !== null && plan !== null && !pastDeadline;
  const percent = progressPercent(targetVnd ?? goal.targetVnd, savedVnd);

  async function handleSave() {
    if (!valid || isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const result = await onSave({
        title: trimmedTitle,
        targetVnd,
        deadline: deadline.trim(),
      });
      if (result && !result.ok) {
        setSaveError(result.error ?? 'Không thể lưu mục tiêu tiết kiệm.');
      }
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message
          ? error.message
          : 'Không thể lưu mục tiêu tiết kiệm.'
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal
      testID="goal-editor"
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!isSaving) onCancel();
      }}
    >
      <StatusBar style={palette.statusBarStyle} />
      <SafeAreaView style={styles.overlay}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View accessibilityViewIsModal style={styles.sheet}>
            <View style={styles.header}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hủy"
                disabled={isSaving}
                onPress={onCancel}
                style={styles.backButton}
              >
                <AppIcon name="chevronLeft" color={colors.text} />
              </Pressable>
              <Text accessibilityRole="header" style={styles.heading}>
                {mode === 'create' ? 'Đặt mục tiêu tiết kiệm' : 'Đổi mục tiêu tiết kiệm'}
              </Text>
            </View>
            <View style={styles.readOnly}>
              <Text style={styles.label}>Đã tiết kiệm</Text>
              <View style={styles.progressHeader}>
                <Text style={styles.value}>{formatVnd(savedVnd)}</Text>
                <Text style={styles.progressLabel}>{percent}%</Text>
              </View>
              <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${percent}%` }]} /></View>
              <Text style={styles.label}>Mục tiêu {formatVnd(targetVnd ?? goal.targetVnd)}</Text>
            </View>

            <View style={styles.fieldFull}>
              <Text style={styles.label}>Tên mục tiêu</Text>
              <TextInput
                accessibilityLabel="Tên mục tiêu"
                placeholder="Heo đất"
                placeholderTextColor={colors.muted}
                maxLength={100}
                value={title}
                onChangeText={(next) => {
                  setTitle(next);
                  if (saveError) setSaveError(null);
                }}
                editable={!isSaving}
                style={styles.input}
              />
            </View>
            {titleError ? <Text style={styles.error}>{titleError}</Text> : null}

            <View style={styles.fieldRow}>
              <View style={styles.field}>
                <Text style={styles.label}>Số tiền thực tế</Text>
                <View style={styles.readOnlyField}>
                  <Text accessibilityLabel={`Số tiền thực tế ${formatVnd(cashVnd)}, chỉ đọc`} style={styles.fieldValue}>
                    {formatVnd(cashVnd)}
                  </Text>
                </View>
              </View>
              <View style={styles.field}>
                <Text style={styles.label}>Số tiền mục tiêu (₫)</Text>
                <TextInput
                  accessibilityLabel="Số tiền mục tiêu"
                  keyboardType="number-pad"
                  value={targetText}
                  onChangeText={(next) => {
                    setTargetText(next);
                    if (saveError) setSaveError(null);
                  }}
                  editable={!isSaving}
                  style={styles.input}
                />
              </View>
            </View>
            {targetError ? <Text style={styles.error}>{targetError}</Text> : null}

            <Text style={styles.label}>Hạn mục tiêu</Text>
            <View style={styles.dateRow}>
              <TextInput
                accessibilityLabel="Hạn mục tiêu"
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.muted}
                value={deadline}
                onChangeText={(next) => {
                  setDeadline(next);
                  if (saveError) setSaveError(null);
                }}
                autoCapitalize="none"
                editable={!isSaving}
                style={[styles.input, styles.dateInput]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Chọn ngày hoàn thành"
                disabled={isSaving}
                onPress={() => setDatePickerOpen(true)}
                style={styles.backButton}
              >
                <AppIcon name="calendar" color={colors.primary} />
              </Pressable>
            </View>
            {deadlineError ? <Text style={styles.error}>{deadlineError}</Text> : null}

            {plan ? <Recommendation plan={plan} /> : null}
            {saveError ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {saveError}
              </Text>
            ) : null}

          </View>
        </ScrollView>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Lưu mục tiêu"
            accessibilityState={{ disabled: !valid || isSaving, busy: isSaving }}
            disabled={!valid || isSaving}
            onPress={() => {
              void handleSave();
            }}
            style={[styles.button, styles.primary, (!valid || isSaving) && styles.disabled]}
          >
            <Text style={styles.primaryText}>{isSaving ? 'Đang lưu...' : 'Lưu mục tiêu'}</Text>
          </Pressable>
        </View>
        <GoalDeadlinePickerModal
          visible={datePickerOpen}
          selectedDate={deadline}
          today={today}
          onCancel={() => setDatePickerOpen(false)}
          onConfirm={(date) => { setDeadline(date); setDatePickerOpen(false); }}
        />
      </SafeAreaView>
    </Modal>
  );
}

function Recommendation({ plan }: { plan: SavingsRecommendation }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.recommendation}>
      <Text style={styles.label}>Mức tiết kiệm đề xuất</Text>
      <RecommendationBody plan={plan} />
      <Text style={styles.caption}>Tính từ các giao dịch đã xác nhận</Text>
    </View>
  );
}

function RecommendationBody({ plan }: { plan: SavingsRecommendation }) {
  const styles = useThemedStyles(makeStyles);
  switch (plan.status) {
    case 'completed':
      return <Text style={styles.value}>Đã đạt mục tiêu</Text>;
    case 'overdue':
      return (
        <>
          <Text style={[styles.value, styles.overdue]}>Đã quá hạn {-plan.savingDays} ngày</Text>
          <Text style={styles.body}>
            Còn thiếu {formatVnd(plan.remainingVnd)}. Chọn hạn mới để tính mức tiết kiệm.
          </Text>
        </>
      );
    case 'due_today':
      return <Text style={styles.value}>Cần {formatVnd(plan.dailyVnd)} trong hôm nay</Text>;
    case 'on_track':
      return (
        <>
          <Text style={styles.recommendationValue}>{formatVnd(plan.dailyVnd)} / ngày</Text>
          <Text style={styles.body}>
            {formatVnd(plan.thirtyDayVnd)} / tháng (30 ngày) · còn {plan.savingDays} ngày
          </Text>
        </>
      );
  }
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.background },
  scrollContent: { flexGrow: 1 },
  sheet: { backgroundColor: colors.background, padding: 16, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { ...type.heading, color: colors.text, flex: 1 },
  backButton: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  readOnly: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, gap: 7, borderWidth: 1, borderColor: colors.borderStrong },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { ...type.captionBold, color: colors.primary, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 20, backgroundColor: colors.primaryTint },
  progressTrack: { height: 5, borderRadius: 4, backgroundColor: colors.borderStrong, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.primary },
  fieldRow: { flexDirection: 'row', gap: 8 },
  field: { flex: 1, gap: 5 },
  fieldFull: { gap: 5 },
  readOnlyField: { minHeight: 48, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 10, justifyContent: 'center' },
  fieldValue: { ...type.bodyBold, color: colors.text, fontSize: 13 },
  dateRow: { flexDirection: 'row', gap: 8 },
  dateInput: { flex: 1 },
  label: { ...type.caption, color: colors.muted },
  value: { ...type.heading, color: colors.text },
  recommendationValue: { ...type.title, color: colors.primary },
  body: { ...type.body, color: colors.text },
  caption: { ...type.caption, color: colors.muted },
  input: { ...type.body, minHeight: 48, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 12, color: colors.text },
  error: { ...type.caption, color: colors.danger },
  overdue: { color: colors.danger },
  recommendation: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, padding: 14, gap: 7 },
  actions: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  button: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.savings },
  disabled: { opacity: 0.5 },
  primaryText: { ...type.body, fontWeight: '600', color: colors.surface },
});
