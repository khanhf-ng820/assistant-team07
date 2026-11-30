import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { AppState, AppStateStatus, Pressable, StyleSheet, Text } from 'react-native';
import { PermissionAdapters, RawPermissionResponse } from '../src/capture/permissions';
import { CaptureChooser } from '../src/components/CaptureChooser';
import { PermissionPromptModal } from '../src/components/capture/PermissionPromptModal';
import { ReceiptCameraShellModal } from '../src/components/capture/ReceiptCameraShellModal';
import { VoiceRecorderShellModal } from '../src/components/capture/VoiceRecorderShellModal';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { CaptureProvider, useCapture } from '../src/context/CaptureContext';
import { LedgerProvider } from '../src/context/LedgerContext';
import { colors } from '../src/theme';

function CaptureHarness({
  adapters,
  onOcrGranted,
  onVoiceGranted,
}: {
  adapters?: PermissionAdapters;
  onOcrGranted?: () => void;
  onVoiceGranted?: () => void;
}) {
  const [chooserVisible, setChooserVisible] = React.useState(false);

  return (
    <LedgerProvider>
      <CaptureProvider
        permissionAdapters={adapters}
        onOcrGranted={onOcrGranted}
        onVoiceGranted={onVoiceGranted}
      >
        <HarnessControls onOpenChooser={() => setChooserVisible(true)} />
        <CaptureChooser
          visible={chooserVisible}
          onClose={() => setChooserVisible(false)}
        />
        <PermissionPromptModal />
        <ReceiptCameraShellModal />
        <VoiceRecorderShellModal />
        <ManualEntryModal />
      </CaptureProvider>
    </LedgerProvider>
  );
}

function HarnessControls({ onOpenChooser }: { onOpenChooser: () => void }) {
  const { captureFlow, startCapture, retryPermission } = useCapture();
  return (
    <>
      <Text testID="capture-flow-state">{captureFlow}</Text>
      <Pressable testID="open-chooser" onPress={onOpenChooser}>
        <Text>Open</Text>
      </Pressable>
      <Pressable testID="trigger-voice-directly" onPress={() => void startCapture('voice')}>
        <Text>Voice</Text>
      </Pressable>
      <Pressable testID="trigger-retry-directly" onPress={() => void retryPermission()}>
        <Text>Retry</Text>
      </Pressable>
    </>
  );
}

describe('Phase 2 capture flow & hardware permissions', () => {
  it('launches receipt camera shell when camera permission is granted and keeps camera open if optional gallery prompt is dismissed', async () => {
    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'undetermined', granted: false }),
      requestCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMediaLibrary: jest.fn().mockResolvedValue({ status: 'undetermined', granted: false }),
      requestMediaLibrary: jest
        .fn()
        .mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true }),
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
    });
    expect(screen.getByText('Camera đã sẵn sàng')).toBeTruthy();

    // Tapping gallery picker with denied media_library permission opens PermissionPromptModal
    await fireEvent.press(screen.getByTestId('ocr-pick-gallery-button'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('permission_prompt');
    });
    expect(screen.getByText('Cần quyền truy cập Thư viện ảnh')).toBeTruthy();

    // Dismissing gallery prompt returns user cleanly to the camera viewfinder
    await fireEvent.press(screen.getByTestId('permission-close-button'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
  });

  it('handles denied permission with retry recovery and guards against concurrent retry taps', async () => {
    let resolveSecondAttempt!: (value: RawPermissionResponse) => void;
    const secondAttemptPromise = new Promise<RawPermissionResponse>((resolve) => {
      resolveSecondAttempt = resolve;
    });

    const requestCamera = jest
      .fn()
      .mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: true })
      .mockReturnValueOnce(secondAttemptPromise);

    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'undetermined', granted: false }),
      requestCamera,
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));

    await waitFor(() => {
      expect(screen.getByTestId('permission-retry-button')).toBeTruthy();
    });

    // Pressing retry enters requesting_permission and blocks any concurrent retry invocation
    await fireEvent.press(screen.getByTestId('permission-retry-button'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('requesting_permission');
    await fireEvent.press(screen.getByTestId('trigger-retry-directly'));
    expect(requestCamera).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecondAttempt({ status: 'granted', granted: true, canAskAgain: true });
    });

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
    });
  });

  it('handles permanently blocked microphone permission with OS settings auto-resume and manual fallback', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateHandler = listener;
        return { remove: jest.fn() };
      });

    const getMicrophone = jest
      .fn()
      .mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false })
      .mockResolvedValueOnce({ status: 'granted', granted: true, canAskAgain: true });

    const openSettings = jest.fn();
    const adapters: PermissionAdapters = {
      getMicrophone,
      openSettings,
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-voice'));

    await waitFor(() => {
      expect(screen.getByTestId('permission-open-settings-button')).toBeTruthy();
    });
    expect(screen.queryByTestId('permission-retry-button')).toBeNull();

    await fireEvent.press(screen.getByTestId('permission-open-settings-button'));
    expect(openSettings).toHaveBeenCalledTimes(1);

    // Simulating returning from OS settings after user enables Microphone permission
    await act(async () => {
      appStateHandler?.('active');
    });

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('recording');
    });

    // Manual fallback from voice shell enters manual_entry and opens ManualEntryModal cleanly
    await fireEvent.press(screen.getByTestId('voice-fallback-manual-button'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('manual_entry');
    expect(screen.getByText('Thêm khoản chi')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('manual-entry-back'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('idle');
    });

    addEventListenerSpy.mockRestore();
  });

  it('prevents launching a second capture flow while one session is active', async () => {
    const requestMicrophone = jest.fn();
    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMicrophone: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      requestMicrophone,
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
    });

    // Attempt to start voice flow while camera_preview is active
    await fireEvent.press(screen.getByTestId('trigger-voice-directly'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
    expect(adapters.getMicrophone).not.toHaveBeenCalled();
    expect(requestMicrophone).not.toHaveBeenCalled();
  });

  it('opens voice recorder shell when microphone permission is granted and cancels cleanly', async () => {
    const adapters: PermissionAdapters = {
      getMicrophone: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-voice'));

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('recording');
    });
    expect(screen.getByText('Micro đã sẵn sàng')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-shell-cancel'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('idle');
  });

  it('hands off directly to external OCR/Voice screen callbacks when granted without opening shell modals', async () => {
    const onOcrGranted = jest.fn();
    const onVoiceGranted = jest.fn();
    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMicrophone: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
    };

    await render(
      <CaptureHarness
        adapters={adapters}
        onOcrGranted={onOcrGranted}
        onVoiceGranted={onVoiceGranted}
      />
    );
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));

    await waitFor(() => {
      expect(onOcrGranted).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('idle');
    expect(screen.queryByText('Camera đã sẵn sàng')).toBeNull();

    await fireEvent.press(screen.getByTestId('trigger-voice-directly'));
    await waitFor(() => {
      expect(onVoiceGranted).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('idle');
    expect(screen.queryByText('Micro đã sẵn sàng')).toBeNull();
  });

  it('tracks manual_entry state via CaptureChooser and resets to idle on close', async () => {
    await render(<CaptureHarness />);

    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-manual'));

    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('manual_entry');
    expect(screen.getByText('Thêm khoản chi')).toBeVisible();

    await fireEvent.press(screen.getByTestId('manual-entry-back'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('idle');
    });
  });

  it('invalidates in-flight gallery AppState recheck when dismissing permission prompt', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateHandler = listener;
        return { remove: jest.fn() };
      });

    let resolvePendingRecheck!: (value: RawPermissionResponse) => void;
    const pendingRecheckPromise = new Promise<RawPermissionResponse>((resolve) => {
      resolvePendingRecheck = resolve;
    });

    const getMediaLibrary = jest
      .fn()
      .mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false })
      .mockReturnValueOnce(pendingRecheckPromise);

    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMediaLibrary,
      openSettings: jest.fn(),
    };

    await render(<CaptureHarness adapters={adapters} />);
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));

    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');
    });

    // Gallery denied permanently -> opens permission prompt
    await fireEvent.press(screen.getByTestId('ocr-pick-gallery-button'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('permission_prompt');
    });

    // User opens Settings and returns to foreground -> recheck is now in-flight
    await fireEvent.press(screen.getByTestId('permission-open-settings-button'));
    await act(async () => {
      appStateHandler?.('active');
    });
    expect(getMediaLibrary).toHaveBeenCalledTimes(2);

    // User closes gallery prompt while recheck is pending -> returns to camera_preview
    await fireEvent.press(screen.getByTestId('permission-close-button'));
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');

    // Stale denied recheck resolves -> must NOT reopen permission_prompt
    await act(async () => {
      resolvePendingRecheck({ status: 'denied', granted: false, canAskAgain: false });
    });
    expect(screen.getByTestId('capture-flow-state')).toHaveTextContent('camera_preview');

    addEventListenerSpy.mockRestore();
  });

  it('does not invoke onOcrGranted when media_library permission is granted', async () => {
    const onOcrGranted = jest.fn();
    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMediaLibrary: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
    };

    function GalleryHarness() {
      const { requestGalleryPermission } = useCapture();
      return (
        <Pressable testID="grant-gallery" onPress={() => void requestGalleryPermission()}>
          <Text>Gallery</Text>
        </Pressable>
      );
    }

    await render(
      <LedgerProvider>
        <CaptureProvider permissionAdapters={adapters} onOcrGranted={onOcrGranted}>
          <GalleryHarness />
        </CaptureProvider>
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('grant-gallery'));
    await waitFor(() => {
      expect(adapters.getMediaLibrary).toHaveBeenCalledTimes(1);
    });
    expect(onOcrGranted).not.toHaveBeenCalled();
  });

  it('sets accessibilityViewIsModal and meets WCAG 2.1 AA contrast across capture modals', async () => {
    const hexToRgb = (hex: string): [number, number, number] => {
      const clean = hex.replace('#', '');
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    };
    const getLuminance = (r: number, g: number, b: number): number => {
      const [rs, gs, bs] = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
    };
    const contrast = (fg: string, bg: string): number => {
      const l1 = getLuminance(...hexToRgb(fg));
      const l2 = getLuminance(...hexToRgb(bg));
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const adapters: PermissionAdapters = {
      getCamera: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
      getMicrophone: jest
        .fn()
        .mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false })
        .mockResolvedValueOnce({ status: 'granted', granted: true }),
    };

    await render(<CaptureHarness adapters={adapters} />);

    // 1. PermissionPromptModal (denied/blocked status pill contrast >= 4.5:1 + modal semantics)
    await fireEvent.press(screen.getByTestId('trigger-voice-directly'));
    await waitFor(() => {
      expect(screen.getByTestId('permission-prompt-card')).toBeTruthy();
    });
    expect(screen.getByTestId('permission-prompt-card').props.accessibilityViewIsModal).toBe(true);
    const pillTextStyle = StyleSheet.flatten(screen.getByText('Đã tắt trong Cài đặt').props.style);
    expect(contrast(pillTextStyle.color, colors.dangerSoft)).toBeGreaterThanOrEqual(4.5);

    await fireEvent.press(screen.getByTestId('permission-close-button'));

    // 2. VoiceRecorderShellModal (cancel button contrast >= 4.5:1 + modal semantics)
    await fireEvent.press(screen.getByTestId('trigger-voice-directly'));
    await waitFor(() => {
      expect(screen.getByTestId('voice-recorder-overlay')).toBeTruthy();
    });
    expect(screen.getByTestId('voice-recorder-overlay').props.accessibilityViewIsModal).toBe(true);
    const cancelTextStyle = StyleSheet.flatten(screen.getByText('Hủy').props.style);
    expect(contrast(cancelTextStyle.color, colors.dangerSoft)).toBeGreaterThanOrEqual(4.5);
    await fireEvent.press(screen.getByTestId('voice-shell-cancel'));

    // 3. ReceiptCameraShellModal (modal semantics)
    await fireEvent.press(screen.getByTestId('open-chooser'));
    await fireEvent.press(screen.getByTestId('capture-option-ocr'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-camera-overlay')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-camera-overlay').props.accessibilityViewIsModal).toBe(true);
  });
});
