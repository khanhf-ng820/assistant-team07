"""Read-only, user-scoped financial functions exposed to Gemini."""

from __future__ import annotations

import datetime as dt
from collections import Counter
from dataclasses import dataclass
from typing import Any, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.repository import InMemoryRepository


ChatScope = Literal["spending", "history", "income", "budget", "savings", "routine"]

DEVICE_TOOL_NAME = "get_habits_and_plans"

SCOPE_LABELS: dict[ChatScope, str] = {
    "spending": "Tổng hợp chi tiêu",
    "history": "Lịch sử khoản chi (ngày, danh mục, số tiền)",
    "income": "Thu nhập đã ghi nhận",
    "budget": "Số dư, hạn mức và ngân sách",
    "savings": "Mục tiêu và tiến độ tiết kiệm",
    "routine": "Thói quen, lịch thu chi, lương, khoản cố định và hạn mức tự đặt",
}


class NoArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DateRange(NoArgs):
    start_date: dt.date = Field(description="Inclusive start date in YYYY-MM-DD")
    end_date: dt.date = Field(description="Inclusive end date in YYYY-MM-DD")

    @model_validator(mode="after")
    def validate_range(self):
        if not 0 <= (self.end_date - self.start_date).days < 366:
            raise ValueError("A date range must be between 1 and 366 days")
        return self


class HistoryRange(DateRange):
    limit: int = Field(
        default=20, ge=1, le=50, description="Maximum returned transactions"
    )


class CategoryRange(DateRange):
    category: str = Field(
        min_length=1, max_length=50, description="Exact ledger category"
    )


class ComparisonRange(DateRange):
    previous_start_date: dt.date
    previous_end_date: dt.date

    @model_validator(mode="after")
    def validate_previous(self):
        if not 0 <= (self.previous_end_date - self.previous_start_date).days < 366:
            raise ValueError("Comparison period must be between 1 and 366 days")
        return self


class DeviceHabit(NoArgs):
    title: str = Field(min_length=1, max_length=60)
    amount: int | None = Field(default=None, ge=1)
    weekdays: list[int] = Field(max_length=7)
    part_of_day: Literal["morning", "noon", "afternoon", "evening"] | None = None


class DevicePlan(NoArgs):
    title: str = Field(min_length=1, max_length=60)
    kind: Literal["expense", "income"]
    amount: int = Field(ge=1)
    start_date: dt.date
    end_date: dt.date
    weekdays: list[int] = Field(max_length=7)


class DeviceFixedItem(NoArgs):
    title: str = Field(min_length=1, max_length=60)
    kind: Literal["expense", "income"]
    amount: int = Field(ge=1)
    day: int = Field(ge=1, le=31)


class DeviceContext(NoArgs):
    """What only the phone knows (ADR-0007). Gemini reads it through a tool, after the student agrees."""

    habits: list[DeviceHabit] = Field(default_factory=list, max_length=50)
    plans: list[DevicePlan] = Field(default_factory=list, max_length=50)
    fixed_items: list[DeviceFixedItem] = Field(
        default_factory=list, max_length=20, description="Monthly pay and bills with their day of the month"
    )
    auto_save: bool | None = Field(default=None, description="Whether each day's savings are put aside by itself")
    daily_limit: int | None = Field(default=None, ge=0)
    today_limit: int | None = Field(default=None, ge=0)


def _transactions(repo, owner, args, kind):
    return repo.list_transactions(
        owner, start_date=args.start_date, end_date=args.end_date, kind=kind
    )


def _period(args):
    return {
        "start_date": args.start_date.isoformat(),
        "end_date": args.end_date.isoformat(),
    }


def _range_result(repo, owner, args, kind, metric):
    rows = _transactions(repo, owner, args, kind)
    total = sum(row.amount for row in rows)
    result = {**_period(args), "currency": "VND"}
    if metric == "total":
        return {**result, "total": total, "count": len(rows)}
    if metric == "average":
        # Rent day would make every other day look more expensive than it was.
        total = sum(row.amount for row in rows if not row.is_fixed)
        days = (args.end_date - args.start_date).days + 1
        return {
            **result,
            "average_per_day": round(total / days),
            "days": days,
            "total": total,
        }
    if metric in ("category", "day"):
        groups: Counter[str] = Counter()
        for row in rows:
            key = row.category if metric == "category" else row.date.isoformat()
            groups[key] += row.amount
        items = [
            {metric: key, "amount": amount} for key, amount in groups.most_common()
        ]
        return {**result, "total": total, "items": items}
    if metric == "single_category":
        matching = [
            row for row in rows if row.category.casefold() == args.category.casefold()
        ]
        return {
            **result,
            "category": args.category,
            "total": sum(row.amount for row in matching),
            "count": len(matching),
        }
    if metric == "largest":
        rows = sorted(rows, key=lambda row: row.amount, reverse=True)
    return {
        **result,
        "count": len(rows),
        "truncated": len(rows) > args.limit,
        "items": [
            {
                "date": row.date.isoformat(),
                "category": row.category,
                "amount": row.amount,
            }
            for row in rows[: args.limit]
        ],
    }


def _compare(repo, owner, args):
    current = sum(row.amount for row in _transactions(repo, owner, args, "expense"))
    previous_args = DateRange(
        start_date=args.previous_start_date, end_date=args.previous_end_date
    )
    previous = sum(
        row.amount for row in _transactions(repo, owner, previous_args, "expense")
    )
    return {
        "current": {**_period(args), "total": current},
        "previous": {**_period(previous_args), "total": previous},
        "difference": current - previous,
        "currency": "VND",
    }


def _budget(repo, owner, fields):
    summary = repo.get_budget_summary(owner)
    return {"currency": "VND", **summary.model_dump(include=set(fields))}


def _goal_data(goal, fields):
    return goal.model_dump(mode="json", include=set(fields))


_GOAL_FIELDS = (
    "title",
    "target_amount",
    "allocated_amount",
    "remaining_target",
    "deadline",
    "status",
    "saving_days",
    "suggested_daily_saving",
    "is_completed",
)


def _goal(repo, owner, fields):
    goal = repo.get_active_goal(owner)
    return {"currency": "VND", "goal": _goal_data(goal, fields) if goal else None}


@dataclass(frozen=True)
class ChatTool:
    scope: ChatScope
    label: str
    description: str
    parameters: type[BaseModel]
    execute: Callable[[InMemoryRepository, str, Any], dict[str, Any]]

    def declaration(self, name: str) -> dict[str, Any]:
        return {
            "name": name,
            "description": self.description,
            "parameters_json_schema": self.parameters.model_json_schema(),
        }


def _range_tool(scope, label, description, parameters, kind, metric):
    return ChatTool(
        scope,
        label,
        description,
        parameters,
        lambda repo, owner, args: _range_result(repo, owner, args, kind, metric),
    )


def _budget_tool(label, description, *fields):
    return ChatTool(
        "budget",
        label,
        description,
        NoArgs,
        lambda repo, owner, _: _budget(repo, owner, fields),
    )


def _goal_tool(label, description, *fields):
    return ChatTool(
        "savings",
        label,
        description,
        NoArgs,
        lambda repo, owner, _: _goal(repo, owner, fields),
    )


CHAT_TOOLS: dict[str, ChatTool] = {
    "get_expense_total": _range_tool(
        "spending",
        "Tổng chi tiêu",
        "Total expense and transaction count for a date range",
        DateRange,
        "expense",
        "total",
    ),
    "get_expenses_by_category": _range_tool(
        "spending",
        "Chi tiêu theo danh mục",
        "Rank expense categories by total amount over a date range",
        DateRange,
        "expense",
        "category",
    ),
    "get_expenses_by_day": _range_tool(
        "spending",
        "Chi tiêu theo ngày",
        "Expense totals on each date with recorded expenses",
        DateRange,
        "expense",
        "day",
    ),
    "get_average_daily_expense": _range_tool(
        "spending",
        "Chi tiêu bình quân mỗi ngày",
        "Average daily expense including days with no expenses",
        DateRange,
        "expense",
        "average",
    ),
    "get_category_expenses": _range_tool(
        "spending",
        "Chi tiêu của một danh mục",
        "Total and count of expenses matching a specific category",
        CategoryRange,
        "expense",
        "single_category",
    ),
    "compare_expense_periods": ChatTool(
        "spending",
        "So sánh kỳ chi tiêu",
        "Compare expense totals for two date ranges",
        ComparisonRange,
        _compare,
    ),
    "get_expense_history": _range_tool(
        "history",
        "Lịch sử khoản chi",
        "Recent confirmed expenses, dates, categories and amounts in a date range",
        HistoryRange,
        "expense",
        "history",
    ),
    "get_largest_expenses": _range_tool(
        "history",
        "Các khoản chi lớn nhất",
        "Largest individual expenses in a date range",
        HistoryRange,
        "expense",
        "largest",
    ),
    "get_income_total": _range_tool(
        "income",
        "Tổng thu nhập",
        "Total and count of confirmed income over a date range",
        DateRange,
        "income",
        "total",
    ),
    "get_income_by_category": _range_tool(
        "income",
        "Thu nhập theo nguồn",
        "Confirmed income grouped by ledger category",
        DateRange,
        "income",
        "category",
    ),
    "get_income_history": _range_tool(
        "income",
        "Lịch sử thu nhập",
        "Confirmed income dates, categories and amounts",
        HistoryRange,
        "income",
        "history",
    ),
    "get_safe_to_spend": _budget_tool(
        "Tiền có thể chi",
        "Money that can still be spent before the next payday, and the days until then",
        "safe_to_spend",
        "funding_shortfall",
        "days_remaining",
        "payday",
        "is_period_exhausted",
    ),
    "get_daily_budget": _budget_tool(
        "Hạn mức trong ngày",
        "Today's daily allowance, spending, and remaining allowance",
        "daily_budget",
        "spent_today",
        "remaining_today",
    ),
    "get_budget_status": _budget_tool(
        "Tình trạng ngân sách",
        "Cash, protected funds and available spending budget",
        "cash",
        "protected",
        "safe_to_spend",
        "funding_shortfall",
    ),
    "get_commitments": _budget_tool(
        "Khoản tiền được bảo vệ",
        "Unpaid commitments and reserved funds",
        "unpaid_commitments",
        "savings_reserved",
        "protected",
    ),
    "get_budget_recovery": _budget_tool(
        "Khôi phục hạn mức",
        "Overspending and recovered daily budget for future days",
        "is_overspent_today",
        "overspent_amount_today",
        "subsequent_daily_budget",
        "days_remaining",
    ),
    "get_active_goal": _goal_tool(
        "Mục tiêu tiết kiệm hiện tại",
        "Active savings goal and its current status",
        *_GOAL_FIELDS,
    ),
    "get_goal_progress": _goal_tool(
        "Tiến độ mục tiêu",
        "Target, saved amount and remaining target",
        "title",
        "target_amount",
        "allocated_amount",
        "remaining_target",
        "status",
    ),
    "get_goal_daily_saving": _goal_tool(
        "Số tiền cần tiết kiệm mỗi ngày",
        "Daily saving amount and days until the goal deadline",
        "title",
        "deadline",
        "saving_days",
        "suggested_daily_saving",
        "remaining_target",
        "status",
    ),
    "list_savings_goals": ChatTool(
        "savings",
        "Danh sách mục tiêu tiết kiệm",
        "List savings goals and their current status",
        NoArgs,
        lambda repo, owner, _: {
            "currency": "VND",
            "goals": [
                _goal_data(goal, _GOAL_FIELDS) for goal in repo.list_goals(owner)[:20]
            ],
        },
    ),
    "get_savings_movements": ChatTool(
        "savings",
        "Các lần nạp và rút tiết kiệm",
        "Recent deposits into and withdrawals from savings, newest first",
        NoArgs,
        # The student's own words about a withdrawal stay out of the request to Gemini.
        lambda repo, owner, _: {
            "currency": "VND",
            "items": [
                movement.model_dump(mode="json", include={"kind", "amount", "date", "balance_after"})
                for movement in repo.list_savings_movements(owner, limit=20)
            ],
        },
    ),
    # Answered from the DeviceContext of the conversation, not from the ledger.
    DEVICE_TOOL_NAME: ChatTool(
        "routine",
        "Thói quen và lịch thu chi trên máy",
        "The student's habits, planned entries, monthly pay and bills, and own spending limits, with the exact titles to use "
        "when changing one",
        NoArgs,
        lambda repo, owner, _: {"error": "not_available"},
    ),
}
