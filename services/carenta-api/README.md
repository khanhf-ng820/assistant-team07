# CARENTA API Service

Independent Python 3.12/FastAPI service for CARENTA budget planner.
Implements the 100% deterministic budget calculation engine (zero LLM math) and Phase 1 REST endpoints (Issue #43), plus Supabase JWT verification and structured error envelopes (Issue #46).

## Features

- **Safe-to-Spend (Tiền còn lại, UC04):** Deterministic derivation from income, fixed costs, and protected savings.
- **Dynamic Daily Budget & Recovery (Hạn mức trong ngày & UC05):** Auto-recalculates subsequent daily limits when overspending occurs.
- **Savings Goal Projection:** Suggests daily savings contribution rate based on remaining target and deadline.
- **Transaction CRUD:** Supports paginated and date-filtered reads and idempotent writes (`idempotency_key`).
- **Voice Capture:** Authenticated Gemini speech-to-draft parsing with bounded audio validation and an unsaved review draft.
- **JWT Verification & Request Correlation:** Verifies Supabase Bearer JWTs on `/api/v1/auth/me` (`app/auth.py`), supports explicit opt-in Local Dev Mode when Supabase env vars are unset, and attaches `X-Request-ID` + structured `{ "error": { "code", "message", "request_id" } }` error responses (`app/errors.py`).
- **In-Process Scheduler & Assistant Orchestration (Issues #59, #117–#121):** Opt-in `asyncio` scheduler managed in FastAPI `lifespan` (`app/scheduler.py`) plus unified **Assistant Snapshot**, revision-keyed insight cache with deterministic Vietnamese fallback, and non-mutating **Proactive Trigger** lifecycle (`app/orchestrator.py`).
- **Dual Routing:** Endpoints are accessible via both `/api/v1` and `/v1`.

## Endpoints

- `GET /health`: Public service health check (`{"status":"ok","service":"carenta-api"}`).
- `GET /ready`: Secret-free deployment readiness summary (`auth_mode`, scheduler status, insight provider mode, subsystem checks).
- `GET /api/v1/auth/me` (and `/v1/auth/me`): Authenticated Student Identity probe (`app/auth.py`).
- `GET /api/v1/transactions` (and `/v1/transactions`): List transactions with date and kind filtering.
- `POST /api/v1/transactions`: Create a transaction (requires `idempotency_key`, returns 409 when the key is reused with a different amount, kind, category, date, or note); updates `ledger_revision`, resolves today's evening reminder on expense entry, and refreshes overspending alerts.
  Amounts are bounded and future dates are rejected; abnormally large entries need `confirm_large_amount: true` (see *Financial input validation* below).
- `GET /api/v1/habits/suggestion`: Fetch today's recurring expense draft or `{"suggestion":null}`. The response is private and uncached.
- `POST /api/v1/habits/{suggestion_id}/confirm`: Save the current draft as a transaction. Replaying a successful confirmation returns the original transaction.
- `POST /api/v1/habits/{suggestion_id}/dismiss`: Hide the current draft and pause that habit for seven days. Confirming or dismissing a superseded draft returns `409 HABIT_STALE`.
- `POST /api/v1/capture/voice` (alias `POST /v1/captures/voice`): Parse a base64 M4A or WAV clip (at most 2 MB and 30 seconds) into an unsaved Voice Capture draft. Raw audio is processed in memory and is not retained by default.
- `GET /api/v1/budget/summary`: Budget summary including Safe-to-Spend, daily allowance, and recovered subsequent limits.
- `GET /api/v1/goals`: List saving goals.
- `POST /api/v1/goal` (alias `POST /api/v1/goals`): Create the single active goal. Rejects client-supplied balances (422) and returns 409 if a goal is already active, so saved money is never dropped.
- `GET /api/v1/goal`: Get current active goal.
- `PATCH /api/v1/goal`: Update goal parameters while preserving allocated savings.
- `POST /api/v1/goal/allocate`: Allocate virtual savings into goal. Moves value out of `savings_reserved` first (plan §7); only the part above the reserve lowers Safe-to-Spend. `today` is the day the saving belongs to.
- `POST /api/v1/goal/withdraw`: Take virtual savings out of the goal, so the money is spendable again. Needs a `reason` (3–200 characters) and an `idempotency_key`; returns `409 SAVINGS_INSUFFICIENT` above the current savings.
- `GET /api/v1/goal/movements`: Deposits and withdrawals of the savings goal, newest first, with the reason of each withdrawal.
- `POST /api/v1/budget/config`: Set `opening_balance`, `unpaid_commitments`, `savings_reserved`, and `payday` (1–31), the first day of the financial month (ADR-0010).
- `POST /api/v1/transactions` with `is_fixed: true`: Monthly pay or a monthly bill. It is not part of `spent_today` or of reports, and a bill lowers `unpaid_commitments` in the same step.
- `POST /api/v1/spending-coach`: Judges whether a reminder of the AI spending manager is worth sending (`meal_check`, `day_review`, `digest`, `app_usage`) and writes its text. Nothing is written to the ledger. `decision: unavailable` means Gemini did not answer and the phone uses its own rules (ADR-0012).
- `GET /api/v1/reports`: `daily_limit` is the student's own limit for today; `refresh=true` asks Gemini again and uses one daily call.
- `POST /api/v1/capture/ocr` (also `/v1/captures/receipt`): Extract a draft from a receipt or a Vietnamese bank-transfer screenshot.
- `GET /api/v1/assistant/snapshot`: Unified read-only Assistant Snapshot (`budget_summary`, revision-cached `insight`, ordered `active_triggers`, `habit_candidate`, `ledger_revision`, `evaluated_at`).
- `GET /api/v1/assistant/triggers`: Active Proactive Triggers for the authenticated Student Identity.
- `POST /api/v1/assistant/triggers/{trigger_id}/dismiss`: Dismiss an active Proactive Trigger (returns `404 TRIGGER_NOT_FOUND` across users; applies a 7-day cooldown to habit suggestions).
- `POST /api/v1/jobs/{job_name}/run` (`evening_reminder` | `habit_analysis`): Idempotently run a scheduled check for the authenticated Student Identity (`Asia/Ho_Chi_Minh` local date).
- `GET /api/v1/jobs/status`: Scheduler status and latest Scheduled Job Run summaries for the authenticated Student Identity.
- `POST /api/v1/internal/jobs/{job_name}/run`: Internal cron sweep across all known Student Identities, guarded by constant-time `X-Scheduler-Secret` matching `CARENTA_SCHEDULER_SECRET` (fails closed with `503` when unset or `403` when missing/invalid).

Interactive OpenAPI documentation is available at `http://localhost:8000/docs`.

## Recurring expense evaluation (issue #58)

The detector uses each student's own recorded expenses and the Asia/Ho_Chi_Minh date. A candidate needs the same normalized note, category, and amount on five distinct days out of the preceding seven, including a matching entry in the last two days. Days with more than one entry for that habit count against consistency. The score combines frequency (70%) and consistency (30%) and must reach 0.80. The score is a heuristic. The test cases in `tests/test_habits.py` exercise the threshold and suppression using synthetic histories.

The endpoint offers one draft at a time and stops offering drafts for the day after confirmation or dismissal. An existing expense with the same category and normalized note suppresses that habit for today. History, confirmations and cooldowns use the service's per-student in-memory repository and reset when the service restarts.

## Run from repository root

```sh
uv sync --project services/carenta-api --locked --python 3.12
uv run --project services/carenta-api --env-file services/carenta-api/.env uvicorn app.main:app --app-dir services/carenta-api --host 0.0.0.0 --port 8000
```

Phase 1 financial routes enforce `get_current_identity` and isolate state per `Student Identity` (`user_id`) inside `InMemoryRepository`; live Supabase Postgres persistence is tracked separately. Voice Capture uses the backend-only `GEMINI_API_KEY` and optional `CARENTA_GEMINI_MODEL` setting (`gemini-3.5-flash-lite` by default). Keep the key out of mobile configuration. `days_remaining` is derived from `today` in Asia/Ho_Chi_Minh (inclusive to month-end); use the `days_remaining` query parameter on `/budget/summary` to override it per request.

For unauthenticated LAN testing without Supabase env vars configured, set `CARENTA_LOCAL_DEV_AUTH=true` in `.env` (automatically ignored whenever `SUPABASE_URL` or `SUPABASE_JWT_SECRET` is set).

### Financial chat (Gemini)

The chat endpoints use the backend's `GEMINI_API_KEY` and `CARENTA_GEMINI_MODEL`; no key is required in the mobile app. Set `EXPO_PUBLIC_API_URL` to the CARENTA server.

- `POST /api/v1/assistant/chat` accepts a user message and an optional `conversation_id`. Gemini receives the message and the descriptions of 22 read-only financial functions. The initial request does not include ledger data.
- If Gemini asks for a data group without permission, the API returns `consent_required` with the exact functions and date ranges. The app presents those details to the user.
- `POST /api/v1/assistant/chat/consent` accepts the conversation ID, pending request ID and a decision (`once`, `conversation`, or `deny`). The server checks the authenticated owner and the requested functions before reading the ledger. A one-time permission applies to the current reply and its tool results are removed from future Gemini context.
- `DELETE /api/v1/assistant/chat/{conversation_id}` closes the conversation and revokes its session permissions. The chat has a 30-minute inactivity expiry, and each conversation is limited to 20 turns. Conversation state is in memory, so it expires on server restart and requires the same backend process across requests.

Tool permissions cover spending aggregates, expense history, income, budget, savings goals, and the habits, plans and limits the phone sends in `device`. Reasons for savings withdrawals are never sent to Gemini. Transaction history exposes the date, category and amount; identifiers and notes are excluded. Use an authenticated production server, or the explicit local-dev mode for synthetic test data. Provider errors or a missing Gemini key are returned as clear chat errors.

### Background scheduler environment variables

- `CARENTA_SCHEDULER_ENABLED` (`false` default): Enable the in-process `asyncio` scheduler loop inside FastAPI `lifespan`.
- `CARENTA_SCHEDULER_POLL_SECONDS` (`60` default): Poll interval in seconds.
- `CARENTA_EVENING_REMINDER_TIME` (`20:00` default, `Asia/Ho_Chi_Minh`): Local cutoff after which evening check-in reminders evaluate.
- `CARENTA_HABIT_ANALYSIS_TIME` (`07:30` default, `Asia/Ho_Chi_Minh`): Local cutoff after which daily habit analysis evaluates.
- `CARENTA_SCHEDULER_SECRET` (unset by default): Backend-only `SecretStr` required in `X-Scheduler-Secret` for `POST /api/v1/internal/jobs/{job_name}/run`; internal sweeps fail closed (`503`) when unset and (`403`) when invalid.

## Receipt OCR (issue #48)

Set `GEMINI_API_KEY` in the ignored backend `.env` before starting Uvicorn.
`GEMINI_RECEIPT_MODEL` defaults to `gemini-3.5-flash-lite`. Use a signed-in
session or explicit LAN Local Dev Mode to call the endpoint.

The JSON request contains a single `image_base64` string for a JPEG or PNG of
up to 5 MB. FastAPI checks the content and dimensions, removes image metadata,
then sends an inline image to Gemini with a 20-second deadline. The response
contains a draft with integer VND amount, description, category, date or
timestamp, and extraction estimates. Fields without clear evidence are `null`.
The OCR request does not create a ledger transaction or store the image.
Valid uploads reserve one extraction attempt before calling Gemini. An account
gets 10 attempts per Vietnam calendar day, with a ceiling of 100 across all
accounts and route aliases. Limits return `429 OCR_RATE_LIMITED`.

For shared hosting, apply `20261202000000_receipt_ocr_usage.sql` and configure
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in the
backend. The service-only RPC reserves both counters atomically and stores
daily totals across workers and restarts. A failed reservation service returns
`503` before contacting Gemini. It records no receipt content or extracted text.
Without the service-role key, use a single API process for local testing. That
fallback keeps counters in memory and resets them on restart.

The `uvicorn.error.ocr_usage`
logger records the daily attempt number, processed image size, and outcome for
each extraction attempt. Logs omit account IDs, images, and extracted text.
Use provider billing to verify actual costs.

## Financial input validation (issue #56, MU01)

`app/validation.py` keeps accidental or hostile input from distorting a budget.
Every rejection uses the standard error envelope, so the mobile app can react
to a stable `error.code`.

| Rule | Applies to | Response |
|---|---|---|
| JSON integer between 1 and 1,000,000,000,000 ₫ (the #42 database bound). Strings, booleans, floats, zero and negatives are refused, not coerced | transaction `amount`, goal `target_amount`, `/goal/allocate` `amount` (config fields allow 0) | 422 `VALIDATION_ERROR` |
| Not dated after today (Asia/Ho_Chi_Minh). Backdating is still allowed | new transactions | 422 `TRANSACTION_DATE_IN_FUTURE` |
| Running income/expense totals stay ≤ 10^15 ₫, safely inside the JavaScript integer range the mobile app parses | new transactions, per student | 422 `LEDGER_LIMIT_EXCEEDED` |
| MU01: expense ≥ 5,000,000 ₫ or income ≥ 50,000,000 ₫ is recorded only when resent with `confirm_large_amount: true` after the user confirms | new transactions | 422 `LARGE_AMOUNT_CONFIRMATION_REQUIRED` |

Checks run after the idempotency lookup, so a network retry of an entry that
was already recorded still returns the original transaction. Ordinary
overspending below the threshold is still recorded, even if cash goes
negative (plan §7). The mobile client maps the new codes to Vietnamese
messages in `apps/mobile/src/api/errors.ts`.

## Database schema and secrets (issue #42)

The Supabase schema lives in `supabase/migrations/` at the repository root:
`profiles`, `transactions`, `commitments` (planned events), `goals` (Heo đất)
and `goal_allocations` (Lịch sử đút heo), with integer-VND constraints and
owner-only row-level security. Apply it with the Supabase CLI
(`supabase db push`) or by running the SQL file in the project's SQL editor.

Supabase credentials are read only by this backend:

```sh
cp services/carenta-api/.env.example services/carenta-api/.env   # then fill in values
uv run --env-file services/carenta-api/.env --project services/carenta-api uvicorn app.main:app --app-dir services/carenta-api --port 8000
```

`.env` is ignored by Git. `app/settings.py` wraps the keys in `SecretStr` so
they do not appear in logs or `repr`. `load_supabase_settings()` intentionally
requires all three DB/admin variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY`), whereas JWT-only API authentication uses
`app/auth.py` (`load_auth_config()`) and starts cleanly with `SUPABASE_URL`
(or `SUPABASE_JWT_SECRET`) alone; in secret-only mode (without
`SUPABASE_URL`), issuer (`iss`) validation is skipped because the expected
issuer is derived from `SUPABASE_URL`. The service-role key bypasses RLS: never
copy it into `apps/mobile` or an `EXPO_PUBLIC_*` variable; a test checks that the
mobile sources do not reference it.

## Capture media storage and sanitization (issue #52)

Receipt photos and voice clips are handled by three modules. Their upload routes
belong to the OCR and voice issues (#48/#49), so this adds no new endpoints:

- `app/media.py` checks the real file type from the bytes (the client's file
  name and Content-Type are not trusted). Receipts must be one JPEG or PNG of at
  most 5 MB, 32 to 10,000 px per side and at most 40 MP. Voice clips must be
  M4A (MP4/AAC, what `expo-audio` records) with an audio track, at most 2 MB
  and 30 seconds. Damaged
  files and mismatched declared types are rejected with stable codes such as
  `MEDIA_UNSUPPORTED_TYPE`, `MEDIA_TYPE_MISMATCH`, `MEDIA_CORRUPT` and
  `MEDIA_TOO_LONG`. Metadata is removed before storage: JPEG EXIF/XMP and
  comments (the scan is walked to the real end-of-image marker, so appended
  data is dropped), PNG text/EXIF/time chunks, M4A `udta`/`meta` boxes in
  `moov` and each `trak` (blanked in place, 32- and 64-bit sizes, so audio
  offsets stay valid). Only the standard library is used.
- `app/media_storage.py` uploads to the private `capture-media` Supabase
  Storage bucket with the backend service-role key, at server-generated paths
  `{owner_id}/{kind}/{media_id}.{ext}`. Errors never contain keys. The
  service-role key is used only for these backend-validated uploads and
  deletions in the private bucket (plan §6); all other data access goes
  through the student's JWT and RLS.
  `InMemoryMediaStorage` is used in tests and Local Dev Mode.
- `app/capture_media.py` (`store_capture_media`, `purge_expired_media`) and
  `InMemoryRepository.create_expense_with_media` store media per student and
  link it to a confirmed expense atomically. Everything must belong to the
  caller and be unlinked, unexpired and not purged, or nothing is written. A
  retry must repeat the same payload and exactly the same media set to get the
  same expense back; anything else is an idempotency conflict. All media is
  temporary (plan §10): unconfirmed files expire after 24 hours, and confirming
  an expense makes its files due for deletion at once, keeping only metadata,
  the hash and the link. Calling `purge_expired_media` on a schedule is left to
  the capture endpoints (#48/#49).

The database side is `supabase/migrations/20261126000000_capture_media.sql`:
the `capture_media` table (read-only for students: only the backend's service
role can register rows; per-kind size/type/duration checks; same-owner foreign
key to `transactions`), the `confirm_expense_with_media()`
function that inserts the expense and links its media in one transaction, and
the private bucket with a read policy limited to the student's own folder.

Run `supabase/tests/capture_media_roles.sql` with `psql -v ON_ERROR_STOP=1 -f`
against a disposable local Supabase database after applying the migrations.
The test rolls back its fixtures after checking client write denial, linking
backend-registered media, and retrying confirmations.

## Transport bus network (OpenStreetMap)

The bus stops and routes in `app/transport/data/hcmc_osm_bus_network.json` come from OpenStreetMap (© OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright)). The app reads this file and never calls OpenStreetMap while serving a request, so no key is needed. Metro Line 1 and the few bus fares that OpenStreetMap does not state are in `hcmc_transit_network.json`.

To refresh the bus data, run this from the repository root, review the diff, run the tests, and commit the new file:

```sh
python scripts/build_hcmc_bus_network.py
```

The public server is often busy. The script waits and tries again, and leaves the current file unchanged if it gets no complete answer. The data is maintained by volunteers, so check the routes used in a demo against [buyttphcm.com.vn](https://buyttphcm.com.vn/). See [ADR-0008](../../docs/adr/0008-openstreetmap-bus-network.md).

## Phone connection

Binding to `0.0.0.0` allows another device on your **trusted development network**
to reach the API. Use the computer's LAN IPv4 address and port 8000 in the mobile
configuration, not `localhost` or `0.0.0.0`. Connect both devices to the same
network and permit this port in the local firewall if needed. Do not expose this
development service to the public Internet. Stop it with Ctrl+C when finished.

No CORS change is required for native Expo Go requests. Browser support and
production deployment are outside this increment.

## Run tests

From the repository root (scoped):

```sh
uv run --project services/carenta-api python -m pytest -c services/carenta-api/pyproject.toml services/carenta-api/tests -q
```

Or from `services/carenta-api`:

```sh
cd services/carenta-api
uv run pytest
```

The explicit configuration isolates these tests from the legacy root suite.
They exercise the real ASGI application through HTTPX, without a listening server
or external services. Verified on 2026-11-05 (placeholder baseline), 2026-11-21
(JWT auth + structured error envelope + `GET /api/v1/auth/me`), and alongside
merged #42/#43/#70 changes.

The existing root tests are separately blocked by `ModuleNotFoundError: assistant`
in `tests/test_eval.py` and `tests/test_smoke.py`. This template does not fix that
package mismatch; passing API tests are not a passing repository baseline.

## AI assistance and review

2026-11-04: OpenCode / GPT-6.1 Sol Pro generated this isolated template,
health contract, tests, and instructions from the approved placeholder plan.
Verification results and any remaining manual checks are reported at handoff;
human inspection and teammate approval are still required.

AI assistance for this service is recorded in `docs/ai-use-log.md` and disclosed
in each PR, as `DEFINITION_OF_DONE.md` requires.
