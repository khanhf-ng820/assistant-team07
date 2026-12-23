import { useLocalSearchParams, useRouter } from 'expo-router';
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
import { Header } from '../../src/components/Header';
import type { TransportPlaceSuggestion } from '../../src/api/contracts';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthContext';
import { useTransport } from '../../src/context/TransportContext';
import type { SavedPlaceInput } from '../../src/transport/localStorage';
import { radius, shadows, spacing, typography } from '../../src/theme';
import { useComponentColors, useThemedStyles } from '../../src/context/ThemeContext';
import { foldVietnamese } from '../../src/planner/vietnamese';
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
  readonly showGpsButton?: boolean;
  readonly initialQuery?: string;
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
  showGpsButton = false,
  initialQuery = '',
}: PlaceInputSectionProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const { apiClient } = useAuth();
  const { fetchCurrentGpsOrigin } = useTransport();
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [suggestions, setSuggestions] = useState<TransportPlaceSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const skipNextSearchRef = useRef(false);
  const [showCoordinates, setShowCoordinates] = useState(false);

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

  const handleUseGps = async () => {
    setGpsNotice(null);
    setIsLocating(true);
    const result = await fetchCurrentGpsOrigin();
    setIsLocating(false);
    if (result.status === 'granted') {
      requestSeqRef.current += 1;
      onChangePointState({
        label: 'Vị trí hiện tại',
        latText: String(result.lat),
        lngText: String(result.lng),
      });
      onClearValidationError();
      setSuggestions([]);
      setSearchError(null);
      return;
    }
    setGpsNotice(
      result.status === 'denied'
        ? 'Chưa được cấp quyền vị trí. Bạn có thể tìm địa chỉ thủ công bên dưới.'
        : 'Không lấy được vị trí hiện tại. Hãy tìm địa chỉ thủ công bên dưới.'
    );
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

      {showGpsButton ? (
        <>
          <Pressable
            accessibilityRole="button"
            disabled={isLocating}
            onPress={() => {
              void handleUseGps();
            }}
            style={({ pressed }) => [styles.gpsButton, pressed && styles.pressed]}
            testID="origin-gps-button"
          >
            <Text style={styles.gpsButtonText}>
              {isLocating ? 'Đang lấy vị trí…' : 'Dùng vị trí hiện tại (GPS)'}
            </Text>
          </Pressable>
          {gpsNotice ? (
            <View style={styles.noticeBox} testID="origin-gps-notice">
              <Text style={styles.noticeText}>{gpsNotice}</Text>
            </View>
          ) : null}
        </>
      ) : null}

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

      <View style={styles.selectedRow}>
        <Text style={styles.selectedText} testID={`${testIdPrefix}-selected`}>
          {pointState.label ? (
            <>Đang chọn: <Text style={styles.selectedName}>{pointState.label}</Text></>
          ) : pointState.latText.trim() && pointState.lngText.trim() ? (
            'Đang dùng tọa độ tự nhập'
          ) : (
            'Chưa chọn địa điểm'
          )}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showCoordinates }}
          onPress={() => setShowCoordinates((shown) => !shown)}
          style={styles.coordToggle}
          testID={`${testIdPrefix}-coordinates-toggle`}
        >
          <Text style={styles.coordToggleText}>{showCoordinates ? 'Ẩn tọa độ' : 'Nhập tọa độ'}</Text>
        </Pressable>
      </View>
      {showCoordinates ? (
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
      ) : null}
    </View>
  );
}

function findPreset(place: string): TransportPreset | undefined {
  const words = foldVietnamese(place).split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return undefined;
  return TRANSPORT_PRESETS.find((preset) => {
    const name = ` ${foldVietnamese(`${preset.label} ${preset.subtitle}`).replace(/[^a-z0-9]+/g, ' ')} `;
    return words.every((word) => name.includes(` ${word} `));
  });
}

export default function TransportInputScreen() {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const {
    requestRecommendation,
    isLoading,
    error,
    savedPlaces,
    savePlace,
    deletePlace,
    commuterPreferences,
    updateCommuterPreferences,
  } = useTransport();

  const defaultOrigin = TRANSPORT_PRESETS[0];
  // The assistant may send the place the student named; an unknown one is searched for instead.
  const { destination: requestedPlace } = useLocalSearchParams<{ destination?: string }>();
  const requestedPreset = requestedPlace ? findPreset(requestedPlace) : undefined;
  const isUnknownPlace = Boolean(requestedPlace) && !requestedPreset;
  const defaultDestination = requestedPreset ?? TRANSPORT_PRESETS[1];

  const [originState, setOriginState] = useState<PlacePointState>({
    label: defaultOrigin.label,
    latText: String(defaultOrigin.point.lat),
    lngText: String(defaultOrigin.point.lng),
  });
  const [destState, setDestState] = useState<PlacePointState>(
    isUnknownPlace
      ? { label: '', latText: '', lngText: '' }
      : {
          label: defaultDestination.label,
          latText: String(defaultDestination.point.lat),
          lngText: String(defaultDestination.point.lng),
        }
  );

  const [isRaining, setIsRaining] = useState(false);
  const [isUrgent, setIsUrgent] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [placeLabelInput, setPlaceLabelInput] = useState('');
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const [placeNotice, setPlaceNotice] = useState<string | null>(null);

  const handleSavePlace = () => {
    const existing = editingPlaceId
      ? savedPlaces.find((p) => p.id === editingPlaceId)
      : undefined;
    const coords = existing
      ? { lat: existing.lat, lng: existing.lng }
      : parseCoordinateInput(originState.latText, originState.lngText, null);
    if (!coords) {
      setPlaceNotice('Hãy chọn điểm đi trước khi lưu địa điểm.');
      return;
    }
    const result = savePlace(
      { label: placeLabelInput, lat: coords.lat, lng: coords.lng },
      editingPlaceId
    );
    if (!result.ok) {
      setPlaceNotice(
        result.reason === 'limit_reached'
          ? 'Bạn chỉ lưu tối đa 5 địa điểm. Hãy xóa bớt để thêm mới.'
          : 'Hãy nhập tên cho địa điểm.'
      );
      return;
    }
    setPlaceNotice(null);
    setPlaceLabelInput('');
    setEditingPlaceId(null);
  };

  const fillFromSavedPlace = (place: SavedPlaceInput, target: 'origin' | 'dest') => {
    const next = { label: place.label, latText: String(place.lat), lngText: String(place.lng) };
    if (target === 'origin') setOriginState(next);
    else setDestState(next);
    setValidationError(null);
  };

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
      setValidationError('Hãy chọn điểm đi và điểm đến. Nếu tự nhập tọa độ, vĩ độ từ -90 đến 90, kinh độ từ -180 đến 180.');
      return;
    }

    setValidationError(null);
    try {
      await requestRecommendation({
        origin,
        destination,
        is_student: commuterPreferences.isStudent,
        has_bus_monthly_pass: commuterPreferences.hasBusMonthlyPass,
        has_metro_monthly_pass: commuterPreferences.hasMetroMonthlyPass,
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
      <Header title="Tìm đường tiết kiệm" onBack={() => router.back()} backTestID="transport-input-back" />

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
          showGpsButton
        />

        <PlaceInputSection
          title="Điểm đến"
          testIdPrefix="destination"
          presetTestIdPrefix="dest"
          pointState={destState}
          onChangePointState={setDestState}
          onClearValidationError={() => setValidationError(null)}
          initialQuery={isUnknownPlace ? requestedPlace : ''}
        />

        <View style={styles.card} testID="saved-places-section">
          <Text style={styles.sectionLabel}>Địa điểm đã lưu (tối đa 5)</Text>
          <View style={styles.savedPlaceFormRow}>
            <TextInput
              value={placeLabelInput}
              onChangeText={setPlaceLabelInput}
              placeholder="Tên địa điểm (VD: Trường, Nhà trọ)"
              placeholderTextColor={colors.subtle}
              style={styles.savedPlaceInput}
              testID="saved-place-label-input"
            />
            <Pressable
              accessibilityRole="button"
              onPress={handleSavePlace}
              style={({ pressed }) => [styles.savedPlaceSaveBtn, pressed && styles.pressed]}
              testID="saved-place-save-button"
            >
              <Text style={styles.savedPlaceSaveBtnText}>
                {editingPlaceId ? 'Cập nhật' : 'Lưu điểm đi'}
              </Text>
            </Pressable>
          </View>
          {placeNotice ? (
            <View style={styles.noticeBox} testID="saved-places-limit-notice">
              <Text style={styles.noticeText}>{placeNotice}</Text>
            </View>
          ) : null}
          {savedPlaces.length === 0 ? (
            <Text style={styles.savedPlaceEmpty}>
              Chưa có địa điểm đã lưu. Chọn điểm đi rồi nhập tên để lưu cục bộ trên máy.
            </Text>
          ) : (
            <View style={styles.savedPlaceList}>
              {savedPlaces.map((place) => (
                <View key={place.id} style={styles.savedPlaceRow}>
                  <Text style={styles.savedPlaceLabel}>{place.label}</Text>
                  <View style={styles.savedPlaceActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => fillFromSavedPlace(place, 'origin')}
                      style={styles.savedPlaceActionBtn}
                      testID={`saved-place-origin-${place.id}`}
                    >
                      <Text style={styles.savedPlaceActionText}>Điểm đi</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => fillFromSavedPlace(place, 'dest')}
                      style={styles.savedPlaceActionBtn}
                      testID={`saved-place-dest-${place.id}`}
                    >
                      <Text style={styles.savedPlaceActionText}>Điểm đến</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setEditingPlaceId(place.id);
                        setPlaceLabelInput(place.label);
                        setPlaceNotice(null);
                      }}
                      style={styles.savedPlaceActionBtn}
                      testID={`saved-place-edit-${place.id}`}
                    >
                      <Text style={styles.savedPlaceActionText}>Sửa</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        deletePlace(place.id);
                        if (editingPlaceId === place.id) {
                          setEditingPlaceId(null);
                          setPlaceLabelInput('');
                        }
                      }}
                      style={styles.savedPlaceActionBtn}
                      testID={`saved-place-delete-${place.id}`}
                    >
                      <Text style={[styles.savedPlaceActionText, styles.savedPlaceDeleteText]}>
                        Xóa
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Tùy chọn sinh viên &amp; vé tháng</Text>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé sinh viên (HSSV)</Text>
              <Text style={styles.toggleSubtitle}>Áp dụng giá vé 3.000 ₫ tuyến trợ giá</Text>
            </View>
            <Switch
              value={commuterPreferences.isStudent}
              onValueChange={(value) => updateCommuterPreferences({ isStudent: value })}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor="#FFFFFF"
              testID="transport-student-toggle"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé tháng xe buýt</Text>
              <Text style={styles.toggleSubtitle}>0 ₫ cho tuyến xe buýt trợ giá</Text>
            </View>
            <Switch
              value={commuterPreferences.hasBusMonthlyPass}
              onValueChange={(value) => updateCommuterPreferences({ hasBusMonthlyPass: value })}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor="#FFFFFF"
              testID="transport-bus-pass-toggle"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextGroup}>
              <Text style={styles.toggleTitle}>Vé tháng Metro Tuyến 1</Text>
              <Text style={styles.toggleSubtitle}>0 ₫ cho lượt đi Metro M1</Text>
            </View>
            <Switch
              value={commuterPreferences.hasMetroMonthlyPass}
              onValueChange={(value) => updateCommuterPreferences({ hasMetroMonthlyPass: value })}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor="#FFFFFF"
              testID="transport-metro-pass-toggle"
            />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Chuyến đi này</Text>
          <View style={styles.toggleRow}>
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
              thumbColor="#FFFFFF"
              testID="transport-rain-toggle"
            />
          </View>
          <View style={styles.toggleRow}>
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
              thumbColor="#FFFFFF"
              testID="transport-urgent-toggle"
            />
          </View>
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

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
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
  selectedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  selectedText: { ...typography.caption, color: colors.textSecondary, flex: 1 },
  selectedName: { ...typography.captionBold, color: colors.text },
  coordToggle: { minHeight: 48, justifyContent: 'center' },
  coordToggleText: { ...typography.captionBold, color: colors.primary },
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
  gpsButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  gpsButtonText: { ...typography.captionBold, color: colors.primary },
  noticeBox: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  noticeText: { ...typography.caption, color: colors.textSecondary },
  savedPlaceFormRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  savedPlaceInput: {
    flex: 1,
    ...typography.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  savedPlaceSaveBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    minHeight: 40,
    justifyContent: 'center',
  },
  savedPlaceSaveBtnText: { ...typography.captionBold, color: colors.surface },
  savedPlaceEmpty: { ...typography.caption, color: colors.textSecondary },
  savedPlaceList: { gap: spacing.sm },
  savedPlaceRow: {
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: spacing.xs,
  },
  savedPlaceLabel: { ...typography.bodyBold, color: colors.text },
  savedPlaceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  savedPlaceActionBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.pillBg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  savedPlaceActionText: { ...typography.captionBold, color: colors.primary },
  savedPlaceDeleteText: { color: colors.dangerText },
  pressed: { opacity: 0.85 },
});
