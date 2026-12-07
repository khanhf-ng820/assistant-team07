"""Local HCMC bus & Metro Line 1 router and exact Fare Estimate calculator (#131)."""

from __future__ import annotations

import datetime as dt
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.transport.schemas import (
    FareEstimate,
    TransitLeg,
    TransportOption,
    TransportPoint,
)
from app.transport.walking import WALKING_DETOUR_FACTOR, WALKING_SPEED_KMH, haversine_meters

_NETWORK_PATH = Path(__file__).resolve().parent / "data" / "hcmc_transit_network.json"
_VN_TZ = dt.timezone(dt.timedelta(hours=7))
_MAX_ACCESS_WALK_METERS = 700
_MAX_TRANSFER_WALK_METERS = 300
_BUS_SPEED_KMH = 18.0
_MAX_TRANSIT_OPTIONS = 3


@lru_cache(maxsize=1)
def load_transit_network() -> dict[str, Any]:
    """Load the curated HCMC bus & Metro Line 1 network dataset."""
    return json.loads(_NETWORK_PATH.read_text(encoding="utf-8"))


def _to_vn_datetime(value: dt.datetime) -> dt.datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=dt.timezone.utc).astimezone(_VN_TZ)
    return value.astimezone(_VN_TZ)


def _parse_hhmm(hhmm: str) -> int:
    hour, minute = hhmm.split(":")
    return int(hour) * 60 + int(minute)


def _is_within_hours(vn_dt: dt.datetime, start_hhmm: str, end_hhmm: str) -> bool:
    minute_of_day = vn_dt.hour * 60 + vn_dt.minute
    return _parse_hhmm(start_hhmm) <= minute_of_day <= _parse_hhmm(end_hhmm)


def _walk_leg_metrics(distance_straight_m: int) -> tuple[int, int]:
    walk_m = round(distance_straight_m * WALKING_DETOUR_FACTOR)
    if walk_m == 0:
        return 0, 0
    mins = max(1, round(walk_m / (WALKING_SPEED_KMH * 1000.0 / 60.0)))
    return walk_m, mins


def _bus_fare_vnd(
    route: dict[str, Any],
    *,
    is_student: bool,
    has_bus_monthly_pass: bool,
) -> int:
    if not route.get("is_subsidized", True):
        return int(route["fare_override_vnd"])
    if has_bus_monthly_pass:
        return 0
    if is_student:
        return 3_000
    length_km = float(route["route_length_km"])
    if length_km < 15.0:
        return 5_000
    if length_km <= 25.0:
        return 6_000
    return 7_000


def _metro_fare_vnd(
    metro: dict[str, Any],
    hops: int,
    *,
    has_metro_monthly_pass: bool,
) -> int:
    if has_metro_monthly_pass:
        return 0
    table: dict[str, int] = metro["cashless_fare_by_hops"]
    clamped = max(1, min(len(metro["station_ids"]) - 1, hops))
    return int(table[str(clamped)])


def _is_metro_operating(metro: dict[str, Any], vn_dt: dt.datetime) -> bool:
    hours = metro["operating_hours"]
    is_fri_sun = vn_dt.weekday() >= 4  # Fri=4, Sat=5, Sun=6
    start_key = "fri_sun_start" if is_fri_sun else "mon_thu_start"
    end_key = "fri_sun_end" if is_fri_sun else "mon_thu_end"
    return _is_within_hours(vn_dt, hours[start_key], hours[end_key])


def _nearby_stops(
    point: TransportPoint,
    stops: dict[str, dict[str, Any]],
    max_meters: int = _MAX_ACCESS_WALK_METERS,
) -> list[tuple[str, int]]:
    matches: list[tuple[str, int]] = []
    for stop_id, stop in stops.items():
        dist = haversine_meters(point.lat, point.lng, float(stop["lat"]), float(stop["lng"]))
        if dist <= max_meters:
            matches.append((stop_id, dist))
    matches.sort(key=lambda item: item[1])
    return matches


def _build_direct_metro_option(
    origin: TransportPoint,
    destination: TransportPoint,
    origin_stops: dict[str, int],
    dest_stops: dict[str, int],
    stops: dict[str, dict[str, Any]],
    metro: dict[str, Any],
    *,
    has_metro_monthly_pass: bool,
) -> TransportOption | None:
    station_ids: list[str] = metro["station_ids"]
    o_stations = [(s, origin_stops[s]) for s in station_ids if s in origin_stops]
    d_stations = [(s, dest_stops[s]) for s in station_ids if s in dest_stops]
    if not o_stations or not d_stations:
        return None

    board_id, board_walk_straight = min(o_stations, key=lambda x: x[1])
    alight_id, alight_walk_straight = min(d_stations, key=lambda x: x[1])
    if board_id == alight_id:
        return None

    hops = abs(station_ids.index(alight_id) - station_ids.index(board_id))
    board_stop = stops[board_id]
    alight_stop = stops[alight_id]
    ride_meters = haversine_meters(
        float(board_stop["lat"]), float(board_stop["lng"]),
        float(alight_stop["lat"]), float(alight_stop["lng"]),
    )
    ride_minutes = max(2, round((ride_meters / 1000.0) / float(metro["avg_speed_kmh"]) * 60.0))

    walk_in_m, walk_in_min = _walk_leg_metrics(board_walk_straight)
    walk_out_m, walk_out_min = _walk_leg_metrics(alight_walk_straight)
    fare_vnd = _metro_fare_vnd(metro, hops, has_metro_monthly_pass=has_metro_monthly_pass)

    legs: list[TransitLeg] = []
    if walk_in_m > 0:
        legs.append(
            TransitLeg(
                mode="walk",
                instruction=f"Đi bộ {walk_in_m} m đến {board_stop['name']}",
                distance_meters=walk_in_m,
                duration_minutes=walk_in_min,
                from_stop=origin.label,
                to_stop=board_stop["name"],
            )
        )
    legs.append(
        TransitLeg(
            mode="metro",
            instruction=f"Đi Metro {metro['code']} từ {board_stop['name']} đến {alight_stop['name']} ({hops} trạm)",
            distance_meters=ride_meters,
            duration_minutes=ride_minutes,
            route_code=metro["code"],
            from_stop=board_stop["name"],
            to_stop=alight_stop["name"],
        )
    )
    if walk_out_m > 0:
        legs.append(
            TransitLeg(
                mode="walk",
                instruction=f"Đi bộ {walk_out_m} m từ {alight_stop['name']} đến {destination.label or 'điểm đến'}",
                distance_meters=walk_out_m,
                duration_minutes=walk_out_min,
                from_stop=alight_stop["name"],
                to_stop=destination.label,
            )
        )

    total_distance = sum(leg.distance_meters for leg in legs)
    total_duration = sum(leg.duration_minutes for leg in legs) + int(metro["headway_minutes"]) // 2

    return TransportOption(
        id="metro_m1",
        mode="metro",
        provider="HURC1",
        title="Metro Tuyến 1 (Bến Thành – Suối Tiên)",
        distance_meters=total_distance,
        duration_minutes=total_duration,
        fare=FareEstimate(min_vnd=fare_vnd, max_vnd=fare_vnd, is_exact=True, currency="VND"),
        budget_fit="within_budget",
        budget_impact_percent=0,
        savings_vs_fastest_vnd=0,
        badges=[],
        warnings=[],
        legs=legs,
    )


def _build_direct_bus_options(
    origin: TransportPoint,
    destination: TransportPoint,
    origin_stops: dict[str, int],
    dest_stops: dict[str, int],
    stops: dict[str, dict[str, Any]],
    active_buses: list[dict[str, Any]],
    *,
    is_student: bool,
    has_bus_monthly_pass: bool,
) -> list[TransportOption]:
    options: list[TransportOption] = []
    for route in active_buses:
        stop_ids: list[str] = route["stop_ids"]
        o_candidates = [(s, origin_stops[s]) for s in stop_ids if s in origin_stops]
        d_candidates = [(s, dest_stops[s]) for s in stop_ids if s in dest_stops]
        if not o_candidates or not d_candidates:
            continue

        board_id, board_straight = min(o_candidates, key=lambda x: x[1])
        alight_id, alight_straight = min(d_candidates, key=lambda x: x[1])
        if board_id == alight_id:
            continue

        board_stop = stops[board_id]
        alight_stop = stops[alight_id]
        ride_meters = round(
            haversine_meters(
                float(board_stop["lat"]), float(board_stop["lng"]),
                float(alight_stop["lat"]), float(alight_stop["lng"]),
            )
            * 1.2
        )
        ride_minutes = max(3, round((ride_meters / 1000.0) / _BUS_SPEED_KMH * 60.0))
        walk_in_m, walk_in_min = _walk_leg_metrics(board_straight)
        walk_out_m, walk_out_min = _walk_leg_metrics(alight_straight)

        fare_vnd = _bus_fare_vnd(
            route, is_student=is_student, has_bus_monthly_pass=has_bus_monthly_pass
        )

        legs: list[TransitLeg] = []
        if walk_in_m > 0:
            legs.append(
                TransitLeg(
                    mode="walk",
                    instruction=f"Đi bộ {walk_in_m} m đến trạm {board_stop['name']}",
                    distance_meters=walk_in_m,
                    duration_minutes=walk_in_min,
                    from_stop=origin.label,
                    to_stop=board_stop["name"],
                )
            )
        legs.append(
            TransitLeg(
                mode="bus",
                instruction=f"Đi xe buýt {route['code']} từ {board_stop['name']} đến {alight_stop['name']}",
                distance_meters=ride_meters,
                duration_minutes=ride_minutes,
                route_code=route["code"],
                from_stop=board_stop["name"],
                to_stop=alight_stop["name"],
            )
        )
        if walk_out_m > 0:
            legs.append(
                TransitLeg(
                    mode="walk",
                    instruction=f"Đi bộ {walk_out_m} m đến {destination.label or 'điểm đến'}",
                    distance_meters=walk_out_m,
                    duration_minutes=walk_out_min,
                    from_stop=alight_stop["name"],
                    to_stop=destination.label,
                )
            )

        total_distance = sum(leg.distance_meters for leg in legs)
        total_duration = sum(leg.duration_minutes for leg in legs) + int(route["headway_minutes"]) // 2

        options.append(
            TransportOption(
                id=f"bus_{route['code']}",
                mode="bus",
                provider=f"Xe buýt {route['code']}",
                title=f"Xe buýt {route['code']} ({route['name']})",
                distance_meters=total_distance,
                duration_minutes=total_duration,
                fare=FareEstimate(min_vnd=fare_vnd, max_vnd=fare_vnd, is_exact=True, currency="VND"),
                budget_fit="within_budget",
                budget_impact_percent=0,
                savings_vs_fastest_vnd=0,
                badges=[],
                warnings=[],
                legs=legs,
            )
        )

    options.sort(key=lambda o: (o.fare.min_vnd, o.duration_minutes))
    return options


def _build_one_transfer_bus_metro_option(
    origin: TransportPoint,
    destination: TransportPoint,
    origin_stops: dict[str, int],
    dest_stops: dict[str, int],
    stops: dict[str, dict[str, Any]],
    active_buses: list[dict[str, Any]],
    metro: dict[str, Any],
    *,
    is_student: bool,
    has_bus_monthly_pass: bool,
    has_metro_monthly_pass: bool,
) -> TransportOption | None:
    station_ids: list[str] = metro["station_ids"]
    d_stations = [(s, dest_stops[s]) for s in station_ids if s in dest_stops]
    if not d_stations:
        return None
    alight_metro_id, alight_walk_straight = min(d_stations, key=lambda x: x[1])
    alight_metro_stop = stops[alight_metro_id]

    best_option: TransportOption | None = None
    for route in active_buses:
        stop_ids: list[str] = route["stop_ids"]
        o_candidates = [(s, origin_stops[s]) for s in stop_ids if s in origin_stops]
        if not o_candidates:
            continue
        board_bus_id, board_walk_straight = min(o_candidates, key=lambda x: x[1])

        for bus_stop_id in stop_ids:
            if bus_stop_id == board_bus_id:
                continue
            bus_stop = stops[bus_stop_id]
            for metro_station_id in station_ids:
                if metro_station_id == alight_metro_id:
                    continue
                metro_station = stops[metro_station_id]
                transfer_straight = haversine_meters(
                    float(bus_stop["lat"]), float(bus_stop["lng"]),
                    float(metro_station["lat"]), float(metro_station["lng"]),
                )
                if transfer_straight > _MAX_TRANSFER_WALK_METERS:
                    continue

                board_stop = stops[board_bus_id]
                bus_ride_m = round(
                    haversine_meters(
                        float(board_stop["lat"]), float(board_stop["lng"]),
                        float(bus_stop["lat"]), float(bus_stop["lng"]),
                    )
                    * 1.2
                )
                bus_ride_min = max(3, round((bus_ride_m / 1000.0) / _BUS_SPEED_KMH * 60.0))

                hops = abs(station_ids.index(alight_metro_id) - station_ids.index(metro_station_id))
                metro_ride_m = haversine_meters(
                    float(metro_station["lat"]), float(metro_station["lng"]),
                    float(alight_metro_stop["lat"]), float(alight_metro_stop["lng"]),
                )
                metro_ride_min = max(
                    2, round((metro_ride_m / 1000.0) / float(metro["avg_speed_kmh"]) * 60.0)
                )

                walk_in_m, walk_in_min = _walk_leg_metrics(board_walk_straight)
                xfer_m, xfer_min = _walk_leg_metrics(transfer_straight)
                walk_out_m, walk_out_min = _walk_leg_metrics(alight_walk_straight)

                bus_fare = _bus_fare_vnd(
                    route, is_student=is_student, has_bus_monthly_pass=has_bus_monthly_pass
                )
                metro_fare = _metro_fare_vnd(
                    metro, hops, has_metro_monthly_pass=has_metro_monthly_pass
                )
                total_fare = bus_fare + metro_fare

                legs: list[TransitLeg] = []
                if walk_in_m > 0:
                    legs.append(
                        TransitLeg(
                            mode="walk",
                            instruction=f"Đi bộ {walk_in_m} m đến trạm {board_stop['name']}",
                            distance_meters=walk_in_m,
                            duration_minutes=walk_in_min,
                            from_stop=origin.label,
                            to_stop=board_stop["name"],
                        )
                    )
                legs.append(
                    TransitLeg(
                        mode="bus",
                        instruction=f"Đi xe buýt {route['code']} đến {bus_stop['name']}",
                        distance_meters=bus_ride_m,
                        duration_minutes=bus_ride_min,
                        route_code=route["code"],
                        from_stop=board_stop["name"],
                        to_stop=bus_stop["name"],
                    )
                )
                if xfer_m > 0:
                    legs.append(
                        TransitLeg(
                            mode="walk",
                            instruction=f"Chuyển tuyến đi bộ {xfer_m} m sang {metro_station['name']}",
                            distance_meters=xfer_m,
                            duration_minutes=xfer_min,
                            from_stop=bus_stop["name"],
                            to_stop=metro_station["name"],
                        )
                    )
                legs.append(
                    TransitLeg(
                        mode="metro",
                        instruction=f"Đi Metro {metro['code']} đến {alight_metro_stop['name']} ({hops} trạm)",
                        distance_meters=metro_ride_m,
                        duration_minutes=metro_ride_min,
                        route_code=metro["code"],
                        from_stop=metro_station["name"],
                        to_stop=alight_metro_stop["name"],
                    )
                )
                if walk_out_m > 0:
                    legs.append(
                        TransitLeg(
                            mode="walk",
                            instruction=f"Đi bộ {walk_out_m} m đến {destination.label or 'điểm đến'}",
                            distance_meters=walk_out_m,
                            duration_minutes=walk_out_min,
                            from_stop=alight_metro_stop["name"],
                            to_stop=destination.label,
                        )
                    )

                total_distance = sum(leg.distance_meters for leg in legs)
                total_duration = (
                    sum(leg.duration_minutes for leg in legs)
                    + int(route["headway_minutes"]) // 2
                    + int(metro["headway_minutes"]) // 2
                )
                candidate = TransportOption(
                    id=f"bus_{route['code']}_metro_m1",
                    mode="metro",
                    provider=f"Buýt {route['code']} + Metro M1",
                    title=f"Xe buýt {route['code']} + Metro Tuyến 1",
                    distance_meters=total_distance,
                    duration_minutes=total_duration,
                    fare=FareEstimate(
                        min_vnd=total_fare, max_vnd=total_fare, is_exact=True, currency="VND"
                    ),
                    budget_fit="within_budget",
                    budget_impact_percent=0,
                    savings_vs_fastest_vnd=0,
                    badges=[],
                    warnings=[],
                    legs=legs,
                )
                if best_option is None or (
                    candidate.fare.min_vnd,
                    candidate.duration_minutes,
                ) < (best_option.fare.min_vnd, best_option.duration_minutes):
                    best_option = candidate

    return best_option


def find_transit_options(
    origin: TransportPoint,
    destination: TransportPoint,
    *,
    departure_time: dt.datetime,
    is_student: bool,
    has_bus_monthly_pass: bool,
    has_metro_monthly_pass: bool,
) -> tuple[list[TransportOption], str | None]:
    """Find 0-transfer and 1-transfer HCMC bus & Metro Line 1 options."""
    network = load_transit_network()
    stops: dict[str, dict[str, Any]] = network["stops"]
    metro: dict[str, Any] = network["metro_line_1"]
    vn_dt = _to_vn_datetime(departure_time)

    active_buses = [
        route
        for route in network["bus_routes"]
        if _is_within_hours(vn_dt, route["operating_start"], route["operating_end"])
    ]
    metro_active = _is_metro_operating(metro, vn_dt)

    if not active_buses and not metro_active:
        return (
            [],
            f"Hiện tại ({vn_dt.strftime('%H:%M')}) ngoài giờ hoạt động của xe buýt và Metro Tuyến 1; các tuyến công cộng tạm ẩn.",
        )

    origin_stops = dict(_nearby_stops(origin, stops))
    dest_stops = dict(_nearby_stops(destination, stops))
    if not origin_stops or not dest_stops:
        return [], None

    results: list[TransportOption] = []
    if metro_active:
        direct_metro = _build_direct_metro_option(
            origin,
            destination,
            origin_stops,
            dest_stops,
            stops,
            metro,
            has_metro_monthly_pass=has_metro_monthly_pass,
        )
        if direct_metro is not None:
            results.append(direct_metro)

    direct_buses = _build_direct_bus_options(
        origin,
        destination,
        origin_stops,
        dest_stops,
        stops,
        active_buses,
        is_student=is_student,
        has_bus_monthly_pass=has_bus_monthly_pass,
    )
    results.extend(direct_buses[:2])

    if not direct_buses and metro_active and not any(o.mode == "metro" for o in results):
        transfer_opt = _build_one_transfer_bus_metro_option(
            origin,
            destination,
            origin_stops,
            dest_stops,
            stops,
            active_buses,
            metro,
            is_student=is_student,
            has_bus_monthly_pass=has_bus_monthly_pass,
            has_metro_monthly_pass=has_metro_monthly_pass,
        )
        if transfer_opt is not None:
            results.append(transfer_opt)

    return results[:_MAX_TRANSIT_OPTIONS], None
