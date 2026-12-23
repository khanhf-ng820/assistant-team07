import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { VoiceCaptureDraftItem, VoiceDraftLike } from '../../api/contracts';
import type { ManualEntryPrefill } from '../../context/LedgerContext';
import { MAX_VALIDATION_VND_INPUT_DIGITS, formatVnd } from '../../format';
import { todayInVietnam } from '../../savings/goal';
import { radius, spacing, typography } from '../../theme';
import { useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import {
  CATEGORIES,
  type CategoryId,
  formatVietnameseDate,
  type TransactionKind,
} from '../../types/transaction';
import { Button } from '../Button';
import { ChoiceRow } from '../planner/PlannerForm';
import { VndAmountInput } from '../VndAmountInput';

export interface VoiceDraftReviewSheetProps {
  draft: VoiceDraftLike;
  saving?: boolean;
  saveError?: string | null;
  confirmDisabled?: boolean;
  fallbackDate?: string;
  frozenFallbackDate?: string | null;
  resolveFallbackDate?: () => string;
  needsLargeConfirmation?: boolean;
  savedIndices?: number[];
  deletedIndices?: number[];
  pendingIndices?: number[];
  pendingItems?: Record<number, VoiceCaptureDraftItem>;
  savedItems?: Record<number, VoiceCaptureDraftItem>;
  initialExcludedIndices?: number[];
  initialEditedItems?: Record<number, VoiceCaptureDraftItem>;
  pendingLargeItem?: { origIdx: number; amount: number } | null;
  onConfirm: (draft: VoiceDraftLike) => void;
  onConfirmMultiple?: (items: VoiceCaptureDraftItem[], originalIndices?: number[]) => void;
  onBatchStateChange?: (state: {
    excludedIndices: number[];
    editedItems: Record<number, VoiceCaptureDraftItem>;
  }) => void;
  onEditManual?: (prefill: ManualEntryPrefill) => void;
  onCancel: () => void;
}

const KIND_OPTIONS: readonly { value: TransactionKind; label: string }[] = [
  { value: 'expense', label: 'Tiền ra' },
  { value: 'income', label: 'Tiền vào' },
];

const EMPTY_PENDING_ITEMS: Record<number, VoiceCaptureDraftItem> = {};

function msUntilVietnamMidnight(): number {
  const vnNowMs = Date.now() + 7 * 3600 * 1000;
  const remaining = 86_400_000 - (vnNowMs % 86_400_000);
  return Math.max(1000, remaining + 50);
}

const MAX_INLINE_AMOUNT_VND = 1_000_000_000_000;
const PLAIN_DIGITS_AMOUNT_RE = /^\d+$/;
const GROUPED_VND_AMOUNT_RE = /^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\s\d{3})+)$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoCalendarDate(raw: string): boolean {
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseStrictVndAmountInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!PLAIN_DIGITS_AMOUNT_RE.test(trimmed) && !GROUPED_VND_AMOUNT_RE.test(trimmed)) {
    return null;
  }
  const normalizedDigits = trimmed.replace(/[.,\s]/g, '');
  const parsedAmount = Number(normalizedDigits);
  if (
    !Number.isSafeInteger(parsedAmount) ||
    parsedAmount <= 0 ||
    parsedAmount > MAX_INLINE_AMOUNT_VND
  ) {
    return null;
  }
  return parsedAmount;
}

const UNCERTAIN_FIELD_LABELS: Record<string, string> = {
  amount: 'Số tiền',
  category: 'Danh mục',
  merchant: 'Địa điểm',
  description: 'Ghi chú',
  occurred_on: 'Ngày chi',
  timestamp: 'Thời gian',
  recognized_text: 'Nội dung giọng nói',
};

export function hasValidConfirmableDraft(
  draft: Pick<VoiceDraftLike, 'amount' | 'category' | 'kind'>
): boolean {
  return (
    draft.amount !== null &&
    Number.isSafeInteger(draft.amount) &&
    draft.amount > 0 &&
    (draft.category !== null || draft.kind === 'income')
  );
}

function formatUncertainFields(fields: string[]): string {
  const labels = fields.map((field) => UNCERTAIN_FIELD_LABELS[field] ?? field);
  return labels.join(', ');
}

export function VoiceDraftReviewSheet({
  draft,
  saving = false,
  saveError,
  confirmDisabled = false,
  fallbackDate,
  frozenFallbackDate = null,
  resolveFallbackDate,
  needsLargeConfirmation = false,
  savedIndices = [],
  deletedIndices = [],
  pendingIndices = [],
  pendingItems = EMPTY_PENDING_ITEMS,
  savedItems = EMPTY_PENDING_ITEMS,
  initialExcludedIndices = [],
  initialEditedItems = {},
  pendingLargeItem = null,
  onConfirm,
  onConfirmMultiple,
  onBatchStateChange,
  onEditManual,
  onCancel,
}: VoiceDraftReviewSheetProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const isFrozenFallback = Boolean(frozenFallbackDate);
  const isLiveFallback =
    !isFrozenFallback && (fallbackDate === undefined || resolveFallbackDate !== undefined);
  const resolveEffectiveDate = useCallback(
    () => (resolveFallbackDate ? resolveFallbackDate() : (fallbackDate ?? todayInVietnam())),
    [fallbackDate, resolveFallbackDate]
  );
  const [liveFallbackDate, setLiveFallbackDate] = useState<string>(() => resolveEffectiveDate());
  const effectiveFallbackDate =
    frozenFallbackDate ?? (isLiveFallback ? liveFallbackDate : (fallbackDate ?? liveFallbackDate));

  useEffect(() => {
    if (!isLiveFallback) {
      return;
    }
    let mounted = true;
    let midnightTimer: ReturnType<typeof setTimeout> | null = null;
    const syncDate = () => {
      if (!mounted) return;
      const nextDate = resolveEffectiveDate();
      setLiveFallbackDate((prev) => (prev === nextDate ? prev : nextDate));
    };
    const scheduleNextMidnight = () => {
      midnightTimer = setTimeout(() => {
        syncDate();
        if (mounted) {
          syncDate();
    scheduleNextMidnight();
        }
      }, msUntilVietnamMidnight());
    };
    syncDate();
    scheduleNextMidnight();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncDate();
      }
    });
    return () => {
      mounted = false;
      if (midnightTimer !== null) {
        clearTimeout(midnightTimer);
      }
      subscription?.remove?.();
    };
  }, [isLiveFallback, resolveEffectiveDate]);

  const [excludedIndices, setExcludedIndices] = useState<number[]>(() => initialExcludedIndices);
  const [editedItems, setEditedItems] = useState<Record<number, VoiceCaptureDraftItem>>(
    () => initialEditedItems
  );
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editAmountText, setEditAmountText] = useState('');
  const [editNoteText, setEditNoteText] = useState('');
  const [editDateText, setEditDateText] = useState('');
  const [editDateTouched, setEditDateTouched] = useState(false);
  const [editCategory, setEditCategory] = useState<CategoryId>('other');
  const [editAmountError, setEditAmountError] = useState<string | null>(null);
  const [editDateError, setEditDateError] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<TransactionKind>('expense');
  const [singleKind, setSingleKind] = useState<TransactionKind>(draft.kind ?? 'expense');

  const draftItems = useMemo(() => draft.items ?? [], [draft.items]);
  const isMultiItem = draftItems.length > 1;

  const resolvedItems = useMemo(
    () => draftItems.map((item, idx) => pendingItems[idx] ?? savedItems[idx] ?? editedItems[idx] ?? item),
    [draftItems, editedItems, pendingItems, savedItems]
  );

  const selectedValidPairs = useMemo(
    () =>
      resolvedItems
        .map((item, idx) => ({ item, idx }))
        .filter(({ item, idx }) => !excludedIndices.includes(idx) && hasValidConfirmableDraft(item)),
    [resolvedItems, excludedIndices]
  );
  const unsavedSelectedPairs = useMemo(
    () =>
      selectedValidPairs.filter(
        ({ idx }) => !savedIndices.includes(idx) && !deletedIndices.includes(idx)
      ),
    [selectedValidPairs, savedIndices, deletedIndices]
  );
  const unsavedSelectedItems = useMemo(
    () => unsavedSelectedPairs.map((pair) => pair.item),
    [unsavedSelectedPairs]
  );
  const hasIncome = resolvedItems.some((item) => item.kind === 'income');
  const totalUnsavedSelectedAmount = useMemo(
    () =>
      unsavedSelectedItems.reduce(
        (sum, item) => sum + (item.kind === 'income' ? -1 : 1) * (item.amount ?? 0),
        0
      ),
    [unsavedSelectedItems]
  );
  const activeLargeItem = useMemo(
    () =>
      pendingLargeItem !== null &&
      unsavedSelectedPairs.some(
        ({ item, idx }) =>
          idx === pendingLargeItem.origIdx && item.amount === pendingLargeItem.amount
      )
        ? pendingLargeItem
        : null,
    [pendingLargeItem, unsavedSelectedPairs]
  );

  const toggleItem = (idx: number) => {
    if (
      saving ||
      savedIndices.includes(idx) ||
      deletedIndices.includes(idx) ||
      pendingIndices.includes(idx)
    ) {
      return;
    }
    if (!excludedIndices.includes(idx) && editingIndex === idx) {
      setEditingIndex(null);
      setEditAmountError(null);
      setEditDateError(null);
    }
    const nextExcluded = excludedIndices.includes(idx)
      ? excludedIndices.filter((item) => item !== idx)
      : [...excludedIndices, idx];
    setExcludedIndices(nextExcluded);
    onBatchStateChange?.({ excludedIndices: nextExcluded, editedItems });
  };

  const openInlineEdit = (idx: number, item: VoiceCaptureDraftItem) => {
    if (
      saving ||
      savedIndices.includes(idx) ||
      deletedIndices.includes(idx) ||
      pendingIndices.includes(idx)
    ) {
      return;
    }
    setEditingIndex(idx);
    setEditAmountText(
      item.amount !== null && Number.isSafeInteger(item.amount) && item.amount > 0
        ? String(item.amount)
        : ''
    );
    setEditNoteText(item.description?.trim() || item.merchant?.trim() || '');
    setEditDateText(item.occurred_on ?? '');
    setEditDateTouched(false);
    setEditCategory(item.category ?? 'other');
    setEditKind(item.kind ?? 'expense');
    setEditAmountError(null);
    setEditDateError(null);
  };

  const saveInlineEdit = (idx: number, original: VoiceCaptureDraftItem) => {
    if (
      saving ||
      savedIndices.includes(idx) ||
      deletedIndices.includes(idx) ||
      pendingIndices.includes(idx)
    ) {
      return;
    }
    const nextAmount = parseStrictVndAmountInput(editAmountText);
    if (nextAmount === null) {
      setEditAmountError('Số tiền không hợp lệ (1 – 1.000.000.000.000 ₫).');
      return;
    }
    const trimmedDate = editDateText.trim();
    if (trimmedDate && !isValidIsoCalendarDate(trimmedDate)) {
      setEditDateError('Ngày chi phải theo định dạng YYYY-MM-DD hợp lệ.');
      return;
    }

    const trimmedNote = editNoteText.trim();
    const dateConfirmed =
      Boolean(trimmedDate) && (editDateTouched || trimmedDate !== (original.occurred_on ?? ''));
    const preservedUncertain = original.uncertain_fields.filter(
      (field) =>
        field !== 'amount' &&
        field !== 'category' &&
        field !== 'description' &&
        field !== 'merchant' &&
        (!dateConfirmed || field !== 'occurred_on')
    );
    const nextOccurredOn = trimmedDate
      ? trimmedDate
      : editDateTouched
        ? null
        : original.occurred_on;
    const nextEditedItems: Record<number, VoiceCaptureDraftItem> = {
      ...editedItems,
      [idx]: {
        ...original,
        ...(editKind !== (original.kind ?? 'expense') ? { kind: editKind } : {}),
        amount: nextAmount,
        currency: 'VND',
        category: editKind === 'income' ? 'other' : editCategory,
        description: trimmedNote || null,
        merchant: trimmedNote ? original.merchant : null,
        occurred_on: nextOccurredOn,
        uncertain_fields: preservedUncertain,
        has_low_confidence: preservedUncertain.length > 0,
      },
    };
    setEditedItems(nextEditedItems);
    onBatchStateChange?.({ excludedIndices, editedItems: nextEditedItems });
    setEditAmountError(null);
    setEditDateError(null);
    setEditingIndex(null);
  };

  if (isMultiItem) {
    return (
      <View testID="voice-draft-review-sheet" style={styles.container}>
        <Text accessibilityRole="header" style={styles.title}>
          Xác nhận {draftItems.length} khoản {hasIncome ? 'thu chi' : 'chi'}
        </Text>

        <View style={styles.transcriptBox}>
          <Text style={styles.transcriptLabel}>Nội dung nhận diện</Text>
          <Text testID="voice-draft-recognized-text" style={styles.transcriptText}>
            {draft.recognized_text?.trim()
              ? `“${draft.recognized_text.trim()}”`
              : 'Đã tách thành nhiều khoản chi'}
          </Text>
        </View>

        <View style={styles.multiList} testID="voice-draft-multi-list">
          {resolvedItems.map((item, idx) => {
            const isExcluded = excludedIndices.includes(idx);
            const isSaved = savedIndices.includes(idx);
            const isDeleted = !isSaved && deletedIndices.includes(idx);
            const isPending = !isSaved && !isDeleted && pendingIndices.includes(idx);
            const isLocked = isSaved || isDeleted || isPending;
            const itemValid = hasValidConfirmableDraft(item);
            const catInfo = item.category ? CATEGORIES[item.category] : null;
            const itemNote = item.description?.trim() || item.merchant?.trim() || 'Chưa có ghi chú';
            const isEditing = !isLocked && editingIndex === idx;

            return (
              <View
                key={`voice-item-${idx}`}
                style={[styles.multiItemCard, isExcluded && styles.multiItemExcluded]}
                testID={`voice-draft-item-${idx}`}
              >
                <View style={styles.multiItemHeader}>
                  <Text style={styles.multiItemIndex}>Khoản #{idx + 1}</Text>
                  <View style={styles.multiItemHeaderActions}>
                    {isSaved ? (
                      <Text
                        style={styles.multiItemSavedBadge}
                        testID={`voice-draft-item-saved-${idx}`}
                      >
                        Đã lưu
                      </Text>
                    ) : isDeleted ? (
                      <Text
                        style={styles.multiItemWarnBadge}
                        testID={`voice-draft-item-deleted-${idx}`}
                      >
                        Đã xóa
                      </Text>
                    ) : isPending ? (
                      <Text
                        style={styles.multiItemWarnBadge}
                        testID={`voice-draft-item-pending-${idx}`}
                      >
                        Chờ đồng bộ
                      </Text>
                    ) : !itemValid || item.has_low_confidence ? (
                      <Text style={styles.multiItemWarnBadge}>Cần kiểm tra</Text>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Sửa khoản ${idx + 1}`}
                      disabled={saving || isLocked}
                      onPress={() => {
                        if (isEditing) {
                          setEditingIndex(null);
                          setEditAmountError(null);
                          setEditDateError(null);
                        } else {
                          openInlineEdit(idx, item);
                        }
                      }}
                      style={[styles.miniButton, (saving || isLocked) && styles.miniButtonDisabled]}
                      testID={`voice-draft-item-edit-${idx}`}
                    >
                      <Text style={styles.miniButtonText}>{isEditing ? 'Đóng' : 'Sửa'}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isExcluded ? `Giữ lại khoản ${idx + 1}` : `Bỏ khoản ${idx + 1}`}
                      disabled={saving || isLocked}
                      onPress={() => toggleItem(idx)}
                      style={[
                        styles.miniButton,
                        isExcluded && styles.miniButtonKeep,
                        (saving || isLocked) && styles.miniButtonDisabled,
                      ]}
                      testID={`voice-draft-item-toggle-${idx}`}
                    >
                      <Text style={styles.miniButtonText}>{isExcluded ? 'Giữ lại' : 'Bỏ'}</Text>
                    </Pressable>
                  </View>
                </View>

                {isEditing ? (
                  <View style={styles.inlineEditor} testID={`voice-draft-item-editor-${idx}`}>
                    <ChoiceRow
                      testID={`voice-draft-item-kind-${idx}`}
                      options={KIND_OPTIONS}
                      value={editKind}
                      onChange={setEditKind}
                    />
                    <VndAmountInput
                      value={editAmountText}
                      onChangeText={(text) => {
                        setEditAmountText(text);
                        if (editAmountError) setEditAmountError(null);
                      }}
                      editable={!saving}
                      maxDigits={MAX_VALIDATION_VND_INPUT_DIGITS}
                      placeholder="Số tiền (VND)"
                      placeholderTextColor={colors.subtle}
                      style={styles.inlineInput}
                      testID={`voice-draft-item-amount-input-${idx}`}
                    />
                    {editAmountError ? (
                      <Text
                        accessibilityRole="alert"
                        style={styles.warningBody}
                        testID={`voice-draft-item-amount-error-${idx}`}
                      >
                        {editAmountError}
                      </Text>
                    ) : null}
                    <TextInput
                      value={editNoteText}
                      onChangeText={setEditNoteText}
                      editable={!saving}
                      placeholder="Ghi chú khoản chi"
                      placeholderTextColor={colors.subtle}
                      style={styles.inlineInput}
                      testID={`voice-draft-item-note-input-${idx}`}
                    />
                    <TextInput
                      value={editDateText}
                      onChangeText={(text) => {
                        setEditDateText(text);
                        setEditDateTouched(true);
                        if (editDateError) setEditDateError(null);
                      }}
                      editable={!saving}
                      placeholder="Ngày chi (YYYY-MM-DD)"
                      placeholderTextColor={colors.subtle}
                      style={styles.inlineInput}
                      testID={`voice-draft-item-date-input-${idx}`}
                    />
                    {item.uncertain_fields.includes('occurred_on') && editDateText.trim() ? (() => {
                      const isConfirmedValidDate =
                        editDateTouched && isValidIsoCalendarDate(editDateText.trim());
                      return (
                        <Pressable
                          accessibilityRole="button"
                          disabled={saving}
                          onPress={() => {
                            if (!isValidIsoCalendarDate(editDateText.trim())) {
                              setEditDateError('Ngày chi phải theo định dạng YYYY-MM-DD hợp lệ.');
                              return;
                            }
                            setEditDateTouched(true);
                          }}
                          style={[
                            styles.inlineCatChip,
                            isConfirmedValidDate && styles.inlineCatChipActive,
                          ]}
                          testID={`voice-draft-item-confirm-date-${idx}`}
                        >
                          <Text
                            style={[
                              styles.inlineCatText,
                              isConfirmedValidDate && styles.inlineCatTextActive,
                            ]}
                          >
                            {isConfirmedValidDate
                              ? '✓ Đã xác nhận ngày'
                              : `Xác nhận ngày ${editDateText.trim()}`}
                          </Text>
                        </Pressable>
                      );
                    })() : null}
                    {editDateError ? (
                      <Text
                        accessibilityRole="alert"
                        style={styles.warningBody}
                        testID={`voice-draft-item-date-error-${idx}`}
                      >
                        {editDateError}
                      </Text>
                    ) : null}
                    {editKind === 'income' ? null : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.inlineCatRow}
                    >
                      {Object.values(CATEGORIES).map((cat) => {
                        const active = editCategory === cat.id;
                        return (
                          <Pressable
                            key={cat.id}
                            accessibilityRole="button"
                            disabled={saving}
                            onPress={() => setEditCategory(cat.id)}
                            style={[styles.inlineCatChip, active && styles.inlineCatChipActive]}
                            testID={`voice-draft-item-cat-${idx}-${cat.id}`}
                          >
                            <Text
                              style={[
                                styles.inlineCatText,
                                active && styles.inlineCatTextActive,
                              ]}
                            >
                              {cat.iconSymbol} {cat.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => saveInlineEdit(idx, item)}
                      style={[styles.inlineSaveBtn, saving && styles.miniButtonDisabled]}
                      testID={`voice-draft-item-save-${idx}`}
                    >
                      <Text style={styles.inlineSaveText}>Lưu thay đổi</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        {item.kind === 'income'
                          ? 'Tiền vào'
                          : catInfo ? `${catInfo.iconSymbol} ${catInfo.name}` : 'Chưa rõ danh mục'}
                      </Text>
                      <Text style={[styles.multiItemAmount, item.kind === 'income' && styles.incomeValue, !itemValid && styles.missingValue]}>
                        {item.amount !== null && Number.isSafeInteger(item.amount) && item.amount > 0
                          ? `${item.kind === 'income' ? '+' : ''}${formatVnd(item.amount)}`
                          : 'Chưa rõ số tiền'}
                      </Text>
                    </View>

                    <View style={styles.detailRow}>
                      <Text style={styles.multiItemNote} numberOfLines={1}>
                        {itemNote}
                      </Text>
                      {item.occurred_on ? (
                        <Text style={styles.detailLabel}>
                          {formatVietnameseDate(item.occurred_on)}
                        </Text>
                      ) : item.uncertain_fields.includes('occurred_on') ? (
                        <View style={styles.multiItemHeaderActions}>
                          <Text style={[styles.detailLabel, styles.missingValue]}>
                            Chưa rõ ngày
                          </Text>
                          <Text
                            style={styles.detailLabel}
                            testID={`voice-draft-item-fallback-date-${idx}`}
                          >
                            {`· Lưu ${formatVietnameseDate(effectiveFallbackDate)}`}
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.detailLabel}>
                          {`Hôm nay (${formatVietnameseDate(effectiveFallbackDate)})`}
                        </Text>
                      )}
                    </View>
                  </>
                )}
              </View>
            );
          })}
        </View>

        <View style={styles.multiTotalBar} testID="voice-draft-multi-total">
          <Text style={styles.detailLabel}>
            {savedIndices.length > 0 || deletedIndices.length > 0
              ? `Còn ${unsavedSelectedItems.length} khoản chưa lưu`
              : `Đã chọn ${unsavedSelectedItems.length}/${draftItems.length} khoản hợp lệ`}
          </Text>
          <Text style={[styles.amountValue, totalUnsavedSelectedAmount < 0 && styles.incomeValue]}>
            {totalUnsavedSelectedAmount < 0 ? '+' : ''}
            {formatVnd(Math.abs(totalUnsavedSelectedAmount))}
          </Text>
        </View>

        {saveError ? <Text accessibilityRole="alert" style={styles.warningBody}>{saveError}</Text> : null}
        <View style={styles.actions}>
          <Button
            testID="voice-draft-confirm-multiple-button"
            title={
              activeLargeItem
                ? `Xác nhận khoản chi lớn #${activeLargeItem.origIdx + 1} (${unsavedSelectedItems.length} khoản)`
                : needsLargeConfirmation
                  ? `Xác nhận ${unsavedSelectedItems.length} khoản chi lớn`
                  : `Xác nhận tất cả (${unsavedSelectedItems.length} khoản)`
            }
            variant="primary"
            disabled={unsavedSelectedItems.length === 0 || saving || editingIndex !== null}
            loading={saving}
            onPress={() => {
              const currentFallback = isLiveFallback ? resolveEffectiveDate() : effectiveFallbackDate;
              if (isLiveFallback && currentFallback !== liveFallbackDate) {
                setLiveFallbackDate(currentFallback);
              }
              const resolvedPayloadItems = unsavedSelectedPairs.map((pair) => ({
                ...pair.item,
                occurred_on: pair.item.occurred_on ?? currentFallback,
              }));
              if (onConfirmMultiple) {
                onConfirmMultiple(
                  resolvedPayloadItems,
                  unsavedSelectedPairs.map((pair) => pair.idx)
                );
              } else {
                for (const item of resolvedPayloadItems) {
                  onConfirm({ ...draft, ...item });
                }
              }
            }}
          />
          <Button
            testID="voice-draft-cancel-button"
            title="Hủy"
            variant="ghost"
            disabled={saving}
            onPress={onCancel}
          />
        </View>
      </View>
    );
  }

  const isIncome = singleKind === 'income';
  const canConfirm = hasValidConfirmableDraft({ ...draft, kind: singleKind });
  // Switching a draft the parser read as income back to an expense keeps "other" as its category.
  const singleDraft: VoiceDraftLike =
    singleKind === (draft.kind ?? 'expense')
      ? draft
      : { ...draft, kind: singleKind, category: isIncome ? 'other' : draft.category };
  const categoryInfo = draft.category ? CATEGORIES[draft.category] : null;
  const noteText = draft.description?.trim() || draft.merchant?.trim() || 'Chưa có ghi chú';
  const showWarning = draft.has_low_confidence || draft.uncertain_fields.length > 0 || !canConfirm;

  return (
    <View testID="voice-draft-review-sheet" style={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>
        {isIncome ? 'Xác nhận khoản thu' : 'Xác nhận khoản chi'}
      </Text>

      <ChoiceRow testID="voice-draft-kind" options={KIND_OPTIONS} value={singleKind} onChange={setSingleKind} />

      <View style={styles.transcriptBox}>
        <Text style={styles.transcriptLabel}>Nội dung nhận diện</Text>
        <Text testID="voice-draft-recognized-text" style={styles.transcriptText}>
          {draft.recognized_text?.trim()
            ? `“${draft.recognized_text.trim()}”`
            : 'Không nhận diện được lời nói rõ ràng'}
        </Text>
      </View>

      {showWarning ? (
        <View testID="voice-draft-warning" accessibilityRole="alert" style={styles.warningBox}>
          <Text style={styles.warningTitle}>Thông tin chưa chắc chắn</Text>
          <Text style={styles.warningBody}>
            {draft.uncertain_fields.length > 0
              ? `Vui lòng kiểm tra lại: ${formatUncertainFields(draft.uncertain_fields)}.`
              : 'Một số thông tin chưa rõ ràng, hãy kiểm tra hoặc sửa thủ công trước khi lưu.'}
          </Text>
        </View>
      ) : null}

      <View style={styles.detailsCard}>
        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Số tiền</Text>
          <Text
            testID="voice-draft-amount"
            style={[styles.amountValue, isIncome && styles.incomeValue, !canConfirm && draft.amount === null && styles.missingValue]}
          >
            {draft.amount !== null && Number.isSafeInteger(draft.amount) && draft.amount > 0
              ? `${isIncome ? '+' : ''}${formatVnd(draft.amount)}`
              : 'Chưa rõ số tiền'}
          </Text>
        </View>

        {isIncome ? null : (
        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Danh mục</Text>
          <Text
            testID="voice-draft-category"
            style={[styles.detailValue, !categoryInfo && styles.missingValue]}
          >
            {categoryInfo ? `${categoryInfo.iconSymbol} ${categoryInfo.name}` : 'Chưa rõ danh mục'}
          </Text>
        </View>
        )}

        {draft.merchant?.trim() ? (
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Địa điểm</Text>
            <Text testID="voice-draft-merchant" style={styles.detailValue}>
              {draft.merchant.trim()}
            </Text>
          </View>
        ) : null}

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Ghi chú</Text>
          <Text testID="voice-draft-note" style={styles.detailValue}>
            {noteText}
          </Text>
        </View>

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Ngày</Text>
          <Text testID="voice-draft-date" style={styles.detailValue}>
            {draft.occurred_on
              ? formatVietnameseDate(draft.occurred_on)
              : frozenFallbackDate
                ? `Thử lại theo ngày (${formatVietnameseDate(frozenFallbackDate)})`
                : draft.uncertain_fields.includes('occurred_on')
                  ? `Chưa rõ ngày (lưu ${formatVietnameseDate(effectiveFallbackDate)})`
                  : `Hôm nay (${formatVietnameseDate(effectiveFallbackDate)})`}
          </Text>
        </View>
      </View>

      {saveError ? <Text accessibilityRole="alert" style={styles.warningBody}>{saveError}</Text> : null}
      <View style={styles.actions}>
        <Button
          testID="voice-draft-confirm-button"
          title={needsLargeConfirmation ? 'Xác nhận khoản chi lớn' : 'Xác nhận'}
          variant="primary"
          disabled={!canConfirm || saving || confirmDisabled}
          loading={saving}
          onPress={() => {
            const currentFallback = isLiveFallback ? resolveEffectiveDate() : effectiveFallbackDate;
            if (isLiveFallback && currentFallback !== liveFallbackDate) {
              setLiveFallbackDate(currentFallback);
            }
            onConfirm({
              ...singleDraft,
              occurred_on: draft.occurred_on ?? currentFallback,
            });
          }}
        />
        {onEditManual ? (
          <Button
            testID="voice-draft-manual-button"
            title="Sửa thủ công"
            variant="outline"
            disabled={saving}
            onPress={() => {
              const currentFallback = isLiveFallback ? resolveEffectiveDate() : effectiveFallbackDate;
              onEditManual({
                amount: draft.amount !== null && Number.isSafeInteger(draft.amount) && draft.amount > 0
                  ? String(draft.amount)
                  : '',
                ...(isIncome ? { kind: 'income' as const } : {}),
                categoryId: singleDraft.category ?? 'other',
                note: draft.description ?? '',
                date: draft.occurred_on ?? currentFallback,
              });
            }}
          />
        ) : null}
        <Button
          testID="voice-draft-cancel-button"
          title="Hủy"
          variant="ghost"
          disabled={saving}
          onPress={onCancel}
        />
      </View>
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  container: {
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    color: colors.text,
  },
  transcriptBox: {
    backgroundColor: colors.primaryTint,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.primaryLight,
  },
  transcriptLabel: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  transcriptText: {
    ...typography.body,
    color: colors.text,
  },
  warningBox: {
    backgroundColor: colors.warningSoft,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  warningTitle: {
    ...typography.captionBold,
    color: colors.text,
  },
  warningBody: {
    ...typography.caption,
    color: colors.text,
  },
  detailsCard: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  detailLabel: {
    ...typography.caption,
    color: colors.muted,
  },
  detailValue: {
    ...typography.bodyBold,
    color: colors.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  amountValue: {
    ...typography.subheading,
    color: colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  incomeValue: {
    color: colors.primary,
  },
  missingValue: {
    color: colors.dangerText,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  multiList: {
    gap: spacing.sm,
  },
  multiItemCard: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
  },
  multiItemExcluded: {
    opacity: 0.45,
  },
  multiItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  multiItemIndex: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  multiItemHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  multiItemWarnBadge: {
    ...typography.captionBold,
    color: colors.warningText,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  multiItemSavedBadge: {
    ...typography.captionBold,
    color: colors.successText,
    backgroundColor: colors.successSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  miniButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  miniButtonKeep: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primaryLight,
  },
  miniButtonDisabled: {
    opacity: 0.45,
  },
  miniButtonText: {
    ...typography.captionBold,
    color: colors.text,
  },
  multiItemAmount: {
    ...typography.bodyBold,
    color: colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  multiItemNote: {
    ...typography.body,
    color: colors.text,
    flexShrink: 1,
  },
  multiTotalBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.primaryTint,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.primaryLight,
  },
  inlineEditor: {
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  inlineInput: {
    ...typography.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  inlineCatRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  inlineCatChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  inlineCatChipActive: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
  },
  inlineCatText: {
    ...typography.caption,
    color: colors.muted,
  },
  inlineCatTextActive: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  inlineSaveBtn: {
    alignSelf: 'flex-end',
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
  },
  inlineSaveText: {
    ...typography.captionBold,
    color: colors.surface,
  },
});

export default VoiceDraftReviewSheet;
