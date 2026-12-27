# Research: Android Notification Expense Capture (`NotificationListenerService` + Action Confirm) for CARENTA

> **Date:** 2026-12-26  
> **Scope:** Primary-source verification of (1) Android `NotificationListenerService` (`BIND_NOTIFICATION_LISTENER_SERVICE`) lifecycle, Android 13–15 restrictions, Google Play Policy risks, and Expo SDK 58 local module integration; (2) handling a `"Confirm"` notification action button without launching an Activity (native `BroadcastReceiver` + `WorkManager` vs. `expo-notifications` + `expo-task-manager`), including killed-process auth token access against CARENTA's `expo-secure-store` implementation; and (3) exact Android package IDs and payload structures for MoMo and major Vietnamese banks / e-wallets.

---

## Key Decisions / Gotchas

1. **Requires a Development Build (`expo-dev-client`), NOT Expo Go:** `NotificationListenerService`, custom `BroadcastReceiver`s, and native `AndroidManifest.xml` declarations cannot run in Expo Go. CARENTA already uses local config plugins (`./plugins/withCaptureShortcuts`, `./plugins/withRideHailQueries`) in `apps/mobile/app.config.ts` and runs on `expo@~58.0.23` / `react-native@0.88.1` — add a local Expo Module (Kotlin) via `npx create-expo-module@latest --local` paired with an Expo Config Plugin using `withAndroidManifest` ([Expo Local Modules](https://docs.expo.dev/modules/get-started/), [Expo Config Plugins](https://docs.expo.dev/config-plugins/development-and-debugging/)).
2. **`NotificationListenerService` is system-bound — do NOT declare a `foregroundServiceType` for it:** The OS binds directly via `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE` and the `android.service.notification.NotificationListenerService` intent filter. You do **not** call `startForeground()` inside the listener service itself, so Android 14/15 `foregroundServiceType` rules only apply if you separately call `startForegroundService()` ([Android NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService), [Android FGS Types](https://developer.android.com/develop/background-work/services/fgs/service-types)).
3. **Only `requestRebind()` is safe before `onListenerConnected()` / after `onListenerDisconnected()`:** Wait for `onListenerConnected()` before calling listener APIs such as `getActiveNotifications()`. If the system unbinds the listener, `NotificationListenerService.requestRebind(ComponentName)` is the only safe method to request rebinding ([Android NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService)).
4. **Sideloaded APKs hit Android 13–15 "Restricted Settings":** On Android 13+ (expanded in Android 15), apps installed outside a session-based store installer (e.g., direct APK sideloading during dev/testing) have Notification Listener access greyed out until the user attempts to enable it, opens **Settings → Apps → CARENTA → ⋮ → Allow restricted settings**, and returns to Notification Access. This cannot be bypassed programmatically ([Android Developer Docs — POST_NOTIFICATIONS](https://developer.android.com/develop/ui/views/notifications/notification-permission), [Android Restricted Settings overview via ThreatFabric](https://www.threatfabric.com/blogs/android-13-restricted-settings-update), [Android Authority — Android 15 restricted settings](https://www.androidauthority.com/android-15-restricted-settings-3460395/)).
5. **`POST_NOTIFICATIONS` (API 33+) is separate from listener access:** Reading incoming notifications requires Notification Listener access (`Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`), whereas posting CARENTA's own `"Confirm expense"` notification requires the runtime `android.permission.POST_NOTIFICATIONS` permission on Android 13+ ([Android Notification Runtime Permission](https://developer.android.com/develop/ui/views/notifications/notification-permission)).
6. **Use native `BroadcastReceiver` + `WorkManager` for the `"Confirm"` action — NOT `expo-notifications` background JS tasks:**
   - A `NotificationCompat.Action` backed by `PendingIntent.getBroadcast(...)` with `PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT` runs strictly without launching any Activity and does **not** violate Android 12+ notification trampoline restrictions as long as the receiver **never calls `startActivity()`** ([Android Notification Trampolines](https://developer.android.com/about/versions/12/behavior-changes-12#notification-trampolines)).
   - Do **not** perform network calls directly in `onReceive()` or rely on `goAsync()` (~10-second hard ceiling). Enqueue a `WorkManager` `OneTimeWorkRequest` with `Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED)` and retry/backoff ([Android Broadcasts — goAsync](https://developer.android.com/develop/background-work/background-tasks/broadcasts), [Android WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started)).
   - `expo-notifications`'s `registerTaskAsync` + `expo-task-manager` only triggers headless tasks on killed Android devices for **high-priority data-only push notifications**, not reliably for local action button taps ([Expo Notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)).
7. **SDK 58 `expo-secure-store` does NOT use `EncryptedSharedPreferences` (verified locally):** Inspection of `apps/mobile/node_modules/expo-secure-store/android/src/main/java/expo/modules/securestore/SecureStoreModule.kt` and `encryptors/AESEncryptor.kt` shows it stores JSON-encoded `AES/GCM/NoPadding` (256-bit) ciphertexts in a private `SharedPreferences` file named `"SecureStore"` with keys formatted as `"$keychainService-$key"` (default `keychainService = "key_v1"`), encrypted by an `AndroidKeyStore` key under alias `"AES/GCM/NoPadding:key_v1:keystoreUnauthenticated"` when `requireAuthentication = false`. A killed-process Kotlin `CoroutineWorker` **can** decrypt it natively without starting React Native.
8. **CARENTA's auth session is chunked across multiple `SecureStore` keys (verified locally):** `apps/mobile/src/auth/storage.ts` writes `carenta.auth.session.v2.manifest` + `carenta.auth.session.v2.g{gen}.c{index}` (falling back to `carenta.auth.session.v1`) using default unauthenticated `SecureStoreOptions`. The native worker must either implement the same manifest/chunk reassembly + expiry handling or read from a single-key unauthenticated mirror (with offline pending-confirm fallback if the access token has expired).
9. **Google Play Policy risk:** `NotificationListenerService` is high-risk under Google Play's **User Data** policy. It requires explicit **core-functionality justification**, an **in-app prominent disclosure + affirmative consent** before directing the user to system settings, an updated **Privacy Policy**, and accurate **Data Safety** declarations ([Google Play User Data Policy](https://support.google.com/googleplay/android-developer/answer/10144311), [Google Play Prominent Disclosure](https://support.google.com/googleplay/android-developer/answer/11150561)). Keep all notification filtering strictly on-device by allowlisted package name, and never log/upload raw unrelated notifications (especially OTPs or chat messages).
10. **Techcombank Mobile package ID verified as `vn.com.techcombank.bb.app`:** Some older/third-party sites erroneously list `vn.com.techcombank.mobile`. Google Play directly resolves `vn.com.techcombank.bb.app` ([Google Play — Techcombank Mobile](https://play.google.com/store/apps/details?id=vn.com.techcombank.bb.app)).
11. **Vietnamese bank/MoMo notification text templates have NO public first-party spec:** None of MoMo or the target Vietnamese banks publish an official, versioned specification for their push notification copy. Treat all parsing regexes as **empirical** and collect real anonymized on-device fixtures before shipping production parsers.

---

## 1. Android `NotificationListenerService` (`BIND_NOTIFICATION_LISTENER_SERVICE`)

### 1.1 Confirmed Mobile Workspace Baseline
From `apps/mobile/package.json` and `apps/mobile/app.config.ts`:
- **Expo SDK / RN:** `expo: ~58.0.23`, `react: 19.3.0`, `react-native: 0.88.1`, `expo-router: ~58.0.30`.
- **Installed relevant packages:** `expo-notifications@~58.1.9`, `expo-secure-store@~58.0.3`.
- **Android package:** `com.carenta.app`.
- **Existing config plugin conventions (`apps/mobile/plugins/`):**
  - `withCaptureShortcuts.js` uses `withAndroidManifest`, `withStringsXml`, and `withDangerousMod` from `@expo/config-plugins` with idempotent manifest helpers exported for Jest testing.
  - `withRideHailQueries.js` uses `withAndroidManifest` with an idempotent `addRideHailQueriesToManifest` helper.

### 1.2 Manifest Declaration
A `NotificationListenerService` **must** declare `android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"`, an intent filter for `android.service.notification.NotificationListenerService`, and `android:exported` (required explicitly when targeting Android 12+ / API 31+) ([Android NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService)):

```xml
<service
    android:name=".notifications.CarentaNotificationListenerService"
    android:label="@string/notification_listener_label"
    android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
    android:exported="true">
    <intent-filter>
        <action android:name="android.service.notification.NotificationListenerService" />
    </intent-filter>
</service>
```

- `android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"` ensures only the Android system can bind to the service ([Android NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService)).
- Do **not** add `android:foregroundServiceType` to this `<service>` unless you separately call `startForeground()` (which is unnecessary for a system-bound listener).

### 1.3 Permission Flow & Enabled-State Check
- **Checking enabled state:**
  - **API 27+ (preferred):** `NotificationManager.isNotificationListenerAccessGranted(ComponentName(context, CarentaNotificationListenerService::class.java))` ([Android NotificationManager](https://developer.android.com/reference/android/app/NotificationManager#isNotificationListenerAccessGranted(android.content.ComponentName))).
  - **Compat fallback (< API 27):** `NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)` ([AndroidX NotificationManagerCompat](https://developer.android.com/reference/androidx/core/app/NotificationManagerCompat)).
- **Requesting access:** There is no runtime popup dialog. Direct the user (after CARENTA's in-app prominent disclosure and opt-in) via:
  ```kotlin
  val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
  context.startActivity(intent)
  ```
- **Outbound `"Confirm"` notification:** Independently request `android.permission.POST_NOTIFICATIONS` at runtime on Android 13+ (API 33+) so CARENTA can display the actionable confirmation notification ([Android Notification Permission](https://developer.android.com/develop/ui/views/notifications/notification-permission)).

### 1.4 Service Lifecycle
Key callbacks ([Android NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService)):
- **`onListenerConnected()`:** Called when the listener is connected and ready. Only call `getActiveNotifications()` or other listener methods after this fires.
- **`onNotificationPosted(sbn: StatusBarNotification)`:** Called when a new notification is posted. Filter immediately by `sbn.packageName` against the user-enabled bank/wallet allowlist and discard all others in memory without persisting or logging.
- **`onNotificationRemoved(sbn: StatusBarNotification)`:** Called when a notification is dismissed or updated away.
- **`onListenerDisconnected()`:** Called when the system disconnects the listener. Calling `requestRebind(ComponentName(this, javaClass))` is explicitly the **only** method safe to call before `onListenerConnected()` or after `onListenerDisconnected()`.

### 1.5 Android 13 / 14 / 15 Background & OEM Behavior
- **Restricted Settings (Android 13–15 sideloading):** Sideloaded APKs (browser, file manager, messaging) are blocked from enabling Notification Listener access until manually unlocked via **Settings → Apps → [App] → ⋮ → Allow restricted settings** ([ThreatFabric](https://www.threatfabric.com/blogs/android-13-restricted-settings-update), [Android Authority](https://www.androidauthority.com/android-15-restricted-settings-3460395/)). Installs via Google Play or session-based installers are not restricted in the same way.
- **System-bound service vs. Foreground Service:** Being bound by the system gives the service elevated process priority without calling `startForeground()`. However, if the listener spawns a separate foreground service on Android 14/15, that service **must** declare a valid `android:foregroundServiceType` and matching permission or throw `MissingForegroundServiceTypeException` / `SecurityException` ([Android FGS Types](https://developer.android.com/develop/background-work/services/fgs/service-types)).
- **Background Activity Launch restrictions:** Android 14/15 block launching an Activity from the background inside a listener or `BroadcastReceiver` without an exemption.
- **Doze & OEM Battery Optimizations:** Samsung, Xiaomi (MIUI/HyperOS), Oppo (ColorOS), Vivo, and Realme aggressively kill or unbind background services regardless of system binding. Provide a non-blocking onboarding hint to exclude CARENTA from battery optimization if the listener stops firing on OEM devices, and call `requestRebind()` when the app returns to the foreground if permission is granted but the listener is disconnected.

### 1.6 Google Play Policy Requirements & Review Risks
Under Google Play's **User Data policy** and **Prominent Disclosure and Consent Requirement** ([Google Play User Data Policy](https://support.google.com/googleplay/android-developer/answer/10144311), [Prominent Disclosure](https://support.google.com/googleplay/android-developer/answer/11150561)):
- **Core functionality:** Notification access must be tied directly to a user-visible, opt-in core feature (automatic expense draft capture from user-selected bank/e-wallet notifications).
- **Prominent in-app disclosure:** Shown **before** navigating to `Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`, clearly stating what data is read (only notifications from user-selected banking/e-wallet apps), why (extracting amount/merchant/timestamp into an expense draft requiring confirmation), and requiring affirmative action ("Agree / Continue" vs. "Not now"). Cannot be buried in Settings or a Privacy Policy link.
- **Privacy Policy & Data Safety:** Disclose notification reading and whether parsed fields are transmitted to CARENTA's backend (only upon user confirmation) in both the in-app Privacy Policy and the Play Console Data Safety form.
- **Data minimization:** Perform package-name allowlist filtering and regex parsing **strictly on-device**. Never store, log, or transmit non-matching notifications (OTPs, SMS, personal chats).

### 1.7 Expo SDK 58 Integration
- Scaffold a local Kotlin module in `apps/mobile/modules/notification-capture` using `npx create-expo-module@latest --local` ([Expo Local Modules](https://docs.expo.dev/modules/get-started/)).
- Add a config plugin (either `./modules/notification-capture/app.plugin.js` or `./plugins/withNotificationListener.js`, matching CARENTA's existing convention in `apps/mobile/plugins/`) using `withAndroidManifest` to inject the `<service>`, `<receiver>`, and `POST_NOTIFICATIONS` permission idempotently ([Expo Config Plugins](https://docs.expo.dev/config-plugins/development-and-debugging/)).
- Expose JS APIs from the module for: checking listener access, opening `Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`, checking `isListenerConnected`, enabling/disabling allowlisted package IDs (persisted in `SharedPreferences`), and reconciling any queued offline confirmations.
- **Build requirement:** Must run in a custom **development build** (`npx expo run:android` / EAS dev client) or production APK — **not** Expo Go.

---

## 2. Handling a `"Confirm"` Notification Action Button Without Launching the Activity

### 2.1 Native Android Pattern: `PendingIntent.getBroadcast(...)` → `BroadcastReceiver` → `WorkManager`
1. **Notification action:** Build a `NotificationCompat.Action` whose `PendingIntent` targets a non-exported `BroadcastReceiver` using `PendingIntent.getBroadcast(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)`.
   - `FLAG_IMMUTABLE` is mandatory on Android 12+ (API 31+) unless mutability is required (e.g., inline reply `RemoteInput`).
   - Because the receiver handles confirmation purely in the background and **never calls `startActivity()`**, it **complies with Android 12+ notification trampoline restrictions** ([Android Notification Trampolines](https://developer.android.com/about/versions/12/behavior-changes-12#notification-trampolines)).
   - Tapping the notification **body** (to edit/review instead of quick-confirming) should use `PendingIntent.getActivity(...)` directly into `MainActivity` (never through the `BroadcastReceiver`).
2. **`BroadcastReceiver.onReceive()`:**
   - Must stay fast. Even with `goAsync()`, Android enforces a **~10-second maximum** before the system considers the receiver finished and may kill the process ([Android Broadcasts](https://developer.android.com/develop/background-work/background-tasks/broadcasts)).
   - Do **not** make HTTP requests inside `onReceive()` / `goAsync()`. Instead, inside `onReceive()`:
     - Immediately cancel/update the notification to show a `"Saving…"` / `"Saved"` state (idempotent UX).
     - Enqueue a `WorkManager` `OneTimeWorkRequest` carrying the parsed draft payload and an idempotency key (e.g., derived from `sbn.key` + `postTime`).
     - Call `pendingResult.finish()` immediately if `goAsync()` was used.
3. **`WorkManager` `CoroutineWorker`:**
   - Configure constraints: `Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()` ([Android WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started)).
   - Set exponential backoff (`BackoffPolicy.EXPONENTIAL`) for transient 5xx/network failures.
   - Read auth credentials natively from `SharedPreferences("SecureStore")` + `AndroidKeyStore`, `POST` the expense transaction to CARENTA's API with an idempotency key, and update/cancel the notification on success (or post a lightweight `"Tap to retry"` / `"Sign in required"` notification on 401/permanent failure).

### 2.2 Auth Token Access When the App Process Is Killed (Verified Locally in SDK 58)
Contrary to many older blog posts, **SDK 58 `expo-secure-store` does NOT use `EncryptedSharedPreferences`**. Verified directly in `apps/mobile/node_modules/expo-secure-store/android/src/main/java/expo/modules/securestore/`:
- **`SecureStoreModule.kt`:**
  - `SharedPreferences` file name: `"SecureStore"` (`Context.MODE_PRIVATE`).
  - Entry key format: `"$keychainService-$key"` (default `keychainService = "key_v1"`).
  - Entry value: JSON string containing `scheme` (`"aes"` or legacy `"hybrid"`), `ct` (Base64 ciphertext), `iv` (Base64 IV), `tlen` (GCM tag length, `>= 96`), `usesKeystoreSuffix` (`true`), `keystoreAlias` (`keychainService`), and `requireAuthentication` (`Boolean`).
- **`AESEncryptor.kt`:**
  - Cipher: `AES/GCM/NoPadding`, 256-bit key stored in `AndroidKeyStore`.
  - Keystore alias when `requireAuthentication = false`: `"AES/GCM/NoPadding:<keychainService>:keystoreUnauthenticated"` (default: `"AES/GCM/NoPadding:key_v1:keystoreUnauthenticated"`).
  - Keystore alias when `requireAuthentication = true`: `"AES/GCM/NoPadding:<keychainService>:keystoreAuthenticated"` — **cannot** be decrypted in a killed/background worker because `AuthenticationHelper` requires a biometric prompt.
- **CARENTA's actual storage layout (`apps/mobile/src/auth/storage.ts`):**
  - Uses default unauthenticated `SecureStoreOptions` (`keychainService = "key_v1"`, `requireAuthentication = false`).
  - Splits the serialized `AuthSession` (`accessToken`, `refreshToken`, `expiresAt`, `user`) into UTF-8 chunks of `<= 1800` bytes:
    - Manifest key: `carenta.auth.session.v2.manifest` (`{ v: 2, gen, chunks }`)
    - Chunk keys: `carenta.auth.session.v2.g{gen}.c{index}`
    - Legacy fallback: `carenta.auth.session.v1`
- **Practical caveat — expired `accessToken`:** If the user hasn't opened the app recently, `session.expiresAt` may be expired when they tap `"Confirm"`. Either handle token refresh in the native `CoroutineWorker` (writing back cleanly — **risky** if it races with JS chunked `setSession` writes) or queue the confirmed draft in a local SQLite/SharedPreferences `"pending_confirms"` queue and show `"Saved offline — will sync when opened"` until the app opens and refreshes the session normally.

### 2.3 Comparison: Native `BroadcastReceiver` + `WorkManager` vs. `expo-notifications` + `expo-task-manager`

| Criterion | Native `BroadcastReceiver` + `WorkManager` | `expo-notifications` (`setNotificationCategoryAsync`) + `expo-task-manager` |
| :--- | :--- | :--- |
| **No Activity launch** | Guaranteed via `PendingIntent.getBroadcast(...)` | `opensAppToForeground: false` supported in category options ([Expo Notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)) |
| **App backgrounded** | Works reliably; native only, zero JS startup cost | Works if listener/task is registered at global scope |
| **App killed / terminated** | **Works reliably**; OS delivers broadcast, `WorkManager` survives process death and reboots | **Unreliable for local action taps**; Expo docs state killed-state background tasks require **headless background (high-priority data-only) push notifications** ([Expo Notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)) |
| **Offline retry / backoff** | Built into `WorkManager` (`NetworkType.CONNECTED`, exponential backoff) | Must be built manually; JS process can be killed mid-request |
| **Auth token access** | Reads `SharedPreferences("SecureStore")` + `AndroidKeyStore` directly (`requireAuthentication: false`) | Can call `SecureStore.getItemAsync` only if JS runtime successfully spins up |
| **Android 12+ trampoline safety** | Safe as long as receiver never calls `startActivity()` | Handled internally by `expo-notifications`, but less control over custom worker handoff |
| **Implementation effort** | Higher (Kotlin module + Config Plugin) | Lower (JS only), but **already needs a Kotlin module for `NotificationListenerService` anyway** |

### 2.4 Concrete Architectural Recommendation
Since CARENTA **already requires a custom Kotlin local Expo Module** to implement `NotificationListenerService`, use **native `BroadcastReceiver` + `WorkManager` (`CoroutineWorker`)** for the `"Confirm"` action as well:
- Zero React Native / Hermes cold-start overhead on every tap.
- Guaranteed delivery and retry when the app is killed or offline.
- Reuses CARENTA's existing idempotent confirmation semantics (pass an idempotency key so duplicate taps or retries never double-record an expense).
- Avoids the killed-process `expo-notifications` / `expo-task-manager` limitation altogether.

---

## 3. MoMo & Target Vietnamese Bank Package IDs and Payload Formats

### 3.1 Verified Android Package IDs (Google Play Store)
All package IDs below were verified against Google Play Store listings (or flagged where noted):

| App / Institution | Android Package ID | Google Play Listing / Reference |
| :--- | :--- | :--- |
| **MoMo** | `com.mservice.momotransfer` | [Google Play — MoMo](https://play.google.com/store/apps/details?id=com.mservice.momotransfer) |
| **Vietcombank (VCB Digibank)** | `com.VCB` | [Google Play — VCB Digibank](https://play.google.com/store/apps/details?id=com.VCB) |
| **Techcombank Mobile** | `vn.com.techcombank.bb.app` | [Google Play — Techcombank Mobile](https://play.google.com/store/apps/details?id=vn.com.techcombank.bb.app) *(do NOT confuse with legacy/erroneous `vn.com.techcombank.mobile` references)* |
| **MB Bank** | `com.mbmobile` | [Google Play — MB Bank](https://play.google.com/store/apps/details?id=com.mbmobile) |
| **BIDV SmartBanking** | `com.vnpay.bidv` | [Google Play — BIDV SmartBanking](https://play.google.com/store/apps/details?id=com.vnpay.bidv) |
| **VPBank NEO** | `com.vnpay.vpbankonline` | [Google Play — VPBank NEO](https://play.google.com/store/apps/details?id=com.vnpay.vpbankonline) |
| **ACB ONE** | `mobile.acb.com.vn` | [Google Play — ACB ONE](https://play.google.com/store/apps/details?id=mobile.acb.com.vn) |
| **VietinBank iPay** | `com.vietinbank.ipay` | [Google Play — VietinBank iPay](https://play.google.com/store/apps/details?id=com.vietinbank.ipay) |
| **TPBank Mobile** | `com.tpb.mb.gprsandroid` | [Google Play — TPBank Mobile](https://play.google.com/store/apps/details?id=com.tpb.mb.gprsandroid) |
| **Sacombank Pay** | `com.sacombank.ewallet` | [Google Play — Sacombank Pay](https://play.google.com/store/apps/details?id=com.sacombank.ewallet) |
| **Timo (by BVBank)** | `io.lifestyle.plus` | [Google Play — Timo Digital Bank](https://play.google.com/store/apps/details?id=io.lifestyle.plus) |
| **Cake by VPBank** | `xyz.be.cake` | [Google Play — Cake by VPBank](https://play.google.com/store/apps/details?id=xyz.be.cake) |
| **ZaloPay** | `vn.com.vng.zalopay` | [Google Play — ZaloPay](https://play.google.com/store/apps/details?id=vn.com.vng.zalopay) |

> **Verification note:** Bank apps occasionally ship new package IDs during major platform migrations (e.g., corporate vs. retail apps such as `ACB ONE Biz`). Treat the table above as the canonical retail consumer set, and verify installed package IDs via `adb shell pm list packages` on test devices when adding parser profiles.

### 3.2 Android `StatusBarNotification` & `Notification.extras` Fields
Inside `onNotificationPosted(sbn: StatusBarNotification)` ([Android StatusBarNotification](https://developer.android.com/reference/android/service/notification/StatusBarNotification), [Android Notification](https://developer.android.com/reference/android/app/Notification)):
- **Metadata on `StatusBarNotification`:**
  - `sbn.packageName`: Source app package ID (use for allowlist filtering).
  - `sbn.key`: Unique notification instance key (useful for deduplication).
  - `sbn.id` / `sbn.tag`: App-scoped notification ID and optional tag.
  - `sbn.postTime`: Timestamp in epoch milliseconds when the notification was posted.
- **Content on `sbn.notification.extras` (`Bundle`):**
  - `Notification.EXTRA_TITLE` (`"android.title"`): Primary title line (`CharSequence?`).
  - `Notification.EXTRA_TEXT` (`"android.text"`): Collapsed body text (`CharSequence?`).
  - `Notification.EXTRA_BIG_TEXT` (`"android.bigText"`): Expanded body text when `BigTextStyle` is used (`CharSequence?`) — **prefer `EXTRA_BIG_TEXT` over `EXTRA_TEXT`** when non-blank so truncated amounts/descriptions aren't lost.
  - `Notification.EXTRA_SUB_TEXT` (`"android.subText"`): Optional third/header line (`CharSequence?`).
- **Null safety:** Always read with `extras.getCharSequence(...)?.toString()` (not `getString(...)`) because Android notifications may contain styled `Spannable` text, and guard against `null` extras.

### 3.3 Vietnamese Bank & MoMo Notification Text Structure (Empirical — Requires On-Device Verification)
- **Verified primary-source fact:** MoMo's public help documentation confirms it sends push notifications for balance changes (including transaction direction and amount) and allows filtering non-transactional promotional alerts in app settings ([MoMo Support](https://www.momo.vn/hoi-dap)), **but neither MoMo nor the Vietnamese banks listed above publish a formal, stable, versioned specification of their push notification copy or `extras` layout.**
- **Empirical pattern to design parsers around (MUST be validated on real devices):**
  - **Direction / sign:** Typically indicated by leading `+` / `-`, or Vietnamese verbs such as `"nhận được"` / `"cộng"` (income) vs. `"thanh toán"` / `"trừ"` / `"chuyển tiền"` / `"giao dịch"` (expense).
  - **Amount & currency:** Typically integer VND formatted with `.` or `,` thousand separators (e.g., `50.000đ`, `50,000 VND`, `50.000 VND`, `1.250.000đ`).
  - **Merchant / memo / description:** Free-form suffix (`Nội dung`, `ND`, merchant name, or transfer remark) that frequently varies by channel (VietQR, POS, P2P, bill pay).
  - **Balance after transaction (if present):** Often labeled `SD` / `Số dư` / `Số dư hiện tại` — must be disambiguated from the transaction amount so regexes never capture the balance as the expense amount.
  - **Noise filtering:** Promotional alerts, login alerts, and OTP notifications come from the **same package name** as balance-change alerts; parsers must reject notifications lacking a clear transaction sign/verb + amount.

### 3.4 Recommended Verification Plan Before Parser Implementation
1. Capture real, anonymized `StatusBarNotification` dumps (`packageName`, `title`, `text`, `bigText`, `subText`, `postTime`) on Android 13/14/15 devices for each target bank/wallet that teammates actively use (at minimum: MoMo, Vietcombank, Techcombank, MB Bank, plus any others in scope).
2. Store sanitized fixture strings as Jest/JUnit test cases (stripping real account numbers, balances, names, and OTPs).
3. Test parser precision on both **positive** (expense debit, income credit) and **negative** (promo banner, OTP, login alert, card statement reminder) notifications to prevent false-positive `"Confirm"` prompts.
