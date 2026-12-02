import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { CaptureChooser } from '../src/components/CaptureChooser';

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

    await render(
      <CaptureChooser
        visible
        onClose={onClose}
        onSelectManual={onSelectManual}
        onSelectOcr={onSelectOcr}
        onSelectVoice={onSelectVoice}
      />
    );

    const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
    const ocrBtn = screen.getByRole('button', { name: 'Quét hóa đơn' });
    const voiceBtn = screen.getByRole('button', { name: 'Ghi âm' });

    expect(manualBtn).toBeEnabled();
    expect(ocrBtn).toBeEnabled();
    expect(voiceBtn).toBeEnabled();

    await fireEvent.press(ocrBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectOcr).toHaveBeenCalledTimes(1);

    await fireEvent.press(voiceBtn);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSelectVoice).toHaveBeenCalledTimes(1);

    await fireEvent.press(manualBtn);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSelectManual).toHaveBeenCalledTimes(1);
  });

  it('invokes both method-specific handler and onSelectMethod observer without early return', async () => {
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

    await fireEvent.press(screen.getByRole('button', { name: 'Nhập thủ công' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Quét hóa đơn' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Ghi âm' }));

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
});
