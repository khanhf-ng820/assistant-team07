"""Pydantic schemas and contracts for CARENTA API."""

from __future__ import annotations

import datetime as dt
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field

from app.validation import MAX_AMOUNT_VND


class TransactionBase(BaseModel):
    amount: int = Field(
        gt=0, le=MAX_AMOUNT_VND, strict=True, description="Transaction amount in integer VND"
    )
    kind: Literal["income", "expense"] = Field(description="Transaction type: income or expense")
    category: str = Field(min_length=1, max_length=50, description="Spending or income category")
    date: dt.date = Field(description="Transaction date (YYYY-MM-DD)")
    note: str | None = Field(default=None, max_length=255, description="Optional note")
    is_fixed: bool = Field(
        default=False,
        strict=True,
        description="Monthly pay or bill: part of the balance and history, but not of a day's spending",
    )


class TransactionCreate(TransactionBase):
    idempotency_key: str = Field(
        min_length=1,
        max_length=100,
        description="Unique key to guarantee idempotent transaction creation",
    )
    confirm_large_amount: bool = Field(
        default=False,
        strict=True,
        description=(
            "Set to true only after the user confirms an abnormally large amount "
            "(MU01); otherwise such entries are rejected with LARGE_AMOUNT_CONFIRMATION_REQUIRED"
        ),
    )


class TransactionResponse(TransactionBase):
    id: str = Field(description="Unique transaction ID")
    idempotency_key: str = Field(description="Transaction idempotency key")
    created_at: dt.datetime = Field(description="Creation timestamp")
    model_config = ConfigDict(from_attributes=True)


class TransactionListResponse(BaseModel):
    items: list[TransactionResponse]
    total: int
    total_income: int = Field(description="Total income in integer VND")
    total_expense: int = Field(description="Total expense in integer VND")


class GoalBase(BaseModel):
    title: str = Field(min_length=1, max_length=100, description="Savings goal title")
    target_amount: int = Field(
        gt=0, le=MAX_AMOUNT_VND, strict=True, description="Target savings amount in integer VND"
    )
    deadline: dt.date = Field(description="Goal deadline date (YYYY-MM-DD)")


class GoalCreate(GoalBase):
    # Plan §9: Goal creation rejects client-supplied cash or saved-balance overrides
    model_config = ConfigDict(extra="forbid")


class GoalUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=100)
    target_amount: Optional[int] = Field(default=None, gt=0, le=MAX_AMOUNT_VND, strict=True)
    deadline: Optional[dt.date] = Field(default=None)


class GoalResponse(GoalBase):
    id: str = Field(description="Unique goal ID")
    allocated_amount: int = Field(description="Currently allocated savings in integer VND")
    remaining_target: int = Field(description="Remaining target in integer VND")
    saving_days: int = Field(description="Number of saving days left")
    suggested_daily_saving: int = Field(
        description="Deterministic suggested daily saving rate in integer VND"
    )
    status: Literal["on_track", "due_today", "overdue", "completed"] = Field(
        description="Goal progress status"
    )
    is_completed: bool = Field(description="Whether the goal has been achieved")
    created_at: dt.datetime = Field(description="Creation timestamp")
    model_config = ConfigDict(from_attributes=True)


class GoalAllocationRequest(BaseModel):
    amount: int = Field(
        gt=0, le=MAX_AMOUNT_VND, strict=True, description="Amount in integer VND to allocate into savings"
    )
    idempotency_key: str | None = Field(
        default=None, min_length=1, max_length=100, description="Repeating a key never saves the money twice"
    )


class GoalWithdrawalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    amount: int = Field(
        gt=0, le=MAX_AMOUNT_VND, strict=True, description="Amount in integer VND to take out of savings"
    )
    reason: str = Field(
        min_length=3, max_length=200, description="Why the student takes the money out; kept in the history"
    )
    idempotency_key: str = Field(
        min_length=1, max_length=100, description="Repeating a key never takes the money out twice"
    )


class SavingsMovementResponse(BaseModel):
    id: str = Field(description="Unique movement ID")
    kind: Literal["deposit", "withdrawal"] = Field(description="Money going into or out of savings")
    amount: int = Field(description="Amount in integer VND, always positive")
    reason: str | None = Field(description="The student's reason; always present for a withdrawal")
    balance_after: int = Field(description="Savings after this movement in integer VND")
    goal_title: str = Field(description="Title of the goal at that time")
    date: dt.date = Field(description="Local date in Vietnam (YYYY-MM-DD)")
    created_at: dt.datetime = Field(description="Creation timestamp")


class BudgetSummaryResponse(BaseModel):
    cash: int = Field(description="Net available cash: opening balance + total income - total expenses")
    total_income: int = Field(description="Sum of all confirmed income")
    total_expense: int = Field(description="Sum of all confirmed expenses")
    unpaid_commitments: int = Field(description="Unpaid recurring or fixed commitments")
    savings_allocated: int = Field(description="Virtual savings already allocated")
    savings_reserved: int = Field(description="Savings reserved for the current period")
    protected: int = Field(description="Total protected funds (commitments + savings)")
    safe_to_spend: int = Field(description="Safe-to-Spend (Tiền còn lại, UC04) in integer VND")
    funding_shortfall: int = Field(description="Funding shortfall if commitments exceed cash")
    days_remaining: int = Field(description="Days left before the next payday, today included")
    payday: int = Field(default=1, description="Day of the month (1-31) on which a financial month starts")
    daily_budget: int = Field(description="Initial daily allowance (Hạn mức trong ngày)")
    spent_today: int = Field(description="Spending recorded for today, without fixed monthly bills")
    remaining_today: int = Field(description="Remaining allowance for today (negative if overspent)")
    is_overspent_today: bool = Field(description="True if spending today exceeded daily budget")
    overspent_amount_today: int = Field(description="Overspent amount today in integer VND")
    subsequent_daily_budget: int = Field(
        description="Dynamic recovered daily limit for subsequent days (UC05 Budget Recovery)"
    )
    is_period_exhausted: bool = Field(
        description="True if total safe-to-spend is completely depleted"
    )
    engine: str = Field(default="deterministic_zero_llm_math", description="Calculation engine")


ReportPeriod = Literal["week", "month", "year"]


class ReportBarItem(BaseModel):
    label: str
    start_date: dt.date
    end_date: dt.date
    total_expense: int
    total_income: int


class CategoryBreakdownItem(BaseModel):
    category: str
    amount: int
    percentage: float


class CoachingAction(BaseModel):
    """A change that carries out the advice. The app applies it only after the student confirms."""

    type: Literal["set_daily_limit", "save_money"]
    amount: int = Field(gt=0, description="Integer VND: the new daily limit, or the amount to save")


class CoachingNudgeItem(BaseModel):
    id: str
    title: str
    message: str
    advice: str = ""
    severity: Literal["info", "warning", "positive"]
    badge_label: str | None = None
    category: str | None = None
    suggested_daily_cut: int = 0
    steps: list[str] = Field(default_factory=list, description="What to do, in order")
    action: CoachingAction | None = None


class SpendingReportResponse(BaseModel):
    period: ReportPeriod
    start_date: dt.date
    end_date: dt.date
    total_expense: int
    total_income: int
    previous_total_expense: int
    change_percent: float | None = None
    bars: list[ReportBarItem]
    categories: list[CategoryBreakdownItem]
    coaching_nudges: list[CoachingNudgeItem]
    engine: str = "deterministic_zero_llm_math"
