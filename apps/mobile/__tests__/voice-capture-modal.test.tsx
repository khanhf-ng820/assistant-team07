import React from 'react';
import { AppState, type AppStateStatus, Linking, Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { selectCaptureChooserOption } from './helpers/captureChooser';
import type { TransactionCreate } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import * as goalModule from '../src/savings/goal';
import { CaptureChooser } from '../src/components/CaptureChooser';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { CaptureProvider, useCapture } from '../src/context/CaptureContext';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import {
  VoiceDraftReviewSheet,
  parseStrictVndAmountInput,
} from '../src/components/voice/VoiceDraftReviewSheet';
import { VoiceCaptureProvider, useVoiceCapture } from '../src/context/VoiceCaptureContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import {
  clearPendingVoiceBatch,
  getPendingVoiceBatch,
  savePendingVoiceBatch,
} from '../src/voice/pendingVoiceBatchStore';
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

      // A sheet that claims the touch can only be scrolled by its buttons on Android.
      expect(screen.getByTestId('voice-capture-sheet').props.onStartShouldSetResponder).toBeUndefined();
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

    // Tapping edit on unsaved item opens inline editor with no hard character cap and upper bound validation
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
    const amountInput = screen.getByTestId('voice-draft-item-amount-input-1');
    expect(amountInput.props.maxLength).toBeUndefined();
    expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeDisabled();

    // Invalid out-of-bounds amount keeps editor open with validation error and preserves original amount
    await fireEvent.changeText(amountInput, '1000000000001');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-1'));
    expect(screen.getByTestId('voice-draft-item-editor-1')).toBeTruthy();
    expect(screen.getByTestId('voice-draft-item-amount-error-1')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
    expect(within(screen.getByTestId('voice-draft-item-1')).getByText('10.000 ₫')).toBeTruthy();

    expect(parseStrictVndAmountInput('-35000')).toBeNull();
    expect(parseStrictVndAmountInput('35.5')).toBeNull();
    expect(parseStrictVndAmountInput('35,5')).toBeNull();
    expect(parseStrictVndAmountInput('35000')).toBe(35000);
    expect(parseStrictVndAmountInput('35.000')).toBe(35000);
  });

  test('batch confirm scopes large-amount override to rejected item, locks uncertain attempts, and preserves spoken clock time', async () => {
    const adapter = createMockVoiceAdapter({
      getPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    });
    const payloads: {
      amount: number;
      kind: string;
      category: string;
      date: string;
      note: string | null;
      idempotency_key?: string;
      confirm_large_amount?: boolean;
    }[] = [];
    let callIdx = 0;

    const createTransaction = jest.fn(async (payload) => {
      payloads.push({
        amount: payload.amount,
        kind: payload.kind,
        category: payload.category,
        date: payload.date,
        note: payload.note ?? null,
        idempotency_key: payload.idempotency_key,
        confirm_large_amount: payload.confirm_large_amount,
      });
      callIdx += 1;
      if (callIdx === 1) {
        return {
          id: 'srv-1',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          created_at: '2026-12-06T12:00:00Z', // 19:00 +07:00
        };
      }
      if (callIdx === 2) {
        throw new ApiError({
          code: 'TIMEOUT',
          message: 'Timed out',
          retryable: true,
          userMessage: 'Hết thời gian chờ',
        });
      }
      if (callIdx === 3) {
        return {
          id: 'srv-2',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          created_at: '2026-12-06T12:01:00Z',
        };
      }
      if (callIdx === 4) {
        throw new ApiError({
          code: 'LARGE_AMOUNT_CONFIRMATION_REQUIRED',
          message: 'Large amount',
          status: 422,
          retryable: false,
          userMessage: 'Xác nhận khoản chi lớn',
        });
      }
      if (callIdx === 5) {
        return {
          id: 'srv-3',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          created_at: '2026-12-06T12:02:00Z',
        };
      }
      return {
        id: 'srv-4',
        amount: payload.amount,
        kind: 'expense' as const,
        category: payload.category,
        date: payload.date,
        note: payload.note ?? null,
        created_at: '2026-12-06T12:03:00Z',
      };
    });

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: {
          cash: 0,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 0,
          funding_shortfall: 0,
          days_remaining: 20,
          daily_budget: 0,
          spent_today: 0,
          remaining_today: 0,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        },
        fromCache: false as const,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
      })),
      createTransaction,
    } as unknown as CarentaApiClient;

    const snapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    };

    function Probe() {
      const { transactions } = useLedger();
      return (
        <>
          <Text testID="srv-tx-count">{String(transactions.length)}</Text>
          <Text testID="srv-tx-times">
            {transactions.map((t) => `${t.id}:${t.time}`).join(',')}
          </Text>
        </>
      );
    }

    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2026-12-06');
    try {
      await render(
        <AuthProvider runtime={runtime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <Probe />
              <VoiceCaptureModal
                visible
                onClose={jest.fn()}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 45000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Phở sáng',
                  recognized_text: '8h sáng ăn phở 45k, mua bàn 200k, mua laptop 5tr và xe 6tr',
                  occurred_on: '2026-12-06',
                  timestamp: '2026-12-06T08:15:00+07:00',
                  uncertain_fields: [],
                  has_low_confidence: false,
                  items: [
                    {
                      amount: 45000,
                      currency: 'VND',
                      category: 'food',
                      merchant: null,
                      description: 'Phở sáng',
                      occurred_on: '2026-12-06',
                      timestamp: '2026-12-06T08:15:00+07:00',
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: 200000,
                      currency: 'VND',
                      category: 'shopping',
                      merchant: null,
                      description: 'Mua bàn',
                      occurred_on: null,
                      timestamp: null,
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: 5000000,
                      currency: 'VND',
                      category: 'education',
                      merchant: null,
                      description: 'Laptop',
                      occurred_on: '2026-12-06',
                      timestamp: null,
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: 6000000,
                      currency: 'VND',
                      category: 'transport',
                      merchant: null,
                      description: 'Xe máy',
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
        </AuthProvider>
      );

      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
        timeout: 3000,
      });

      // Attempt 1: item 0 saves, item 1 times out -> item 1 locked as pending & item 0 saved
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-saved-0')).toHaveTextContent('Đã lưu');
        expect(screen.getByTestId('voice-draft-item-pending-1')).toHaveTextContent('Chờ đồng bộ');
      });
      expect(screen.getByTestId('voice-draft-item-edit-1')).toBeDisabled();
      expect(screen.getByTestId('srv-tx-times')).toHaveTextContent('srv-1:08:15');
      expect(payloads[1].idempotency_key).toEqual(expect.stringMatching(/\S+/));
      const initialItem1PayloadSnapshot = {
        amount: 200000,
        kind: 'expense',
        category: 'shopping',
        date: '2026-12-06',
        note: 'Mua bàn',
        idempotency_key: payloads[1].idempotency_key,
        confirm_large_amount: undefined,
      };
      expect(payloads[1]).toEqual(initialItem1PayloadSnapshot);

      // Advance Vietnam-local date across midnight (2026-12-06 -> 2026-12-07) before retrying
      todaySpy.mockReturnValue('2026-12-07');

      // Attempt 2: replays item 1 exact payload across midnight, item 2 hits LARGE_AMOUNT_CONFIRMATION_REQUIRED
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-saved-1')).toHaveTextContent('Đã lưu');
        expect(screen.getByTestId('voice-draft-multi-total')).toHaveTextContent(
          /Còn 2 khoản chưa lưu/
        );
        expect(screen.getByTestId('voice-draft-multi-total')).toHaveTextContent(/11\.000\.000 ₫/);
        expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toHaveTextContent(
          'Xác nhận khoản chi lớn #3 (2 khoản)'
        );
      });
      expect(payloads[2]).toEqual(initialItem1PayloadSnapshot);

      // Attempt 3: item 2 gets confirm_large_amount=true, item 3 does NOT inherit confirm_large_amount
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => expect(screen.getByTestId('srv-tx-count')).toHaveTextContent('4'));
      expect(payloads[4].confirm_large_amount).toBe(true);
      expect(payloads[5].confirm_large_amount).toBeUndefined();
    } finally {
      todaySpy.mockRestore();
    }
  });

  it('keeps an ambiguous pending batch item locked if replay returns HTTP 401 and still replays exact payload on later retry', async () => {
    const adapter = createMockVoiceAdapter();
    let callIdx = 0;
    const payloads: TransactionCreate[] = [];
    const createTransaction = jest.fn(async (payload: TransactionCreate) => {
      payloads.push({ ...payload });
      callIdx += 1;
      if (callIdx === 1) {
        return {
          id: 'srv-a',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          created_at: '2026-12-06T12:00:00Z',
        };
      }
      if (callIdx === 2) {
        throw new ApiError({
          code: 'TIMEOUT',
          message: 'Timed out',
          retryable: true,
          userMessage: 'Hết thời gian chờ',
        });
      }
      if (callIdx === 3) {
        throw new ApiError({
          code: 'UNAUTHORIZED',
          message: 'Session expired',
          status: 401,
          retryable: false,
          userMessage: 'Phiên đăng nhập đã hết hạn.',
        });
      }
      return {
        id: 'srv-b',
        amount: payload.amount,
        kind: 'expense' as const,
        category: payload.category,
        date: payload.date,
        note: payload.note ?? null,
        created_at: '2026-12-06T12:01:00Z',
      };
    });

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: {
          cash: 0,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 0,
          funding_shortfall: 0,
          days_remaining: 20,
          daily_budget: 0,
          spent_today: 0,
          remaining_today: 0,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        },
        fromCache: false as const,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
      })),
      createTransaction,
    } as unknown as CarentaApiClient;

    const snapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    };

    const onClose = jest.fn();
    function Probe() {
      const { transactions } = useLedger();
      return <Text testID="lock-tx-count">{String(transactions.length)}</Text>;
    }

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <Probe />
            <VoiceCaptureModal
              visible
              onClose={onClose}
              adapter={adapter}
              parseVoiceCapture={async () => ({
                amount: 45000,
                currency: 'VND',
                category: 'food',
                merchant: null,
                description: 'Phở sáng',
                recognized_text: 'ăn phở 45k, cà phê 25k',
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
                    description: 'Phở sáng',
                    occurred_on: '2026-12-06',
                    timestamp: null,
                    uncertain_fields: [],
                    has_low_confidence: false,
                  },
                  {
                    amount: 25000,
                    currency: 'VND',
                    category: 'food',
                    merchant: null,
                    description: 'Cà phê',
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
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('voice-stop-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
      timeout: 3000,
    });

    // Attempt 1: item 1 times out -> locked pending
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy());

    // Attempt 2: replay hits HTTP 401 -> MUST keep pending lock instead of deleting attempt
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy());
    expect(screen.getByTestId('voice-draft-item-edit-1')).toBeDisabled();

    // Attempt 3: succeeds using the preserved exact payload & idempotency_key and closes modal
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('lock-tx-count')).toHaveTextContent('2'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(payloads[2]).toEqual(payloads[1]);
    expect(payloads[3]).toEqual(payloads[1]);
  });

  it('allows entering grouped amounts longer than 12 characters and the exact maximum VND amount in inline draft editor', async () => {
    const onConfirmMultiple = jest.fn();
    await render(
      <VoiceDraftReviewSheet
        draft={{
          amount: 45000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Ăn trưa',
          recognized_text: 'ăn trưa 45k, mua máy 200k',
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
              description: 'Ăn trưa',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
            {
              amount: 200000,
              currency: 'VND',
              category: 'shopping',
              merchant: null,
              description: 'Mua máy',
              occurred_on: '2026-12-06',
              timestamp: null,
              uncertain_fields: [],
              has_low_confidence: false,
            },
          ],
        }}
        saving={false}
        onConfirm={jest.fn()}
        onConfirmMultiple={onConfirmMultiple}
        onCancel={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
    const input = screen.getByTestId('voice-draft-item-amount-input-0');
    expect(input.props.maxLength).toBeUndefined();

    // Grouped string > 12 chars ('1.000.000.000' has 13 characters)
    await fireEvent.changeText(input, '1.000.000.000');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    expect(onConfirmMultiple).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ amount: 1_000_000_000 })]),
      expect.any(Array)
    );

    // Exact maximum VND amount ('1000000000000' has 13 characters = 1 trillion VND)
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
    await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-0'), '1000000000000');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    expect(onConfirmMultiple).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ amount: 1_000_000_000_000 })]),
      expect.any(Array)
    );
  });

  it('preserves uncertain date, clears merchant when note emptied, and closes editor on exclude', async () => {
    const onConfirmMultiple = jest.fn();
    await render(
      <VoiceDraftReviewSheet
        draft={{
          amount: 45000,
          currency: 'VND',
          category: 'food',
          merchant: 'Quán Phở 10',
          description: 'Ăn phở',
          recognized_text: 'hôm qua ăn phở 45k, hôm nay trà sữa 35k',
          occurred_on: null,
          timestamp: null,
          uncertain_fields: ['occurred_on'],
          has_low_confidence: true,
          items: [
            {
              amount: 45000,
              currency: 'VND',
              category: 'food',
              merchant: 'Quán Phở 10',
              description: 'Ăn phở',
              occurred_on: null,
              timestamp: null,
              uncertain_fields: ['occurred_on'],
              has_low_confidence: true,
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
          ],
        }}
        saving={false}
        onConfirm={jest.fn()}
        onConfirmMultiple={onConfirmMultiple}
        onCancel={jest.fn()}
      />
    );

    expect(screen.getByText('Chưa rõ ngày')).toBeTruthy();

    // Edit item 0: clear note and update amount -> merchant cleared, occurred_on uncertainty preserved
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
    await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-0'), '50000');
    await fireEvent.changeText(screen.getByTestId('voice-draft-item-note-input-0'), '   ');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));

    expect(screen.getByText('Chưa có ghi chú')).toBeTruthy();
    expect(screen.getByText('Chưa rõ ngày')).toBeTruthy();

    // Open editor on item 1 then exclude it -> open editor closes so confirm stays enabled for item 0
    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
    expect(screen.getByTestId('voice-draft-item-editor-1')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-draft-item-toggle-1'));
    expect(screen.queryByTestId('voice-draft-item-editor-1')).toBeNull();

    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    expect(onConfirmMultiple).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          amount: 50000,
          description: null,
          merchant: null,
          uncertain_fields: ['occurred_on'],
          has_low_confidence: true,
        }),
      ],
      [0]
    );
  });

  it('clears pendingLargeItem when a replayed large item succeeds before a later item fails', async () => {
    const adapter = createMockVoiceAdapter();
    let callIdx = 0;
    const createTransaction = jest.fn(async (payload: TransactionCreate) => {
      callIdx += 1;
      if (callIdx === 1) {
        // Item 0 requires large amount confirmation
        throw new ApiError({
          code: 'LARGE_AMOUNT_CONFIRMATION_REQUIRED',
          status: 422,
          retryable: false,
          message: 'Large amount confirmation required',
          userMessage: 'Khoản chi lớn, bấm lại để xác nhận',
        });
      }
      if (callIdx === 2) {
        // Retry item 0 with confirm_large_amount=true times out (uncertain attempt)
        throw new ApiError({
          code: 'TIMEOUT',
          status: 504,
          retryable: true,
          message: 'Timed out',
          userMessage: 'Hết thời gian chờ',
        });
      }
      if (callIdx === 3) {
        // Replay of item 0 succeeds
        return {
          id: 'tx-large-ok',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          idempotency_key: payload.idempotency_key,
          created_at: '2026-12-06T04:00:00Z',
        };
      }
      if (callIdx === 4) {
        // Item 1 fails transiently
        throw new ApiError({
          code: 'SERVER_ERROR',
          status: 500,
          retryable: true,
          message: 'Server error',
          userMessage: 'Lỗi máy chủ',
        });
      }
      return {
        id: 'tx-small-ok',
        amount: payload.amount,
        kind: 'expense' as const,
        category: payload.category,
        date: payload.date,
        note: payload.note ?? null,
        idempotency_key: payload.idempotency_key,
        created_at: '2026-12-06T04:01:00Z',
      };
    });

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: {
          cash: 0,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 0,
          funding_shortfall: 0,
          days_remaining: 20,
          daily_budget: 0,
          spent_today: 0,
          remaining_today: 0,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        },
        fromCache: false as const,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
      })),
      createTransaction,
    } as unknown as CarentaApiClient;

    const snapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    };

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <VoiceCaptureModal
              visible
              onClose={jest.fn()}
              adapter={adapter}
              parseVoiceCapture={async () => ({
                amount: 15000000,
                currency: 'VND',
                category: 'shopping',
                merchant: null,
                description: 'Mua laptop',
                recognized_text: 'mua laptop 15 triệu, ăn trưa 50k',
                occurred_on: '2026-12-06',
                timestamp: null,
                uncertain_fields: [],
                has_low_confidence: false,
                items: [
                  {
                    amount: 15000000,
                    currency: 'VND',
                    category: 'shopping',
                    merchant: null,
                    description: 'Mua laptop',
                    occurred_on: '2026-12-06',
                    timestamp: null,
                    uncertain_fields: [],
                    has_low_confidence: false,
                  },
                  {
                    amount: 50000,
                    currency: 'VND',
                    category: 'food',
                    merchant: null,
                    description: 'Ăn trưa',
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
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('voice-stop-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
      timeout: 3000,
    });

    // Attempt 1: 422 large amount confirmation required
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() =>
      expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toHaveTextContent(
        'Xác nhận khoản chi lớn #1 (2 khoản)'
      )
    );

    // Attempt 2: item 0 times out -> becomes pending lock
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-0')).toBeTruthy());

    // Attempt 3: item 0 replay succeeds, item 1 fails -> item 0 saved & pendingLargeItem cleared
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-saved-0')).toBeTruthy());
    expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toHaveTextContent(
      'Xác nhận tất cả (1 khoản)'
    );
  });

  it('recovers uncertain batch attempts after sign-out/sign-in for same account, handles 410 deleted replay, and lets user fix future date', async () => {
    clearPendingVoiceBatch();

    const adapter = createMockVoiceAdapter();
    const sentPayloads: TransactionCreate[] = [];
    let stage: 'timeout_item1' | 'deleted_item1' | 'future_date_item0' = 'timeout_item1';
    const createTransaction = jest.fn(async (payload: TransactionCreate) => {
      sentPayloads.push({ ...payload });
      if (stage === 'timeout_item1') {
        if (sentPayloads.length === 1) {
          return {
            id: 'rec-0',
            amount: payload.amount,
            kind: 'expense' as const,
            category: payload.category,
            date: payload.date,
            note: payload.note ?? null,
            idempotency_key: payload.idempotency_key,
            created_at: '2026-12-06T03:00:00Z',
          };
        }
        throw new ApiError({
          code: 'TIMEOUT',
          status: 504,
          retryable: true,
          message: 'Timed out',
          userMessage: 'Hết thời gian chờ',
        });
      }
      if (stage === 'deleted_item1') {
        if (payload.note === 'Trà sữa' || payload.amount === 35000) {
          throw new ApiError({
            code: 'IDEMPOTENCY_KEY_DELETED',
            status: 410,
            retryable: false,
            message: 'Deleted',
            userMessage: 'Giao dịch này đã bị xóa trước đó nên không được tạo lại.',
          });
        }
        return {
          id: 'rec-2',
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          idempotency_key: payload.idempotency_key,
          created_at: '2026-12-06T03:02:00Z',
        };
      }
      if (payload.date === '2099-01-01') {
        throw new ApiError({
          code: 'TRANSACTION_DATE_IN_FUTURE',
          status: 422,
          retryable: false,
          message: 'Future date',
          userMessage: 'Không thể ghi giao dịch cho ngày trong tương lai.',
        });
      }
      return {
        id: `fixed-${sentPayloads.length}`,
        amount: payload.amount,
        kind: 'expense' as const,
        category: payload.category,
        date: payload.date,
        note: payload.note ?? null,
        idempotency_key: payload.idempotency_key,
        created_at: '2026-12-06T03:05:00Z',
      };
    });

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: {
          cash: 0,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 0,
          funding_shortfall: 0,
          days_remaining: 20,
          daily_budget: 0,
          spent_today: 0,
          remaining_today: 0,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        },
        fromCache: false as const,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
      })),
      createTransaction,
    } as unknown as CarentaApiClient;

    let currentSnapshot = {
      status: 'authenticated' as const,
      isApiConfigured: true,
      authMode: { kind: 'authenticated' as const },
      student: { id: 'student-A', email: 'a@hcmus.edu.vn', role: 'authenticated', authMode: 'authenticated' as const },
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => currentSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    };

    const firstRender = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <VoiceCaptureModal
              visible
              onClose={jest.fn()}
              adapter={adapter}
              parseVoiceCapture={async () => ({
                amount: 45000,
                currency: 'VND',
                category: 'food',
                merchant: null,
                description: 'Phở bò',
                recognized_text: 'phở 45k, trà sữa 35k, gửi xe 5k',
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
                    description: 'Phở bò',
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
              })}
            />
          </VoiceCaptureProvider>
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('voice-stop-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
      timeout: 3000,
    });

    // Item 0 saves, item 1 times out -> pending batch saved for student-A
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy());

    // Unmount modal (simulating sign-out). Different account student-B MUST NOT see student-A's batch
    await firstRender.unmount();
    currentSnapshot = {
      ...currentSnapshot,
      student: { id: 'student-B', email: 'b@hcmus.edu.vn', role: 'authenticated', authMode: 'authenticated' as const },
    };
    const otherUserRender = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <VoiceCaptureModal visible onClose={jest.fn()} adapter={adapter} />
          </VoiceCaptureProvider>
        </LedgerProvider>
      </AuthProvider>
    );
    await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
    await otherUserRender.unmount();

    // Sign back in as student-A -> modal restores review sheet directly with saved item 0 & pending item 1
    currentSnapshot = {
      ...currentSnapshot,
      student: { id: 'student-A', email: 'a@hcmus.edu.vn', role: 'authenticated', authMode: 'authenticated' as const },
    };
    stage = 'deleted_item1';
    function RecoveryProbe() {
      const { transactions } = useLedger();
      return <Text testID="recovery-tx-count">{String(transactions.length)}</Text>;
    }
    const recoveredRender = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <RecoveryProbe />
            <VoiceCaptureModal visible onClose={jest.fn()} adapter={adapter} />
          </VoiceCaptureProvider>
        </LedgerProvider>
      </AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('voice-draft-item-saved-0')).toBeTruthy();
      expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy();
    });

    // Replay hits 410 IDEMPOTENCY_KEY_DELETED on item 1 -> item 1 marked "Đã xóa", NOT added to ledger
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-item-deleted-1')).toHaveTextContent('Đã xóa'));
    expect(sentPayloads[2]).toEqual(sentPayloads[1]);
    expect(screen.getByTestId('recovery-tx-count')).toHaveTextContent('0');

    // Remaining item 2 saves cleanly
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('recovery-tx-count')).toHaveTextContent('1'));
    await recoveredRender.unmount();

    // Future-date rejection can be corrected directly inside inline draft editor
    stage = 'future_date_item0';
    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialTransactions={[]}>
          <VoiceCaptureProvider>
            <RecoveryProbe />
            <VoiceCaptureModal
              visible
              onClose={jest.fn()}
              adapter={adapter}
              parseVoiceCapture={async () => ({
                amount: 30000,
                currency: 'VND',
                category: 'food',
                merchant: null,
                description: 'Cơm trưa',
                recognized_text: 'cơm trưa 30k, gửi xe 5k',
                occurred_on: '2099-01-01',
                timestamp: null,
                uncertain_fields: [],
                has_low_confidence: false,
                items: [
                  {
                    amount: 30000,
                    currency: 'VND',
                    category: 'food',
                    merchant: null,
                    description: 'Cơm trưa',
                    occurred_on: '2099-01-01',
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
              })}
            />
          </VoiceCaptureProvider>
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('voice-stop-button'));
    await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
      timeout: 3000,
    });
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() =>
      expect(screen.getByText('Không thể ghi giao dịch cho ngày trong tương lai.')).toBeTruthy()
    );

    await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
    await fireEvent.changeText(screen.getByTestId('voice-draft-item-date-input-0'), '2026-12-06');
    await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));
    await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
    await waitFor(() => expect(screen.getByTestId('recovery-tx-count')).toHaveTextContent('2'));
    const retriedLunchCall = sentPayloads.find(
      (payload) => payload.note === 'Cơm trưa' && payload.date === '2026-12-06'
    );
    expect(retriedLunchCall).toBeDefined();
    expect(retriedLunchCall?.amount).toBe(30000);
  });

  it('isolates pending voice batches per account, preserves exclusions and edited null-amount items, resumes without mic permission, and keeps uncertain non-null date flags', async () => {
    clearPendingVoiceBatch();
    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2026-12-06');

    try {
      // 1. Per-account isolation: account B saving a batch must NOT overwrite account A's pending batch
      savePendingVoiceBatch({
        accountKey: 'student-A',
        draft: {
          amount: 45000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Phở A',
          recognized_text: 'phở A 45k',
          occurred_on: '2026-12-06',
          timestamp: null,
          uncertain_fields: [],
          has_low_confidence: false,
        },
        draftSaveKey: 'key-A',
        savedIndices: [],
        deletedIndices: [],
        excludedIndices: [],
        editedItems: {},
        pendingAttempts: [
          [
            0,
            {
              payload: {
                kind: 'expense',
                amount: 45000,
                category: 'food',
                note: 'Phở A',
                date: '2026-12-06',
                idempotency_key: 'key-A-0',
              },
            },
          ],
        ],
        pendingLargeItem: null,
      });
      savePendingVoiceBatch({
        accountKey: 'student-B',
        draft: {
          amount: 25000,
          currency: 'VND',
          category: 'food',
          merchant: null,
          description: 'Trà đá B',
          recognized_text: 'trà đá B 25k',
          occurred_on: '2026-12-06',
          timestamp: null,
          uncertain_fields: [],
          has_low_confidence: false,
        },
        draftSaveKey: 'key-B',
        savedIndices: [],
        deletedIndices: [],
        excludedIndices: [],
        editedItems: {},
        pendingAttempts: [
          [
            0,
            {
              payload: {
                kind: 'expense',
                amount: 25000,
                category: 'food',
                note: 'Trà đá B',
                date: '2026-12-06',
                idempotency_key: 'key-B-0',
              },
            },
          ],
        ],
        pendingLargeItem: null,
      });
      expect(getPendingVoiceBatch('student-A')?.draftSaveKey).toBe('key-A');
      expect(getPendingVoiceBatch('student-B')?.draftSaveKey).toBe('key-B');
      clearPendingVoiceBatch();

      // 2. Preserving preloaded uncertain occurred_on when editing only note, plus exact fallback date submission
      const onConfirmMulti = jest.fn();
      const dateSheet = await render(
        <VoiceDraftReviewSheet
          draft={{
            amount: 50000,
            currency: 'VND',
            category: 'food',
            merchant: null,
            description: 'Bún riêu',
            recognized_text: 'bún riêu 50k, gửi xe 5k',
            occurred_on: '2026-12-04',
            timestamp: null,
            uncertain_fields: ['occurred_on'],
            has_low_confidence: true,
            items: [
              {
                amount: 50000,
                currency: 'VND',
                category: 'food',
                merchant: null,
                description: 'Bún riêu',
                occurred_on: '2026-12-04',
                timestamp: null,
                uncertain_fields: ['occurred_on'],
                has_low_confidence: true,
              },
              {
                amount: 5000,
                currency: 'VND',
                category: 'transport',
                merchant: null,
                description: 'Gửi xe',
                occurred_on: null,
                timestamp: null,
                uncertain_fields: ['occurred_on'],
                has_low_confidence: true,
              },
            ],
          }}
          fallbackDate="2026-12-06"
          onConfirm={jest.fn()}
          onConfirmMultiple={onConfirmMulti}
          onCancel={jest.fn()}
        />
      );
      expect(screen.getByTestId('voice-draft-item-fallback-date-1')).toHaveTextContent(
        /6 tháng 12, 2026/
      );
      await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
      await fireEvent.changeText(
        screen.getByTestId('voice-draft-item-note-input-0'),
        'Bún riêu cua'
      );
      await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));
      // Note-only edit MUST preserve "Cần kiểm tra" for uncertain non-null occurred_on
      expect(within(screen.getByTestId('voice-draft-item-0')).getByText('Cần kiểm tra')).toBeTruthy();

      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      expect(onConfirmMulti).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            description: 'Bún riêu cua',
            occurred_on: '2026-12-04',
            uncertain_fields: ['occurred_on'],
          }),
          expect.objectContaining({
            description: 'Gửi xe',
            occurred_on: '2026-12-06',
          }),
        ],
        [0, 1]
      );
      await dateSheet.unmount();

      // 3. Recovery restores exclusions & edited null-amount items, AND CaptureContext resumes without mic permission
      const sentBatchPayloads: TransactionCreate[] = [];
      let failItem1Once = true;
      const createBatchTx = jest.fn(async (payload: TransactionCreate) => {
        sentBatchPayloads.push({ ...payload });
        if (payload.note === 'Khoản thiếu tiền' && failItem1Once) {
          failItem1Once = false;
          throw new ApiError({
            code: 'TIMEOUT',
            status: 504,
            retryable: true,
            message: 'Timeout',
          });
        }
        return {
          id: `batch-${sentBatchPayloads.length}`,
          amount: payload.amount,
          kind: 'expense' as const,
          category: payload.category,
          date: payload.date,
          note: payload.note ?? null,
          idempotency_key: payload.idempotency_key,
          created_at: '2026-12-06T03:00:00Z',
        };
      });

      const batchSnapshot = {
        status: 'authenticated' as const,
        isApiConfigured: true,
        authMode: { kind: 'authenticated' as const },
        student: {
          id: 'student-A',
          email: 'a@hcmus.edu.vn',
          role: 'authenticated',
          authMode: 'authenticated' as const,
        },
        error: null,
        canRetryRestore: false,
        apiBaseUrl: 'http://localhost:8000',
      };
      const batchRuntime: CarentaRuntime = {
        getSnapshot: () => batchSnapshot,
        subscribe: () => () => {},
        restore: async () => {},
        signIn: async () => {},
        signOut: async () => {},
        apiClient: {
          getBudgetSummary: jest.fn(async () => ({
            data: {
              cash: 0,
              total_income: 0,
              total_expense: 0,
              unpaid_commitments: 0,
              savings_allocated: 0,
              savings_reserved: 0,
              protected: 0,
              safe_to_spend: 0,
              funding_shortfall: 0,
              days_remaining: 20,
              daily_budget: 0,
              spent_today: 0,
              remaining_today: 0,
              is_overspent_today: false,
              overspent_amount_today: 0,
              subsequent_daily_budget: 0,
              is_period_exhausted: false,
              engine: 'deterministic_zero_llm_math',
            },
            fromCache: false as const,
          })),
          getActiveGoal: jest.fn(async () => {
            throw new Error('none');
          }),
          listTransactions: jest.fn(async () => ({
            data: { items: [], total: 0, total_income: 0, total_expense: 0 },
            fromCache: false as const,
          })),
          createTransaction: createBatchTx,
        } as unknown as CarentaApiClient,
      };

      const adapter = createMockVoiceAdapter();
      const firstSession = await render(
        <AuthProvider runtime={batchRuntime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal
                visible
                onClose={jest.fn()}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 40000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Phở sáng',
                  recognized_text: 'phở sáng 40k, khoản thiếu tiền, khoản bị bỏ 99k',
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
                      description: 'Phở sáng',
                      occurred_on: '2026-12-06',
                      timestamp: null,
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: null,
                      currency: 'VND',
                      category: 'shopping',
                      merchant: null,
                      description: 'Khoản thiếu tiền',
                      occurred_on: '2026-12-06',
                      timestamp: null,
                      uncertain_fields: ['amount'],
                      has_low_confidence: true,
                    },
                    {
                      amount: 99000,
                      currency: 'VND',
                      category: 'other',
                      merchant: null,
                      description: 'Khoản bị bỏ',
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
        </AuthProvider>
      );

      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
        timeout: 3000,
      });

      // Fill missing amount on item 1 and exclude item 2
      await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
      await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-1'), '65000');
      await fireEvent.press(screen.getByTestId('voice-draft-item-save-1'));
      await fireEvent.press(screen.getByTestId('voice-draft-item-toggle-2'));
      expect(screen.getByTestId('voice-draft-item-toggle-2')).toHaveTextContent('Giữ lại');

      // Item 0 saves, edited item 1 times out -> pending batch saved
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy());
      const timedOutKey = sentBatchPayloads[1].idempotency_key;
      await firstSession.unmount();

      // Reopen via CaptureProvider when microphone permission is DENIED:
      // must resume directly without requesting microphone permission!
      const micPermissionSpy = jest.fn(async () => ({
        status: 'denied',
        granted: false,
        canAskAgain: false,
      }));
      const revokedAdapter = createMockVoiceAdapter({
        getPermission: async () => ({ granted: false, canAskAgain: false, status: 'denied' }),
        requestPermission: async () => ({ granted: false, canAskAgain: false, status: 'denied' }),
      });

      function CaptureLauncher() {
        const { startCapture } = useCapture();
        return (
          <Pressable testID="resume-voice-btn" onPress={() => void startCapture('voice')}>
            <Text>Ghi âm</Text>
          </Pressable>
        );
      }

      const resumed = await render(
        <AuthProvider runtime={batchRuntime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <CaptureProvider
                permissionAdapters={{
                  getMicrophone: micPermissionSpy,
                  requestMicrophone: micPermissionSpy,
                }}
              >
                <CaptureLauncher />
                <VoiceCaptureModal adapter={revokedAdapter} />
              </CaptureProvider>
            </VoiceCaptureProvider>
          </LedgerProvider>
        </AuthProvider>
      );

      await act(async () => {
        await fireEvent.press(screen.getByTestId('resume-voice-btn'));
      });

      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-saved-0')).toHaveTextContent('Đã lưu');
        expect(screen.getByTestId('voice-draft-item-pending-1')).toHaveTextContent('Chờ đồng bộ');
      });
      // Mic permission was NEVER requested to resume pending batch
      expect(micPermissionSpy).not.toHaveBeenCalled();
      expect(revokedAdapter.getPermission).not.toHaveBeenCalled();
      // Edited item 1 remains valid (65.000 ₫), excluded item 2 remains excluded ('Giữ lại'), and button shows only 1 item
      expect(screen.getByTestId('voice-draft-item-toggle-2')).toHaveTextContent('Giữ lại');
      expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toHaveTextContent(
        'Xác nhận tất cả (1 khoản)'
      );

      // Confirm retry: sends exact 65k payload with original idempotency_key and NEVER creates excluded item 2
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => expect(createBatchTx).toHaveBeenCalledTimes(3));
      expect(sentBatchPayloads[2]).toEqual({
        kind: 'expense',
        amount: 65000,
        category: 'shopping',
        note: 'Khoản thiếu tiền',
        date: '2026-12-06',
        idempotency_key: timedOutKey,
      });
      expect(sentBatchPayloads.some((p) => p.note === 'Khoản bị bỏ')).toBe(false);

      await resumed.unmount();

      // 4. Clearing explicit preloaded date resets to fallback date, and pending item with null original date keeps frozen payload date across midnight
      const clearedDateConfirm = jest.fn();
      const clearedSheet = await render(
        <VoiceDraftReviewSheet
          draft={{
            amount: 30000,
            currency: 'VND',
            category: 'food',
            merchant: null,
            description: 'Cơm tấm',
            recognized_text: 'cơm tấm 30k, gửi xe 5k',
            occurred_on: '2026-12-01',
            timestamp: null,
            uncertain_fields: ['occurred_on'],
            has_low_confidence: true,
            items: [
              {
                amount: 30000,
                currency: 'VND',
                category: 'food',
                merchant: null,
                description: 'Cơm tấm',
                occurred_on: '2026-12-01',
                timestamp: null,
                uncertain_fields: ['occurred_on'],
                has_low_confidence: true,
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
          fallbackDate="2026-12-06"
          onConfirm={jest.fn()}
          onConfirmMultiple={clearedDateConfirm}
          onCancel={jest.fn()}
        />
      );
      await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
      // Typing an invalid calendar date must NOT show the confirmed date chip label
      await fireEvent.changeText(
        screen.getByTestId('voice-draft-item-date-input-0'),
        '2026-02-30'
      );
      expect(screen.getByTestId('voice-draft-item-confirm-date-0')).not.toHaveTextContent(
        '✓ Đã xác nhận ngày'
      );
      await fireEvent.press(screen.getByTestId('voice-draft-item-confirm-date-0'));
      expect(screen.getByTestId('voice-draft-item-date-error-0')).toBeTruthy();

      await fireEvent.changeText(screen.getByTestId('voice-draft-item-date-input-0'), '');
      await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      expect(clearedDateConfirm).toHaveBeenCalledWith(
        [
          expect.objectContaining({ description: 'Cơm tấm', occurred_on: '2026-12-06' }),
          expect.objectContaining({ description: 'Gửi xe', occurred_on: '2026-12-06' }),
        ],
        [0, 1]
      );
      await clearedSheet.unmount();

      // Next-day recovery displays the frozen payload date (2026-12-06), not today (2026-12-07)
      let failOnceMidnight = true;
      const midnightRuntime: CarentaRuntime = {
        ...batchRuntime,
        apiClient: {
          ...batchRuntime.apiClient,
          createTransaction: jest.fn(async (payload: TransactionCreate) => {
            if (failOnceMidnight) {
              failOnceMidnight = false;
              throw new ApiError({ code: 'TIMEOUT', status: 504, retryable: true, message: 'Timeout' });
            }
            return {
              id: 'midnight-tx',
              amount: payload.amount,
              kind: 'expense' as const,
              category: payload.category,
              date: payload.date,
              note: payload.note ?? null,
              idempotency_key: payload.idempotency_key,
              created_at: '2026-12-06T03:00:00Z',
            };
          }),
        } as unknown as CarentaApiClient,
      };
      const day1Render = await render(
        <AuthProvider runtime={midnightRuntime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal
                visible
                onClose={jest.fn()}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 15000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Trà đá',
                  recognized_text: 'trà đá 15k, bánh mì 20k',
                  occurred_on: null,
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                  items: [
                    {
                      amount: 15000,
                      currency: 'VND',
                      category: 'food',
                      merchant: null,
                      description: 'Trà đá',
                      occurred_on: null,
                      timestamp: null,
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: 20000,
                      currency: 'VND',
                      category: 'food',
                      merchant: null,
                      description: 'Bánh mì',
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
        </AuthProvider>
      );
      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
        timeout: 3000,
      });
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-item-pending-0')).toBeTruthy());

      // Intervening toggle of item 1 MUST NOT overwrite pending item 0's frozen request date (2026-12-06)
      todaySpy.mockReturnValue('2026-12-07');
      await fireEvent.press(screen.getByTestId('voice-draft-item-toggle-1'));
      expect(within(screen.getByTestId('voice-draft-item-0')).getByText(/6 tháng 12, 2026/)).toBeTruthy();
      await day1Render.unmount();

      const day2Render = await render(
        <AuthProvider runtime={midnightRuntime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal visible onClose={jest.fn()} adapter={revokedAdapter} />
            </VoiceCaptureProvider>
          </LedgerProvider>
        </AuthProvider>
      );
      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-pending-0')).toBeTruthy();
        expect(screen.getByTestId('voice-draft-item-toggle-1')).toHaveTextContent('Giữ lại');
        expect(within(screen.getByTestId('voice-draft-item-0')).getByText(/6 tháng 12, 2026/)).toBeTruthy();
      });
      await day2Render.unmount();
    } finally {
      todaySpy.mockRestore();
      clearPendingVoiceBatch();
    }
  });

  it('refreshes open undated draft fallback across midnight and treats single-item 410 IDEMPOTENCY_KEY_DELETED as terminal', async () => {
    clearPendingVoiceBatch();
    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2026-12-06');
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener as (state: AppStateStatus) => void;
        return { remove: jest.fn() };
      });

    try {
      // 1. Live midnight rollover for undated draft remaining open without prop changes
      const onSingleConfirm = jest.fn();
      const liveSheet = await render(
        <VoiceDraftReviewSheet
          draft={{
            amount: 25000,
            currency: 'VND',
            category: 'food',
            merchant: null,
            description: 'Bánh cuốn',
            recognized_text: 'bánh cuốn 25k',
            occurred_on: null,
            timestamp: null,
            uncertain_fields: [],
            has_low_confidence: false,
          }}
          onConfirm={onSingleConfirm}
          onCancel={jest.fn()}
        />
      );
      expect(screen.getByTestId('voice-draft-date')).toHaveTextContent(/6 tháng 12, 2026/);

      todaySpy.mockReturnValue('2026-12-07');
      await act(async () => {
        appStateListener?.('active');
      });
      expect(screen.getByTestId('voice-draft-date')).toHaveTextContent(/7 tháng 12, 2026/);

      await fireEvent.press(screen.getByTestId('voice-draft-confirm-button'));
      expect(onSingleConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ occurred_on: '2026-12-07' })
      );
      await liveSheet.unmount();

      // 2. Single-item 410 IDEMPOTENCY_KEY_DELETED disables confirmation while transient errors keep same key retryable
      let singleAttempt = 0;
      const singlePayloads: TransactionCreate[] = [];
      const singleCreate = jest.fn(async (payload: TransactionCreate) => {
        singleAttempt += 1;
        singlePayloads.push({ ...payload });
        if (singleAttempt === 1) {
          throw new ApiError({
            code: 'TIMEOUT',
            status: 504,
            retryable: true,
            message: 'Timeout',
            userMessage: 'Hết thời gian chờ.',
          });
        }
        throw new ApiError({
          code: 'IDEMPOTENCY_KEY_DELETED',
          status: 410,
          retryable: false,
          message: 'Deleted',
          userMessage: 'Giao dịch này đã bị xóa trước đó nên không được tạo lại.',
        });
      });

      const singleSnap = {
        status: 'authenticated' as const,
        isApiConfigured: true,
        authMode: { kind: 'authenticated' as const },
        student: {
          id: 'student-single',
          email: 's@hcmus.edu.vn',
          role: 'authenticated',
          authMode: 'authenticated' as const,
        },
        error: null,
        canRetryRestore: false,
        apiBaseUrl: 'http://localhost:8000',
      };
      const singleRuntime: CarentaRuntime = {
        getSnapshot: () => singleSnap,
        subscribe: () => () => {},
        restore: async () => {},
        signIn: async () => {},
        signOut: async () => {},
        apiClient: {
          getBudgetSummary: jest.fn(async () => ({
            data: {
              cash: 0,
              total_income: 0,
              total_expense: 0,
              unpaid_commitments: 0,
              savings_allocated: 0,
              savings_reserved: 0,
              protected: 0,
              safe_to_spend: 0,
              funding_shortfall: 0,
              days_remaining: 20,
              daily_budget: 0,
              spent_today: 0,
              remaining_today: 0,
              is_overspent_today: false,
              overspent_amount_today: 0,
              subsequent_daily_budget: 0,
              is_period_exhausted: false,
              engine: 'deterministic_zero_llm_math',
            },
            fromCache: false as const,
          })),
          getActiveGoal: jest.fn(async () => {
            throw new Error('none');
          }),
          listTransactions: jest.fn(async () => ({
            data: { items: [], total: 0, total_income: 0, total_expense: 0 },
            fromCache: false as const,
          })),
          createTransaction: singleCreate,
        } as unknown as CarentaApiClient,
      };

      const adapter = createMockVoiceAdapter();
      const singleRender = await render(
        <AuthProvider runtime={singleRuntime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal
                visible
                onClose={jest.fn()}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 32000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Cơm tấm',
                  recognized_text: 'cơm tấm 32k',
                  occurred_on: '2026-12-06',
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                })}
              />
            </VoiceCaptureProvider>
          </LedgerProvider>
        </AuthProvider>
      );
      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-button')).toBeTruthy(), {
        timeout: 3000,
      });

      // Transient timeout keeps button enabled and preserves idempotency_key
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-button'));
      await waitFor(() => expect(screen.getByText('Hết thời gian chờ.')).toBeTruthy());
      expect(screen.getByTestId('voice-draft-confirm-button')).not.toBeDisabled();

      // Replay hits 410 IDEMPOTENCY_KEY_DELETED -> same key sent, error visible, confirm disabled
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-button'));
      await waitFor(() =>
        expect(
          screen.getByText('Giao dịch này đã bị xóa trước đó nên không được tạo lại.')
        ).toBeTruthy()
      );
      expect(singlePayloads[0].idempotency_key).toEqual(expect.stringMatching(/\S/));
      expect(singlePayloads[1].idempotency_key).toBe(singlePayloads[0].idempotency_key);
      expect(screen.getByTestId('voice-draft-confirm-button')).toBeDisabled();
      await singleRender.unmount();
    } finally {
      appStateSpy.mockRestore();
      todaySpy.mockRestore();
      clearPendingVoiceBatch();
    }
  });

  it('retries single-item uncertain response with original date and idempotency_key even if Vietnam date advances', async () => {
    clearPendingVoiceBatch();
    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2026-12-06');
    const payloads: TransactionCreate[] = [];
    let attempt = 0;

    const runtimeSnap = {
      status: 'authenticated' as const,
      isApiConfigured: true,
      authMode: { kind: 'authenticated' as const },
      student: {
        id: 'student-rollover-retry',
        email: 's@hcmus.edu.vn',
        role: 'authenticated',
        authMode: 'authenticated' as const,
      },
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => runtimeSnap,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: {
            cash: 0,
            total_income: 0,
            total_expense: 0,
            unpaid_commitments: 0,
            savings_allocated: 0,
            savings_reserved: 0,
            protected: 0,
            safe_to_spend: 0,
            funding_shortfall: 0,
            days_remaining: 20,
            daily_budget: 0,
            spent_today: 0,
            remaining_today: 0,
            is_overspent_today: false,
            overspent_amount_today: 0,
            subsequent_daily_budget: 0,
            is_period_exhausted: false,
            engine: 'deterministic_zero_llm_math',
          },
          fromCache: false as const,
        })),
        getActiveGoal: jest.fn(async () => {
          throw new Error('none');
        }),
        listTransactions: jest.fn(async () => ({
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
        })),
        createTransaction: jest.fn(async (payload: TransactionCreate) => {
          attempt += 1;
          payloads.push({ ...payload });
          if (attempt === 1) {
            throw new ApiError({
              code: 'TIMEOUT',
              status: 504,
              retryable: true,
              message: 'Timeout',
              userMessage: 'Hết thời gian chờ.',
            });
          }
          return {
            id: 'tx-rollover-ok',
            amount: payload.amount,
            kind: 'expense' as const,
            category: payload.category,
            date: payload.date,
            note: payload.note ?? null,
            idempotency_key: payload.idempotency_key,
            created_at: '2026-12-06T16:59:00Z',
          };
        }),
      } as unknown as CarentaApiClient,
    };

    try {
      const adapter = createMockVoiceAdapter();
      const onClose = jest.fn();
      const rendered = await render(
        <AuthProvider runtime={runtime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal
                visible
                onClose={onClose}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 42000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Phở bò',
                  recognized_text: 'phở bò 42k',
                  occurred_on: null,
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                })}
              />
            </VoiceCaptureProvider>
          </LedgerProvider>
        </AuthProvider>
      );

      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-button')).toBeTruthy(), {
        timeout: 3000,
      });

      await fireEvent.press(screen.getByTestId('voice-draft-confirm-button'));
      await waitFor(() => expect(screen.getByText('Hết thời gian chờ.')).toBeTruthy());

      // Advance Vietnam date between timeout and retry
      todaySpy.mockReturnValue('2026-12-07');
      expect(screen.getByTestId('voice-draft-date')).toHaveTextContent(
        'Thử lại theo ngày (Chủ Nhật, 6 tháng 12, 2026)'
      );
      expect(screen.getByTestId('voice-draft-date')).not.toHaveTextContent(/Hôm nay/);

      await fireEvent.press(screen.getByTestId('voice-draft-confirm-button'));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

      expect(payloads).toHaveLength(2);
      expect(payloads[0].date).toBe('2026-12-06');
      expect(payloads[0].idempotency_key).toEqual(expect.stringMatching(/\S/));
      expect(payloads[1]).toEqual(payloads[0]);
      await rendered.unmount();
    } finally {
      todaySpy.mockRestore();
      clearPendingVoiceBatch();
    }
  });

  it('keeps user edits separate from pending multi-item attempts, retains confirmed values on success, and restores edit on definitive rejection', async () => {
    clearPendingVoiceBatch();
    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2026-12-06');
    const sentPayloads: TransactionCreate[] = [];
    let callCount = 0;

    const runtimeSnap = {
      status: 'authenticated' as const,
      isApiConfigured: true,
      authMode: { kind: 'authenticated' as const },
      student: {
        id: 'student-multi-edit-preserve',
        email: 's@hcmus.edu.vn',
        role: 'authenticated',
        authMode: 'authenticated' as const,
      },
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => runtimeSnap,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: {
            cash: 0,
            total_income: 0,
            total_expense: 0,
            unpaid_commitments: 0,
            savings_allocated: 0,
            savings_reserved: 0,
            protected: 0,
            safe_to_spend: 0,
            funding_shortfall: 0,
            days_remaining: 20,
            daily_budget: 0,
            spent_today: 0,
            remaining_today: 0,
            is_overspent_today: false,
            overspent_amount_today: 0,
            subsequent_daily_budget: 0,
            is_period_exhausted: false,
            engine: 'deterministic_zero_llm_math',
          },
          fromCache: false as const,
        })),
        getActiveGoal: jest.fn(async () => {
          throw new Error('none');
        }),
        listTransactions: jest.fn(async () => ({
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
        })),
        createTransaction: jest.fn(async (payload: TransactionCreate) => {
          callCount += 1;
          sentPayloads.push({ ...payload });
          // First session: item 0 succeeds, item 1 times out
          if (callCount === 1) {
            return {
              id: 'multi-saved-0',
              amount: payload.amount,
              kind: 'expense' as const,
              category: payload.category,
              date: payload.date,
              note: payload.note ?? null,
              idempotency_key: payload.idempotency_key,
              created_at: '2026-12-06T03:00:00Z',
            };
          }
          if (callCount === 2) {
            throw new ApiError({
              code: 'TIMEOUT',
              status: 504,
              retryable: true,
              message: 'Timeout',
              userMessage: 'Hết thời gian chờ.',
            });
          }
          // Second session retry of item 1 returns definitive 422 rejection
          throw new ApiError({
            code: 'VALIDATION_ERROR',
            status: 422,
            retryable: false,
            message: 'Rejected',
            userMessage: 'Dữ liệu khoản chi không hợp lệ.',
          });
        }),
      } as unknown as CarentaApiClient,
    };

    try {
      const adapter = createMockVoiceAdapter();
      const firstSession = await render(
        <AuthProvider runtime={runtime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal
                visible
                onClose={jest.fn()}
                adapter={adapter}
                parseVoiceCapture={async () => ({
                  amount: 15000,
                  currency: 'VND',
                  category: 'food',
                  merchant: null,
                  description: 'Cà phê',
                  recognized_text: 'cà phê 15k, sách 80k',
                  occurred_on: null,
                  timestamp: null,
                  uncertain_fields: [],
                  has_low_confidence: false,
                  items: [
                    {
                      amount: 15000,
                      currency: 'VND',
                      category: 'food',
                      merchant: null,
                      description: 'Cà phê',
                      occurred_on: null,
                      timestamp: null,
                      uncertain_fields: [],
                      has_low_confidence: false,
                    },
                    {
                      amount: 80000,
                      currency: 'VND',
                      category: 'shopping',
                      merchant: null,
                      description: 'Sách gốc',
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
        </AuthProvider>
      );

      await waitFor(() => expect(screen.getByTestId('voice-recording-bar')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('voice-stop-button'));
      await waitFor(() => expect(screen.getByTestId('voice-draft-confirm-multiple-button')).toBeTruthy(), {
        timeout: 3000,
      });

      // Edit both items before confirming
      await fireEvent.press(screen.getByTestId('voice-draft-item-edit-0'));
      await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-0'), '18000');
      await fireEvent.press(screen.getByTestId('voice-draft-item-save-0'));

      await fireEvent.press(screen.getByTestId('voice-draft-item-edit-1'));
      await fireEvent.changeText(screen.getByTestId('voice-draft-item-amount-input-1'), '95000');
      await fireEvent.press(screen.getByTestId('voice-draft-item-save-1'));

      // Confirm: item 0 succeeds (18.000), item 1 times out (95.000)
      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-saved-0')).toBeTruthy();
        expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy();
      });

      // Saved item 0 retains confirmed request value (18.000) and first request's date (Chủ Nhật, 6 tháng 12, 2026),
      // while editedItems still stores item 1's edit
      expect(within(screen.getByTestId('voice-draft-item-0')).getByText(/18\.000/)).toBeTruthy();
      expect(
        within(screen.getByTestId('voice-draft-item-0')).getByText('Chủ Nhật, 6 tháng 12, 2026')
      ).toBeTruthy();
      const persisted = getPendingVoiceBatch('student-multi-edit-preserve');
      expect(persisted?.editedItems[0]?.amount).toBe(18000);
      expect(persisted?.editedItems[0]?.occurred_on).toBe('2026-12-06');
      expect(persisted?.editedItems[1]?.amount).toBe(95000);
      await firstSession.unmount();

      // Advance Vietnam date before reopening the modal
      todaySpy.mockReturnValue('2026-12-07');

      // Recover in a new modal session and trigger definitive rejection on item 1
      const resumed = await render(
        <AuthProvider runtime={runtime}>
          <LedgerProvider initialTransactions={[]}>
            <VoiceCaptureProvider>
              <VoiceCaptureModal visible onClose={jest.fn()} adapter={adapter} />
            </VoiceCaptureProvider>
          </LedgerProvider>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId('voice-draft-item-saved-0')).toBeTruthy();
        expect(screen.getByTestId('voice-draft-item-pending-1')).toBeTruthy();
        expect(within(screen.getByTestId('voice-draft-item-0')).getByText(/18\.000/)).toBeTruthy();
        expect(
          within(screen.getByTestId('voice-draft-item-0')).getByText('Chủ Nhật, 6 tháng 12, 2026')
        ).toBeTruthy();
      });

      await fireEvent.press(screen.getByTestId('voice-draft-confirm-multiple-button'));
      await waitFor(() =>
        expect(screen.getByText('Dữ liệu khoản chi không hợp lệ.')).toBeTruthy()
      );

      // Pending lock cleared and user's edited value (95.000) is restored for correction (not reverted to 80.000)
      expect(screen.queryByTestId('voice-draft-item-pending-1')).toBeNull();
      expect(within(screen.getByTestId('voice-draft-item-1')).getByText(/95\.000/)).toBeTruthy();
      expect(screen.getByTestId('voice-draft-item-edit-1')).toBeTruthy();
      expect(sentPayloads[2]).toEqual(sentPayloads[1]);
      await resumed.unmount();
    } finally {
      todaySpy.mockRestore();
      clearPendingVoiceBatch();
    }
  });
});
