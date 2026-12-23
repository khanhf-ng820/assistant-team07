"""Router rules on a small hand-made network: direction, transfers, hours, fares, and notices."""

from __future__ import annotations

import datetime as dt

import pytest

from app.transport.schemas import TransportPoint
from app.transport.transit import find_transit_options
from app.transport.transit_network import build_transit_network

VN = dt.timezone(dt.timedelta(hours=7))
MORNING = dt.datetime(2026, 12, 7, 10, 0, tzinfo=VN)  # Monday
_KM = 1 / 111.195


def _stop(name: str, north_km: float, east_km: float) -> list:
    return [name, 10.70 + north_km * _KM, 106.60 + east_km * _KM / 0.9826]


STOPS = {
    "a": _stop("A", 0, 0),
    "b": _stop("B", 0, 4),
    "c": _stop("C", 0, 8),
    "b2": _stop("B phía bắc", 0.2, 4),
    "d": _stop("D", 6, 4),
}
PLACES = {**STOPS, "far": _stop("Xa", 0, 14)}


def _route(code: str, stop_ids: list[str], offsets_m: list[int], **extra) -> dict:
    return {
        "osm_id": 1,
        "code": code,
        "name": f"Tuyến {code}",
        "operating_start": "05:00",
        "operating_end": "20:00",
        "headway_minutes": 10,
        "fare_vnd": 6000,
        "stop_ids": stop_ids,
        "offsets_m": offsets_m,
        **extra,
    }


CURATED = {
    "stops": {
        "L1-01": {"name": "Ga 1", "lat": 11.5, "lng": 107.5},
        "L1-02": {"name": "Ga 2", "lat": 11.6, "lng": 107.6},
    },
    "bus_fares_vnd": {},
    "metro_line_1": {
        "code": "M1",
        "name": "Metro",
        "station_ids": ["L1-01", "L1-02"],
        "operating_hours": {
            "mon_thu_start": "05:00",
            "mon_thu_end": "22:00",
            "fri_sun_start": "05:00",
            "fri_sun_end": "23:00",
        },
        "headway_minutes": 8,
        "avg_speed_kmh": 38.0,
        "cashless_fare_by_hops": {"1": 6000},
    },
}


def _network(*routes: dict):
    return build_transit_network(CURATED, {"stops": STOPS, "routes": list(routes)})


EAST = _route("10", ["a", "b", "c"], [0, 4000, 8000])
NORTH = _route("20", ["b2", "d"], [0, 6000])


def _point(stop_id: str, label: str | None = None) -> TransportPoint:
    _, lat, lng = PLACES[stop_id]
    return TransportPoint(lat=lat, lng=lng, label=label)


def _find(network, origin: str, destination: str, *, at=MORNING, student=True, bus_pass=False):
    return find_transit_options(
        _point(origin),
        _point(destination, "{nhà}"),
        departure_time=at,
        is_student=student,
        has_bus_monthly_pass=bus_pass,
        has_metro_monthly_pass=False,
        network=network,
    )


def test_a_route_is_offered_only_in_its_driving_direction():
    network = _network(EAST)
    options, notice = _find(network, "a", "c")
    assert [option.id for option in options] == ["bus_10"]
    assert options[0].legs[0].distance_meters == 8000
    assert notice is None

    back, notice = _find(network, "c", "a")
    assert back == []
    assert "Chưa tìm được tuyến" in notice


def test_two_buses_are_joined_by_a_short_walk_and_both_fares_are_added():
    options, _ = _find(_network(EAST, NORTH), "a", "d")
    assert [option.id for option in options] == ["bus_10_bus_20"]
    option = options[0]
    assert [leg.mode for leg in option.legs] == ["bus", "walk", "bus"]
    assert option.legs[1].distance_meters == pytest.approx(260, abs=5)
    assert (option.fare.min_vnd, option.fare.max_vnd, option.fare.is_exact) == (6000, 6000, True)
    assert option.duration_minutes == sum(leg.duration_minutes for leg in option.legs) + 10


def test_a_transfer_is_shown_next_to_a_direct_bus_only_when_much_faster():
    detour = _route("30", ["a", "d"], [0, 30_000])
    similar = _route("31", ["a", "d"], [0, 11_000])
    assert [o.id for o in _find(_network(EAST, NORTH, detour), "a", "d")[0]] == ["bus_30", "bus_10_bus_20"]
    assert [o.id for o in _find(_network(EAST, NORTH, similar), "a", "d")[0]] == ["bus_31"]


def test_a_cheap_bus_is_offered_before_a_slightly_faster_commercial_one():
    city = [_route(code, ["a", "c"], [0, 9500]) for code in ("41", "42")]
    coach = _route("90", ["a", "c"], [0, 8000], fare_vnd=30_000)
    assert [o.id for o in _find(_network(coach, *city), "a", "c")[0]] == ["bus_41", "bus_42"]
    assert [o.id for o in _find(_network(coach), "a", "c")[0]] == ["bus_90"]


@pytest.mark.parametrize(
    ("fare", "student", "bus_pass", "expected"),
    [
        (6000, True, False, (3000, 3000, True)),
        (6000, False, False, (6000, 6000, True)),
        (6000, True, True, (0, 0, True)),
        # Commercial route: no student fare and no pass.
        (25000, True, True, (25000, 25000, False)),
        # Unknown fare: 8 km, so the regular fare would be 5,000.
        (None, True, False, (3000, 5000, False)),
        (None, False, False, (5000, 5000, False)),
    ],
)
def test_bus_fares(fare, student, bus_pass, expected):
    network = _network({**EAST, "fare_vnd": fare})
    option = _find(network, "a", "c", student=student, bus_pass=bus_pass)[0][0]
    assert (option.fare.min_vnd, option.fare.max_vnd, option.fare.is_exact) == expected
    assert bool(option.warnings) is not option.fare.is_exact


def test_a_far_stop_is_offered_with_the_walk_instead_of_hidden():
    options, notice = _find(_network(EAST), "a", "far")
    assert notice is None
    option = options[0]
    assert option.id == "bus_10"
    # C is 6 km from the destination in a straight line, 7.8 km on foot.
    assert option.legs[-1].mode == "walk"
    assert option.legs[-1].distance_meters == pytest.approx(7800, abs=20)
    assert option.warnings[0].startswith("Trạm ở xa: đi bộ khoảng 7.")
    assert "từ trạm C đến nơi" in option.warnings[0]

    near = _find(_network(EAST), "a", "c")[0][0]
    assert near.warnings == []


def test_a_close_stop_is_used_before_a_far_one():
    far_direct = _route("50", ["a", "far"], [0, 3000])
    near_direct = _route("51", ["a", "c"], [0, 9000])
    network = build_transit_network(CURATED, {"stops": PLACES, "routes": [far_direct, near_direct]})
    assert [o.id for o in _find(network, "a", "c")[0]] == ["bus_51"]


def test_a_transfer_nearby_and_a_direct_bus_further_away_are_both_offered():
    stops = {**STOPS, "a_far": _stop("A xa", -1.2, 0)}
    direct = _route("60", ["a_far", "d"], [0, 9000])
    network = build_transit_network(CURATED, {"stops": stops, "routes": [EAST, NORTH, direct]})
    options, _ = _find(network, "a", "d")
    assert [option.id for option in options] == ["bus_60", "bus_10_bus_20"]
    assert "Trạm ở xa" in options[0].warnings[0]
    assert options[1].warnings == []


def test_a_second_bus_replaces_a_long_walk_at_the_end():
    last_part = _route("80", ["c", "far"], [0, 6000])
    network = build_transit_network(CURATED, {"stops": PLACES, "routes": [EAST, last_part]})
    options, _ = _find(network, "a", "far")
    assert [option.id for option in options] == ["bus_10_bus_80"]
    assert options[0].warnings == []


def test_a_bus_slower_than_walking_is_offered_with_a_note():
    slow = _route("40", ["a", "a2"], [0, 1000], headway_minutes=60)
    stops = {**STOPS, "a2": _stop("A2", 0, 1)}
    network = build_transit_network(CURATED, {"stops": stops, "routes": [slow]})
    options, _ = find_transit_options(
        _point("a"),
        TransportPoint(lat=stops["a2"][1], lng=stops["a2"][2]),
        departure_time=MORNING,
        is_student=True,
        has_bus_monthly_pass=False,
        has_metro_monthly_pass=False,
        network=network,
    )
    assert [option.id for option in options] == ["bus_40"]
    assert "Đi bộ thẳng đến nơi có thể nhanh hơn, khoảng 17 phút." in options[0].warnings


def test_each_missing_result_has_its_own_reason():
    network = _network(EAST)
    assert "ngoài giờ chạy lúc 21:00" in _find(network, "a", "c", at=MORNING.replace(hour=21))[1]
    assert "ngoài giờ hoạt động" in _find(network, "a", "c", at=MORNING.replace(hour=2))[1]
    assert "đi bộ ít hơn" in _find(network, "c", "a")[1]


def test_a_long_walk_that_misses_the_last_bus_is_not_offered():
    stops = {**STOPS, "a_far": _stop("A xa", -2, 0)}
    route = _route("70", ["a_far", "d"], [0, 9000])  # the last bus leaves at 20:00
    network = build_transit_network(CURATED, {"stops": stops, "routes": [route]})
    # The walk to the stop takes about 35 minutes.
    in_time = _find(network, "a", "d", at=MORNING.replace(hour=19, minute=0))
    too_late = _find(network, "a", "d", at=MORNING.replace(hour=19, minute=40))
    assert [option.id for option in in_time[0]] == ["bus_70"]
    assert too_late == ([], "Các tuyến phù hợp đã ngoài giờ chạy lúc 19:40.")


def test_a_label_with_braces_is_shown_as_typed():
    options = find_transit_options(
        _point("a"),
        TransportPoint(lat=STOPS["c"][1] + 0.1 * _KM, lng=STOPS["c"][2], label="{nhà}"),
        departure_time=MORNING,
        is_student=True,
        has_bus_monthly_pass=False,
        has_metro_monthly_pass=False,
        network=_network(EAST),
    )[0]
    assert options[0].legs[-1].instruction == "Đi bộ 130 m đến {nhà}"
