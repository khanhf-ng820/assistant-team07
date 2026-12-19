export type ApiErrorCode =
  | 'CONFIG_MISSING'
  | 'NETWORK_UNAVAILABLE'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'UNEXPECTED_RESPONSE'
  | 'AUTH_REQUIRED'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_TOKEN_EXPIRED'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_SERVICE_UNAVAILABLE'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'CONFLICT'
  | 'HABIT_STALE'
  | 'PAYLOAD_TOO_LARGE'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'OCR_RATE_LIMITED'
  | 'OCR_INVALID_IMAGE'
  | 'OCR_IMAGE_TOO_LARGE'
  | 'OCR_UNSUPPORTED_UPLOAD'
  | 'OCR_UPLOAD_INTERRUPTED'
  | 'OCR_NOT_CONFIGURED'
  | 'OCR_TIMEOUT'
  | 'OCR_UNAVAILABLE'
  | 'OCR_FAILED'
  | 'OCR_INVALID_RESULT'
  | 'TRIGGER_NOT_FOUND'
  | 'SCHEDULER_SECRET_UNCONFIGURED'
  | 'SCHEDULER_FORBIDDEN'
  | 'GATEWAY_TIMEOUT'
  | 'INTERNAL_ERROR'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR'
  | 'VOICE_AUDIO_TOO_LARGE'
  | 'VOICE_UNSUPPORTED_MEDIA_TYPE'
  | 'VOICE_INVALID_AUDIO'
  | 'VOICE_DURATION_EXCEEDED'
  | 'VOICE_RATE_LIMITED'
  | 'VOICE_DAILY_QUOTA_EXCEEDED'
  | 'VOICE_PARSER_UNAVAILABLE'
  | 'VOICE_PROVIDER_UNAVAILABLE'
  | 'VOICE_PROVIDER_ERROR'
  | 'VOICE_TIMEOUT'
  | 'STORAGE_READ_FAILED'
  | 'STORAGE_WRITE_FAILED'
  | 'STORAGE_CLEAR_FAILED'
  | 'LARGE_AMOUNT_CONFIRMATION_REQUIRED'
  | 'TRANSACTION_DATE_IN_FUTURE'
  | 'LEDGER_LIMIT_EXCEEDED'
  | 'IDEMPOTENCY_KEY_DELETED';

export interface ApiErrorOptions {
  code: ApiErrorCode | (string & {});
  message: string;
  status?: number;
  requestId?: string;
  ledgerRevision?: number;
  retryable: boolean;
  userMessage?: string;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly requestId?: string;
  readonly ledgerRevision?: number;
  readonly retryable: boolean;
  readonly userMessage: string;

  constructor(options: ApiErrorOptions) {
    super(options.message);
    this.name = 'ApiError';
    this.code = options.code;
    this.status = options.status;
    this.requestId = options.requestId;
    this.ledgerRevision = options.ledgerRevision;
    this.retryable = options.retryable;
    this.userMessage = options.userMessage ?? options.message;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export function isOfflineFallbackError(value: unknown): value is ApiError {
  return isApiError(value) && (value.code === 'NETWORK_UNAVAILABLE' || value.code === 'TIMEOUT');
}

export function formatApiError(
  err: unknown,
  fallbackMessage = 'Không thể thực hiện thao tác. Vui lòng thử lại.'
): string {
  if (isApiError(err)) {
    return err.userMessage;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallbackMessage;
}

export function createAbortedError(): ApiError {
  return new ApiError({
    code: 'ABORTED',
    message: 'Request cancelled.',
    retryable: false,
  });
}

const VIETNAMESE_CODE_MESSAGES: Record<string, string> = {
  CHAT_UNAVAILABLE: 'Trợ lý Gemini chưa được cấu hình trên máy chủ CARENTA.',
  CHAT_TIMEOUT: 'Gemini phản hồi quá lâu. Bạn có thể thử lại.',
  CHAT_PROVIDER_ERROR: 'Hiện không thể kết nối với Gemini. Vui lòng thử lại.',
  CHAT_EMPTY_RESPONSE: 'Gemini chưa trả được câu trả lời. Vui lòng thử lại.',
  CHAT_NOT_FOUND: 'Cuộc trò chuyện đã hết hạn. Bấm Mới để bắt đầu lại.',
  CHAT_SESSION_LIMIT: 'Có quá nhiều cuộc trò chuyện đang mở. Vui lòng thử lại sau.',
  CHAT_CONSENT_PENDING: 'Hãy xử lý yêu cầu cấp quyền trước khi hỏi tiếp.',
  CHAT_CONSENT_INVALID: 'Yêu cầu cấp quyền đã hết hiệu lực. Hãy kết thúc cuộc trò chuyện.',
  CHAT_BUSY: 'Trợ lý đang xử lý yêu cầu trước đó.',
  CHAT_TURN_LIMIT: 'Cuộc trò chuyện đã đạt giới hạn. Bấm Mới để bắt đầu lại.',
  OCR_INVALID_IMAGE: 'Ảnh không đọc được. Hãy chọn ảnh JPEG hoặc PNG rõ nét.',
  OCR_IMAGE_TOO_LARGE: 'Ảnh phải có dung lượng tối đa 5 MB.',
  OCR_UNSUPPORTED_UPLOAD: 'Định dạng tải ảnh lên chưa được hỗ trợ.',
  OCR_UPLOAD_INTERRUPTED: 'Ảnh chưa được gửi hết. Vui lòng thử lại.',
  OCR_NOT_CONFIGURED: 'Máy chủ chưa cấu hình đọc ảnh.',
  OCR_RATE_LIMITED: 'Đã hết lượt đọc ảnh hôm nay. Bạn có thể thử lại vào ngày mai.',
  OCR_TIMEOUT: 'Đọc ảnh mất quá nhiều thời gian. Bạn có thể thử lại.',
  OCR_UNAVAILABLE: 'Dịch vụ đọc ảnh đang gián đoạn. Bạn có thể thử lại.',
  OCR_FAILED: 'Máy chủ không thể đọc ảnh lúc này.',
  OCR_INVALID_RESULT: 'Chưa đọc được kết quả đáng tin cậy. Hãy thử ảnh rõ hơn.',
  AUTH_REQUIRED: 'Vui lòng đăng nhập để tiếp tục.',
  AUTH_INVALID_CREDENTIALS: 'Email hoặc mật khẩu chưa đúng.',
  AUTH_TOKEN_EXPIRED: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
  AUTH_INVALID_TOKEN: 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại.',
  AUTH_SERVICE_UNAVAILABLE: 'Dịch vụ xác thực tạm thời gián đoạn, vui lòng thử lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy dữ liệu yêu cầu.',
  BAD_REQUEST: 'Yêu cầu không hợp lệ.',
  CONFLICT: 'Dữ liệu xung đột với trạng thái hiện tại.',
  HABIT_STALE: 'Gợi ý này đã hết hạn hoặc khoản chi đã được ghi.',
  PAYLOAD_TOO_LARGE: 'Tệp âm thanh vượt quá giới hạn 2 MB.',
  VALIDATION_ERROR: 'Dữ liệu nhập chưa hợp lệ, vui lòng kiểm tra lại.',
  RATE_LIMITED: 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.',
  TRIGGER_NOT_FOUND: 'Không tìm thấy gợi ý hoặc cảnh báo này.',
  SCHEDULER_SECRET_UNCONFIGURED: 'Bộ lập lịch hệ thống chưa được cấu hình.',
  SCHEDULER_FORBIDDEN: 'Bạn không có quyền kích hoạt tác vụ hệ thống.',
  GATEWAY_TIMEOUT: 'Xử lý yêu cầu quá thời gian, vui lòng thử lại.',
  INTERNAL_ERROR: 'Máy chủ đang gặp sự cố, vui lòng thử lại sau.',
  SERVER_ERROR: 'Máy chủ đang bận, vui lòng thử lại sau.',
  VOICE_AUDIO_TOO_LARGE: 'Đoạn ghi âm vượt quá giới hạn 2 MB, vui lòng ghi ngắn hơn.',
  VOICE_UNSUPPORTED_MEDIA_TYPE: 'Định dạng âm thanh không được hỗ trợ.',
  VOICE_INVALID_AUDIO: 'Tệp ghi âm không hợp lệ hoặc bị hỏng, vui lòng thử lại.',
  VOICE_DURATION_EXCEEDED: 'Đoạn ghi âm vượt quá giới hạn 30 giây.',
  VOICE_RATE_LIMITED:
    'Vui lòng thử lại sau ít phút hoặc nhập tay.',
  VOICE_PARSER_UNAVAILABLE:
    'Dịch vụ nhận diện giọng nói tạm thời chưa sẵn sàng, vui lòng thử lại hoặc nhập tay.',
  VOICE_PROVIDER_UNAVAILABLE:
    'Dịch vụ nhận diện giọng nói tạm thời gián đoạn, vui lòng thử lại hoặc nhập tay.',
  VOICE_PROVIDER_ERROR:
    'Dịch vụ nhận diện giọng nói gặp sự cố, vui lòng thử lại hoặc nhập tay.',
  VOICE_TIMEOUT: 'Xử lý giọng nói quá thời gian, vui lòng thử lại.',
  VOICE_DAILY_QUOTA_EXCEEDED:
    'Bạn đã đạt giới hạn ghi âm hàng ngày. Vui lòng thử lại vào ngày mai hoặc nhập tay.',
  STORAGE_READ_FAILED: 'Không thể đọc phiên đăng nhập từ bộ nhớ bảo mật. Vui lòng thử lại.',
  STORAGE_WRITE_FAILED: 'Không thể lưu phiên đăng nhập vào bộ nhớ bảo mật. Vui lòng thử lại.',
  STORAGE_CLEAR_FAILED: 'Không thể xóa phiên đăng nhập khỏi bộ nhớ bảo mật. Vui lòng thử đăng xuất lại.',
  LARGE_AMOUNT_CONFIRMATION_REQUIRED:
    'Số tiền này lớn bất thường. Vui lòng kiểm tra lại và xác nhận nếu đúng.',
  TRANSACTION_DATE_IN_FUTURE: 'Không thể ghi giao dịch cho ngày trong tương lai.',
  LEDGER_LIMIT_EXCEEDED: 'Số tiền vượt quá giới hạn mà ứng dụng hỗ trợ.',
  IDEMPOTENCY_KEY_DELETED: 'Giao dịch này đã bị xóa trước đó nên không được tạo lại.',
};

const STORAGE_FALLBACK_MESSAGES: Record<
  'STORAGE_READ_FAILED' | 'STORAGE_WRITE_FAILED' | 'STORAGE_CLEAR_FAILED',
  string
> = {
  STORAGE_READ_FAILED: 'Failed to read persisted Auth Session.',
  STORAGE_WRITE_FAILED: 'Failed to persist Auth Session.',
  STORAGE_CLEAR_FAILED: 'Failed to clear persisted Auth Session.',
};

export function createStorageError(
  code: 'STORAGE_READ_FAILED' | 'STORAGE_WRITE_FAILED' | 'STORAGE_CLEAR_FAILED',
  cause?: unknown
): ApiError {
  return new ApiError({
    code,
    message: cause instanceof Error && cause.message ? cause.message : STORAGE_FALLBACK_MESSAGES[code],
    retryable: true,
    userMessage: VIETNAMESE_CODE_MESSAGES[code],
  });
}

function defaultCodeForStatus(status: number): ApiErrorCode {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 410) return 'IDEMPOTENCY_KEY_DELETED';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 504) return 'GATEWAY_TIMEOUT';
  if (status >= 500) return 'SERVER_ERROR';
  return 'HTTP_ERROR';
}

function localizedUserMessage(code: string, status: number, fields?: string): string {
  if (code === 'VALIDATION_ERROR' && fields) {
    return `Dữ liệu không hợp lệ (${fields}). Vui lòng kiểm tra lại.`;
  }
  return (
    VIETNAMESE_CODE_MESSAGES[code] ??
    (status >= 500 || status === 429
      ? 'Máy chủ đang bận, vui lòng thử lại sau.'
      : 'Không thể hoàn tất yêu cầu.')
  );
}

function parseValidationDetails(items: unknown[]): { message: string; fields?: string } {
  const fieldsList = items
    .map((item) => {
      if (!item || typeof item !== 'object') return '';
      const loc = 'loc' in item && Array.isArray(item.loc)
        ? item.loc.filter((part) => part !== 'body').join('.')
        : '';
      return loc;
    })
    .filter(Boolean);

  const first = items[0];
  let message = 'Request validation failed';
  if (first && typeof first === 'object' && 'msg' in first && typeof first.msg === 'string') {
    const firstField = fieldsList[0] ?? '';
    message = firstField ? `${firstField}: ${first.msg}` : first.msg;
  }
  return {
    message,
    fields: fieldsList.length > 0 ? fieldsList.slice(0, 3).join(', ') : undefined,
  };
}

export function normalizeHttpError(
  status: number,
  body: unknown,
  headerRequestId?: string,
  ledgerRevision?: number
): ApiError {
  const retryable = status >= 500 || status === 429;

  if (body && typeof body === 'object') {
    if ('error' in body && body.error && typeof body.error === 'object') {
      const errObj = body.error as Record<string, unknown>;
      const code =
        typeof errObj.code === 'string' && errObj.code ? errObj.code : defaultCodeForStatus(status);
      const message =
        typeof errObj.message === 'string' && errObj.message
          ? errObj.message
          : `Request failed (${status})`;
      const requestId =
        typeof errObj.request_id === 'string' && errObj.request_id
          ? errObj.request_id
          : headerRequestId;
      return new ApiError({
        code,
        message,
        status,
        requestId,
        ledgerRevision,
        retryable,
        userMessage: localizedUserMessage(code, status),
      });
    }

    if ('detail' in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === 'string' && detail) {
        const code = defaultCodeForStatus(status);
        return new ApiError({
          code,
          message: detail,
          status,
          requestId: headerRequestId,
          ledgerRevision,
          retryable,
          userMessage: localizedUserMessage(code, status),
        });
      }
      if (Array.isArray(detail)) {
        const parsed = parseValidationDetails(detail);
        const code = status === 422 ? 'VALIDATION_ERROR' : defaultCodeForStatus(status);
        return new ApiError({
          code,
          message: parsed.message,
          status,
          requestId: headerRequestId,
          ledgerRevision,
          retryable,
          userMessage: localizedUserMessage(code, status, parsed.fields),
        });
      }
    }
  }

  const code = defaultCodeForStatus(status);
  return new ApiError({
    code,
    message: `Request failed (${status})`,
    status,
    requestId: headerRequestId,
    ledgerRevision,
    retryable,
    userMessage: localizedUserMessage(code, status),
  });
}

function extractAuthErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (typeof rec.error_description === 'string' && rec.error_description) {
      return rec.error_description;
    }
    if (typeof rec.msg === 'string' && rec.msg) return rec.msg;
    if (typeof rec.message === 'string' && rec.message) return rec.message;
  }
  return `Authentication failed (${status}).`;
}

export function normalizeSupabaseAuthError(
  status: number,
  body: unknown,
  operation: 'signin' | 'refresh'
): ApiError {
  const message = extractAuthErrorMessage(body, status);
  const isTransient = status >= 500 || status === 429;

  if (operation === 'refresh') {
    return new ApiError({
      code: isTransient ? 'SERVER_ERROR' : 'AUTH_TOKEN_EXPIRED',
      message,
      status,
      retryable: isTransient,
      userMessage: isTransient
        ? 'Dịch vụ xác thực đang bận, vui lòng thử lại sau.'
        : VIETNAMESE_CODE_MESSAGES.AUTH_TOKEN_EXPIRED,
    });
  }

  const isCreds = status === 400 || status === 401;
  return new ApiError({
    code: isCreds ? 'AUTH_INVALID_CREDENTIALS' : isTransient ? 'SERVER_ERROR' : 'HTTP_ERROR',
    message,
    status,
    retryable: isTransient,
    userMessage: isCreds
      ? VIETNAMESE_CODE_MESSAGES.AUTH_INVALID_CREDENTIALS
      : isTransient
        ? 'Dịch vụ xác thực đang bận, vui lòng thử lại sau.'
        : message,
  });
}

const TRANSPORT_SCOPE_MESSAGES: Record<'backend' | 'auth', Partial<Record<'TIMEOUT' | 'NETWORK_UNAVAILABLE', string>>> = {
  backend: {
    TIMEOUT: 'Kết nối quá thời gian. Vui lòng thử lại.',
    NETWORK_UNAVAILABLE: 'Không thể kết nối máy chủ. Kiểm tra mạng LAN và thử lại.',
  },
  auth: {
    TIMEOUT: 'Kết nối đăng nhập quá thời gian. Vui lòng thử lại.',
    NETWORK_UNAVAILABLE: 'Không thể kết nối dịch vụ đăng nhập. Kiểm tra mạng và thử lại.',
  },
};

export function localizeTransportError(error: ApiError, scope: 'backend' | 'auth'): ApiError {
  if (error.code !== 'TIMEOUT' && error.code !== 'NETWORK_UNAVAILABLE') {
    return error;
  }
  const userMessage = TRANSPORT_SCOPE_MESSAGES[scope][error.code];
  if (!userMessage) return error;
  return new ApiError({
    code: error.code,
    message: error.message,
    status: error.status,
    requestId: error.requestId,
    retryable: error.retryable,
    userMessage,
  });
}
