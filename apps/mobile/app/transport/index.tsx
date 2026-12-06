import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import type { TransportPlaceSuggestion } from '../../src/api/contracts';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthContext';
import { useTransport } from '../../src/context/TransportContext';
import { colors, radius, shadows, spacing, typography } from '../../src/theme';
import {
  TRANSPORT_PRESETS,
  type TransportPreset,
  parseCoordinateInput,
} from '../../src/transport/presets';

const AUTOCOMPLETE_DEBOUNCE_MS = 400;

interface PlacePointState {
  readonly label: string;
  readonly latText: string;
  readonly lngText: string;
}

interface PlaceInputSectionProps {
  readonly title: string;
  readonly testIdPrefix: 'origin' | 'destination';
  readonly presetTestIdPrefix: 'origin' | 'dest';
  readonly pointState: PlacePointState;
  readonly onChangePointState: (next: PlacePointState) => void;
  readonly onClearValidationError: () => void;
}

function toErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.userMessage;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Không thể tìm kiếm địa điểm lúc này.';
}

function PlaceInputSection({
  title,
  testIdPrefix,
  presetTestIdPrefix,
  pointState,
  onChangePointState,
  onClearValidationError,
}: PlaceInputSectionProps) {
  const { apiClient } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<TransportPlaceSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const skipNextSearchRef = useRef(false);

  const runSearch = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (trimmed.length < 2) {
        setSuggestions([]);
        setSearchError(null);
        setIsSearching(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      setIsSearching(true);
      setSearchError(null);
      try {
        const res = await apiClient.autocompleteTransportPlaces(trimmed);
        if (seq !== requestSeqRef.current) return;
        setSuggestions(res.items);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setSuggestions([]);
        setSearchError(toErrorMessage(err));
      } finally {
        if (seq === requestSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    [apiClient]
  );

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      requestSeqRef.current += 1;
      setSuggestions([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(() => {
      void runSearch(trimmed);
    }, AUTOCOMPLETE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [searchQuery, runSearch]);

  const handleSelectSuggestion = async (item: TransportPlaceSuggestion) => {
    requestSeqRef.current += 1;
    setSearchError(null);
    setIsSearching(true);
    try {
      const detail = await apiClient.getTransportPlaceDetail(item.ref_id);
      onChangePointState({
        label: detail.name,
        latText: String(detail.lat),
        lngText: String(detail.lng),
      });
      onClearValidationError();
      setSuggestions([]);
      skipNextSearchRef.current = true;
      setSearchQuery(detail.name);
    } catch (err) {
      setSearchError(toErrorMessage(err));
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectPreset = (preset: TransportPreset) => {
    requestSeqRef.current += 1;
    onChangePointState({
      label: preset.label,
      latText: String(preset.point.lat),
      lngText: String(preset.point.lng),
    });
    onClearValidationError();
    setSuggestions([]);
    setSearchError(null);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.sectionLabel}>{title}</Text>

      <TextInput
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Tìm địa chỉ hoặc địa điểm tại TP.HCM…"
        placeholderTextColor={colors.subtle}
        style={styles.searchInput}
        testID={`${testIdPrefix}-search-input`}
      />

      {isSearching ? (
        <View style={styles.searchStatusRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.searchStatusText}>Đang tìm địa điểm…</Text>
        </View>
      ) : null}

      {searchError ? (
        <View style={styles.searchErrorBox} testID={`${testIdPrefix}-search-error`}>
          <Text style={styles.searchErrorText}>{searchError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void runSearch(searchQuery);
            }}
            style={styles.retryChip}
            testID={`${testIdPrefix}-search-retry`}
          >
            <Text style={styles.retryChipText}>Thử lại</Text>
          </Pressable>
        </View>
      ) : null}

      {suggestions.length > 0 ? (
        <View style={styles.suggestionList}>
          {suggestions.map((item) => (
            <Pressable
              key={item.ref_id}
              accessibilityRole="button"
              onPress={() => {
                void handleSelectSuggestion(item);
              }}
              style={({ pressed }) => [styles.suggestionItem, pressed && styles.pressed]}
              testID={`${testIdPrefix}-suggestion-${item.ref_id}`}
            >
              <Text style={styles.suggestionName}>{item.name}</Text>
              <Text style={styles.suggestionAddress}>{item.address}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.chipRow}>
        {TRANSPORT_PRESETS.map((preset) => {
          const active = pointState.label === preset.label;
          return (
            <Pressable
              key={`${testIdPrefix}-${preset.id}`}
              accessibilityRole="button"
              onPress={() => handleSelectPreset(preset)}
              style={[styles.chip, active && styles.chipActive]}
              testID={`${presetTestIdPrefix}-preset-${preset.id}`}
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
            value={pointState.latText}
            onChangeText={(text) =>
              onChangePointState({ ...pointState, latText: text, label: '' })
            }
            keyboardType="numeric"
            style={styles.input}
            testID={`${testIdPrefix}-lat-input`}
          />
        </View>
        <View style={styles.coordField}>
          <Text style={styles.inputLabel}>Kinh độ</Text>
          <TextInput
            value={pointState.lngText}
            onChangeText={(text) =>
              onChangePointState({ ...pointState, lngText: text, label: '' })
            }
            keyboardType="numeric"
            style={styles.input}
            testID={`${testIdPrefix}-lng-input`}
          />
        </View>
      </View>
    </View>
  );
}

export default function TransportInputScreen() {
  const router = useRouter();
  const { requestRecommendation, isLoading, error } = useTransport();

  const defaultOrigin = TRANSPORT_PRESETS[0];
  const defaultDestination = TRANSPORT_PRESETS[1];

  const [originState, setOriginState] = useState<PlacePointState>({
    label: defaultOrigin.label,
    latText: String(defaultOrigin.point.lat),
    lngText: String(defaultOrigin.point.lng),
  });
  const [destState, setDestState] = useState<PlacePointState>({
    label: defaultDestination.label,
    latText: String(defaultDestination.point.lat),
    lngText: String(defaultDestination.point.lng),
  });

  const [isStudent, setIsStudent] = useState(true);
  const [hasBusMonthlyPass, setHasBusMonthlyPass] = useState(false);
  const [hasMetroMonthlyPass, setHasMetroMonthlyPass] = useState(false);
  const [isRaining, setIsRaining] = useState(false);
  const [isUrgent, setIsUrgent] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = async () => {
    const origin = parseCoordinateInput(
      originState.latText,
      originState.lngText,
      originState.label
    );
    const destination = parseCoordinateInput(
      destState.latText,
      destState.lngText,
      destState.label
    );
    if (!origin || !destination) {
      setValidationError('Vui lòng nhập tọa độ hợp lệ (vĩ độ -90..90, kinh độ -180..180).');
      return;
    }

    setValidationError(null);
    try {
      await requestRecommendation({
        origin,
        destination,
        is_student: isStudent,
        has_bus_monthly_pass: hasBusMonthlyPass,
        has_metro_monthly_pass: hasMetroMonthlyPass,
        is_raining: isRaining,
        is_urgent: isUrgent,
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
        <PlaceInputSection
          title="Điểm đi"
          testIdPrefix="origin"
          presetTestIdPrefix="origin"
          pointState={originState}
          onChangePointState={setOriginState}
          onClearValidationError={() => setValidationError(null)}
        />

        <PlaceInputSection
          title="Điểm đến"
          testIdPrefix="destination"
          presetTestIdPrefix="dest"
          pointState={destState}
          onChangePointState={setDestState}
          onClearValidationError={() => setValidationError(null)}
        />

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Tùy chọn sinh viên &amp; vé tháng</Text>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé sinh viên (HSSV)</Text>
              <Text style={styles.toggleSubtitle}>Áp dụng giá vé 3.000 ₫ tuyến trợ giá</Text>
            </View>
            <Switch
              value={isStudent}
              onValueChange={setIsStudent}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor={colors.surface}
              testID="transport-student-toggle"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé tháng xe buýt</Text>
              <Text style={styles.toggleSubtitle}>0 ₫ cho tuyến xe buýt trợ giá</Text>
            </View>
            <Switch
              value={hasBusMonthlyPass}
              onValueChange={setHasBusMonthlyPass}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor={colors.surface}
              testID="transport-bus-pass-toggle"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé tháng Metro Tuyến 1</Text>
              <Text style={styles.toggleSubtitle}>0 ₫ cho lượt đi Metro M1</Text>
            </View>
            <Switch
              value={hasMetroMonthlyPass}
              onValueChange={setHasMetroMonthlyPass}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor={colors.surface}
              testID="transport-metro-pass-toggle"
            />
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

        <View style={[styles.card, styles.toggleRow]}>
          <View style={styles.toggleTextGroup}>
            <Text style={styles.toggleTitle}>Cần đi gấp</Text>
            <Text style={styles.toggleSubtitle}>
              Ưu tiên phương án nhanh nhất trong hạn mức
            </Text>
          </View>
          <Switch
            value={isUrgent}
            onValueChange={setIsUrgent}
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.surface}
            testID="transport-urgent-toggle"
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
  searchInput: {
    ...typography.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  searchStatusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchStatusText: { ...typography.caption, color: colors.textSecondary },
  searchErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.dangerLight,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  searchErrorText: { ...typography.caption, color: colors.dangerText, flex: 1 },
  retryChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  retryChipText: { ...typography.captionBold, color: colors.dangerText },
  suggestionList: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  suggestionItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  suggestionName: { ...typography.bodyBold, color: colors.text },
  suggestionAddress: { ...typography.caption, color: colors.textSecondary },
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
