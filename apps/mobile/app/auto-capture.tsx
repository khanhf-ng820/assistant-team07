import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  ForwardingAliasResponse,
  PendingCaptureResponse,
} from '../src/api/contracts';
import { formatApiError } from '../src/api/errors';
import { useAuth } from '../src/auth/AuthContext';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { PressableScale } from '../src/components/PressableScale';
import { colors, radius, spacing, type } from '../src/theme';
import { formatVND } from '../src/types/transaction';

async function copyAliasText(text: string): Promise<void> {
  if (
    Platform.OS === 'web' &&
    typeof globalThis.navigator !== 'undefined' &&
    globalThis.navigator.clipboard?.writeText
  ) {
    await globalThis.navigator.clipboard.writeText(text);
    return;
  }
  await Share.share({ message: text });
}

export default function AutoCaptureSettingsScreen() {
  const router = useRouter();
  const { apiClient, status, isApiConfigured } = useAuth();
  const isApiSessionReady =
    isApiConfigured && (status === 'authenticated' || status === 'local_dev');

  const [aliasData, setAliasData] = useState<ForwardingAliasResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(isApiSessionReady);
  const [busyAction, setBusyAction] = useState<'refresh' | 'regenerate' | 'clear' | 'sample' | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [sampleCapture, setSampleCapture] = useState<PendingCaptureResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadAlias = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!isApiSessionReady) {
        setLoading(false);
        return;
      }
      if (mode === 'initial') {
        setLoading(true);
      } else {
        setBusyAction('refresh');
      }
      setErrorMessage(null);
      try {
        const result = await apiClient.getForwardingAlias();
        setAliasData(result);
      } catch (err) {
        setErrorMessage(formatApiError(err));
      } finally {
        setLoading(false);
        setBusyAction(null);
      }
    },
    [apiClient, isApiSessionReady]
  );

  useEffect(() => {
    if (!isApiSessionReady) {
      return;
    }
    let cancelled = false;
    apiClient
      .getForwardingAlias()
      .then((result) => {
        if (!cancelled) {
          setAliasData(result);
          setErrorMessage(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMessage(formatApiError(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiClient, isApiSessionReady]);

  const handleCopyAlias = async () => {
    if (!aliasData) return;
    try {
      await copyAliasText(aliasData.alias_email);
      setCopied(true);
    } catch (err) {
      setErrorMessage(formatApiError(err));
    }
  };

  const handleRegenerate = async () => {
    setBusyAction('regenerate');
    setErrorMessage(null);
    setCopied(false);
    try {
      const updated = await apiClient.regenerateForwardingAlias();
      setAliasData(updated);
    } catch (err) {
      setErrorMessage(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearVerification = async () => {
    setBusyAction('clear');
    setErrorMessage(null);
    try {
      await apiClient.clearForwardingVerification();
      setAliasData((prev) => (prev ? { ...prev, verification: null } : prev));
    } catch (err) {
      setErrorMessage(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenVerificationLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (err) {
      setErrorMessage(formatApiError(err));
    }
  };

  const handleSendSampleTestOrder = async () => {
    setBusyAction('sample');
    setErrorMessage(null);
    try {
      const created = await apiClient.triggerSampleTestOrder();
      setSampleCapture(created);
    } catch (err) {
      setErrorMessage(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const verification = aliasData?.verification ?? null;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.headerRow}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.backButton}
          testID="auto-capture-back-button"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </PressableScale>
        <Text accessibilityRole="header" style={styles.headerTitle}>
          Tự động ghi nhận đơn Shopee
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {verification ? (
          <Card style={styles.verificationBanner} testID="gmail-verification-banner">
            <Text style={styles.bannerTitle}>Xác nhận chuyển tiếp Gmail</Text>
            <Text style={styles.bannerSubtitle}>
              CARENTA đã nhận email xác nhận từ Google. Dùng mã hoặc liên kết dưới đây để hoàn tất thiết lập Gmail.
            </Text>
            {verification.code ? (
              <View style={styles.codeBox}>
                <Text style={styles.codeLabel}>Mã xác nhận</Text>
                <Text style={styles.codeValue} testID="gmail-verification-code">
                  {verification.code}
                </Text>
              </View>
            ) : null}
            <View style={styles.bannerActions}>
              {verification.link ? (
                <Button
                  title="Mở liên kết xác nhận"
                  onPress={() => void handleOpenVerificationLink(verification.link!)}
                  testID="open-gmail-verification-link"
                />
              ) : null}
              <Button
                title="Đã xác nhận"
                variant="outline"
                loading={busyAction === 'clear'}
                onPress={() => void handleClearVerification()}
                testID="clear-gmail-verification-button"
              />
            </View>
          </Card>
        ) : null}

        <Card style={styles.card}>
          <Text style={styles.sectionTitle}>Địa chỉ chuyển tiếp riêng tư</Text>
          <Text style={styles.sectionSubtitle}>
            Địa chỉ ngẫu nhiên chỉ thuộc về bạn, không chứa thông tin cá nhân và có thể tạo lại bất cứ lúc nào.
          </Text>

          {loading ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.loadingText}>Đang tải địa chỉ chuyển tiếp...</Text>
            </View>
          ) : aliasData ? (
            <>
              <View style={styles.aliasBox}>
                <Text
                  selectable
                  style={styles.aliasValue}
                  testID="forwarding-alias-value"
                >
                  {aliasData.alias_email}
                </Text>
              </View>

              <View style={styles.actionRow}>
                <Button
                  title={copied ? 'Đã sao chép' : 'Sao chép địa chỉ'}
                  onPress={() => void handleCopyAlias()}
                  style={styles.flexButton}
                  testID="copy-forwarding-alias-button"
                />
                <Button
                  title="Tạo địa chỉ mới"
                  variant="outline"
                  loading={busyAction === 'regenerate'}
                  onPress={() => void handleRegenerate()}
                  style={styles.flexButton}
                  testID="regenerate-forwarding-alias-button"
                />
              </View>

              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Kiểm tra email xác nhận mới"
                onPress={() => void loadAlias('refresh')}
                disabled={busyAction !== null}
                style={styles.refreshLink}
                testID="refresh-forwarding-alias-button"
              >
                <Text style={styles.refreshText}>
                  {busyAction === 'refresh'
                    ? 'Đang kiểm tra...'
                    : 'Kiểm tra email xác nhận Gmail'}
                </Text>
              </PressableScale>
            </>
          ) : (
            <Text style={styles.emptyNote}>
              Đăng nhập để tạo địa chỉ chuyển tiếp riêng của bạn.
            </Text>
          )}

          {errorMessage ? (
            <Text accessibilityLiveRegion="polite" style={styles.errorText}>
              {errorMessage}
            </Text>
          ) : null}
        </Card>

        <Card style={styles.card}>
          <Text style={styles.sectionTitle}>Hướng dẫn thiết lập Gmail (3 bước)</Text>
          <View style={styles.stepItem} testID="gmail-guide-step-1">
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>1</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={styles.stepTitle}>Thêm địa chỉ chuyển tiếp trong Gmail</Text>
              <Text style={styles.stepDesc}>
                Mở Gmail trên web → Cài đặt → Chuyển tiếp và POP/IMAP → Thêm địa chỉ chuyển tiếp và dán địa chỉ ở trên.
              </Text>
            </View>
          </View>

          <View style={styles.stepItem} testID="gmail-guide-step-2">
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>2</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={styles.stepTitle}>Xác nhận ngay trong CARENTA</Text>
              <Text style={styles.stepDesc}>
                Nhấn “Kiểm tra email xác nhận Gmail” ở trên để xem mã hoặc liên kết xác nhận từ Google mà không cần hộp thư riêng.
              </Text>
            </View>
          </View>

          <View style={styles.stepItem} testID="gmail-guide-step-3">
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>3</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={styles.stepTitle}>Tạo bộ lọc cho đơn hàng Shopee</Text>
              <Text style={styles.stepDesc}>
                Trong Gmail, tạo bộ lọc với Từ: order@shopee.vn (hoặc tiêu đề xác nhận đơn hàng) → Chuyển tiếp đến địa chỉ CARENTA của bạn.
              </Text>
            </View>
          </View>
        </Card>

        <Card style={styles.card}>
          <Text style={styles.sectionTitle}>Kiểm tra nhanh luồng nhận đơn</Text>
          <Text style={styles.sectionSubtitle}>
            Tạo một đơn hàng Shopee mẫu để kiểm tra trích xuất món hàng và banner chờ duyệt trên tab Thống kê.
          </Text>
          <Button
            title="Gửi đơn mẫu test"
            variant="outline"
            loading={busyAction === 'sample'}
            disabled={!isApiSessionReady}
            onPress={() => void handleSendSampleTestOrder()}
            testID="send-sample-test-order-button"
          />
          {sampleCapture ? (
            <Text style={styles.sampleResultText} testID="sample-test-order-result">
              Đã tạo đơn mẫu {sampleCapture.merchant} ({formatVND(sampleCapture.total_paid)}) với{' '}
              {sampleCapture.order_items.length} sản phẩm chờ duyệt.
            </Text>
          ) : null}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  backButton: {
    paddingVertical: spacing.xs,
    paddingRight: spacing.sm,
  },
  backText: {
    ...type.bodyBold,
    color: colors.primary,
  },
  headerTitle: {
    ...type.title,
    color: colors.text,
  },
  headerSpacer: {
    width: 60,
  },
  scrollContent: {
    padding: spacing.md,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    gap: spacing.sm,
  },
  verificationBanner: {
    gap: spacing.sm,
    borderColor: colors.primary,
    borderWidth: 1,
    backgroundColor: colors.infoSoft,
  },
  bannerTitle: {
    ...type.title,
    color: colors.text,
  },
  bannerSubtitle: {
    ...type.body,
    color: colors.muted,
  },
  codeBox: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  codeLabel: {
    ...type.caption,
    color: colors.muted,
  },
  codeValue: {
    ...type.heading,
    color: colors.primary,
    letterSpacing: 1.5,
  },
  bannerActions: {
    gap: spacing.sm,
  },
  sectionTitle: {
    ...type.title,
    color: colors.text,
  },
  sectionSubtitle: {
    ...type.body,
    color: colors.muted,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  loadingText: {
    ...type.body,
    color: colors.muted,
  },
  aliasBox: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  aliasValue: {
    ...type.bodyBold,
    color: colors.text,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flexButton: {
    flex: 1,
  },
  refreshLink: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
  },
  refreshText: {
    ...type.bodyBold,
    color: colors.primary,
  },
  emptyNote: {
    ...type.body,
    color: colors.muted,
  },
  errorText: {
    ...type.caption,
    color: colors.danger,
  },
  stepItem: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  stepBadgeText: {
    ...type.caption,
    color: colors.surface,
    fontWeight: '700',
  },
  stepBody: {
    flex: 1,
    gap: 2,
  },
  stepTitle: {
    ...type.bodyBold,
    color: colors.text,
  },
  stepDesc: {
    ...type.caption,
    color: colors.muted,
  },
  sampleResultText: {
    ...type.caption,
    color: colors.primary,
    fontWeight: '600',
  },
});
