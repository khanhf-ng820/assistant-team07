# Research: HCMC Bus & Metro Line 1 Open Data and Official Fares

> **Date:** 2026-12-06  
> **Scope:** Primary-source verification of (1) Ho Chi Minh City (HCMC) bus routes and stops open-data availability, formats, licenses, and freshness (`opendata.hochiminhcity.gov.vn`, `opendata.hcmgis.vn`, `buyttphcm.com.vn`, MultiGo, OpenStreetMap, GitHub GTFS), (2) official HCMC subsidized bus fares and non-subsidized exceptions, (3) Metro Line 1 (Bến Thành – Suối Tiên) 14-station sequence, fare matrix, passes, and operating schedule, and (4) verification of Gemini PDF fare claims.

---

## Key Decisions / Gotchas

1. **Gemini PDF Fare Claims — All 3 Core Claims Confirmed (with Important Caveats):**
   - **3,000 VNĐ student bus fare (`Confirmed`):** Subsidized HCMC bus routes charge a flat **3,000 VNĐ/ride** for students presenting a valid student ID ([HTV](https://htv.vn/), [HCMCPV](https://hcmcpv.org.vn/)). *Caveat:* Applies to subsidized routes only; some specific subsidized routes use pre-paid 135,000 VNĐ/30-ticket books, and 2026 municipal free-fare pilots temporarily waive fares on eligible routes ([VnEconomy](https://vneconomy.vn/)).
   - **5,000–7,000 VNĐ regular bus fare (`Confirmed`):** Subsidized HCMC bus routes use three distance tiers: **5,000 VNĐ** (`<15 km`), **6,000 VNĐ** (`15–25 km`), and **7,000 VNĐ** (`>25 km`) ([HTV](https://htv.vn/), [Đại Đoàn Kết](https://daidoanket.vn/)). *Caveat:* Non-subsidized routes (e.g., Airport Bus **109** at **8,000–15,000 VNĐ**) are excluded ([Tuổi Trẻ](https://tuoitre.vn/)).
   - **6,000–19,000 VNĐ cashless / 7,000–20,000 VNĐ cash Metro Line 1 (`Confirmed`):** Explicitly enacted by HCMC People's Committee **Decision No. 5327/QĐ-UBND** (21/11/2024) ([Báo Đầu Tư](https://baodautu.vn/), [Thư Viện Pháp Luật](https://thuvienphapluat.vn/)).
2. **No Official Public GTFS Feed or Open Bus REST API Exists:**
   - `opendata.hochiminhcity.gov.vn` publishes policy/news notices and LGSP governance updates, **not** downloadable GTFS archives or live transit APIs ([Ho Chi Minh City Portal](https://opendata.hochiminhcity.gov.vn/)).
   - `buyttphcm.com.vn` and the official **MultiGo** app (`multigo.golabs.vn` / `gobus.vn`, superseding *Go!Bus*) run on proprietary backend APIs without public developer documentation ([Go Labs](https://golabs.vn/), [Go!Bus](https://gobus.vn/)).
   - **Legacy `apicms.ebms.vn` endpoints** documented in GitHub repos (e.g., `SaiGonBusMap`) are unofficial, unauthenticated HTTP endpoints that may break or rate-limit without notice — **do not** depend on them directly in production without a cached local snapshot ([SaiGonBusMap](https://github.com/PhatTranSon/SaiGonBusMap)).
3. **HCMGIS OpenData Layers Are Stale (Last Updated 12/2021):**
   - `opendata.hcmgis.vn` hosts GeoNode/GeoServer vector layers for bus routes (`Tuyến xe bus`) and stops (`Trạm xe bus`, e.g. `geonode:144`), exportable as Shapefile, GeoJSON, CSV, KML, and WMS/WFS ([HCMGIS OpenData](https://opendata.hcmgis.vn/)).
   - However, the official layers were last updated **12/2021** (and the OSM extract `Trạm xe BUS OSM` in **12/2016**), predating recent route restructurings, electric/FUTA bus additions, and Metro Line 1 feeder routes. Pair with **OpenStreetMap Overpass API** (`highway=bus_stop`, `route=bus`) or a curated static dataset for current coverage.
4. **Student Bus Monthly Pass (`108,000 VNĐ`) Is a Proposal, Not the Legacy Enacted Rule (`Unverified as Active`):**
   - The `108,000 VNĐ/month` student pass (and `215,000 VNĐ/month` regular pass) reported for March 2026 bus–metro integration was a **proposed** fare structure by municipal transport planners ([Lao Động](https://laodong.vn/)). The long-standing enacted pre-paid student/commuter mechanism is the **30-ticket book (`tập 30 vé`)** at **112,500 / 135,000 / 157,500 VNĐ** ([HCMCPV](https://hcmcpv.org.vn/)).
5. **Metro Line 1 Intermediate Coordinates & Exact Step Table Require Secondary Verification:**
   - The **14 station names and order** (3 underground + 11 elevated, 19.7 km total) and endpoint coordinates (Bến Thành, Bến xe Suối Tiên) are verified, and the min/max fare range (`6k–19k` / `7k–20k`) is verified in Decision 5327/QĐ-UBND. However, exact **GPS coordinates for intermediate stations L1-02 through L1-13** and the **exact per-km/per-station step table** between 6,000 and 19,000 VNĐ were not retrieved verbatim from primary HURC1/MAUR tables in this search.

---

## 1. HCMC Bus Routes & Stops Open Data

### 1.1 Official Portals & Datasets
| Source | URL / Identifier | Formats / Services | Freshness | License / Access Notes |
| :--- | :--- | :--- | :--- | :--- |
| **HCMC Open Data Portal** | `https://opendata.hochiminhcity.gov.vn/` | Web articles, LGSP/policy notices (no GTFS/CSV bus feed) | Ongoing (news/policy) | Public portal; no downloadable transit GTFS |
| **HCMGIS OpenData — Bus Stops (`Trạm xe bus`)** | `https://opendata.hcmgis.vn/layers/geonode%3A144` | GeoNode/GeoServer: Shapefile, GeoJSON, CSV, KML, WMS/WFS | **12/2021** (stale) | Public for research/education/smart-city apps; cite HCMGIS OpenData |
| **HCMGIS OpenData — Bus Routes (`Tuyến xe bus`)** | `https://opendata.hcmgis.vn/` (search `Tuyến xe bus`) | Vector Line (`matuyen`, `tentuyen`, `lotrinh`); Shapefile, GeoJSON, CSV, WMS/WFS | **12/2021** (also 08/2012 archive) | Same as above; misses post-2021 route changes & Metro feeders |
| **HCMGIS OpenData — OSM Bus Stops (`Trạm xe BUS OSM`)** | `https://opendata.hcmgis.vn/` (search `Trạm xe BUS OSM`) | Vector Point (`osm_id`, `name`, `type`) | **12/2016** (very stale) | Extracted from OpenStreetMap; superseded by live Overpass queries |
| **Public Transport Management Center** | `https://buyttphcm.com.vn/` | Web route lookup (HTML/internal API) | Live / current | Official authority; no public open-data download or documented REST API |
| **MultiGo (official app, replaces Go!Bus)** | `https://multigo.golabs.vn/` / `https://gobus.vn/` | Mobile app (iOS/Android) with GPS tracking & `MultiPass` | Live / current | Proprietary backend; no public developer API |

### 1.2 Viable Alternatives When Official Portals Are Incomplete
- **OpenStreetMap (Overpass API):** Chosen for the bus network in [ADR-0008](../adr/0008-openstreetmap-bus-network.md). Most reliable open, community-maintained source for HCMC bus stops (`highway=bus_stop`, `public_transport=platform`) and route relations (`route=bus`). Requires filtering/validation for completeness.
- **Unofficial `ebms.vn` Endpoints (Community-Discovered):** Historical Android/open-source projects such as [PhatTranSon/SaiGonBusMap](https://github.com/PhatTranSon/SaiGonBusMap) and [npnam693/EasyBus](https://github.com/npnam693/EasyBus) document unauthenticated HTTP endpoints on `apicms.ebms.vn`:
  - `http://apicms.ebms.vn/businfo/getstopsinbounds/{sw_lng}/{sw_lat}/{ne_lng}/{ne_lat}`
  - `http://apicms.ebms.vn/businfo/getroutesthroughstop/{stop_id}`
  - `http://apicms.ebms.vn/pathfinding/getpathbystop/{start_lat},{start_lng}/{dest_lat},{dest_lng}/{max_trips}`
  - *Risk:* Unofficial, HTTP-only, undocumented, and may be deprecated as HCMC migrates infrastructure to MultiGo.
- **GTFS / MobilityDatabase:** Neither [MobilityDatabase](https://mobilitydatabase.org/) nor HCMC municipal portals host an official public GTFS feed for HCMC buses. Academic initiatives (e.g., TUMI Lab / VGU Smart Move System) have built internal GTFS models, and community transit apps typically bundle static schedules derived from official PDFs/timetables.

---

## 2. Official HCMC Bus Fares & Exceptions

### 2.1 Subsidized Bus Fares (`buyttphcm.com.vn` / Sở GTVT TP.HCM)
| Fare Category | Distance / Condition | Official Fare (VNĐ) | Notes / Primary Citations |
| :--- | :--- | :--- | :--- |
| **Student Single Ride (HSSV)** | Any distance on subsidized routes | **3,000 / ride** | Requires valid student ID ([HTV](https://htv.vn/), [HCMCPV](https://hcmcpv.org.vn/)) |
| **Regular Single Ride — Tier 1** | `< 15 km` | **5,000 / ride** | Subsidized routes ([HTV](https://htv.vn/), [Đại Đoàn Kết](https://daidoanket.vn/)) |
| **Regular Single Ride — Tier 2** | `15 – 25 km` | **6,000 / ride** | Subsidized routes ([HTV](https://htv.vn/)) |
| **Regular Single Ride — Tier 3** | `> 25 km` | **7,000 / ride** | Subsidized routes ([HTV](https://htv.vn/)) |
| **Pre-paid Book (`Tập 30 vé`) — Tier 1** | Corresponds to 5,000 VNĐ (`<= 15 km`) | **112,500 / 30 rides** | 25% discount vs single-ride cash ([HCMCPV](https://hcmcpv.org.vn/)) |
| **Pre-paid Book (`Tập 30 vé`) — Tier 2** | Corresponds to 6,000 VNĐ (`15–<25 km`) | **135,000 / 30 rides** | Also used for HSSV on specific routes e.g. 13, 94, 96 ([HCMCPV](https://hcmcpv.org.vn/)) |
| **Pre-paid Book (`Tập 30 vé`) — Tier 3** | Corresponds to 7,000 VNĐ (`>= 25 km`) | **157,500 / 30 rides** | 25% discount vs single-ride cash ([HCMCPV](https://hcmcpv.org.vn/)) |
| **Monthly Pass (Proposed 2026)** | Integrated bus–metro proposal | *108,000 (HSSV) / 215,000 (Regular)* | **Proposed** by Sở Xây dựng for 03/2026 rollout; verify active status before quoting as live ([Lao Động](https://laodong.vn/)) |

### 2.2 Notable Non-Subsidized & Airport Exceptions
- **Bus Route 109 (Saigon Bus Station / 23/9 Park – Tan Son Nhat Airport Terminal T3):**
  - **Type:** **Non-subsidized**, high-quality electric/modern bus operated by Phương Trang (FUTA Bus Lines) ([Thanh Niên](https://thanhnien.vn/), [SGGP](https://sggp.org.vn/)).
  - **Fare:** **8,000 VNĐ/ride** (under half-route) and **15,000 VNĐ/ride** (over half-route / full route) ([Tuổi Trẻ](https://tuoitre.vn/)).
  - **Schedule:** ~05:30–22:30 daily, 15–25 min headway ([SGGP](https://sggp.org.vn/)).
- **Bus Route 152 (Trung Sơn – Bến Thành – Tân Sơn Nhất Airport):**
  - **Type:** **Subsidized** airport-serving route — **5,000 VNĐ/ride** ([Báo Xây Dựng](https://baoxaydung.vn/), [Thanh Niên](https://thanhnien.vn/)).

---

## 3. Metro Line 1 (Bến Thành – Suối Tiên) — Stations, Fares & Schedule

### 3.1 Route Overview & 14 Stations (Ordered City Center → East)
- **Operator:** Urban Railway No. 1 Co., Ltd. (**HURC1**); **Length:** **19.7 km** (2.6 km underground, 17.1 km elevated) + Long Bình Depot ([Ho Chi Minh City Portal](https://hochiminhcity.gov.vn/)).

| # | Station Name (Vietnamese) | Type | Location / Notes | Coordinates (Verified) |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Ga Bến Thành** (`L1-01`) | Underground | Quách Thị Trang Square, District 1 | `~10.7721–10.7725° N, 106.6983–106.6989° E` |
| 2 | **Ga Nhà hát Thành phố** | Underground | Opera House / Nguyễn Huệ area, District 1 | *Not retrieved from primary table* |
| 3 | **Ga Ba Son** | Underground | Ba Son / Saigon Riverbank, District 1 | *Not retrieved from primary table* |
| 4 | **Ga Văn Thánh** | Elevated | Điện Biên Phủ / Văn Thánh, Bình Thạnh | *Not retrieved from primary table* |
| 5 | **Ga Tân Cảng** | Elevated | Near Saigon Bridge / Vinhomes Central Park | *Not retrieved from primary table* |
| 6 | **Ga Thảo Điền** | Elevated | Thảo Điền, Thủ Đức City | *Not retrieved from primary table* |
| 7 | **Ga An Phú** | Elevated | An Phú / Vincom Mega Mall Thảo Điền | *Not retrieved from primary table* |
| 8 | **Ga Rạch Chiếc** | Elevated | Rạch Chiếc interchange, Thủ Đức City | *Not retrieved from primary table* |
| 9 | **Ga Phước Long** | Elevated | Phước Long, Thủ Đức City | *Not retrieved from primary table* |
| 10 | **Ga Bình Thái** | Elevated | Bình Thái, Thủ Đức City | *Not retrieved from primary table* |
| 11 | **Ga Thủ Đức** | Elevated | Thủ Đức center | *Not retrieved from primary table* |
| 12 | **Ga Khu Công nghệ cao** | Elevated | Saigon Hi-Tech Park | *Not retrieved from primary table* |
| 13 | **Ga Đại học Quốc gia** | Elevated | VNU-HCM Campus area | *Not retrieved from primary table* |
| 14 | **Ga Bến xe Suối Tiên** (`L1-14`) | Elevated | New Eastern Bus Station / Suối Tiên | `10.87953° N, 106.81406° E` ([OSM/Mapcarta](https://mapcarta.com/)) |

### 3.2 Official Fare Matrix (Decision No. 5327/QĐ-UBND, 21/11/2024)
Enacted by HCMC People's Committee **Decision No. 5327/QĐ-UBND** ([Ho Chi Minh City Portal](https://hochiminhcity.gov.vn/), [Báo Đầu Tư](https://baodautu.vn/), [Thư Viện Pháp Luật](https://thuvienphapluat.vn/)):

- **Single-Ride Fares (distance-based; cashless receives 1,000 VNĐ discount):**
  - **Cashless** (QR via *HCMC Metro HURC* app, contactless bank card, e-wallet): **6,000 – 19,000 VNĐ/ride**
  - **Cash:** **7,000 – 20,000 VNĐ/ride**
  - *Gap:* The exact per-station / per-km step breakdown between 6,000 and 19,000 VNĐ was not printed verbatim in the retrieved Decision 5327/QĐ-UBND summaries.
- **Unlimited Time Passes:**
  - **1-Day Pass:** **40,000 VNĐ** (unlimited rides within 1 day)
  - **3-Day Pass:** **90,000 VNĐ** (unlimited rides within 3 consecutive days)
  - **Monthly Pass (Regular):** **300,000 VNĐ/month**
  - **Monthly Pass (Student / HSSV):** **150,000 VNĐ/month** (50% discount)
- **Free-Fare Exemptions** (per HCMC People's Council resolution): Revolutionary contributors, people with disabilities, seniors aged **60+**, and children **under 6** accompanied by an adult ([Thư Viện Pháp Luật](https://thuvienphapluat.vn/)).

### 3.3 Operating Hours & Headway
- **Monday – Thursday:** **05:00 – 22:00** ([Tiền Phong](https://tienphong.vn/))
- **Friday – Sunday (and holidays such as Dec 24, Dec 31):** **05:00 – 23:00** ([Tiền Phong](https://tienphong.vn/))
- **Headway:**
  - **Peak hours** (morning, noon, evening): **6–7 minutes** ([Tiền Phong](https://tienphong.vn/))
  - **Normal / Off-peak hours:** **8, 10, 12–15 minutes** depending on the operating timetable ([Tiền Phong](https://tienphong.vn/))
