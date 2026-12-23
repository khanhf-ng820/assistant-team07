"""Exercise the authenticated Gemini tool/consent conversation through the API."""

import datetime as dt
from types import SimpleNamespace

from fastapi.testclient import TestClient
from google.genai import types

from app.auth import AuthConfig
from app.chat_gemini import GeminiChatModel
from app.chat_tools import CHAT_TOOLS
from app.main import create_app
from app.repository import InMemoryRepository
from app.schemas import GoalCreate, TransactionCreate
from tests.conftest import make_hs256_token, strict_auth_config


def call(name, args=None):
    return types.Content(
        role="model",
        parts=[types.Part(function_call=types.FunctionCall(name=name, args=args))],
    )


def answer(text):
    return types.Content(role="model", parts=[types.Part(text=text)])


class ScriptedModel:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.requests = []

    async def respond(self, contents):
        self.requests.append(list(contents))
        return self.responses.pop(0)


class RecordingRepository(InMemoryRepository):
    def __init__(self):
        super().__init__()
        self.read_owners = []

    def list_transactions(self, user_id, **kwargs):
        self.read_owners.append(user_id)
        return super().list_transactions(user_id, **kwargs)


def _headers(owner):
    return {"Authorization": f"Bearer {make_hs256_token(owner)}"}


def _request_consent(client, owner, **kwargs):
    response = client.post(
        "/api/v1/assistant/chat",
        headers=_headers(owner),
        json={"message": "Tuần này mình tiêu bao nhiêu?", **kwargs},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "consent_required"
    return response.json()


def _resolve(client, owner, prompt, decision):
    return client.post(
        "/api/v1/assistant/chat/consent",
        headers=_headers(owner),
        json={
            "conversation_id": prompt["conversation_id"],
            "request_id": prompt["consent"]["request_id"],
            "decision": decision,
        },
    )


def test_consent_reads_only_current_owner_and_discards_once_data_from_future_turns():
    repo = RecordingRepository()
    for owner, amount in [("student-a", 35000), ("student-b", 999999)]:
        repo.create_transaction(
            owner,
            TransactionCreate(
                amount=amount,
                kind="expense",
                category="food",
                date=dt.date(2026, 1, 2),
                note="sensitive note",
                idempotency_key="tx-1",
            ),
        )
    dates = {"start_date": "2026-01-01", "end_date": "2026-01-05"}
    model = ScriptedModel(
        call("get_expense_history", dates),
        answer("Bạn đã chi 35.000 ₫."),
        call("get_expense_total", dates),
        answer("Chưa được cấp quyền."),
    )
    app = create_app(
        auth_config=strict_auth_config(), repository=repo, chat_model=model
    )
    with TestClient(app) as client:
        pending = _request_consent(client, "student-a")
        assert pending["consent"]["data"][0]["scope"] == "history"
        assert repo.read_owners == []
        assert (
            len(model.requests[0]) == 1
        )  # Only the user's question is submitted initially.
        assert _resolve(client, "student-b", pending, "once").status_code == 404
        assert repo.read_owners == []
        result = _resolve(client, "student-a", pending, "once")
        assert result.status_code == 200, result.text
        assert result.json()["text"] == "Bạn đã chi 35.000 ₫."
        assert result.json()["granted_scopes"] == []
        tool_data = model.requests[1][-1].parts[0].function_response.response
        assert tool_data["items"] == [
            {"date": "2026-01-02", "category": "food", "amount": 35000}
        ]
        assert repo.read_owners == ["student-a"]
        replay = _resolve(client, "student-a", pending, "once")
        assert replay.json() == result.json()
        assert repo.read_owners == ["student-a"]
        assert _resolve(client, "student-a", pending, "conversation").status_code == 409
        next_prompt = _request_consent(
            client, "student-a", conversation_id=pending["conversation_id"]
        )
        assert (
            len(model.requests[2]) == 1
        )  # The once-only result and answer are no longer model context.
        denied = _resolve(client, "student-a", next_prompt, "deny")
        assert denied.status_code == 200
        assert model.requests[3][-1].parts[0].function_response.response == {
            "error": "permission_denied"
        }
        assert repo.read_owners == ["student-a"]


def test_conversation_permission_reuses_grant_and_close_revokes_it():
    repo = RecordingRepository()
    dates = {"start_date": "2026-01-01", "end_date": "2026-01-05"}
    model = ScriptedModel(
        call("get_expense_total", dates),
        answer("Không có chi tiêu."),
        call("get_expenses_by_category", dates),
        answer("Không có danh mục."),
    )
    app = create_app(
        auth_config=strict_auth_config(), repository=repo, chat_model=model
    )
    with TestClient(app) as client:
        pending = _request_consent(client, "student-a")
        result = _resolve(client, "student-a", pending, "conversation")
        assert result.json()["granted_scopes"] == ["spending"]
        response = client.post(
            "/v1/assistant/chat",
            headers=_headers("student-a"),
            json={
                "conversation_id": pending["conversation_id"],
                "message": "Danh mục nào?",
            },
        )
        assert response.json()["status"] == "answer"
        assert repo.read_owners == ["student-a", "student-a"]
        assert (
            client.delete(
                f"/api/v1/assistant/chat/{pending['conversation_id']}",
                headers=_headers("student-a"),
            ).status_code
            == 204
        )
        assert (
            client.post(
                "/api/v1/assistant/chat",
                headers=_headers("student-a"),
                json={
                    "conversation_id": pending["conversation_id"],
                    "message": "Hỏi lại",
                },
            ).status_code
            == 404
        )


def test_invalid_or_excessive_range_is_rejected_without_access():
    repo = RecordingRepository()
    model = ScriptedModel(
        call(
            "get_expense_total", {"start_date": "2000-01-01", "end_date": "2026-01-01"}
        ),
        answer("Hãy chọn khoảng thời gian ngắn hơn."),
    )
    app = create_app(
        auth_config=AuthConfig(local_dev_auth=True), repository=repo, chat_model=model
    )
    with TestClient(app) as client:
        result = client.post("/api/v1/assistant/chat", json={"message": "Xem tất cả"})
        assert result.json()["status"] == "answer"
        assert repo.read_owners == []
        assert model.requests[1][-1].parts[0].function_response.response == {
            "error": "invalid_function_or_arguments"
        }
    assert len(CHAT_TOOLS) == 22
    for name, tool in CHAT_TOOLS.items():
        types.FunctionDeclaration(**tool.declaration(name))


def test_chat_requires_auth_and_missing_gemini_fails_closed(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with TestClient(
        create_app(auth_config=strict_auth_config(), repository=InMemoryRepository())
    ) as client:
        assert (
            client.post(
                "/api/v1/assistant/chat", json={"message": "Xin chào"}
            ).status_code
            == 401
        )
        res = client.post(
            "/api/v1/assistant/chat",
            headers=_headers("student-a"),
            json={"message": "Xin chào"},
        )
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "CHAT_UNAVAILABLE"


def test_gemini_adapter_sends_declarations_then_authorized_results():
    repo = InMemoryRepository()
    repo.configure_budget("student-a", opening_balance=500000)
    dates = {"start_date": "2026-01-01", "end_date": "2026-01-05"}
    repo.create_transaction(
        "student-a",
        TransactionCreate(
            amount=35000,
            kind="expense",
            category="food",
            date=dt.date(2026, 1, 2),
            idempotency_key="tx-1",
        ),
    )
    tool_call = types.Content(
        role="model",
        parts=[
            types.Part(
                function_call=types.FunctionCall(
                    id="category-call", name="get_expenses_by_category", args=dates
                )
            ),
            types.Part(
                function_call=types.FunctionCall(
                    id="budget-call", name="get_safe_to_spend", args={}
                )
            ),
        ],
    )
    outputs = [tool_call, answer("Bạn đã chi 35.000 ₫ cho ăn uống.")]
    model_requests = []

    async def generate_content(**kwargs):
        kwargs["contents"] = list(kwargs["contents"])
        model_requests.append(kwargs)
        return types.GenerateContentResponse(
            candidates=[types.Candidate(content=outputs.pop(0))]
        )

    client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    )
    app = create_app(
        auth_config=strict_auth_config(),
        repository=repo,
        chat_model=GeminiChatModel(client, "gemini-test", 5),
    )
    with TestClient(app) as http:
        pending = _request_consent(http, "student-a")
        assert {item["scope"] for item in pending["consent"]["data"]} == {
            "spending",
            "budget",
        }
        assert len(model_requests) == 1
        config = model_requests[0]["config"]
        assert config.automatic_function_calling.disable is True
        assert len(config.tools[0].function_declarations) == 23
        assert len(model_requests[0]["contents"]) == 1
        result = _resolve(http, "student-a", pending, "once")
        assert result.status_code == 200
        assert result.json()["category_breakdown"] == [
            {"category": "food", "amount": 35000, "share_pct": 100}
        ]
        assert len(model_requests) == 2
        contents = model_requests[1]["contents"]
        assert contents[1] == tool_call
        assert [part.function_response.id for part in contents[-1].parts] == [
            "category-call",
            "budget-call",
        ]
        assert contents[-1].parts[0].function_response.response["total"] == 35000


def _send(client, message="hãy giúp mình"):
    return client.post(
        "/api/v1/assistant/chat", headers=_headers("student-a"), json={"message": message}
    )


def test_proposed_actions_are_returned_without_touching_the_ledger(monkeypatch):
    monkeypatch.setattr("app.chat_gemini.get_current_date", lambda: dt.date(2026, 1, 4))
    repo = RecordingRepository()
    plan = {
        "type": "add_plan",
        "title": "Xe bus",
        "amount": 6000,
        "kind": "expense",
        "category": "transport",
        "start_date": "2026-01-05",
        "end_date": "2026-01-25",
    }
    model = ScriptedModel(call("propose_app_action", plan), answer("Bạn xác nhận nhé."))
    app = create_app(auth_config=strict_auth_config(), repository=repo, chat_model=model)
    with TestClient(app) as client:
        body = _send(client).json()
    assert body["status"] == "answer"
    assert [(a["type"], a["title"], a["amount"]) for a in body["actions"]] == [
        ("add_plan", "Xe bus", 6000)
    ]
    assert model.requests[1][-1].parts[0].function_response.response == {
        "status": "waiting_for_user_confirmation"
    }
    assert repo.read_owners == []
    assert repo.list_transactions("student-a") == []


def test_invalid_actions_are_rejected_and_never_shown(monkeypatch):
    monkeypatch.setattr("app.chat_gemini.get_current_date", lambda: dt.date(2026, 1, 4))
    future = {"type": "record", "title": "Phở", "amount": 40000, "kind": "expense", "start_date": "2026-01-05"}
    model = ScriptedModel(
        call("propose_app_action", future),
        call("propose_app_action", {"type": "add_plan", "title": "Xe bus", "amount": -5}),
        call("propose_app_action", {"type": "navigate", "route": "https://evil.example"}),
        answer("Mỗi lần hết bao nhiêu?"),
    )
    app = create_app(
        auth_config=strict_auth_config(), repository=RecordingRepository(), chat_model=model
    )
    with TestClient(app) as client:
        body = _send(client).json()
    assert body["actions"] == []
    assert model.requests[1][-1].parts[0].function_response.response == {
        "error": "invalid_function_or_arguments"
    }


def test_navigation_is_reported_as_opening_and_other_actions_as_waiting():
    model = ScriptedModel(
        call("propose_app_action", {"type": "navigate", "route": "/transport", "destination": "Bến Thành"}),
        call("propose_app_action", {"type": "set_daily_limit", "clear_limit": True}),
        answer("Mình mở tìm đường cho bạn."),
    )
    app = create_app(
        auth_config=strict_auth_config(), repository=RecordingRepository(), chat_model=model
    )
    with TestClient(app) as client:
        body = _send(client).json()
    assert [action["type"] for action in body["actions"]] == ["navigate", "set_daily_limit"]
    statuses = [
        request[-1].parts[0].function_response.response["status"] for request in model.requests[1:]
    ]
    assert statuses == ["opening_in_app", "waiting_for_user_confirmation"]


def test_habits_and_plans_from_the_phone_reach_gemini_only_after_consent():
    device = {
        "habits": [{"title": "Trà sữa", "amount": 35000, "weekdays": [1, 3], "part_of_day": None}],
        "plans": [],
        "daily_limit": 150000,
    }
    model = ScriptedModel(
        call("get_habits_and_plans"),
        call("propose_app_action", {"type": "update_habit", "title": "Trà sữa", "weekdays": [1]}),
        answer("Mình đề xuất bớt một buổi trà sữa."),
    )
    app = create_app(
        auth_config=strict_auth_config(), repository=InMemoryRepository(), chat_model=model
    )
    with TestClient(app) as client:
        pending = client.post(
            "/api/v1/assistant/chat",
            headers=_headers("student-a"),
            json={"message": "Lập kế hoạch giúp mình", "device": device},
        ).json()
        assert pending["status"] == "consent_required"
        assert pending["consent"]["data"][0]["scope"] == "routine"
        assert "Trà sữa" not in str(model.requests[0])

        result = _resolve(client, "student-a", pending, "once").json()
        assert model.requests[1][-1].parts[0].function_response.response["habits"][0]["title"] == "Trà sữa"
        assert result["actions"][0]["type"] == "update_habit"


def test_savings_history_for_gemini_leaves_out_the_reasons():
    repo = InMemoryRepository()
    today = dt.date(2026, 12, 23)
    repo.set_active_goal("u", GoalCreate(title="Laptop", target_amount=900_000, deadline=dt.date(2027, 1, 1)), today)
    repo.allocate_to_active_goal("u", 200_000, today)
    repo.withdraw_from_active_goal("u", 50_000, "Chuyện riêng", "w1", today)
    tool = CHAT_TOOLS["get_savings_movements"]
    data = tool.execute(repo, "u", tool.parameters())
    assert [item["kind"] for item in data["items"]] == ["withdrawal", "deposit"]
    assert "Chuyện riêng" not in str(data)
