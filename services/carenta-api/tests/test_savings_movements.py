"""Deposits and withdrawals of the savings goal: reasons, history, limits, and repeated requests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.auth import AuthConfig
from app.main import create_app
from app.repository import InMemoryRepository

TODAY = {"today": "2026-12-10"}


@pytest.fixture
def client() -> TestClient:
    app = create_app(auth_config=AuthConfig(local_dev_auth=True), repository=InMemoryRepository())
    http = TestClient(app)
    http.post("/api/v1/budget/config", json={"opening_balance": 1_000_000})
    http.post(
        "/api/v1/goal",
        json={"title": "Mua laptop", "target_amount": 2_000_000, "deadline": "2026-12-20"},
        params=TODAY,
    )
    http.post("/api/v1/goal/allocate", json={"amount": 500_000, "idempotency_key": "d1"}, params=TODAY)
    return http


def _withdraw(client: TestClient, **changes):
    payload = {"amount": 200_000, "reason": "Đóng tiền học", "idempotency_key": "w1", **changes}
    return client.post("/api/v1/goal/withdraw", json=payload, params=TODAY)


def _safe_to_spend(client: TestClient) -> int:
    return client.get("/api/v1/budget/summary", params=TODAY).json()["safe_to_spend"]


def test_a_withdrawal_makes_the_money_spendable_and_is_kept_with_its_reason(client):
    assert _safe_to_spend(client) == 500_000
    goal = _withdraw(client, reason="  Đóng tiền học  ")
    assert goal.status_code == 200
    assert goal.json()["allocated_amount"] == 300_000
    # 1,700,000 left over 10 days.
    assert goal.json()["suggested_daily_saving"] == 170_000
    assert _safe_to_spend(client) == 700_000

    history = client.get("/api/v1/goal/movements").json()
    assert [(m["kind"], m["amount"], m["reason"], m["balance_after"]) for m in history] == [
        ("withdrawal", 200_000, "Đóng tiền học", 300_000),
        ("deposit", 500_000, None, 500_000),
    ]
    assert history[0]["date"] == "2026-12-10"
    assert history[0]["goal_title"] == "Mua laptop"
    assert "idempotency_key" not in history[0]


@pytest.mark.parametrize("reason", ["", "   ", "ab", None])
def test_a_withdrawal_needs_a_reason(client, reason):
    assert _withdraw(client, reason=reason).status_code == 422
    assert len(client.get("/api/v1/goal/movements").json()) == 1


def test_repeating_a_request_moves_the_money_once(client):
    assert _withdraw(client).json() == _withdraw(client).json()
    repeated = client.post(
        "/api/v1/goal/allocate", json={"amount": 500_000, "idempotency_key": "d1"}, params=TODAY
    )
    assert repeated.json()["allocated_amount"] == 300_000
    assert len(client.get("/api/v1/goal/movements").json()) == 2
    # The same key for something else is a mistake, not a repeat.
    assert _withdraw(client, amount=100_000).status_code == 409
    assert _withdraw(client, reason="Lý do khác").status_code == 409


def test_savings_never_go_below_zero(client):
    refused = _withdraw(client, amount=500_001)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "SAVINGS_INSUFFICIENT"
    assert "500.000" in refused.json()["error"]["message"]
    assert _withdraw(client, amount=500_000).json()["allocated_amount"] == 0


def test_without_a_goal_there_is_nothing_to_withdraw():
    app = create_app(auth_config=AuthConfig(local_dev_auth=True), repository=InMemoryRepository())
    http = TestClient(app)
    assert _withdraw(http).status_code == 404
    assert http.get("/api/v1/goal/movements").json() == []
