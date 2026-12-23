"""Local HCMC bus & Metro Line 1 router and Fare Estimate calculator (#131)."""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass

from app.transport.schemas import (
    FareEstimate,
    TransitLeg,
    TransportOption,
    TransportPoint,
)
from app.transport.transit_network import (
    MAX_SUBSIDIZED_FARE_VND,
    TransitLine,
    TransitNetwork,
    load_transit_network,
)
from app.transport.walking import WALKING_DETOUR_FACTOR, WALKING_SPEED_KMH, haversine_meters

_VN_TZ = dt.timezone(dt.timedelta(hours=7))
# Straight-line meters to a stop. Wider circles are searched only when a closer one has no direct
# trip; the student decides whether the walk is acceptable, so a far stop is shown with a warning.
_NEARBY_STOP_METERS = 700
_WIDER_STOP_METERS = (1_500, 3_000, 6_000, 12_000)
_MAX_DIRECT_BUS_OPTIONS = 2
# A change of vehicle is only worth showing next to a direct trip when it saves this much time.
_MIN_TRANSFER_SAVING_MINUTES = 10
_WALK_METERS_PER_MINUTE = WALKING_SPEED_KMH * 1000.0 / 60.0

_STUDENT_FARE_VND = 3_000


@dataclass(frozen=True)
class _Ride:
    line: TransitLine
    board: int
    alight: int

    @property
    def board_stop(self) -> str:
        return self.line.stop_ids[self.board]

    @property
    def alight_stop(self) -> str:
        return self.line.stop_ids[self.alight]

    @property
    def minutes(self) -> float:
        return self.line.wait_minutes + self.line.ride_minutes(self.board, self.alight)


@dataclass(frozen=True)
class _Trip:
    """One or two rides, with the straight-line meters walked before, between, and after them."""

    rides: tuple[_Ride, ...]
    walks_m: tuple[int, ...]

    @property
    def minutes(self) -> float:
        return sum(ride.minutes for ride in self.rides) + sum(map(_walk_minutes, self.walks_m))

    @property
    def cost(self) -> float:
        """Minutes plus the fare penalty; used only to choose between trips."""
        return self.minutes + sum(ride.line.fare_penalty_minutes for ride in self.rides)


@dataclass(frozen=True)
class _Reached:
    """A stop on a line reached from the origin. Costs are minutes plus the fare penalty."""

    cost: float
    board: int


@dataclass(frozen=True)
class _Onward:
    """The best ride from a stop to the destination, wait and last walk included in the cost."""

    cost: float
    ride: _Ride


@dataclass(frozen=True)
class _Best:
    """The best stop found so far while moving along one line."""

    cost: float
    position: int


@dataclass(frozen=True)
class _Transfer:
    cost: float
    first: _Ride
    second: _Ride
    walk_m: int


def _to_vn_datetime(value: dt.datetime) -> dt.datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=dt.timezone.utc).astimezone(_VN_TZ)
    return value.astimezone(_VN_TZ)


def _parse_hhmm(hhmm: str) -> int:
    hour, minute = hhmm.split(":")
    return int(hour) * 60 + int(minute)


def _is_operating(
    line: TransitLine, network: TransitNetwork, vn_dt: dt.datetime, minutes_later: float = 0.0
) -> bool:
    start, end = line.operating_start, line.operating_end
    if line.mode == "metro" and vn_dt.weekday() >= 4:  # Fri=4, Sat=5, Sun=6
        hours = network.metro["operating_hours"]
        start, end = hours["fri_sun_start"], hours["fri_sun_end"]
    now = vn_dt.hour * 60 + vn_dt.minute
    return _parse_hhmm(start) <= now and now + minutes_later <= _parse_hhmm(end)


def _catches_every_ride(trip: _Trip, network: TransitNetwork, vn_dt: dt.datetime) -> bool:
    """Check that each line is still running when the student reaches its stop."""
    elapsed = 0.0
    for walk_m, ride in zip(trip.walks_m, trip.rides, strict=False):
        elapsed += _walk_minutes(walk_m)
        if not _is_operating(ride.line, network, vn_dt, elapsed):
            return False
        elapsed += ride.minutes
    return True


def _walk_minutes(straight_m: float) -> float:
    return straight_m * WALKING_DETOUR_FACTOR / _WALK_METERS_PER_MINUTE


def _walk_leg_metrics(straight_m: int) -> tuple[int, int]:
    walk_m = round(straight_m * WALKING_DETOUR_FACTOR)
    return walk_m, 0 if walk_m == 0 else max(1, round(walk_m / _WALK_METERS_PER_MINUTE))


def _bus_fare(line: TransitLine, *, is_student: bool, has_bus_monthly_pass: bool) -> FareEstimate:
    if line.fare_vnd is not None and line.fare_vnd > MAX_SUBSIDIZED_FARE_VND:
        # Student fares and bus passes are for subsidized routes only.
        return FareEstimate(min_vnd=line.fare_vnd, max_vnd=line.fare_vnd, is_exact=False)

    regular = line.fare_vnd
    if regular is None:
        regular = 5_000 if line.length_km < 15.0 else 6_000 if line.length_km <= 25.0 else 7_000
    fare = 0 if has_bus_monthly_pass else _STUDENT_FARE_VND if is_student else regular
    if line.fare_vnd is None:
        # The discount may not apply either, so show up to the regular fare.
        return FareEstimate(min_vnd=fare, max_vnd=regular, is_exact=False)
    return FareEstimate(min_vnd=fare, max_vnd=fare, is_exact=True)


def _fare_warnings(line: TransitLine) -> list[str]:
    if line.mode == "metro":
        return []
    if line.fare_vnd is None:
        return [f"Chưa có giá vé chính xác của tuyến {line.code}, đây là mức ước tính."]
    if line.fare_vnd > MAX_SUBSIDIZED_FARE_VND:
        return [
            f"Tuyến {line.code} không trợ giá: đây là giá đi cả tuyến, đi chặng ngắn có thể rẻ hơn."
        ]
    return []


def _metro_fare(network: TransitNetwork, hops: int, *, has_metro_monthly_pass: bool) -> FareEstimate:
    fare = 0 if has_metro_monthly_pass else int(network.metro["cashless_fare_by_hops"][str(hops)])
    return FareEstimate(min_vnd=fare, max_vnd=fare, is_exact=True)


def _reach_from_origin(
    network: TransitNetwork, access: dict[str, int], active: set[int]
) -> dict[int, dict[int, _Reached]]:
    """For each line, map every stop position to its cost and the best place to board."""
    boards: dict[int, dict[int, int]] = defaultdict(dict)
    for stop_id, walk_m in access.items():
        for line_index, position in network.lines_by_stop.get(stop_id, ()):
            if line_index in active:
                boards[line_index][position] = walk_m

    reached: dict[int, dict[int, _Reached]] = {}
    for line_index, positions in boards.items():
        line = network.lines[line_index]
        fixed_cost = line.wait_minutes + line.fare_penalty_minutes
        best: _Best | None = None
        by_position: dict[int, _Reached] = {}
        for position in range(min(positions), len(line.stop_ids)):
            minutes_at = line.offsets_m[position] / 1000.0 / line.speed_kmh * 60.0
            if best is not None:
                by_position[position] = _Reached(best.cost + minutes_at + fixed_cost, best.position)
            if position in positions:
                start = _walk_minutes(positions[position]) - minutes_at
                if best is None or start < best.cost:
                    best = _Best(start, position)
        reached[line_index] = by_position
    return reached


def _reach_to_destination(
    network: TransitNetwork, egress: dict[str, int], active: set[int]
) -> dict[str, _Onward]:
    """Map each stop to the best ride that ends near the destination, wait and walk included."""
    alights: dict[int, dict[int, int]] = defaultdict(dict)
    for stop_id, walk_m in egress.items():
        for line_index, position in network.lines_by_stop.get(stop_id, ()):
            if line_index in active:
                alights[line_index][position] = walk_m

    by_stop: dict[str, _Onward] = {}
    for line_index, positions in alights.items():
        line = network.lines[line_index]
        fixed_cost = line.wait_minutes + line.fare_penalty_minutes
        best: _Best | None = None
        for position in range(max(positions), -1, -1):
            minutes_at = line.offsets_m[position] / 1000.0 / line.speed_kmh * 60.0
            if best is not None:
                cost = best.cost - minutes_at + fixed_cost
                stop_id = line.stop_ids[position]
                if stop_id not in by_stop or cost < by_stop[stop_id].cost:
                    by_stop[stop_id] = _Onward(cost, _Ride(line, position, best.position))
            if position in positions:
                end = _walk_minutes(positions[position]) + minutes_at
                if best is None or end < best.cost:
                    best = _Best(end, position)
    return by_stop


def _find_trips(
    network: TransitNetwork,
    access: dict[str, int],
    egress: dict[str, int],
    is_active: Callable[[TransitLine], bool],
) -> tuple[list[_Trip], _Trip | None]:
    """Return the best direct trip per route code, best first, and the best one-transfer trip."""
    active = {index for index, line in enumerate(network.lines) if is_active(line)}
    outbound = _reach_from_origin(network, access, active)

    direct: dict[str, _Trip] = {}
    for line_index, by_position in outbound.items():
        line = network.lines[line_index]
        for position, reached in by_position.items():
            walk_out = egress.get(line.stop_ids[position])
            if walk_out is None:
                continue
            ride = _Ride(line, reached.board, position)
            trip = _Trip((ride,), (access[ride.board_stop], walk_out))
            if line.code not in direct or trip.cost < direct[line.code].cost:
                direct[line.code] = trip

    inbound = _reach_to_destination(network, egress, active)
    best: _Transfer | None = None
    for line_index, by_position in outbound.items():
        line = network.lines[line_index]
        for position, reached in by_position.items():
            if best is not None and reached.cost >= best.cost:
                continue
            for stop_id, transfer_m in network.transfers_from(line.stop_ids[position]).items():
                onward = inbound.get(stop_id)
                if onward is None or onward.ride.line.code == line.code:
                    continue
                total = reached.cost + _walk_minutes(transfer_m) + onward.cost
                if best is None or total < best.cost:
                    best = _Transfer(total, _Ride(line, reached.board, position), onward.ride, transfer_m)

    transfer = None
    if best is not None:
        transfer = _Trip(
            (best.first, best.second),
            (access[best.first.board_stop], best.walk_m, egress[best.second.alight_stop]),
        )
    return sorted(direct.values(), key=lambda trip: trip.cost), transfer


def _walk_leg(
    straight_m: int, target: str, from_stop: str | None, to_stop: str | None, prefix: str = "Đi bộ"
) -> list[TransitLeg]:
    walk_m, minutes = _walk_leg_metrics(straight_m)
    if walk_m == 0:
        return []
    return [
        TransitLeg(
            mode="walk",
            instruction=f"{prefix} {walk_m} m {target}",
            distance_meters=walk_m,
            duration_minutes=minutes,
            from_stop=from_stop,
            to_stop=to_stop,
        )
    ]


def _ride_leg(ride: _Ride, network: TransitNetwork) -> TransitLeg:
    board, alight = network.stops[ride.board_stop].name, network.stops[ride.alight_stop].name
    hops = ride.alight - ride.board
    vehicle = f"Metro {ride.line.code}" if ride.line.mode == "metro" else f"xe buýt {ride.line.code}"
    return TransitLeg(
        mode=ride.line.mode,
        instruction=f"Đi {vehicle} từ {board} đến {alight} ({hops} trạm)",
        distance_meters=ride.line.ride_meters(ride.board, ride.alight),
        duration_minutes=ride.line.ride_minutes(ride.board, ride.alight),
        route_code=ride.line.code,
        from_stop=board,
        to_stop=alight,
    )


def _option_labels(rides: tuple[_Ride, ...]) -> tuple[str, str, str]:
    """Return (id, provider, title). Ids stay stable because the app and tests refer to them."""
    if len(rides) == 1:
        line = rides[0].line
        if line.mode == "metro":
            return "metro_m1", "HURC1", "Metro Tuyến 1 (Bến Thành – Suối Tiên)"
        return f"bus_{line.code}", f"Xe buýt {line.code}", f"Xe buýt {line.code} ({line.name})"
    ids = [("metro_" if r.line.mode == "metro" else "bus_") + r.line.code.lower() for r in rides]
    providers = ["Metro M1" if r.line.mode == "metro" else f"Buýt {r.line.code}" for r in rides]
    titles = ["Metro Tuyến 1" if r.line.mode == "metro" else f"Xe buýt {r.line.code}" for r in rides]
    return "_".join(ids), " + ".join(providers), " + ".join(titles)


def _build_option(
    trip: _Trip,
    network: TransitNetwork,
    destination: TransportPoint,
    origin: TransportPoint,
    *,
    is_student: bool,
    has_bus_monthly_pass: bool,
    has_metro_monthly_pass: bool,
) -> TransportOption:
    def place(stop_id: str) -> str:
        return network.stops[stop_id].name

    rides = trip.rides
    first_stop, last_stop = place(rides[0].board_stop), place(rides[-1].alight_stop)
    legs = _walk_leg(trip.walks_m[0], f"đến {first_stop}", origin.label, first_stop)
    for index, ride in enumerate(rides):
        if index > 0:
            here, there = place(rides[index - 1].alight_stop), place(ride.board_stop)
            legs += _walk_leg(
                trip.walks_m[index], f"sang {there}", here, there, "Chuyển tuyến: đi bộ"
            )
        legs.append(_ride_leg(ride, network))
    legs += _walk_leg(
        trip.walks_m[-1],
        f"đến {destination.label or 'điểm đến'}",
        last_stop,
        destination.label,
    )

    fares = [
        _metro_fare(network, r.alight - r.board, has_metro_monthly_pass=has_metro_monthly_pass)
        if r.line.mode == "metro"
        else _bus_fare(r.line, is_student=is_student, has_bus_monthly_pass=has_bus_monthly_pass)
        for r in rides
    ]
    option_id, provider, title = _option_labels(rides)
    return TransportOption(
        id=option_id,
        mode="metro" if any(r.line.mode == "metro" for r in rides) else "bus",
        provider=provider,
        title=title,
        distance_meters=sum(leg.distance_meters for leg in legs),
        duration_minutes=sum(leg.duration_minutes for leg in legs)
        + sum(r.line.wait_minutes for r in rides),
        fare=FareEstimate(
            min_vnd=sum(fare.min_vnd for fare in fares),
            max_vnd=sum(fare.max_vnd for fare in fares),
            is_exact=all(fare.is_exact for fare in fares),
        ),
        budget_fit="within_budget",
        budget_impact_percent=0,
        savings_vs_fastest_vnd=0,
        badges=[],
        warnings=[warning for ride in rides for warning in _fare_warnings(ride.line)],
        legs=legs,
    )


def _select_trips(direct: list[_Trip], transfer: _Trip | None) -> list[_Trip]:
    metro = [trip for trip in direct if trip.rides[0].line.mode == "metro"]
    buses = [trip for trip in direct if trip.rides[0].line.mode == "bus"]
    selected = metro + buses[:_MAX_DIRECT_BUS_OPTIONS]
    if transfer is not None and (
        not selected
        or transfer.minutes + _MIN_TRANSFER_SAVING_MINUTES <= min(t.minutes for t in selected)
        # Changing vehicles can be the better choice when the direct trip needs a longer walk.
        or min(sum(t.walks_m) for t in selected) > sum(transfer.walks_m) + _NEARBY_STOP_METERS
    ):
        selected.append(transfer)
    return selected


def _search(
    network: TransitNetwork,
    origin: TransportPoint,
    destination: TransportPoint,
    vn_dt: dt.datetime | None,
) -> list[_Trip]:
    """Look around both ends in growing circles until there is a direct trip or a wider transfer.

    Without vn_dt, operating hours are ignored.
    """

    def is_active(line: TransitLine) -> bool:
        return vn_dt is None or _is_operating(line, network, vn_dt)

    def is_useful(trip: _Trip) -> bool:
        # A ride that needs as much walking as going on foot is no help.
        return sum(trip.walks_m) < whole_way_m and (
            vn_dt is None or _catches_every_ride(trip, network, vn_dt)
        )

    whole_way_m = haversine_meters(origin.lat, origin.lng, destination.lat, destination.lng)
    transfer: _Trip | None = None
    for radius_m in (_NEARBY_STOP_METERS, *_WIDER_STOP_METERS):
        access = network.stops_near(origin.lat, origin.lng, radius_m)
        egress = network.stops_near(destination.lat, destination.lng, radius_m)
        direct, wider_transfer = _find_trips(network, access, egress, is_active)
        direct = [trip for trip in direct if is_useful(trip)]
        if transfer is None and wider_transfer is not None and is_useful(wider_transfer):
            transfer = wider_transfer
        if direct or (transfer is not None and radius_m > _NEARBY_STOP_METERS):
            return _select_trips(direct, transfer)
    return []


def _walk_warnings(trip: _Trip, network: TransitNetwork, walk_all_the_way: float) -> list[str]:
    warnings: list[str] = []
    ends = (
        (trip.walks_m[0], f"đến trạm {network.stops[trip.rides[0].board_stop].name}"),
        (trip.walks_m[-1], f"từ trạm {network.stops[trip.rides[-1].alight_stop].name} đến nơi"),
    )
    for straight_m, where in ends:
        if straight_m > _NEARBY_STOP_METERS:
            walk_m, minutes = _walk_leg_metrics(straight_m)
            distance = f"{walk_m:,}".replace(",", ".")
            warnings.append(f"Trạm ở xa: đi bộ khoảng {distance} m ({minutes} phút) {where}.")
    if trip.minutes >= walk_all_the_way:
        warnings.append(f"Đi bộ thẳng đến nơi có thể nhanh hơn, khoảng {round(walk_all_the_way)} phút.")
    return warnings


def find_transit_options(
    origin: TransportPoint,
    destination: TransportPoint,
    *,
    departure_time: dt.datetime,
    is_student: bool,
    has_bus_monthly_pass: bool,
    has_metro_monthly_pass: bool,
    network: TransitNetwork | None = None,
) -> tuple[list[TransportOption], str | None]:
    """Find direct and one-transfer bus & Metro options, or explain why there are none."""
    net = network or load_transit_network()
    vn_dt = _to_vn_datetime(departure_time)
    clock = vn_dt.strftime("%H:%M")

    if not any(_is_operating(line, net, vn_dt) for line in net.lines):
        return [], (
            f"Hiện tại ({clock}) ngoài giờ hoạt động của xe buýt và Metro Tuyến 1; "
            "các tuyến công cộng tạm ẩn."
        )

    trips = _search(net, origin, destination, vn_dt)
    if trips:
        walk_all_the_way = _walk_minutes(
            haversine_meters(origin.lat, origin.lng, destination.lat, destination.lng)
        )
        options = []
        for trip in trips:
            option = _build_option(
                trip,
                net,
                destination,
                origin,
                is_student=is_student,
                has_bus_monthly_pass=has_bus_monthly_pass,
                has_metro_monthly_pass=has_metro_monthly_pass,
            )
            option.warnings = _walk_warnings(trip, net, walk_all_the_way) + option.warnings
            options.append(option)
        return options, None

    if _search(net, origin, destination, None):
        return [], f"Các tuyến phù hợp đã ngoài giờ chạy lúc {clock}."
    return [], (
        "Chưa tìm được tuyến xe buýt hoặc Metro giúp bạn đi bộ ít hơn, "
        "kể cả khi chuyển tuyến một lần."
    )
