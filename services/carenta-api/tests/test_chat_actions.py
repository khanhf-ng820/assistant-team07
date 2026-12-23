"""Rules for the app actions Gemini may propose, and their agreement with the mobile app."""

from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from typing import get_args

import pytest
from pydantic import ValidationError

from app.chat_actions import ChatAction, ChatActionType, ChatRoute
from app.voice_capture import normalize_voice_draft

TODAY = dt.date(2026, 12, 22)
MOBILE_SRC = Path(__file__).resolve().parents[3] / "apps" / "mobile" / "src"
MONEY_DIRECTION = json.loads(
    (Path(__file__).parent / "fixtures" / "money_direction.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize(
    "args",
    [
        {"type": "record", "title": "Phở", "amount": 40000, "kind": "expense", "start_date": "2026-12-22"},
        {"type": "set_goal", "deadline": "2026-12-23"},
        {"type": "add_plan", "title": "Bus", "amount": 6000, "start_date": "2026-12-01", "end_date": "2026-12-22"},
        {"type": "add_habit", "title": "Cơm sườn", "weekdays": [2, 4]},
        {"type": "update_habit", "title": "Cơm sườn", "amount": 40000},
        {"type": "update_habit", "title": "Cơm sườn", "weekdays": [0]},
        {"type": "set_daily_limit", "amount": 150000},
        {"type": "set_daily_limit", "clear_limit": True},
        {"type": "set_day_limit", "amount": 300000},
        {"type": "set_day_limit", "clear_limit": True, "start_date": "2026-12-23"},
        {"type": "save_money", "amount": 50000},
        {"type": "withdraw_savings", "amount": 50000},
        {"type": "withdraw_savings", "amount": 50000, "reason": "Đóng tiền học"},
        {"type": "update_plan", "title": "Bus", "amount": 7000},
        {"type": "update_plan", "title": "Bus", "end_date": "2026-12-22"},
        {"type": "remove_plan", "title": "Bus"},
        {"type": "remove_entry", "title": "Phở"},
        {"type": "set_fixed_item", "kind": "income", "amount": 6000000, "day": 25},
        {"type": "set_fixed_item", "kind": "expense", "title": "Tiền trọ", "day": 5},
        {"type": "remove_fixed_item", "title": "Tiền trọ"},
        {"type": "skip_plan_day", "title": "Bus", "start_date": "2026-12-23"},
        {"type": "set_profile", "full_name": "Trần An"},
        {"type": "set_theme", "theme": "dark"},
        {"type": "set_bubble", "enabled": False},
        {"type": "set_auto_save", "enabled": True},
        {"type": "set_notifications", "enabled": False},
        {"type": "set_balance_visible", "enabled": True},
        {"type": "set_reminder_time", "time": "21:30"},
        {"type": "set_habit_active", "title": "Trà sữa", "enabled": False},
        {"type": "remove_entry", "amount": 45000, "start_date": "2026-12-22"},
    ],
)
def test_accepts_valid_proposals(args):
    assert ChatAction.propose(args, TODAY).type == args["type"]


@pytest.mark.parametrize(
    ("args", "reason"),
    [
        (
            {"type": "record", "title": "Phở", "amount": 40000, "kind": "expense", "start_date": "2026-12-23"},
            "future",
        ),
        ({"type": "set_goal", "deadline": "2026-12-22"}, "after today"),
        (
            {"type": "add_plan", "title": "Bus", "amount": 6000, "start_date": "2026-12-01", "end_date": "2026-12-21"},
            "past",
        ),
        ({"type": "add_habit", "title": "Cơm sườn", "weekdays": [2, 2]}, "repeat"),
        ({"type": "add_habit", "title": "Cơm sườn", "weekdays": [7]}, "between 0 and 6"),
        ({"type": "update_habit", "title": "Cơm sườn"}, "at least one change"),
        ({"type": "update_habit", "amount": 40000}, "requires title"),
        ({"type": "set_daily_limit"}, "either an amount or clear_limit"),
        ({"type": "set_day_limit"}, "either an amount or clear_limit"),
        ({"type": "set_day_limit", "amount": 300000, "start_date": "2026-12-21"}, "past day"),
        ({"type": "save_money"}, "requires amount"),
        ({"type": "withdraw_savings", "reason": "Đóng tiền học"}, "requires amount"),
        ({"type": "update_plan", "title": "Bus"}, "at least one change"),
        ({"type": "update_plan", "title": "Bus", "end_date": "2026-12-21"}, "past"),
        ({"type": "remove_plan"}, "requires title"),
        ({"type": "remove_entry"}, "requires a title"),
        ({"type": "set_fixed_item", "amount": 1}, "requires kind"),
        ({"type": "set_fixed_item", "kind": "income"}, "requires an amount or a day"),
        ({"type": "set_fixed_item", "kind": "expense", "amount": 1}, "title of the bill"),
        ({"type": "set_fixed_item", "kind": "income", "day": 32}, "less than or equal to 31"),
        ({"type": "remove_fixed_item"}, "requires title"),
        ({"type": "skip_plan_day", "title": "Bus", "start_date": "2026-12-21"}, "cannot be skipped"),
        ({"type": "set_profile"}, "at least one change"),
        ({"type": "set_theme"}, "requires theme"),
        ({"type": "set_auto_save"}, "requires enabled"),
        ({"type": "set_reminder_time", "time": "24:00"}, "match pattern"),
        ({"type": "set_habit_active", "enabled": True}, "requires title"),
        ({"type": "remove_entry", "amount": 45000}, "requires a title"),
        ({"type": "remove_entry", "title": "Phở", "start_date": "2026-12-23"}, "future"),
        ({"type": "set_daily_limit", "amount": 150000, "clear_limit": True}, "either an amount or clear_limit"),
    ],
)
def test_rejects_invalid_proposals(args, reason):
    with pytest.raises(ValidationError, match=reason):
        ChatAction.propose(args, TODAY)


def test_an_accepted_action_stays_valid_when_it_is_returned_later():
    # The response model validates again without a date, so a slow turn over midnight still answers.
    action = ChatAction.propose({"type": "set_goal", "deadline": "2026-12-23"}, TODAY)
    assert ChatAction.model_validate(action.model_dump()) == action


def test_routes_and_action_types_match_the_mobile_app():
    routes = (MOBILE_SRC / "planner" / "routes.ts").read_text(encoding="utf-8")
    assert set(re.findall(r"^\s+'(/[^']+)':", routes, re.MULTILINE)) == set(get_args(ChatRoute))
    contracts = (MOBILE_SRC / "api" / "contracts.ts").read_text(encoding="utf-8")
    declared = re.search(r"export type ChatActionType =([^;]+);", contracts)
    assert declared is not None
    assert set(re.findall(r"'([^']+)'", declared.group(1))) == set(get_args(ChatActionType))


@pytest.mark.parametrize(
    ("text", "kind"), [(text, kind) for kind, texts in MONEY_DIRECTION.items() for text in texts]
)
def test_money_direction_follows_the_cases_shared_with_the_mobile_parser(text, kind):
    draft = normalize_voice_draft({"amount": 100_000, "recognized_text": text})
    assert draft.kind == kind
