import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { isApiError } from '../../api/errors';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useLedger } from '../../context/LedgerContext';
import { formatVndDigits } from '../../format';
import { type } from '../../theme';
import { useComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { StatusBar } from 'expo-status-bar';
import { useOptionalPlanner } from '../../planner/PlannerContext';
import { todayInVietnam } from '../../savings/goal';
import {
  CATEGORIES,
  Category,
  CategoryId,
  formatVietnameseDate,
  formatVND,
  shiftIsoDate,
  type TransactionKind,
} from '../../types/transaction';
import { CategoryPickerModal } from './CategoryPickerModal';
import { VirtualNumpad } from './VirtualNumpad';
import { AppIcon, CATEGORY_ICONS, StyledIcon } from '../AppIcon';

interface ManualEntryModalProps {
  visible?: boolean;
  onClose?: () => void;
}

export function ManualEntryModal({ visible, onClose }: ManualEntryModalProps) {
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
  const auth = useOptionalAuth();
  const isApiConfigured = auth?.isApiConfigured ?? false;
  const planner = useOptionalPlanner();
  const {
    isManualEntryOpen,
    closeManualEntry,
    addTransaction,
    addConfirmedExpense,
    refreshBudgetAndGoal,
    availableBalance,
    isBudgetAvailable,
    selectedDate,
    dailyBudgetLimit,
    getSummaryForDate,
    manualEntryPrefill,
    showSuccessToast,
  } = useLedger();

  const isModalVisible = visible ?? (isManualEntryOpen || manualEntryPrefill !== null);
  const resetForm = (options?: {
    kind?: TransactionKind;
    resetCategory?: boolean;
    clearErrors?: boolean;
  }) => {
    if (options?.kind !== undefined) setEntryKind(options.kind);
    setAmountStr('0');
    if (options?.resetCategory) setSelectedCategoryId('food');
    setNote('');
    if (options?.clearErrors) {
      setValidationError(null);
      setLargeConfirmation(null);
    }
  };

  const handleClose = () => {
    if (entryKind === 'income') {
      resetForm({ kind: 'expense' });
    }
    closeManualEntry();
    onClose?.();
  };
  const defaultDate = isApiConfigured ? todayInVietnam() : selectedDate || '2024-07-10';

  // The local fixture preserves Figma's prefilled example.
  const [amountStr, setAmountStr] = useState(isApiConfigured ? '0' : '45000');
  const [entryKind, setEntryKind] = useState<TransactionKind>('expense');
  const [selectedCategoryId, setSelectedCategoryId] = useState<CategoryId>('food');
  const [note, setNote] = useState(isApiConfigured ? '' : 'Cơm trưa');
  const [entryDate, setEntryDate] = useState<string>(selectedDate || '2024-07-10');
  const [isCategoryPickerOpen, setIsCategoryPickerOpen] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [largeConfirmation, setLargeConfirmation] = useState<string | null>(null);
  const saving = useRef(false);
  const editingSuggestion = useRef(false);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    if (isModalVisible) {
      setEntryDate(manualEntryPrefill?.date ?? defaultDate);
      setValidationError(null);
      setLargeConfirmation(null);
    }
  }, [isModalVisible, defaultDate, manualEntryPrefill]);

  useEffect(() => {
    if (manualEntryPrefill) {
      editingSuggestion.current = true;
      setEntryKind(manualEntryPrefill.kind ?? 'expense');
      setAmountStr(manualEntryPrefill.amount);
      setSelectedCategoryId(manualEntryPrefill.categoryId);
      setNote(manualEntryPrefill.note);
    } else if (editingSuggestion.current) {
      editingSuggestion.current = false;
      resetForm({ resetCategory: true });
    }
  }, [manualEntryPrefill]);

  const selectedCategory: Category = CATEGORIES[selectedCategoryId] || CATEGORIES.food;
  const isIncome = entryKind === 'income';
  const numericAmount = parseInt(amountStr || '0', 10);
  const payload = {
    kind: entryKind,
    amount: numericAmount,
    category: isIncome ? 'other' : selectedCategoryId,
    note: note.trim() || (isIncome ? 'Thu nhập khác' : null),
    date: entryDate,
  };
  const fingerprint = JSON.stringify(payload);
  const needsLargeConfirmation = largeConfirmation === fingerprint;
  // Money that has not moved yet is a planned entry; it reaches the ledger on its day.
  const isScheduled = planner !== null && entryDate > planner.today;
  const saveLabel = isScheduled
    ? `Đặt lịch khoản ${isIncome ? 'thu' : 'chi'}`
    : needsLargeConfirmation
    ? `Xác nhận lưu khoản ${isIncome ? 'thu' : 'chi'} lớn`
    : `Lưu khoản ${isIncome ? 'thu' : 'chi'}`;

  function changeEntryKind(kind: TransactionKind) {
    if (kind === entryKind) return;
    resetForm({ kind, clearErrors: true });
  }

  // Virtual numpad handlers
  const handleDigitPress = (digit: string) => {
    setValidationError(null);
    setAmountStr((prev) => {
      if (!prev || prev === '0') return digit;
      if (prev.length >= 9) return prev; // Cap at 999,999,999 VND
      return prev + digit;
    });
  };

  const handleTripleZeroPress = () => {
    setValidationError(null);
    setAmountStr((prev) => {
      if (!prev || prev === '0') return '0';
      if (prev.length >= 7) return prev;
      return prev + '000';
    });
  };

  const handleDeletePress = () => {
    setValidationError(null);
    setAmountStr((prev) => {
      if (prev.length <= 1) return '0';
      return prev.slice(0, -1);
    });
  };

  // Remaining budget preview accounting for existing spending on entryDate (plan §4 line 120, §7 line 217)
  const existingSpentOnDate = getSummaryForDate(entryDate).totalSpent;
  const priorRemainingAllowance = dailyBudgetLimit - existingSpentOnDate;
  const remainingAfterExpense = priorRemainingAllowance - numericAmount;

  const handleSave = async () => {
    if (saving.current) return;

    if (numericAmount <= 0) {
      setValidationError('Vui lòng nhập số tiền lớn hơn 0');
      return;
    }

    saving.current = true;
    setIsSaving(true);
    setValidationError(null);
    const description = note.trim() || (isIncome ? 'Thu nhập khác' : selectedCategory.name);
    try {
      if (isScheduled) {
        const result = await planner.addPlan(
          {
            title: description, kind: entryKind, categoryId: isIncome ? 'other' : selectedCategoryId,
            amountVnd: numericAmount, startDate: entryDate, endDate: entryDate, weekdays: [0, 1, 2, 3, 4, 5, 6],
          },
          'user'
        );
        if (!result.ok) {
          setValidationError(result.error);
          return;
        }
        showSuccessToast(`Đã đặt lịch “${description}”`);
      } else if (isApiConfigured && auth) {
        if (pending.current?.fingerprint !== fingerprint) {
          pending.current = {
            fingerprint,
            key: `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          };
        }
        const tx = await auth.apiClient.createTransaction({
          ...payload, idempotency_key: pending.current.key,
          ...(needsLargeConfirmation ? { confirm_large_amount: true } : {}),
        });
        addConfirmedExpense(tx);
        if (isIncome) await refreshBudgetAndGoal();
        pending.current = null;
      } else {
        const now = new Date();
        const hours = now.getHours().toString().padStart(2, '0');
        const minutes = now.getMinutes().toString().padStart(2, '0');
        addTransaction({
          amount: numericAmount,
          kind: entryKind,
          categoryId: isIncome ? 'other' : selectedCategoryId,
          note: description,
          date: entryDate,
          time: `${hours}:${minutes}`,
        });
      }
      resetForm({ kind: 'expense' });
      handleClose();
    } catch (error) {
      if (isApiError(error) && error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED') {
        setLargeConfirmation(fingerprint);
      }
      setValidationError(isApiError(error) ? error.userMessage : `Không thể lưu khoản ${isIncome ? 'thu' : 'chi'}. Vui lòng thử lại.`);
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  const formattedAmountDisplay = numericAmount > 0 ? formatVndDigits(numericAmount) : '0';

  return (
    <Modal
      testID="manual-entry-modal"
      visible={isModalVisible}
      animationType="slide"
      onRequestClose={() => { if (!saving.current) handleClose(); }}
    >
      <StatusBar style={palette.statusBarStyle} />
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        {/* Top Header with >= 48dp Back Button */}
        <View style={styles.topHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
            disabled={isSaving}
            onPress={handleClose}
            hitSlop={8}
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            testID="manual-entry-back"
          >
            <StyledIcon name="chevronLeft" style={styles.backIcon} />
          </Pressable>

          <Text accessibilityRole="header" style={styles.headerTitle}>
            {isIncome ? 'Thêm khoản thu' : 'Thêm khoản chi'}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        {/* Thin accent separator */}
        <View style={styles.accentDivider} />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.kindRow}>
            {(['expense', 'income'] as const).map((kind) => (
              <Pressable
                key={kind}
                accessibilityRole="button"
                accessibilityState={{ selected: entryKind === kind }}
                disabled={isSaving}
                onPress={() => changeEntryKind(kind)}
                style={[styles.kindButton, entryKind === kind && styles.kindButtonActive]}
                testID={`manual-kind-${kind}`}
              >
                <Text style={[styles.kindText, { color: kind === 'income' ? colors.successText : colors.danger }]}>
                  {kind === 'income' ? '+ Khoản thu' : '− Khoản chi'}
                </Text>
              </Pressable>
            ))}
          </View>
          {/* Amount Display Section */}
          <View style={styles.amountSection}>
            <Text style={styles.amountLabel}>{isIncome ? 'SỐ TIỀN NHẬN ĐƯỢC' : 'SỐ TIỀN CHI TIÊU'}</Text>
            <View style={styles.amountRow}>
              <Text style={[styles.amountNumberText, isIncome && { color: colors.successText }]} testID="amount-display-value">
                {isIncome ? '+' : ''}{formattedAmountDisplay}
              </Text>
              <Text style={styles.amountCurrencyUnderlined}> ₫</Text>
            </View>

            {/* Remaining budget badge (carenta-implementation-plan §4 line 120) */}
            <View
              style={[
                styles.budgetBadge,
                !isIncome && remainingAfterExpense < 0 && styles.budgetBadgeOverspent,
              ]}
              testID="remaining-budget-badge"
            >
              <Text
                style={[
                  styles.budgetBadgeText,
                  !isIncome && remainingAfterExpense < 0 && styles.budgetBadgeTextOverspent,
                ]}
              >
                {isIncome
                  ? isBudgetAvailable
                    ? `Số dư sau khi nhận: ${formatVND(availableBalance + numericAmount)}`
                    : 'Số dư sẽ được cập nhật sau khi đồng bộ'
                  : remainingAfterExpense >= 0
                  ? `Còn ${formatVND(remainingAfterExpense)} sau khoản chi này`
                  : `Vượt ngân sách ${formatVND(Math.abs(remainingAfterExpense))} sau khoản chi này`}
              </Text>
            </View>

            {validationError ? (
              <Text style={styles.errorText}>{validationError}</Text>
            ) : null}
          </View>

          {/* Form Card (Category & Note) */}
          <View style={styles.formCard}>
            {/* Category Row */}
            {!isIncome ? <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Danh mục hiện tại: ${selectedCategory.name}. Bấm để thay đổi.`}
              onPress={() => setIsCategoryPickerOpen(true)}
              style={({ pressed }) => [styles.formRow, pressed && styles.pressed]}
              testID="category-selector-button"
            >
              <View
                style={[
                  styles.fieldIconBox,
                  { backgroundColor: selectedCategory.backgroundColor },
                ]}
              >
                <AppIcon name={CATEGORY_ICONS[selectedCategory.id]} color={selectedCategory.color} size={24} />
              </View>

              <View style={styles.fieldInfo}>
                <Text style={styles.fieldLabel}>Danh mục</Text>
                <Text style={styles.fieldValue} testID="selected-category-name">
                  {selectedCategory.name}
                </Text>
              </View>

              <StyledIcon name="chevronDown" style={styles.chevronIcon} />
            </Pressable> : (
              <View style={styles.kindRow}>
                {['Làm việc', 'Được tặng', 'Nhặt được'].map((source) => (
                  <Pressable key={source} accessibilityRole="button" accessibilityState={{ selected: note === source }} disabled={isSaving}
                    onPress={() => setNote(source)} style={[styles.kindButton, note === source && styles.kindButtonActive]}>
                    <Text style={styles.kindText}>{source}</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Inner divider */}
            <View style={styles.cardDivider} />

            {/* Note Input Row */}
            <View style={styles.formRow}>
              <View style={[styles.fieldIconBox, styles.noteIconBg]}>
                <AppIcon name="edit" color={palette.primary} size={21} />
              </View>

              <View style={styles.fieldInfo}>
                <Text style={styles.fieldLabel}>Ghi chú</Text>
                <TextInput
                  accessibilityLabel={isIncome ? 'Nhập ghi chú khoản thu' : 'Nhập ghi chú khoản chi'}
                  value={note}
                  onChangeText={setNote}
                  maxLength={255}
                  placeholder={isIncome ? 'Ví dụ: Tiền làm thêm...' : 'Nhập tên khoản chi...'}
                  placeholderTextColor={colors.subtle}
                  style={styles.noteInput}
                  testID="manual-entry-note-input"
                />
              </View>
            </View>
          </View>

          {/* Transaction Date Row with prev/next day switcher */}
          <View style={styles.dateRow}>
            <Text style={styles.dateLabel}>Ngày giao dịch</Text>
            <View style={styles.dateControls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ngày trước"
                onPress={() => setEntryDate((prev) => shiftIsoDate(prev, -1))}
                hitSlop={4}
                style={({ pressed }) => [styles.dateStepButton, pressed && styles.pressed]}
                testID="manual-entry-prev-date"
              >
                <StyledIcon name="chevronLeft" style={styles.dateStepIcon} />
              </Pressable>

              <View style={styles.dateValueGroup}>
                <AppIcon name="calendar" color={palette.primary} size={16} />
                <Text
                  accessibilityLabel={formatVietnameseDate(entryDate)}
                  numberOfLines={2}
                  style={styles.dateValueText}
                  testID="manual-entry-date-value"
                >
                  {entryDate === todayInVietnam() || (!isApiConfigured && entryDate === '2024-07-10') ? 'Hôm nay\n' : ''}
                  {entryDate.split('-').reverse().join('/')}
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ngày sau"
                onPress={() => setEntryDate((prev) => shiftIsoDate(prev, 1))}
                hitSlop={4}
                style={({ pressed }) => [styles.dateStepButton, pressed && styles.pressed]}
                testID="manual-entry-next-date"
              >
                <StyledIcon name="chevronRight" style={styles.dateStepIcon} />
              </Pressable>
            </View>
          </View>

          {/* Virtual Numpad */}
          <VirtualNumpad
            onDigitPress={handleDigitPress}
            onTripleZeroPress={handleTripleZeroPress}
            onDeletePress={handleDeletePress}
          />

        </ScrollView>

        <View style={styles.saveFooter}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isSaving ? 'Đang lưu giao dịch' : saveLabel}
            accessibilityState={{ disabled: isSaving }}
            disabled={isSaving}
            onPress={handleSave}
            style={({ pressed }) => [
              styles.saveButton,
              isSaving && styles.saveButtonDisabled,
              pressed && styles.pressed,
            ]}
            testID={isIncome ? 'submit-income-button' : 'submit-expense-button'}
          >
            <StyledIcon name="check" style={styles.saveCheckIcon} />
            <Text style={styles.saveButtonText}>
              {isSaving ? 'Đang lưu...' : saveLabel}
            </Text>
          </Pressable>
        </View>

        {/* Category Picker Modal */}
        <CategoryPickerModal
          visible={isCategoryPickerOpen}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={(cat) => setSelectedCategoryId(cat.id)}
          onClose={() => setIsCategoryPickerOpen(false)}
        />
      </SafeAreaView>
    </Modal>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  backButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  backIcon: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.text,
  },
  headerTitle: {
    ...type.heading,
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  headerSpacer: {
    width: 48,
  },
  accentDivider: {
    height: 1,
    backgroundColor: colors.borderStrong,
    marginHorizontal: 20,
    borderRadius: 2,
    marginBottom: 8,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 10,
  },
  kindRow: { flexDirection: 'row', gap: 6 },
  kindButton: {
    flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface,
  },
  kindButtonActive: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
  kindText: { ...type.captionBold, color: colors.text, textAlign: 'center' },
  amountSection: {
    alignItems: 'center',
    paddingVertical: 8,
    gap: 7,
  },
  amountLabel: {
    ...type.captionBold,
    color: colors.muted,
    fontSize: 12,
    letterSpacing: 0.8,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  amountNumberText: {
    ...type.amountHero,
    fontSize: 42,
    fontWeight: '800',
    color: colors.text,
  },
  amountCurrencyUnderlined: {
    fontSize: 32,
    fontWeight: '800',
    color: colors.text,
    textDecorationLine: 'underline',
  },
  budgetBadge: {
    backgroundColor: colors.successSoft,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
  },
  budgetBadgeOverspent: {
    backgroundColor: colors.dangerSoft,
  },
  budgetBadgeText: {
    ...type.captionBold,
    color: colors.successText,
    fontSize: 13,
  },
  budgetBadgeTextOverspent: {
    color: colors.danger,
  },
  errorText: {
    ...type.caption,
    color: colors.danger,
    marginTop: 4,
  },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 16,
    paddingVertical: 4,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 8,
    elevation: 1,
  },
  formRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 12,
  },
  fieldIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteIconBg: {
    backgroundColor: colors.surfaceSubtle,
  },
  fieldInfo: {
    flex: 1,
    gap: 2,
  },
  fieldLabel: {
    ...type.caption,
    color: colors.subtle,
    fontSize: 11,
  },
  fieldValue: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 15,
  },
  noteInput: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 15,
    padding: 0,
    margin: 0,
  },
  chevronIcon: {
    fontSize: 18,
    color: colors.subtle,
    fontWeight: '700',
  },
  cardDivider: {
    height: 1,
    backgroundColor: colors.borderSubtle,
  },
  dateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
    gap: 8,
  },
  dateLabel: {
    ...type.body,
    color: colors.muted,
    fontSize: 12,
    maxWidth: 90,
  },
  dateControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  dateStepButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dateStepIcon: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  dateValueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  dateValueText: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
  saveFooter: { paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 54,
    backgroundColor: colors.primaryButton,
    borderRadius: 12,
    marginTop: 4,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 3,
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveCheckIcon: {
    color: colors.surface,
    fontSize: 18,
    fontWeight: '800',
  },
  saveButtonText: {
    ...type.bodyBold,
    color: colors.surface,
    fontSize: 16,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
  },
});
