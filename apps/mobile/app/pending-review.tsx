import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ITEM_CATEGORY_LABELS,
  ITEM_CATEGORY_OPTIONS,
  type ItemCategory,
  type PendingCaptureResponse,
} from '../src/api/contracts';
import { formatApiError, isApiError } from '../src/api/errors';
import { useAuth } from '../src/auth/AuthContext';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { PressableScale } from '../src/components/PressableScale';
import { VndAmountInput } from '../src/components/VndAmountInput';
import { useOptionalLedger } from '../src/context/LedgerContext';
import {
  type ComponentColors,
  useComponentColors,
  useThemeMode,
  useThemedStyles,
} from '../src/context/ThemeContext';
import { radius, spacing, type } from '../src/theme';
import { CATEGORIES, type CategoryId, formatVND } from '../src/types/transaction';

const PAYMENT_METHOD_LABELS: Record<PendingCaptureResponse['payment_method'], string> = {
  shopeepay: 'ShopeePay',
  cod: 'COD (Tiền mặt)',
  card: 'Thẻ',
  bank_transfer: 'Chuyển khoản',
  spaylater: 'SPayLater',
  unknown: 'Chưa rõ',
};

interface CaptureDraft {
  amountText: string;
  category: CategoryId;
  date: string;
  note: string;
  itemCategories: Record<string, ItemCategory>;
}

function buildInitialDraft(capture: PendingCaptureResponse): CaptureDraft {
  const defaultNote = capture.external_order_id
    ? `${capture.merchant} #${capture.external_order_id}`
    : capture.merchant;
  const itemCategories: Record<string, ItemCategory> = {};
  for (const item of capture.order_items) {
    itemCategories[item.id] = item.item_category;
  }
  return {
    amountText: String(capture.total_paid),
    category: 'shopping',
    date: capture.order_date,
    note: defaultNote,
    itemCategories,
  };
}

const REVIEW_ERROR_FALLBACK = 'Không thể xử lý đơn hàng. Vui lòng thử lại.';
const LARGE_EXPENSE_THRESHOLD_VND = 5_000_000;

function getDraftFingerprint(draft: CaptureDraft): string {
  const sortedItems = Object.entries(draft.itemCategories)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, cat]) => `${id}:${cat}`)
    .join(',');
  return [
    draft.amountText.replace(/[^\d]/g, ''),
    draft.category,
    draft.date.trim(),
    draft.note.trim(),
    sortedItems,
  ].join('|');
}

export default function PendingReviewScreen() {
  const router = useRouter();
  const componentColors = useComponentColors();
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
  const { apiClient, status, isApiConfigured } = useAuth();
  const ledger = useOptionalLedger();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');

  const [captures, setCaptures] = useState<PendingCaptureResponse[]>([]);
  const [drafts, setDrafts] = useState<Record<string, CaptureDraft>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [busyCaptureId, setBusyCaptureId] = useState<string | null>(null);
  const [errorByCapture, setErrorByCapture] = useState<Record<string, string>>({});
  const [largeConfirmByCapture, setLargeConfirmByCapture] = useState<Record<string, string>>({});
  const [screenError, setScreenError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const resolvedCaptureIdsRef = useRef<Set<string>>(new Set());
  const refreshSeqRef = useRef(0);

  const loadCaptures = useCallback(async () => {
    if (!isApiSessionReady) {
      setLoading(false);
      return;
    }
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    setScreenError(null);
    setRefreshError(null);
    try {
      const res = await apiClient.listPendingCaptures();
      if (seq !== refreshSeqRef.current) return;
      const visibleItems = res.items.filter(
        (item) => !resolvedCaptureIdsRef.current.has(item.id)
      );
      setCaptures(visibleItems);
      setDrafts((prev) => {
        const next: Record<string, CaptureDraft> = {};
        for (const item of visibleItems) {
          next[item.id] = prev[item.id] ?? buildInitialDraft(item);
        }
        return next;
      });
    } catch (err) {
      if (seq !== refreshSeqRef.current) return;
      setScreenError(formatApiError(err, REVIEW_ERROR_FALLBACK));
    } finally {
      if (seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, [apiClient, isApiSessionReady]);

  useEffect(() => {
    void loadCaptures();
  }, [loadCaptures]);

  const updateDraft = useCallback(
    (captureId: string, updater: (current: CaptureDraft) => CaptureDraft) => {
      setDrafts((prev) => {
        const current = prev[captureId];
        if (!current) return prev;
        return { ...prev, [captureId]: updater(current) };
      });
      setLargeConfirmByCapture((prev) => {
        if (!(captureId in prev)) return prev;
        const copy = { ...prev };
        delete copy[captureId];
        return copy;
      });
    },
    []
  );

  const refreshCapturesSilently = useCallback(async () => {
    if (!isApiSessionReady) return;
    const seq = ++refreshSeqRef.current;
    try {
      const res = await apiClient.listPendingCaptures();
      if (seq !== refreshSeqRef.current) return;
      const visibleItems = res.items.filter(
        (item) => !resolvedCaptureIdsRef.current.has(item.id)
      );
      setCaptures(visibleItems);
      setDrafts((prev) => {
        const next: Record<string, CaptureDraft> = {};
        for (const item of visibleItems) {
          next[item.id] = prev[item.id] ?? buildInitialDraft(item);
        }
        return next;
      });
      setRefreshError(null);
    } catch (err) {
      if (seq !== refreshSeqRef.current) return;
      setRefreshError(formatApiError(err, REVIEW_ERROR_FALLBACK));
    }
  }, [apiClient, isApiSessionReady]);

  const runReviewAction = useCallback(
    async (
      captureId: string,
      action: () => Promise<void>,
      onError?: (err: unknown) => Promise<void> | void
    ) => {
      setBusyCaptureId(captureId);
      setErrorByCapture((prev) => {
        const copy = { ...prev };
        delete copy[captureId];
        return copy;
      });
      try {
        await action();
        resolvedCaptureIdsRef.current.add(captureId);
        setCaptures((prev) => prev.filter((item) => item.id !== captureId));
      } catch (err) {
        setErrorByCapture((prev) => ({
          ...prev,
          [captureId]: formatApiError(err, REVIEW_ERROR_FALLBACK),
        }));
        if (onError) {
          await onError(err);
        }
      } finally {
        setBusyCaptureId(null);
      }
    },
    []
  );

  const handleConfirm = async (capture: PendingCaptureResponse) => {
    const draft = drafts[capture.id] ?? buildInitialDraft(capture);
    const parsedAmount = Number(draft.amountText.replace(/[^\d]/g, ''));
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      setErrorByCapture((prev) => ({
        ...prev,
        [capture.id]: 'Số tiền phải là số nguyên dương (VNĐ).',
      }));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date.trim())) {
      setErrorByCapture((prev) => ({
        ...prev,
        [capture.id]: 'Ngày giao dịch phải có định dạng YYYY-MM-DD.',
      }));
      return;
    }

    const draftFingerprint = getDraftFingerprint(draft);
    const isLargeAmount = parsedAmount >= LARGE_EXPENSE_THRESHOLD_VND;
    const hasLargeConsent = isLargeAmount && largeConfirmByCapture[capture.id] === draftFingerprint;
    if (isLargeAmount && !hasLargeConsent) {
      setLargeConfirmByCapture((prev) => ({
        ...prev,
        [capture.id]: draftFingerprint,
      }));
      return;
    }

    await runReviewAction(capture.id, async () => {
      const res = await apiClient.reviewPendingCapture(capture.id, {
        action: 'CONFIRM',
        amount: parsedAmount,
        category: draft.category,
        date: draft.date.trim(),
        note: draft.note.trim() || capture.merchant,
        item_categories: draft.itemCategories,
        ...(hasLargeConsent ? { confirm_large_amount: true } : {}),
      });
      setLargeConfirmByCapture((prev) => {
        if (!(capture.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[capture.id];
        return copy;
      });
      if (res.transaction) {
        ledger?.addConfirmedExpense(res.transaction);
        ledger?.showSuccessToast(`Đã xác nhận ${formatVND(res.transaction.amount)}`);
      }
    });
  };

  const handleIgnore = async (capture: PendingCaptureResponse) => {
    await runReviewAction(capture.id, async () => {
      await apiClient.reviewPendingCapture(capture.id, { action: 'IGNORE' });
      ledger?.showSuccessToast('Đã bỏ qua đơn hàng');
    });
  };

  const handleAttach = async (capture: PendingCaptureResponse, targetTransactionId: string) => {
    const draft = drafts[capture.id] ?? buildInitialDraft(capture);
    await runReviewAction(
      capture.id,
      async () => {
        await apiClient.reviewPendingCapture(capture.id, {
          action: 'ATTACH',
          target_transaction_id: targetTransactionId,
          item_categories: draft.itemCategories,
        });
        ledger?.showSuccessToast('Đã gắn sản phẩm vào giao dịch có sẵn');
        await refreshCapturesSilently();
      },
      async (err) => {
        if (isApiError(err) && err.code === 'TARGET_TRANSACTION_ALREADY_CLAIMED') {
          await refreshCapturesSilently();
        }
      }
    );
  };

  const categoryList = Object.values(CATEGORIES);

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea} testID="pending-review-safe-area">
      <View style={styles.topBar} testID="pending-review-top-bar">
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={styles.backButton}
          testID="pending-review-back-button"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </PressableScale>
        <Text
          accessibilityRole="header"
          ellipsizeMode="tail"
          numberOfLines={1}
          style={styles.screenTitle}
        >
          Duyệt đơn Shopee
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Làm mới"
          onPress={() => void loadCaptures()}
          style={styles.refreshButton}
          testID="pending-review-refresh-button"
        >
          <Text style={styles.refreshText}>Làm mới</Text>
        </PressableScale>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="pending-review-scroll"
      >
        {loading ? (
          <View style={styles.centeredBox}>
            <ActivityIndicator
              color={componentColors.primary}
              size="small"
              testID="pending-review-loading-indicator"
            />
            <Text style={styles.mutedText}>Đang tải đơn chờ duyệt...</Text>
          </View>
        ) : screenError ? (
          <Card style={styles.errorCard}>
            <Text style={styles.errorText}>{screenError}</Text>
            <Button title="Thử lại" onPress={() => void loadCaptures()} variant="secondary" />
          </Card>
        ) : captures.length === 0 ? (
          <Card style={styles.emptyCard} testID="pending-review-empty">
            <Text style={styles.emptyTitle}>Không có đơn Shopee chờ duyệt</Text>
            <Text style={styles.mutedText}>
              Các đơn hàng mới chuyển tiếp từ Gmail sẽ xuất hiện tại đây để bạn kiểm tra trước khi tính vào Safe-to-Spend.
            </Text>
            <Button
              title="Quay về Thống kê"
              onPress={() => router.replace('/stats')}
              variant="secondary"
            />
          </Card>
        ) : (
          <>
            {refreshError ? (
              <Card style={styles.errorCard} testID="pending-refresh-error-banner">
                <Text style={styles.errorText}>{refreshError}</Text>
                <Button
                  title="Thử lại"
                  onPress={() => void refreshCapturesSilently()}
                  testID="pending-refresh-retry-button"
                  variant="secondary"
                />
              </Card>
            ) : null}
            {captures.map((capture) => {
            const draft = drafts[capture.id] ?? buildInitialDraft(capture);
            const isBusy = busyCaptureId === capture.id;
            const captureError = errorByCapture[capture.id];
            const isAwaitingLargeConfirm =
              largeConfirmByCapture[capture.id] === getDraftFingerprint(draft);
            const duplicateCandidate = capture.duplicate_candidate ?? null;
            const candidateCategoryLabel = duplicateCandidate
              ? (CATEGORIES[duplicateCandidate.category as CategoryId]?.name ??
                duplicateCandidate.category)
              : null;

            return (
              <Card
                key={capture.id}
                style={[styles.captureCard, duplicateCandidate ? styles.captureCardDuplicate : null]}
                testID={`pending-capture-card-${capture.id}`}
              >
                <View style={styles.cardHeader} testID={`pending-card-header-${capture.id}`}>
                  <View style={styles.headerLeft} testID={`pending-card-header-left-${capture.id}`}>
                    <Text style={styles.merchantTitle}>
                      {capture.merchant}
                      {capture.external_order_id ? ` • #${capture.external_order_id}` : ''}
                    </Text>
                    <Text style={styles.metaText}>
                      Ngày đơn: {capture.order_date} • {PAYMENT_METHOD_LABELS[capture.payment_method]}
                    </Text>
                  </View>
                  <View style={styles.badgeRow}>
                    {duplicateCandidate ? (
                      <View
                        style={styles.duplicateBadge}
                        testID={`duplicate-badge-${capture.id}`}
                      >
                        <Text style={styles.duplicateBadgeText}>Trùng khớp ±24h</Text>
                      </View>
                    ) : null}
                    {capture.payment_method === 'cod' ? (
                      <View style={styles.codBadge} testID={`cod-badge-${capture.id}`}>
                        <Text style={styles.codBadgeText}>COD</Text>
                      </View>
                    ) : null}
                    {capture.needs_review ? (
                      <View
                        style={styles.needsReviewBadge}
                        testID={`needs-review-badge-${capture.id}`}
                      >
                        <Text style={styles.needsReviewBadgeText}>Cần kiểm tra</Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                {duplicateCandidate ? (
                  <View
                    style={styles.duplicateBanner}
                    testID={`duplicate-banner-${capture.id}`}
                  >
                    <Text style={styles.duplicateBannerTitle}>
                      Phát hiện giao dịch trùng khớp (±24h)
                    </Text>
                    <Text style={styles.duplicateBannerMeta}>
                      {formatVND(duplicateCandidate.amount)} • {candidateCategoryLabel} •{' '}
                      {duplicateCandidate.date}
                    </Text>
                    {duplicateCandidate.note ? (
                      <Text style={styles.duplicateBannerNote}>
                        Ghi chú: {duplicateCandidate.note}
                      </Text>
                    ) : null}
                    <Text style={styles.duplicateBannerHint}>
                      Gắn sản phẩm vào giao dịch này để không bị tính trùng vào Safe-to-Spend.
                    </Text>
                  </View>
                ) : null}

                {capture.needs_review && capture.review_reason ? (
                  <View style={styles.warningBox}>
                    <Text style={styles.warningText}>
                      Lưu ý đối soát ({capture.review_reason}): vui lòng kiểm tra lại tổng tiền và món hàng.
                    </Text>
                  </View>
                ) : null}

                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Sản phẩm trong đơn</Text>
                  {capture.order_items.map((item) => {
                    const selectedItemCat = draft.itemCategories[item.id] ?? item.item_category;
                    return (
                      <View key={item.id} style={styles.orderItemRow}>
                        <View style={styles.orderItemHeader}>
                          <Text style={styles.orderItemName} numberOfLines={2}>
                            {item.name}
                          </Text>
                          <Text style={styles.orderItemPrice}>
                            x{item.quantity} • {formatVND(item.line_total)}
                          </Text>
                        </View>
                        <View style={styles.chipWrap}>
                          {ITEM_CATEGORY_OPTIONS.map((catKey) => {
                            const active = selectedItemCat === catKey;
                            return (
                              <PressableScale
                                key={catKey}
                                accessibilityRole="button"
                                onPress={() =>
                                  updateDraft(capture.id, (curr) => ({
                                    ...curr,
                                    itemCategories: {
                                      ...curr.itemCategories,
                                      [item.id]: catKey,
                                    },
                                  }))
                                }
                                style={[styles.chip, active && styles.chipActive]}
                                testID={`item-category-${item.id}-${catKey}`}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    active && [styles.chipTextActive, { color: palette.onPrimary }],
                                  ]}
                                >
                                  {ITEM_CATEGORY_LABELS[catKey]}
                                </Text>
                              </PressableScale>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>

                <View style={styles.feeSummary} testID={`fee-summary-${capture.id}`}>
                  <View style={styles.feeRow}>
                    <Text style={styles.mutedText}>Phí vận chuyển</Text>
                    <Text style={styles.feeValue} testID={`shipping-fee-${capture.id}`}>
                      {formatVND(capture.shipping_fee)}
                    </Text>
                  </View>
                  <View style={styles.feeRow}>
                    <Text style={styles.mutedText}>Giảm giá / Voucher</Text>
                    <Text style={styles.discountValue} testID={`discount-total-${capture.id}`}>
                      -{formatVND(capture.discount_total)}
                    </Text>
                  </View>
                  <View style={styles.feeRow}>
                    <Text style={styles.totalLabel}>Tổng thanh toán</Text>
                    <Text style={styles.totalValue} testID={`total-paid-${capture.id}`}>
                      {formatVND(capture.total_paid)}
                    </Text>
                  </View>
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Chỉnh sửa giao dịch trước khi xác nhận</Text>
                  <Text style={styles.fieldLabel}>Số tiền (VNĐ)</Text>
                  <VndAmountInput
                    onChangeText={(text) =>
                      updateDraft(capture.id, (curr) => ({ ...curr, amountText: text }))
                    }
                    placeholderTextColor={componentColors.muted}
                    style={styles.input}
                    testID={`amount-input-${capture.id}`}
                    value={draft.amountText}
                  />

                  <Text style={styles.fieldLabel}>Danh mục chính</Text>
                  <View style={styles.chipWrap}>
                    {categoryList.map((cat) => {
                      const active = draft.category === cat.id;
                      return (
                        <PressableScale
                          key={cat.id}
                          accessibilityRole="button"
                          onPress={() =>
                            updateDraft(capture.id, (curr) => ({ ...curr, category: cat.id }))
                          }
                          style={[styles.chip, active && styles.chipActive]}
                          testID={`category-chip-${capture.id}-${cat.id}`}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              active && [styles.chipTextActive, { color: palette.onPrimary }],
                            ]}
                          >
                            {cat.name}
                          </Text>
                        </PressableScale>
                      );
                    })}
                  </View>

                  <Text style={styles.fieldLabel}>Ngày (YYYY-MM-DD)</Text>
                  <TextInput
                    onChangeText={(text) =>
                      updateDraft(capture.id, (curr) => ({ ...curr, date: text }))
                    }
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={componentColors.muted}
                    style={styles.input}
                    testID={`date-input-${capture.id}`}
                    value={draft.date}
                  />

                  <Text style={styles.fieldLabel}>Ghi chú</Text>
                  <TextInput
                    onChangeText={(text) =>
                      updateDraft(capture.id, (curr) => ({ ...curr, note: text }))
                    }
                    placeholder="Ghi chú giao dịch"
                    placeholderTextColor={componentColors.muted}
                    style={styles.input}
                    testID={`note-input-${capture.id}`}
                    value={draft.note}
                  />
                </View>

                {isAwaitingLargeConfirm ? (
                  <View
                    style={styles.warningBox}
                    testID={`large-amount-confirm-banner-${capture.id}`}
                  >
                    <Text style={styles.warningText}>
                      Khoản chi từ 5.000.000đ trở lên. Nhấn xác nhận lần nữa để lưu giao dịch này.
                    </Text>
                  </View>
                ) : null}

                {captureError ? (
                  <Text style={styles.errorText} testID={`error-${capture.id}`}>
                    {captureError}
                  </Text>
                ) : null}

                {duplicateCandidate ? (
                  <View style={styles.duplicateActions}>
                    <Button
                      disabled={isBusy}
                      title={isBusy ? 'Đang xử lý...' : 'Gắn vào giao dịch có sẵn'}
                      onPress={() => void handleAttach(capture, duplicateCandidate.id)}
                      testID={`attach-button-${capture.id}`}
                    />
                    <View style={styles.actionRow} testID={`pending-action-row-${capture.id}`}>
                      <View style={styles.actionHalf}>
                        <Button
                          disabled={isBusy}
                          size="sm"
                          title="Bỏ qua"
                          onPress={() => void handleIgnore(capture)}
                          testID={`ignore-button-${capture.id}`}
                          variant="secondary"
                        />
                      </View>
                      <View style={styles.actionHalf}>
                        <Button
                          disabled={isBusy}
                          size="sm"
                          title={isAwaitingLargeConfirm ? 'Xác nhận khoản chi lớn' : 'Tạo giao dịch mới'}
                          onPress={() => void handleConfirm(capture)}
                          testID={`confirm-button-${capture.id}`}
                          variant="secondary"
                        />
                      </View>
                    </View>
                  </View>
                ) : (
                  <View style={styles.actionRow} testID={`pending-action-row-${capture.id}`}>
                    <View style={styles.actionHalf}>
                      <Button
                        disabled={isBusy}
                        size="sm"
                        title="Bỏ qua"
                        onPress={() => void handleIgnore(capture)}
                        testID={`ignore-button-${capture.id}`}
                        variant="secondary"
                      />
                    </View>
                    <View style={styles.actionHalf}>
                      <Button
                        disabled={isBusy}
                        size="sm"
                        title={
                          isBusy
                            ? 'Đang xử lý...'
                            : isAwaitingLargeConfirm
                              ? 'Xác nhận khoản chi lớn'
                              : 'Xác nhận'
                        }
                        onPress={() => void handleConfirm(capture)}
                        testID={`confirm-button-${capture.id}`}
                      />
                    </View>
                  </View>
                )}
              </Card>
            );
          })}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backButton: { flexShrink: 0, minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  backText: { ...type.bodyBold, color: colors.primary, fontSize: 15 },
  screenTitle: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'center',
  },
  refreshButton: { flexShrink: 0, minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  refreshText: { ...type.captionBold, color: colors.primary },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 36 },
  centeredBox: { paddingVertical: 40, alignItems: 'center', gap: spacing.sm },
  emptyCard: { gap: spacing.sm, alignItems: 'flex-start' },
  emptyTitle: { ...type.bodyBold, fontSize: 16, color: colors.text, flexShrink: 1 },
  errorCard: { gap: spacing.sm },
  errorText: { ...type.caption, color: colors.danger, flexShrink: 1 },
  mutedText: { ...type.caption, color: colors.muted, flexShrink: 1 },
  captureCard: { gap: spacing.md },
  captureCardDuplicate: {
    borderWidth: 1.5,
    borderColor: colors.warning,
  },
  duplicateBadge: {
    backgroundColor: colors.warningLight,
    borderWidth: 1,
    borderColor: colors.warning,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.xs,
  },
  duplicateBadgeText: { ...type.captionBold, color: colors.warning },
  duplicateBanner: {
    backgroundColor: colors.warningLight,
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: radius.sm,
    padding: spacing.sm,
    gap: 4,
  },
  duplicateBannerTitle: { ...type.captionBold, color: colors.text, flexShrink: 1 },
  duplicateBannerMeta: { ...type.bodyBold, color: colors.text, flexShrink: 1 },
  duplicateBannerNote: { ...type.caption, color: colors.text, flexShrink: 1 },
  duplicateBannerHint: { ...type.caption, color: colors.muted, flexShrink: 1 },
  duplicateActions: { gap: spacing.sm, marginTop: spacing.xs },
  cardHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerLeft: { flex: 1, flexShrink: 1, minWidth: 140, gap: 2 },
  merchantTitle: { ...type.bodyBold, color: colors.text, flexShrink: 1 },
  metaText: { ...type.caption, color: colors.muted, flexShrink: 1 },
  badgeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    flexWrap: 'wrap',
    flexShrink: 1,
    maxWidth: '100%',
  },
  codBadge: {
    backgroundColor: colors.infoSoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.xs,
  },
  codBadgeText: { ...type.captionBold, color: colors.blue },
  needsReviewBadge: {
    backgroundColor: colors.warningLight,
    borderWidth: 1,
    borderColor: colors.warning,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.xs,
  },
  needsReviewBadgeText: { ...type.captionBold, color: colors.warning },
  warningBox: {
    backgroundColor: colors.warningLight,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  warningText: { ...type.caption, color: colors.text, flexShrink: 1 },
  section: { gap: spacing.xs },
  sectionTitle: {
    ...type.captionBold,
    color: colors.text,
    textTransform: 'uppercase',
    flexShrink: 1,
  },
  orderItemRow: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: spacing.xs,
    gap: spacing.xs,
  },
  orderItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  orderItemName: { ...type.body, color: colors.text, flex: 1, flexShrink: 1, minWidth: 0 },
  orderItemPrice: { ...type.captionBold, color: colors.text, flexShrink: 0, textAlign: 'right' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.pillBg,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: { ...type.caption, color: colors.muted, flexShrink: 1 },
  chipTextActive: { ...type.captionBold },
  feeSummary: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.sm,
    padding: spacing.sm,
    gap: 4,
  },
  feeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  feeValue: { ...type.captionBold, color: colors.text, flexShrink: 0, textAlign: 'right' },
  discountValue: { ...type.captionBold, color: colors.success, flexShrink: 0, textAlign: 'right' },
  totalLabel: { ...type.bodyBold, color: colors.text, flex: 1, flexShrink: 1, minWidth: 0 },
  totalValue: { ...type.bodyBold, color: colors.primary, flexShrink: 0, textAlign: 'right' },
  fieldLabel: { ...type.captionBold, color: colors.muted, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    ...type.body,
  },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  actionHalf: { flex: 1, minWidth: 132 },
});
