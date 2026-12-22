# Research: VietMap Maps API v4 (`autocomplete/v4`, `place/v4`, `route/v4`, Trial Limits & Transit Support)

> **Date:** 2026-12-06  
> **Scope:** Primary-source verification against `maps.vietmap.vn` official developer documentation, console registration, and pricing/rate-limit docs for Autocomplete, Place Detail, Route, Trial/Student tiers, and Public Transit support, cross-checked against claims from the Gemini PDF.

---

## Key Decisions / Gotchas (Gemini PDF Claims Audit)

| Claim / Topic | Status | Verified Reality (`maps.vietmap.vn`) |
| :--- | :--- | :--- |
| **Autocomplete endpoint (`autocomplete/v4` vs `v3`)** | **Confirmed (`v4`) / Contradicted (if PDF says `v3`)** | Current endpoint is `GET https://maps.vietmap.vn/api/autocomplete/v4` with `apikey` query param ([VietMap Docs](https://maps.vietmap.vn)). `v3` is legacy/deprecated; `v4` returns `ref_id` without coordinates and supports Vietnam's post-merger 2-level and 3-level administrative boundaries via `display_type`. |
| **Place Detail endpoint (`place/v4` vs `v3`)** | **Confirmed (`v4`) / Contradicted (if PDF says `v3`)** | Current endpoint is `GET https://maps.vietmap.vn/api/place/v4?apikey=...&refid=...`. `place/v3` is deprecated, and `v4` `ref_id` values are **not** backwards-compatible with `place/v3`. Note the query parameter name is `refid` (no underscore). |
| **Route endpoint (`route/v4` vs `route` v1.1 / `v3`)** | **Confirmed (`v4`) / Contradicted (if PDF says `v1.1`/`v3`)** | Current endpoint is `GET https://maps.vietmap.vn/api/route/v4` ([VietMap Docs](https://maps.vietmap.vn)). Legacy `route/v3` and `api-version=1.1` are deprecated/legacy. |
| **`vehicle` enum (`motorcycle`, `car`, `foot`)** | **Partially Contradicted** | `car` and `motorcycle` are **Confirmed** (alongside `truck` and `container`). **`foot` is Contradicted** — walking/pedestrian routing is **not** in the documented `route/v4` `vehicle` enum. |
| **`annotations=congestion,congestion_distance,toll` & `time`** | **Confirmed** | All three `annotations` values (`congestion`, `congestion_distance`, `toll`) and the `time` (ISO-8601 UTC) query parameter exist on `route/v4`. Note: `paths[0].time` in the response is in **milliseconds**, not seconds. |
| **Trial grant (60,000 tx / ~3M VND)** | **Confirmed** | Self-serve registration at [VietMap Console Register](https://maps.vietmap.vn/console-v2/register) grants a **2-month free trial** with **< 60,000 transactions/month** (~3,000,000 VNĐ equivalent value). |
| **Student tier** | **Unverified / Not Advertised** | No standalone student discount or academic tier is published in public `maps.vietmap.vn` billing docs; students use the standard self-serve Trial account. |
| **Trial rate limits (Autocomplete unlimited daily at 200 req/min; Route 500 req/day)** | **Mostly Confirmed** | Route (and general APIs) are capped at **500 requests/day** and **100–200 requests/minute** depending on endpoint. Autocomplete has **no strict daily ceiling** on Trial, while per-minute rate limits (`100–200 req/min`) still apply. |
| **Tile Map disabled on Trial** | **Contradicted** | Tilemap is **not disabled** on Trial: registration issues both a **Services Key** and a **Tilemap Key**, and Trial allows up to **5,000 tile requests/day** (`25 tiles = 1 transaction`). |
| **Public transit (bus/metro) routing endpoint** | **Confirmed Absent (No Transit API)** | VietMap Maps API has **no** public transit (bus, metro, or scheduled train) routing endpoint or transit layer; routing is strictly road-vehicle (`car`, `motorcycle`, `truck`, `container`). |

---

## 1. Endpoints, Auth, Parameters & Response Schemas

All Maps API v4 endpoints use `GET` over HTTPS with base URL `https://maps.vietmap.vn/api/` and authenticate via the `apikey` query parameter using the **Services Key** (not the client-side Tilemap Key) ([VietMap Docs](https://maps.vietmap.vn)). Interactive testing is available in the [VietMap API Playground](https://tools.vietmap.vn/playground).

### 1.1 Autocomplete v4 (`GET /api/autocomplete/v4`)

Returns up to **10** address/POI suggestions per query. **Does not return coordinates directly** — callers must resolve the selected `ref_id` via Place v4.

- **Endpoint:** `GET https://maps.vietmap.vn/api/autocomplete/v4`
- **Query Parameters:**

| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `apikey` | `string` | **Yes** | Services API key. |
| `text` | `string` | **Yes** | Search query text (recommended: ≥2 chars, 200–300 ms debounce). |
| `focus` | `string` | No | Bias coordinates in `lat,lng` order (e.g., `10.7588867,106.6755666`). |
| `display_type` | `integer` | No | Administrative format: `1` (new 2-level: ward → province), `2` (old 3-level: ward → district → province), `3` (auto), `5` or `6` (dual format returning `data_old` / `data_new`). |
| `circle_center` | `string` | No | Center `lat,lng` for circular area filtering. |
| `circle_radius` | `number` | No | Radius in **meters** (effective only when `circle_center` is set). |
| `cityId` | `number` | No | Restrict results to a specific province/city ID (e.g., `12`). |
| `layers` | `string` | No | Filter result types: `POI`, `ADDRESS`, `VILLAGE`, `WARD`, `DIST`, `CITY`, `STREET`. |
| `cats` | `string` | No | POI category code filter (e.g., `1002-1`). |

- **Response JSON:** Array of suggestion objects:
  - `ref_id` (`string`): Opaque identifier (e.g., `auto:...`) to pass to Place v4.
  - `name` (`string`): Short place/POI name.
  - `address` (`string`): Address string.
  - `display` (`string`): Formatted display string.
  - `boundaries` (`array`): Administrative hierarchy objects (omits district `type=1` under `display_type=1`, `5`, or `3` with new-format input).
  - `data_old` / `data_new` (`object`, optional): Included when `display_type=5` or `6`.

### 1.2 Place Detail v4 (`GET /api/place/v4`)

Resolves a `ref_id` from Autocomplete v4 or Geocode v4 into exact coordinates and structured address components.

- **Endpoint:** `GET https://maps.vietmap.vn/api/place/v4`
- **Query Parameters:**

| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `apikey` | `string` | **Yes** | Services API key. |
| `refid` | `string` | **Yes** | Exact `ref_id` from Autocomplete v4 or Geocode v4, including prefix (`auto:...` or `geocode:...`). Note lowercase `refid` parameter name. |

- **Response JSON:** Single JSON object:

```json
{
  "display": "197 Đường Trần Phú, Phường Chợ Quán, Thành Phố Hồ Chí Minh",
  "name": "197 Trần Phú",
  "line": "197 Đường Trần Phú",
  "ward": "Phường Chợ Quán",
  "district": "Quận 5",
  "city": "Thành Phố Hồ Chí Minh",
  "lat": 10.759222947000069,
  "lng": 106.67590269100003
}
```

Documented fields also include `ref_id`, `hs_num` (house number), `street`, `address` (`hs_num + street`), `ward_id`, `district_id` (may be `0` with empty `district` under 2-level administrative format), and `city_id`.

### 1.3 Route v4 (`GET /api/route/v4`)

Computes road routes, travel durations, distances, toll costs, and traffic congestion across Vietnam's road network.

- **Endpoint:** `GET https://maps.vietmap.vn/api/route/v4`
- **Query Parameters:**

| Parameter | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `apikey` | `string` | **Yes** | — | Services API key. |
| `point` | `string[]` | **Yes** | — | Repeated `point=lat,lng` parameters (minimum 2: origin and destination). |
| `vehicle` | `string` | **Yes** | — | Vehicle profile: `car`, `motorcycle`, `truck`, or `container`. |
| `annotations` | `string` | No | — | Comma-separated extras: `toll`, `congestion`, `congestion_distance`. |
| `points_encoded` | `boolean` | No | `true` | Whether `points` geometry is returned as an encoded polyline. |
| `alternative` | `boolean` | No | `false` | Whether to return alternative routes. |
| `capacity` | `integer` | Conditional | `null` | Gross vehicle weight in **kg** (required when `vehicle=truck`). |
| `container_feet` | `integer` | No | `null` | Container length in feet (e.g., `20`, `40`) for `vehicle=container`. |
| `heading` | `number` | No | `null` | Initial heading in degrees (`0–360`). |
| `time` | `string` | No | — | Departure time in ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`) to route around time-restricted zones. |

- **Example Request:**
  ```http
  GET https://maps.vietmap.vn/api/route/v4?apikey=YOUR_API_KEY&point=21.0285,105.8542&point=21.0368,105.8346&points_encoded=false&vehicle=car&alternative=false&annotations=toll,congestion,congestion_distance
  ```

---

## 2. Vehicle Profiles, `annotations`, `time`, and Response Fields

- **Supported `vehicle` values:** `car`, `motorcycle`, `truck`, `container`.
  - **`foot` is NOT supported** in the documented Route v4 `vehicle` enum.
- **`annotations` & `time`:** Both `annotations=congestion,congestion_distance,toll` and `time` (ISO-8601 UTC) are documented on `route/v4`.
- **Response JSON (`paths[0]`):**
  - `paths[0].distance` (`number`): Total route distance in **meters**.
  - `paths[0].time` (`number`): Total estimated duration in **milliseconds** (divide by `1000` for seconds).
  - `paths[0].toll_cost` (`number`): Total toll fee in **VND** (requires `annotations=toll`).
  - `paths[0].tolls` (`array`): Per-station toll breakdown (requires `annotations=toll`).
  - `paths[0].congestion` (`array`): Segment-level traffic density strings: `"low"` (≥40 km/h), `"moderate"` (20–<40 km/h), `"heavy"` (10–<20 km/h), `"severe"` (>0–≤10 km/h), or `"unknown"` (requires `annotations=congestion`).
  - `paths[0].congestion_distance` (`array`): Segment distances in **meters** meeting or exceeding the heavy congestion threshold (requires `annotations=congestion_distance`).
  - `paths[0].points`: Encoded polyline (or coordinate list when `points_encoded=false`).
  - **Error handling gotcha:** Check the internal JSON `code` field (e.g., `"ZERO_RESULTS"`) even when HTTP status is `200`. HTTP `423` indicates exhausted Trial quota or wrong key type; HTTP `429` indicates per-minute rate limiting.

---

## 3. Trial Registration, Credits, Rate Limits & Tilemap

- **Registration Process:** Self-serve at [VietMap Console Register](https://maps.vietmap.vn/console-v2/register). After submitting name, email, and usage preferences, verify via the 24-hour email link. A second email (*Account Registration Information*) immediately delivers two non-interchangeable keys with **no manual approval**:
  1. **Services Key:** For backend APIs (Autocomplete, Place, Geocode, Route, Matrix, TSP/VRP).
  2. **Tilemap Key:** For client-side base map tiles (Web, Flutter, Android, iOS), restrictable by domain in the [VietMap Console](https://maps.vietmap.vn/console-v2/).
- **Trial Grant & Paid Pricing:**
  - **Trial:** **2-month** free trial with **< 60,000 transactions/month** (~3,000,000 VNĐ equivalent).
  - **Student Tier:** No dedicated student discount/tier is advertised in public `maps.vietmap.vn` billing docs; students use the Trial tier.
  - **Standard (Pay-as-you-go):** Starts around **50 VNĐ/transaction** (1–500,000 tx/month), scaling down to ~**24 VNĐ/transaction** at high enterprise volume.
- **Transaction Metering:**
  - **Autocomplete / Place / Geocode / Reverse:** `1 request = 1 transaction`.
  - **Route:** `1 × (⌊points / 5⌋ + 1)` (e.g., 2–4 points = 1 tx; 5 points = 2 tx; 6–10 points = 3 tx).
  - **Tilemap:** `25 tiles = 1 transaction`.
- **Trial Rate Limits:**
  - **General APIs (Route, Geocode, Place, etc.):** **500 requests/day** and **100–200 requests/minute** depending on endpoint.
  - **Autocomplete:** No strict daily ceiling enforced on Trial; per-minute rate limits (`100–200 req/min`) still apply.
  - **Tilemap:** **Active on Trial** (not disabled), capped at **5,000 tile requests/day**.

---

## 4. Public Transit (Bus / Metro) Routing

VietMap Maps API **does not provide** a public transit (bus, metro, or scheduled train) routing endpoint or transit schedule layer ([VietMap Docs](https://maps.vietmap.vn)). Its routing and logistics suite (`route/v4`, `matrix/v4`, `tsp/v4`, `vrp/v4`) is strictly road-vehicle navigation (`car`, `motorcycle`, `truck`, `container`).
