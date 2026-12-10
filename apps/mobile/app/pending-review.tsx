import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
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
  ITEM_CATEGORY_OPTIONS,
  type ItemCategory,
  type PendingCaptureResponse,
} from '../src/api/contracts';
import { isApiError } from '../src/api/errors';
import { useAuth } from '../src/auth/AuthContext';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { PressableScale } from '../src/components/PressableScale';
import { useOptionalLedger } from '../src/context/LedgerContext';
import { colors, radius, spacing, type } from '../src/theme';
import { CATEGORIES, type CategoryId, formatVND } from '../src/types/transaction';

const ITEM_CATEGORY_LABELS: Record<ItemCategory, string> = {
  study: 'Học tập',
  snacks_drinks: 'Ăn vặt & Nước',
  fashion: 'Thời trang',
  tech_accessories: 'Công nghệ',
  personal_care: 'Cá nhân',
  dorm_living: 'Ký túc xá',
  other: 'Khác',
};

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

function formatError(err: unknown): string {
  if (isApiError(err)) {
    return err.userMessage;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Không thể xử lý đơn hàng. Vui lòng thử lại.';
}

export default function PendingReviewScreen() {
  const router = useRouter();
  const { apiClient, status, isApiConfigured } = useAuth();
  const ledger = useOptionalLedger();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');

  const [captures, setCaptures] = useState<PendingCaptureResponse[]>([]);
  const [drafts, setDrafts] = useState<Record<string, CaptureDraft>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [busyCaptureId, setBusyCaptureId] = useState<string | null>(null);
  const [errorByCapture, setErrorByCapture] = useState<Record<string, string>>({});
  const [screenError, setScreenError] = useState<string | null>(null);

  const loadCaptures = useCallback(async () => {
    if (!isApiSessionReady) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setScreenError(null);
    try {
      const res = await apiClient.listPendingCaptures();
      setCaptures(res.items);
      setDrafts((prev) => {
        const next: Record<string, CaptureDraft> = {};
        for (const item of res.items) {
          next[item.id] = prev[item.id] ?? buildInitialDraft(item);
        }
        return next;
      });
    } catch (err) {
      setScreenError(formatError(err));
    } finally {
      setLoading(false);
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

    setBusyCaptureId(capture.id);
    setErrorByCapture((prev) => {
      const copy = { ...prev };
      delete copy[capture.id];
      return copy;
    });

    try {
      const res = await apiClient.reviewPendingCapture(capture.id, {
        action: 'CONFIRM',
        amount: parsedAmount,
        category: draft.category,
        date: draft.date.trim(),
        note: draft.note.trim() || capture.merchant,
        item_categories: draft.itemCategories,
      });
      if (res.transaction) {
        ledger?.addConfirmedExpense(res.transaction);
        ledger?.showSuccessToast(`Đã xác nhận ${formatVND(res.transaction.amount)}`);
      }
      setCaptures((prev) => prev.filter((item) => item.id !== capture.id));
    } catch (err) {
      setErrorByCapture((prev) => ({
        ...prev,
        [capture.id]: formatError(err),
      }));
    } finally {
      setBusyCaptureId(null);
    }
  };

  const handleIgnore = async (capture: PendingCaptureResponse) => {
    setBusyCaptureId(capture.id);
    setErrorByCapture((prev) => {
      const copy = { ...prev };
      delete copy[capture.id];
      return copy;
    });

    try {
      await apiClient.reviewPendingCapture(capture.id, { action: 'IGNORE' });
      ledger?.showSuccessToast('Đã bỏ qua đơn hàng');
      setCaptures((prev) => prev.filter((item) => item.id !== capture.id));
    } catch (err) {
      setErrorByCapture((prev) => ({
        ...prev,
        [capture.id]: formatError(err),
      }));
    } finally {
      setBusyCaptureId(null);
    }
  };

  const handleAttach = async (capture: PendingCaptureResponse, targetTransactionId: string) => {
    const draft = drafts[capture.id] ?? buildInitialDraft(capture);
    setBusyCaptureId(capture.id);
    setErrorByCapture((prev) => {
      const copy = { ...prev };
      delete copy[capture.id];
      return copy;
    });

    try {
      await apiClient.reviewPendingCapture(capture.id, {
        action: 'ATTACH',
        target_transaction_id: targetTransactionId,
        item_categories: draft.itemCategories,
      });
      ledger?.showSuccessToast('Đã gắn sản phẩm vào giao dịch có sẵn');
      setCaptures((prev) => prev.filter((item) => item.id !== capture.id));
    } catch (err) {
      setErrorByCapture((prev) => ({
        ...prev,
        [capture.id]: formatError(err),
      }));
    } finally {
      setBusyCaptureId(null);
    }
  };

  const categoryList = Object.values(CATEGORIES);

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topBar}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={styles.backButton}
          testID="pending-review-back-button"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </PressableScale>
        <Text style={styles.screenTitle}>Duyệt đơn Shopee</Text>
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
            <ActivityIndicator color={colors.primary} size="small" />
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
              onPress={() => router.back()}
              variant="secondary"
            />
          </Card>
        ) : (
          captures.map((capture) => {
            const draft = drafts[capture.id] ?? buildInitialDraft(capture);
            const isBusy = busyCaptureId === capture.id;
            const captureError = errorByCapture[capture.id];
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
                <View style={styles.cardHeader}>
                  <View style={styles.headerLeft}>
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
                                <Text style={[styles.chipText, active && styles.chipTextActive]}>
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

                <View style={styles.feeSummary}>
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
                  <TextInput
                    keyboardType="numeric"
                    onChangeText={(text) =>
                      updateDraft(capture.id, (curr) => ({ ...curr, amountText: text }))
                    }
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
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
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
                    style={styles.input}
                    testID={`note-input-${capture.id}`}
                    value={draft.note}
                  />
                </View>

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
                    <View style={styles.actionRow}>
                      <View style={styles.actionHalf}>
                        <Button
                          disabled={isBusy}
                          title="Bỏ qua"
                          onPress={() => void handleIgnore(capture)}
                          testID={`ignore-button-${capture.id}`}
                          variant="secondary"
                        />
                      </View>
                      <View style={styles.actionHalf}>
                        <Button
                          disabled={isBusy}
                          title="Tạo giao dịch mới"
                          onPress={() => void handleConfirm(capture)}
                          testID={`confirm-button-${capture.id}`}
                          variant="secondary"
                        />
                      </View>
                    </View>
                  </View>
                ) : (
                  <View style={styles.actionRow}>
                    <View style={styles.actionHalf}>
                      <Button
                        disabled={isBusy}
                        title="Bỏ qua"
                        onPress={() => void handleIgnore(capture)}
                        testID={`ignore-button-${capture.id}`}
                        variant="secondary"
                      />
                    </View>
                    <View style={styles.actionHalf}>
                      <Button
                        disabled={isBusy}
                        title={isBusy ? 'Đang xử lý...' : 'Xác nhận'}
                        onPress={() => void handleConfirm(capture)}
                        testID={`confirm-button-${capture.id}`}
                      />
                    </View>
                  </View>
                )}
              </Card>
            );
          })
        )}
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
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  backText: { ...type.bodyBold, color: colors.primary, fontSize: 15 },
  screenTitle: { ...type.bodyBold, color: colors.text, fontSize: 16, fontWeight: '700' },
  refreshButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  refreshText: { ...type.captionBold, color: colors.primary },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 36 },
  centeredBox: { paddingVertical: 40, alignItems: 'center', gap: spacing.sm },
  emptyCard: { gap: spacing.sm, alignItems: 'flex-start' },
  emptyTitle: { ...type.bodyBold, fontSize: 16, color: colors.text },
  errorCard: { gap: spacing.sm },
  errorText: { ...type.caption, color: colors.danger },
  mutedText: { ...type.caption, color: colors.muted },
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
  duplicateBannerTitle: { ...type.captionBold, color: colors.text },
  duplicateBannerMeta: { ...type.bodyBold, color: colors.text },
  duplicateBannerNote: { ...type.caption, color: colors.text },
  duplicateBannerHint: { ...type.caption, color: colors.muted },
  duplicateActions: { gap: spacing.sm, marginTop: spacing.xs },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerLeft: { flex: 1, gap: 2 },
  merchantTitle: { ...type.bodyBold, color: colors.text },
  metaText: { ...type.caption, color: colors.muted },
  badgeRow: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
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
  warningText: { ...type.caption, color: colors.text },
  section: { gap: spacing.xs },
  sectionTitle: { ...type.captionBold, color: colors.text, textTransform: 'uppercase' },
  orderItemRow: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: spacing.xs,
    gap: spacing.xs,
  },
  orderItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  orderItemName: { ...type.body, color: colors.text, flex: 1 },
  orderItemPrice: { ...type.captionBold, color: colors.text },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: { ...type.caption, color: colors.muted },
  chipTextActive: { ...type.captionBold, color: colors.surface },
  feeSummary: {
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    padding: spacing.sm,
    gap: 4,
  },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  feeValue: { ...type.captionBold, color: colors.text },
  discountValue: { ...type.captionBold, color: colors.success },
  totalLabel: { ...type.bodyBold, color: colors.text },
  totalValue: { ...type.bodyBold, color: colors.primary },
  fieldLabel: { ...type.captionBold, color: colors.muted, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    color: colors.text,
    ...type.body,
  },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  actionHalf: { flex: 1 },
});
