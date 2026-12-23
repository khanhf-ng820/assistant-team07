"""App actions Gemini may propose. The server never applies them: the student confirms each one."""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.voice_capture import MAX_VND_AMOUNT, VoiceCaptureCategory

ACTION_TOOL_NAME = "propose_app_action"
MAX_ACTIONS_PER_TURN = 3

ChatActionType = Literal[
    "navigate", "set_goal", "set_daily_limit", "add_plan", "add_habit", "remove_habit", "record"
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
    """One proposed action; which fields are required depends on `type`."""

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
    kind: Literal["expense", "income"] | None = None
    category: VoiceCaptureCategory | None = None
    start_date: dt.date | None = Field(
        default=None, description="add_plan: first day. record: the day, never in the future"
    )
    end_date: dt.date | None = Field(default=None, description="add_plan: last day, inclusive")
    deadline: dt.date | None = Field(default=None, description="set_goal only")
    weekdays: list[int] | None = Field(
        default=None, max_length=7, description="0 = Sunday ... 6 = Saturday; omit for every day"
    )
    part_of_day: Literal["morning", "noon", "afternoon", "evening"] | None = None
    route: ChatRoute | None = Field(default=None, description="navigate only")
    destination: str | None = Field(
        default=None, max_length=80, description="Place name when route is /transport"
    )

    @model_validator(mode="after")
    def check_required(self) -> ChatAction:
        required: dict[str, tuple[str, ...]] = {
            "navigate": ("route",),
            "set_goal": (),
            "set_daily_limit": ("amount",),
            "add_plan": ("title", "amount", "start_date", "end_date"),
            "add_habit": ("title",),
            "remove_habit": ("title",),
            "record": ("title", "amount", "kind"),
        }
        missing = [name for name in required[self.type] if not getattr(self, name)]
        if missing:
            raise ValueError(f"{self.type} requires {', '.join(missing)}")
        if self.type == "set_goal" and not (self.title or self.amount or self.deadline):
            raise ValueError("set_goal requires a title, an amount or a deadline")
        if self.start_date and self.end_date and not 0 <= (self.end_date - self.start_date).days < 366:
            raise ValueError("A plan must cover between 1 and 366 days")
        if self.weekdays is not None and any(not 0 <= day <= 6 for day in self.weekdays):
            raise ValueError("weekdays must be between 0 and 6")
        return self


ACTION_DECLARATION: dict[str, Any] = {
    "name": ACTION_TOOL_NAME,
    "description": (
        "Show the student a button that opens a CARENTA feature or changes their data. "
        "Nothing changes until they tap it. Use navigate for features: /transport finds cheap routes, "
        "/capture/ocr scans a bill, /capture/voice records by voice, /habits and /plans list habits and "
        "planned spending. Use add_plan for future or repeated spending over a period, add_habit when "
        "the student describes something they usually do, record for money already spent or received."
    ),
    "parameters_json_schema": ChatAction.model_json_schema(),
}
