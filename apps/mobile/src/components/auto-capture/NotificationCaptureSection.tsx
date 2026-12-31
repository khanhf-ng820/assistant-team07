import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  type NativeNotificationCaptureDraft,
  type PostNotificationsPermissionStatus,
  getNotificationCaptureConfig,
  getNotificationCaptureTrayDrafts,
  getPostNotificationsStatus,
  isNotificationAccessGranted,
  isNotificationCaptureModuleAvailable,
  openNotificationAccessSettings,
  requestNotificationListenerRebind,
  requestPostNotificationsPermission,
  syncNotificationCaptureConfig,
} from '../../../modules/notification-capture/src';
import { useAuth } from '../../auth/AuthContext';
import {
  type ComponentColors,
  useThemeMode,
  useThemedStyles,
} from '../../context/ThemeContext';
import {
  DEFAULT_ENABLED_PACKAGES,
  NOTIFICATION_CAPTURE_SOURCES,
} from '../../notifications/capture/sources';
import { radius, shadows, spacing, type } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { NotificationCaptureTray } from './NotificationCaptureTray';

const NOTIFICATION_STATUS_ERROR_MESSAGE =
  'Không thể kiểm tra trạng thái đọc thông báo. Vui lòng thử lại.';

function getPermissionStatusLabel(
  status: boolean | PostNotificationsPermissionStatus
): string {
  if (status === true || status === 'granted') {
    return 'Đã cấp quyền';
  }
  if (status === 'unavailable') {
    return 'Không khả dụng';
  }
  return 'Chưa cấp quyền';
}

function shouldHydrateEnabledPackages(config: {
  readonly enabled: boolean;
  readonly signedIn: boolean;
  readonly enabledPackages: readonly string[];
}): boolean {
  return config.signedIn || config.enabled || config.enabledPackages.length > 0;
}

export function NotificationCaptureSection() {
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
  const { status, isApiConfigured, apiBaseUrl = null } = useAuth();

  const isAndroid = Platform.OS === 'android';
  const isModuleAvailable = isAndroid && isNotificationCaptureModuleAvailable();
  const isAuthenticatedApiReady = isApiConfigured && status === 'authenticated';
  const isLocalDevOrUnconfigured = !isApiConfigured || status === 'local_dev';
  const isControlsDisabled = !isModuleAvailable || !isAuthenticatedApiReady;

  const [enabled, setEnabled] = useState(false);
  const [enabledPackages, setEnabledPackages] = useState<string[]>([
    ...DEFAULT_ENABLED_PACKAGES,
  ]);
  const [notificationAccessGranted, setNotificationAccessGranted] = useState(false);
  const [postNotificationsStatus, setPostNotificationsStatus] =
    useState<PostNotificationsPermissionStatus>('unavailable');
  const [isDisclosureVisible, setIsDisclosureVisible] = useState(false);
  const [trayDrafts, setTrayDrafts] = useState<NativeNotificationCaptureDraft[]>([]);
  const [isLoadingTray, setIsLoadingTray] = useState(isModuleAvailable);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const trayRefreshSeqRef = useRef(0);
  const pendingEnableAfterDisclosureRef = useRef(false);
  const enabledRef = useRef(enabled);
  const enabledPackagesRef = useRef(enabledPackages);
  const appStateRef = useRef<string | null | undefined>(AppState.currentState);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    enabledPackagesRef.current = enabledPackages;
  }, [enabledPackages]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncToBridge = useCallback(
    async (nextEnabled: boolean, nextPackages: string[], expectedSeq?: number) => {
      const saved = await syncNotificationCaptureConfig({
        enabled: nextEnabled,
        signedIn: true,
        enabledPackages: nextPackages,
        apiBaseUrl,
      });
      if (
        !mountedRef.current ||
        (expectedSeq !== undefined && expectedSeq !== refreshSeqRef.current)
      ) {
        return;
      }
      setEnabled(saved.enabled);
      setEnabledPackages(saved.enabledPackages);
    },
    [apiBaseUrl]
  );

  const reloadTrayDrafts = useCallback(async () => {
    if (!isModuleAvailable) {
      return;
    }
    const seq = (trayRefreshSeqRef.current += 1);
    try {
      const nextTrayDrafts = await getNotificationCaptureTrayDrafts();
      if (!mountedRef.current || seq !== trayRefreshSeqRef.current) {
        return;
      }
      setTrayDrafts(nextTrayDrafts);
    } catch {
      if (!mountedRef.current || seq !== trayRefreshSeqRef.current) {
        return;
      }
      setErrorMessage(NOTIFICATION_STATUS_ERROR_MESSAGE);
    } finally {
      if (mountedRef.current && seq === trayRefreshSeqRef.current) {
        setIsLoadingTray(false);
      }
    }
  }, [isModuleAvailable]);

  useFocusEffect(
    useCallback(() => {
      void reloadTrayDrafts();
    }, [reloadTrayDrafts])
  );

  const refreshOnForegroundReturn = useCallback(async () => {
    if (!isModuleAvailable) {
      return;
    }
    void reloadTrayDrafts();
    const seq = (refreshSeqRef.current += 1);
    try {
      const [accessGranted, postStatus] = await Promise.all([
        isNotificationAccessGranted(),
        getPostNotificationsStatus(),
      ]);
      if (!mountedRef.current || seq !== refreshSeqRef.current) {
        return;
      }
      setNotificationAccessGranted(accessGranted);
      setPostNotificationsStatus(postStatus);

      const pendingEnable = pendingEnableAfterDisclosureRef.current;
      pendingEnableAfterDisclosureRef.current = false;

      if (isAuthenticatedApiReady && accessGranted) {
        if (pendingEnable) {
          await syncToBridge(true, enabledPackagesRef.current, seq);
          if (!mountedRef.current || seq !== refreshSeqRef.current) {
            return;
          }
          await requestNotificationListenerRebind();
        } else if (enabledRef.current) {
          await requestNotificationListenerRebind();
        }
      }
    } catch {
      if (!mountedRef.current || seq !== refreshSeqRef.current) {
        return;
      }
      setErrorMessage(NOTIFICATION_STATUS_ERROR_MESSAGE);
    }
  }, [isAuthenticatedApiReady, isModuleAvailable, reloadTrayDrafts, syncToBridge]);

  useEffect(() => {
    if (!isModuleAvailable) {
      return;
    }
    const seq = (refreshSeqRef.current += 1);
    Promise.all([
      isNotificationAccessGranted(),
      getPostNotificationsStatus(),
      getNotificationCaptureConfig(),
    ])
      .then(([accessGranted, postStatus, config]) => {
        if (!mountedRef.current || seq !== refreshSeqRef.current) {
          return;
        }
        setNotificationAccessGranted(accessGranted);
        setPostNotificationsStatus(postStatus);
        if (config) {
          setEnabled(config.enabled);
          if (shouldHydrateEnabledPackages(config)) {
            setEnabledPackages(config.enabledPackages);
          }
        }
      })
      .catch(() => {
        if (!mountedRef.current || seq !== refreshSeqRef.current) {
          return;
        }
        setErrorMessage(NOTIFICATION_STATUS_ERROR_MESSAGE);
      });
  }, [isModuleAvailable]);

  useEffect(() => {
    if (!isModuleAvailable) {
      return;
    }
    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        void refreshOnForegroundReturn();
      }
    });
    return () => {
      subscription?.remove();
    };
  }, [isModuleAvailable, refreshOnForegroundReturn]);

  const handleToggleMaster = async () => {
    if (isControlsDisabled || isBusy) {
      return;
    }
    refreshSeqRef.current += 1;
    setErrorMessage(null);

    if (enabled) {
      setIsBusy(true);
      try {
        await syncToBridge(false, enabledPackages);
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Không thể tắt đọc thông báo. Vui lòng thử lại.');
        }
      } finally {
        if (mountedRef.current) {
          setIsBusy(false);
        }
      }
      return;
    }

    if (!notificationAccessGranted) {
      setIsDisclosureVisible(true);
      return;
    }

    setIsBusy(true);
    try {
      await syncToBridge(true, enabledPackages);
      await requestNotificationListenerRebind();
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Không thể bật đọc thông báo. Vui lòng thử lại.');
      }
    } finally {
      if (mountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleAcceptDisclosure = async () => {
    setIsDisclosureVisible(false);
    setErrorMessage(null);
    pendingEnableAfterDisclosureRef.current = true;
    try {
      const opened = await openNotificationAccessSettings();
      if (!opened) {
        pendingEnableAfterDisclosureRef.current = false;
        if (mountedRef.current) {
          setErrorMessage('Không thể mở cài đặt Quyền truy cập thông báo.');
        }
      }
    } catch {
      pendingEnableAfterDisclosureRef.current = false;
      if (mountedRef.current) {
        setErrorMessage('Không thể mở cài đặt Quyền truy cập thông báo.');
      }
    }
  };

  const handleDeclineDisclosure = () => {
    pendingEnableAfterDisclosureRef.current = false;
    setIsDisclosureVisible(false);
  };

  const handleRequestPostNotifications = async () => {
    if (isControlsDisabled || isBusy) {
      return;
    }
    setErrorMessage(null);
    setIsBusy(true);
    try {
      const nextStatus = await requestPostNotificationsPermission();
      if (mountedRef.current) {
        setPostNotificationsStatus(nextStatus);
      }
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Không thể yêu cầu quyền hiển thị thông báo.');
      }
    } finally {
      if (mountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleToggleSource = async (packageName: string) => {
    if (isControlsDisabled || isBusy) {
      return;
    }
    refreshSeqRef.current += 1;
    setErrorMessage(null);
    const exists = enabledPackages.includes(packageName);
    const nextPackages = exists
      ? enabledPackages.filter((pkg) => pkg !== packageName)
      : [...enabledPackages, packageName];

    setIsBusy(true);
    try {
      await syncToBridge(enabled, nextPackages);
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Không thể lưu lựa chọn ứng dụng. Vui lòng thử lại.');
      }
    } finally {
      if (mountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleDraftRemoved = useCallback((draftId: string) => {
    trayRefreshSeqRef.current += 1;
    setTrayDrafts((prev) => prev.filter((item) => item.draftId !== draftId));
  }, []);

  if (!isAndroid) {
    return (
      <Card style={styles.card} testID="notification-capture-section">
        <Text style={styles.sectionTitle}>Tự động đọc thông báo ngân hàng & MoMo</Text>
        <View style={styles.noticeBox} testID="notification-capture-ios-notice">
          <Text style={styles.noticeTitle}>Chỉ hỗ trợ trên Android</Text>
          <Text style={styles.noticeText}>
            iOS không cho phép ứng dụng đọc thông báo từ ứng dụng ngân hàng hoặc ví điện tử khác.
            Trên iPhone, bạn vẫn có thể tự động ghi nhận đơn Shopee qua chuyển tiếp email hoặc nhập
            nhanh bằng giọng nói / chụp hóa đơn.
          </Text>
        </View>
      </Card>
    );
  }

  return (
    <>
      <Card style={styles.card} testID="notification-capture-section">
        <Text style={styles.sectionTitle}>Tự động đọc thông báo ngân hàng & MoMo</Text>
        <Text style={styles.sectionSubtitle}>
          Phát hiện giao dịch chi tiền ngay trên thiết bị, ẩn số tiền trên màn hình khóa và chỉ gửi
          giao dịch lên CARENTA sau khi bạn xác nhận.
        </Text>

        {!isModuleAvailable ? (
          <View style={styles.warningBox} testID="notification-capture-dev-build-notice">
            <Text style={styles.warningTitle}>Cần bản build phát triển (Development Build)</Text>
            <Text style={styles.warningText}>
              Expo Go không tích hợp module native đọc thông báo Android. Vui lòng chạy CARENTA bằng
              Development Build để sử dụng tính năng này.
            </Text>
          </View>
        ) : isLocalDevOrUnconfigured ? (
          <View style={styles.warningBox} testID="notification-capture-local-dev-notice">
            <Text style={styles.warningTitle}>Đã tạm tắt trong chế độ Local Dev</Text>
            <Text style={styles.warningText}>
              Cần kết nối máy chủ FastAPI và đăng nhập tài khoản CARENTA để bật tự động đọc thông
              báo ngân hàng & MoMo.
            </Text>
          </View>
        ) : status !== 'authenticated' ? (
          <View style={styles.warningBox} testID="notification-capture-auth-notice">
            <Text style={styles.warningTitle}>Cần đăng nhập để bật tính năng</Text>
            <Text style={styles.warningText}>
              Vui lòng đăng nhập tài khoản CARENTA trước khi kích hoạt tự động đọc thông báo.
            </Text>
          </View>
        ) : null}

        {errorMessage ? (
          <Text accessibilityLiveRegion="polite" style={styles.errorText} testID="notification-capture-error">
            {errorMessage}
          </Text>
        ) : null}

        {/* Master Toggle */}
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Bật tự động đọc thông báo chi tiêu"
          accessibilityState={{ checked: enabled, disabled: isControlsDisabled }}
          disabled={isControlsDisabled}
          onPress={() => void handleToggleMaster()}
          style={({ pressed }) => [
            styles.toggleRow,
            isControlsDisabled && styles.disabledRow,
            pressed && !isControlsDisabled && styles.pressed,
          ]}
          testID="notification-capture-master-toggle"
        >
          <View style={styles.toggleCopy}>
            <Text style={styles.toggleTitle}>Đọc thông báo chi tiêu (Opt-in)</Text>
            <Text style={styles.toggleSubtitle}>
              Nội dung thông báo thô chỉ xử lý trên thiết bị, không rời khỏi điện thoại.
            </Text>
          </View>
          <View
            style={[
              styles.switchPill,
              enabled ? styles.switchPillOn : styles.switchPillOff,
            ]}
          >
            <Text
              style={[
                styles.switchPillText,
                { color: enabled ? palette.onPrimary : undefined },
                !enabled && styles.switchTextOff,
              ]}
            >
              {enabled ? 'Đang bật' : 'Đang tắt'}
            </Text>
          </View>
        </Pressable>

        {/* Live Permission Status */}
        <View style={styles.statusGroup}>
          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>Quyền truy cập thông báo</Text>
            <Text
              style={[
                styles.statusValue,
                notificationAccessGranted ? styles.statusGranted : styles.statusPending,
              ]}
              testID="notification-access-status"
            >
              {getPermissionStatusLabel(notificationAccessGranted)}
            </Text>
          </View>

          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>Quyền hiển thị thông báo (POST_NOTIFICATIONS)</Text>
            <Text
              style={[
                styles.statusValue,
                postNotificationsStatus === 'granted'
                  ? styles.statusGranted
                  : styles.statusPending,
              ]}
              testID="post-notifications-status"
            >
              {getPermissionStatusLabel(postNotificationsStatus)}
            </Text>
          </View>

          {postNotificationsStatus === 'denied' ? (
            <Button
              title="Cấp quyền hiển thị thông báo"
              size="sm"
              variant="outline"
              disabled={isControlsDisabled || isBusy}
              onPress={() => void handleRequestPostNotifications()}
              testID="request-post-notifications-button"
            />
          ) : null}
        </View>

        {/* Android 13-15 Setup Guidance */}
        <View style={styles.guidanceBox} testID="restricted-settings-guidance">
          <Text style={styles.guidanceTitle}>Android 13–15: Cài đặt bị hạn chế</Text>
          <Text style={styles.guidanceText}>
            Nếu công tắc bị mờ khi cấp quyền: mở Cài đặt → Ứng dụng → CARENTA → biểu tượng ⋮ ở góc
            trên → chọn “Cho phép cài đặt bị hạn chế”, sau đó quay lại bật Quyền truy cập thông báo.
          </Text>
        </View>

        <View style={styles.guidanceBox} testID="battery-optimization-guidance">
          <Text style={styles.guidanceTitle}>Tối ưu pin theo hãng (Xiaomi, Samsung, OPPO, Vivo)</Text>
          <Text style={styles.guidanceText}>
            Đặt mức pin của CARENTA thành “Không hạn chế” (Unrestricted) và bật Tự khởi chạy
            (Auto-start) để hệ điều hành không ngắt dịch vụ đọc thông báo khi chạy nền.
          </Text>
        </View>

        {/* 24-hour on-device Capture Draft tray */}
        {isModuleAvailable ? (
          <NotificationCaptureTray
            drafts={trayDrafts}
            isLoading={isLoadingTray}
            isConfirmDisabled={isControlsDisabled}
            onDraftRemoved={handleDraftRemoved}
          />
        ) : null}

        {/* Per-app toggles for all 7 v1 sources */}
        <View style={styles.sourcesSection}>
          <Text style={styles.sourcesTitle}>Ứng dụng được phép đọc (7 nguồn v1)</Text>
          {NOTIFICATION_CAPTURE_SOURCES.map((source) => {
            const isChecked = enabledPackages.includes(source.packageName);
            return (
              <Pressable
                key={source.id}
                accessibilityRole="switch"
                accessibilityLabel={`Đọc thông báo từ ${source.displayName}`}
                accessibilityState={{ checked: isChecked, disabled: isControlsDisabled }}
                disabled={isControlsDisabled}
                onPress={() => void handleToggleSource(source.packageName)}
                style={({ pressed }) => [
                  styles.sourceRow,
                  isControlsDisabled && styles.disabledRow,
                  pressed && !isControlsDisabled && styles.pressed,
                ]}
                testID={`notification-source-toggle-${source.id}`}
              >
                <View style={styles.toggleCopy}>
                  <Text style={styles.sourceName}>{source.displayName}</Text>
                  <Text style={styles.sourcePackage}>{source.packageName}</Text>
                </View>
                <View
                  style={[
                    styles.switchPill,
                    isChecked ? styles.switchPillOn : styles.switchPillOff,
                  ]}
                >
                  <Text
                    style={[
                      styles.switchPillText,
                      { color: isChecked ? palette.onPrimary : undefined },
                      !isChecked && styles.switchTextOff,
                    ]}
                  >
                    {isChecked ? 'Bật' : 'Tắt'}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </Card>

      {/* Google Play Prominent Disclosure Modal */}
      <Modal
        visible={isDisclosureVisible}
        transparent
        animationType="fade"
        onRequestClose={handleDeclineDisclosure}
        testID="notification-capture-disclosure-modal"
      >
        <SafeAreaView style={styles.modalOverlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Đóng thông báo quyền riêng tư"
            onPress={handleDeclineDisclosure}
            style={StyleSheet.absoluteFill}
          />
          <View accessibilityViewIsModal style={[styles.modalCard, shadows.lg]}>
            <Text accessibilityRole="header" style={styles.modalTitle}>
              Công bố quyền truy cập thông báo
            </Text>
            <Text style={styles.modalBody}>
              CARENTA chỉ đọc thông báo chi tiền từ 7 ứng dụng ngân hàng & ví điện tử bạn bật (MoMo,
              Vietcombank, Techcombank, MB Bank, BIDV, VPBank, ACB). Các thông báo khác như OTP,
              quảng cáo, đăng nhập hay tiền vào sẽ bị bỏ qua.
            </Text>
            <View style={styles.modalBulletBox}>
              <Text style={styles.modalBullet}>
                • Nội dung thông báo thô được phân tích chỉ ở trên thiết bị và không bao giờ rời
                khỏi điện thoại của bạn.
              </Text>
              <Text style={styles.modalBullet}>
                • Dữ liệu giao dịch chỉ được gửi lên CARENTA sau khi bạn xác nhận (nhấn “Xác nhận”
                hoặc lưu bản nháp).
              </Text>
              <Text style={styles.modalBullet}>
                • Bạn có thể tắt quyền bất cứ lúc nào trong Cài đặt Android; đăng xuất sẽ xóa toàn
                bộ bản nháp trên thiết bị.
              </Text>
            </View>
            <View style={styles.modalActions}>
              <Button
                title="Đồng ý & mở cài đặt"
                onPress={() => void handleAcceptDisclosure()}
                testID="notification-capture-disclosure-accept"
              />
              <Button
                title="Để sau"
                variant="outline"
                onPress={handleDeclineDisclosure}
                testID="notification-capture-disclosure-decline"
              />
            </View>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: {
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
    noticeBox: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      gap: spacing.xs,
    },
    noticeTitle: {
      ...type.bodyBold,
      color: colors.text,
      flexShrink: 1,
    },
    noticeText: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    warningBox: {
      backgroundColor: colors.warningLight,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.warningBorder,
      padding: spacing.md,
      gap: spacing.xs,
    },
    warningTitle: {
      ...type.bodyBold,
      color: colors.warningText,
      flexShrink: 1,
    },
    warningText: {
      ...type.caption,
      color: colors.warningText,
      flexShrink: 1,
    },
    errorText: {
      ...type.caption,
      color: colors.danger,
      flexShrink: 1,
    },
    toggleRow: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
    },
    sourceRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    disabledRow: {
      opacity: 0.55,
    },
    pressed: {
      opacity: 0.85,
    },
    toggleCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    toggleTitle: {
      ...type.bodyBold,
      color: colors.text,
      flexShrink: 1,
    },
    toggleSubtitle: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    sourceName: {
      ...type.bodyBold,
      color: colors.text,
      flexShrink: 1,
    },
    sourcePackage: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    switchPill: {
      paddingHorizontal: spacing.sm + 2,
      paddingVertical: spacing.xs,
      borderRadius: radius.full,
      flexShrink: 0,
    },
    switchPillOn: {
      backgroundColor: colors.primary,
    },
    switchPillOff: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    switchPillText: {
      ...type.captionBold,
    },
    switchTextOff: {
      color: colors.muted,
    },
    statusGroup: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      gap: spacing.sm,
    },
    statusRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.xs,
    },
    statusLabel: {
      ...type.caption,
      color: colors.text,
      flex: 1,
      minWidth: 140,
      flexShrink: 1,
    },
    statusValue: {
      ...type.captionBold,
      flexShrink: 0,
    },
    statusGranted: {
      color: colors.primary,
    },
    statusPending: {
      color: colors.muted,
    },
    guidanceBox: {
      backgroundColor: colors.infoSoft,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      gap: spacing.xs,
    },
    guidanceTitle: {
      ...type.captionBold,
      color: colors.text,
      flexShrink: 1,
    },
    guidanceText: {
      ...type.caption,
      color: colors.muted,
      flexShrink: 1,
    },
    sourcesSection: {
      gap: spacing.xs,
      marginTop: spacing.xs,
    },
    sourcesTitle: {
      ...type.bodyBold,
      color: colors.text,
      flexShrink: 1,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: colors.overlayBackdropDark,
      justifyContent: 'center',
      padding: spacing.lg,
    },
    modalCard: {
      backgroundColor: colors.surface,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.lg,
      gap: spacing.md,
    },
    modalTitle: {
      ...type.heading,
      fontWeight: '700',
      color: colors.text,
    },
    modalBody: {
      ...type.body,
      color: colors.text,
    },
    modalBulletBox: {
      backgroundColor: colors.surfaceSubtle,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.xs,
    },
    modalBullet: {
      ...type.caption,
      color: colors.muted,
    },
    modalActions: {
      gap: spacing.sm,
    },
  });
