# Research: HCMC Ride-Hail Fares & Mobile Deep-Link Schemes

> **Date:** 2026-12-06  
> **Scope:** Primary-source verification of (1) HCMC public fare tables for **GrabBike**, **BeBike**, and **Xanh SM Bike** (plus 4-wheel car tiers) against Gemini PDF claims, and (2) official Android/iOS deep-link URL schemes, Universal Links, Google Maps directions URLs, store fallbacks, and Expo `app.config.ts` / `Linking` requirements.

---

## Key Decisions / Gotchas

1. **Gemini PDF Fare Claims — Audit Summary (Confirmed / Contradicted / Unverified):**
   - **GrabBike (`2km 13,500 + 4,300/km + 350/min`):**
     - **Contradicted (Base Fare):** In **TP.HCM**, GrabBike's minimum fare for the first **2 km** is **12,500 VND**, not `13,500 VND` (`13,500 VND` is the Hanoi / certain other provinces tariff).
     - **Confirmed (Per-km & Per-min):** **4,300 VND/km** (from km 3 onward) and **350 VND/min** (travel-time fee after the first 2 km) are confirmed.
     - **Omitted in PDF (Critical):** Grab charges a **Platform Fee (`Phí nền tảng`)** on top of transport fares: **1,000 VND** (`≤ 2 km`), **2,000 VND** (`> 2–6 km`), and **3,000 VND** (`> 6 km`) from **2026-11-10 to 2027-02-25**, switching to **7%** of transport fare + surcharges from **2027-02-26** onward ([Grab VN](https://www.grab.com/vn/)).
   - **BeBike (`2km 12,500 + 4,300/km + 300/min`):**
     - **Contradicted (Base Fare & Per-km):** Official Be Group HCMC public tariff (effective **2023-07-01**) is **13,817 VND** for the first **2 km / 7 minutes** (VAT & app-use fee included) and **4,633 VND/km** from km 3 onward ([Be Group](https://be.com.vn/)).
     - **Unverified (Per-min):** `300 VND/min` is **not** confirmed on Be's public HCMC fare summary; public docs state the base fare covers the first 2 km / 7 minutes with `4,633 VND/km` thereafter.
     - **Omitted in PDF:** **10,000 VND** night surcharge (`22:00–06:00`) and **5,000 VND** destination-change / extra-stop fees ([Be Group](https://be.com.vn/)).
   - **Xanh SM Bike (`2km 13,800 + 4,800/km + 0/min`):**
     - **Partially Confirmed / Tier-Dependent (Base & Per-km):** `13,800 VND` (first 2 km) + `4,800 VND/km` (km 3+) matches Xanh SM Bike's widely cited launch/standard tariff, while official `greensm.com` / `xanhsm.com` pages also list **13,200 VND + 4,200 VND/km** (standard Green SM Bike) and **13,400 VND + 5,100 VND/km** (**Xanh SM Bike Premium** / VinFast Feliz S in TP.HCM) ([Xanh SM](https://www.xanhsm.com/), [Green SM](https://www.greensm.com/)).
     - **Contradicted (Per-min):** `0/min` is **contradicted** — official `greensm.com` fare tables specify a travel-time fee of **275 VND/min** for **Green SM Bike** and **290 VND/min** for **Green SM Bike Plus** ([Green SM](https://www.greensm.com/)).
     - **Omitted in PDF:** Night surcharge (**10,000–20,000 VND/trip** depending on city/window from ~22:00), holiday/Tet surcharge (**5,000 VND/trip**), and extra-stop/destination-change fee (**5,000 VND**) ([Green SM](https://www.greensm.com/)).
2. **Do NOT hardcode deep-link `pickup`/`dropoff` lat/lng parameters for Grab, Be, or Xanh SM:**
   - **Unverified / Unsupported:** Neither **Grab**, **Be**, nor **Xanh SM** publicly documents custom URI scheme (`grab://`, `be://`, `xanhsm://`) or Universal Link parameters for pre-filling pickup/dropoff coordinates (`lat`/`lng`) for third-party apps. Relying on reverse-engineered internal schemes breaks silently across app updates.
   - **Recommended UX:** Open the ride-hail app as a launcher (`grab://`, `be://`, `xanhsm://` or their HTTPS Universal Links) with App Store / Google Play fallbacks, and use **Google Maps Directions URLs** (`https://www.google.com/maps/dir/?api=1&origin=...&destination=...&travelmode=two-wheeler`) for exact coordinate routing ([Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)).
3. **Expo `Linking.canOpenURL` requires native manifest declarations (Dev Build only):**
   - `apps/mobile/app.config.ts` currently defines `scheme: 'carenta'` and `android.package: 'com.carenta.app'`, with **no** `ios.infoPlist.LSApplicationQueriesSchemes` and **no** Android `<queries>` config plugin.
   - Calling `Linking.canOpenURL('grab://')` on iOS returns `false` without `LSApplicationQueriesSchemes`, and fails on Android 11+ (API 30+) without `<queries>` in `AndroidManifest.xml`. These require a **Development Build** (`expo-dev-client` / EAS Build) — they will **not** work in Expo Go ([Expo Linking](https://docs.expo.dev/guides/linking/)).

---

## 1. HCMC Public Fare Tables (2-Wheel & 4-Wheel)

### 1.1 Gemini PDF vs. Primary-Source Comparison (2-Wheel)

| Provider & Tier | Gemini PDF Claim | Verified HCMC Public Tariff | Status vs. PDF |
| :--- | :--- | :--- | :--- |
| **GrabBike** | `2 km: 13,500` + `4,300/km` + `350/min` | **2 km:** `12,500 VND`<br>**Km 3+:** `4,300 VND/km`<br>**Time (after 2 km):** `350 VND/min`<br>**Platform fee:** `1k / 2k / 3k VND` (2026-11-10–2027-02-25) → `7%` (from 2027-02-26) | **Base Contradicted** (`13,500` is Hanoi/other provinces); **Per-km & Per-min Confirmed**; **Platform fee omitted** |
| **BeBike** | `2 km: 12,500` + `4,300/km` + `300/min` | **2 km / 7 min:** `13,817 VND`<br>**Km 3+:** `4,633 VND/km`<br>**Time:** Not publicly listed separately<br>**Night (22:00–06:00):** `+10,000 VND` | **Base & Per-km Contradicted**; **Per-min Unverified**; **Night surcharge omitted** |
| **Xanh SM Bike** | `2 km: 13,800` + `4,800/km` + `0/min` | **Standard:** `13,800 VND` (2 km) + `4,800 VND/km` (launch/ref) or `13,200 VND` + `4,200 VND/km` (`greensm.com`)<br>**Premium (Feliz S):** `13,400 VND` (2 km) + `5,100 VND/km`<br>**Time:** `275 VND/min` (Bike) / `290 VND/min` (Bike Plus) | **Base/Per-km Tier-Dependent**; **Per-min (`0/min`) Contradicted** (`275–290 VND/min` on `greensm.com`) |

### 1.2 Detailed 2-Wheel Fare Breakdown (TP.HCM)

| Parameter | GrabBike ([Grab VN](https://www.grab.com/vn/bike)) | BeBike ([Be Group](https://be.com.vn/)) | Xanh SM Bike / Green SM Bike ([Xanh SM](https://www.xanhsm.com/), [Green SM](https://www.greensm.com/)) |
| :--- | :--- | :--- | :--- |
| **Base Distance (`base_km`)** | First `2 km` | First `2 km` (or `7 min`) | First `2 km` |
| **Base Fare (VAT incl.)** | **12,500 VND** (TP.HCM) | **13,817 VND** (incl. VAT & app-use fee) | **13,800 VND** (std ref) / **13,200 VND** (`greensm.com`) / **13,400 VND** (Bike Premium) |
| **Per-km Rate (km 3+)** | **4,300 VND/km** | **4,633 VND/km** | **4,800 VND/km** (std ref) / **4,200 VND/km** (`greensm.com`) / **5,100 VND/km** (Bike Premium) |
| **Per-minute Rate** | **350 VND/min** (after first 2 km) | Unverified / not itemized publicly | **275 VND/min** (Bike) / **290 VND/min** (Bike Plus) |
| **Platform / Booking Fee** | **2026-11-10 to 2027-02-25:** `1,000 VND` (≤2 km), `2,000 VND` (>2–6 km), `3,000 VND` (>6 km)<br>**From 2027-02-26:** `7%` of transport fare + surcharges (VAT incl.) | Included in base/displayed fare ("đã bao gồm phí sử dụng ứng dụng") | Not separately itemized on public bike fare cards |
| **Night Surcharge** | Applied in late-night windows (typically `22:00` or `23:00`–`06:00`, from `10,000 VND`+ depending on service/period; shown upfront in-app) | **10,000 VND/trip** (`22:00–06:00`) | **10,000–20,000 VND/trip** (~`22:00`–morning, varies by city & window) |
| **Peak / Weather / Other Surcharges** | Dynamic surge pricing during peak hours & bad weather; **waiting > 5 min** surcharge; tolls/parking paid by passenger | Dynamic supply-demand pricing; **5,000 VND** destination-change or per extra stop; tolls/ferry/parking | Dynamic peak/demand pricing; **5,000 VND** Lunar New Year/Holiday surcharge; **5,000 VND** destination-change/extra stop |
| **Effective Date** | Platform fee tiers: **2026-11-10** (7% from **2027-02-26**); base TP.HCM table ongoing | **2023-07-01** (ongoing public schedule) | Ongoing (Bike Premium & `greensm.com` current schedules) |

### 1.3 Optional 4-Wheel Car Tiers (TP.HCM Reference)

- **GrabCar ([Grab VN](https://www.grab.com/vn/)):**
  - **GrabCar 4-seater:** `28,473 VND` (first 2 km), `~9,818 VND/km` thereafter.
  - **GrabCar 6/7-seater:** `33,382 VND` (first 2 km), `~12,764 VND/km` thereafter.
  - **GrabCar Plus:** `33,578 VND` (first 2 km), `~12,371 VND/km` thereafter.
- **beCar ([Be Group](https://be.com.vn/)):**
  - **beCar 4-seater:** `31,501 VND` (first 2 km), `11,805 VND/km` (>2–12 km), `10,779 VND/km` (>12 km).
  - **beCar 7-seater:** `37,239 VND` (first 2 km), `~14,372 VND/km` (>2–12 km), `~13,346 VND/km` (>12 km).
- **Xanh SM Car / Luxury ([Xanh SM](https://www.xanhsm.com/)):**
  - **Xanh SM Car (VF 5 Plus / VF e34):** `30,500 VND` (first 2 km), `16,000 VND/km` (km 3–12), `15,500 VND/km` (km 13–25), `14,000 VND/km` (km 26+).
  - **Xanh SM Luxury (VF 8):** `~21,000 VND` (first km), `~19,500 VND/km` thereafter.

---

## 2. Mobile Deep-Link Schemes, Universal Links & Store Fallbacks

### 2.1 App Deep-Link & Store Identifier Matrix

| App | Custom URI Scheme | Universal / Web Link | Lat/Lng Booking Params Public? | Android Package & Google Play URL | iOS App Store URL |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Grab** | `grab://` (e.g. `grab://open`) | `https://grab.com/` / `https://link.grab.com/` | **No** (private / Partner SDK only) | `com.grabtaxi.passenger`<br>[Google Play](https://play.google.com/store/apps/details?id=com.grabtaxi.passenger) | [App Store (`id647268330`)](https://apps.apple.com/app/id647268330) |
| **Be** | `be://`, `begroup://` | `https://be.com.vn/` / `https://by.com.vn/` | **No** (private / partner dynamic links only) | `xyz.be.customer`<br>[Google Play](https://play.google.com/store/apps/details?id=xyz.be.customer) | [App Store (`id1438996600`)](https://apps.apple.com/app/id1438996600) |
| **Xanh SM** | `xanhsm://` | `https://greensm.com/` / `https://www.xanhsm.com/` | **No** (private / B2B integration only) | `com.gsm.customer`<br>[Google Play](https://play.google.com/store/apps/details?id=com.gsm.customer) | [App Store (`id6444385703`)](https://apps.apple.com/app/id6444385703) |

> **Important:** Unlike Uber's legacy documented `uber://?action=setPickup&pickup[latitude]=...` scheme, Grab, Be, and Xanh SM do **not** publish public query parameters to pre-populate pickup/dropoff `lat`/`lng`. Treating custom schemes strictly as **app launchers** (with store fallback) avoids broken bookings when internal routes change.

### 2.2 Google Maps Directions URL (Cross-Platform Route Handoff)

Google's official **Maps URLs** specification ([Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)) works across iOS, Android, and Web without an API key:

```text
https://www.google.com/maps/dir/?api=1&origin=10.762622,106.660172&destination=10.776889,106.700806&travelmode=two-wheeler
```

- **`api=1`** *(required)*: Mandates the cross-platform Maps URLs v1 format.
- **`destination`** *(required for directions)*: URL-encoded place name, address, or `lat,lng`.
- **`origin`** *(optional)*: `lat,lng` or address; defaults to device current location if omitted.
- **`travelmode`** *(optional)*: `driving` (default), `walking`, `bicycling`, `transit`, or **`two-wheeler`** (motorcycles/scooters where supported, ideal for HCMC motorbike fare estimation).
- **`dir_action=navigate`** *(optional)*: Launches turn-by-turn navigation directly.

---

## 3. Expo `Linking` & `app.config.ts` Requirements (iOS & Android)

### 3.1 iOS (`LSApplicationQueriesSchemes`)
On iOS, `Linking.canOpenURL('grab://')` **always returns `false`** unless the scheme is whitelisted in `Info.plist` under `LSApplicationQueriesSchemes` ([Expo Linking](https://docs.expo.dev/guides/linking/)). Add to `apps/mobile/app.config.ts`:

```ts
ios: {
  infoPlist: {
    LSApplicationQueriesSchemes: ['grab', 'be', 'begroup', 'xanhsm'],
  },
},
```

### 3.2 Android 11+ (`<queries>` in `AndroidManifest.xml`)
Starting with Android 11 (API level 30), Package Visibility Filtering blocks `Linking.canOpenURL()` from seeing third-party apps unless declared inside `<queries>` in `AndroidManifest.xml` ([Android Package Visibility](https://developer.android.com/training/package-visibility), [Expo Linking](https://docs.expo.dev/guides/linking/)). In Expo, inject `<queries>` via a local config plugin using `withAndroidManifest` (declaring either `<intent>` for `grab`/`be`/`begroup`/`xanhsm` schemes or `<package>` for `com.grabtaxi.passenger`, `xyz.be.customer`, `com.gsm.customer`).

### 3.3 Runtime Pattern & Dev Build Requirement
1. **Development Build required:** `LSApplicationQueriesSchemes` and Android `<queries>` modify native manifests and **do not take effect in Expo Go**; test with `npx expo run:ios` / `npx expo run:android` or EAS Build ([Expo Linking](https://docs.expo.dev/guides/linking/)).
2. **Safe launcher with store fallback:**

```ts
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

export async function openRideHailApp(
  schemeUrl: string,
  iosStoreUrl: string,
  androidStoreUrl: string,
): Promise<void> {
  const canOpen = await Linking.canOpenURL(schemeUrl);
  if (canOpen) {
    await Linking.openURL(schemeUrl);
    return;
  }
  await Linking.openURL(Platform.OS === 'ios' ? iosStoreUrl : androidStoreUrl);
}
```
