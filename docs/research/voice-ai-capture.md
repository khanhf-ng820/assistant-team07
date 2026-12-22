# Research: Voice AI Capture Pipeline (`expo-audio` + `google-genai`) for CARENTA Issue #49

> **Date:** 2026-11-28  
> **Scope:** Primary-source verification of (1) `expo-audio` live recording, metering, lifecycle, and Jest testability on Android & iOS, and (2) `google-genai` Python SDK audio understanding, structured outputs, timeout/retry semantics, and FastAPI multipart/async integration.

---

## Key Decisions / Gotchas for Issue #49

1. **Workspace versions & missing dependencies (verified locally):**
   - **Mobile (`apps/mobile/package.json`):** `expo@~58.0.23`, `react@19.3.0`, `react-native@0.88.1`, `expo-router@~58.0.30`, `jest@~30.5.2`, `jest-expo@~58.0.14`, `@testing-library/react-native@^14.1.0`, `typescript@~6.0.3`. Neither `expo-audio` nor `expo-file-system` is installed yet, and `apps/mobile/app.config.ts` currently only registers `['expo-router', 'expo-secure-store']` — the `expo-audio` config plugin must be added.
   - **API (`services/carenta-api/pyproject.toml`):** Python `>=3.12,<3.13`, `fastapi>=0.115,<1`, `pydantic>=2,<3`, `uvicorn>=0.34,<1`. Neither `google-genai` nor `python-multipart` is installed yet; FastAPI `UploadFile` **requires** `python-multipart` ([FastAPI Request Files](https://fastapi.tiangolo.com/tutorial/request-files/)).
2. **`gemini-3.5-flash-lite` IS a real, stable (GA) model ID right now:** Verified against official Gemini API documentation — `gemini-3.5-flash-lite` is the current stable Flash-Lite production model supporting audio input and structured outputs, superseding legacy/transitioning `gemini-2.5-flash-lite` and preview `gemini-3.1-flash-lite` ([Gemini Models](https://ai.google.dev/gemini-api/docs/models)). Make the model ID env-configurable (e.g., `CARENTA_GEMINI_MODEL=gemini-3.5-flash-lite`) so upgrading or falling back to `gemini-3.8-flash` requires no code changes.
3. **Use inline `types.Part.from_bytes(...)` — NOT the Files API:** Gemini accepts up to **20 MB** total request size inline ([Gemini Audio Understanding](https://ai.google.dev/gemini-api/docs/audio)). A 30-second `RecordingPresets.HIGH_QUALITY` `.m4a` clip (~128 kbps AAC) is only **~480 KB** and consumes **960 audio tokens** (32 tokens/sec). Inline bytes avoid extra upload/delete network hops and prevent persisting user voice clips on Google's temporary Files API storage.
4. **Normalize `audio/x-m4a` → `audio/m4a` (or `audio/mp4`) on the backend:** `expo-audio`'s `RecordingPresets.HIGH_QUALITY` outputs `.m4a` (MPEG-4 container + AAC encoder) on both Android and iOS ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)). Mobile HTTP clients/sniffers frequently label `.m4a` as non-standard `audio/x-m4a`, which can cause Gemini 400/500 rejections ([Gemini Audio Understanding](https://ai.google.dev/gemini-api/docs/audio)). Explicitly send `audio/m4a` from mobile and normalize `audio/x-m4a` → `audio/m4a` on FastAPI while rejecting unsupported MIME types (`415`) and oversized files (`413`).
5. **`HttpOptions.timeout` in `google-genai` is in MILLISECONDS, not seconds:** Passing `timeout=15` means **15 ms**! Pass `timeout=15_000` (15 s) or `timeout=20_000` (20 s), and override default retries (`attempts=5`, `max_delay=60.0` s is far too slow for interactive mobile UX) to e.g. `HttpRetryOptions(attempts=2, initial_delay=0.5, max_delay=3.0)` ([python-genai](https://github.com/googleapis/python-genai)).
6. **Do NOT block the FastAPI event loop with sync `client.models.generate_content`:** In `async def` endpoints, `await file.read()` is safe (FastAPI offloads spooled file reads to a threadpool), and Gemini calls must use `await client.aio.models.generate_content(...)` with a shared `genai.Client` closed in FastAPI's `lifespan` via `await client.aio.aclose()` ([FastAPI Concurrency](https://fastapi.tiangolo.com/async/), [FastAPI Lifespan](https://fastapi.tiangolo.com/advanced/events/), [python-genai](https://github.com/googleapis/python-genai)).
7. **Always pass `isMeteringEnabled: true` upfront & poll `useAudioRecorderState(recorder, 100)`:** Default `useAudioRecorderState` polling is **500 ms** (too choppy for a live waveform). Use `80`–`100` ms, pass `isMeteringEnabled: true` in `RecordingOptions` both when constructing `useAudioRecorder` and when calling `prepareToRecordAsync` to avoid Android initialization bugs, and treat `metering` as `number | undefined` in dBFS (floor `-160` to peak `0` dBFS) ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
8. **Use `record({ forDuration: 30 })` PLUS a JS-side 30s guard:** `recordForDuration(seconds)` is deprecated in favor of `recorder.record({ forDuration: 30 })` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)). Because native status-polling edge cases exist on Android/iOS (`expo/expo#37902`, `expo/expo#38402`), pair `record({ forDuration: 30 })` with a JS timer / `durationMillis >= 30_000` cutoff calling one idempotent `stop` handler.
9. **SDK 54–58 `expo-file-system` breaks root `deleteAsync`:** Use the modern `File` class (`import { File } from 'expo-file-system'; const f = new File(uri); if (f.exists) f.delete();`) to clean up temp recordings on discard and post-upload ([Expo FileSystem](https://docs.expo.dev/versions/latest/sdk/filesystem/)).
10. **`jest-expo@~58.0.14` does NOT mock `AudioRecorder` or `File` shared-object classes:** Verified locally in `apps/mobile/node_modules/jest-expo/src/preset/moduleMocks/expoModules.js` — `jest-expo` only mocks top-level functions on `ExpoAudio` and `FileSystem`. Put a thin adapter/hook seam around recording + file cleanup and provide explicit Jest mocks so component/state-machine tests run cleanly without native modules.

---

## 1. Expo Audio (`expo-audio`) — Live Recording, Metering, Lifecycle & Testing

### 1.1 Confirmed Mobile Workspace Baseline
From `apps/mobile/package.json`, `apps/mobile/app.config.ts`, and `apps/mobile/jest.config.js`:
- **Expo SDK / RN:** `expo: ~58.0.23`, `react: 19.3.0`, `react-native: 0.88.1`, `expo-router: ~58.0.30`.
- **Testing stack:** `jest: ~30.5.2`, `jest-expo: ~58.0.14`, `@testing-library/react-native: ^14.1.0`, `clearMocks: true`.
- **Config plugins currently enabled:** `['expo-router', 'expo-secure-store']`.
- **Packages to install for Issue #49:** `expo-audio` and `expo-file-system` (via `npx expo install expo-audio expo-file-system` so SDK 58-compatible versions are selected).

### 1.2 Config Plugin & Permissions (`app.config.ts`)
`expo-audio` provides an Expo config plugin for Continuous Native Generation (prebuild) ([Expo Audio — Configuration in app config](https://docs.expo.dev/versions/latest/sdk/audio/)):

```ts
// apps/mobile/app.config.ts
plugins: [
  'expo-router',
  'expo-secure-store',
  [
    'expo-audio',
    {
      microphonePermission: 'Allow CARENTA to access your microphone to record voice expenses.',
      recordAudioAndroid: true,
      enableBackgroundRecording: false,
    },
  ],
]
```

- `microphonePermission` (iOS): writes `NSMicrophoneUsageDescription` into `Info.plist`. Must not be `false` when recording code is bundled, or App Store review may reject the binary ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
- `recordAudioAndroid` (Android, default `true`): adds `android.permission.RECORD_AUDIO` to `AndroidManifest.xml` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
- `enableBackgroundRecording` (default `false`): keep `false` for Issue #49 since voice capture is an active foreground modal/sheet interaction.

Runtime permission request uses `AudioModule.requestRecordingPermissionsAsync()` (also exported directly as `requestRecordingPermissionsAsync` from `expo-audio`), returning `{ granted: boolean, status, canAskAgain, expires }` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).

### 1.3 Recording API, Audio Mode & Live Metering
Official `expo-audio` hooks and functions ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)):

- **`setAudioModeAsync(mode)`:** Must set `{ allowsRecording: true, playsInSilentMode: true }` before recording. On iOS, `allowsRecording: true` switches `AVAudioSession` to `.playAndRecord` (required to capture microphone audio). `shouldRouteThroughEarpiece` only takes effect on iOS when `allowsRecording: true` (defaults to `false`, routing to speaker) ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
- **`useAudioRecorder(options, statusListener?)`:** Creates and manages a native `AudioRecorder` shared object via `expo-modules-core`'s `useReleasingSharedObject` ([expo-audio source](https://github.com/expo/expo/tree/main/packages/expo-audio)).
- **`RecordingPresets.HIGH_QUALITY` + `isMeteringEnabled: true`:** Pass `{ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true }` to `useAudioRecorder(...)` **and** pass the same options (or ensure they are set upfront) to `await recorder.prepareToRecordAsync(...)` before calling `recorder.record(...)` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
- **`useAudioRecorderState(recorder, interval = 500)`:** Polls `recorder.getStatus()` on an interval (default **500 ms**) and returns reactive `RecorderState` including `isRecording`, `durationMillis`, `metering`, `url`, and `mediaServicesDidReset` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
  - For a smooth live waveform visualization, pass **`interval` = `80`–`100` ms** (`useAudioRecorderState(recorder, 100)`).
- **`metering` dBFS scale & normalization:**
  - `metering` is reported in **dBFS** (decibels relative to full scale), where `0` dBFS is maximum digital peak and silence bottoms out at **`-160` dBFS** (or `-120` dBFS on some devices/configurations) ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
  - `metering` may be `undefined` before recording starts or on initial poll ticks.
  - Because human speech in typical mobile recordings sits roughly between `-55` dBFS and `-5` dBFS, mapping the raw `[-160, 0]` range linearly makes normal speech look nearly flat near the top; clamp to a speech-friendly dynamic window such as `[-60, 0]` dBFS (or `[-55, -5]` dBFS) before normalizing to `[0, 1]` for bar heights.

### 1.4 Output Format, Container & MIME Type (Android vs iOS)
`RecordingPresets.HIGH_QUALITY` produces a consistent compressed container across Android and iOS ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)):

| Property | Android (`HIGH_QUALITY`) | iOS (`HIGH_QUALITY`) | Web (note for `expo export`) |
| :--- | :--- | :--- | :--- |
| **Extension** | `.m4a` | `.m4a` | `.webm` (WebM) |
| **Container / Output format** | `android.outputFormat: 'mpeg4'` (MPEG-4) | `ios.outputFormat: IOSOutputFormat.MPEG4AAC` | `mimeType: 'audio/webm'` |
| **Codec / Encoder** | `android.audioEncoder: 'aac'` | AAC (`MPEG4AAC`, `AudioQuality.MAX`) | Opus/WebM |
| **Sample rate / Channels** | `44100` Hz, `2` channels | `44100` Hz, `2` channels | `bitsPerSecond: 128000` |
| **Approx. 30s payload size** | ~480 KB (at ~128 kbps) | ~480 KB (at ~128 kbps) | ~480 KB |
| **Recommended upload MIME** | `audio/m4a` (or `audio/mp4`) | `audio/m4a` (or `audio/mp4`) | `audio/webm` |

*Optional optimization:* Voice transcription does not require stereo (`numberOfChannels: 2`). Overriding to `numberOfChannels: 1` (mono) with `sampleRate: 16000` or `44100` and `bitRate: 64000`–`128000` while keeping `.m4a` / MPEG-4 + AAC halves upload size without hurting Gemini speech recognition, though `RecordingPresets.HIGH_QUALITY` is already <0.5 MB for 30 s.

### 1.5 Android & iOS Platform Caveats
1. **Android `isMeteringEnabled` placement:** GitHub reports in `expo/expo` show cases where passing `isMeteringEnabled: true` only at one call site fails to initialize metering on Android; pass `{ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true }` upfront in `useAudioRecorder(...)` and also in `prepareToRecordAsync(...)` if re-preparing ([expo-audio issues](https://github.com/expo/expo/tree/main/packages/expo-audio)).
2. **Status-polling & `durationMillis` sync quirks:** Tracked upstream issues (`expo/expo#37902`, `expo/expo#38402`) document cases where `getStatus()` / `useAudioRecorderState` lags or fails to update `durationMillis`, `isRecording`, or `metering` around auto-stop (`recordForDuration`) and lifecycle transitions on Android and iOS ([expo#37902](https://github.com/expo/expo/issues/37902), [expo#38402](https://github.com/expo/expo/issues/38402)). Always guard against `metering === undefined` and backstop duration tracking with a JS timestamp (`Date.now() - startedAtMs`).
3. **iOS audio session reset:** Leaving `allowsRecording: true` active after voice capture finishes keeps iOS in `.playAndRecord`, which can alter playback routing/volume elsewhere in the app. Reset with `await setAudioModeAsync({ allowsRecording: false })` in a `finally` block after stop/cancel ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).

### 1.6 Lifecycle Cleanup, 30-Second Cap & Temp File Deletion
- **Enforcing the 30-second max duration:**
  - `recorder.recordForDuration(seconds)` is **deprecated** in favor of `recorder.record({ forDuration: 30 })` ([Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
  - Because native auto-stop status propagation can lag (`expo/expo#37902`, `expo/expo#38402`), pair `recorder.record({ forDuration: 30 })` with an explicit JS `setTimeout(..., 30_000)` + `durationMillis >= 30_000` check routed through a single idempotent `stopRecording()` guard (using a ref lock so stop/submit never fires twice).
- **Stop, Cancel/Discard, and Unmount cleanup:**
  - `useAudioRecorder` uses `useReleasingSharedObject` from `expo-modules-core` to release the native object on unmount ([expo-audio](https://github.com/expo/expo/tree/main/packages/expo-audio)), **but** it does not delete the recorded `.m4a` temp file from disk and can race with an in-flight recording during navigation unmount.
  - On **Cancel / Discard** and **Unmount**: clear timers → if recording, `await recorder.stop()` (swallowing already-stopped errors) → reset `setAudioModeAsync({ allowsRecording: false })` → delete the temp file URI if present.
  - On **Stop & Submit**: read/upload `recorder.uri`, then delete the temp file in `finally` once upload completes (or is discarded) so voice clips do not accumulate in cache storage.
- **Deleting temp files on Expo SDK 54–58 (`expo-file-system`):**
  - Since Expo SDK 54, `expo-file-system` exports the modern object-oriented `File` / `Directory` / `Paths` API; calling `deleteAsync` from root `expo-file-system` throws a runtime error (legacy functions moved to `expo-file-system/legacy`) ([Expo FileSystem](https://docs.expo.dev/versions/latest/sdk/filesystem/)).
  - Use the modern API directly with the recorder's `file://...` URI:

```ts
import { File } from 'expo-file-system';

export function deleteTempRecording(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort temp cleanup; never crash UX on missing cache files.
  }
}
```

### 1.7 Behavior in Jest & React Native Testing Library (`jest-expo@~58.0.14`)
Direct inspection of `apps/mobile/node_modules/jest-expo/src/preset/moduleMocks/expoModules.js` (lines 116–133, 998–1009, 1703–1717) confirms:
- `jest-expo` **auto-mocks only top-level functions** on `ExpoAudio` (`getRecordingPermissionsAsync`, `requestRecordingPermissionsAsync`, `setAudioModeAsync`, `setIsAudioActiveAsync`, `preload`, etc.) and top-level methods/constants on `FileSystem` (`cacheDirectory`, `documentDirectory`, `info`, etc.).
- `jest-expo` does **NOT** mock native `SharedObject` classes (`AudioRecorder`, `AudioPlayer`, `File`, `Directory`). Calling `useAudioRecorder` or `new File(uri)` in Jest without mocking will fail ([Expo Unit Testing](https://docs.expo.dev/develop/unit-testing/)).

**Recommended testability seam for Issue #49:**
1. Wrap `expo-audio` + `expo-file-system` behind a small dedicated hook/service module (e.g., `src/features/voice/voiceRecorder.ts`) that exposes a clean interface (`requestPermission`, `start`, `stop`, `cancel`, `deleteTempFile`, reactive `{ isRecording, durationMillis, meteringDb }`).
2. Add focused module mocks (`jest.mock('expo-audio', ...)` and `jest.mock('expo-file-system', ...)`) for unit tests of the adapter itself, and inject fake recorder controllers (with `jest.useFakeTimers()`) for UI/state-machine tests covering permission denial, live waveform bar updates, 30-second auto-stop, cancel cleanup, and upload error recovery.

---

## 2. Google GenAI Python SDK (`google-genai`) + FastAPI Backend

### 2.1 Confirmed Backend Workspace Baseline
From `services/carenta-api/pyproject.toml`:
- `requires-python = ">=3.12,<3.13"`
- Runtime deps: `fastapi>=0.115,<1`, `pydantic>=2,<3`, `pyjwt[crypto]>=2.10,<3`, `uvicorn>=0.34,<1`.
- Dev deps: `httpx>=0.28,<1`, `pytest>=8,<10`, `ruff>=0.17.6,<0.18`.
- **Packages to add to `pyproject.toml`:** `google-genai` (and optionally `google-genai[aiohttp]` if deterministic total-deadline async timeout semantics via `aiohttp` are desired — see §2.5) and `python-multipart`.

### 2.2 Inline Audio (`types.Part.from_bytes`) vs Files API & Supported MIME Types
From the official Gemini API Audio Understanding guide ([Gemini Audio Understanding](https://ai.google.dev/gemini-api/docs/audio)):

- **Inline vs Files API size limit:**
  - **Inline (`types.Part.from_bytes`):** Maximum **20 MB total request size** (prompt + system instructions + schema + inline bytes).
  - **Files API (`client.files.upload`):** Required when the total request exceeds 20 MB or when reusing the same audio file across multiple calls.
  - **Token rate:** **32 tokens per second** of audio (1,920 tokens/minute → **960 tokens for a 30-second clip**).
  - **Decision for Issue #49:** Always use inline `types.Part.from_bytes(data=audio_bytes, mime_type=normalized_mime)` for CARENTA's ≤30 s voice clips (~0.5 MB), and enforce a conservative server-side max upload size (e.g., **5 MB** or **10 MB**, returning HTTP `413`).

- **Supported audio MIME types:**
  - Official Gemini API supported audio types include: `audio/wav`, `audio/mp3` (`audio/mpeg`), `audio/aac`, `audio/m4a`, `audio/mp4`, `audio/aiff`, `audio/ogg`, `audio/flac`, `audio/webm`, `audio/opus`, `audio/l16`, `audio/alaw`, and `audio/mulaw` ([Gemini Audio Understanding](https://ai.google.dev/gemini-api/docs/audio)).
  - **Critical `.m4a` MIME gotcha:** Mobile OSes and multipart helpers frequently tag `.m4a` uploads as **`audio/x-m4a`** (non-standard). Passing `audio/x-m4a` directly to Gemini has triggered API validation/400/500 errors ([Gemini Audio Understanding](https://ai.google.dev/gemini-api/docs/audio)).
  - **Backend normalization rule:** Maintain an explicit allowlist of accepted audio MIME types and normalize aliases before building `Part.from_bytes`:
    - `audio/x-m4a` → `audio/m4a`
    - `audio/x-aac` → `audio/aac`
    - `audio/m4a`, `audio/mp4`, `audio/aac`, `audio/wav`, `audio/mpeg`, `audio/mp3`, `audio/ogg`, `audio/webm`, `audio/flac` → pass through (strip `;codecs=...` parameters if present).
    - Reject all other content types with HTTP `415 Unsupported Media Type`.

### 2.3 Current Supported Gemini Flash / Flash-Lite Model IDs (Verified)
Verified against official Gemini API Models and Deprecation docs ([Gemini Models](https://ai.google.dev/gemini-api/docs/models), [Gemini Deprecations](https://ai.google.dev/gemini-api/docs/deprecations)):

| Model ID | Lifecycle Status | Audio Input | Structured Output (`response_schema`) | Recommendation for Issue #49 |
| :--- | :--- | :---: | :---: | :--- |
| **`gemini-3.5-flash-lite`** | **Stable (GA)** | Yes | Yes | **Recommended default** — lowest latency & cost, stable GA, matches CARENTA plan |
| **`gemini-3.8-flash`** | **Stable (GA)** | Yes | Yes | Higher-accuracy fallback if multilingual Vietnamese/English edge cases need stronger reasoning |
| **`gemini-3.1-flash-lite`** | Preview / earlier 3.x | Yes | Yes | Avoid for new production defaults; superseded by `gemini-3.5-flash-lite` |
| **`gemini-2.5-flash-lite`** | Legacy / Transitioning | Yes | Yes | Avoid — Google recommends migrating to `gemini-3.5-flash-lite` |
| **`gemini-2.5-flash`** | Older 2.5 generation | Yes | Yes | Avoid for new defaults; superseded by Gemini 3.x Flash |

### 2.4 Structured Outputs with Pydantic (`response_schema`) & Semantic Validation
From official Gemini Structured Output documentation and `google-genai` SDK ([Gemini Structured Output](https://ai.google.dev/gemini-api/docs/structured-output), [python-genai](https://googleapis.github.io/python-genai/)):

- Pass a Pydantic `BaseModel` directly via `types.GenerateContentConfig(response_mime_type="application/json", response_schema=VoiceTransactionDraft)` (or raw JSON Schema via `response_json_schema`).
- Use `Field(description="...")` on every field — Gemini uses field descriptions heavily to disambiguate extraction semantics ([Gemini Structured Output](https://ai.google.dev/gemini-api/docs/structured-output)).
- `google-genai` exposes `response.parsed` (deserialized Pydantic instance) as well as raw `response.text` ([python-genai](https://github.com/googleapis/python-genai)).
- **Semantic validation requirements (official guidance):**
  - Constrained decoding guarantees **syntactic JSON compliance and schema shape**, **NOT** semantic accuracy or domain invariants ([Gemini Structured Output](https://ai.google.dev/gemini-api/docs/structured-output)).
  - Some granular JSON Schema constraints (`minLength`, `maxLength`, `minProperties`, regex `pattern` / custom formats) may be ignored or stripped by constrained decoding ([Gemini Structured Output](https://ai.google.dev/gemini-api/docs/structured-output)).
  - **Application-layer verification required in CARENTA:**
    1. Check `response.candidates` / `finish_reason` and verify `response.text` is non-empty (safety blocks or `MAX_TOKENS` can yield `response.parsed is None`).
    2. Re-validate with Pydantic (`VoiceTransactionDraft.model_validate_json(response.text)`) so custom `@field_validator` / `@model_validator` rules run (e.g., positive amount or explicit `null` when unspoken, valid ISO-8601 date, category restricted to CARENTA's known categories, non-hallucinated currency).
    3. Design the schema to allow explicit uncertainty / unparseable audio (e.g., `transcript: str`, `is_transaction: bool`, nullable `amount` / `category` / `note` / `date`, or `warnings: list[str]`) so silence or background noise returns a clean user-editable/recoverable response instead of hallucinated numbers.

### 2.5 Timeout & Retry Behavior in `google-genai`
From `googleapis/python-genai` SDK documentation and issue tracker ([python-genai](https://github.com/googleapis/python-genai), [python-genai API reference](https://googleapis.github.io/python-genai/)):

- **Timeout unit is MILLISECONDS (`int`):**
  ```python
  client = genai.Client(
      api_key=settings.gemini_api_key,
      http_options=types.HttpOptions(
          timeout=15_000,  # 15 seconds (MILLISECONDS, not seconds!)
          retry_options=types.HttpRetryOptions(
              attempts=2,
              initial_delay=0.5,
              max_delay=3.0,
              exp_base=2.0,
              jitter=0.5,
              http_status_codes=[408, 429, 500, 502, 503, 504],
          ),
      ),
  )
  ```
- **Default retry behavior:** `HttpRetryOptions` defaults to **`attempts=5`**, `exp_base=2`, `max_delay=60` s, `jitter=1`, retrying `[408, 429, 500, 502, 503, 504]`. Left unconfigured, a transient 503/429 can stall a mobile request for over a minute — always cap `attempts` and `max_delay` for synchronous UX endpoints.
- **Async transport timeout nuance (`aiohttp` vs `httpx`):**
  - With `aiohttp` (`google-genai[aiohttp]`), `HttpOptions.timeout` maps to `aiohttp.ClientTimeout(total=...)` (a strict total request-lifetime deadline).
  - With `httpx` (default when `aiohttp` is not installed), scalar timeouts map to per-phase connect/read/write limits.
  - Because `aiohttp` can also perform low-level reconnect retries on `ServerDisconnectedError`, wrapping the `await client.aio.models.generate_content(...)` call in `asyncio.timeout(20.0)` at the FastAPI service boundary guarantees a hard upper bound regardless of transport patch behavior.

### 2.6 FastAPI Multipart Upload & Async/Sync Handling
From official FastAPI documentation ([Request Files](https://fastapi.tiangolo.com/tutorial/request-files/), [Concurrency & `async`/`await`](https://fastapi.tiangolo.com/async/), [Lifespan Events](https://fastapi.tiangolo.com/advanced/events/)):

- **Multipart dependency:** Declaring `file: UploadFile = File(...)` requires `python-multipart` in `pyproject.toml`; without it, FastAPI raises `RuntimeError` at startup.
- **Reading `UploadFile` safely in `async def`:** `UploadFile` wraps a `SpooledTemporaryFile`. Calling `await file.read()` inside `async def` is non-blocking because FastAPI offloads the underlying spooled file read to a worker threadpool. Read in bounded chunks (or check length) to enforce the max audio byte limit before loading untrusted uploads into memory, and `await file.close()` in `finally`.
- **Async Gemini calls (`client.aio`) vs Sync (`client.models`):**
  - **Never** call synchronous `client.models.generate_content(...)` inside an `async def` route — doing so blocks the single asyncio event loop for every concurrent request.
  - **Recommended pattern:** Use `async def` routes with `await client.aio.models.generate_content(...)`, initialize a single `genai.Client` during FastAPI's `lifespan` startup (or inject via a dependency override for tests!), and close it cleanly on shutdown:

```python
from contextlib import asynccontextmanager
from fastapi import FastAPI
from google import genai
from google.genai import types

@asynccontextmanager
async def lifespan(app: FastAPI):
    client = genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(
            timeout=15_000,
            retry_options=types.HttpRetryOptions(
                attempts=2,
                initial_delay=0.5,
                max_delay=3.0,
                http_status_codes=[408, 429, 500, 502, 503, 504],
            ),
        ),
    )
    app.state.genai_client = client
    try:
        yield
    finally:
        await client.aio.aclose()
        client.close()
```

- **Testability seam in FastAPI:** Inject a `VoiceParserProtocol` dependency (`Depends(get_voice_parser)`) into the router so `pytest` + `httpx` tests can override it with a deterministic fake parser (no real Gemini API key or network calls in CI), while keeping the real `GeminiVoiceParser` implementation isolated in one small adapter module.

---

## Primary Sources Referenced

1. **Expo Audio SDK Reference (`expo-audio`):** https://docs.expo.dev/versions/latest/sdk/audio/
2. **Expo FileSystem SDK Reference (`expo-file-system`):** https://docs.expo.dev/versions/latest/sdk/filesystem/
3. **Expo Unit Testing with Jest:** https://docs.expo.dev/develop/unit-testing/
4. **Expo Audio Source & Issue Tracker:** https://github.com/expo/expo/tree/main/packages/expo-audio, https://github.com/expo/expo/issues/37902, https://github.com/expo/expo/issues/38402
5. **Local Installed Primary Sources:**
   - `apps/mobile/package.json`
   - `apps/mobile/app.config.ts`
   - `apps/mobile/jest.config.js`
   - `apps/mobile/node_modules/jest-expo/src/preset/moduleMocks/expoModules.js`
   - `services/carenta-api/pyproject.toml`
6. **Gemini API — Audio Understanding:** https://ai.google.dev/gemini-api/docs/audio
7. **Gemini API — Models:** https://ai.google.dev/gemini-api/docs/models
8. **Gemini API — Deprecations:** https://ai.google.dev/gemini-api/docs/deprecations
9. **Gemini API — Structured Output:** https://ai.google.dev/gemini-api/docs/structured-output
10. **Google GenAI Python SDK (`google-genai`):** https://github.com/googleapis/python-genai & https://googleapis.github.io/python-genai/
11. **FastAPI — Request Files (`UploadFile`, `python-multipart`):** https://fastapi.tiangolo.com/tutorial/request-files/
12. **FastAPI — Concurrency (`async def` vs `def`):** https://fastapi.tiangolo.com/async/
13. **FastAPI — Lifespan Events:** https://fastapi.tiangolo.com/advanced/events/
