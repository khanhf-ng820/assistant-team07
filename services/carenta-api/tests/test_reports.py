"""Tests for deterministic spending reports and AI coaching nudges (#55)."""

from __future__ import annotations

import datetime as dt
import json

import pytest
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
    assert len(nudges) >= 2
    assert nudges[0]["severity"] == "warning"
    assert nudges[0]["badge_label"] == "Cần điều chỉnh gấp"
    assert "35%" in nudges[0]["message"]
    assert len(nudges[0]["advice"]) > 0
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


def test_reports_use_gemini_coach_with_revision_cache_and_fallback() -> None:
    class _FakeAioModels:
        def __init__(self, payloads: list[str]) -> None:
            self.payloads = payloads
            self.calls = 0

        async def generate_content(self, **_kwargs):
            idx = min(self.calls, len(self.payloads) - 1)
            self.calls += 1
            text = self.payloads[idx]
            if text == "RAISE_ERROR":
                raise TimeoutError("timed out")
            return type("Resp", (), {"text": text})()

    class _FakeClient:
        def __init__(self, payloads: list[str]) -> None:
            self.aio = type("Aio", (), {"models": _FakeAioModels(payloads)})()

    from app.reports_gemini import GeminiReportCoach

    valid_json = """{
      "cards": [
        {
          "title": "Ăn uống đang ổn định",
          "message": "Tuần này bạn chi 120.000 ₫ cho Ăn uống, thấp hơn tuần trước.",
          "advice": "Tiếp tục duy trì và chuyển 30.000 ₫ vào Hũ tiết kiệm.",
          "severity": "positive",
          "badge_label": "Tiếp tục phát huy",
          "category": "Ăn uống",
          "suggested_daily_cut": 0
        },
        {
          "title": "Giải trí tăng cao",
          "message": "Bạn chi 200.000 ₫ cho Giải trí trong 1 ngày.",
          "advice": "Giảm 25.000 ₫/ngày các khoản giải trí cuối tuần.",
          "severity": "warning",
          "badge_label": "Cần điều chỉnh gấp",
          "category": "Giải trí",
          "suggested_daily_cut": 25000
        }
      ]
    }"""

    fake_client = _FakeClient([valid_json, valid_json])
    coach = GeminiReportCoach(client=fake_client, model="gemini-2.5-flash")
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True),
        repository=InMemoryRepository(),
        report_coach=coach,
    )
    client = TestClient(app)

    _create_tx(client, amount=120_000, kind="expense", category="Ăn uống", date="2026-11-24", key="g1")
    _create_tx(client, amount=200_000, kind="expense", category="Giải trí", date="2026-11-25", key="g2")

    res1 = client.get("/api/v1/reports?period=week&today=2026-11-25")
    assert res1.status_code == 200
    body1 = res1.json()
    assert body1["engine"] == "gemini_report_coach"
    assert len(body1["coaching_nudges"]) == 2
    assert body1["coaching_nudges"][0]["badge_label"] == "Tiếp tục phát huy"
    assert body1["coaching_nudges"][1]["badge_label"] == "Cần điều chỉnh gấp"
    assert "Hũ tiết kiệm" in body1["coaching_nudges"][0]["advice"]
    assert fake_client.aio.models.calls == 1

    # Second call with same ledger_revision must hit cache
    res2 = client.get("/api/v1/reports?period=week&today=2026-11-25")
    assert res2.status_code == 200
    assert fake_client.aio.models.calls == 1

    # Adding a transaction bumps ledger_revision and triggers fresh Gemini call
    _create_tx(client, amount=50_000, kind="expense", category="Di chuyển", date="2026-11-25", key="g3")
    res3 = client.get("/api/v1/reports?period=week&today=2026-11-25")
    assert res3.status_code == 200
    assert fake_client.aio.models.calls == 2

    # Failing Gemini coach falls back gracefully to deterministic_zero_llm_math
    failing_client = _FakeClient(["RAISE_ERROR"])
    failing_app = create_app(
        auth_config=AuthConfig(local_dev_auth=True),
        repository=InMemoryRepository(),
        report_coach=GeminiReportCoach(client=failing_client, model="gemini-2.5-flash"),
    )
    f_client = TestClient(failing_app)
    _create_tx(f_client, amount=150_000, kind="expense", category="Ăn uống", date="2026-11-25", key="f1")
    f_res = f_client.get("/api/v1/reports?period=week&today=2026-11-25")
    assert f_res.status_code == 200
    f_body = f_res.json()
    assert f_body["engine"] == "deterministic_zero_llm_math"
    assert len(f_body["coaching_nudges"]) >= 1
    assert len(f_body["coaching_nudges"][0]["advice"]) > 0


def test_reports_normalize_english_category_keys_and_handle_blocked_response_text() -> None:
    class _BlockedTextResponse:
        prompt_feedback = None

        @property
        def text(self) -> str:
            raise ValueError("Cannot access response.text when candidate is blocked")

    class _BlockedModels:
        async def generate_content(self, **_kwargs):
            return _BlockedTextResponse()

    class _BlockedClient:
        def __init__(self) -> None:
            self.aio = type("Aio", (), {"models": _BlockedModels()})()

    from app.reports_gemini import GeminiReportCoach

    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True),
        repository=InMemoryRepository(),
        report_coach=GeminiReportCoach(client=_BlockedClient(), model="gemini-2.5-flash"),
    )
    client = TestClient(app)
    _create_tx(client, amount=60_000, kind="expense", category="food", date="2026-11-25", key="n1")
    _create_tx(client, amount=40_000, kind="expense", category="Ăn uống", date="2026-11-25", key="n2")
    _create_tx(client, amount=50_000, kind="expense", category="transport", date="2026-11-25", key="n3")

    res = client.get("/api/v1/reports?period=week&today=2026-11-25")
    assert res.status_code == 200
    body = res.json()
    assert body["engine"] == "deterministic_zero_llm_math"
    cats = {c["category"]: c for c in body["categories"]}
    assert cats["Ăn uống"]["amount"] == 100_000
    assert cats["Di chuyển"]["amount"] == 50_000
    assert "food" not in cats
    assert "transport" not in cats


def test_reports_quota_dedup_severity_badge_and_daily_avg_rounding() -> None:
    import asyncio
    from app.reports import build_spending_report
    from app.reports_gemini import (
        ReportCoachQuotaTracker,
        SpendingReportService,
        _GeminiCoachCard,
        _normalize_cards,
    )
    from app.schemas import CoachingNudgeItem, TransactionResponse

    now = dt.datetime(2026, 11, 25, 10, 0, tzinfo=dt.timezone.utc)
    tx_small = TransactionResponse(
        id="t-small",
        amount=3_500,
        kind="expense",
        category="food",
        date=dt.date(2026, 11, 25),
        note="Trà đá",
        idempotency_key="tx-small-1",
        created_at=now,
    )
    rep = build_spending_report([tx_small], period="week", today=dt.date(2026, 11, 25))
    watch_cards = [n for n in rep.coaching_nudges if n.id.startswith("watch-")]
    assert len(watch_cards) == 1
    assert "~500 ₫/ngày" in watch_cards[0].message

    normalized = _normalize_cards(
        [
            _GeminiCoachCard(
                title="Cảnh báo",
                message="Chi nhiều",
                advice="Giảm bớt",
                severity="warning",
                badge_label="Tiếp tục phát huy",
                category="food",
                suggested_daily_cut=10_000,
            )
        ]
    )
    assert normalized[0].badge_label == "Cần điều chỉnh gấp"
    assert normalized[0].category == "Ăn uống"

    class _SlowCountingCoach:
        def __init__(self) -> None:
            self.calls = 0

        async def generate_nudges(self, *, report, recent_expenses, finances=None):
            self.calls += 1
            await asyncio.sleep(0.02)
            return [
                CoachingNudgeItem(
                    id="c1",
                    title="Tiêu đề",
                    message=f"Tổng {report.total_expense}",
                    advice="Theo dõi tiếp",
                    severity="info",
                    badge_label="Theo dõi",
                    category="Ăn uống",
                    suggested_daily_cut=0,
                )
            ]

    async def _exercise() -> None:
        coach = _SlowCountingCoach()
        tracker = ReportCoachQuotaTracker(
            per_user_daily_limit=1,
            service_daily_limit=5,
            clock=lambda: dt.date(2026, 11, 25),
        )
        service = SpendingReportService(coach=coach, quota_tracker=tracker)
        r1, r2 = await asyncio.gather(
            service.build_report(
                user_id="u1",
                transactions=[tx_small],
                ledger_revision=1,
                period="week",
                today=dt.date(2026, 11, 25),
            ),
            service.build_report(
                user_id="u1",
                transactions=[tx_small],
                ledger_revision=1,
                period="week",
                today=dt.date(2026, 11, 25),
            ),
        )
        assert r1.engine == "gemini_report_coach"
        assert r2.engine == "gemini_report_coach"
        assert coach.calls == 1

        # Next revision hits per_user_daily_limit=1 and falls back cleanly without calling Gemini
        r3 = await service.build_report(
            user_id="u1",
            transactions=[tx_small],
            ledger_revision=2,
            period="week",
            today=dt.date(2026, 11, 25),
        )
        assert r3.engine == "deterministic_zero_llm_math"
        assert coach.calls == 1

        # Concurrent coalesced calls with limit=2 should consume only 1 daily slot
        tracker2 = ReportCoachQuotaTracker(
            per_user_daily_limit=2,
            service_daily_limit=5,
            clock=lambda: dt.date(2026, 11, 25),
        )
        coach2 = _SlowCountingCoach()
        service2 = SpendingReportService(coach=coach2, quota_tracker=tracker2)
        c1, c2, c3 = await asyncio.gather(
            service2.build_report(
                user_id="u2",
                transactions=[tx_small],
                ledger_revision=1,
                period="week",
                today=dt.date(2026, 11, 25),
            ),
            service2.build_report(
                user_id="u2",
                transactions=[tx_small],
                ledger_revision=1,
                period="week",
                today=dt.date(2026, 11, 25),
            ),
            service2.build_report(
                user_id="u2",
                transactions=[tx_small],
                ledger_revision=1,
                period="week",
                today=dt.date(2026, 11, 25),
            ),
        )
        assert c1.engine == "gemini_report_coach"
        assert c2.engine == "gemini_report_coach"
        assert c3.engine == "gemini_report_coach"
        assert coach2.calls == 1

        # Second revision still has 1 remaining slot because coalesced waiters cancelled reservations
        r_rev2 = await service2.build_report(
            user_id="u2",
            transactions=[tx_small],
            ledger_revision=2,
            period="week",
            today=dt.date(2026, 11, 25),
        )
        assert r_rev2.engine == "gemini_report_coach"
        assert coach2.calls == 2

        # Coach raising an unexpected exception falls back safely to deterministic report
        class _ExplodingCoach:
            async def generate_nudges(self, *, report, recent_expenses, finances=None):
                raise RuntimeError("boom")

        exploding_service = SpendingReportService(coach=_ExplodingCoach())
        fallback = await exploding_service.build_report(
            user_id="u3",
            transactions=[tx_small],
            ledger_revision=1,
            period="week",
            today=dt.date(2026, 11, 25),
        )
        assert fallback.engine == "deterministic_zero_llm_math"
        assert fallback.total_expense == 3_500

    asyncio.run(_exercise())


def test_report_coach_requires_explicit_opt_in_and_initializes_independently_of_voice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi.testclient import TestClient

    from app.auth import AuthConfig
    from app.repository import InMemoryRepository
    from app.schemas import TransactionCreate

    monkeypatch.setenv("GEMINI_API_KEY", "AIza-report-gate-test")
    monkeypatch.delenv("GEMINI_REPORT_COACH_ENABLED", raising=False)

    provider_calls = 0

    class _DummyAsyncModels:
        async def generate_content(self, **_kwargs):
            nonlocal provider_calls
            provider_calls += 1
            return type("Resp", (), {"text": '{"cards": []}'})()

    class _DummyAio:
        models = _DummyAsyncModels()

        async def aclose(self) -> None:
            return None

    class _DummyClient:
        aio = _DummyAio()

        def close(self) -> None:
            return None

    monkeypatch.setattr("app.main.build_gemini_client", lambda _settings: _DummyClient())

    class _StubVoiceParser:
        async def parse(self, audio_bytes: bytes, mime_type: str, *, duration_ms: int | None = None):
            return {"recognized_text": "Trà đá 5k", "amount": 5000, "category": "food"}

    repo = InMemoryRepository()
    repo.create_transaction(
        "local-dev-user",
        TransactionCreate(
            amount=40_000,
            kind="expense",
            category="food",
            date=dt.date(2026, 11, 25),
            note="Ghi chú riêng tư",
            idempotency_key="privacy-gate-1",
        ),
    )

    # Without GEMINI_REPORT_COACH_ENABLED, report coach stays disabled even when GEMINI_API_KEY is set
    app_disabled = create_app(
        auth_config=AuthConfig(local_dev_auth=True, local_dev_user_id="local-dev-user"),
        repository=repo,
    )
    with TestClient(app_disabled) as client:
        res = client.get("/api/v1/reports?period=week&today=2026-11-25")
        assert res.status_code == 200
        assert res.json()["engine"] == "deterministic_zero_llm_math"
    assert provider_calls == 0

    # With GEMINI_REPORT_COACH_ENABLED=true and an injected voice_parser, report coach initializes independently
    class _SuccessAsyncModels:
        async def generate_content(self, **_kwargs):
            return type(
                "Resp",
                (),
                {
                    "text": json.dumps(
                        {
                            "cards": [
                                {
                                    "title": "Ăn uống ổn định",
                                    "message": "Tuần này bạn chi 40.000 ₫.",
                                    "advice": "Tiếp tục ghi chép đều đặn.",
                                    "severity": "positive",
                                    "category": "Ăn uống",
                                    "suggested_daily_cut": 0,
                                }
                            ]
                        },
                        ensure_ascii=False,
                    )
                },
            )()

    class _SuccessAio:
        models = _SuccessAsyncModels()

        async def aclose(self) -> None:
            return None

    class _SuccessClient:
        aio = _SuccessAio()

        def close(self) -> None:
            return None

    monkeypatch.setenv("GEMINI_REPORT_COACH_ENABLED", "true")
    monkeypatch.setattr("app.main.build_gemini_client", lambda _s: _SuccessClient())

    app_independent = create_app(
        auth_config=AuthConfig(local_dev_auth=True, local_dev_user_id="local-dev-user"),
        repository=repo,
        voice_parser=_StubVoiceParser(),
    )
    with TestClient(app_independent) as client:
        res = client.get("/api/v1/reports?period=week&today=2026-11-25")
        assert res.status_code == 200
        assert res.json()["engine"] == "gemini_report_coach"


def test_coach_prompt_includes_total_income_while_keeping_categories_expense_only() -> None:
    from app.reports import build_spending_report
    from app.reports_gemini import _build_coach_prompt
    from app.schemas import TransactionResponse

    now = dt.datetime(2026, 11, 25, 10, 0, tzinfo=dt.timezone.utc)
    txs = [
        TransactionResponse(
            id="exp-1",
            amount=120_000,
            kind="expense",
            category="food",
            date=dt.date(2026, 11, 25),
            note="Bún bò",
            idempotency_key="exp-1",
            created_at=now,
        ),
        TransactionResponse(
            id="inc-1",
            amount=750_000,
            kind="income",
            category="other",
            date=dt.date(2026, 11, 25),
            note="Làm thêm",
            idempotency_key="inc-1",
            created_at=now,
        ),
    ]
    report = build_spending_report(txs, period="week", today=dt.date(2026, 11, 25))
    assert report.total_income == 750_000
    assert report.total_expense == 120_000
    assert [c.category for c in report.categories] == ["Ăn uống"]
    prompt = _build_coach_prompt(report, [txs[0]])
    assert '"total_income_vnd": 750000' in prompt
    assert '"total_expense_vnd": 120000' in prompt


def test_coach_turns_statistics_into_steps_and_an_action_that_fits_the_budget() -> None:
    import json

    from app.reports_gemini import GeminiReportCoach

    def card(action):
        return {
            "title": "Ăn ngoài tăng",
            "message": "Bạn chi 300.000 ₫ cho ăn uống.",
            "advice": "Nấu ăn hai tối để giảm 40.000 ₫ mỗi ngày.",
            "severity": "warning",
            "steps": ["Nấu tối thứ 2 và thứ 4", " ", "Mang nước đi học", "Đặt mức chi", "Bước thừa"],
            "action": action,
        }

    prompts: list[str] = []

    class _Models:
        async def generate_content(self, **kwargs):
            prompts.append(kwargs["contents"][0])
            cards = [
                card({"type": "set_daily_limit", "amount": 60_500}),
                card({"type": "save_money", "amount": 90_000_000}),
                card({"type": "buy_stocks", "amount": 1}),
                card(None),
            ]
            return type("Response", (), {"prompt_feedback": None, "text": json.dumps({"cards": cards})})()

    fake = type("Client", (), {"aio": type("Aio", (), {"models": _Models()})()})()
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True),
        repository=InMemoryRepository(),
        report_coach=GeminiReportCoach(client=fake, model="gemini-test"),
    )
    client = TestClient(app)
    client.post("/api/v1/budget/config", json={"opening_balance": 900_000})
    client.post(
        "/api/v1/goal",
        json={"title": "Bí mật của mình", "target_amount": 1_000_000, "deadline": "2026-12-25"},
        params={"today": "2026-11-25"},
    )
    _create_tx(client, amount=300_000, kind="expense", category="food", date="2026-11-25", key="s1")

    body = client.get("/api/v1/reports?period=week&today=2026-11-25").json()
    assert body["engine"] == "gemini_report_coach"
    first, too_much, unknown, none = body["coaching_nudges"]
    assert first["steps"] == ["Nấu tối thứ 2 và thứ 4", "Mang nước đi học", "Đặt mức chi"]
    assert first["action"] == {"type": "set_daily_limit", "amount": 60_000}
    # More than the student has, or something the app cannot do: the advice stays, the action does not.
    assert too_much["action"] is unknown["action"] is none["action"] is None

    assert '"safe_to_spend_vnd": 600000' in prompts[0]
    assert '"needed_per_day_vnd"' in prompts[0]
    assert "Bí mật của mình" not in prompts[0]
