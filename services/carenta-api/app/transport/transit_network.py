"""Load the local HCMC transit network: bus routes from OpenStreetMap plus the curated Metro Line 1."""

from __future__ import annotations

import json
import math
from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property, lru_cache
from pathlib import Path
from typing import Any, Literal

from app.transport.walking import haversine_meters

_DATA_DIR = Path(__file__).resolve().parent / "data"
_CURATED_PATH = _DATA_DIR / "hcmc_transit_network.json"
_OSM_BUS_PATH = _DATA_DIR / "hcmc_osm_bus_network.json"

MAX_TRANSFER_WALK_METERS = 300
_BUS_SPEED_KMH = 18.0
_GRID_DEGREES = 0.01
# City-subsidized routes cost 5,000, 6,000 or 7,000 VND; anything above is a commercial route.
MAX_SUBSIDIZED_FARE_VND = 7_000
_METERS_PER_DEGREE = 111_000.0

# Used only for the few OSM routes that do not state an interval.
_DEFAULT_HEADWAY_MINUTES = 30


@dataclass(frozen=True)
class TransitStop:
    name: str
    lat: float
    lng: float


@dataclass(frozen=True)
class TransitLine:
    """One direction of a bus route or of Metro Line 1."""

    code: str
    name: str
    mode: Literal["bus", "metro"]
    stop_ids: tuple[str, ...]
    offsets_m: tuple[float, ...]
    speed_kmh: float
    headway_minutes: int
    operating_start: str
    operating_end: str
    # Regular one-way bus fare; None when no source states it. Metro fares depend on the stations.
    fare_vnd: int | None = None

    @property
    def length_km(self) -> float:
        return self.offsets_m[-1] / 1000.0

    @property
    def wait_minutes(self) -> int:
        return self.headway_minutes // 2

    @property
    def fare_penalty_minutes(self) -> float:
        """Rank a commercial route as if each 1,000 VND above the subsidized fare took a minute."""
        return max(0, (self.fare_vnd or 0) - MAX_SUBSIDIZED_FARE_VND) / 1_000.0

    def ride_meters(self, board: int, alight: int) -> int:
        return round(self.offsets_m[alight] - self.offsets_m[board])

    def ride_minutes(self, board: int, alight: int) -> int:
        return max(2, round(self.ride_meters(board, alight) / 1000.0 / self.speed_kmh * 60.0))


@dataclass(frozen=True)
class TransitNetwork:
    stops: dict[str, TransitStop]
    lines: tuple[TransitLine, ...]
    metro: dict[str, Any]

    @cached_property
    def _grid(self) -> dict[tuple[int, int], list[str]]:
        grid: dict[tuple[int, int], list[str]] = defaultdict(list)
        for stop_id, stop in self.stops.items():
            grid[_cell(stop.lat, stop.lng)].append(stop_id)
        return grid

    @cached_property
    def lines_by_stop(self) -> dict[str, list[tuple[int, int]]]:
        """Map each stop to the (line index, position) pairs that serve it."""
        by_stop: dict[str, list[tuple[int, int]]] = defaultdict(list)
        for line_index, line in enumerate(self.lines):
            for position, stop_id in enumerate(line.stop_ids):
                by_stop[stop_id].append((line_index, position))
        return by_stop

    @cached_property
    def _transfer_cache(self) -> dict[str, dict[str, int]]:
        return {}

    def stops_near(self, lat: float, lng: float, max_meters: int) -> dict[str, int]:
        """Return {stop_id: straight-line meters} for every stop within max_meters."""
        reach = math.ceil(max_meters / _METERS_PER_DEGREE / _GRID_DEGREES)
        row, col = _cell(lat, lng)
        found: dict[str, int] = {}
        for r in range(row - reach, row + reach + 1):
            for c in range(col - reach, col + reach + 1):
                for stop_id in self._grid.get((r, c), ()):
                    stop = self.stops[stop_id]
                    distance = haversine_meters(lat, lng, stop.lat, stop.lng)
                    if distance <= max_meters:
                        found[stop_id] = distance
        return found

    def transfers_from(self, stop_id: str) -> dict[str, int]:
        """Return the stops within transfer distance, including the stop itself."""
        cached = self._transfer_cache.get(stop_id)
        if cached is None:
            stop = self.stops[stop_id]
            cached = self.stops_near(stop.lat, stop.lng, MAX_TRANSFER_WALK_METERS)
            self._transfer_cache[stop_id] = cached
        return cached


def _cell(lat: float, lng: float) -> tuple[int, int]:
    return math.floor(lat / _GRID_DEGREES), math.floor(lng / _GRID_DEGREES)


def _straight_offsets(stop_ids: tuple[str, ...], stops: dict[str, TransitStop]) -> tuple[float, ...]:
    offsets = [0.0]
    for previous_id, current_id in zip(stop_ids, stop_ids[1:], strict=False):
        previous, current = stops[previous_id], stops[current_id]
        offsets.append(
            offsets[-1] + haversine_meters(previous.lat, previous.lng, current.lat, current.lng)
        )
    return tuple(offsets)


def build_transit_network(curated: dict[str, Any], osm: dict[str, Any]) -> TransitNetwork:
    """Join the OSM bus routes with both directions of Metro Line 1."""
    stops = {
        stop_id: TransitStop(str(stop["name"]), float(stop["lat"]), float(stop["lng"]))
        for stop_id, stop in curated["stops"].items()
    }
    stops.update(
        (stop_id, TransitStop(str(name), float(lat), float(lng)))
        for stop_id, (name, lat, lng) in osm["stops"].items()
    )

    known_fares: dict[str, int] = curated["bus_fares_vnd"]
    lines = [
        TransitLine(
            code=route["code"],
            name=route["name"],
            mode="bus",
            stop_ids=tuple(route["stop_ids"]),
            offsets_m=tuple(route["offsets_m"]),
            speed_kmh=_BUS_SPEED_KMH,
            headway_minutes=route["headway_minutes"] or _DEFAULT_HEADWAY_MINUTES,
            operating_start=route["operating_start"],
            operating_end=route["operating_end"],
            fare_vnd=route["fare_vnd"] or known_fares.get(route["code"]),
        )
        for route in osm["routes"]
    ]

    metro = curated["metro_line_1"]
    stations = tuple(metro["station_ids"])
    lines += [
        TransitLine(
            code=metro["code"],
            name=metro["name"],
            mode="metro",
            stop_ids=stop_ids,
            offsets_m=_straight_offsets(stop_ids, stops),
            speed_kmh=float(metro["avg_speed_kmh"]),
            headway_minutes=int(metro["headway_minutes"]),
            operating_start=metro["operating_hours"]["mon_thu_start"],
            operating_end=metro["operating_hours"]["mon_thu_end"],
        )
        for stop_ids in (stations, stations[::-1])
    ]
    return TransitNetwork(stops=stops, lines=tuple(lines), metro=metro)


@lru_cache(maxsize=1)
def load_curated_network() -> dict[str, Any]:
    """Load Metro Line 1 and the bus fares that OSM does not state."""
    return json.loads(_CURATED_PATH.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_osm_bus_network() -> dict[str, Any]:
    """Load the bus stops and routes extracted by scripts/build_hcmc_bus_network.py."""
    return json.loads(_OSM_BUS_PATH.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_transit_network() -> TransitNetwork:
    """Build the routable network once per process."""
    return build_transit_network(load_curated_network(), load_osm_bus_network())
