import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getNotificationCaptureTrayDrafts } from '../../modules/notification-capture/src';
import { Button } from '../../src/components/Button';
import { Card } from '../../src/components/Card';
import { Header } from '../../src/components/Header';
import { AiConfirmationFlow } from '../../src/components/ai-confirmation/AiConfirmationModal';
import { useLedger } from '../../src/context/LedgerContext';
import {
  type ComponentColors,
  useComponentColors,
  useThemedStyles,
} from '../../src/context/ThemeContext';
import { spacing, typography } from '../../src/theme';
import {
  type AiExpenseDraft,
  fromNotificationCaptureDraft,
} from '../../src/types/aiDraft';

const LARGE_AMOUNT_PROMPT_MESSAGE =
  'Số tiền này lớn bất thường. Vui lòng kiểm tra lại và xác nhận nếu đúng.';

function readSingleParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export default function CaptureConfirmScreen() {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{
    draftId?: string | string[];
    reason?: string | string[];
  }>();
  const draftIdParam = readSingleParam(params.draftId);
  const reasonParam = readSingleParam(params.reason);
  const { pendingAiDraft, closeAiConfirmation } = useLedger();

  const [deepLinkLookup, setDeepLinkLookup] = useState<{
    draftId: string;
    draft: AiExpenseDraft | null;
    notFound: boolean;
    loadError: boolean;
  } | null>(null);
  const [retryCount, setRetryCount] = useState<number>(0);
  const [editedDraftState, setEditedDraftState] = useState<{
    draftId: string;
    draft: AiExpenseDraft;
  } | null>(null);

  const shouldFetchFromTray = Boolean(
    draftIdParam && pendingAiDraft?.draftId !== draftIdParam
  );

  useEffect(() => {
    if (!draftIdParam || pendingAiDraft?.draftId === draftIdParam) {
      return;
    }

    let cancelled = false;
    getNotificationCaptureTrayDrafts()
      .then((drafts) => {
        if (cancelled) return;
        const found = drafts.find((item) => item.draftId === draftIdParam);
        setDeepLinkLookup({
          draftId: draftIdParam,
          draft: found ? fromNotificationCaptureDraft(found) : null,
          notFound: !found,
          loadError: false,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setDeepLinkLookup({
          draftId: draftIdParam,
          draft: null,
          notFound: false,
          loadError: true,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [draftIdParam, pendingAiDraft, retryCount]);

  const goToStats = () => {
    router.replace('/stats');
  };

  const hasCurrentLookup = Boolean(
    shouldFetchFromTray && deepLinkLookup?.draftId === draftIdParam
  );
  const isLoadingDraft = shouldFetchFromTray && !hasCurrentLookup;
  const draftNotFound = Boolean(hasCurrentLookup && deepLinkLookup?.notFound);
  const draftLoadError = Boolean(hasCurrentLookup && deepLinkLookup?.loadError);
  const editedDraft =
    draftIdParam && editedDraftState?.draftId === draftIdParam
      ? editedDraftState.draft
      : null;
  const baseDeepLinkedDraft =
    draftIdParam && pendingAiDraft?.draftId === draftIdParam
      ? pendingAiDraft
      : hasCurrentLookup
        ? (deepLinkLookup?.draft ?? null)
        : null;
  const isLargeAmountPrompt = Boolean(
    draftIdParam &&
      reasonParam === 'large_amount' &&
      (!editedDraft || editedDraft.amount === baseDeepLinkedDraft?.amount)
  );

  if (draftIdParam && isLoadingDraft) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Header
          title="Kiểm tra giao dịch AI"
          onBack={goToStats}
          backAccessibilityLabel="Quay lại Thống kê"
        />
        <View style={styles.emptyContainer}>
          <Card
            testID="confirm-draft-loading"
            variant="elevated"
            padding="xl"
            style={styles.loadingCard}
          >
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.emptyBody}>Đang tải bản nháp giao dịch...</Text>
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  if (draftIdParam && draftLoadError) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Header
          title="Kiểm tra giao dịch AI"
          onBack={goToStats}
          backAccessibilityLabel="Quay lại Thống kê"
        />
        <View style={styles.emptyContainer}>
          <Card
            testID="confirm-draft-load-error"
            variant="elevated"
            padding="xl"
            style={styles.emptyCard}
          >
            <Text accessibilityRole="header" style={styles.emptyTitle}>
              Không thể tải bản nháp
            </Text>
            <Text style={styles.emptyBody}>
              Đã xảy ra lỗi khi đọc bản nháp trên thiết bị. Vui lòng thử lại hoặc quay về Thống kê.
            </Text>
            <Button
              testID="confirm-retry-load-button"
              title="Thử lại"
              variant="primary"
              onPress={() => {
                setDeepLinkLookup(null);
                setRetryCount((count) => count + 1);
              }}
            />
            <Button
              testID="confirm-empty-back-button"
              title="Về trang Thống kê"
              variant="outline"
              onPress={goToStats}
            />
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  if (draftIdParam && draftNotFound) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Header
          title="Kiểm tra giao dịch AI"
          onBack={goToStats}
          backAccessibilityLabel="Quay lại Thống kê"
        />
        <View style={styles.emptyContainer}>
          <Card
            testID="confirm-draft-not-found"
            variant="elevated"
            padding="xl"
            style={styles.emptyCard}
          >
            <Text accessibilityRole="header" style={styles.emptyTitle}>
              Bản nháp không còn khả dụng
            </Text>
            <Text style={styles.emptyBody}>
              Bản nháp giao dịch này đã được xử lý, đã hủy hoặc đã hết hạn sau 24 giờ.
            </Text>
            <Button
              testID="confirm-empty-back-button"
              title="Về trang Thống kê"
              variant="primary"
              onPress={goToStats}
            />
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  const resolvedDraft = draftIdParam
    ? editedDraft ??
      (pendingAiDraft?.draftId === draftIdParam
        ? pendingAiDraft
        : hasCurrentLookup
          ? (deepLinkLookup?.draft ?? null)
          : null)
    : pendingAiDraft;

  if (!resolvedDraft) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Header
          title="Kiểm tra giao dịch AI"
          onBack={goToStats}
          backAccessibilityLabel="Quay lại Thống kê"
        />
        <View style={styles.emptyContainer}>
          <Card variant="elevated" padding="xl" style={styles.emptyCard}>
            <Text accessibilityRole="header" style={styles.emptyTitle}>
              Chưa có bản nháp cần xác nhận
            </Text>
            <Text style={styles.emptyBody}>
              Hãy quét hóa đơn hoặc ghi âm giao dịch trước khi mở màn hình xác nhận.
            </Text>
            <Button
              testID="confirm-empty-back-button"
              title="Về trang Thống kê"
              variant="primary"
              onPress={goToStats}
            />
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <AiConfirmationFlow
        draft={resolvedDraft}
        initialRequiresLargeAmountConfirmation={draftIdParam ? isLargeAmountPrompt : false}
        initialErrorMessage={
          draftIdParam && isLargeAmountPrompt ? LARGE_AMOUNT_PROMPT_MESSAGE : null
        }
        onDraftChange={
          draftIdParam
            ? (updated) => {
                setEditedDraftState({ draftId: draftIdParam, draft: updated });
              }
            : undefined
        }
        backAccessibilityLabel="Quay lại"
        onClose={() => {
          closeAiConfirmation();
          goToStats();
        }}
        onNavigateToStats={goToStats}
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  emptyCard: {
    gap: spacing.md,
  },
  loadingCard: {
    alignItems: 'center',
    gap: spacing.md,
  },
  emptyTitle: {
    ...typography.heading,
    color: colors.text,
  },
  emptyBody: {
    ...typography.body,
    color: colors.muted,
  },
});
