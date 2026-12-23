import { useState } from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_WITHDRAWAL_REASON_LENGTH, MIN_WITHDRAWAL_REASON_LENGTH, newMovementKey } from '../../context/LedgerContext';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { formatVnd } from '../../format';
import { parseVnd, recommendSavings } from '../../savings/goal';
import { radius, typography } from '../../theme';
import { WITHDRAWAL_REASONS } from '../planner/ActionCard';
import { PressableScale } from '../PressableScale';
import { VndAmountInput } from '../VndAmountInput';

/** Takes money out of savings. The reason is required, so the student can look back at it later. */
export function WithdrawSavingsModal({ goalTitle, targetVnd, savedVnd, deadline, today, onCancel, onConfirm }: {
  goalTitle: string; targetVnd: number; savedVnd: number; deadline: string; today: string; onCancel: () => void;
  onConfirm: (amountVnd: number, reason: string, key: string) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const [amountText, setAmountText] = useState('');
  const [reason, setReasonText] = useState('');
  /** Stays the same for a retry, so a lost answer never takes the money out twice. */
  const [key, setKey] = useState(newMovementKey);
  const changeAmount = (text: string) => {
    setAmountText(text);
    setKey(newMovementKey());
  };
  const setReason = (text: string) => {
    setReasonText(text);
    setKey(newMovementKey());
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = parseVnd(amountText);
  const isTooMuch = amount !== null && amount > savedVnd;
  const hasReason = reason.trim().length >= MIN_WITHDRAWAL_REASON_LENGTH;
  const canConfirm = amount !== null && !isTooMuch && hasReason && !busy;
  const need = (saved: number) => recommendSavings({ targetVnd, savedVnd: saved, today, deadline }).dailyVnd;
  const before = need(savedVnd);
  const after = amount !== null && !isTooMuch ? need(savedVnd - amount) : null;

  const submit = async () => {
    if (!canConfirm || amount === null) return;
    setBusy(true);
    setError(null);
    const result = await onConfirm(amount, reason.trim(), key);
    if (!result.ok) {
      setBusy(false);
      setError(result.error ?? 'Không thể rút tiền lúc này.');
    }
  };

  return (
    <Modal testID="withdraw-savings-modal" visible transparent animationType="fade" onRequestClose={() => { if (!busy) onCancel(); }}>
      <KeyboardAvoidingView behavior="padding" style={styles.overlay}>
        <View accessibilityViewIsModal style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" bounces={false}>
            <Text accessibilityRole="header" style={styles.title}>Rút tiền tiết kiệm</Text>
            <Text style={styles.body}>Mục tiêu “{goalTitle}” đang có {formatVnd(savedVnd)}.</Text>
            <VndAmountInput
              testID="withdraw-amount" accessibilityLabel="Số tiền rút" placeholder="Nhập số tiền VND" placeholderTextColor={palette.muted}
              value={amountText} onChangeText={changeAmount} editable={!busy} style={styles.input}
            />
            {isTooMuch ? <Text accessibilityRole="alert" style={styles.error}>Trong heo chỉ còn {formatVnd(savedVnd)}.</Text> : null}

            <Text style={styles.label}>Lý do rút (bắt buộc)</Text>
            <View style={styles.chips}>
              {WITHDRAWAL_REASONS.map((item) => (
                <PressableScale
                  key={item} accessibilityRole="button" accessibilityState={{ selected: reason === item }} disabled={busy}
                  onPress={() => setReason(item)} style={[styles.chip, reason === item && styles.chipSelected]}
                >
                  <Text style={[styles.chipText, reason === item && styles.chipTextSelected]}>{item}</Text>
                </PressableScale>
              ))}
            </View>
            <TextInput
              testID="withdraw-reason" accessibilityLabel="Lý do rút tiết kiệm" placeholder="Hoặc tự nhập lý do"
              placeholderTextColor={palette.muted} value={reason} onChangeText={setReason} editable={!busy} multiline
              submitBehavior="blurAndSubmit" maxLength={MAX_WITHDRAWAL_REASON_LENGTH} style={styles.input}
            />
            {after !== null ? (
              <Text style={styles.notice} testID="withdraw-effect">
                Để vẫn kịp hạn, mỗi ngày cần để dành {before !== null && before !== after ? `${formatVnd(before)} → ` : ''}{formatVnd(after)}.
              </Text>
            ) : null}
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

            <View style={styles.actions}>
              <PressableScale accessibilityRole="button" disabled={busy} onPress={onCancel} style={styles.button} testID="withdraw-cancel">
                <Text style={styles.buttonText}>Hủy</Text>
              </PressableScale>
              <PressableScale
                testID="withdraw-confirm" accessibilityRole="button" accessibilityState={{ disabled: !canConfirm, busy }}
                disabled={!canConfirm} onPress={() => void submit()} style={[styles.button, styles.primary, !canConfirm && styles.disabled]}
              >
                <Text style={[styles.buttonText, styles.primaryText]}>{busy ? 'Đang lưu…' : 'Rút tiền'}</Text>
              </PressableScale>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 16 },
    sheet: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.border, maxHeight: '92%' },
    content: { padding: 16, gap: 10 },
    title: { ...typography.subheading, color: colors.text },
    body: { ...typography.caption, color: colors.muted },
    label: { ...typography.captionBold, color: colors.text },
    input: {
      ...typography.body, minHeight: 48, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background,
      borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: colors.text,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
    chipSelected: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
    chipText: { ...typography.caption, color: colors.text },
    chipTextSelected: { ...typography.captionBold, color: colors.primary },
    notice: { ...typography.caption, color: colors.warningText, backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: 10 },
    error: { ...typography.caption, color: colors.dangerText },
    actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
    button: {
      flex: 1, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center',
      justifyContent: 'center', paddingHorizontal: 12,
    },
    buttonText: { ...typography.bodyBold, color: colors.text },
    primary: { backgroundColor: colors.primaryButton, borderColor: colors.primaryButton },
    primaryText: { color: colors.background },
    disabled: { opacity: 0.5 },
  });
