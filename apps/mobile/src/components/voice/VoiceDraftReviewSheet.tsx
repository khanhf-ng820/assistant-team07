import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { VoiceCaptureDraftItem, VoiceDraftLike } from '../../api/contracts';
import type { ManualEntryPrefill } from '../../context/LedgerContext';
import { formatVnd } from '../../format';
import { colors, radius, spacing, typography } from '../../theme';
import {
  CATEGORIES,
  type CategoryId,
  formatVietnameseDate,
  todayIsoDate,
} from '../../types/transaction';
import { Button } from '../Button';

export interface VoiceDraftReviewSheetProps {
  draft: VoiceDraftLike;
  saving?: boolean;
  saveError?: string | null;
  needsLargeConfirmation?: boolean;
  savedIndices?: number[];
  pendingIndices?: number[];
  pendingLargeItem?: { origIdx: number; amount: number } | null;
  onConfirm: (draft: VoiceDraftLike) => void;
  onConfirmMultiple?: (items: VoiceCaptureDraftItem[], originalIndices?: number[]) => void;
  onEditManual?: (prefill: ManualEntryPrefill) => void;
  onCancel: () => void;
}

const MAX_INLINE_AMOUNT_VND = 1_000_000_000_000;
const PLAIN_DIGITS_AMOUNT_RE = /^\d+$/;
const GROUPED_VND_AMOUNT_RE = /^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\s\d{3})+)$/;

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
  draft: Pick<VoiceDraftLike, 'amount' | 'category'>
): boolean {
  return (
    draft.amount !== null &&
    Number.isSafeInteger(draft.amount) &&
    draft.amount > 0 &&
    draft.category !== null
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
  needsLargeConfirmation = false,
  savedIndices = [],
  pendingIndices = [],
  pendingLargeItem = null,
  onConfirm,
  onConfirmMultiple,
  onEditManual,
  onCancel,
}: VoiceDraftReviewSheetProps) {
  const [excludedIndices, setExcludedIndices] = useState<number[]>([]);
  const [editedItems, setEditedItems] = useState<Record<number, VoiceCaptureDraftItem>>({});
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editAmountText, setEditAmountText] = useState('');
  const [editNoteText, setEditNoteText] = useState('');
  const [editCategory, setEditCategory] = useState<CategoryId>('other');

  const draftItems = useMemo(() => draft.items ?? [], [draft.items]);
  const isMultiItem = draftItems.length > 1;

  const resolvedItems = useMemo(
    () => draftItems.map((item, idx) => editedItems[idx] ?? item),
    [draftItems, editedItems]
  );

  const selectedValidPairs = useMemo(
    () =>
      resolvedItems
        .map((item, idx) => ({ item, idx }))
        .filter(({ item, idx }) => !excludedIndices.includes(idx) && hasValidConfirmableDraft(item)),
    [resolvedItems, excludedIndices]
  );
  const selectedValidItems = useMemo(
    () => selectedValidPairs.map((pair) => pair.item),
    [selectedValidPairs]
  );
  const totalSelectedAmount = useMemo(
    () => selectedValidItems.reduce((sum, item) => sum + (item.amount ?? 0), 0),
    [selectedValidItems]
  );

  const toggleItem = (idx: number) => {
    if (saving || savedIndices.includes(idx) || pendingIndices.includes(idx)) return;
    if (!excludedIndices.includes(idx) && editingIndex === idx) {
      setEditingIndex(null);
    }
    setExcludedIndices((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx]
    );
  };

  const openInlineEdit = (idx: number, item: VoiceCaptureDraftItem) => {
    if (saving || savedIndices.includes(idx) || pendingIndices.includes(idx)) return;
    setEditingIndex(idx);
    setEditAmountText(
      item.amount !== null && Number.isSafeInteger(item.amount) && item.amount > 0
        ? String(item.amount)
        : ''
    );
    setEditNoteText(item.description?.trim() || item.merchant?.trim() || '');
    setEditCategory(item.category ?? 'other');
  };

  const saveInlineEdit = (idx: number, original: VoiceCaptureDraftItem) => {
    if (saving || savedIndices.includes(idx) || pendingIndices.includes(idx)) return;
    const nextAmount = parseStrictVndAmountInput(editAmountText);
    const trimmedNote = editNoteText.trim();
    const preservedUncertain = original.uncertain_fields.filter(
      (field) =>
        field !== 'amount' &&
        field !== 'category' &&
        field !== 'description' &&
        field !== 'merchant'
    );
    const nextUncertain =
      nextAmount !== null ? preservedUncertain : ['amount', ...preservedUncertain];
    setEditedItems((prev) => ({
      ...prev,
      [idx]: {
        ...original,
        amount: nextAmount,
        currency: nextAmount !== null ? 'VND' : null,
        category: editCategory,
        description: trimmedNote || null,
        merchant: trimmedNote ? original.merchant : null,
        uncertain_fields: nextUncertain,
        has_low_confidence: nextUncertain.length > 0,
      },
    }));
    setEditingIndex(null);
  };

  if (isMultiItem) {
    return (
      <View testID="voice-draft-review-sheet" style={styles.container}>
        <Text accessibilityRole="header" style={styles.title}>
          Xác nhận {draftItems.length} khoản chi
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
            const isPending = !isSaved && pendingIndices.includes(idx);
            const isLocked = isSaved || isPending;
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
                      onPress={() =>
                        isEditing ? setEditingIndex(null) : openInlineEdit(idx, item)
                      }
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
                    <TextInput
                      value={editAmountText}
                      onChangeText={setEditAmountText}
                      editable={!saving}
                      keyboardType="numeric"
                      placeholder="Số tiền (VND)"
                      placeholderTextColor={colors.subtle}
                      style={styles.inlineInput}
                      testID={`voice-draft-item-amount-input-${idx}`}
                    />
                    <TextInput
                      value={editNoteText}
                      onChangeText={setEditNoteText}
                      editable={!saving}
                      placeholder="Ghi chú khoản chi"
                      placeholderTextColor={colors.subtle}
                      style={styles.inlineInput}
                      testID={`voice-draft-item-note-input-${idx}`}
                    />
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
                        {catInfo ? `${catInfo.iconSymbol} ${catInfo.name}` : 'Chưa rõ danh mục'}
                      </Text>
                      <Text style={[styles.multiItemAmount, !itemValid && styles.missingValue]}>
                        {item.amount !== null && Number.isSafeInteger(item.amount) && item.amount > 0
                          ? formatVnd(item.amount)
                          : 'Chưa rõ số tiền'}
                      </Text>
                    </View>

                    <View style={styles.detailRow}>
                      <Text style={styles.multiItemNote} numberOfLines={1}>
                        {itemNote}
                      </Text>
                      <Text
                        style={[
                          styles.detailLabel,
                          item.occurred_on === null &&
                            item.uncertain_fields.includes('occurred_on') &&
                            styles.missingValue,
                        ]}
                      >
                        {item.occurred_on
                          ? formatVietnameseDate(item.occurred_on)
                          : item.uncertain_fields.includes('occurred_on')
                            ? 'Chưa rõ ngày'
                            : 'Hôm nay'}
                      </Text>
                    </View>
                  </>
                )}
              </View>
            );
          })}
        </View>

        <View style={styles.multiTotalBar} testID="voice-draft-multi-total">
          <Text style={styles.detailLabel}>
            Đã chọn {selectedValidItems.length}/{draftItems.length} khoản hợp lệ
          </Text>
          <Text style={styles.amountValue}>{formatVnd(totalSelectedAmount)}</Text>
        </View>

        {saveError ? <Text accessibilityRole="alert" style={styles.warningBody}>{saveError}</Text> : null}
        <View style={styles.actions}>
          <Button
            testID="voice-draft-confirm-multiple-button"
            title={
              needsLargeConfirmation ||
              (pendingLargeItem !== null &&
                selectedValidPairs.some(
                  ({ item, idx }) =>
                    idx === pendingLargeItem.origIdx && item.amount === pendingLargeItem.amount
                ))
                ? `Xác nhận ${selectedValidItems.length} khoản chi lớn`
                : `Xác nhận tất cả (${selectedValidItems.length} khoản)`
            }
            variant="primary"
            disabled={selectedValidItems.length === 0 || saving || editingIndex !== null}
            loading={saving}
            onPress={() => {
              if (onConfirmMultiple) {
                onConfirmMultiple(
                  selectedValidPairs.map((pair) => pair.item),
                  selectedValidPairs.map((pair) => pair.idx)
                );
              } else {
                for (const item of selectedValidItems) {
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

  const canConfirm = hasValidConfirmableDraft(draft);
  const categoryInfo = draft.category ? CATEGORIES[draft.category] : null;
  const noteText = draft.description?.trim() || draft.merchant?.trim() || 'Chưa có ghi chú';
  const showWarning = draft.has_low_confidence || draft.uncertain_fields.length > 0 || !canConfirm;

  return (
    <View testID="voice-draft-review-sheet" style={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>
        Xác nhận khoản chi
      </Text>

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
            style={[styles.amountValue, !canConfirm && draft.amount === null && styles.missingValue]}
          >
            {draft.amount !== null && Number.isSafeInteger(draft.amount) && draft.amount > 0
              ? formatVnd(draft.amount)
              : 'Chưa rõ số tiền'}
          </Text>
        </View>

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Danh mục</Text>
          <Text
            testID="voice-draft-category"
            style={[styles.detailValue, !categoryInfo && styles.missingValue]}
          >
            {categoryInfo ? `${categoryInfo.iconSymbol} ${categoryInfo.name}` : 'Chưa rõ danh mục'}
          </Text>
        </View>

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
            {draft.occurred_on ? formatVietnameseDate(draft.occurred_on) : 'Hôm nay'}
          </Text>
        </View>
      </View>

      {saveError ? <Text accessibilityRole="alert" style={styles.warningBody}>{saveError}</Text> : null}
      <View style={styles.actions}>
        <Button
          testID="voice-draft-confirm-button"
          title={needsLargeConfirmation ? 'Xác nhận khoản chi lớn' : 'Xác nhận'}
          variant="primary"
          disabled={!canConfirm || saving}
          loading={saving}
          onPress={() => onConfirm(draft)}
        />
        {onEditManual ? (
          <Button
            testID="voice-draft-manual-button"
            title="Sửa thủ công"
            variant="outline"
            disabled={saving}
            onPress={() => onEditManual({
              amount: draft.amount !== null && Number.isSafeInteger(draft.amount) && draft.amount > 0
                ? String(draft.amount)
                : '',
              categoryId: draft.category ?? 'other',
              note: draft.description ?? '',
              date: draft.occurred_on ?? todayIsoDate(),
            })}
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

const styles = StyleSheet.create({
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
