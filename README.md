<div align="center">

<img src="apps/mobile/assets/icon.png" alt="CARENTA app icon" width="112">

# CARENTA

**AI Student Budget Planner**

<a href="https://github.com/khanhf-ng820/assistant-team07/actions/workflows/carenta-ci.yml"><img alt="CARENTA CI" src="https://github.com/khanhf-ng820/assistant-team07/actions/workflows/carenta-ci.yml/badge.svg?branch=main"></a>

<a href="https://expo.dev"><img alt="Expo SDK 58" src="https://img.shields.io/badge/Expo-SDK_58-000020?style=flat-square&amp;logo=expo&amp;logoColor=white"></a>
<a href="https://reactnative.dev"><img alt="React Native 0.88" src="https://img.shields.io/badge/React_Native-0.88-20232A?style=flat-square&amp;logo=react&amp;logoColor=61DAFB"></a>
<a href="https://www.typescriptlang.org"><img alt="TypeScript 6.0" src="https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>

<a href="https://www.python.org"><img alt="Python 3.12" src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&amp;logo=python&amp;logoColor=white"></a>
<a href="https://fastapi.tiangolo.com"><img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&amp;logo=fastapi&amp;logoColor=white"></a>
<a href="https://supabase.com"><img alt="Supabase Auth and Postgres" src="https://img.shields.io/badge/Supabase-Auth_%2B_Postgres-3FCF8E?style=flat-square&amp;logo=supabase&amp;logoColor=white"></a>

<a href="https://ai.google.dev"><img alt="Google Gemini API" src="https://img.shields.io/badge/Gemini_API-OCR_%2B_voice_%2B_chat-8E75B2?style=flat-square&amp;logo=googlegemini&amp;logoColor=white"></a>
<a href="https://maps.vietmap.vn"><img alt="VietMap Maps API v4" src="https://img.shields.io/badge/VietMap-Maps_API_v4-0B6BCB?style=flat-square"></a>
<a href="https://www.openstreetmap.org/copyright"><img alt="OpenStreetMap bus data, ODbL 1.0" src="https://img.shields.io/badge/OpenStreetMap-bus_data_(ODbL)-7EBC6F?style=flat-square&amp;logo=openstreetmap&amp;logoColor=white"></a>

[Capabilities](#current-status--capabilities) · [Setup](#setup--environment-configuration) · [Run locally](#run-locally) · [Tests](#test-ci-checks--evaluation) · [Project structure](#project-structure) · [Troubleshooting](#troubleshooting)

</div>

CARENTA is an AI-assisted student budget planner built with an Expo / React Native mobile app (`apps/mobile/`) and an independent Python 3.12 / FastAPI backend (`services/carenta-api/`).

> **Repository docs & governance:** Follow [`CONTRIBUTING.md`](CONTRIBUTING.md), [`DEFINITION_OF_DONE.md`](DEFINITION_OF_DONE.md), [`REVIEW_CHECKLIST.md`](REVIEW_CHECKLIST.md), and [`GLOSSARY.md`](GLOSSARY.md). The architecture and delivery plan lives at [`docs/carenta-implementation-plan.md`](docs/carenta-implementation-plan.md), and architectural decisions live under [`docs/adr/`](docs/adr/).

## Current Status & Capabilities

### Mobile App ([`apps/mobile/`](apps/mobile/README.md))
- **Navigation & Dashboard:** Three tabs (**Menu**, **Thống kê** and **Tiết kiệm**), a pre-filled profile & goal page on first entry and after sign-out, financial onboarding (`/onboarding`), compact and detailed calendar ledger (`/calendar-detail`), and spending reports & AI insights (`/reports`).
- **Expense Capture & Confirmation:** Working shared `+` capture chooser (**Nhập thủ công**, **Quét hóa đơn**, **Ghi âm giọng nói**), manual entry modal, Receipt OCR (`/capture/ocr`), Voice Capture (`/capture/voice`), shared AI confirmation & quick-edit screen (`/capture/confirm`), `carenta://capture/{manual,ocr,voice}` deep links, and an Android static shortcuts / App Actions config plugin.
- **Planner & Assistant:** On-device hourly habit analysis with confirm / edit / decline cards, an editable habit list (`/habits`), scheduled future income and expenses (`/plans`), and an AI assistant in a movable bubble that makes plans, moves savings, sets limits, and changes habits, plans, the profile, and settings by text or voice after confirmation (see [ADR-0007](docs/adr/0007-on-device-planner-and-local-persistence.md) and [ADR-0009](docs/adr/0009-assistant-agent-and-savings-withdrawals.md)).
- **Financial Month & Automatic Savings:** A month that starts on payday, monthly pay and bills recorded by themselves, savings put aside at the end of each day, and a savings streak on the calendar (see [ADR-0010](docs/adr/0010-financial-month-and-automatic-savings.md)).
- **Alerts & Auth:** Local habit reminders (`expo-notifications`), proactive overspending/evening check-in banners, encrypted Supabase Auth session storage (`expo-secure-store`) with Local Dev Mode fallback, API connection check (`ApiHealthCheck`), and a read-only Offline Fallback cache.

### FastAPI Service ([`services/carenta-api/`](services/carenta-api/README.md))
- **Core & Health:** Dual-mounted under `/api/v1` and `/v1`, with `GET /health`, `GET /ready`, `GET /api/v1/auth/me` (Supabase Bearer JWT verification + opt-in Local Dev Mode), structured error envelopes, and `X-Request-ID` correlation.
- **Deterministic Budget & Ledger:** Safe-to-Spend & dynamic daily budget recovery (`/budget/summary`, `/budget/config`), idempotent transaction CRUD & financial validation (`/transactions`), spending reports (`/reports`), and savings goal CRUD & allocation (`/goal`, `/goals`, `/goal/allocate`).
- **AI Capture, Habits & Orchestration:** Gemini Receipt OCR (`/capture/ocr`, `/captures/receipt`), Gemini Voice Capture (`/capture/voice`, `/captures/voice`), recurring habit suggestions (`/habits/*`), assistant snapshot & proactive triggers (`/assistant/*`), and an opt-in in-process scheduler (`/jobs/*`, `/internal/jobs/*`).

### Implemented vs. Pending / Deferred

| Area | Current State on `main` |
|---|---|
| **Mobile UI, capture flows & API contracts** | Implemented and covered by Jest, TypeScript, ESLint, and Expo JS bundle export checks. |
| **FastAPI endpoints & validation** | Implemented and covered by pytest, Ruff, OpenAPI contract checks, and release-readiness checks. |
| **Database persistence** | SQL schema & RLS migrations exist in [`supabase/migrations/`](supabase/migrations/); API runtime currently uses `InMemoryRepository` (per-student isolated, resets on restart) while live Supabase Postgres repository wiring is tracked separately. |
| **Device & native builds** | Runs via **Expo Go (SDK 58)** on trusted Wi-Fi LAN. Physical-device verification (camera, mic, notifications, LAN, 5s stopwatch), standalone APK/IPA builds, and Android dev-build shortcut/App Actions testing remain pending. |

For endpoint-by-endpoint API details, see [`services/carenta-api/README.md`](services/carenta-api/README.md). For mobile flows, deep links, and device checklists, see [`apps/mobile/README.md`](apps/mobile/README.md).

## External APIs & Data

| Source | Used for |
|---|---|
| [Google Gemini API](https://ai.google.dev) | Receipt OCR, Voice Capture, assistant chat, and optional report advice. |
| [VietMap Maps API v4](https://maps.vietmap.vn) | Place search and motorcycle routes for transport recommendations; without `VIETMAP_API_KEY`, the API uses a mock provider. |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | TP.HCM bus stops, routes, timetables, and fares, stored in the repository ([ADR-0008](docs/adr/0008-openstreetmap-bus-network.md)). © OpenStreetMap contributors, ODbL 1.0. |
| [Supabase](https://supabase.com) | Sign-in, plus the PostgreSQL schema and RLS migrations. |

## Prerequisites

- **Git**
- **Node.js and npm** — Node **24.x** recommended (tested with Node `24.19.0` and npm `12.0.1`; exact engine range is in [`apps/mobile/package.json`](apps/mobile/package.json))
- **[`uv`](https://docs.astral.sh/uv/getting-started/installation/) and Python 3.12**
- **An Android phone or iPhone with Expo Go supporting SDK 58**
- **Same trusted Wi-Fi network** for your phone and development computer
- **macOS iOS Simulator (optional):** Requires full Xcode, selected Xcode Command Line Tools, and an iOS Simulator runtime (see [`apps/mobile/README.md`](apps/mobile/README.md#run-in-the-ios-simulator-on-this-mac))

## Setup & Environment Configuration

### Option 1: Interactive setup wizard

Run [`scripts/setup-carenta-env.sh`](scripts/setup-carenta-env.sh) from the repository root to populate `apps/mobile/.env` and `services/carenta-api/.env` interactively:

```bash
./scripts/setup-carenta-env.sh
```

### Option 2: Manual setup

1. **Install API dependencies** from the repository root (`uv` creates `services/carenta-api/.venv`; do not replace the legacy root virtual environment):

   ```bash
   uv sync --project services/carenta-api --locked --python 3.12
   cp services/carenta-api/.env.example services/carenta-api/.env
   ```

2. **Install mobile dependencies**:

   ```bash
   cd apps/mobile
   npm ci
   cp .env.example .env
   ```

3. **Set your computer's LAN IPv4 address** in `apps/mobile/.env` (find it on macOS with `ipconfig getifaddr en0`):

   ```dotenv
   EXPO_PUBLIC_API_URL=http://192.168.1.10:8000
   ```

   Use your real LAN IPv4 address — not `localhost`, `127.0.0.1`, or `0.0.0.0` (unless using the iOS Simulator override documented in [`apps/mobile/README.md`](apps/mobile/README.md)).

### Environment Variable Reference

#### Mobile ([`apps/mobile/.env.example`](apps/mobile/.env.example))

> [!CAUTION]
> Values prefixed with `EXPO_PUBLIC_` are bundled into the client app. **Never** put `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, or `CARENTA_SCHEDULER_SECRET` in `apps/mobile/.env`.

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_API_URL` | Required for API calls. Computer's LAN IPv4 URL (e.g. `http://192.168.1.10:8000`). |
| `EXPO_PUBLIC_SUPABASE_URL` | Optional. Supabase project URL; leave unset for Local Dev Mode over LAN. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Optional. Supabase public anon key; leave unset for Local Dev Mode over LAN. |

#### Backend ([`services/carenta-api/.env.example`](services/carenta-api/.env.example))

| Group | Variables | Purpose |
|---|---|---|
| **Auth & Supabase** | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `SUPABASE_JWT_AUDIENCE` (`authenticated`), `CARENTA_LOCAL_DEV_AUTH` (`false`) | Supabase JWT verification, RLS/Storage access, or explicit Local Dev Mode (`CARENTA_LOCAL_DEV_AUTH=true` with `SUPABASE_URL` & `SUPABASE_JWT_SECRET` unset). |
| **Gemini AI** | `GEMINI_API_KEY`, `CARENTA_GEMINI_MODEL` (`gemini-3.5-flash-lite`), `GEMINI_RECEIPT_MODEL` (`gemini-3.5-flash-lite`), `GEMINI_REPORT_COACH_ENABLED` (off) | Backend-only keys/models for Voice Capture, Receipt OCR, and chat. Set `GEMINI_REPORT_COACH_ENABLED=true` to let Gemini also write the report advice; otherwise reports show the automatic analysis. |
| **Scheduler (optional)** | `CARENTA_SCHEDULER_ENABLED` (`false`), `CARENTA_SCHEDULER_POLL_SECONDS` (`60`), `CARENTA_EVENING_REMINDER_TIME` (`20:00`), `CARENTA_HABIT_ANALYSIS_TIME` (`07:30`), `CARENTA_SCHEDULER_SECRET` | Opt-in in-process scheduler (`Asia/Ho_Chi_Minh`) and `X-Scheduler-Secret` guard for `/api/v1/internal/jobs/{job_name}/run`. |

## Run Locally

Start the API first from the repository root:

```bash
uv run --project services/carenta-api --env-file services/carenta-api/.env uvicorn app.main:app --app-dir services/carenta-api --host 0.0.0.0 --port 8000
```

Verify the API in another terminal:

```bash
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/ready
```

Expected `/health` response:

```json
{"status":"ok","service":"carenta-api"}
```

Interactive OpenAPI documentation is available at <http://127.0.0.1:8000/docs>.

Then start the mobile app:

```bash
cd apps/mobile
npm start -- --lan
```

Connect your device:
- **Android:** Scan the QR code directly with the **Expo Go** app.
- **iOS:** Scan the QR code with the native **Camera app** (tap the banner to open in Expo Go), or enter the `exp://...` URL in Expo Go.
- **iOS Simulator (macOS):** See [`apps/mobile/README.md`](apps/mobile/README.md#run-in-the-ios-simulator-on-this-mac).
- **Android development build (native modules such as Notification Capture):** Use `npm run start:dev-client -- --lan` instead of `npm start -- --lan`.

On the **Thống kê** tab, tap **Kiểm tra kết nối**; a successful request displays **API đã kết nối**. If you edit `.env` or switch branches, restart Metro with a clean cache:

```bash
npm start -- --clear --lan
```

Expo's tunnel option tunnels Metro only — not the local API.

## Test, CI Checks & Evaluation

The canonical CI checks are defined in [`.github/workflows/carenta-ci.yml`](.github/workflows/carenta-ci.yml).

### API checks (from repository root)

```bash
uv run --project services/carenta-api ruff check --config services/carenta-api/pyproject.toml services/carenta-api
uv run --project services/carenta-api python -m pytest -c services/carenta-api/pyproject.toml services/carenta-api/tests -q
uv run --project services/carenta-api python scripts/check_openapi_contracts.py
```

> [!NOTE]
> Running bare `pytest` at the repository root targets the unrelated legacy study assistant and fails with `ModuleNotFoundError: assistant`. Always use the scoped CARENTA commands above.

### Mobile checks (from `apps/mobile`)

```bash
npm run typecheck
npm run lint
npm test
npx expo export --platform android --output-dir /tmp/carenta-export-android
npx expo export --platform ios --output-dir /tmp/carenta-export-ios
npx expo install --check
```

`apps/mobile/package.json` already configures `"browserslist": ["defaults"]` and `"test": "jest --watchman=false --runInBand"` (only older branches need `BROWSERSLIST=defaults npm test -- --runInBand`). `npx expo install --check` is advisory in CI.

### Readiness & Latency Scripts (from repository root)

```bash
uv run --project services/carenta-api python scripts/check_release_readiness.py
uv run --project services/carenta-api python scripts/measure_capture_latency.py --base-url http://127.0.0.1:8000 --runs 20
```

`measure_capture_latency.py` requires a running local development API (`CARENTA_LOCAL_DEV_AUTH=true`). Planned accuracy, authorization, latency, and usability acceptance targets are tracked in [`docs/carenta-implementation-plan.md`](docs/carenta-implementation-plan.md).

## Project Structure

- [`apps/mobile/`](apps/mobile/README.md) — Expo / React Native / TypeScript mobile app (no root npm workspace; run npm commands inside `apps/mobile/`).
- [`services/carenta-api/`](services/carenta-api/README.md) — Independent Python 3.12 / FastAPI service.
- [`supabase/`](supabase/migrations/) — PostgreSQL schema migrations (`supabase/migrations/`) and SQL role/RLS tests (`supabase/tests/`).
- [`scripts/`](scripts/check_release_readiness.py) — Environment wizard (`setup-carenta-env.sh`), OpenAPI contract checker (`check_openapi_contracts.py`), release-readiness gate (`check_release_readiness.py`), and capture latency probe (`measure_capture_latency.py`).
- [`.github/workflows/carenta-ci.yml`](.github/workflows/carenta-ci.yml) — Canonical CI workflow for API and mobile checks.
- `docs/` — CARENTA implementation plan ([`docs/carenta-implementation-plan.md`](docs/carenta-implementation-plan.md)), ADRs ([`docs/adr/`](docs/adr/)), and supporting documentation.
- Root governance & docs: [`CONTRIBUTING.md`](CONTRIBUTING.md), [`DEFINITION_OF_DONE.md`](DEFINITION_OF_DONE.md), [`REVIEW_CHECKLIST.md`](REVIEW_CHECKLIST.md), [`GLOSSARY.md`](GLOSSARY.md).
- Legacy, unrelated material: `src/assistant-core/`, `tests/`, `eval/`, `data/offices.csv`, `ui/`, and `lab02/`–`lab04/`.

## Troubleshooting

- **`PluginError: Failed to resolve plugin for module "expo-camera"` (or missing modules after switching branches):** Your local `apps/mobile/node_modules/` is stale. Re-sync from the lockfile and clear Metro's cache:
  `cd apps/mobile && npm ci && npm start -- --clear --lan`
- **Protected API routes return `401` during local LAN testing without Supabase:** Set `CARENTA_LOCAL_DEV_AUTH=true` in `services/carenta-api/.env` (with `SUPABASE_URL` and `SUPABASE_JWT_SECRET` unset) and restart Uvicorn.
- **Receipt OCR or Voice Capture fails due to missing Gemini configuration:** Set `GEMINI_API_KEY` in `services/carenta-api/.env` (backend only — never in `apps/mobile/.env`) and restart Uvicorn.
- **The phone cannot reach the API:** Confirm Uvicorn is bound to `--host 0.0.0.0`, `apps/mobile/.env` contains your computer's LAN IPv4 address, both devices are on the same Wi-Fi network, and port `8000` is allowed through the firewall.
- **The app still uses an old `EXPO_PUBLIC_API_URL`:** Stop Metro and restart with `npm start -- --clear --lan`.
- **Expo Go rejects the project:** Install an Expo Go build supporting **SDK 58** from <https://expo.dev/go>.
- **`uv` is not installed:** Install it from the link in [Prerequisites](#prerequisites); `uv sync` provisions Python 3.12 automatically.
- **Port `8000` is already in use:** Pass another `--port` to Uvicorn and update `EXPO_PUBLIC_API_URL` in `apps/mobile/.env` to match.
- **You see `No module named assistant`:** You ran the legacy root assistant/test suite; use the scoped CARENTA API and mobile commands above.
- **You need an installable APK or IPA:** Native release builds are not configured yet; the app currently runs through Expo Go (or a local `expo prebuild` development build for Android shortcuts/App Actions).
