import React from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type ComponentColors, useComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { ALL_WEEKDAYS, type Weekday } from '../../planner/types';
import { sortWeekdays, weekdayShortLabel } from '../../planner/vietnamese';
import { radius, spacing, typography } from '../../theme';
import { CATEGORIES, type CategoryId } from '../../types/transaction';
import { AppIcon, CATEGORY_ICONS } from '../AppIcon';
import { Button } from '../Button';
import { PressableScale } from '../PressableScale';
import { VndAmountInput } from '../VndAmountInput';

/** Bottom sheet shared by the habit, planned-spending and suggestion editors. */
export function FormSheet({
  visible, title, subtitle, onClose, onSubmit, submitLabel, busy, error, children, testID,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  busy: boolean;
  error: string | null;
  children: React.ReactNode;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} testID={testID} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.overlay}>
        <Pressable accessibilityLabel="Đóng" style={styles.backdrop} onPress={close} />
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.flex}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
            </View>
            <PressableScale accessibilityRole="button" accessibilityLabel="Đóng" onPress={close} style={styles.close}>
              <AppIcon name="close" color={palette.muted} size={20} />
            </PressableScale>
          </View>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          <Button testID={`${testID}-submit`} title={submitLabel} size="lg" loading={busy} onPress={onSubmit} style={styles.submit} />
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

export function TitleField({ value, onChange, placeholder, testID }: {
  value: string; onChange: (value: string) => void; placeholder: string; testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  return (
    <Field label="Tên khoản">
      <TextInput
        testID={testID} accessibilityLabel="Tên khoản" value={value} onChangeText={onChange} maxLength={60}
        placeholder={placeholder} placeholderTextColor={colors.muted} style={styles.input}
      />
    </Field>
  );
}

export function AmountField({ value, onChange, label, testID }: {
  value: string; onChange: (value: string) => void; label: string; testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Field label={label}>
      <VndAmountInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} placeholder="0" style={styles.input} />
    </Field>
  );
}

export function CategoryField({ value, onChange }: { value: CategoryId; onChange: (value: CategoryId) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  return (
    <Field label="Danh mục">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
        {Object.values(CATEGORIES).map((category) => {
          const selected = category.id === value;
          return (
            <PressableScale
              key={category.id} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={category.name}
              onPress={() => onChange(category.id)} style={[styles.chip, selected && styles.chipOn]}
            >
              <AppIcon name={CATEGORY_ICONS[category.id]} size={17} color={selected ? palette.primary : palette.muted} />
              <Text style={[styles.chipText, selected && styles.chipTextOn]}>{category.name}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>
    </Field>
  );
}

export function WeekdayField({ value, onChange }: { value: readonly Weekday[]; onChange: (value: Weekday[]) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Field label="Lặp vào">
      <View style={styles.days}>
        {ALL_WEEKDAYS.map((day) => {
          const selected = value.includes(day);
          return (
            <Pressable
              key={day} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
              accessibilityLabel={day === 0 ? 'Chủ nhật' : `Thứ ${day + 1}`}
              onPress={() => onChange(sortWeekdays(selected ? value.filter((item) => item !== day) : [...value, day]))}
              style={[styles.day, selected && styles.dayOn]} testID={`weekday-${day}`}
            >
              <Text style={[styles.dayText, selected && styles.dayTextOn]}>{weekdayShortLabel(day)}</Text>
            </Pressable>
          );
        })}
      </View>
    </Field>
  );
}

export function ChoiceRow<T extends string>({ options, value, onChange, testID }: {
  options: readonly { value: T; label: string }[]; value: T | null; onChange: (value: T) => void; testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.choices}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={option.label}
            onPress={() => onChange(option.value)} style={[styles.choice, selected && styles.chipOn]}
            testID={testID ? `${testID}-${option.value}` : undefined}
          >
            <Text style={[styles.chipText, styles.choiceText, selected && styles.chipTextOn]}>{option.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlayBackdrop },
    backdrop: { ...StyleSheet.absoluteFill },
    sheet: {
      maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
      paddingHorizontal: spacing.lg, paddingTop: 10,
    },
    handle: { width: 44, height: 4, borderRadius: 2, backgroundColor: colors.borderStrong, alignSelf: 'center', marginBottom: 8 },
    header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    title: { ...typography.heading, fontSize: 18, fontWeight: '700', color: colors.text },
    subtitle: { ...typography.caption, color: colors.muted },
    close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
    body: { gap: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md },
    field: { gap: 6 },
    label: { ...typography.caption, color: colors.muted },
    input: {
      ...typography.body, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
      paddingHorizontal: 14, color: colors.text, backgroundColor: colors.background,
    },
    chips: { gap: spacing.sm, paddingRight: spacing.lg },
    chip: {
      minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: radius.md,
      borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background,
    },
    chipOn: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
    chipText: { ...typography.caption, color: colors.text },
    chipTextOn: { color: colors.primary, fontWeight: '700' },
    days: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
    day: {
      flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, borderWidth: 1,
      borderColor: colors.border, backgroundColor: colors.background,
    },
    dayOn: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
    dayText: { ...typography.caption, color: colors.muted },
    dayTextOn: { color: colors.primary, fontWeight: '700' },
    choices: { flexDirection: 'row', gap: spacing.sm },
    choice: {
      flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, borderWidth: 1,
      borderColor: colors.border, backgroundColor: colors.background, paddingHorizontal: 6,
    },
    choiceText: { textAlign: 'center' },
    error: { ...typography.caption, color: colors.dangerText, textAlign: 'center', paddingBottom: spacing.sm },
    submit: { width: '100%', marginBottom: spacing.md },
  });
