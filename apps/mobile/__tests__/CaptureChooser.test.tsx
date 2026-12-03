import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import { CaptureChooser, type CaptureChooserProps } from '../src/components/CaptureChooser';
import { selectCaptureChooserOption } from './helpers/captureChooser';

async function reopenChooser(
  rerender: (element: React.ReactElement) => Promise<void>,
  props: Omit<CaptureChooserProps, 'visible'>
) {
  await rerender(<CaptureChooser {...props} visible={false} />);
  await rerender(<CaptureChooser {...props} visible />);
}

describe('CaptureChooser', () => {
  it('handles the native Back request without selecting a capture method', async () => {
    const onClose = jest.fn();
    await render(<CaptureChooser visible onClose={onClose} />);
    await fireEvent(screen.getByTestId('capture-modal'), 'requestClose');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismisses when tapping backdrop scrim', async () => {
    const onClose = jest.fn();
    await render(<CaptureChooser visible onClose={onClose} />);
    await fireEvent.press(screen.getByTestId('capture-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('enables all three capture options and routes callbacks cleanly', async () => {
    const onClose = jest.fn();
    const onSelectManual = jest.fn();
    const onSelectOcr = jest.fn();
    const onSelectVoice = jest.fn();

    const props = { onClose, onSelectManual, onSelectOcr, onSelectVoice };
    const { rerender } = await render(<CaptureChooser visible {...props} />);

    const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
    const ocrBtn = screen.getByRole('button', { name: 'Quét hóa đơn' });
    const voiceBtn = screen.getByRole('button', { name: 'Ghi âm' });

    expect(manualBtn).toBeEnabled();
    expect(ocrBtn).toBeEnabled();
    expect(voiceBtn).toBeEnabled();

    let captureModal = screen.getByTestId('capture-modal');
    await fireEvent.press(ocrBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectOcr).not.toHaveBeenCalled();
    await act(async () => {
      captureModal.props.onDismiss?.();
    });
    expect(onSelectOcr).toHaveBeenCalledTimes(1);

    await reopenChooser(rerender, props);
    captureModal = screen.getByTestId('capture-modal');
    await fireEvent.press(screen.getByRole('button', { name: 'Ghi âm' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSelectVoice).not.toHaveBeenCalled();
    await act(async () => {
      captureModal.props.onDismiss?.();
    });
    expect(onSelectVoice).toHaveBeenCalledTimes(1);

    await reopenChooser(rerender, props);
    captureModal = screen.getByTestId('capture-modal');
    await fireEvent.press(screen.getByRole('button', { name: 'Nhập thủ công' }));
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSelectManual).not.toHaveBeenCalled();
    await act(async () => {
      captureModal.props.onDismiss?.();
    });
    expect(onSelectManual).toHaveBeenCalledTimes(1);
  });

  it('invokes both method-specific handler and onSelectMethod observer without early return', async () => {
    const onClose = jest.fn();
    const onSelectManual = jest.fn();
    const onSelectOcr = jest.fn();
    const onSelectVoice = jest.fn();
    const onSelectMethod = jest.fn();

    const props = {
      onClose,
      onSelectManual,
      onSelectOcr,
      onSelectVoice,
      onSelectMethod,
    };
    const { rerender } = await render(<CaptureChooser visible {...props} />);

    await selectCaptureChooserOption(screen.getByRole('button', { name: 'Nhập thủ công' }));
    await reopenChooser(rerender, props);
    await selectCaptureChooserOption(screen.getByRole('button', { name: 'Quét hóa đơn' }));
    await reopenChooser(rerender, props);
    await selectCaptureChooserOption(screen.getByRole('button', { name: 'Ghi âm' }));

    expect(onSelectManual).toHaveBeenCalledTimes(1);
    expect(onSelectOcr).toHaveBeenCalledTimes(1);
    expect(onSelectVoice).toHaveBeenCalledTimes(1);
    expect(onSelectMethod.mock.calls).toEqual([['manual'], ['ocr'], ['voice']]);
  });

  it('runs animated exit transition on close and hides immediately when reduceMotion is enabled', async () => {
    jest.useFakeTimers();
    const reduceMotionSpy = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);

    try {
      const { rerender } = await render(<CaptureChooser visible onClose={jest.fn()} />);
      expect(screen.getByTestId('capture-overlay').props.accessibilityViewIsModal).toBe(true);

      await rerender(<CaptureChooser visible={false} onClose={jest.fn()} />);

      // Flush async isReduceMotionEnabled check, then advance 150ms exit transition
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        jest.advanceTimersByTime(160);
      });
      expect(screen.queryByText('Chọn cách ghi giao dịch')).toBeNull();

      // With reduce motion enabled, exit completes immediately
      reduceMotionSpy.mockResolvedValue(true);
      await rerender(<CaptureChooser visible onClose={jest.fn()} />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText('Chọn cách ghi giao dịch')).toBeTruthy();

      await rerender(<CaptureChooser visible={false} onClose={jest.fn()} />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.queryByText('Chọn cách ghi giao dịch')).toBeNull();
    } finally {
      reduceMotionSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('dispatches immediately on non-iOS platforms and guards against double-taps', async () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const onClose = jest.fn();
    const onSelectManual = jest.fn();

    try {
      await render(<CaptureChooser visible onClose={onClose} onSelectManual={onSelectManual} />);

      const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
      await fireEvent.press(manualBtn);
      await fireEvent.press(manualBtn);

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onSelectManual).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    }
  });

  it('guards against rapid double-taps and duplicate onDismiss on iOS', async () => {
    const onClose = jest.fn();
    const onSelectManual = jest.fn();

    await render(<CaptureChooser visible onClose={onClose} onSelectManual={onSelectManual} />);

    const captureModal = screen.getByTestId('capture-modal');
    const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
    await fireEvent.press(manualBtn);
    await fireEvent.press(manualBtn);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectManual).not.toHaveBeenCalled();

    await act(async () => {
      captureModal.props.onDismiss?.();
      captureModal.props.onDismiss?.();
    });

    expect(onSelectManual).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch any method when onDismiss fires after closing without selection', async () => {
    const onClose = jest.fn();
    const onSelectManual = jest.fn();
    const onSelectOcr = jest.fn();
    const onSelectVoice = jest.fn();
    const onSelectMethod = jest.fn();

    await render(
      <CaptureChooser
        visible
        onClose={onClose}
        onSelectManual={onSelectManual}
        onSelectOcr={onSelectOcr}
        onSelectVoice={onSelectVoice}
        onSelectMethod={onSelectMethod}
      />
    );

    const captureModal = screen.getByTestId('capture-modal');
    await fireEvent.press(screen.getByRole('button', { name: 'Đóng lựa chọn' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      captureModal.props.onDismiss?.();
    });

    expect(onSelectManual).not.toHaveBeenCalled();
    expect(onSelectOcr).not.toHaveBeenCalled();
    expect(onSelectVoice).not.toHaveBeenCalled();
    expect(onSelectMethod).not.toHaveBeenCalled();
  });
});
