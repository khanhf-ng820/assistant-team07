import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTransport } from '../../src/context/TransportContext';
import { colors, radius, shadows, spacing, typography } from '../../src/theme';
import {
  TRANSPORT_PRESETS,
  type TransportPreset,
  parseCoordinateInput,
} from '../../src/transport/presets';

export default function TransportInputScreen() {
  const router = useRouter();
  const { requestRecommendation, isLoading, error } = useTransport();

  const defaultOrigin = TRANSPORT_PRESETS[0];
  const defaultDestination = TRANSPORT_PRESETS[1];

  const [originLabel, setOriginLabel] = useState(defaultOrigin.label);
  const [originLat, setOriginLat] = useState(String(defaultOrigin.point.lat));
  const [originLng, setOriginLng] = useState(String(defaultOrigin.point.lng));

  const [destLabel, setDestLabel] = useState(defaultDestination.label);
  const [destLat, setDestLat] = useState(String(defaultDestination.point.lat));
  const [destLng, setDestLng] = useState(String(defaultDestination.point.lng));

  const [isRaining, setIsRaining] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const selectOriginPreset = (preset: TransportPreset) => {
    setOriginLabel(preset.label);
    setOriginLat(String(preset.point.lat));
    setOriginLng(String(preset.point.lng));
    setValidationError(null);
  };

  const selectDestPreset = (preset: TransportPreset) => {
    setDestLabel(preset.label);
    setDestLat(String(preset.point.lat));
    setDestLng(String(preset.point.lng));
    setValidationError(null);
  };

  const handleSubmit = async () => {
    const origin = parseCoordinateInput(originLat, originLng, originLabel);
    const destination = parseCoordinateInput(destLat, destLng, destLabel);
    if (!origin || !destination) {
      setValidationError('Vui lòng nhập tọa độ hợp lệ (vĩ độ -90..90, kinh độ -180..180).');
      return;
    }

    setValidationError(null);
    try {
      await requestRecommendation({
        origin,
        destination,
        is_student: true,
        is_raining: isRaining,
      });
      router.push('/transport/results');
    } catch {
      // TransportContext surfaces recoverable error state below.
    }
  };

  const displayError = validationError ?? error;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={styles.backButton}
          testID="transport-input-back"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </Pressable>
        <Text style={styles.screenTitle}>Tìm đường tiết kiệm</Text>
        <View style={styles.spacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Điểm đi</Text>
          <View style={styles.chipRow}>
            {TRANSPORT_PRESETS.map((preset) => {
              const active = originLabel === preset.label;
              return (
                <Pressable
                  key={`origin-${preset.id}`}
                  accessibilityRole="button"
                  onPress={() => selectOriginPreset(preset)}
                  style={[styles.chip, active && styles.chipActive]}
                  testID={`origin-preset-${preset.id}`}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.coordRow}>
            <View style={styles.coordField}>
              <Text style={styles.inputLabel}>Vĩ độ</Text>
              <TextInput
                value={originLat}
                onChangeText={(text) => {
                  setOriginLat(text);
                  setOriginLabel('');
                }}
                keyboardType="numeric"
                style={styles.input}
                testID="origin-lat-input"
              />
            </View>
            <View style={styles.coordField}>
              <Text style={styles.inputLabel}>Kinh độ</Text>
              <TextInput
                value={originLng}
                onChangeText={(text) => {
                  setOriginLng(text);
                  setOriginLabel('');
                }}
                keyboardType="numeric"
                style={styles.input}
                testID="origin-lng-input"
              />
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Điểm đến</Text>
          <View style={styles.chipRow}>
            {TRANSPORT_PRESETS.map((preset) => {
              const active = destLabel === preset.label;
              return (
                <Pressable
                  key={`dest-${preset.id}`}
                  accessibilityRole="button"
                  onPress={() => selectDestPreset(preset)}
                  style={[styles.chip, active && styles.chipActive]}
                  testID={`dest-preset-${preset.id}`}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.coordRow}>
            <View style={styles.coordField}>
              <Text style={styles.inputLabel}>Vĩ độ</Text>
              <TextInput
                value={destLat}
                onChangeText={(text) => {
                  setDestLat(text);
                  setDestLabel('');
                }}
                keyboardType="numeric"
                style={styles.input}
                testID="destination-lat-input"
              />
            </View>
            <View style={styles.coordField}>
              <Text style={styles.inputLabel}>Kinh độ</Text>
              <TextInput
                value={destLng}
                onChangeText={(text) => {
                  setDestLng(text);
                  setDestLabel('');
                }}
                keyboardType="numeric"
                style={styles.input}
                testID="destination-lng-input"
              />
            </View>
          </View>
        </View>

        <View style={[styles.card, styles.toggleRow]}>
          <View style={styles.toggleTextGroup}>
            <Text style={styles.toggleTitle}>Trời đang mưa</Text>
            <Text style={styles.toggleSubtitle}>
              Thêm cảnh báo thời tiết khi gợi ý đi bộ
            </Text>
          </View>
          <Switch
            value={isRaining}
            onValueChange={setIsRaining}
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.surface}
            testID="transport-rain-toggle"
          />
        </View>

        {displayError ? (
          <View style={styles.errorBanner} testID="transport-error-banner">
            <Text style={styles.errorText}>{displayError}</Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="So sánh phương án di chuyển"
          disabled={isLoading}
          onPress={() => {
            void handleSubmit();
          }}
          style={({ pressed }) => [
            styles.submitButton,
            isLoading && styles.submitButtonDisabled,
            pressed && !isLoading && styles.pressed,
          ]}
          testID="transport-submit-button"
        >
          {isLoading ? (
            <ActivityIndicator color={colors.surface} />
          ) : (
            <Text style={styles.submitButtonText}>So sánh phương án di chuyển</Text>
          )}
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.xs },
  backText: { ...typography.bodyBold, color: colors.primary, fontSize: 15 },
  screenTitle: { ...typography.subheading, color: colors.text },
  spacer: { width: 64 },
  scrollContent: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.sm,
  },
  sectionLabel: { ...typography.subheading, color: colors.text },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.pillBg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
  },
  chipText: { ...typography.captionBold, color: colors.textSecondary },
  chipTextActive: { color: colors.primary },
  coordRow: { flexDirection: 'row', gap: spacing.md },
  coordField: { flex: 1, gap: spacing.xs },
  inputLabel: { ...typography.caption, color: colors.textSecondary },
  input: {
    ...typography.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleTextGroup: { flex: 1, paddingRight: spacing.md, gap: 2 },
  toggleTitle: { ...typography.bodyBold, color: colors.text },
  toggleSubtitle: { ...typography.caption, color: colors.textSecondary },
  errorBanner: {
    backgroundColor: colors.dangerLight,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { ...typography.body, color: colors.dangerText },
  submitButton: {
    minHeight: 52,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.sm,
  },
  submitButtonDisabled: { opacity: 0.6 },
  submitButtonText: { ...typography.subheading, color: colors.surface },
  pressed: { opacity: 0.85 },
});
