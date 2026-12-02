"""Tests for deterministic spending reports and AI coaching nudges (#55)."""

from __future__ import annotations

import datetime as dt
from fastapi.testclient import TestClient

from app.auth import AuthConfig, AuthIdentity
from app.main import create_app
from app.repository import InMemoryRepository


def _local_client() -> TestClient:
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True),
        repository=InMemoryRepository(),
    )
    return TestClient(app)


class _StubVerifier:
    def verify(self, token: str) -> AuthIdentity:
        return AuthIdentity(
            user_id=token,
            email=f"{token}@hcmus.edu.vn",
            role="authenticated",
            auth_mode="supabase_jwt",
        )


def _multi_user_client() -> TestClient:
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=False, supabase_url="https://proj.supabase.co"),
        token_verifier=_StubVerifier(),
        repository=InMemoryRepository(),
    )
    return TestClient(app)


def _create_tx(
    client: TestClient,
    *,
    amount: int,
    kind: str,
    category: str,
    date: str,
    key: str,
    user_id: str | None = None,
) -> None:
    headers = {"Authorization": f"Bearer {user_id}"} if user_id else {}
    res = client.post(
        "/v1/transactions",
        headers=headers,
        json={
            "amount": amount,
            "kind": kind,
            "category": category,
            "date": date,
            "idempotency_key": key,
        },
    )
    assert res.status_code == 201, res.text


def test_weekly_report_bars_categories_and_coaching_spike() -> None:
    client = _local_client()
    # Previous week (2026-11-16 .. 2026-11-22): Cafe 100_000
    _create_tx(client, amount=100_000, kind="expense", category="Cà phê", date="2026-11-18", key="k1")
    # Current week (2026-11-23 .. 2026-11-29): Cafe 135_000 (+35%), An uong 65_000
    _create_tx(client, amount=135_000, kind="expense", category="Cà phê", date="2026-11-24", key="k2")
    _create_tx(client, amount=65_000, kind="expense", category="Ăn uống", date="2026-11-25", key="k3")
    _create_tx(client, amount=500_000, kind="income", category="Lương", date="2026-11-23", key="k4")

    res = client.get("/v1/reports?period=week&today=2026-11-25")
    assert res.status_code == 200
    data = res.json()
    assert data["period"] == "week"
    assert data["start_date"] == "2026-11-23"
    assert data["end_date"] == "2026-11-29"
    assert data["total_expense"] == 200_000
    assert data["total_income"] == 500_000
    assert data["previous_total_expense"] == 100_000
    assert data["change_percent"] == 100.0
    assert len(data["bars"]) == 7
    assert data["bars"][1]["label"] == "T3"
    assert data["bars"][1]["total_expense"] == 135_000

    cats = {c["category"]: c for c in data["categories"]}
    assert cats["Cà phê"]["amount"] == 135_000
    assert cats["Cà phê"]["percentage"] == 67.5
    assert cats["Ăn uống"]["amount"] == 65_000
    assert cats["Ăn uống"]["percentage"] == 32.5

    nudges = data["coaching_nudges"]
    assert len(nudges) == 1
    assert nudges[0]["severity"] == "warning"
    assert "35%" in nudges[0]["message"]
    assert nudges[0]["suggested_daily_cut"] >= 5000


def test_month_and_year_reports_and_zero_previous_period_guard() -> None:
    client = _local_client()
    _create_tx(client, amount=300_000, kind="expense", category="Ăn uống", date="2026-11-05", key="m1")
    _create_tx(client, amount=200_000, kind="expense", category="Di chuyển", date="2026-11-20", key="m2")

    month_res = client.get("/api/v1/reports?period=month&today=2026-11-25")
    assert month_res.status_code == 200
    mdata = month_res.json()
    assert mdata["start_date"] == "2026-11-01"
    assert mdata["end_date"] == "2026-11-30"
    assert mdata["previous_total_expense"] == 0
    assert mdata["change_percent"] is None
    assert mdata["total_expense"] == 500_000

    year_res = client.get("/v1/reports?period=year&today=2026-11-25")
    assert year_res.status_code == 200
    ydata = year_res.json()
    assert len(ydata["bars"]) == 12
    assert ydata["bars"][10]["label"] == "Th11"
    assert ydata["bars"][10]["total_expense"] == 500_000


def test_reports_isolate_users_and_reject_invalid_period() -> None:
    client = _multi_user_client()
    _create_tx(client, amount=150_000, kind="expense", category="Mua sắm", date="2026-11-25", key="u1", user_id="user-a")
    _create_tx(client, amount=40_000, kind="expense", category="Ăn uống", date="2026-11-25", key="u2", user_id="user-b")

    res_a = client.get("/v1/reports?period=week&today=2026-11-25", headers={"Authorization": "Bearer user-a"})
    res_b = client.get("/v1/reports?period=week&today=2026-11-25", headers={"Authorization": "Bearer user-b"})
    assert res_a.status_code == 200
    assert res_b.status_code == 200
    assert res_a.json()["total_expense"] == 150_000
    assert res_b.json()["total_expense"] == 40_000

    bad = client.get("/v1/reports?period=quarter", headers={"Authorization": "Bearer user-a"})
    assert bad.status_code == 422
    assert dt.date.fromisoformat(res_a.json()["start_date"]) <= dt.date.fromisoformat(res_a.json()["end_date"])
