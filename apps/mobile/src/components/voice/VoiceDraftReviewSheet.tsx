import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { VoiceCaptureDraftItem, VoiceDraftLike } from '../../api/contracts';
import type { ManualEntryPrefill } from '../../context/LedgerContext';
import { formatVnd } from '../../format';
import { colors, radius, spacing, typography } from '../../theme';
import { CATEGORIES, formatVietnameseDate, todayIsoDate } from '../../types/transaction';
import { Button } from '../Button';

export interface VoiceDraftReviewSheetProps {
  draft: VoiceDraftLike;
  saving?: boolean;
  saveError?: string | null;
  needsLargeConfirmation?: boolean;
  onConfirm: (draft: VoiceDraftLike) => void;
  onConfirmMultiple?: (items: VoiceCaptureDraftItem[]) => void;
  onEditManual?: (prefill: ManualEntryPrefill) => void;
  onCancel: () => void;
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
  onConfirm,
  onConfirmMultiple,
  onEditManual,
  onCancel,
}: VoiceDraftReviewSheetProps) {
  const [excludedIndices, setExcludedIndices] = useState<number[]>([]);
  const draftItems = draft.items ?? [];
  const isMultiItem = draftItems.length > 1;

  const selectedItems = useMemo(
    () => draftItems.filter((_, idx) => !excludedIndices.includes(idx)),
    [draftItems, excludedIndices]
  );
  const selectedValidItems = useMemo(
    () => selectedItems.filter((item) => hasValidConfirmableDraft(item)),
    [selectedItems]
  );
  const totalSelectedAmount = useMemo(
    () => selectedValidItems.reduce((sum, item) => sum + (item.amount ?? 0), 0),
    [selectedValidItems]
  );

  const toggleItem = (idx: number) => {
    setExcludedIndices((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx]
    );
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
          {draftItems.map((item, idx) => {
            const isExcluded = excludedIndices.includes(idx);
            const itemValid = hasValidConfirmableDraft(item);
            const catInfo = item.category ? CATEGORIES[item.category] : null;
            const itemNote = item.description?.trim() || item.merchant?.trim() || 'Chưa có ghi chú';

            return (
              <View
                key={`voice-item-${idx}`}
                style={[styles.multiItemCard, isExcluded && styles.multiItemExcluded]}
                testID={`voice-draft-item-${idx}`}
              >
                <View style={styles.multiItemHeader}>
                  <Text style={styles.multiItemIndex}>Khoản #{idx + 1}</Text>
                  <View style={styles.multiItemHeaderActions}>
                    {!itemValid || item.has_low_confidence ? (
                      <Text style={styles.multiItemWarnBadge}>Cần kiểm tra</Text>
                    ) : null}
                    {onEditManual ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Sửa khoản ${idx + 1}`}
                        disabled={saving}
                        onPress={() =>
                          onEditManual({
                            amount:
                              item.amount !== null && Number.isSafeInteger(item.amount) && item.amount > 0
                                ? String(item.amount)
                                : '',
                            categoryId: item.category ?? 'other',
                            note: item.description ?? '',
                            date: item.occurred_on ?? todayIsoDate(),
                          })
                        }
                        style={styles.miniButton}
                        testID={`voice-draft-item-edit-${idx}`}
                      >
                        <Text style={styles.miniButtonText}>Sửa</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isExcluded ? `Giữ lại khoản ${idx + 1}` : `Bỏ khoản ${idx + 1}`}
                      disabled={saving}
                      onPress={() => toggleItem(idx)}
                      style={[styles.miniButton, isExcluded && styles.miniButtonKeep]}
                      testID={`voice-draft-item-toggle-${idx}`}
                    >
                      <Text style={styles.miniButtonText}>{isExcluded ? 'Giữ lại' : 'Bỏ'}</Text>
                    </Pressable>
                  </View>
                </View>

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
                  <Text style={styles.detailLabel}>
                    {item.occurred_on ? formatVietnameseDate(item.occurred_on) : 'Hôm nay'}
                  </Text>
                </View>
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
              needsLargeConfirmation
                ? `Xác nhận ${selectedValidItems.length} khoản chi lớn`
                : `Xác nhận tất cả (${selectedValidItems.length} khoản)`
            }
            variant="primary"
            disabled={selectedValidItems.length === 0 || saving}
            loading={saving}
            onPress={() => {
              if (onConfirmMultiple) {
                onConfirmMultiple(selectedValidItems);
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
});

export default VoiceDraftReviewSheet;
