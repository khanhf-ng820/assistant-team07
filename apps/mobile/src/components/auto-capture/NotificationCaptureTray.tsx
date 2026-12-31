import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import {
  type NativeNotificationCaptureDraft,
  dismissNotificationCaptureTrayDraft,
} from '../../../modules/notification-capture/src';
import { useOptionalLedger } from '../../context/LedgerContext';
import {
  type ComponentColors,
  useComponentColors,
  useThemedStyles,
} from '../../context/ThemeContext';
import { TRAY_MAX_ITEMS } from '../../notifications/capture/tray';
import { radius, spacing, type } from '../../theme';
import { fromNotificationCaptureDraft } from '../../types/aiDraft';
import { formatVietnameseDate, formatVND } from '../../types/transaction';
import { Button } from '../Button';

export interface NotificationCaptureTrayProps {
  drafts: readonly NativeNotificationCaptureDraft[];
  isLoading: boolean;
  isConfirmDisabled: boolean;
  onDraftRemoved: (draftId: string) => void;
}

export function NotificationCaptureTray({
  drafts,
  isLoading,
  isConfirmDisabled,
  onDraftRemoved,
}: NotificationCaptureTrayProps) {
  const router = useRouter();
  const ledger = useOptionalLedger();
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);

  const [busyDraftId, setBusyDraftId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const visibleDrafts = drafts.slice(0, TRAY_MAX_ITEMS);

  const handleConfirm = async (draft: NativeNotificationCaptureDraft) => {
    if (isConfirmDisabled || busyDraftId !== null) {
      return;
    }
    if (!ledger) {
      setErrorMessage('Không thể xác nhận bản nháp lúc này. Vui lòng mở bản nháp để lưu.');
      return;
    }

    setErrorMessage(null);
    setBusyDraftId(draft.draftId);
    try {
      const result = await ledger.confirmAiDraft(fromNotificationCaptureDraft(draft));
      if (result.ok) {
        onDraftRemoved(draft.draftId);
        return;
      }
      if (result.requiresLargeAmountConfirmation) {
        router.push({
          pathname: '/capture/confirm',
          params: { draftId: draft.draftId, reason: 'large_amount' },
        });
        return;
      }
      setErrorMessage(result.error);
    } catch {
      setErrorMessage('Không thể lưu giao dịch. Vui lòng thử lại.');
    } finally {
      setBusyDraftId(null);
    }
  };

  const handleEdit = (draft: NativeNotificationCaptureDraft) => {
    if (busyDraftId !== null) {
      return;
    }
    setErrorMessage(null);
    router.push({
      pathname: '/capture/confirm',
      params: { draftId: draft.draftId },
    });
  };

  const handleDismiss = async (draft: NativeNotificationCaptureDraft) => {
    if (busyDraftId !== null) {
      return;
    }
    setErrorMessage(null);
    setBusyDraftId(draft.draftId);
    try {
      const dismissed = await dismissNotificationCaptureTrayDraft(draft.draftId);
      if (!dismissed) {
        setErrorMessage('Không thể bỏ qua bản nháp. Vui lòng thử lại.');
        return;
      }
      onDraftRemoved(draft.draftId);
    } catch {
      setErrorMessage('Không thể bỏ qua bản nháp. Vui lòng thử lại.');
    } finally {
      setBusyDraftId(null);
    }
  };

  return (
    <View style={styles.container} testID="notification-capture-tray">
      <View style={styles.headerRow}>
        <Text style={styles.title}>Bản nháp chờ xác nhận (24 giờ)</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countText} testID="notification-tray-count">
            {visibleDrafts.length}/{TRAY_MAX_ITEMS}
          </Text>
        </View>
      </View>

      <Text style={styles.subtitle}>
        Lưu cục bộ tối đa {TRAY_MAX_ITEMS} bản nháp chưa xác nhận trong 24 giờ để bạn không bỏ sót
        khi lỡ gạt bỏ thông báo.
      </Text>

      {errorMessage ? (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.errorText}
          testID="notification-tray-error"
        >
          {errorMessage}
        </Text>
      ) : null}

      {isLoading ? (
        <View style={styles.loadingRow} testID="notification-tray-loading">
          <ActivityIndicator color={colors.primary} size="small" />
          <Text style={styles.emptyText}>Đang tải bản nháp trên thiết bị...</Text>
        </View>
      ) : visibleDrafts.length === 0 ? (
        <View style={styles.emptyBox} testID="notification-tray-empty">
          <Text style={styles.emptyText}>Chưa có bản nháp chi tiêu nào trong 24 giờ qua.</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {visibleDrafts.map((draft) => {
            const isBusy = busyDraftId === draft.draftId;
            return (
              <View
                key={draft.draftId}
                style={styles.itemCard}
                testID={`notification-tray-item-${draft.draftId}`}
              >
                <View style={styles.itemTopRow}>
                  <Text
                    selectable
                    style={styles.itemAmount}
                    testID={`notification-tray-amount-${draft.draftId}`}
                  >
                    {formatVND(draft.amount)}
                  </Text>
                  <View style={styles.sourceBadge}>
                    <Text
                      style={styles.sourceBadgeText}
                      testID={`notification-tray-source-${draft.draftId}`}
                    >
                      {draft.sourceLabel}
                    </Text>
                  </View>
                </View>

                <Text
                  style={styles.itemNote}
                  numberOfLines={2}
                  testID={`notification-tray-note-${draft.draftId}`}
                >
                  {draft.note}
                </Text>

                <View style={styles.metaRow}>
                  <Text
                    style={styles.metaText}
                    testID={`notification-tray-category-${draft.draftId}`}
                  >
                    {draft.categoryLabel}
                  </Text>
                  <Text style={styles.metaDot}>•</Text>
                  <Text
                    style={styles.metaText}
                    testID={`notification-tray-timestamp-${draft.draftId}`}
                  >
                    {formatVietnameseDate(draft.date)} • {draft.time}
                  </Text>
                </View>

                <View style={styles.actionsRow}>
                  <Button
                    title="Xác nhận"
                    size="sm"
                    variant="primary"
                    loading={isBusy}
                    disabled={isConfirmDisabled || busyDraftId !== null}
                    onPress={() => void handleConfirm(draft)}
                    style={styles.actionButton}
                    testID={`notification-tray-confirm-${draft.draftId}`}
                  />
                  <Button
                    title="Sửa"
                    size="sm"
                    variant="outline"
                    disabled={busyDraftId !== null}
                    onPress={() => handleEdit(draft)}
                    style={styles.actionButton}
                    testID={`notification-tray-edit-${draft.draftId}`}
                  />
                  <Button
                    title="Bỏ qua"
                    size="sm"
                    variant="ghost"
                    disabled={busyDraftId !== null}
                    onPress={() => void handleDismiss(draft)}
                    style={styles.actionButton}
                    testID={`notification-tray-dismiss-${draft.draftId}`}
                  />
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    container: {
      gap: spacing.xs,
      marginTop: spacing.xs,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    title: {
      ...type.bodyBold,
      color: colors.text,
      flex: 1,
      flexShrink: 1,
    },
    countBadge: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      flexShrink: 0,
    },
    countText: {
      ...type.captionBold,
      color: colors.muted,
      fontVariant: ['tabular-nums'],
    },
    subtitle: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    errorText: {
      ...type.caption,
      color: colors.danger,
      flexShrink: 1,
    },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
    },
    emptyBox: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
    },
    emptyText: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    list: {
      gap: spacing.sm,
    },
    itemCard: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      gap: spacing.xs,
    },
    itemTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    itemAmount: {
      ...type.bodyBold,
      color: colors.text,
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    sourceBadge: {
      backgroundColor: colors.infoSoft,
      borderRadius: radius.full,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      flexShrink: 1,
    },
    sourceBadgeText: {
      ...type.captionBold,
      color: colors.primary,
      flexShrink: 1,
    },
    itemNote: {
      ...type.body,
      color: colors.text,
      flexShrink: 1,
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: spacing.xs,
    },
    metaText: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    metaDot: {
      ...type.caption,
      color: colors.muted,
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.xs,
      marginTop: spacing.xs,
    },
    actionButton: {
      flex: 1,
      minWidth: 80,
    },
  });
