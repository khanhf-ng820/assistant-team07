"""The financial month, fixed pay and bills, and advice that can be asked for again."""

from __future__ import annotations

import datetime as dt

import pytest
from fastapi.testclient import TestClient

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository, calculate_days_remaining
from app.schemas import CoachingNudgeItem

TODAY = "2026-12-23"


class _Coach:
    def __init__(self) -> None:
        self.limits: list[int] = []
        self.is_silent = False

    async def generate_nudges(self, *, report, recent_expenses, finances=None):
        assert finances is not None
        self.limits.append(finances.daily_limit)
        self.notes = [tx.note for tx in recent_expenses]
        if self.is_silent:
            return None
        title = f"Lần {len(self.limits)}"
        return [CoachingNudgeItem(id="c1", title=title, message="m", advice="a", severity="info")]


@pytest.fixture
def coach() -> _Coach:
    return _Coach()


@pytest.fixture
def client(coach) -> TestClient:
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True), repository=InMemoryRepository(), report_coach=coach
    )
    return TestClient(app)


def _record(client: TestClient, key: str, amount: int, **changes) -> dict:
    payload = {
        "amount": amount, "kind": "expense", "category": "bills", "date": TODAY, "note": key, "idempotency_key": key,
        **changes,
    }
    response = client.post("/api/v1/transactions", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _summary(client: TestClient, today: str = TODAY) -> dict:
    return client.get("/api/v1/budget/summary", params={"today": today}).json()


@pytest.mark.parametrize(
    ("date", "payday", "days"),
    [
        ("2026-12-23", 1, 9),
        ("2026-12-24", 25, 1),
        ("2026-12-25", 25, 31),
        ("2026-12-31", 1, 1),
        ("2027-02-27", 31, 1),
        ("2027-02-28", 31, 31),
        ("2028-02-28", 30, 1),
    ],
)
def test_the_financial_month_ends_the_day_before_payday(date, payday, days):
    assert calculate_days_remaining(dt.date.fromisoformat(date), payday) == days


def test_payday_changes_the_days_the_budget_has_to_last(client):
    client.post("/api/v1/budget/config", json={"opening_balance": 900_000})
    assert (_summary(client)["days_remaining"], _summary(client)["payday"]) == (9, 1)
    assert client.post("/api/v1/budget/config", json={"payday": 26}).status_code == 200
    summary = _summary(client)
    assert (summary["days_remaining"], summary["payday"], summary["daily_budget"]) == (3, 26, 300_000)
    for wrong in (0, 32, "5"):
        assert client.post("/api/v1/budget/config", json={"payday": wrong}).status_code == 422


def test_a_paid_bill_leaves_the_protected_money_once_and_is_not_spending_of_the_day(client):
    client.post("/api/v1/budget/config", json={"opening_balance": 2_000_000, "unpaid_commitments": 1_100_000})
    before = _summary(client)
    first = _record(client, "rent", 1_000_000, is_fixed=True)
    assert first["is_fixed"] is True
    assert _record(client, "rent", 1_000_000, is_fixed=True)["id"] == first["id"]
    after = _summary(client)
    assert after["unpaid_commitments"] == 100_000
    assert (after["cash"], after["spent_today"]) == (1_000_000, 0)
    assert after["safe_to_spend"] == before["safe_to_spend"] == 900_000
    assert after["daily_budget"] == before["daily_budget"]

    # A bill larger than what was protected takes only that much out of it.
    _record(client, "power", 300_000, is_fixed=True)
    assert _summary(client)["unpaid_commitments"] == 0
    _record(client, "lunch", 40_000, category="food")
    assert _summary(client)["spent_today"] == 40_000


def test_reports_leave_out_fixed_pay_and_bills(client, coach):
    _record(client, "rent", 1_500_000, is_fixed=True)
    _record(client, "pay", 6_000_000, kind="income", is_fixed=True)
    _record(client, "lunch", 40_000, category="food")
    report = client.get("/api/v1/reports", params={"today": TODAY}).json()
    assert (report["total_expense"], report["total_income"]) == (40_000, 0)
    assert coach.notes == ["lunch"]


def test_advice_can_be_asked_for_again_and_follows_the_limit_of_the_student(client, coach):
    client.post("/api/v1/budget/config", json={"opening_balance": 900_000})
    _record(client, "lunch", 90_000, category="food")

    def title(**params) -> str:
        return client.get("/api/v1/reports", params={"today": TODAY, **params}).json()["coaching_nudges"][0]["title"]

    assert [title(), title()] == ["Lần 1", "Lần 1"]
    assert title(daily_limit=50_000) == "Lần 2"
    assert coach.limits == [100_000, 50_000]
    assert title(refresh=True) == "Lần 3"
    assert title() == "Lần 3"

    # Nothing new from Gemini must be visible as such, and must not lose the last advice.
    coach.is_silent = True
    silent = client.get("/api/v1/reports", params={"today": TODAY, "refresh": True}).json()
    assert silent["engine"] == "deterministic_zero_llm_math"
    assert title() == "Lần 3"


def test_a_year_of_daily_savings_is_kept_for_the_streak(client):
    client.post("/api/v1/budget/config", json={"opening_balance": 900_000})
    client.post(
        "/api/v1/goal", json={"title": "Laptop", "target_amount": 900_000, "deadline": "2027-12-31"}, params={"today": TODAY}
    )
    for number in range(150):
        client.post("/api/v1/goal/allocate", json={"amount": 1, "idempotency_key": f"auto-{number}"}, params={"today": TODAY})
    assert len(client.get("/api/v1/goal/movements").json()) == 150
