"""Tests for the AI spending manager (#222)."""

from __future__ import annotations

import datetime as dt
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.auth import AuthConfig, AuthIdentity
from app.main import create_app
from app.repository import InMemoryRepository
from app.schemas import TransactionCreate
from app.spending_coach import CoachVerdict, GeminiSpendingCoach, _clean

TODAY = dt.date(2026, 12, 20)  # Sunday
LUNCH = {"meal": "lunch", "start": "11:00", "end": "13:00"}
GOOD = CoachVerdict(notify=True, title="Bạn quên ghi bữa trưa?", body="Ghi lại để sổ chi đầy đủ nhé.")


class StubModel:
    def __init__(self, verdict: CoachVerdict | None = GOOD) -> None:
        self.verdict = verdict
        self.calls: list[tuple[str, dict]] = []

    async def judge(self, task, facts):
        self.calls.append((task, facts))
        return self.verdict


class StubVerifier:
    def verify(self, token: str) -> AuthIdentity:
        return AuthIdentity(user_id=token, email=None, role="authenticated", auth_mode="supabase_jwt")


def _setup(model: StubModel | None, rows=(), user="student-a"):
    repo = InMemoryRepository()
    for index, (day, amount, category, note) in enumerate(rows):
        repo.create_transaction(user, TransactionCreate(
            amount=amount, kind="expense", category=category, date=day, note=note,
            idempotency_key=f"k{index}", confirm_large_amount=True,
        ))
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=False, supabase_url="https://proj.supabase.co"),
        token_verifier=StubVerifier(), repository=repo, spending_coach=model,
    )
    return TestClient(app), repo


def _ask(client: TestClient, user="student-a", **payload):
    return client.post(
        "/api/v1/spending-coach", headers={"Authorization": f"Bearer {user}"},
        json={"today": TODAY.isoformat(), **payload},
    )


def test_meal_check_lets_ai_judge_and_never_writes_a_transaction() -> None:
    model = StubModel()
    client, repo = _setup(model, [(TODAY, 30_000, "food", "trà sữa")])
    result = _ask(client, kind="meal_check", meal="lunch", meal_windows=[LUNCH])
    assert result.status_code == 200, result.text
    assert result.json() == {
        "kind": "meal_check", "decision": "notify", "title": GOOD.title, "body": GOOD.body, "topic": None,
    }
    assert model.calls[0][1]["expenses_today"][0]["note"] == "trà sữa"
    assert len(repo.list_transactions("student-a")) == 1

    model.verdict = CoachVerdict(notify=False)
    assert _ask(client, kind="meal_check", meal="lunch", meal_windows=[LUNCH]).json()["decision"] == "skip"


def test_an_empty_day_needs_no_ai_but_a_preview_does() -> None:
    model = StubModel()
    client, _ = _setup(model)
    for kind in ({"kind": "meal_check", "meal": "lunch", "meal_windows": [LUNCH]}, {"kind": "day_review"}):
        assert _ask(client, **kind).json()["decision"] == "notify"
    assert model.calls == []
    assert _ask(client, kind="day_review", preview=True).json()["title"] == GOOD.title
    assert len(model.calls) == 1


def test_day_review_compares_with_the_students_own_history_only() -> None:
    model = StubModel()
    rows = [(TODAY - dt.timedelta(days=n), 100_000, "food", "cơm") for n in range(1, 8)] + [(TODAY, 10_000, "food", "bánh mì")]
    client, repo = _setup(model, rows)
    repo.create_transaction("student-b", TransactionCreate(
        amount=9_000, kind="expense", category="food", date=TODAY, note="của người khác", idempotency_key="other",
    ))
    _ask(client, kind="day_review")
    facts = model.calls[0][1]
    assert facts["total_today_vnd"] == 10_000
    assert facts["usual_day"] == {"days_with_expenses": 7, "median_total_vnd": 100_000, "median_expense_count": 1}
    assert "của người khác" not in json.dumps(facts, ensure_ascii=False)


def test_digest_is_always_sent_but_needs_a_usable_title() -> None:
    model = StubModel(CoachVerdict(notify=False, title="Tuần này chi tiêu gọn gàng", body="Giữ nhịp này nhé."))
    client, _ = _setup(model, [(TODAY, 60_000, "food", "cơm"), (TODAY - dt.timedelta(days=1), 20_000, "food", "phở")])
    result = _ask(client, kind="digest", period="week", daily_limit=50_000).json()
    assert (result["decision"], result["title"]) == ("notify", "Tuần này chi tiêu gọn gàng")
    assert model.calls[0][1]["days_over_daily_limit"] == 1
    model.verdict = CoachVerdict(notify=True, title="Tuần này chi 80.000đ", body="Ổn.")
    assert _ask(client, kind="digest", period="week").json()["decision"] == "unavailable"


@pytest.mark.parametrize("text", ["chi 80.000đ", "hết 80k", "khoảng 2 triệu", "120000", "1,5 triệu rồi"])
def test_text_with_money_is_not_used(text: str) -> None:
    assert _clean(text, 90) is None


@pytest.mark.parametrize("text", ["Chơi game 12 giờ tuần này", "Tăng 35% so với tuần trước", "Năm 2026 tiết kiệm tốt", "Thiếu 2 bữa"])
def test_text_with_other_numbers_is_kept(text: str) -> None:
    assert _clean(text, 90) == text


GAME = {"group": "game", "minutes": 900, "night_minutes": 0}


def test_app_usage_needs_evidence_in_both_time_and_money() -> None:
    verdict = CoachVerdict(notify=True, title="Game đang ăn vào ví", body="Thử nghỉ nạp tuần này.", topic="game_spending")
    model = StubModel(verdict)
    client, _ = _setup(model, [(TODAY, 200_000, "entertainment", "nạp game")])
    assert _ask(client, kind="app_usage", usage=[GAME]).json()["topic"] == "game_spending"
    assert list(model.calls[0][1]["possible_topics"]) == ["game_spending"]

    # Reminded this week, little time, or no spending: nothing for AI to choose from.
    assert _ask(client, kind="app_usage", usage=[GAME], excluded_topics=["game_spending"]).json()["decision"] == "skip"
    assert _ask(client, kind="app_usage", usage=[{**GAME, "minutes": 30}]).json()["decision"] == "skip"
    other, _ = _setup(model, [(TODAY, 50_000, "food", "cơm")])
    assert _ask(other, kind="app_usage", usage=[GAME]).json()["decision"] == "skip"
    assert len(model.calls) == 1

    model.verdict = verdict.model_copy(update={"topic": "shopping_spree"})
    assert _ask(client, kind="app_usage", usage=[GAME]).json()["decision"] == "unavailable"


def test_wallet_time_with_few_recorded_expenses_is_a_topic() -> None:
    wallet = {"group": "wallet", "minutes": 20}
    model = StubModel()
    few, _ = _setup(model, [(TODAY, 20_000, "food", "phở")] * 4)
    _ask(few, kind="app_usage", usage=[wallet])
    assert list(model.calls[0][1]["possible_topics"]) == ["wallet_unlogged"]
    assert model.calls[0][1]["app_usage_last_7_days"] == [{"group": "wallet", "minutes": 20, "night_minutes": 0}]
    assert _ask(few, kind="app_usage", usage=[{**wallet, "minutes": 14}]).json()["decision"] == "skip"
    enough, _ = _setup(model, [(TODAY, 20_000, "food", "phở")] * 5)
    assert _ask(enough, kind="app_usage", usage=[wallet]).json()["decision"] == "skip"


def test_without_ai_the_phone_is_told_to_use_its_own_rules() -> None:
    client, _ = _setup(StubModel(None), [(TODAY, 30_000, "food", "phở")])
    assert _ask(client, kind="day_review").json() == {
        "kind": "day_review", "decision": "unavailable", "title": None, "body": None, "topic": None,
    }


def test_daily_quota_falls_back_instead_of_failing() -> None:
    model = StubModel()
    client, _ = _setup(model, [(TODAY, 30_000, "food", "phở")])
    decisions = [_ask(client, kind="day_review").json()["decision"] for _ in range(41)]
    assert decisions[:40] == ["notify"] * 40 and decisions[40] == "unavailable"


@pytest.mark.parametrize("payload", [
    {"kind": "meal_check", "meal": "lunch"},
    {"kind": "digest"},
    {"kind": "day_review", "extra": 1},
    {"kind": "app_usage", "usage": [{**GAME, "group": "messages"}]},
    {"kind": "app_usage", "usage": [{**GAME, "apps": ["Liên Quân"]}]},
    {"kind": "app_usage", "usage": [{**GAME, "opens": 20}]},
    {"kind": "meal_check", "meal": "lunch", "meal_windows": [{**LUNCH, "end": "25:00"}]},
])
def test_invalid_requests_are_rejected(payload: dict) -> None:
    client, _ = _setup(StubModel())
    assert _ask(client, **payload).status_code == 422


def test_the_endpoint_needs_a_signed_in_student() -> None:
    client, _ = _setup(StubModel())
    assert client.post("/api/v1/spending-coach", json={"kind": "day_review", "today": "2026-12-20"}).status_code == 401


@pytest.mark.parametrize("answer", ['{"notify": true, "title": "A", "body": "B"}', "not json", None])
def test_gemini_answers_are_parsed_or_dropped_without_logging_them(answer, caplog) -> None:
    async def generate_content(**_kwargs):
        return SimpleNamespace(text=answer)

    client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content)))
    import asyncio

    verdict = asyncio.run(GeminiSpendingCoach(client, "gemini-test", 5).judge("việc", {}))  # type: ignore[arg-type]
    assert (verdict is not None) == bool(answer and answer.startswith("{"))
    assert "not json" not in caplog.text
