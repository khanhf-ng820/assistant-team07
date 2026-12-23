import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CaptureMethod, useOptionalCapture } from '../context/CaptureContext';
import { useOptionalLedger } from '../context/LedgerContext';
import { useOptionalVoiceCapture } from '../context/VoiceCaptureContext';
import { radius, shadows, spacing, typography } from '../theme';
import { useComponentColors, useThemedStyles } from '../context/ThemeContext';
import { AppIcon, type AppIconName } from './AppIcon';

export type CaptureMethodId = CaptureMethod;

export interface CaptureChooserProps {
  visible: boolean;
  onClose: () => void;
  onManualSelect?: () => void;
  onSelectManual?: () => void;
  onSelectOcr?: () => void;
  onReceiptSelect?: () => void;
  onSelectVoice?: () => void;
  /**
   * Observer/telemetry callback fired when any capture method is tapped.
   * Runs alongside the active method handler (`onSelectManual` / `onSelectOcr` / `onSelectVoice`
   * or `CaptureContext.startCapture`).
   */
  onSelectMethod?: (method: CaptureMethodId) => void;
}

interface ActionOption {
  id: CaptureMethodId;
  method: string;
  icon: AppIconName;
  description: string;
}

const ACTION_OPTIONS: ActionOption[] = [
  { id: 'manual', method: 'Nhập thủ công', icon: 'edit', description: 'Ghi khoản thu hoặc khoản chi' },
  { id: 'ocr', method: 'Quét hóa đơn', icon: 'scan', description: 'Chụp hoặc tải ảnh hóa đơn' },
  { id: 'voice', method: 'Ghi âm', icon: 'mic', description: 'Nói khoản thu, khoản chi hoặc lịch chi' },
];

export function CaptureChooser({
  visible,
  onClose,
  onManualSelect,
  onSelectManual,
  onSelectOcr,
  onReceiptSelect,
  onSelectVoice,
  onSelectMethod,
}: CaptureChooserProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const capture = useOptionalCapture();
  const ledger = useOptionalLedger();
  const voiceCapture = useOptionalVoiceCapture();
  const startCaptureFromContext = capture?.startCapture;
  const openManualFromLedger = ledger?.openManualEntry;

  const [rendered, setRendered] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setRendered(true);
    }
  }

  const fadeAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const slideAnim = useRef(new Animated.Value(visible ? 0 : 20)).current;
  const reduceMotionRef = useRef(false);
  const pendingMethodRef = useRef<CaptureMethodId | null>(null);
  const selectionLockedRef = useRef(false);

  useEffect(() => {
    return () => {
      pendingMethodRef.current = null;
      selectionLockedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (visible) {
      pendingMethodRef.current = null;
      selectionLockedRef.current = false;
    }
  }, [visible]);

  useEffect(() => {
    let cancelled = false;
    let runningAnimation: Animated.CompositeAnimation | null = null;

    if (visible) {
      const startEntrance = async () => {
        let reduceMotion = false;
        try {
          reduceMotion = await AccessibilityInfo.isReduceMotionEnabled();
        } catch {
          reduceMotion = false;
        }
        reduceMotionRef.current = reduceMotion;

        if (cancelled) return;

        if (reduceMotion) {
          fadeAnim.setValue(1);
          slideAnim.setValue(0);
          return;
        }

        fadeAnim.setValue(0);
        slideAnim.setValue(20);
        runningAnimation = Animated.parallel([
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(slideAnim, {
            toValue: 0,
            duration: 200,
            useNativeDriver: true,
          }),
        ]);
        runningAnimation.start();
      };

      void startEntrance();

      return () => {
        cancelled = true;
        runningAnimation?.stop();
      };
    }

    if (!rendered) {
      return;
    }

    const startExit = async () => {
      let reduceMotion = reduceMotionRef.current;
      try {
        reduceMotion = await AccessibilityInfo.isReduceMotionEnabled();
      } catch {
        // Keep cached reduceMotion flag
      }
      reduceMotionRef.current = reduceMotion;

      if (cancelled) return;

      if (reduceMotion) {
        fadeAnim.setValue(0);
        slideAnim.setValue(20);
        setRendered(false);
        return;
      }

      runningAnimation = Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 150,
          useNativeDriver: true,
        }),
        Animated.timing(slideAnim, {
          toValue: 20,
          duration: 150,
          useNativeDriver: true,
        }),
      ]);
      runningAnimation.start(({ finished }) => {
        if (!cancelled && finished) {
          setRendered(false);
        }
      });
    };

    void startExit();

    return () => {
      cancelled = true;
      runningAnimation?.stop();
    };
  }, [fadeAnim, rendered, slideAnim, visible]);

  const dispatchMethod = (method: CaptureMethodId) => {
    if (method === 'manual') {
      const manualCallback = onSelectManual ?? onManualSelect;
      if (manualCallback) {
        manualCallback();
      } else if (startCaptureFromContext) {
        void startCaptureFromContext('manual');
      } else if (openManualFromLedger) {
        openManualFromLedger();
      }
    } else if (method === 'ocr') {
      const ocrCallback = onSelectOcr ?? onReceiptSelect;
      if (ocrCallback) {
        ocrCallback();
      } else if (startCaptureFromContext) {
        void startCaptureFromContext('ocr');
      }
    } else {
      if (onSelectVoice) {
        onSelectVoice();
      } else if (startCaptureFromContext) {
        void startCaptureFromContext('voice');
      } else {
        voiceCapture?.openVoiceCapture();
      }
    }

    // Always notify method selection observer if registered
    onSelectMethod?.(method);
  };

  const handleSelect = (method: CaptureMethodId) => {
    if (selectionLockedRef.current) return;
    selectionLockedRef.current = true;

    fadeAnim.setValue(0);
    slideAnim.setValue(20);
    setRendered(false);
    onClose();

    if (Platform.OS === 'ios') {
      // Wait for iOS UIKit Modal dismissal before presenting a follow-up Modal
      pendingMethodRef.current = method;
      return;
    }

    dispatchMethod(method);
  };

  const handleModalDismiss = () => {
    const pending = pendingMethodRef.current;
    if (!pending) return;
    pendingMethodRef.current = null;
    dispatchMethod(pending);
  };

  return (
    <Modal
      testID="capture-modal"
      visible={rendered}
      transparent
      animationType="none"
      onRequestClose={onClose}
      onDismiss={handleModalDismiss}
    >
      <Animated.View style={[styles.backdropContainer, { opacity: fadeAnim }]}>
        <SafeAreaView
          accessibilityViewIsModal
          testID="capture-overlay"
          style={styles.overlay}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Backdrop dismiss sits inside ScrollView content so touches outside the sheet are not intercepted */}
            <Pressable
              testID="capture-backdrop"
              accessibilityRole="button"
              accessibilityLabel="Đóng lớp phủ"
              style={StyleSheet.absoluteFill}
              onPress={onClose}
            />

            <Animated.View
              testID="capture-sheet"
              onStartShouldSetResponder={() => true}
              style={[
                styles.sheet,
                shadows.lg,
                { transform: [{ translateY: slideAnim }] },
              ]}
            >
              <View style={styles.header}>
                <Text accessibilityRole="header" style={styles.heading}>
                  Chọn cách ghi giao dịch
                </Text>
                <Text style={styles.body}>Ghi tiền vào hoặc tiền ra.</Text>
              </View>

              <View style={styles.optionsList}>
                {ACTION_OPTIONS.map(({ id, method, icon, description }) => (
                  <Pressable
                    key={id}
                    testID={`capture-option-${id}`}
                    accessibilityRole="button"
                    accessibilityLabel={method}
                    accessibilityState={{ disabled: false }}
                    style={({ pressed }) => [
                      styles.option,
                      styles.optionEnabled,
                      pressed && styles.pressed,
                    ]}
                    onPress={() => handleSelect(id)}
                  >
                    <View style={styles.iconCircle}>
                      <AppIcon name={icon} color={colors.primary} size={24} />
                    </View>
                    <View style={styles.optionContent}>
                      <Text style={styles.methodTitle}>{method}</Text>
                      <Text style={styles.optionDescription}>{description}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>

              <Pressable
                testID="capture-close-button"
                accessibilityRole="button"
                accessibilityLabel="Đóng lựa chọn"
                onPress={onClose}
                style={styles.closeButton}
              >
                <AppIcon name="close" color={colors.background} size={24} />
              </Pressable>
            </Animated.View>
          </ScrollView>
        </SafeAreaView>
      </Animated.View>
    </Modal>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  backdropContainer: {
    flex: 1,
    backgroundColor: colors.overlay,
    // Platform web blur backdrop filter; native platforms use translucent dimmed scrim colors.overlay
    ...Platform.select({
      web: {
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
      },
    }),
  },
  overlay: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  sheet: {
    width: '90%',
    maxWidth: 340,
    gap: spacing.md,
    // Puts the close button exactly over the tab bar's plus button: tab row (48) and its gap (8).
    paddingBottom: 48 + spacing.sm,
  },
  header: {
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  heading: {
    ...typography.bodyBold,
    color: colors.text,
    textAlign: 'center',
  },
  body: { ...typography.caption, color: colors.muted, textAlign: 'center', marginTop: 2 },
  optionsList: {
    gap: spacing.sm,
  },
  option: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.sm,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    backgroundColor: colors.background,
  },
  optionEnabled: {
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionContent: {
    flex: 1,
  },
  methodTitle: {
    ...typography.bodyBold,
    color: colors.text,
  },
  optionDescription: {
    ...typography.caption,
    color: colors.muted,
    marginTop: 2,
  },
  closeButton: {
    marginTop: spacing.sm,
    alignSelf: 'center',
    height: 52,
    width: 52,
    minHeight: 48,
    minWidth: 48,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  pressed: {
    opacity: 0.85,
  },
});

export default CaptureChooser;
