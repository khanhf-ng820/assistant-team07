import React from 'react';
import { Linking, Text } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { selectCaptureChooserOption } from './helpers/captureChooser';
import { CaptureChooser } from '../src/components/CaptureChooser';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { VoiceDraftReviewSheet } from '../src/components/voice/VoiceDraftReviewSheet';
import { VoiceCaptureProvider, useVoiceCapture } from '../src/context/VoiceCaptureContext';
import type {
  VoicePermissionResult,
  VoiceRecorderAdapter,
  VoiceRecordingResult,
} from '../src/voice/voiceRecorderAdapter';

function createMockVoiceAdapter(initial?: {
  getPermission?: () => Promise<VoicePermissionResult>;
  requestPermission?: () => Promise<VoicePermissionResult>;
}): VoiceRecorderAdapter {
  return {
    getPermission: jest.fn(
      initial?.getPermission ??
        (async () => ({ granted: false, canAskAgain: true, status: 'undetermined' }))
    ),
    requestPermission: jest.fn(
      initial?.requestPermission ??
        (async () => ({ granted: true, canAskAgain: true, status: 'granted' }))
    ),
    start: jest.fn(async () => {}),
    stop: jest.fn(
      async (): Promise<VoiceRecordingResult> => ({
        uri: 'file:///tmp/modal-recording.m4a',
        durationMillis: 1500,
        mimeType: 'audio/m4a',
      })
    ),
    cancel: jest.fn(async () => {}),
    deleteTempFile: jest.fn(),
    readAudioBase64: jest.fn(async () => 'AAAA'),
    status: {
      isRecording: false,
      durationMillis: 0,
      meteringDb: -25,
    },
  };
}

function VoiceHarness({ adapter }: { adapter: VoiceRecorderAdapter }) {
  const [chooserOpen, setChooserOpen] = React.useState(true);
  return (
    <>
      <CaptureChooser visible={chooserOpen} onClose={() => setChooserOpen(false)} />
      <VoiceCaptureModal adapter={adapter} />
      <ManualEntryModal />
    </>
  );
}

describe('VoiceCaptureModal & VoiceCaptureContext flow', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens from CaptureChooser Ghi âm, records when granted, hands off URI, and deletes temp file on close', async () => {
    const adapter = createMockVoiceAdapter();
    const onComplete = jest.fn();

    await render(
      <LedgerProvider>
        <VoiceCaptureProvider>
          <CaptureChooser visible onClose={jest.fn()} />
          <VoiceCaptureModal adapter={adapter} onRecordingComplete={onComplete} />
        </VoiceCaptureProvider>
      </LedgerProvider>
    );

    const voiceOption = screen.getByRole('button', { name: 'Ghi âm' });
    expect(voiceOption).toBeEnabled();
    await selectCaptureChooserOption(voiceOption);

    await waitFor(() => {
      expect(screen.getByTestId('voice-recording-bar')).toBeTruthy();
      expect(adapter.start).toHaveBeenCalledTimes(1);
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Dừng ghi âm' }));
    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledWith({
        uri: 'file:///tmp/modal-recording.m4a',
        durationMillis: 1500,
        mimeType: 'audio/m4a',
      });
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Đóng' }));
    expect(adapter.deleteTempFile).toHaveBeenCalledWith('file:///tmp/modal-recording.m4a');
  });

  it('supports retry after permission denial and opens recording once granted', async () => {
    const requestPermission = jest
      .fn<Promise<VoicePermissionResult>, []>()
      .mockResolvedValueOnce({ granted: false, canAskAgain: true, status: 'denied' })
      .mockResolvedValueOnce({ granted: true, canAskAgain: true, status: 'granted' });
    const adapter = createMockVoiceAdapter({ requestPermission });

    await render(
      <LedgerProvider>
        <VoiceCaptureProvider>
          <VoiceCaptureModal visible onClose={jest.fn()} adapter={adapter} />
        </VoiceCaptureProvider>
      </LedgerProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Cần quyền truy cập micro')).toBeVisible();
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => {
      expect(screen.getByTestId('voice-recording-bar')).toBeTruthy();
    });
    expect(requestPermission).toHaveBeenCalledTimes(2);
  });

  it('offers OS settings link and Manual Entry fallback when permission is blocked', async () => {
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    const adapter = createMockVoiceAdapter({
      getPermission: async () => ({ granted: false, canAskAgain: false, status: 'denied' }),
    });

    try {
      await render(
        <LedgerProvider>
          <VoiceCaptureProvider>
            <VoiceHarness adapter={adapter} />
          </VoiceCaptureProvider>
        </LedgerProvider>
      );

      await selectCaptureChooserOption(screen.getByRole('button', { name: 'Ghi âm' }));
      await waitFor(() => {
        expect(screen.getByText('Quyền micro đã bị chặn')).toBeVisible();
      });

      await fireEvent.press(screen.getByRole('button', { name: 'Mở cài đặt' }));
      expect(openSettingsSpy).toHaveBeenCalledTimes(1);

      const voiceSheet = within(screen.getByTestId('voice-capture-sheet'));
      await fireEvent.press(voiceSheet.getByRole('button', { name: 'Nhập thủ công' }));
      await waitFor(() => {
        expect(screen.getByText('Thêm khoản chi')).toBeVisible();
      });
    } finally {
      openSettingsSpy.mockRestore();
    }
  });

  it('throws when useVoiceCapture is called outside VoiceCaptureProvider', async () => {
    function BrokenConsumer() {
      useVoiceCapture();
      return null;
    }

    await expect(render(<BrokenConsumer />)).rejects.toThrow(
      'useVoiceCapture must be used within a VoiceCaptureProvider'
    );
  });

  it('renders multiple extracted voice transactions, lets user exclude one, and saves selected items', async () => {
    const onConfirmMultiple = jest.fn();

    await render(
      <VoiceDraftReviewSheet
        draft={{
          amount: 45000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Ăn phở',
          recognized_text: 'Ăn phở 45k, trà sữa 35k và gửi xe 5k',
          occurred_on: '2026-12-06',
          timestamp: null,
          uncertain_fields: [],
          has_low_confidence: false,
          items: [
            {
              amount: 45000,
              currency: 'VND',
              category: 'food',
              merchant: null,
              description: 'Ăn phở',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
            {
              amount: 35000,
              currency: 'VND',
              category: 'food',
              merchant: null,
              description: 'Trà sữa',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
            {
              amount: 5000,
              currency: 'VND',
              category: 'transport',
              merchant: null,
              description: 'Gửi xe',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
          ],
        }}
        onConfirm={jest.fn()}
        onConfirmMultiple={onConfirmMultiple}
        onCancel={jest.fn()}
      />
    );

    expect(screen.getByText('Xác nhận 3 khoản chi')).toBeTruthy();
    expect(screen.getByTestId('voice-draft-multi-total')).toHaveTextContent(/85\.000 ₫/);

    // Exclude item #2 (Trà sữa 35k)
    await fireEvent.press(screen.getByTestId('voice-draft-item-toggle-1'));
    expect(screen.getByTestId('voice-draft-multi-total')).toHaveTextContent(/50\.000 ₫/);
    expect(screen.getByText('Xác nhận tất cả (2 khoản)')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    expect(onConfirmMultiple).toHaveBeenCalledTimes(1);
    expect(onConfirmMultiple.mock.calls[0][0]).toHaveLength(2);
    expect(onConfirmMultiple.mock.calls[0][0].map((i: { amount: number }) => i.amount)).toEqual([
      45000, 5000,
    ]);
    expect(onConfirmMultiple.mock.calls[0][1]).toEqual([0, 2]);
  });

  it('supports inline editing of a multi-item voice card without losing other items', async () => {
    const onConfirmMultiple = jest.fn();

    await render(
      <VoiceDraftReviewSheet
        draft={{
          amount: 45000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Ăn phở',
          recognized_text: 'Ăn phở 45k và trà sữa',
          occurred_on: '2026-12-06',
          timestamp: null,
          uncertain_fields: [],
          has_low_confidence: true,
          items: [
            {
              amount: 45000,
              currency: 'VND',
              category: 'food',
              merchant: null,
              description: 'Ăn phở',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
            {
              amount: null,
              currency: null,
              category: 'food',
              merchant: null,
              description: 'Trà sữa',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: ['amount'],
              has_low_confidence: true,
            },
          ],
        }}
        onConfirm={jest.fn()}
        onConfirmMultiple={onConfirmMultiple}
        onCancel={jest.fn()}
      />
    );

    // Initially only 1 valid item (45,000 ₫)
    expect(screen.getByText('Xác nhận tất cả (1 khoản)')).toBeTruthy();

    // Inline edit item #1 to 35000
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
    await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-1'), '35000');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-1'));

    expect(screen.getByText('Xác nhận tất cả (2 khoản)')).toBeTruthy();
    expect(screen.getByTestId('voice-draft-multi-total')).toHaveTextContent(/80\.000 ₫/);
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    expect(onConfirmMultiple.mock.calls[0][0].map((i: { amount: number }) => i.amount)).toEqual([
      45000, 35000,
    ]);
  });

  it('saves all multiple voice expenses into LedgerContext via VoiceCaptureModal', async () => {
    const adapter = createMockVoiceAdapter({
      getPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    });

    function CountDisplay() {
      const { transactions } = useLedger();
      return <Text testID="ledger-tx-count">{String(transactions.length)}</Text>;
    }

    await render(
      <LedgerProvider initialTransactions={[]}>
        <VoiceCaptureProvider>
          <CountDisplay />
          <VoiceCaptureModal
            visible
            onClose={jest.fn()}
            adapter={adapter}
            parseVoiceCapture={async () => ({
              amount: 40000,
              currency: 'VND',
              category: 'food',
              merchant: null,
              description: 'Bún chả',
              recognized_text: 'Bún chả 40k và gửi xe 10k',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
              items: [
                {
                  amount: 40000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Bún chả',
                  occurred_on: '2026-12-06',
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                },
                {
                  amount: 10000,
                  currency: 'VND',
                  category: 'transport',
                  merchant: null,
                  description: 'Gửi xe',
                  occurred_on: '2026-12-06',
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                },
              ],
            })}
          />
        </VoiceCaptureProvider>
      </LedgerProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('voice-recording-bar')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('voice-stop-button'));

    await waitFor(
      () => {
        expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy();
      },
      { timeout: 3000 }
    );

    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => {
      expect(screen.getByTestId('ledger-tx-count')).toHaveTextContent('2');
    });
  });

  test('VoiceDraftReviewSheet shows saved badge, locks saved items, and enforces inline amount cap', async () => {
    const onConfirmMultiple = jest.fn();
    await render(
      <VoiceDraftReviewSheet
        draft={{
          amount: 40000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Bún chả',
          recognized_text: 'Bún chả 40k và gửi xe 10k',
          occurred_on: '2026-12-06',
          timestamp: null,
          uncertain_fields: [],
          has_low_confidence: false,
          items: [
            {
              amount: 40000,
              currency: 'VND',
              category: 'food',
              merchant: null,
              description: 'Bún chả',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
            {
              amount: 10000,
              currency: 'VND',
              category: 'transport',
              merchant: null,
              description: 'Gửi xe',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
          ],
        }}
        savedIndices={[0]}
        onConfirm={jest.fn()}
        onConfirmMultiple={onConfirmMultiple}
        onCancel={jest.fn()}
      />
    );

    expect(screen.getByTestId('voice-draft-item-saved-0')).toHaveTextContent('Đã lưu');
    expect(screen.queryByTestId('voice-draft-item-saved-1')).toBeNull();
    expect(screen.getByTestId('voice-draft-item-edit-0')).toBeDisabled();
    expect(screen.getByTestId('voice-draft-item-toggle-0')).toBeDisabled();
    expect(screen.getByTestId('voice-draft-item-edit-1')).not.toBeDisabled();

    // Tapping edit on unsaved item opens inline editor with maxLength=12 and upper cap validation
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
    const amountInput = screen.getByTestId('voice-draft-item-amount-input-1');
    expect(amountInput.props.maxLength).toBe(12);

    await fireEvent.changeText(amountInput, '1000000000001');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-1'));
    expect(within(screen.getByTestId('voice-draft-item-1')).getByText('Chưa rõ số tiền')).toBeTruthy();
  });
});
