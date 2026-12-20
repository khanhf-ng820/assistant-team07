import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { Image } from 'react-native';
import ReceiptCaptureScreen from '../app/capture/ocr';
import { parseReceiptOcrDraft, type TransactionCreate } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AiConfirmationModal } from '../src/components/ai-confirmation/AiConfirmationModal';
import { LedgerProvider } from '../src/context/LedgerContext';

const mockExtractReceipt = jest.fn();
const mockCreateTransaction = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
const mockAuth = {
  isApiConfigured: true,
  status: 'local_dev',
  apiClient: {
    extractReceipt: mockExtractReceipt,
    createTransaction: mockCreateTransaction,
    getBudgetSummary: async () => ({
      data: { cash: 0, unpaid_commitments: 0, savings_reserved: 0, total_income: 0, total_expense: 0 },
    }),
    getActiveGoal: async () => null,
  },
};
const mockDelete = jest.fn();
const mockRequestCamera = jest.fn();
const mockTakePicture = jest.fn();
const mockResize = jest.fn();
const mockSave = jest.fn(async () => ({ uri: 'file:///cache/resized.jpg' }));
let mockCameraGranted = false;

jest.mock('expo-camera', () => {
  const React = require('react');
  return {
    CameraView: React.forwardRef(function MockCamera({ onCameraReady }: { onCameraReady: () => void }, ref: unknown) {
      React.useImperativeHandle(ref, () => ({ takePictureAsync: mockTakePicture }), []);
      React.useEffect(() => { onCameraReady(); }, []);
      return null;
    }),
    useCameraPermissions: () => [{ granted: mockCameraGranted, canAskAgain: true }, mockRequestCamera],
  };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn((uri: string) => ({
    exists: true,
    size: uri.endsWith('large.jpg') ? 6 * 1024 * 1024 : 16,
    base64: async () => uri.endsWith('resized.jpg') ? 'resized-image' : 'fixture-image',
    delete: mockDelete,
  })),
}));

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => ({ resize: mockResize, renderAsync: async () => ({ saveAsync: mockSave }) }) },
  SaveFormat: { JPEG: 'jpeg' },
}));

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => mockCanGoBack, back: jest.fn(), replace: mockReplace }),
  useFocusEffect: (callback: () => void | (() => void)) => require('react').useEffect(callback, [callback]),
}));

jest.mock('../src/auth/AuthContext', () => ({
  useAuth: () => mockAuth,
  useOptionalAuth: () => mockAuth,
}));

function renderReceiptCapture() {
  return render(
    <LedgerProvider>
      <ReceiptCaptureScreen />
      <AiConfirmationModal />
    </LedgerProvider>
  );
}

const output = {
  document_type: 'bank_transfer',
  amount: 35000,
  currency: 'VND',
  merchant: null,
  description: 'Bữa trưa',
  category: 'food',
  occurred_on: '2026-11-26',
  timestamp: null,
  confidence: { amount: 0.9, merchant: 0, description: 0.8, category: 0.8, timestamp: 0 },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  mockCameraGranted = false;
  mockExtractReceipt.mockResolvedValue(parseReceiptOcrDraft(output));
  mockCreateTransaction.mockImplementation(async (payload: TransactionCreate) => ({
    ...payload,
    id: 'confirmed-receipt',
    created_at: '2026-11-26T05:00:00.000Z',
  }));
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false, assets: [{ uri: 'file:///cache/transfer.png', width: 100, height: 100 }],
  });
});

it('captures a photo once the camera is ready and lets the user discard it', async () => {
  mockCameraGranted = true;
  mockTakePicture.mockResolvedValue({ uri: 'file:///cache/receipt.jpg' });
  await renderReceiptCapture();
  await fireEvent.press(screen.getByRole('button', { name: 'Mở camera' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Chụp ảnh' }));

  expect(mockTakePicture).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Ảnh đã chọn')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Bỏ ảnh' }));
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockExtractReceipt).not.toHaveBeenCalled();
});

it('keeps an edited receipt after closing and reopening, then saves it once on confirmation', async () => {
  await renderReceiptCapture();
  await fireEvent.press(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' }));
  expect(screen.getByLabelText('Ảnh đã chọn')).toBeVisible();
  expect(mockExtractReceipt).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Đọc ảnh bằng AI' }));

  expect(mockExtractReceipt).toHaveBeenCalledWith('fixture-image', { signal: expect.any(AbortSignal) });
  const confirmation = within(screen.getByTestId('ai-confirmation-modal'));
  expect(confirmation.getByText('35.000 ₫')).toBeVisible();
  expect(confirmation.getByTestId('ai-confirm-submit-button')).toBeEnabled();
  expect(mockCreateTransaction).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);

  await fireEvent.press(confirmation.getByTestId('ai-quick-edit-button'));
  for (const key of ['delete', 'delete', 'delete', 'delete', 'delete', '4', '0', '000']) {
    await fireEvent.press(screen.getByTestId(`numpad-key-${key}`));
  }
  await fireEvent.press(screen.getByTestId('quick-edit-apply-button'));
  expect(confirmation.getByTestId('ai-confirm-amount')).toHaveTextContent('40.000 ₫');
  expect(mockCreateTransaction).not.toHaveBeenCalled();

  await fireEvent.press(confirmation.getByRole('button', { name: 'Đóng xác nhận AI' }));
  expect(screen.getByRole('header', { name: 'Bản nháp từ ảnh' })).toBeVisible();
  expect(screen.getByText('Chuyển khoản')).toBeVisible();
  expect(screen.getByText('40.000 ₫')).toBeVisible();
  expect(mockCreateTransaction).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Kiểm tra và xác nhận' }));
  expect(screen.getByTestId('ai-confirm-amount')).toHaveTextContent('40.000 ₫');
  await fireEvent.press(screen.getByTestId('ai-confirm-submit-button'));
  expect(mockCreateTransaction).toHaveBeenCalledTimes(1);
  expect(mockCreateTransaction).toHaveBeenCalledWith({
    amount: 40000, kind: 'expense', category: 'food', date: '2026-11-26', note: 'Bữa trưa',
    idempotency_key: expect.any(String),
  });
  expect(screen.queryByTestId('ai-confirmation-modal')).toBeNull();
  expect(mockReplace).toHaveBeenCalledWith('/stats');
});

it('falls back to / (Menu home) when pressing back with no navigation stack', async () => {
  mockCanGoBack = false;
  await renderReceiptCapture();
  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));

  expect(mockReplace).toHaveBeenCalledWith('/');
});

it('keeps the preview available after a transient OCR failure and accepts a retry', async () => {
  mockExtractReceipt.mockRejectedValueOnce(new ApiError({
    code: 'OCR_TIMEOUT', message: 'Timed out', retryable: true, userMessage: 'Hãy thử lại.',
  }));
  await renderReceiptCapture();
  await fireEvent.press(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Đọc ảnh bằng AI' }));

  expect(screen.getByText('Hãy thử lại.')).toBeVisible();
  expect(screen.getByLabelText('Ảnh đã chọn')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Nhập thủ công' })).toBeEnabled();
  expect(screen.queryByTestId('ai-confirmation-modal')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Đọc ảnh bằng AI' }));
  expect(screen.getByTestId('ai-confirmation-modal')).toBeVisible();
});

it('resizes an oversized portrait image before upload and removes both cached copies', async () => {
  const size = jest.spyOn(Image, 'getSize').mockImplementation(async () => ({ width: 3000, height: 4000 }));
  jest.mocked(launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false, assets: [{ uri: 'file:///cache/large.jpg', width: 3000, height: 4000 }],
  });
  try {
    await renderReceiptCapture();
    await fireEvent.press(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Đọc ảnh bằng AI' }));

    expect(mockResize).toHaveBeenCalledWith({ width: null, height: 2400 });
    expect(mockSave).toHaveBeenCalledWith({ compress: 0.8, format: 'jpeg' });
    expect(mockExtractReceipt).toHaveBeenCalledWith('resized-image', { signal: expect.any(AbortSignal) });
    expect(mockDelete).toHaveBeenCalledTimes(2);
  } finally {
    size.mockRestore();
  }
});

it('keeps gallery selection available when camera permission is denied', async () => {
  mockRequestCamera.mockResolvedValue({ granted: false, canAskAgain: true });
  await renderReceiptCapture();

  await fireEvent.press(screen.getByRole('button', { name: 'Mở camera' }));

  expect(screen.getByRole('alert')).toHaveTextContent('Bạn có thể cấp quyền camera hoặc chọn ảnh từ thư viện.');
  expect(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' })).toBeEnabled();
});

it('rejects malformed receipt amounts and confidence scores', () => {
  expect(() => parseReceiptOcrDraft({ ...output, amount: '35000' })).toThrow();
  expect(() => parseReceiptOcrDraft({ ...output, confidence: { ...output.confidence, amount: 2 } })).toThrow();
});
