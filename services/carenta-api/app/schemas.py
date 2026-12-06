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
    days_remaining: int = Field(description="Remaining days in planning period (inclusive to month-end)")
    daily_budget: int = Field(description="Initial daily allowance (Hạn mức trong ngày)")
    spent_today: int = Field(description="Total discretionary spending recorded for today")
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


class CoachingNudgeItem(BaseModel):
    id: str
    title: str
    message: str
    advice: str = ""
    severity: Literal["info", "warning", "positive"]
    badge_label: str | None = None
    category: str | None = None
    suggested_daily_cut: int = 0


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
