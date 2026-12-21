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
import {
  type ComponentColors,
  useComponentColors,
  useThemeMode,
  useThemedStyles,
} from '../src/context/ThemeContext';
import { radius, spacing, type } from '../src/theme';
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
  const componentColors = useComponentColors();
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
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
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea} testID="auto-capture-safe-area">
      <View style={styles.headerRow} testID="auto-capture-header">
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
        <Text
          accessibilityRole="header"
          ellipsizeMode="tail"
          numberOfLines={2}
          style={styles.headerTitle}
        >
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
              <View style={styles.codeBox} testID="gmail-verification-code-box">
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
              <ActivityIndicator color={componentColors.primary} testID="auto-capture-loading-indicator" />
              <Text style={styles.loadingText}>Đang tải địa chỉ chuyển tiếp...</Text>
            </View>
          ) : aliasData ? (
            <>
              <View style={styles.aliasBox} testID="forwarding-alias-box">
                <Text
                  selectable
                  style={styles.aliasValue}
                  testID="forwarding-alias-value"
                >
                  {aliasData.alias_email}
                </Text>
              </View>

              <View style={styles.actionRow} testID="auto-capture-action-row">
                <Button
                  title={copied ? 'Đã sao chép' : 'Sao chép địa chỉ'}
                  size="sm"
                  onPress={() => void handleCopyAlias()}
                  style={styles.flexButton}
                  testID="copy-forwarding-alias-button"
                />
                <Button
                  title="Tạo địa chỉ mới"
                  size="sm"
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
            <View style={styles.stepBadge} testID="gmail-guide-step-1-badge">
              <Text style={[styles.stepBadgeText, { color: palette.onPrimary }]}>1</Text>
            </View>
            <View style={styles.stepBody} testID="gmail-guide-step-1-body">
              <Text style={styles.stepTitle}>Thêm địa chỉ chuyển tiếp trong Gmail</Text>
              <Text style={styles.stepDesc}>
                Mở Gmail trên web → Cài đặt → Chuyển tiếp và POP/IMAP → Thêm địa chỉ chuyển tiếp và dán địa chỉ ở trên.
              </Text>
            </View>
          </View>

          <View style={styles.stepItem} testID="gmail-guide-step-2">
            <View style={styles.stepBadge} testID="gmail-guide-step-2-badge">
              <Text style={[styles.stepBadgeText, { color: palette.onPrimary }]}>2</Text>
            </View>
            <View style={styles.stepBody} testID="gmail-guide-step-2-body">
              <Text style={styles.stepTitle}>Xác nhận ngay trong CARENTA</Text>
              <Text style={styles.stepDesc}>
                Nhấn “Kiểm tra email xác nhận Gmail” ở trên để xem mã hoặc liên kết xác nhận từ Google mà không cần hộp thư riêng.
              </Text>
            </View>
          </View>

          <View style={styles.stepItem} testID="gmail-guide-step-3">
            <View style={styles.stepBadge} testID="gmail-guide-step-3-badge">
              <Text style={[styles.stepBadgeText, { color: palette.onPrimary }]}>3</Text>
            </View>
            <View style={styles.stepBody} testID="gmail-guide-step-3-body">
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

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  backButton: {
    flexShrink: 0,
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: spacing.xs,
    paddingRight: spacing.xs,
  },
  backText: {
    ...type.bodyBold,
    color: colors.primary,
  },
  headerTitle: {
    ...type.subheading,
    fontWeight: '700',
    color: colors.text,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'center',
  },
  headerSpacer: {
    width: 48,
    flexShrink: 0,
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
    ...type.heading,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  bannerSubtitle: {
    ...type.body,
    color: colors.muted,
    flexShrink: 1,
  },
  codeBox: {
    width: '100%',
    minWidth: 0,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  codeLabel: {
    ...type.caption,
    color: colors.muted,
    flexShrink: 1,
  },
  codeValue: {
    ...type.heading,
    color: colors.primary,
    letterSpacing: 1.5,
    flexShrink: 1,
  },
  bannerActions: {
    gap: spacing.sm,
  },
  sectionTitle: {
    ...type.heading,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  sectionSubtitle: {
    ...type.body,
    color: colors.muted,
    flexShrink: 1,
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
    flex: 1,
    flexShrink: 1,
  },
  aliasBox: {
    width: '100%',
    minWidth: 0,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  aliasValue: {
    ...type.bodyBold,
    color: colors.text,
    flexShrink: 1,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  flexButton: {
    flex: 1,
    minWidth: 132,
  },
  refreshLink: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingVertical: spacing.xs,
  },
  refreshText: {
    ...type.bodyBold,
    color: colors.primary,
    flexShrink: 1,
  },
  emptyNote: {
    ...type.body,
    color: colors.muted,
    flexShrink: 1,
  },
  errorText: {
    ...type.caption,
    color: colors.danger,
    flexShrink: 1,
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
    flexShrink: 0,
  },
  stepBadgeText: {
    ...type.caption,
    fontWeight: '700',
  },
  stepBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  stepTitle: {
    ...type.bodyBold,
    color: colors.text,
    flexShrink: 1,
  },
  stepDesc: {
    ...type.caption,
    color: colors.muted,
    flexShrink: 1,
  },
  sampleResultText: {
    ...type.caption,
    color: colors.primary,
    fontWeight: '600',
    flexShrink: 1,
  },
});
