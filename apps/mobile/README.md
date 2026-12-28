# CARENTA mobile placeholder

Expo / React Native / TypeScript / Expo Router, Android-first with iOS enabled.
Simulator and physical-device verification are separate gates. This is the small
foundation approved from `docs/carenta-implementation-plan.md`, not the completed
budget application or a pixel-perfect implementation of its exported designs.

## What works

- Three tabs: **Menu**, **Thống kê**, and **Tiết kiệm**.
- Shared plus button and dismissible capture chooser with manual income/expense entry, receipt OCR, and Voice Capture.
- Menu displays the remaining daily spending allowance. Stats displays the recorded cash balance (labeled **Số dư còn lại trong tháng**) and remaining days of the current month. Calendar, transaction history, and reports display received money separately from expenses.
- Set or update the single active savings goal in the financial setup (`/onboarding`). **Đút heo** adds a virtual allocation to that goal while preserving recorded cash. The liquid level follows goal progress and respects Reduce Motion.
- On-demand API connection check on Thống kê (`ApiHealthCheck`), deep headless
  runtime (`src/runtime/carentaRuntime.ts`) with private epoch-scoped
  read-only Offline Fallback cache, unified HTTP transport and contracts
  (`src/api/transport.ts`, `src/api/contracts.ts`, `src/api/errors.ts`),
  encrypted Auth Session storage via `expo-secure-store` and Supabase gateway
  (`src/auth/`), optional Supabase sign-in gate (`SignInGate`), and Local Dev
  Mode when Supabase public env vars are unset.
- First entry and sign-out (with a server: the next sign-in) open a profile and goal page. Every field is pre-filled for testing, so **Vào ứng dụng** (or Enter) is enough. Without a server it can add four weeks of sample spending.
- **Gợi ý từ AI** on Menu comes from an on-device analysis that runs hourly while the app is open and whenever it returns to the foreground. It is an algorithm, not an LLM. Each card can be confirmed, edited, or declined.
- **Thói quen** (`/habits`) and **Chi tiêu tương lai** (`/plans`) are reachable from Thống kê. A future day in the calendar also schedules an entry. Due days are written to the ledger the next time the app is open.
- The assistant opens features at once and carries out changes to savings, limits, plans, habits, and entries from cards to confirm; several steps can be confirmed together. Clear commands and plans work without a server; free conversation and speech need one.
- The assistant bubble can be dragged and is hidden or shown in Hồ sơ → Cài đặt. Tap it to chat, hold it to speak.
- Taking money out of savings needs a reason, which is kept in the history on the savings tab.
- While the server budget is read-only, suggestions and chat cards that write money are disabled, and due plans wait until it is back.
- The piggy's water follows the phone's tilt and stays still with Reduce Motion.
- Light and dark theme. In **Expo Go** the Android navigation bar can stay white in the dark theme after a cold start, and native alerts keep Expo Go's own theme. An installed Android build (Galaxy S25+) shows the bar in the right color.
- Native system font, safe areas and scrollable content.

## Receipt OCR (issue #48)

In Expo Go, open **+ → Quét hóa đơn**, then open the camera or pick one JPEG or
PNG. Check the preview and tap **Đọc ảnh bằng AI** to send the image to Gemini
via the CARENTA API. If the original exceeds 5 MB, the app makes a temporary
JPEG and caps its longest edge at 2400 pixels before uploading. The upload still
has a 5 MB limit. A successful read opens the confirmation screen. Check the
amount, category, and date, use **Sửa nhanh** to correct anything, then tap
**Xác nhận** to save. Applied edits stay in the current draft if you close and
reopen confirmation. If the read fails, retry with the same image or choose
**Nhập thủ công**.

Issue #48 also covers a transfer screenshot that the student selects manually.
The implementation plan lists transfer screenshots as deferred, so the team
should confirm that scope before counting it in the release.

Set `GEMINI_API_KEY` in the [backend environment](../../services/carenta-api/README.md#receipt-ocr-issue-48).
The mobile app uses `EXPO_PUBLIC_API_URL` and the existing authentication setup.

Receipt/OCR capture, database queries, and
notifications remain tracked in sibling issues. No server-side secrets belong in
`apps/mobile`.

## Requirements

- Node **24.3+ within the 24.x line** is recommended; the exact supported engine
  range is in `package.json` (this scaffold was checked with Node 24.19.0).
- npm; dependencies are locked in `package-lock.json`. Do not install into the
  repository root or add a root workspace manifest for this increment.
- An Android phone with **Expo Go supporting SDK 58**. Check its supported SDK;
  installing dependencies or exporting a JS bundle does not prove device support.
  Compatible Android Expo Go builds are available through <https://expo.dev/go>.
- Both phone and development computer on the same trusted network.
- For iOS Simulator: a Mac with full Xcode, selected Xcode developer tools, an
  installed iOS Simulator runtime, and a simulator Expo Go client supporting
  SDK 58. No Apple Developer Program membership or app signing is needed for
  this simulator workflow. The iOS version on a simulated device must be
  supported by that Expo Go client.

## Install and run on Android

First start the API using [`../../services/carenta-api/README.md`](../../services/carenta-api/README.md).
Then, from the repository root:

```sh
cd apps/mobile
npm ci
```

If `apps/mobile/.env` does not exist, copy `.env.example` to `.env`. Do not
overwrite an existing `.env` or change other projects' environment files.

Edit **only** `apps/mobile/.env`: replace the example address with the computer's
LAN IPv4 address. For example, `EXPO_PUBLIC_API_URL=http://192.168.1.10:8000`.
Use the actual address, not this example, `localhost`, `127.0.0.1`, or `0.0.0.0`.
The API must bind to `0.0.0.0`; allow port 8000 through the local firewall if needed.

```sh
npm start -- --lan
```

`npm start`, `npm run android`, and `npm run ios` keep **Expo Go** as the default (`--go`).
Use `npm run start:dev-client -- --lan` only when testing native Android modules (such as Notification Capture) in an installed development build.

Scan the terminal QR code with Expo Go on Android. Tap **Kiểm tra kết nối**.
Without `.env`, the app still opens and explains that the API is unconfigured.
Stop/restart Metro after changing `.env`; if stale, use `npm start -- --clear --lan`.
Expo's tunnel option tunnels Metro, **not** your local API.

`EXPO_PUBLIC_*` values are public and bundled into the app: never put Gemini keys,
database secrets, tokens, or passwords there. Local HTTP is only for this health
check on a trusted network; future deployment must use HTTPS. Browser/Web support
and standalone APK/IPA/native-build configuration are deliberately deferred.

## Test recurring expense suggestions in Expo Go

1. Connect the phone and laptop to the same Wi-Fi and open the app from the Expo QR code.
2. Use a test account with the API configured. Record the same expense amount, category, and specific note on at least five of the last seven days, including yesterday or the day before. Use the date arrows in manual entry to record synthetic history during testing.
3. Open **Thống kê**. The suggestion card displays the amount, note, category, date, and number of matching days. Tap **Duyệt 1 chạm** to save it, **Chỉnh sửa** to open a prefilled manual entry, or **Bỏ qua** to dismiss it and pause that habit for seven days.
4. To test system delivery, turn on **Nhắc gợi ý thói quen** with today's suggestion visible and grant notification permission. The app schedules a generic local reminder for approximately 18:00 Vietnam time, or shortly after setup if it is already past 18:00. Tap the reminder to return to **Thống kê**. Android may delay delivery to conserve power.

Leave the draft pending to test the reminder before approving or dismissing. The app schedules reminders from a live draft it has loaded. Confirming, dismissing or turning off reminders cancels the pending OS notification. Notification delivery and tap behavior require a physical device check.

The device keeps one pending CARENTA habit reminder for the current account. A tap opens **Thống kê**, where the student can review or edit the draft and use **Duyệt 1 chạm** to save. Opening the notification never writes an expense, in line with the implementation plan. If secure storage cannot read the reminder preference, the app shows a retry control before it allows a preference change.

When a manual expense needs large-amount confirmation, review the amount and tap **Xác nhận lưu khoản chi lớn**. The second request keeps the original idempotency key.

## Run in the iOS Simulator on this Mac

### Manual prerequisites

1. Install full [Xcode](https://apps.apple.com/us/app/xcode/id497799835) compatible
   with this Mac; the separate Command Line Tools package is not sufficient.
2. Open Xcode and finish its first-launch setup. In **Xcode > Settings > Locations**,
   select the installed Xcode version for **Command Line Tools**.
3. In **Xcode > Settings > Components** (or **Platforms**, depending on Xcode),
   install a compatible iOS Simulator runtime. Create an iPhone simulator through
   **Window > Devices and Simulators** if none is available.
4. Check the selected tools and available simulator devices:

   ```sh
   xcode-select -p
   xcrun simctl list devices available
   ```

The developer directory should point inside the full Xcode application, not only
`/Library/Developer/CommandLineTools`; `simctl` must succeed and list an available
iPhone simulator. Do not automatically install software, change system developer
selection, upgrade macOS, enroll in paid programs, or purchase services.

See Expo's [simulator setup guide](https://docs.expo.dev/workflow/ios-simulator/).
Expo CLI can install the SDK-matching simulator Expo Go client; a simulator
download is **not** an IPA that can be installed on a physical iPhone.

### Launch and connect

Start the unchanged API using its README. From `apps/mobile/`, run:

```sh
npm run ios
```

This starts Metro and opens Expo Go in the simulator. It does **not** build a
standalone CARENTA binary. The same two tabs, capture chooser and health client
are shared with Android; no native `ios/` project or bundle identifier is needed.

An existing reachable LAN API URL also works for the simulator. If the API runs
on this same Mac, use this one-command override without overwriting `.env`:

```sh
EXPO_PUBLIC_API_URL=http://127.0.0.1:8000 npm run ios
```

Simulator loopback reaches this Mac; **a physical phone's loopback reaches the
phone itself**, not the Mac. API access from a phone instead requires a reachable
LAN/HTTPS URL. Metro's tunnel still does not tunnel the API. Stop/restart Metro
when switching the API URL; do not reuse an already-running server with stale
configuration.

If the project opens but the health check fails, verify the API is running on the
configured address/port before changing security settings. Native requests do not
need a backend CORS change. Do not disable ATS globally or add blanket cleartext
exceptions. App-config plist changes would not reconfigure an already-installed
Expo Go host.

### iOS Simulator checklist — pending until Xcode is ready

- [ ] Record the simulator device, iOS runtime and Expo Go client/SDK version.
- [ ] Launch on Thống kê; switch to Tiết kiệm and back.
- [ ] Open plus from either tab; Đóng dismisses the chooser and preserves that tab.
      iOS has no Android hardware Back button.
- [ ] Manual entry and Voice Capture open from the chooser; receipt/OCR stays
      disabled.
- [ ] Check status bar, home-indicator clearance, narrow layout, enlarged text,
      scroll reachability and accessibility labels in the simulator/Inspector.
- [ ] Without an API URL, see Chưa cấu hình API and a disabled check button.
- [ ] With a valid URL and running API, see API đã kết nối.
- [ ] Stop the API or use an unreachable local test address: observe failure or
      the five-second timeout; navigation remains usable. Restore the API URL,
      restart Metro if it changed, and verify retry succeeds.
- [ ] Confirm only the microphone permission is requested, and only after
      choosing Voice Capture; no camera or notification permission is requested.

Only after exercising this checklist may the result be labeled **iOS Simulator
verified**. Simulator success cannot establish physical-iPhone local-network
permission behavior, phone networking or VoiceOver/focus restoration. Those
remain separate pending device checks; the simulator does not implement Apple's
[local-network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy).

Before attempting a real iPhone, verify the actual SDK-58-compatible Expo Go
installation/account route using [Expo Go downloads](https://expo.dev/go) and
[Expo's current setup instructions](https://docs.expo.dev/get-started/set-up-your-environment/).
These sources have described different physical-iOS installation routes; do not
assume the App Store client supports this SDK or that enrollment/build costs are
approved. Physical-iPhone support, IPA signing, TestFlight distribution and App
Store publication are not part of this increment.

## Quick-capture deep links and Android shortcuts (issue #53)

The app registers the `carenta://` scheme and three entry points:

| Link | Opens |
|---|---|
| `carenta://capture/ocr` | receipt camera and photo picker |
| `carenta://capture/voice` | voice capture entry |
| `carenta://capture/manual` | manual entry |

Only these three kinds are accepted (`src/capture/routes.ts`). Any other kind
(`carenta://capture/anything`) or unmatched route (`app/+not-found.tsx`)
redirects to the home tab; a link or query string can never choose another screen.
`carenta://capture/manual` opens the root `ManualEntryModal` (from #45), and
`carenta://capture/voice` opens the root Voice Capture recorder (from #49).
`carenta://capture/ocr` opens the receipt camera and photo picker (#48).

**Android shortcuts & external voice hooks.** `plugins/withCaptureShortcuts.js`
adds three static launcher shortcuts (long-press the app icon) plus an
`actions.intent.OPEN_APP_FEATURE` App Actions capability (`<shortcut-fulfillment>`,
capability-level `<url-template android:value="carenta://capture{?feature}" />` with
`<parameter android:name="feature" android:key="feature" />`, and `<capability-binding>`
backed by `res/values/carenta_shortcut_arrays.xml`). Incoming `?feature=` queries route
through `app/capture/index.tsx` and `resolveCaptureFeature()` against the strict
allowlist before redirecting to `/capture/{ocr,voice,manual}` (or `/` if unknown).
Static shortcuts and App Actions declarations exist only in a development build or
an installed APK, **not in Expo Go**. They require `android.package` (`com.carenta.app`)
in `app.config.ts`. Generate and inspect the native files with
`npx expo prebuild --platform android --no-install` (`android/` is ignored by Git;
discard it and any `package.json` script changes that prebuild makes).

**Voice assistant.** While the `OPEN_APP_FEATURE` capability, `<url-template>`
parameter mapping, and shortcut bindings are generated in XML and checked by Jest,
neither the Android Studio App Actions Test Tool nor Google Assistant hand-off on
a physical Android device has been executed yet. Treat the external voice trigger as
unverified on device until tested in an installed development build.

### Test the deep links

Automated: `npm test` (route allowlist, `manual` deep-link to `ManualEntryModal`
flow and timed save check, receipt camera and voice recorder routes,
redirect of unknown kinds/paths, App Actions XML/array generation, and manifest edits).

On a device or emulator with a development build installed:

```sh
adb shell am start -a android.intent.action.VIEW -d "carenta://capture/manual"
adb shell am start -a android.intent.action.VIEW -d "carenta://capture/voice"
adb shell am start -a android.intent.action.VIEW -d "carenta://capture/unknown"   # should land on Thống kê
```

Then long-press the app icon and confirm the three shortcuts open the matching entry.

### Check the 5-second limit

Two parts, because a script cannot drive the phone:

1. **API leg (scripted).** With the API running, from the repository root:
   `python scripts/measure_capture_latency.py --base-url http://127.0.0.1:8000 --runs 20`.
   It posts synthetic transactions (note `latency-probe`) to `POST /v1/transactions`,
   prints min/median/p95/max, and exits 1 if any run exceeds 5 seconds. Run it only
   against a local development API. Verified on 2026-11-25 against local Uvicorn
   (20 runs: min `0.0149s`, median `0.0155s`, p95 `0.021s`, max `0.0429s` — PASS).
2. **Whole interaction (manual).** On a phone, start a stopwatch when you tap the
   shortcut and stop it when the saved transaction appears. Repeat at least 10 times
   and record the slowest. Automated mobile Jest timing covers `carenta://capture/manual`
   deep-link dispatch to local save (`__tests__/capture-latency.test.tsx`); physical
   device timing for OCR capture remains pending (#48).

## Checks

Run inside `apps/mobile/`:

```sh
npm run typecheck
BROWSERSLIST=defaults npm test -- --runInBand
npx expo install --check
npx expo export --platform ios --output-dir dist/ios
npx expo export --platform android --output-dir dist/android
```

The tests exercise real Expo Router navigation and React Native components. Only
network/native event boundaries are simulated. The platform regression test
evaluates the real public Expo configuration, rather than matching source text.
Exports are JavaScript bundles, **not installable APK/IPA files** or evidence of
simulator/physical-device runtime behavior.

### Physical Android checklist — still requires a person/device

- [ ] Launch through compatible Expo Go; initial tab is Thống kê.
- [ ] Switch tabs; plus opens the same chooser from each; Close and Android Back
      return to the originating tab without triggering a capture.
- [ ] Verify small-screen/enlarged-text scrolling, readable tab labels, system
      insets, and screen-reader focus after closing the modal.
- [ ] With the API running, connection check succeeds.
- [ ] Stop the API: error/timeout appears, tabs still work, and retry succeeds
      after restarting the API.
- [ ] Confirm only the microphone permission is requested, and only after
      choosing Voice Capture; no camera or notification permission is requested.

## Verification status and known limits

### iOS extension — 2026-11-08

- The new regression test first failed because Expo's resolved platforms were
  only `["android"]`; configuration now enables both Android and iOS. The full
  rerun passed all 20 tests across five suites, including this regression test.
- TypeScript checking and Expo dependency compatibility passed without changing
  dependencies or lockfiles. A preservation audit across 5,363 baseline files
  (excluding generated mobile/dependency artifacts) found only the intended
  mobile config/README changes and the new configuration test.
- The initial current full-suite run exceeded its 120-second command limit. The
  earlier baseline run also had a navigation-test timeout (18 passed, one timed out).
  Host load was measured at approximately 392 across four logical CPUs during
  concurrent verification. After exports completed, a serial Jest retry with a
  600-second outer command allowance passed in 10.5 seconds with the original
  test assertions and test timeouts unchanged. The timed-out runs themselves
  are not passing evidence.
- Both `dist/ios` and `dist/android` JavaScript/Hermes exports passed (1,159 iOS
  modules and 1,153 Android modules). These are not installable IPA/APK files or
  simulator/device runtime verification.
- A read-only fresh-context static review found no introduced blocking code
  defects; the reviewer did not rerun automated checks or validate runtime.
- **Simulator/runtime acceptance is blocked:** `xcode-select -p` currently returns
  `/Library/Developer/CommandLineTools`; `xcrun --find simctl` exits 72 because
  the utility is unavailable. Full Xcode/runtime setup remains manual. Neither
  the simulator checklist nor any physical-iPhone walkthrough has been completed.

### Original Android scaffold — historical evidence

Verified on 2026-11-05: clean `npm ci`, 19 mobile tests, TypeScript checking, Expo
dependency compatibility, and Android JS export passed. The actual TypeScript
health client also reached a real local Uvicorn process successfully; the separate
API suite has three passing tests. A read-only fresh-context review found no
blocking code defects; its reviewer did not independently rerun these checks.

Nonblocking review follow-ups: require both health fields in the OpenAPI schema,
increase selected Savings-label text contrast (current coral/white is 3.67:1), and
add late-response/body-completion cancellation tests. These remain deferred,
not silently treated as fixed or as proof of full accessibility compliance.

The physical-phone checklist is not claimed complete; no connected Android
device/ADB was available during setup.
The legacy root suite separately fails collection in `tests/test_eval.py` and
`tests/test_smoke.py` because `assistant` is missing. No old package or tests were
changed, and these scoped checks do not establish a passing full-repository suite.

The initial `npm audit` reports **25 transitive tooling findings: 24 moderate and
1 low, no high/critical**. They involve the Expo/Jest dependency chains (glob,
minimatch, deepmerge). Suggested automatic remediations include incompatible
SDK/Jest downgrades; `npm audit fix --force` was not used. Recheck before release,
review upstream fixes, and do not run tooling against untrusted paths/patterns.

## Preservation and AI assistance

The original scaffold introduced only `apps/mobile/` and `services/carenta-api/`.
The iOS extension changes only the mobile config, config test and this README.
The root manifests, ignore rules, environment, old application, labs, data,
documentation and local PDF/reference files remain untouched. Stage explicit
new paths; never stage PDFs or add PDF ignore patterns.

2026-11-04: OpenCode / GPT-6.1 Sol Pro generated the placeholder routes, reusable
components, health client, tests and setup instructions from the approved plan.
Versions were resolved with Expo's compatibility tool. Human inspection and
teammate approval remain required; no human/device checks are claimed.

The user authorized an additional disclosure entry in `docs/ai-use-log.md` before
committing/pushing the iOS extension, as a narrow exception to the preservation
requirement. Include actual AI use and verification in any future PR as well.
Running the scaffold itself creates no issue, commit, push, PR, deployment or
cloud account.

2026-11-08 iOS extension: OpenCode / GPT-6.1 Sol added two-platform configuration,
an Expo-config regression test, and simulator setup/verification instructions
under the approved simulator-first plan. No backend, legacy code, dependency
versions, system settings or native security policies are changed. Actual checks
and remaining runtime prerequisites are recorded in the verification section;
human review and canonical disclosure reconciliation remain separate gates.
