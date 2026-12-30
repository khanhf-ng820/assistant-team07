"""CARENTA FastAPI entrypoint."""

from __future__ import annotations

import datetime as dt
import hmac
import logging
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Path, Query, Response, status
from pydantic import BaseModel, Field, SecretStr

from app.assistant_schemas import (
    AssistantSnapshotResponse,
    JobName,
    JobStatusResponse,
    ProactiveTriggerListResponse,
    ReadinessResponse,
    ScheduledJobRunResponse,
    TriggerDismissResponse,
)
from app.auth import (
    AuthConfig,
    AuthIdentity,
    TokenVerifier,
    load_auth_config,
    make_current_identity_dependency,
)
from app.chat_gemini import ChatModel, FinancialChatService, GeminiChatModel, build_chat_router
from app.email_ingest import (
    EmailIngestService,
    EmailParserProtocol,
    ForwardingAliasStore,
    InMemoryForwardingAliasStore,
    InMemoryPendingCaptureStore,
    PendingCaptureStore,
    SupabaseForwardingAliasStore,
    SupabasePendingCaptureStore,
    build_email_ingest_router,
)
from app.shopee_parser import DeterministicShopeeEmailParser, GeminiEmailParser
from app.errors import ApiHttpError, register_error_handlers
from app.receipt_ocr import ReceiptExtractor, build_receipt_router
from app.habits import HabitSuggestionResponse
from app.reports_gemini import (
    CoachFinances,
    GeminiReportCoach,
    ReportCoachProtocol,
    SpendingReportService,
)
from app.orchestrator import AssistantOrchestrator, InsightProviderProtocol
from app.validation import MAX_AMOUNT_VND, FinancialInputError, format_vnd
from app.repository import (
    ActiveGoalExistsError,
    DeletedIdempotencyKeyError,
    IdempotencyConflictError,
    InsufficientSavingsError,
    InMemoryRepository,
    repository as default_repository,
)
from app.scheduler import (
    AssistantStateStore,
    BackgroundJobScheduler,
    Clock,
    HabitAnalyzerProtocol,
)
from app.schemas import (
    BudgetSummaryResponse,
    GoalAllocationRequest,
    GoalCreate,
    GoalResponse,
    GoalUpdate,
    GoalWithdrawalRequest,
    ReportPeriod,
    SavingsMovementResponse,
    SpendingReportResponse,
    TransactionCreate,
    TransactionListResponse,
    TransactionResponse,
)
from app.settings import (
    EmailIngestSettings,
    SchedulerSettings,
    load_email_ingest_settings,
    load_gemini_settings,
    load_report_coach_enabled,
    load_scheduler_settings,
    has_supabase_db_keys,
    load_supabase_settings,
    load_vietmap_settings,
)
from app.spending_coach import (
    GeminiSpendingCoach,
    SpendingCoachModel,
    SpendingCoachService,
    build_spending_coach_router,
)
from app.transport import (
    ADVISOR_TIMEOUT_SECONDS,
    GeminiTransportAdvisor,
    MockProvider,
    RoutingProvider,
    TransportAdvisorProtocol,
    TransportService,
    VietMapProvider,
    build_transport_router,
)
from app.voice_capture import (
    UnavailableVoiceParser,
    VoiceCaptureDraft,
    VoiceCaptureRequest,
    VoiceCaptureService,
    VoiceParserProtocol,
    VoiceQuotaTracker,
    VoiceStorageHook,
)
from app.voice_gemini import GeminiVoiceParser, build_gemini_client

logger = logging.getLogger(__name__)


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: Literal["carenta-api"] = "carenta-api"


HabitId = Annotated[str, Path(pattern=r"^[a-f0-9]{64}$")]


class BudgetConfigRequest(BaseModel):
    opening_balance: Optional[int] = Field(default=None, ge=0, le=MAX_AMOUNT_VND, strict=True)
    unpaid_commitments: Optional[int] = Field(default=None, ge=0, le=MAX_AMOUNT_VND, strict=True)
    savings_reserved: Optional[int] = Field(default=None, ge=0, le=MAX_AMOUNT_VND, strict=True)
    payday: Optional[int] = Field(default=None, ge=1, le=31, strict=True)


def _verify_scheduler_secret(
    configured_secret: SecretStr | None,
    provided_secret: str | None,
) -> None:
    if configured_secret is None:
        raise ApiHttpError(
            503,
            "SCHEDULER_SECRET_UNCONFIGURED",
            "Internal scheduler secret is not configured.",
        )
    expected = configured_secret.get_secret_value()
    candidate = (provided_secret or "").strip()
    if not candidate or not hmac.compare_digest(candidate, expected):
        raise ApiHttpError(
            403,
            "SCHEDULER_FORBIDDEN",
            "Invalid or missing scheduler secret.",
        )


def _make_voice_capture_handler(
    get_current_identity: Callable[..., AuthIdentity],
    voice_service: VoiceCaptureService,
):
    async def capture_voice(
        payload: VoiceCaptureRequest,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> VoiceCaptureDraft:
        return await voice_service.process_capture(
            user_id=identity.user_id,
            payload=payload,
        )

    return capture_voice

def create_router(
    get_current_identity: Callable[..., AuthIdentity],
    repo: InMemoryRepository,
    scheduler: BackgroundJobScheduler | None = None,
    orchestrator: AssistantOrchestrator | None = None,
    voice_service: VoiceCaptureService | None = None,
    report_service: SpendingReportService | None = None,
) -> APIRouter:
    router = APIRouter()
    if scheduler is not None:
        active_scheduler = scheduler
    else:
        active_scheduler = BackgroundJobScheduler(
            repo=repo, state_store=AssistantStateStore()
        )
    active_orchestrator = orchestrator or AssistantOrchestrator(
        repo=repo,
        state_store=active_scheduler.state_store,
        scheduler=active_scheduler,
    )
    active_voice_service = voice_service or VoiceCaptureService()
    active_report_service = report_service or SpendingReportService()

    def _create_active_goal(
        user_id: str, payload: GoalCreate, today: Optional[dt.date]
    ) -> GoalResponse:
        try:
            goal = repo.set_active_goal(user_id, payload, today=today)
        except ActiveGoalExistsError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        active_orchestrator.on_ledger_mutated(user_id)
        return goal

    # --- Transactions ---

    @router.get("/transactions", response_model=TransactionListResponse)
    def list_transactions(
        response: Response,
        start_date: Optional[dt.date] = Query(None, description="Filter transactions on or after this date"),
        end_date: Optional[dt.date] = Query(None, description="Filter transactions on or before this date"),
        kind: Optional[Literal["income", "expense"]] = Query(None, description="Filter by transaction type"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransactionListResponse:
        items, revision = repo.list_transactions_with_revision(
            identity.user_id, start_date=start_date, end_date=end_date, kind=kind
        )
        response.headers["X-Ledger-Revision"] = str(revision)
        total_income = sum(t.amount for t in items if t.kind == "income")
        total_expense = sum(t.amount for t in items if t.kind == "expense")
        return TransactionListResponse(
            items=items,
            total=len(items),
            total_income=total_income,
            total_expense=total_expense,
        )

    @router.post("/transactions", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED)
    def create_transaction(
        payload: TransactionCreate,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransactionResponse:
        try:
            created = repo.create_transaction(identity.user_id, payload)
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        except DeletedIdempotencyKeyError as exc:
            raise ApiHttpError(
                status.HTTP_410_GONE, "IDEMPOTENCY_KEY_DELETED", str(exc)
            ) from exc
        except FinancialInputError as exc:
            # #56: future dates, ledger overflow, and MU01 large-amount confirmation.
            raise ApiHttpError(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.code, exc.message) from exc
        if repo.get_transaction(identity.user_id, created.id) is not None:
            active_orchestrator.on_transaction_recorded(identity.user_id, created)
        return created

    @router.get("/transactions/{transaction_id}", response_model=TransactionResponse)
    def get_transaction(
        transaction_id: str,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransactionResponse:
        item = repo.get_transaction(identity.user_id, transaction_id)
        if not item:
            raise HTTPException(status_code=404, detail="Transaction not found")
        return item

    @router.delete("/transactions/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_transaction(
        transaction_id: str,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> None:
        if not repo.delete_transaction(identity.user_id, transaction_id):
            raise HTTPException(status_code=404, detail="Transaction not found")
        active_orchestrator.on_ledger_mutated(identity.user_id)

    @router.get("/habits/suggestion", response_model=HabitSuggestionResponse)
    def get_habit_suggestion(
        response: Response, identity: AuthIdentity = Depends(get_current_identity),
    ) -> HabitSuggestionResponse:
        response.headers["Cache-Control"] = "no-store"
        return HabitSuggestionResponse(suggestion=repo.get_habit_suggestion(identity.user_id))

    @router.post("/habits/{suggestion_id}/confirm", response_model=TransactionResponse)
    def confirm_habit(
        suggestion_id: HabitId, identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransactionResponse:
        try:
            transaction = repo.confirm_habit(identity.user_id, suggestion_id)
        except IdempotencyConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except FinancialInputError as error:
            raise ApiHttpError(status.HTTP_422_UNPROCESSABLE_CONTENT, error.code, error.message) from error
        if transaction is None:
            raise ApiHttpError(409, "HABIT_STALE", "This suggestion is no longer available.")
        active_orchestrator.on_transaction_recorded(identity.user_id, transaction)
        return transaction

    @router.post("/habits/{suggestion_id}/dismiss", response_model=HabitSuggestionResponse)
    def dismiss_habit(
        suggestion_id: HabitId, identity: AuthIdentity = Depends(get_current_identity),
    ) -> HabitSuggestionResponse:
        if not repo.dismiss_habit(identity.user_id, suggestion_id):
            raise ApiHttpError(409, "HABIT_STALE", "This suggestion is no longer available.")
        return HabitSuggestionResponse(suggestion=None)

    # --- Budget Summary (Safe-to-Spend & Recovery) ---

    @router.get("/budget/summary", response_model=BudgetSummaryResponse)
    def get_budget_summary(
        response: Response,
        today: Optional[dt.date] = Query(None, description="Calculation reference date (defaults to today)"),
        days_remaining: Optional[int] = Query(None, gt=0, description="Override remaining days in planning period"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> BudgetSummaryResponse:
        summary, revision = repo.get_budget_summary_with_revision(
            identity.user_id, today=today, days_remaining=days_remaining
        )
        response.headers["X-Ledger-Revision"] = str(revision)
        return summary

    @router.get("/reports", response_model=SpendingReportResponse)
    async def get_spending_report(
        period: ReportPeriod = Query("week", description="Aggregation window: week, month, or year"),
        today: Optional[dt.date] = Query(None, description="Reference date (defaults to UTC+7 today)"),
        daily_limit: Optional[int] = Query(
            None, ge=0, le=MAX_AMOUNT_VND, description="The student's own limit for today, kept on the phone"
        ),
        refresh: bool = Query(False, description="Ask for new advice instead of repeating the last one"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> SpendingReportResponse:
        items, revision = repo.list_transactions_with_revision(identity.user_id)
        # Solutions have to fit the budget and goal, so the coach sees both next to the statistics.
        finances = CoachFinances(
            budget=repo.get_budget_summary(identity.user_id, today=today),
            goal=repo.get_active_goal(identity.user_id, today=today),
            own_daily_limit=daily_limit,
        )
        return await active_report_service.build_report(
            finances=finances,
            user_id=identity.user_id,
            transactions=items,
            ledger_revision=revision,
            period=period,
            today=today,
            refresh=refresh,
        )

    @router.post("/budget/config", status_code=status.HTTP_200_OK)
    def configure_budget(
        payload: BudgetConfigRequest,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> dict[str, str]:
        repo.configure_budget(
            identity.user_id,
            opening_balance=payload.opening_balance,
            unpaid_commitments=payload.unpaid_commitments,
            savings_reserved=payload.savings_reserved,
            payday=payload.payday,
        )
        active_orchestrator.on_ledger_mutated(identity.user_id)
        return {"status": "ok", "message": "Budget parameters updated"}

    # --- Saving Goals ---

    @router.get("/goals", response_model=list[GoalResponse])
    def list_goals(
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> list[GoalResponse]:
        return repo.list_goals(identity.user_id, today=today)

    @router.post("/goals", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
    def create_goal(
        payload: GoalCreate,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        return _create_active_goal(identity.user_id, payload, today)

    @router.get("/goal", response_model=GoalResponse)
    def get_active_goal(
        response: Response,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        goal, revision = repo.get_active_goal_with_revision(identity.user_id, today=today)
        response.headers["X-Ledger-Revision"] = str(revision)
        if not goal:
            raise HTTPException(
                status_code=404,
                detail="No active goal found",
                headers={"X-Ledger-Revision": str(revision)},
            )
        return goal

    @router.post("/goal", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
    def set_active_goal(
        payload: GoalCreate,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        return _create_active_goal(identity.user_id, payload, today)

    @router.patch("/goal", response_model=GoalResponse)
    def update_active_goal(
        payload: GoalUpdate,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        goal = repo.update_active_goal(identity.user_id, payload, today=today)
        if not goal:
            raise HTTPException(status_code=404, detail="No active goal to update")
        active_orchestrator.on_ledger_mutated(identity.user_id)
        return goal

    @router.post("/goal/allocate", response_model=GoalResponse)
    def allocate_savings(
        payload: GoalAllocationRequest,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        try:
            goal = repo.allocate_to_active_goal(
                identity.user_id, payload.amount, today=today, idempotency_key=payload.idempotency_key
            )
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        if not goal:
            raise HTTPException(status_code=404, detail="No active goal to allocate savings to")
        active_orchestrator.on_ledger_mutated(identity.user_id)
        return goal

    @router.post("/goal/withdraw", response_model=GoalResponse)
    def withdraw_savings(
        payload: GoalWithdrawalRequest,
        today: Optional[dt.date] = Query(None, description="Calculation reference date"),
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> GoalResponse:
        try:
            goal = repo.withdraw_from_active_goal(
                identity.user_id, payload.amount, payload.reason, payload.idempotency_key, today=today
            )
        except InsufficientSavingsError as exc:
            raise ApiHttpError(
                409,
                "SAVINGS_INSUFFICIENT",
                f"Trong heo chỉ còn {format_vnd(exc.available)}, không đủ để rút số tiền này.",
            ) from exc
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        if not goal:
            raise HTTPException(status_code=404, detail="No active goal to withdraw savings from")
        active_orchestrator.on_ledger_mutated(identity.user_id)
        return goal

    @router.get("/goal/movements", response_model=list[SavingsMovementResponse])
    def list_savings_movements(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> list[SavingsMovementResponse]:
        return repo.list_savings_movements(identity.user_id)

    # --- Assistant Orchestration ---

    @router.get("/assistant/snapshot", response_model=AssistantSnapshotResponse)
    def get_assistant_snapshot(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> AssistantSnapshotResponse:
        return active_orchestrator.get_snapshot(identity.user_id)

    @router.get("/assistant/triggers", response_model=ProactiveTriggerListResponse)
    def list_proactive_triggers(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ProactiveTriggerListResponse:
        return active_orchestrator.list_triggers(identity.user_id)

    @router.post(
        "/assistant/triggers/{trigger_id}/dismiss",
        response_model=TriggerDismissResponse,
    )
    def dismiss_proactive_trigger(
        trigger_id: str,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TriggerDismissResponse:
        return active_orchestrator.dismiss_trigger(identity.user_id, trigger_id)

    # --- Background Scheduler & Jobs ---

    @router.post("/jobs/{job_name}/run", response_model=ScheduledJobRunResponse)
    def run_user_job(
        job_name: JobName,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ScheduledJobRunResponse:
        return active_scheduler.run_job_for_owner(identity.user_id, job_name)

    @router.get("/jobs/status", response_model=JobStatusResponse)
    def get_job_status(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> JobStatusResponse:
        return active_scheduler.get_status(identity.user_id)

    @router.post("/internal/jobs/{job_name}/run", response_model=ScheduledJobRunResponse)
    def run_internal_job(
        job_name: JobName,
        x_scheduler_secret: str | None = Header(default=None, alias="X-Scheduler-Secret"),
    ) -> ScheduledJobRunResponse:
        _verify_scheduler_secret(
            active_scheduler.settings.scheduler_secret,
            x_scheduler_secret,
        )
        return active_scheduler.run_job_for_all_owners(job_name)

    # --- Voice Capture ---

    router.add_api_route(
        "/capture/voice",
        _make_voice_capture_handler(get_current_identity, active_voice_service),
        methods=["POST"],
        response_model=VoiceCaptureDraft,
    )

    return router


def create_app(
    auth_config: AuthConfig | None = None,
    token_verifier: TokenVerifier | None = None,
    repository: InMemoryRepository | None = None,
    clock: Clock | None = None,
    scheduler_config: SchedulerSettings | None = None,
    scheduler_settings: SchedulerSettings | None = None,
    habit_analyzer: HabitAnalyzerProtocol | None = None,
    scheduler_secret: str | None = None,
    insight_provider: InsightProviderProtocol | None = None,
    voice_parser: VoiceParserProtocol | None = None,
    voice_quota_tracker: VoiceQuotaTracker | None = None,
    voice_storage_hook: VoiceStorageHook | None = None,
    report_coach: ReportCoachProtocol | None = None,
    *,
    receipt_extractor: ReceiptExtractor | None = None,
    routing_provider: RoutingProvider | None = None,
    transport_advisor: TransportAdvisorProtocol | None = None,
    transport_advisor_timeout_seconds: float = ADVISOR_TIMEOUT_SECONDS,
    email_webhook_secret: str | None = None,
    forwarding_domain: str | None = None,
    email_parser: EmailParserProtocol | None = None,
    forwarding_alias_store: ForwardingAliasStore | None = None,
    pending_capture_store: PendingCaptureStore | None = None,
    chat_model: ChatModel | None = None,
    spending_coach: SpendingCoachModel | None = None,
) -> FastAPI:
    resolved_config = auth_config or load_auth_config()
    get_current_identity = make_current_identity_dependency(
        resolved_config, verifier=token_verifier
    )
    active_repo = default_repository if repository is None else repository
    resolved_scheduler = (
        scheduler_config or scheduler_settings or load_scheduler_settings()
    )
    if scheduler_secret is not None:
        cleaned_secret = scheduler_secret.strip()
        resolved_scheduler = SchedulerSettings(
            enabled=resolved_scheduler.enabled,
            poll_interval_seconds=resolved_scheduler.poll_interval_seconds,
            evening_reminder_time=resolved_scheduler.evening_reminder_time,
            habit_analysis_time=resolved_scheduler.habit_analysis_time,
            scheduler_secret=SecretStr(cleaned_secret) if cleaned_secret else None,
        )
    state_store = AssistantStateStore()
    active_scheduler = BackgroundJobScheduler(
        repo=active_repo,
        state_store=state_store,
        settings=resolved_scheduler,
        clock=clock,
        habit_analyzer=habit_analyzer,
    )
    active_orchestrator = AssistantOrchestrator(
        repo=active_repo,
        state_store=state_store,
        scheduler=active_scheduler,
        clock=clock,
        insight_provider=insight_provider,
    )
    active_voice_service = VoiceCaptureService(
        parser=voice_parser,
        quota_tracker=voice_quota_tracker,
        storage_hook=voice_storage_hook,
    )
    active_report_service = SpendingReportService(coach=report_coach)
    active_chat_service = FinancialChatService(active_repo, model=chat_model)
    active_spending_coach = SpendingCoachService(active_repo, model=spending_coach)

    resolved_routing_provider = routing_provider
    if resolved_routing_provider is None:
        vietmap_settings = load_vietmap_settings()
        resolved_routing_provider = (
            VietMapProvider(vietmap_settings) if vietmap_settings is not None else MockProvider()
        )
    active_transport_service = TransportService(
        repo=active_repo,
        routing_provider=resolved_routing_provider,
        clock=clock,
        advisor=transport_advisor,
        advisor_timeout_seconds=transport_advisor_timeout_seconds,
    )
    resolved_email_settings = load_email_ingest_settings()
    if email_webhook_secret is not None or forwarding_domain is not None:
        cleaned_email_secret = (
            email_webhook_secret.strip()
            if email_webhook_secret is not None
            else (
                resolved_email_settings.webhook_secret.get_secret_value()
                if resolved_email_settings.webhook_secret is not None
                else ""
            )
        )
        resolved_domain = (
            forwarding_domain.strip().lower()
            if forwarding_domain is not None and forwarding_domain.strip()
            else resolved_email_settings.forwarding_domain
        )
        resolved_email_settings = EmailIngestSettings(
            webhook_secret=SecretStr(cleaned_email_secret) if cleaned_email_secret else None,
            forwarding_domain=resolved_domain,
        )
    resolved_forwarding_store: ForwardingAliasStore
    resolved_pending_store: PendingCaptureStore
    supabase_settings = load_supabase_settings() if has_supabase_db_keys() else None

    if forwarding_alias_store is not None:
        resolved_forwarding_store = forwarding_alias_store
    elif supabase_settings is not None:
        resolved_forwarding_store = SupabaseForwardingAliasStore(
            supabase_settings,
            domain=resolved_email_settings.forwarding_domain,
        )
    else:
        resolved_forwarding_store = InMemoryForwardingAliasStore(
            domain=resolved_email_settings.forwarding_domain
        )

    if pending_capture_store is not None:
        resolved_pending_store = pending_capture_store
    elif supabase_settings is not None:
        resolved_pending_store = SupabasePendingCaptureStore(supabase_settings)
    else:
        resolved_pending_store = InMemoryPendingCaptureStore()

    active_email_ingest_service = EmailIngestService(
        store=resolved_forwarding_store,
        webhook_secret=resolved_email_settings.webhook_secret,
        email_parser=email_parser,
        pending_store=resolved_pending_store,
        repo=active_repo,
        on_transaction_recorded=active_orchestrator.on_transaction_recorded,
        on_items_attached=active_orchestrator.invalidate_insights,
    )
    active_orchestrator.set_itemized_summary_provider(
        lambda user_id, today: active_email_ingest_service.get_itemized_stats(
            user_id, period="month", today=today
        )
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        await active_scheduler.start()
        gemini_client = None
        want_default_voice = voice_parser is None
        want_default_report = report_coach is None and load_report_coach_enabled()
        want_default_transport = transport_advisor is None and want_default_voice
        want_default_email = email_parser is None and want_default_voice
        want_default_chat = chat_model is None
        want_default_coach = spending_coach is None
        if (
            want_default_voice or want_default_report or want_default_email
            or want_default_chat or want_default_coach
        ):
            try:
                gemini_settings = load_gemini_settings()
                if gemini_settings is not None:
                    gemini_client = build_gemini_client(gemini_settings)
                    if want_default_chat:
                        active_chat_service.set_model(GeminiChatModel(
                            client=gemini_client,
                            model=gemini_settings.model,
                            timeout_seconds=gemini_settings.timeout_ms / 1000.0,
                        ))
                    if want_default_coach:
                        active_spending_coach.set_model(GeminiSpendingCoach(
                            client=gemini_client,
                            model=gemini_settings.model,
                            timeout_seconds=min(15.0, gemini_settings.timeout_ms / 1000.0),
                        ))
                    if want_default_voice:
                        active_voice_service.set_parser(
                            GeminiVoiceParser(
                                client=gemini_client,
                                model=gemini_settings.model,
                                timeout_seconds=gemini_settings.timeout_ms / 1000.0,
                            )
                        )
                    if want_default_report:
                        active_report_service.set_coach(
                            GeminiReportCoach(
                                client=gemini_client,
                                model=gemini_settings.model,
                                timeout_seconds=min(15.0, gemini_settings.timeout_ms / 1000.0),
                            )
                        )
                    if want_default_transport:
                        active_transport_service.set_advisor(
                            GeminiTransportAdvisor(
                                client=gemini_client,
                                model=gemini_settings.model,
                                timeout_seconds=transport_advisor_timeout_seconds,
                            )
                        )
                    if want_default_email:
                        active_email_ingest_service.set_email_parser(
                            GeminiEmailParser(
                                client=gemini_client,
                                model=gemini_settings.model,
                                timeout_seconds=min(15.0, gemini_settings.timeout_ms / 1000.0),
                            )
                        )
            except Exception as exc:
                logger.error("%s: Gemini configuration failed (%s)", type(exc).__name__, exc)

        try:
            yield
        finally:
            try:
                if gemini_client is not None:
                    if want_default_chat:
                        active_chat_service.set_model(None)
                    if want_default_coach:
                        active_spending_coach.set_model(None)
                    if want_default_voice:
                        active_voice_service.set_parser(UnavailableVoiceParser())
                    if want_default_report:
                        active_report_service.set_coach(None)
                    if want_default_transport:
                        active_transport_service.set_advisor(None)
                    if want_default_email:
                        active_email_ingest_service.set_email_parser(
                            DeterministicShopeeEmailParser()
                        )
                    try:
                        await gemini_client.aio.aclose()
                    finally:
                        gemini_client.close()
            finally:
                await active_scheduler.stop()

    application = FastAPI(
        title="CARENTA Financial API",
        version="0.1.0",
        description="Deterministic budget calculation engine & FastAPI CRUD endpoints",
        lifespan=lifespan,
    )
    register_error_handlers(application)

    @application.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse()

    @application.get("/ready", response_model=ReadinessResponse)
    def ready() -> ReadinessResponse:
        return active_orchestrator.build_readiness(resolved_config)

    auth_router = APIRouter()

    @auth_router.get("/auth/me", response_model=AuthIdentity)
    def auth_me(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> AuthIdentity:
        return identity

    # Mount v1 routers at both /api/v1 and /v1 for full interoperability
    api_v1_router = create_router(
        get_current_identity,
        active_repo,
        scheduler=active_scheduler,
        orchestrator=active_orchestrator,
        voice_service=active_voice_service,
        report_service=active_report_service,
    )
    receipt_router = build_receipt_router(get_current_identity, receipt_extractor)
    transport_router = build_transport_router(get_current_identity, active_transport_service)
    chat_router = build_chat_router(get_current_identity, active_chat_service)
    spending_coach_router = build_spending_coach_router(get_current_identity, active_spending_coach)
    email_ingest_router = build_email_ingest_router(
        get_current_identity, active_email_ingest_service
    )
    application.include_router(auth_router, prefix="/api/v1", tags=["auth"])
    application.include_router(auth_router, prefix="/v1", tags=["auth"])
    application.include_router(api_v1_router, prefix="/api/v1", tags=["API v1"])
    application.include_router(api_v1_router, prefix="/v1", tags=["v1"])
    application.include_router(receipt_router, prefix="/api/v1", tags=["capture"])
    application.include_router(receipt_router, prefix="/v1", tags=["capture"])
    application.include_router(transport_router, prefix="/api/v1", tags=["transport"])
    application.include_router(transport_router, prefix="/v1", tags=["transport"])
    application.include_router(chat_router, prefix="/api/v1", tags=["chat"])
    application.include_router(chat_router, prefix="/v1", tags=["chat"])
    application.include_router(spending_coach_router, prefix="/api/v1", tags=["coach"])
    application.include_router(spending_coach_router, prefix="/v1", tags=["coach"])
    application.include_router(email_ingest_router, prefix="/api/v1", tags=["ingest"])
    application.include_router(email_ingest_router, prefix="/v1", tags=["ingest"])

    application.add_api_route(
        "/v1/captures/voice",
        _make_voice_capture_handler(get_current_identity, active_voice_service),
        methods=["POST"],
        response_model=VoiceCaptureDraft,
        tags=["v1"],
    )

    return application


app = create_app()
