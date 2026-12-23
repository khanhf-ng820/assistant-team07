"""App actions Gemini may propose. The server never applies them: the student confirms each one."""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, model_validator

from app.voice_capture import MAX_VND_AMOUNT, VoiceCaptureCategory

ACTION_TOOL_NAME = "propose_app_action"
MAX_ACTIONS_PER_TURN = 3

ChatActionType = Literal[
    "navigate",
    "set_goal",
    "set_daily_limit",
    "add_plan",
    "add_habit",
    "update_habit",
    "remove_habit",
    "record",
]
ChatRoute = Literal[
    "/transport",
    "/reports",
    "/transactions",
    "/calendar-detail",
    "/habits",
    "/plans",
    "/savings",
    "/profile",
    "/auto-capture",
    "/notifications",
    "/capture/ocr",
    "/capture/voice",
    "/stats",
]


class ChatAction(BaseModel):
    """One proposed action; which fields are required depends on `type`.

    Dates are checked against ``context={"today": ...}``, which `ChatAction.propose` passes for
    everything Gemini sends. Reading the clock here would make a stored action expire by itself.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    type: ChatActionType
    title: str | None = Field(
        default=None, max_length=60, description="Short Vietnamese name of the goal, habit or entry"
    )
    amount: int | None = Field(
        default=None,
        ge=1,
        le=MAX_VND_AMOUNT,
        description="VND. For add_plan and add_habit: the amount of ONE occurrence",
    )
    clear_limit: bool | None = Field(
        default=None,
        description="set_daily_limit only: true, without an amount, removes the student's own limit",
    )
    kind: Literal["expense", "income"] | None = None
    category: VoiceCaptureCategory | None = None
    start_date: dt.date | None = Field(
        default=None, description="add_plan: first day. record: the day, never in the future"
    )
    end_date: dt.date | None = Field(default=None, description="add_plan: last day, inclusive")
    deadline: dt.date | None = Field(default=None, description="set_goal only: after today")
    weekdays: list[int] | None = Field(
        default=None, max_length=7, description="0 = Sunday ... 6 = Saturday; omit for every day"
    )
    part_of_day: Literal["morning", "noon", "afternoon", "evening"] | None = None
    route: ChatRoute | None = Field(default=None, description="navigate only")
    destination: str | None = Field(
        default=None, max_length=80, description="Place name when route is /transport"
    )

    @classmethod
    def propose(cls, args: dict[str, Any], today: dt.date) -> ChatAction:
        return cls.model_validate(args, context={"today": today})

    @model_validator(mode="after")
    def check_required(self, info: ValidationInfo) -> ChatAction:
        required: dict[str, tuple[str, ...]] = {
            "navigate": ("route",),
            "set_goal": (),
            "set_daily_limit": (),
            "add_plan": ("title", "amount", "start_date", "end_date"),
            "add_habit": ("title",),
            "update_habit": ("title",),
            "remove_habit": ("title",),
            "record": ("title", "amount", "kind"),
        }
        missing = [name for name in required[self.type] if not getattr(self, name)]
        if missing:
            raise ValueError(f"{self.type} requires {', '.join(missing)}")
        if self.type == "set_goal" and not (self.title or self.amount or self.deadline):
            raise ValueError("set_goal requires a title, an amount or a deadline")
        if self.type == "set_daily_limit" and bool(self.amount) == bool(self.clear_limit):
            raise ValueError("set_daily_limit requires either an amount or clear_limit")
        if self.type == "update_habit" and not (
            self.amount or self.weekdays or self.part_of_day or self.category
        ):
            raise ValueError("update_habit requires at least one change")
        if self.start_date and self.end_date and not 0 <= (self.end_date - self.start_date).days < 366:
            raise ValueError("A plan must cover between 1 and 366 days")
        if self.weekdays is not None and any(not 0 <= day <= 6 for day in self.weekdays):
            raise ValueError("weekdays must be between 0 and 6")
        if self.weekdays is not None and len(set(self.weekdays)) != len(self.weekdays):
            raise ValueError("weekdays must not repeat")
        today = (info.context or {}).get("today")
        if today is not None:
            self._check_dates(today)
        return self

    def _check_dates(self, today: dt.date) -> None:
        if self.type == "record" and self.start_date and self.start_date > today:
            raise ValueError("record cannot be dated in the future; use add_plan")
        if self.type == "set_goal" and self.deadline and self.deadline <= today:
            raise ValueError("The deadline of a goal must be after today")
        if self.type == "add_plan" and self.end_date and self.end_date < today:
            raise ValueError("A plan cannot end in the past")


ACTION_DECLARATION: dict[str, Any] = {
    "name": ACTION_TOOL_NAME,
    "description": (
        "Open a CARENTA feature or offer a change to the student's data. navigate opens the screen at "
        "once; every other action is a card, and nothing changes until they confirm it. "
        "Use navigate for features: /transport finds cheap routes, "
        "/capture/ocr scans a bill, /capture/voice records by voice, /habits and /plans list habits and "
        "planned spending. Use add_plan for future or repeated spending over a period, add_habit when "
        "the student describes something they usually do, update_habit to change the price or days of a "
        "habit named by title, record for money already spent or received."
    ),
    "parameters_json_schema": ChatAction.model_json_schema(),
}
