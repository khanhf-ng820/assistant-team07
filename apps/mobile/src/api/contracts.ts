import { CATEGORIES, type CategoryId } from '../types/transaction';
import { ApiError } from './errors';

export interface HealthResponse {
  status: 'ok';
  service: 'carenta-api';
}

export interface AuthIdentity {
  user_id: string;
  email: string | null;
  role: string;
  auth_mode: 'supabase_jwt' | 'local_dev';
}

export type ChatScope = 'spending' | 'history' | 'income' | 'budget' | 'savings' | 'routine';
export type ChatConsentDecision = 'once' | 'conversation' | 'deny';

export interface ChatRequestedData {
  scope: ChatScope;
  label: string;
  tool_label: string;
  parameters: Record<string, string | number>;
}

export interface ChatConsentPrompt {
  request_id: string;
  data: ChatRequestedData[];
}

export interface ChatMessageRequest {
  conversation_id?: string;
  message: string;
  /** Kept on the server for this chat; Gemini reads it only after the student agrees. */
  device?: DeviceContext;
}

export interface DeviceHabit {
  title: string;
  amount: number | null;
  weekdays: number[];
  part_of_day: string | null;
}

export interface DevicePlan {
  title: string;
  kind: TransactionKind;
  amount: number;
  start_date: string;
  end_date: string;
  weekdays: number[];
}

export interface DeviceFixedItem {
  title: string;
  kind: TransactionKind;
  amount: number;
  day: number;
}

/** What only the phone knows (ADR-0007). */
export interface DeviceContext {
  habits: DeviceHabit[];
  plans: DevicePlan[];
  fixed_items: DeviceFixedItem[];
  auto_save: boolean | null;
  daily_limit: number | null;
  today_limit: number | null;
}

export interface ChatConsentRequest {
  conversation_id: string;
  request_id: string;
  decision: ChatConsentDecision;
}

export interface ChatCategorySummary {
  category: string;
  amount: number;
  share_pct: number;
}

export type ChatActionType =
  | 'navigate' | 'set_goal' | 'set_daily_limit' | 'set_day_limit' | 'save_money' | 'withdraw_savings' | 'add_plan'
  | 'update_plan' | 'remove_plan' | 'add_habit' | 'update_habit' | 'remove_habit' | 'record' | 'remove_entry'
  | 'set_fixed_item' | 'remove_fixed_item' | 'skip_plan_day' | 'set_profile' | 'set_theme' | 'set_bubble' | 'set_auto_save'
  | 'set_notifications' | 'set_balance_visible' | 'set_reminder_time' | 'set_habit_active';

/** Something Gemini proposes; the student confirms it in the app before anything changes. */
export interface ChatAction {
  type: ChatActionType;
  title?: string | null;
  amount?: number | null;
  /** set_daily_limit and set_day_limit: go back to the calculated allowance. */
  clear_limit?: boolean | null;
  /** withdraw_savings only: the reason the student gave, if any. */
  reason?: string | null;
  kind?: TransactionKind | null;
  category?: CategoryId | null;
  start_date?: string | null;
  end_date?: string | null;
  deadline?: string | null;
  weekdays?: number[] | null;
  part_of_day?: string | null;
  route?: string | null;
  destination?: string | null;
  /** set_fixed_item: day of the month. */
  day?: number | null;
  enabled?: boolean | null;
  theme?: 'light' | 'dark' | null;
  /** set_reminder_time: HH:mm. */
  time?: string | null;
  full_name?: string | null;
  school?: string | null;
  occupation?: string | null;
}

export interface ChatTurnResponse {
  conversation_id: string;
  granted_scopes: ChatScope[];
  status: 'answer' | 'consent_required';
  text: string | null;
  consent: ChatConsentPrompt | null;
  category_breakdown: ChatCategorySummary[];
  actions?: ChatAction[];
}

function parseChatScope(value: unknown): ChatScope {
  switch (value) {
    case 'spending': case 'history': case 'income': case 'budget': case 'savings': case 'routine':
      return value;
    default:
      return unexpected('Unknown chat data permission');
  }
}

const CHAT_ACTION_TYPES: ReadonlySet<string> = new Set<ChatActionType>([
  'navigate', 'set_goal', 'set_daily_limit', 'set_day_limit', 'save_money', 'withdraw_savings', 'add_plan', 'update_plan',
  'remove_plan', 'add_habit', 'update_habit', 'remove_habit', 'record', 'remove_entry', 'set_fixed_item', 'remove_fixed_item',
  'skip_plan_day', 'set_profile', 'set_theme', 'set_bubble', 'set_auto_save', 'set_notifications', 'set_balance_visible',
  'set_reminder_time', 'set_habit_active',
]);

function parseChatAction(value: unknown): ChatAction {
  const label = 'ChatAction';
  const row = asRecord(value, label);
  const type = asString(row, 'type', label);
  if (!CHAT_ACTION_TYPES.has(type)) unexpected('Unknown chat action');
  if (row.amount !== null && row.amount !== undefined) {
    const amount = asSafeInteger(row, 'amount', label);
    if (amount < 1 || amount > MAX_VND_AMOUNT) unexpected('Invalid chat action amount');
  }
  if (row.kind !== null && row.kind !== undefined && row.kind !== 'expense' && row.kind !== 'income') {
    unexpected('Invalid chat action kind');
  }
  if (row.category !== null && row.category !== undefined && !VALID_VOICE_CATEGORIES.has(String(row.category))) {
    unexpected('Invalid chat action category');
  }
  if (row.clear_limit !== null && row.clear_limit !== undefined && typeof row.clear_limit !== 'boolean') {
    unexpected('Invalid chat action clear_limit');
  }
  if (row.day !== null && row.day !== undefined) {
    const day = asSafeInteger(row, 'day', label);
    if (day < 1 || day > 31) unexpected('Invalid chat action day');
  }
  if (row.enabled !== null && row.enabled !== undefined && typeof row.enabled !== 'boolean') {
    unexpected('Invalid chat action enabled');
  }
  if (row.theme !== null && row.theme !== undefined && row.theme !== 'light' && row.theme !== 'dark') {
    unexpected('Invalid chat action theme');
  }
  const weekdays = row.weekdays ?? null;
  if (weekdays !== null && !(Array.isArray(weekdays) && weekdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6))) {
    unexpected('Invalid chat action weekdays');
  }
  return {
    type: type as ChatActionType,
    title: asNullableString(row, 'title', label) ?? null,
    amount: (row.amount ?? null) as number | null,
    clear_limit: (row.clear_limit ?? null) as boolean | null,
    reason: asNullableString(row, 'reason', label) ?? null,
    kind: (row.kind ?? null) as TransactionKind | null,
    category: (row.category ?? null) as CategoryId | null,
    start_date: asNullableString(row, 'start_date', label) ?? null,
    end_date: asNullableString(row, 'end_date', label) ?? null,
    deadline: asNullableString(row, 'deadline', label) ?? null,
    weekdays: weekdays as number[] | null,
    part_of_day: asNullableString(row, 'part_of_day', label) ?? null,
    route: asNullableString(row, 'route', label) ?? null,
    destination: asNullableString(row, 'destination', label) ?? null,
    day: (row.day ?? null) as number | null,
    enabled: (row.enabled ?? null) as boolean | null,
    theme: (row.theme ?? null) as 'light' | 'dark' | null,
    time: asNullableString(row, 'time', label) ?? null,
    full_name: asNullableString(row, 'full_name', label) ?? null,
    school: asNullableString(row, 'school', label) ?? null,
    occupation: asNullableString(row, 'occupation', label) ?? null,
  };
}

export function parseChatTurn(body: unknown): ChatTurnResponse {
  const obj = asRecord(body, 'ChatTurnResponse');
  if (!Array.isArray(obj.granted_scopes)) unexpected('Expected chat data permissions');
  if (!Array.isArray(obj.category_breakdown)) unexpected('Expected chat category breakdown');
  const common = {
    conversation_id: asString(obj, 'conversation_id', 'ChatTurnResponse'),
    granted_scopes: obj.granted_scopes.map(parseChatScope),
    category_breakdown: obj.category_breakdown.map((entry: unknown) => {
      const row = asRecord(entry, 'ChatCategorySummary');
      const amount = asSafeInteger(row, 'amount', 'ChatCategorySummary');
      const share_pct = asSafeInteger(row, 'share_pct', 'ChatCategorySummary');
      if (amount <= 0 || share_pct < 0 || share_pct > 100) unexpected('Invalid chat category breakdown');
      return { category: asString(row, 'category', 'ChatCategorySummary'), amount, share_pct };
    }),
    ...(Array.isArray(obj.actions) ? { actions: obj.actions.map(parseChatAction) } : {}),
  };
  if (obj.status === 'answer') {
    return { ...common, status: 'answer', text: asString(obj, 'text', 'ChatTurnResponse'), consent: null };
  }
  if (obj.status === 'consent_required') {
    const consent = asRecord(obj.consent, 'ChatConsentPrompt');
    if (!Array.isArray(consent.data) || consent.data.length === 0) unexpected('Expected requested chat data');
    const data = consent.data.map((entry: unknown) => {
      const row = asRecord(entry, 'ChatRequestedData');
      const parameters: Record<string, string | number> = {};
      for (const [key, value] of Object.entries(asRecord(row.parameters, 'ChatRequestedData.parameters'))) {
        if (typeof value !== 'string' && typeof value !== 'number') unexpected('Invalid chat permission parameter');
        parameters[key] = value;
      }
      return {
        scope: parseChatScope(row.scope),
        label: asString(row, 'label', 'ChatRequestedData'),
        tool_label: asString(row, 'tool_label', 'ChatRequestedData'),
        parameters,
      };
    });
    return { ...common, status: 'consent_required', text: null, consent: { request_id: asString(consent, 'request_id', 'ChatConsentPrompt'), data } };
  }
  return unexpected('Unknown chat response status');
}

export interface ReceiptConfidence {
  amount: number;
  merchant: number;
  description: number;
  category: number;
  timestamp: number;
}

export interface ReceiptOcrDraft {
  document_type: 'receipt' | 'bank_transfer' | null;
  amount: number | null;
  currency: 'VND' | null;
  merchant: string | null;
  description: string | null;
  category: CategoryId | null;
  occurred_on: string | null;
  timestamp: string | null;
  confidence: ReceiptConfidence;
}

export type TransactionKind = 'income' | 'expense';

export interface TransactionCreate {
  amount: number;
  kind: TransactionKind;
  category: string;
  date: string;
  note?: string | null;
  idempotency_key: string;
  /** Monthly pay or a monthly bill: not part of a day's spending. */
  is_fixed?: boolean;
  /** MU01 (#56): resend as true after the user confirms an abnormally large amount. */
  confirm_large_amount?: boolean;
}

export interface TransactionResponse {
  id: string;
  amount: number;
  kind: TransactionKind;
  category: string;
  date: string;
  note?: string | null;
  /** Monthly pay or a monthly bill. Missing in answers cached by earlier versions. */
  is_fixed?: boolean;
  idempotency_key: string;
  created_at: string;
}

export interface TransactionListResponse {
  items: TransactionResponse[];
  total: number;
  total_income: number;
  total_expense: number;
}

export interface TransactionListQuery {
  start_date?: string;
  end_date?: string;
  kind?: TransactionKind;
}

export interface GoalCreate {
  title: string;
  target_amount: number;
  deadline: string;
}

export interface GoalUpdate {
  title?: string | null;
  target_amount?: number | null;
  deadline?: string | null;
}

export interface GoalAllocationRequest {
  amount: number;
  /** Repeating a key never saves the money twice. */
  idempotency_key?: string;
}

export interface GoalWithdrawalRequest {
  amount: number;
  reason: string;
  idempotency_key: string;
}

export interface SavingsMovementResponse {
  id: string;
  kind: 'deposit' | 'withdrawal';
  amount: number;
  /** Always present for a withdrawal. */
  reason: string | null;
  balance_after: number;
  goal_title: string;
  date: string;
  created_at: string;
}

export type GoalStatus = 'on_track' | 'due_today' | 'overdue' | 'completed';

export interface GoalResponse {
  id: string;
  title: string;
  target_amount: number;
  deadline: string;
  allocated_amount: number;
  remaining_target: number;
  saving_days: number;
  suggested_daily_saving: number;
  status: GoalStatus;
  is_completed: boolean;
  created_at: string;
}

export interface BudgetSummaryQuery {
  today?: string;
  days_remaining?: number;
}

export interface BudgetSummaryResponse {
  cash: number;
  total_income: number;
  total_expense: number;
  unpaid_commitments: number;
  savings_allocated: number;
  savings_reserved: number;
  protected: number;
  safe_to_spend: number;
  funding_shortfall: number;
  days_remaining: number;
  /** Missing in answers cached by earlier versions; the financial month then starts on day 1. */
  payday?: number;
  daily_budget: number;
  spent_today: number;
  remaining_today: number;
  is_overspent_today: boolean;
  overspent_amount_today: number;
  subsequent_daily_budget: number;
  is_period_exhausted: boolean;
  engine: string;
}

export interface BudgetConfigRequest {
  opening_balance?: number | null;
  unpaid_commitments?: number | null;
  savings_reserved?: number | null;
  payday?: number | null;
}

export interface BudgetConfigResponse {
  status: string;
  message: string;
}

export type ReportPeriod = 'week' | 'month' | 'year';

export interface SpendingReportQuery {
  period?: ReportPeriod;
  today?: string;
  /** The student's own limit for today, so advice never asks for less than they already chose. */
  daily_limit?: number;
  /** Asks Gemini again instead of repeating its last answer. */
  refresh?: boolean;
}

export interface ReportBarItem {
  label: string;
  start_date: string;
  end_date: string;
  total_expense: number;
  total_income: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  percentage: number;
}

export interface CoachingNudgeItem {
  id: string;
  title: string;
  message: string;
  advice: string;
  severity: 'info' | 'warning' | 'positive';
  badge_label?: string | null;
  category?: string | null;
  suggested_daily_cut: number;
  /** What to do, in order. */
  steps?: string[];
  /** A change that carries out the advice, applied only after the student confirms. */
  action?: CoachingAction | null;
}

export interface CoachingAction {
  type: 'set_daily_limit' | 'save_money';
  amount: number;
}

export interface SpendingReportResponse {
  period: ReportPeriod;
  start_date: string;
  end_date: string;
  total_expense: number;
  total_income: number;
  previous_total_expense: number;
  change_percent?: number | null;
  bars: ReportBarItem[];
  categories: CategoryBreakdownItem[];
  coaching_nudges: CoachingNudgeItem[];
  engine: string;
}

export type SpendingCoachKind = 'meal_check' | 'day_review' | 'digest' | 'app_usage';
export type SpendingCoachMeal = 'breakfast' | 'lunch' | 'dinner';
export type SpendingCoachAppGroup = 'game' | 'shopping' | 'food_delivery' | 'ride_hailing' | 'video' | 'wallet';

export const SPENDING_COACH_USAGE_TOPICS = [
  'game_spending', 'shopping_spree', 'late_night_shopping', 'video_shopping', 'food_delivery', 'ride_hailing',
  'streaming', 'wallet_unlogged', 'shopping_restraint',
] as const;
export type SpendingCoachUsageTopic = (typeof SPENDING_COACH_USAGE_TOPICS)[number];

export interface CoachMealWindow {
  meal: SpendingCoachMeal;
  start: string;
  end: string;
}

export interface CoachAppUsage {
  group: SpendingCoachAppGroup;
  apps: string[];
  minutes: number;
  night_minutes: number;
  opens: number;
}
export type SpendingCoachAppUsage = CoachAppUsage;

export interface SpendingCoachRequest {
  kind: SpendingCoachKind;
  today: string;
  meal?: SpendingCoachMeal;
  meal_windows?: CoachMealWindow[];
  period?: ReportPeriod;
  daily_limit?: number;
  usage?: CoachAppUsage[];
  excluded_topics?: SpendingCoachUsageTopic[];
  /** Asks for a text even when no reminder is needed; used by the test buttons. */
  preview?: boolean;
}

export interface SpendingCoachResponse {
  kind: SpendingCoachKind;
  /** `unavailable`: AI did not answer, so the phone uses its own rules. */
  decision: 'notify' | 'skip' | 'unavailable';
  title: string | null;
  body: string | null;
  topic: SpendingCoachUsageTopic | null;
}

export type JobName = 'evening_reminder' | 'habit_analysis';

export type ProactiveTriggerKind =
  | 'overspending_warning'
  | 'evening_reminder'
  | 'habit_suggestion';

export type ProactiveTriggerAction =
  | 'open_budget_recovery'
  | 'open_manual_entry'
  | 'open_stats'
  | 'open_habit_review';

export interface HabitCandidate {
  id: string;
  date: string;
  amount: number;
  category: string;
  note: string;
  confidence: number;
  matching_days: number;
}

export interface HabitSuggestion {
  id: string;
  date: string;
  amount: number;
  category: string;
  note: string;
  confidence: number;
  matching_days: number;
}

export interface HabitSuggestionResponse {
  suggestion: HabitSuggestion | null;
}

export interface ProactiveTrigger {
  id: string;
  kind: ProactiveTriggerKind;
  title: string;
  message: string;
  action_target: ProactiveTriggerAction;
  local_date: string;
  amount_vnd?: number | null;
  habit_candidate?: HabitCandidate | null;
  created_at: string;
}

export interface ProactiveTriggerListResponse {
  items: ProactiveTrigger[];
  total: number;
}

export interface TriggerDismissResponse {
  trigger_id: string;
  status: 'dismissed';
  cooldown_until?: string | null;
}

export interface AssistantInsight {
  summary: string;
  source: 'provider' | 'deterministic_fallback';
  ledger_revision: number;
  generated_at: string;
}

export interface AssistantSnapshotResponse {
  budget_summary: BudgetSummaryResponse;
  insight: AssistantInsight;
  active_triggers: ProactiveTrigger[];
  habit_candidate?: HabitCandidate | null;
  ledger_revision: number;
  evaluated_at: string;
}

export type ScheduledJobRunStatus = 'executed' | 'deduplicated' | 'skipped_no_action';

export interface ScheduledJobRunResponse {
  job_name: JobName;
  local_date: string;
  status: ScheduledJobRunStatus;
  triggers_emitted: number;
  owners_evaluated: number;
  executed_at: string;
}

export interface JobScheduleSummary {
  job_name: JobName;
  scheduled_time_local: string;
  last_run_date?: string | null;
  last_status?: ScheduledJobRunStatus | null;
  last_executed_at?: string | null;
}

export interface JobStatusResponse {
  scheduler_enabled: boolean;
  scheduler_running: boolean;
  timezone: 'Asia/Ho_Chi_Minh';
  jobs: JobScheduleSummary[];
}

export interface ReadinessResponse {
  status: 'ready' | 'degraded';
  service: 'carenta-api';
  auth_mode: 'supabase_jwt' | 'local_dev' | 'fail_closed_unconfigured';
  scheduler_enabled: boolean;
  scheduler_running: boolean;
  insight_provider: 'configured' | 'deterministic_fallback';
  subsystems: Record<string, string>;
}

export type VoiceCaptureCategory = CategoryId;

export interface VoiceCaptureRequest {
  audio_base64: string;
  mime_type: string;
  duration_ms?: number | null;
}

export interface VoiceCaptureDraftItem {
  /** Missing means an expense, as drafts were before income could be spoken. */
  kind?: TransactionKind;
  amount: number | null;
  currency: 'VND' | null;
  category: VoiceCaptureCategory | null;
  merchant: string | null;
  description: string | null;
  occurred_on: string | null;
  timestamp: string | null;
  uncertain_fields: string[];
  has_low_confidence: boolean;
}

export interface VoiceCaptureDraft {
  kind?: TransactionKind;
  amount: number | null;
  currency: 'VND' | null;
  category: VoiceCaptureCategory | null;
  merchant: string | null;
  description: string | null;
  recognized_text: string | null;
  occurred_on: string | null;
  timestamp: string | null;
  uncertain_fields: string[];
  has_low_confidence: boolean;
  items?: VoiceCaptureDraftItem[];
}

export type VoiceDraftLike = VoiceCaptureDraft;

function unexpected(message: string): never {
  throw new ApiError({
    code: 'UNEXPECTED_RESPONSE',
    message,
    retryable: false,
    userMessage: 'Dữ liệu phản hồi từ máy chủ không đúng định dạng.',
  });
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    unexpected(`Expected object for ${label}`);
  }
  return value as Record<string, unknown>;
}

function asString(obj: Record<string, unknown>, field: string, label: string): string {
  const val = obj[field];
  if (typeof val !== 'string') {
    unexpected(`Expected string ${label}.${field}`);
  }
  return val;
}

function asNullableString(
  obj: Record<string, unknown>,
  field: string,
  label: string
): string | null | undefined {
  const val = obj[field];
  if (val !== undefined && val !== null && typeof val !== 'string') {
    unexpected(`Expected nullable string ${label}.${field}`);
  }
  return val;
}

function asSafeInteger(obj: Record<string, unknown>, field: string, label: string): number {
  const val = obj[field];
  if (typeof val !== 'number' || !Number.isSafeInteger(val)) {
    unexpected(`Expected integer value for ${label}.${field}`);
  }
  return val;
}

function asBoolean(obj: Record<string, unknown>, field: string, label: string): boolean {
  const val = obj[field];
  if (typeof val !== 'boolean') {
    unexpected(`Expected boolean for ${label}.${field}`);
  }
  return val;
}

export function parseHealthResponse(body: unknown): HealthResponse {
  const obj = asRecord(body, 'HealthResponse');
  if (obj.status !== 'ok' || obj.service !== 'carenta-api') {
    unexpected('Unexpected health response');
  }
  return { status: 'ok', service: 'carenta-api' };
}

export function parseAuthIdentity(body: unknown): AuthIdentity {
  const obj = asRecord(body, 'AuthIdentity');
  const authMode = obj.auth_mode;
  if (authMode !== 'supabase_jwt' && authMode !== 'local_dev') {
    unexpected('Expected valid AuthIdentity.auth_mode');
  }
  return {
    user_id: asString(obj, 'user_id', 'AuthIdentity'),
    email: asNullableString(obj, 'email', 'AuthIdentity') ?? null,
    role: asString(obj, 'role', 'AuthIdentity'),
    auth_mode: authMode,
  };
}

export function parseReceiptOcrDraft(body: unknown): ReceiptOcrDraft {
  const label = 'ReceiptOcrDraft';
  const obj = asRecord(body, label);
  const { document_type, amount, currency, category } = obj;
  if (document_type !== null && document_type !== 'receipt' && document_type !== 'bank_transfer') {
    unexpected('Expected a known receipt document type');
  }
  if (amount !== null && (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0)) {
    unexpected('Expected a positive integer receipt amount');
  }
  if (currency !== null && currency !== 'VND') {
    unexpected('Expected VND for the receipt currency');
  }
  if (category !== null && (typeof category !== 'string' || !Object.hasOwn(CATEGORIES, category))) {
    unexpected('Expected a known receipt category');
  }
  const scores = asRecord(obj.confidence, 'ReceiptConfidence');
  function score(field: keyof ReceiptConfidence) {
    const value = scores[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      unexpected(`Expected ReceiptConfidence.${field} between 0 and 1`);
    }
    return value;
  }

  return {
    document_type,
    amount,
    currency,
    merchant: asNullableString(obj, 'merchant', label) ?? null,
    description: asNullableString(obj, 'description', label) ?? null,
    category: category as CategoryId | null,
    occurred_on: asNullableString(obj, 'occurred_on', label) ?? null,
    timestamp: asNullableString(obj, 'timestamp', label) ?? null,
    confidence: {
      amount: score('amount'),
      merchant: score('merchant'),
      description: score('description'),
      category: score('category'),
      timestamp: score('timestamp'),
    },
  };
}

export function parseTransaction(body: unknown): TransactionResponse {
  const obj = asRecord(body, 'TransactionResponse');
  const kind = obj.kind;
  if (kind !== 'income' && kind !== 'expense') {
    unexpected('Expected TransactionResponse.kind to be income or expense');
  }
  return {
    id: asString(obj, 'id', 'TransactionResponse'),
    amount: asSafeInteger(obj, 'amount', 'TransactionResponse'),
    kind,
    category: asString(obj, 'category', 'TransactionResponse'),
    date: asString(obj, 'date', 'TransactionResponse'),
    note: asNullableString(obj, 'note', 'TransactionResponse'),
    ...(obj.is_fixed === undefined ? {} : { is_fixed: asBoolean(obj, 'is_fixed', 'TransactionResponse') }),
    idempotency_key: asString(obj, 'idempotency_key', 'TransactionResponse'),
    created_at: asString(obj, 'created_at', 'TransactionResponse'),
  };
}

export function parseHabitSuggestion(body: unknown): HabitSuggestionResponse {
  const { suggestion } = asRecord(body, 'HabitSuggestionResponse');
  if (suggestion === null) return { suggestion };

  const label = 'HabitSuggestion';
  const obj = asRecord(suggestion, label);
  const id = asString(obj, 'id', label);
  const date = asString(obj, 'date', label);
  const amount = asSafeInteger(obj, 'amount', label);
  const matching_days = asSafeInteger(obj, 'matching_days', label);
  const confidence = obj.confidence;
  if (
    !/^[a-f0-9]{64}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    amount <= 0 || matching_days < 5 || matching_days > 7 ||
    typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1
  ) {
    unexpected('Invalid habit suggestion');
  }
  return {
    suggestion: {
      id, date, amount, matching_days, confidence,
      category: asString(obj, 'category', label),
      note: asString(obj, 'note', label),
    },
  };
}

export function parseTransactionList(body: unknown): TransactionListResponse {
  const obj = asRecord(body, 'TransactionListResponse');
  if (!Array.isArray(obj.items)) {
    unexpected('Expected array TransactionListResponse.items');
  }
  return {
    items: obj.items.map(parseTransaction),
    total: asSafeInteger(obj, 'total', 'TransactionListResponse'),
    total_income: asSafeInteger(obj, 'total_income', 'TransactionListResponse'),
    total_expense: asSafeInteger(obj, 'total_expense', 'TransactionListResponse'),
  };
}

const VALID_GOAL_STATUSES: readonly GoalStatus[] = [
  'on_track',
  'due_today',
  'overdue',
  'completed',
];

export function parseGoal(body: unknown): GoalResponse {
  const obj = asRecord(body, 'GoalResponse');
  const status = asString(obj, 'status', 'GoalResponse');
  if (!VALID_GOAL_STATUSES.includes(status as GoalStatus)) {
    unexpected('Expected valid GoalResponse.status');
  }
  return {
    id: asString(obj, 'id', 'GoalResponse'),
    title: asString(obj, 'title', 'GoalResponse'),
    target_amount: asSafeInteger(obj, 'target_amount', 'GoalResponse'),
    deadline: asString(obj, 'deadline', 'GoalResponse'),
    allocated_amount: asSafeInteger(obj, 'allocated_amount', 'GoalResponse'),
    remaining_target: asSafeInteger(obj, 'remaining_target', 'GoalResponse'),
    saving_days: asSafeInteger(obj, 'saving_days', 'GoalResponse'),
    suggested_daily_saving: asSafeInteger(obj, 'suggested_daily_saving', 'GoalResponse'),
    status: status as GoalStatus,
    is_completed: asBoolean(obj, 'is_completed', 'GoalResponse'),
    created_at: asString(obj, 'created_at', 'GoalResponse'),
  };
}

export function parseSavingsMovements(body: unknown): SavingsMovementResponse[] {
  if (!Array.isArray(body)) return unexpected('Expected array for savings movements');
  return body.map((entry) => {
    const label = 'SavingsMovementResponse';
    const row = asRecord(entry, label);
    const kind = asString(row, 'kind', label);
    if (kind !== 'deposit' && kind !== 'withdrawal') return unexpected('Expected valid SavingsMovementResponse.kind');
    return {
      id: asString(row, 'id', label),
      kind,
      amount: asSafeInteger(row, 'amount', label),
      reason: asNullableString(row, 'reason', label) ?? null,
      balance_after: asSafeInteger(row, 'balance_after', label),
      goal_title: asString(row, 'goal_title', label),
      date: asString(row, 'date', label),
      created_at: asString(row, 'created_at', label),
    };
  });
}

export function parseGoalList(body: unknown): GoalResponse[] {
  if (!Array.isArray(body)) {
    unexpected('Expected array for GoalList');
  }
  return body.map(parseGoal);
}

export function parseBudgetSummary(body: unknown): BudgetSummaryResponse {
  const obj = asRecord(body, 'BudgetSummaryResponse');
  return {
    cash: asSafeInteger(obj, 'cash', 'BudgetSummaryResponse'),
    total_income: asSafeInteger(obj, 'total_income', 'BudgetSummaryResponse'),
    total_expense: asSafeInteger(obj, 'total_expense', 'BudgetSummaryResponse'),
    unpaid_commitments: asSafeInteger(obj, 'unpaid_commitments', 'BudgetSummaryResponse'),
    savings_allocated: asSafeInteger(obj, 'savings_allocated', 'BudgetSummaryResponse'),
    savings_reserved: asSafeInteger(obj, 'savings_reserved', 'BudgetSummaryResponse'),
    protected: asSafeInteger(obj, 'protected', 'BudgetSummaryResponse'),
    safe_to_spend: asSafeInteger(obj, 'safe_to_spend', 'BudgetSummaryResponse'),
    funding_shortfall: asSafeInteger(obj, 'funding_shortfall', 'BudgetSummaryResponse'),
    days_remaining: asSafeInteger(obj, 'days_remaining', 'BudgetSummaryResponse'),
    ...(obj.payday === undefined ? {} : { payday: asSafeInteger(obj, 'payday', 'BudgetSummaryResponse') }),
    daily_budget: asSafeInteger(obj, 'daily_budget', 'BudgetSummaryResponse'),
    spent_today: asSafeInteger(obj, 'spent_today', 'BudgetSummaryResponse'),
    remaining_today: asSafeInteger(obj, 'remaining_today', 'BudgetSummaryResponse'),
    is_overspent_today: asBoolean(obj, 'is_overspent_today', 'BudgetSummaryResponse'),
    overspent_amount_today: asSafeInteger(obj, 'overspent_amount_today', 'BudgetSummaryResponse'),
    subsequent_daily_budget: asSafeInteger(obj, 'subsequent_daily_budget', 'BudgetSummaryResponse'),
    is_period_exhausted: asBoolean(obj, 'is_period_exhausted', 'BudgetSummaryResponse'),
    engine: asString(obj, 'engine', 'BudgetSummaryResponse'),
  };
}

export function parseBudgetConfigResponse(body: unknown): BudgetConfigResponse {
  const obj = asRecord(body, 'BudgetConfigResponse');
  return {
    status: asString(obj, 'status', 'BudgetConfigResponse'),
    message: asString(obj, 'message', 'BudgetConfigResponse'),
  };
}

const VALID_TRIGGER_KINDS: readonly ProactiveTriggerKind[] = [
  'overspending_warning',
  'evening_reminder',
  'habit_suggestion',
];

const VALID_TRIGGER_ACTIONS: readonly ProactiveTriggerAction[] = [
  'open_budget_recovery',
  'open_manual_entry',
  'open_stats',
  'open_habit_review',
];

const VALID_JOB_NAMES: readonly JobName[] = ['evening_reminder', 'habit_analysis'];

const VALID_JOB_STATUSES: readonly ScheduledJobRunStatus[] = [
  'executed',
  'deduplicated',
  'skipped_no_action',
];

function asFiniteNumber(obj: Record<string, unknown>, field: string, label: string): number {
  const val = obj[field];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    unexpected(`Expected finite number ${label}.${field}`);
  }
  return val;
}

function asNullableSafeInteger(
  obj: Record<string, unknown>,
  field: string,
  label: string
): number | null {
  const val = obj[field];
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'number' || !Number.isSafeInteger(val)) {
    unexpected(`Expected nullable integer ${label}.${field}`);
  }
  return val;
}

export function parseHabitCandidate(body: unknown): HabitCandidate {
  const obj = asRecord(body, 'HabitCandidate');
  const amount = asSafeInteger(obj, 'amount', 'HabitCandidate');
  const confidence = asFiniteNumber(obj, 'confidence', 'HabitCandidate');
  const matchingDays = asSafeInteger(obj, 'matching_days', 'HabitCandidate');
  if (amount <= 0) {
    unexpected('Expected positive HabitCandidate.amount');
  }
  if (confidence < 0 || confidence > 1) {
    unexpected('Expected HabitCandidate.confidence between 0 and 1');
  }
  if (matchingDays < 1 || matchingDays > 31) {
    unexpected('Expected HabitCandidate.matching_days between 1 and 31');
  }
  return {
    id: asString(obj, 'id', 'HabitCandidate'),
    date: asString(obj, 'date', 'HabitCandidate'),
    amount,
    category: asString(obj, 'category', 'HabitCandidate'),
    note: asString(obj, 'note', 'HabitCandidate'),
    confidence,
    matching_days: matchingDays,
  };
}

export function parseProactiveTrigger(body: unknown): ProactiveTrigger {
  const obj = asRecord(body, 'ProactiveTrigger');
  const kind = asString(obj, 'kind', 'ProactiveTrigger');
  if (!VALID_TRIGGER_KINDS.includes(kind as ProactiveTriggerKind)) {
    unexpected('Expected valid ProactiveTrigger.kind');
  }
  const actionTarget = asString(obj, 'action_target', 'ProactiveTrigger');
  if (!VALID_TRIGGER_ACTIONS.includes(actionTarget as ProactiveTriggerAction)) {
    unexpected('Expected allowlisted ProactiveTrigger.action_target');
  }
  const amountVnd = asNullableSafeInteger(obj, 'amount_vnd', 'ProactiveTrigger');
  if (amountVnd !== null && amountVnd < 0) {
    unexpected('Expected non-negative ProactiveTrigger.amount_vnd');
  }
  const habitCandidate =
    obj.habit_candidate === undefined || obj.habit_candidate === null
      ? null
      : parseHabitCandidate(obj.habit_candidate);

  return {
    id: asString(obj, 'id', 'ProactiveTrigger'),
    kind: kind as ProactiveTriggerKind,
    title: asString(obj, 'title', 'ProactiveTrigger'),
    message: asString(obj, 'message', 'ProactiveTrigger'),
    action_target: actionTarget as ProactiveTriggerAction,
    local_date: asString(obj, 'local_date', 'ProactiveTrigger'),
    amount_vnd: amountVnd,
    habit_candidate: habitCandidate,
    created_at: asString(obj, 'created_at', 'ProactiveTrigger'),
  };
}

export function parseProactiveTriggerListResponse(body: unknown): ProactiveTriggerListResponse {
  const obj = asRecord(body, 'ProactiveTriggerListResponse');
  if (!Array.isArray(obj.items)) {
    unexpected('Expected array ProactiveTriggerListResponse.items');
  }
  return {
    items: obj.items.map(parseProactiveTrigger),
    total: asSafeInteger(obj, 'total', 'ProactiveTriggerListResponse'),
  };
}

export function parseTriggerDismissResponse(body: unknown): TriggerDismissResponse {
  const obj = asRecord(body, 'TriggerDismissResponse');
  if (obj.status !== 'dismissed') {
    unexpected('Expected TriggerDismissResponse.status to be dismissed');
  }
  return {
    trigger_id: asString(obj, 'trigger_id', 'TriggerDismissResponse'),
    status: 'dismissed',
    cooldown_until: asNullableString(obj, 'cooldown_until', 'TriggerDismissResponse') ?? null,
  };
}

export function parseAssistantInsight(body: unknown): AssistantInsight {
  const obj = asRecord(body, 'AssistantInsight');
  const source = obj.source;
  if (source !== 'provider' && source !== 'deterministic_fallback') {
    unexpected('Expected valid AssistantInsight.source');
  }
  return {
    summary: asString(obj, 'summary', 'AssistantInsight'),
    source,
    ledger_revision: asSafeInteger(obj, 'ledger_revision', 'AssistantInsight'),
    generated_at: asString(obj, 'generated_at', 'AssistantInsight'),
  };
}

export function parseAssistantSnapshotResponse(body: unknown): AssistantSnapshotResponse {
  const obj = asRecord(body, 'AssistantSnapshotResponse');
  if (!Array.isArray(obj.active_triggers)) {
    unexpected('Expected array AssistantSnapshotResponse.active_triggers');
  }
  const habitCandidate =
    obj.habit_candidate === undefined || obj.habit_candidate === null
      ? null
      : parseHabitCandidate(obj.habit_candidate);
  return {
    budget_summary: parseBudgetSummary(obj.budget_summary),
    insight: parseAssistantInsight(obj.insight),
    active_triggers: obj.active_triggers.map(parseProactiveTrigger),
    habit_candidate: habitCandidate,
    ledger_revision: asSafeInteger(obj, 'ledger_revision', 'AssistantSnapshotResponse'),
    evaluated_at: asString(obj, 'evaluated_at', 'AssistantSnapshotResponse'),
  };
}

export function parseScheduledJobRunResponse(body: unknown): ScheduledJobRunResponse {
  const obj = asRecord(body, 'ScheduledJobRunResponse');
  const jobName = asString(obj, 'job_name', 'ScheduledJobRunResponse');
  if (!VALID_JOB_NAMES.includes(jobName as JobName)) {
    unexpected('Expected valid ScheduledJobRunResponse.job_name');
  }
  const status = asString(obj, 'status', 'ScheduledJobRunResponse');
  if (!VALID_JOB_STATUSES.includes(status as ScheduledJobRunStatus)) {
    unexpected('Expected valid ScheduledJobRunResponse.status');
  }
  return {
    job_name: jobName as JobName,
    local_date: asString(obj, 'local_date', 'ScheduledJobRunResponse'),
    status: status as ScheduledJobRunStatus,
    triggers_emitted: asSafeInteger(obj, 'triggers_emitted', 'ScheduledJobRunResponse'),
    owners_evaluated: asSafeInteger(obj, 'owners_evaluated', 'ScheduledJobRunResponse'),
    executed_at: asString(obj, 'executed_at', 'ScheduledJobRunResponse'),
  };
}

function parseJobScheduleSummary(body: unknown): JobScheduleSummary {
  const obj = asRecord(body, 'JobScheduleSummary');
  const jobName = asString(obj, 'job_name', 'JobScheduleSummary');
  if (!VALID_JOB_NAMES.includes(jobName as JobName)) {
    unexpected('Expected valid JobScheduleSummary.job_name');
  }
  const lastStatus = asNullableString(obj, 'last_status', 'JobScheduleSummary') ?? null;
  if (lastStatus !== null && !VALID_JOB_STATUSES.includes(lastStatus as ScheduledJobRunStatus)) {
    unexpected('Expected valid JobScheduleSummary.last_status');
  }
  return {
    job_name: jobName as JobName,
    scheduled_time_local: asString(obj, 'scheduled_time_local', 'JobScheduleSummary'),
    last_run_date: asNullableString(obj, 'last_run_date', 'JobScheduleSummary') ?? null,
    last_status: lastStatus as ScheduledJobRunStatus | null,
    last_executed_at: asNullableString(obj, 'last_executed_at', 'JobScheduleSummary') ?? null,
  };
}

export function parseJobStatusResponse(body: unknown): JobStatusResponse {
  const obj = asRecord(body, 'JobStatusResponse');
  if (obj.timezone !== 'Asia/Ho_Chi_Minh') {
    unexpected('Expected JobStatusResponse.timezone to be Asia/Ho_Chi_Minh');
  }
  if (!Array.isArray(obj.jobs)) {
    unexpected('Expected array JobStatusResponse.jobs');
  }
  return {
    scheduler_enabled: asBoolean(obj, 'scheduler_enabled', 'JobStatusResponse'),
    scheduler_running: asBoolean(obj, 'scheduler_running', 'JobStatusResponse'),
    timezone: 'Asia/Ho_Chi_Minh',
    jobs: obj.jobs.map(parseJobScheduleSummary),
  };
}

export function parseReadinessResponse(body: unknown): ReadinessResponse {
  const obj = asRecord(body, 'ReadinessResponse');
  if (obj.status !== 'ready' && obj.status !== 'degraded') {
    unexpected('Expected valid ReadinessResponse.status');
  }
  if (obj.service !== 'carenta-api') {
    unexpected('Expected ReadinessResponse.service to be carenta-api');
  }
  if (
    obj.auth_mode !== 'supabase_jwt' &&
    obj.auth_mode !== 'local_dev' &&
    obj.auth_mode !== 'fail_closed_unconfigured'
  ) {
    unexpected('Expected valid ReadinessResponse.auth_mode');
  }
  if (obj.insight_provider !== 'configured' && obj.insight_provider !== 'deterministic_fallback') {
    unexpected('Expected valid ReadinessResponse.insight_provider');
  }
  const rawSubsystems = asRecord(obj.subsystems, 'ReadinessResponse.subsystems');
  const subsystems: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawSubsystems)) {
    if (typeof value !== 'string') {
      unexpected(`Expected string ReadinessResponse.subsystems.${key}`);
    }
    subsystems[key] = value;
  }
  return {
    status: obj.status,
    service: 'carenta-api',
    auth_mode: obj.auth_mode,
    scheduler_enabled: asBoolean(obj, 'scheduler_enabled', 'ReadinessResponse'),
    scheduler_running: asBoolean(obj, 'scheduler_running', 'ReadinessResponse'),
    insight_provider: obj.insight_provider,
    subsystems,
  };
}

const VALID_VOICE_CATEGORIES = new Set<string>(Object.keys(CATEGORIES));

const MAX_VND_AMOUNT = 1_000_000_000_000;

export function parseSpendingCoach(body: unknown): SpendingCoachResponse {
  const obj = asRecord(body, 'SpendingCoachResponse');
  const { kind, decision, topic } = obj;
  if (kind !== 'meal_check' && kind !== 'day_review' && kind !== 'digest' && kind !== 'app_usage') {
    return unexpected('Expected valid SpendingCoachResponse.kind');
  }
  if (decision !== 'notify' && decision !== 'skip' && decision !== 'unavailable') {
    return unexpected('Expected valid SpendingCoachResponse.decision');
  }
  const text = (key: 'title' | 'body') =>
    obj[key] === null || obj[key] === undefined ? null : asString(obj, key, 'SpendingCoachResponse');
  return {
    kind, decision, title: text('title'), body: text('body'),
    topic: SPENDING_COACH_USAGE_TOPICS.find((item) => item === topic) ?? null,
  };
}

export function parseSpendingReport(body: unknown): SpendingReportResponse {
  const obj = asRecord(body, 'SpendingReportResponse');
  const period = asString(obj, 'period', 'SpendingReportResponse');
  if (period !== 'week' && period !== 'month' && period !== 'year') {
    unexpected('Expected valid SpendingReportResponse.period');
  }
  if (!Array.isArray(obj.bars)) {
    unexpected('Expected array SpendingReportResponse.bars');
  }
  if (!Array.isArray(obj.categories)) {
    unexpected('Expected array SpendingReportResponse.categories');
  }
  if (!Array.isArray(obj.coaching_nudges)) {
    unexpected('Expected array SpendingReportResponse.coaching_nudges');
  }

  let changePercent: number | null = null;
  if (obj.change_percent !== undefined && obj.change_percent !== null) {
    changePercent = asFiniteNumber(obj, 'change_percent', 'SpendingReportResponse');
  }

  const bars: ReportBarItem[] = obj.bars.map((raw) => {
    const b = asRecord(raw, 'ReportBarItem');
    return {
      label: asString(b, 'label', 'ReportBarItem'),
      start_date: asString(b, 'start_date', 'ReportBarItem'),
      end_date: asString(b, 'end_date', 'ReportBarItem'),
      total_expense: asSafeInteger(b, 'total_expense', 'ReportBarItem'),
      total_income: asSafeInteger(b, 'total_income', 'ReportBarItem'),
    };
  });

  const categories: CategoryBreakdownItem[] = obj.categories.map((raw) => {
    const c = asRecord(raw, 'CategoryBreakdownItem');
    return {
      category: asString(c, 'category', 'CategoryBreakdownItem'),
      amount: asSafeInteger(c, 'amount', 'CategoryBreakdownItem'),
      percentage: asFiniteNumber(c, 'percentage', 'CategoryBreakdownItem'),
    };
  });

  const parseCoachingAction = (value: unknown): CoachingAction | null => {
    if (value === null || value === undefined) return null;
    const row = asRecord(value, 'CoachingAction');
    const kind = asString(row, 'type', 'CoachingAction');
    const amount = asSafeInteger(row, 'amount', 'CoachingAction');
    if ((kind !== 'set_daily_limit' && kind !== 'save_money') || amount <= 0) return unexpected('Invalid coaching action');
    return { type: kind, amount };
  };
  const nudges: CoachingNudgeItem[] = obj.coaching_nudges.map((raw) => {
    const n = asRecord(raw, 'CoachingNudgeItem');
    const severity = asString(n, 'severity', 'CoachingNudgeItem');
    if (severity !== 'info' && severity !== 'warning' && severity !== 'positive') {
      unexpected('Expected valid CoachingNudgeItem.severity');
    }
    return {
      id: asString(n, 'id', 'CoachingNudgeItem'),
      title: asString(n, 'title', 'CoachingNudgeItem'),
      message: asString(n, 'message', 'CoachingNudgeItem'),
      advice: typeof n.advice === 'string' ? n.advice : '',
      severity,
      badge_label: asNullableString(n, 'badge_label', 'CoachingNudgeItem') ?? null,
      category: asNullableString(n, 'category', 'CoachingNudgeItem') ?? null,
      suggested_daily_cut: asSafeInteger(n, 'suggested_daily_cut', 'CoachingNudgeItem'),
      steps: Array.isArray(n.steps) ? n.steps.filter((step): step is string => typeof step === 'string') : [],
      action: parseCoachingAction(n.action),
    };
  });

  return {
    period,
    start_date: asString(obj, 'start_date', 'SpendingReportResponse'),
    end_date: asString(obj, 'end_date', 'SpendingReportResponse'),
    total_expense: asSafeInteger(obj, 'total_expense', 'SpendingReportResponse'),
    total_income: asSafeInteger(obj, 'total_income', 'SpendingReportResponse'),
    previous_total_expense: asSafeInteger(
      obj,
      'previous_total_expense',
      'SpendingReportResponse'
    ),
    change_percent: changePercent,
    bars,
    categories,
    coaching_nudges: nudges,
    engine: asString(obj, 'engine', 'SpendingReportResponse'),
  };
}

function parseVoiceDraftItemFields(
  obj: Record<string, unknown>,
  label: string
): VoiceCaptureDraftItem {
  let amount: number | null = null;
  if (obj.amount !== null && obj.amount !== undefined) {
    const val = asSafeInteger(obj, 'amount', label);
    if (val < 1 || val > MAX_VND_AMOUNT) {
      unexpected(`Expected positive VND integer for ${label}.amount`);
    }
    amount = val;
  }

  let currency: 'VND' | null = null;
  if (obj.currency !== null && obj.currency !== undefined) {
    if (obj.currency !== 'VND') {
      unexpected(`Expected VND or null for ${label}.currency`);
    }
    currency = 'VND';
  }

  let category: VoiceCaptureCategory | null = null;
  if (obj.category !== null && obj.category !== undefined) {
    const rawCat = asString(obj, 'category', label);
    if (!VALID_VOICE_CATEGORIES.has(rawCat)) {
      unexpected(`Expected valid ${label}.category`);
    }
    category = rawCat as VoiceCaptureCategory;
  }

  if (!Array.isArray(obj.uncertain_fields)) {
    unexpected(`Expected array ${label}.uncertain_fields`);
  }
  const uncertainFields = obj.uncertain_fields.map((item) => {
    if (typeof item !== 'string') {
      unexpected(`Expected string elements in ${label}.uncertain_fields`);
    }
    return item;
  });

  if (obj.kind !== undefined && obj.kind !== 'expense' && obj.kind !== 'income') {
    unexpected(`Expected expense or income for ${label}.kind`);
  }

  return {
    ...(obj.kind !== undefined ? { kind: obj.kind as TransactionKind } : {}),
    amount,
    currency,
    category,
    merchant: asNullableString(obj, 'merchant', label) ?? null,
    description: asNullableString(obj, 'description', label) ?? null,
    occurred_on: asNullableString(obj, 'occurred_on', label) ?? null,
    timestamp: asNullableString(obj, 'timestamp', label) ?? null,
    uncertain_fields: uncertainFields,
    has_low_confidence: asBoolean(obj, 'has_low_confidence', label),
  };
}

export function parseVoiceCaptureDraft(body: unknown): VoiceCaptureDraft {
  const obj = asRecord(body, 'VoiceCaptureDraft');
  const base = parseVoiceDraftItemFields(obj, 'VoiceCaptureDraft');

  let items: VoiceCaptureDraftItem[] | undefined;
  if (obj.items !== undefined) {
    if (!Array.isArray(obj.items)) {
      unexpected('Expected array VoiceCaptureDraft.items');
    }
    items = obj.items.map((rawItem, idx) =>
      parseVoiceDraftItemFields(
        asRecord(rawItem, `VoiceCaptureDraft.items[${idx}]`),
        `VoiceCaptureDraft.items[${idx}]`
      )
    );
  }

  return {
    ...base,
    recognized_text: asNullableString(obj, 'recognized_text', 'VoiceCaptureDraft') ?? null,
    ...(items !== undefined ? { items } : {}),
  };
}

export type TransportMode = 'walk' | 'bus' | 'metro' | 'ride_hail';
export type TransitLegMode = 'walk' | 'bus' | 'metro';
export type TransportBudgetFit = 'within_budget' | 'over_budget';
export type TransportBadge = 'cheapest' | 'fastest' | 'recommended';
export type TransportProviderMode = 'mock' | 'vietmap';

export interface TransportPoint {
  lat: number;
  lng: number;
  label?: string | null;
}

export interface TransportPlaceSuggestion {
  ref_id: string;
  name: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
}

export interface TransportAutocompleteResponse {
  items: TransportPlaceSuggestion[];
  provider_mode: TransportProviderMode;
}

export interface TransportPlaceDetail {
  ref_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface TransportRecommendRequest {
  origin: TransportPoint;
  destination: TransportPoint;
  departure_time?: string | null;
  is_student?: boolean;
  has_bus_monthly_pass?: boolean;
  has_metro_monthly_pass?: boolean;
  is_raining?: boolean;
  is_urgent?: boolean;
}

export interface TransitLeg {
  mode: TransitLegMode;
  instruction: string;
  distance_meters: number;
  duration_minutes: number;
  route_code?: string | null;
  from_stop?: string | null;
  to_stop?: string | null;
}

export interface FareEstimate {
  min_vnd: number;
  max_vnd: number;
  is_exact: boolean;
  currency: 'VND';
}

export interface TransportOption {
  id: string;
  mode: TransportMode;
  provider: string;
  title: string;
  distance_meters: number;
  duration_minutes: number;
  fare: FareEstimate;
  budget_fit: TransportBudgetFit;
  budget_impact_percent: number;
  savings_vs_fastest_vnd: number;
  badges: TransportBadge[];
  warnings: string[];
  legs: TransitLeg[];
}

export interface TransportBudgetContext {
  safe_to_spend_vnd: number;
  remaining_today_vnd: number;
  daily_budget_vnd: number;
  is_period_exhausted: boolean;
}

export interface TransportAiRecommendation {
  summary: string;
  fallback_used: boolean;
  recommended_option_id?: string | null;
}

export interface TransportRecommendResponse {
  origin: TransportPoint;
  destination: TransportPoint;
  straight_line_distance_meters: number;
  budget_context: TransportBudgetContext;
  options: TransportOption[];
  recommendation: TransportAiRecommendation;
  pricing_disclaimer: string;
  provider_mode: TransportProviderMode;
  transit_notice?: string | null;
}

const VALID_LEG_MODES: readonly TransitLegMode[] = ['walk', 'bus', 'metro'];
const VALID_TRANSPORT_MODES: readonly TransportMode[] = ['walk', 'bus', 'metro', 'ride_hail'];
const VALID_BUDGET_FITS: readonly TransportBudgetFit[] = ['within_budget', 'over_budget'];
const VALID_BADGES: readonly TransportBadge[] = ['cheapest', 'fastest', 'recommended'];

function parseTransportPoint(body: unknown, label: string): TransportPoint {
  const obj = asRecord(body, label);
  return {
    lat: asFiniteNumber(obj, 'lat', label),
    lng: asFiniteNumber(obj, 'lng', label),
    label: asNullableString(obj, 'label', label) ?? null,
  };
}

function parseTransitLeg(body: unknown): TransitLeg {
  const obj = asRecord(body, 'TransitLeg');
  const mode = asString(obj, 'mode', 'TransitLeg');
  if (!VALID_LEG_MODES.includes(mode as TransitLegMode)) {
    unexpected('Expected valid TransitLeg.mode');
  }
  return {
    mode: mode as TransitLegMode,
    instruction: asString(obj, 'instruction', 'TransitLeg'),
    distance_meters: asSafeInteger(obj, 'distance_meters', 'TransitLeg'),
    duration_minutes: asSafeInteger(obj, 'duration_minutes', 'TransitLeg'),
    route_code: asNullableString(obj, 'route_code', 'TransitLeg') ?? null,
    from_stop: asNullableString(obj, 'from_stop', 'TransitLeg') ?? null,
    to_stop: asNullableString(obj, 'to_stop', 'TransitLeg') ?? null,
  };
}

function parseFareEstimate(body: unknown): FareEstimate {
  const obj = asRecord(body, 'FareEstimate');
  if (obj.currency !== 'VND') {
    unexpected('Expected FareEstimate.currency to be VND');
  }
  return {
    min_vnd: asSafeInteger(obj, 'min_vnd', 'FareEstimate'),
    max_vnd: asSafeInteger(obj, 'max_vnd', 'FareEstimate'),
    is_exact: asBoolean(obj, 'is_exact', 'FareEstimate'),
    currency: 'VND',
  };
}

function parseStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    unexpected(`Expected array for ${label}`);
  }
  return value.map((item) => {
    if (typeof item !== 'string') {
      unexpected(`Expected string element in ${label}`);
    }
    return item;
  });
}

function parseTransportOption(body: unknown): TransportOption {
  const obj = asRecord(body, 'TransportOption');
  const mode = asString(obj, 'mode', 'TransportOption');
  if (!VALID_TRANSPORT_MODES.includes(mode as TransportMode)) {
    unexpected('Expected valid TransportOption.mode');
  }
  const budgetFit = asString(obj, 'budget_fit', 'TransportOption');
  if (!VALID_BUDGET_FITS.includes(budgetFit as TransportBudgetFit)) {
    unexpected('Expected valid TransportOption.budget_fit');
  }
  const rawBadges = parseStringArray(obj.badges, 'TransportOption.badges');
  for (const badge of rawBadges) {
    if (!VALID_BADGES.includes(badge as TransportBadge)) {
      unexpected('Expected valid TransportOption.badges entry');
    }
  }
  if (!Array.isArray(obj.legs)) {
    unexpected('Expected array TransportOption.legs');
  }
  return {
    id: asString(obj, 'id', 'TransportOption'),
    mode: mode as TransportMode,
    provider: asString(obj, 'provider', 'TransportOption'),
    title: asString(obj, 'title', 'TransportOption'),
    distance_meters: asSafeInteger(obj, 'distance_meters', 'TransportOption'),
    duration_minutes: asSafeInteger(obj, 'duration_minutes', 'TransportOption'),
    fare: parseFareEstimate(obj.fare),
    budget_fit: budgetFit as TransportBudgetFit,
    budget_impact_percent: asSafeInteger(obj, 'budget_impact_percent', 'TransportOption'),
    savings_vs_fastest_vnd: asSafeInteger(obj, 'savings_vs_fastest_vnd', 'TransportOption'),
    badges: rawBadges as TransportBadge[],
    warnings: parseStringArray(obj.warnings, 'TransportOption.warnings'),
    legs: obj.legs.map(parseTransitLeg),
  };
}

function parseTransportBudgetContext(body: unknown): TransportBudgetContext {
  const obj = asRecord(body, 'TransportBudgetContext');
  return {
    safe_to_spend_vnd: asSafeInteger(obj, 'safe_to_spend_vnd', 'TransportBudgetContext'),
    remaining_today_vnd: asSafeInteger(obj, 'remaining_today_vnd', 'TransportBudgetContext'),
    daily_budget_vnd: asSafeInteger(obj, 'daily_budget_vnd', 'TransportBudgetContext'),
    is_period_exhausted: asBoolean(obj, 'is_period_exhausted', 'TransportBudgetContext'),
  };
}

function parseTransportAiRecommendation(body: unknown): TransportAiRecommendation {
  const obj = asRecord(body, 'TransportAiRecommendation');
  return {
    summary: asString(obj, 'summary', 'TransportAiRecommendation'),
    fallback_used: asBoolean(obj, 'fallback_used', 'TransportAiRecommendation'),
    recommended_option_id:
      asNullableString(obj, 'recommended_option_id', 'TransportAiRecommendation') ?? null,
  };
}

export function parseTransportRecommendResponse(body: unknown): TransportRecommendResponse {
  const obj = asRecord(body, 'TransportRecommendResponse');
  if (!Array.isArray(obj.options)) {
    unexpected('Expected array TransportRecommendResponse.options');
  }
  const providerMode = obj.provider_mode;
  if (providerMode !== 'mock' && providerMode !== 'vietmap') {
    unexpected('Expected valid TransportRecommendResponse.provider_mode');
  }
  return {
    origin: parseTransportPoint(obj.origin, 'TransportRecommendResponse.origin'),
    destination: parseTransportPoint(obj.destination, 'TransportRecommendResponse.destination'),
    straight_line_distance_meters: asSafeInteger(
      obj,
      'straight_line_distance_meters',
      'TransportRecommendResponse'
    ),
    budget_context: parseTransportBudgetContext(obj.budget_context),
    options: obj.options.map(parseTransportOption),
    recommendation: parseTransportAiRecommendation(obj.recommendation),
    pricing_disclaimer: asString(obj, 'pricing_disclaimer', 'TransportRecommendResponse'),
    provider_mode: providerMode,
    transit_notice: asNullableString(obj, 'transit_notice', 'TransportRecommendResponse') ?? null,
  };
}

function asNullableFiniteNumber(
  obj: Record<string, unknown>,
  field: string,
  label: string
): number | null {
  const val = obj[field];
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    unexpected(`Expected nullable finite number ${label}.${field}`);
  }
  return val;
}

function parseTransportPlaceSuggestion(body: unknown): TransportPlaceSuggestion {
  const obj = asRecord(body, 'TransportPlaceSuggestion');
  return {
    ref_id: asString(obj, 'ref_id', 'TransportPlaceSuggestion'),
    name: asString(obj, 'name', 'TransportPlaceSuggestion'),
    address: asString(obj, 'address', 'TransportPlaceSuggestion'),
    lat: asNullableFiniteNumber(obj, 'lat', 'TransportPlaceSuggestion'),
    lng: asNullableFiniteNumber(obj, 'lng', 'TransportPlaceSuggestion'),
  };
}

export function parseTransportAutocompleteResponse(body: unknown): TransportAutocompleteResponse {
  const obj = asRecord(body, 'TransportAutocompleteResponse');
  if (!Array.isArray(obj.items)) {
    unexpected('Expected array TransportAutocompleteResponse.items');
  }
  const providerMode = obj.provider_mode;
  if (providerMode !== 'mock' && providerMode !== 'vietmap') {
    unexpected('Expected valid TransportAutocompleteResponse.provider_mode');
  }
  return {
    items: obj.items.map(parseTransportPlaceSuggestion),
    provider_mode: providerMode,
  };
}

export function parseTransportPlaceDetail(body: unknown): TransportPlaceDetail {
  const obj = asRecord(body, 'TransportPlaceDetail');
  return {
    ref_id: asString(obj, 'ref_id', 'TransportPlaceDetail'),
    name: asString(obj, 'name', 'TransportPlaceDetail'),
    address: asString(obj, 'address', 'TransportPlaceDetail'),
    lat: asFiniteNumber(obj, 'lat', 'TransportPlaceDetail'),
    lng: asFiniteNumber(obj, 'lng', 'TransportPlaceDetail'),
  };
}

export interface GmailVerificationState {
  code: string | null;
  link: string | null;
  received_at: string | null;
}

export interface ForwardingAliasResponse {
  alias_email: string;
  created_at: string;
  verification: GmailVerificationState | null;
}

export interface ClearVerificationResponse {
  cleared: boolean;
  alias_email: string;
}

function parseGmailVerificationState(body: unknown): GmailVerificationState {
  const obj = asRecord(body, 'GmailVerificationState');
  return {
    code: asNullableString(obj, 'code', 'GmailVerificationState') ?? null,
    link: asNullableString(obj, 'link', 'GmailVerificationState') ?? null,
    received_at: asNullableString(obj, 'received_at', 'GmailVerificationState') ?? null,
  };
}

export function parseForwardingAliasResponse(body: unknown): ForwardingAliasResponse {
  const obj = asRecord(body, 'ForwardingAliasResponse');
  const rawVerification = obj.verification;
  return {
    alias_email: asString(obj, 'alias_email', 'ForwardingAliasResponse'),
    created_at: asString(obj, 'created_at', 'ForwardingAliasResponse'),
    verification:
      rawVerification === undefined || rawVerification === null
        ? null
        : parseGmailVerificationState(rawVerification),
  };
}

export function parseClearVerificationResponse(body: unknown): ClearVerificationResponse {
  const obj = asRecord(body, 'ClearVerificationResponse');
  if (typeof obj.cleared !== 'boolean') {
    unexpected('Expected boolean ClearVerificationResponse.cleared');
  }
  return {
    cleared: obj.cleared,
    alias_email: asString(obj, 'alias_email', 'ClearVerificationResponse'),
  };
}

export type ItemCategory =
  | 'study'
  | 'snacks_drinks'
  | 'fashion'
  | 'tech_accessories'
  | 'personal_care'
  | 'dorm_living'
  | 'other';

export type PaymentMethod =
  | 'shopeepay'
  | 'cod'
  | 'card'
  | 'bank_transfer'
  | 'spaylater'
  | 'unknown';

export type PendingCaptureStatus = 'pending' | 'confirmed' | 'attached' | 'ignored';

export interface OrderItemResponse {
  id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  item_category: ItemCategory;
  transaction_id?: string | null;
}

export interface DuplicateCandidateSummary {
  id: string;
  amount: number;
  category: string;
  date: string;
  note: string | null;
}

export interface PendingCaptureResponse {
  id: string;
  source: 'shopee_email' | 'sample_test';
  platform: string;
  external_order_id: string | null;
  merchant: string;
  order_date: string;
  total_paid: number;
  shipping_fee: number;
  discount_total: number;
  payment_method: PaymentMethod;
  needs_review: boolean;
  review_reason: string | null;
  status: PendingCaptureStatus;
  confirmed_transaction_id?: string | null;
  matched_transaction_id?: string | null;
  duplicate_candidate?: DuplicateCandidateSummary | null;
  order_items: OrderItemResponse[];
  created_at: string;
}

export interface PendingCaptureListResponse {
  items: PendingCaptureResponse[];
  total_count: number;
  total_amount: number;
}

export type PendingCaptureReviewAction = 'CONFIRM' | 'IGNORE' | 'ATTACH';

export interface PendingCaptureReviewRequest {
  action: PendingCaptureReviewAction;
  amount?: number;
  category?: string;
  date?: string;
  note?: string;
  confirm_large_amount?: boolean;
  item_categories?: Record<string, ItemCategory>;
  target_transaction_id?: string | null;
}

export interface PendingCaptureReviewResponse {
  pending_capture: PendingCaptureResponse;
  transaction: TransactionResponse | null;
  budget_summary: BudgetSummaryResponse | null;
}

export const ITEM_CATEGORY_OPTIONS: readonly ItemCategory[] = [
  'study',
  'snacks_drinks',
  'fashion',
  'tech_accessories',
  'personal_care',
  'dorm_living',
  'other',
];

export const ITEM_CATEGORY_LABELS: Record<ItemCategory, string> = {
  study: 'Học tập',
  snacks_drinks: 'Ăn vặt & Đồ uống',
  fashion: 'Thời trang',
  tech_accessories: 'Phụ kiện & Công nghệ',
  personal_care: 'Chăm sóc cá nhân',
  dorm_living: 'Đồ dùng phòng trọ',
  other: 'Khác',
};

export interface ItemizedCategoryBreakdown {
  category: ItemCategory;
  label: string;
  amount: number;
  item_count: number;
  percentage: number;
}

export interface TopPurchasedItem {
  name: string;
  item_category: ItemCategory;
  quantity: number;
  total_amount: number;
  order_count: number;
}

export interface ItemizedStatsResponse {
  period: ReportPeriod;
  start_date: string;
  end_date: string;
  total_amount: number;
  total_items: number;
  order_count: number;
  categories: ItemizedCategoryBreakdown[];
  top_items: TopPurchasedItem[];
}

const VALID_PAYMENT_METHODS: readonly PaymentMethod[] = [
  'shopeepay',
  'cod',
  'card',
  'bank_transfer',
  'spaylater',
  'unknown',
];

const VALID_PENDING_STATUSES: readonly PendingCaptureStatus[] = [
  'pending',
  'confirmed',
  'attached',
  'ignored',
];

export function parseOrderItemResponse(body: unknown): OrderItemResponse {
  const obj = asRecord(body, 'OrderItemResponse');
  const category = asString(obj, 'item_category', 'OrderItemResponse');
  if (!ITEM_CATEGORY_OPTIONS.includes(category as ItemCategory)) {
    unexpected('Expected valid OrderItemResponse.item_category');
  }
  return {
    id: asString(obj, 'id', 'OrderItemResponse'),
    name: asString(obj, 'name', 'OrderItemResponse'),
    quantity: asSafeInteger(obj, 'quantity', 'OrderItemResponse'),
    unit_price: asSafeInteger(obj, 'unit_price', 'OrderItemResponse'),
    line_total: asSafeInteger(obj, 'line_total', 'OrderItemResponse'),
    item_category: category as ItemCategory,
    transaction_id: asNullableString(obj, 'transaction_id', 'OrderItemResponse') ?? null,
  };
}

export function parseDuplicateCandidateSummary(body: unknown): DuplicateCandidateSummary {
  const obj = asRecord(body, 'DuplicateCandidateSummary');
  return {
    id: asString(obj, 'id', 'DuplicateCandidateSummary'),
    amount: asSafeInteger(obj, 'amount', 'DuplicateCandidateSummary'),
    category: asString(obj, 'category', 'DuplicateCandidateSummary'),
    date: asString(obj, 'date', 'DuplicateCandidateSummary'),
    note: asNullableString(obj, 'note', 'DuplicateCandidateSummary') ?? null,
  };
}

export function parsePendingCaptureResponse(body: unknown): PendingCaptureResponse {
  const obj = asRecord(body, 'PendingCaptureResponse');
  const source = asString(obj, 'source', 'PendingCaptureResponse');
  if (source !== 'shopee_email' && source !== 'sample_test') {
    unexpected('Expected valid PendingCaptureResponse.source');
  }
  const paymentMethod = asString(obj, 'payment_method', 'PendingCaptureResponse');
  if (!VALID_PAYMENT_METHODS.includes(paymentMethod as PaymentMethod)) {
    unexpected('Expected valid PendingCaptureResponse.payment_method');
  }
  const status = asString(obj, 'status', 'PendingCaptureResponse');
  if (!VALID_PENDING_STATUSES.includes(status as PendingCaptureStatus)) {
    unexpected('Expected valid PendingCaptureResponse.status');
  }
  if (!Array.isArray(obj.order_items)) {
    unexpected('Expected array PendingCaptureResponse.order_items');
  }
  return {
    id: asString(obj, 'id', 'PendingCaptureResponse'),
    source,
    platform: asString(obj, 'platform', 'PendingCaptureResponse'),
    external_order_id: asNullableString(obj, 'external_order_id', 'PendingCaptureResponse') ?? null,
    merchant: asString(obj, 'merchant', 'PendingCaptureResponse'),
    order_date: asString(obj, 'order_date', 'PendingCaptureResponse'),
    total_paid: asSafeInteger(obj, 'total_paid', 'PendingCaptureResponse'),
    shipping_fee: asSafeInteger(obj, 'shipping_fee', 'PendingCaptureResponse'),
    discount_total: asSafeInteger(obj, 'discount_total', 'PendingCaptureResponse'),
    payment_method: paymentMethod as PaymentMethod,
    needs_review: asBoolean(obj, 'needs_review', 'PendingCaptureResponse'),
    review_reason: asNullableString(obj, 'review_reason', 'PendingCaptureResponse') ?? null,
    status: status as PendingCaptureStatus,
    confirmed_transaction_id:
      asNullableString(obj, 'confirmed_transaction_id', 'PendingCaptureResponse') ?? null,
    matched_transaction_id:
      asNullableString(obj, 'matched_transaction_id', 'PendingCaptureResponse') ?? null,
    duplicate_candidate:
      obj.duplicate_candidate === null || obj.duplicate_candidate === undefined
        ? null
        : parseDuplicateCandidateSummary(obj.duplicate_candidate),
    order_items: obj.order_items.map(parseOrderItemResponse),
    created_at: asString(obj, 'created_at', 'PendingCaptureResponse'),
  };
}

export function parsePendingCaptureListResponse(body: unknown): PendingCaptureListResponse {
  const obj = asRecord(body, 'PendingCaptureListResponse');
  if (!Array.isArray(obj.items)) {
    unexpected('Expected array PendingCaptureListResponse.items');
  }
  return {
    items: obj.items.map(parsePendingCaptureResponse),
    total_count: asSafeInteger(obj, 'total_count', 'PendingCaptureListResponse'),
    total_amount: asSafeInteger(obj, 'total_amount', 'PendingCaptureListResponse'),
  };
}

export function parsePendingCaptureReviewResponse(body: unknown): PendingCaptureReviewResponse {
  const obj = asRecord(body, 'PendingCaptureReviewResponse');
  return {
    pending_capture: parsePendingCaptureResponse(obj.pending_capture),
    transaction:
      obj.transaction === null || obj.transaction === undefined
        ? null
        : parseTransaction(obj.transaction),
    budget_summary:
      obj.budget_summary === null || obj.budget_summary === undefined
        ? null
        : parseBudgetSummary(obj.budget_summary),
  };
}

export function parseItemizedStatsResponse(body: unknown): ItemizedStatsResponse {
  const obj = asRecord(body, 'ItemizedStatsResponse');
  const period = asString(obj, 'period', 'ItemizedStatsResponse');
  if (period !== 'week' && period !== 'month' && period !== 'year') {
    unexpected('Expected valid ItemizedStatsResponse.period');
  }
  if (!Array.isArray(obj.categories)) {
    unexpected('Expected array ItemizedStatsResponse.categories');
  }
  if (!Array.isArray(obj.top_items)) {
    unexpected('Expected array ItemizedStatsResponse.top_items');
  }

  const categories: ItemizedCategoryBreakdown[] = obj.categories.map((raw) => {
    const c = asRecord(raw, 'ItemizedCategoryBreakdown');
    const cat = asString(c, 'category', 'ItemizedCategoryBreakdown');
    if (!ITEM_CATEGORY_OPTIONS.includes(cat as ItemCategory)) {
      unexpected('Expected valid ItemizedCategoryBreakdown.category');
    }
    return {
      category: cat as ItemCategory,
      label: asString(c, 'label', 'ItemizedCategoryBreakdown'),
      amount: asSafeInteger(c, 'amount', 'ItemizedCategoryBreakdown'),
      item_count: asSafeInteger(c, 'item_count', 'ItemizedCategoryBreakdown'),
      percentage: asFiniteNumber(c, 'percentage', 'ItemizedCategoryBreakdown'),
    };
  });

  const topItems: TopPurchasedItem[] = obj.top_items.map((raw) => {
    const item = asRecord(raw, 'TopPurchasedItem');
    const cat = asString(item, 'item_category', 'TopPurchasedItem');
    if (!ITEM_CATEGORY_OPTIONS.includes(cat as ItemCategory)) {
      unexpected('Expected valid TopPurchasedItem.item_category');
    }
    return {
      name: asString(item, 'name', 'TopPurchasedItem'),
      item_category: cat as ItemCategory,
      quantity: asSafeInteger(item, 'quantity', 'TopPurchasedItem'),
      total_amount: asSafeInteger(item, 'total_amount', 'TopPurchasedItem'),
      order_count: asSafeInteger(item, 'order_count', 'TopPurchasedItem'),
    };
  });

  return {
    period,
    start_date: asString(obj, 'start_date', 'ItemizedStatsResponse'),
    end_date: asString(obj, 'end_date', 'ItemizedStatsResponse'),
    total_amount: asSafeInteger(obj, 'total_amount', 'ItemizedStatsResponse'),
    total_items: asSafeInteger(obj, 'total_items', 'ItemizedStatsResponse'),
    order_count: asSafeInteger(obj, 'order_count', 'ItemizedStatsResponse'),
    categories,
    top_items: topItems,
  };
}
