#!/usr/bin/env python3
"""Build the HCMC bus network used by the transport router from OpenStreetMap.

Run from the repository root:

    python scripts/build_hcmc_bus_network.py

The data is © OpenStreetMap contributors, available under the Open Database
License (ODbL) 1.0: https://www.openstreetmap.org/copyright
"""

from __future__ import annotations

import argparse
import itertools
import json
import math
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
OUTPUT_PATH = (
    REPO_ROOT / "services" / "carenta-api" / "app" / "transport" / "data" / "hcmc_osm_bus_network.json"
)
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# South, west, north, east of the routes that serve TP.HCM.
BOUNDING_BOX = "10.35,106.35,11.20,107.05"
# Neighbouring provinces reuse the same route numbers, so only this network is kept.
NETWORK = "Xe buýt Thành phố Hồ Chí Minh"
QUERY = (
    f'[out:json][timeout:180];relation[type=route][route=bus][network="{NETWORK}"]({BOUNDING_BOX})->.r;'
    ".r out body;node(r.r);out;way(r.r);out skel geom;"
)
MIN_STOPS = 5
# Coaches to other provinces share the network name but are no use for a trip inside the city.
MAX_CITY_FARE_VND = 50_000
# A stop further than this from the mapped road is left out.
MAX_STOP_OFFSET_METERS = 60.0
# Buses stop on the right, so a pass with the stop on its left is probably the way back.
LEFT_SIDE_PENALTY_METERS = 40.0
# A longer hole in the mapped road makes the order and distance of the stops unreliable.
MAX_ROAD_GAP_METERS = 1_500.0
MAX_ROAD_GAP_SHARE = 0.1
MIN_PLACED_STOP_SHARE = 0.7
# Ways that do not touch start a new section; sections are sometimes stored in the wrong order.
SECTION_BREAK_METERS = 30.0
# A section this short that lies away from the others was added to the route by mistake.
STRAY_SECTION_METERS = 300.0
MAX_SECTIONS_TO_REORDER = 6
MIN_ROUTES = 200
RETRY_WAITS_SECONDS = (0, 30, 60, 120, 240)

_DAILY_HOURS = re.compile(r"Mo-Su (\d{2}:\d{2})-(\d{2}:\d{2})")
_INTERVAL = re.compile(r"(\d{2}):(\d{2})")
_CHARGE = re.compile(r"(\d+) VND")
_SPACES = re.compile(r"[\s\u200b]+")
_METERS_PER_DEGREE = 111_195.0
_METERS_PER_DEGREE_LNG = _METERS_PER_DEGREE * math.cos(math.radians(10.8))

Point = tuple[float, float]


def fetch_overpass() -> dict[str, Any]:
    """Download the routes, waiting longer after each refusal as the public server asks."""
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for wait in RETRY_WAITS_SECONDS:
        time.sleep(wait)
        request = urllib.request.Request(
            OVERPASS_URL, body, {"User-Agent": "hcmc-bus-network-builder/1.0"}
        )
        try:
            with urllib.request.urlopen(request, timeout=200) as response:
                payload = json.load(response)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            print(f"Overpass did not answer ({error}); trying again.", file=sys.stderr)
            continue
        # Overpass reports a partial result as HTTP 200 with a remark.
        if "remark" not in payload:
            return payload
        print(f"Overpass stopped early ({payload['remark']}); trying again.", file=sys.stderr)
    raise SystemExit("Overpass is busy. The existing file was not changed; try again later.")


def _clean(text: str) -> str:
    return _SPACES.sub(" ", text).strip()


def _headway_minutes(interval: str | None) -> int | None:
    """Return the middle of an OSM interval such as '00:10-00:20'."""
    minutes = [int(h) * 60 + int(m) for h, m in _INTERVAL.findall(interval or "")]
    return round(statistics.mean(minutes)) if minutes else None


def _fares_by_code(relations: list[dict[str, Any]]) -> dict[str, int]:
    """Use the higher fare when the two directions of a route disagree."""
    fares: dict[str, int] = defaultdict(int)
    for relation in relations:
        tags = relation["tags"]
        match = _CHARGE.fullmatch(tags.get("charge", ""))
        if match:
            fares[tags["ref"]] = max(fares[tags["ref"]], int(match.group(1)))
    return fares


def _to_point(lat: float, lng: float) -> Point:
    """Project to meters; accurate enough within one city."""
    return lng * _METERS_PER_DEGREE_LNG, lat * _METERS_PER_DEGREE


def _join_ways(ways: list[list[Point]]) -> tuple[list[Point], float]:
    """Join the ways of a route in driving order; also return the meters not covered by any way."""

    def gap(sections: tuple[list[Point], ...]) -> float:
        return sum(math.dist(a[-1], b[0]) for a, b in itertools.pairwise(sections))

    def arrange(sections: tuple[list[Point], ...]) -> tuple[list[Point], ...]:
        if len(sections) > MAX_SECTIONS_TO_REORDER:
            return sections
        return min(itertools.permutations(sections), key=gap)

    sections = arrange(tuple(_connected_sections(ways)))
    for section in sections:
        if len(sections) > 1 and _length(section) < STRAY_SECTION_METERS:
            others = arrange(tuple(other for other in sections if other is not section))
            if gap(others) + STRAY_SECTION_METERS < gap(sections):
                sections = others
    return [point for section in sections for point in section], gap(sections)


def _length(road: list[Point]) -> float:
    return sum(math.dist(a, b) for a, b in itertools.pairwise(road))


def _connected_sections(ways: list[list[Point]]) -> list[list[Point]]:
    """Turn each way to its driving direction and split the road where two ways do not touch."""
    sections: list[list[Point]] = []
    road: list[Point] = []
    for index, way in enumerate(ways):
        following = ways[index + 1] if index + 1 < len(ways) else None
        if way[0] == way[-1] and road and road[-1] in way:
            # Roundabout: drive from where the bus enters to where the next way leaves.
            start = way.index(road[-1])
            circle = way[start:-1] + way[: start + 1]
            exits = [i for i, point in enumerate(circle) if following and point in (following[0], following[-1])]
            road.extend(circle[1 : exits[0] + 1] if exits else [])
            continue
        if road and min(math.dist(road[-1], way[0]), math.dist(road[-1], way[-1])) > SECTION_BREAK_METERS:
            sections.append(road)
            road = []
        if not road:
            if following and way[0] in (following[0], following[-1]) and way[-1] not in (following[0], following[-1]):
                way = way[::-1]
            road = list(way)
            continue
        if math.dist(road[-1], way[-1]) < math.dist(road[-1], way[0]):
            way = way[::-1]
        road.extend(way[1:] if way[0] == road[-1] else way)
    return [*sections, road] if road else sections


def _passes(stop: Point, road: list[Point], offsets: list[float]) -> list[tuple[float, float]]:
    """Return (score, meters from the start) for each time the road passes the stop, best first."""
    x, y = stop
    reach = MAX_STOP_OFFSET_METERS
    passes: list[tuple[float, float]] = []
    for index in range(len(road) - 1):
        (ax, ay), (bx, by) = road[index], road[index + 1]
        if (ax < x - reach and bx < x - reach) or (ax > x + reach and bx > x + reach):
            continue
        if (ay < y - reach and by < y - reach) or (ay > y + reach and by > y + reach):
            continue
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        if length == 0.0:
            continue
        along = min(1.0, max(0.0, ((x - ax) * dx + (y - ay) * dy) / length**2))
        distance = math.hypot(ax + along * dx - x, ay + along * dy - y)
        if distance > reach:
            continue
        is_left = dx * (y - ay) - dy * (x - ax) > 0
        score = distance + (LEFT_SIDE_PENALTY_METERS if is_left else 0.0)
        offset = offsets[index] + along * length
        if passes and offset - passes[-1][1] < 2 * reach:
            passes[-1] = min(passes[-1], (score, offset))
        else:
            passes.append((score, offset))
    return sorted(passes)


def order_stops(
    stop_refs: list[int], points: dict[int, Point], road: list[Point]
) -> list[tuple[float, int]]:
    """Return (meters from the start, stop) in driving order; OSM members are often unordered."""
    offsets = [0.0, *itertools.accumulate(math.dist(a, b) for a, b in itertools.pairwise(road))]
    placed: list[tuple[float, int]] = []
    for ref, times in Counter(stop_refs).items():
        placed.extend((offset, ref) for _, offset in _passes(points[ref], road, offsets)[:times])
    return sorted(placed)


def build_network(payload: dict[str, Any]) -> tuple[dict[str, Any], Counter[str]]:
    """Return the dataset and how many route directions were skipped, by reason."""
    nodes = {
        element["id"]: element
        for element in payload["elements"]
        if element["type"] == "node" and element.get("tags", {}).get("name")
    }
    points = {ref: _to_point(node["lat"], node["lon"]) for ref, node in nodes.items()}
    ways = {
        element["id"]: [_to_point(point["lat"], point["lon"]) for point in element["geometry"]]
        for element in payload["elements"]
        if element["type"] == "way" and len(element.get("geometry", [])) > 1
    }
    relations = [
        element
        for element in payload["elements"]
        if element["type"] == "relation"
        and element["tags"].get("network") == NETWORK
        and element["tags"].get("ref")
    ]
    fares = _fares_by_code(relations)

    skipped: Counter[str] = Counter()
    used: set[int] = set()
    routes: list[dict[str, Any]] = []
    for relation in sorted(relations, key=lambda item: (item["tags"]["ref"], item["id"])):
        tags = relation["tags"]
        hours = _DAILY_HOURS.fullmatch(tags.get("opening_hours", ""))
        if tags.get("fee") == "no":
            skipped["free shuttle, may not be open to everyone"] += 1
            continue
        if hours is None:
            skipped["no daily timetable"] += 1
            continue
        if fares.get(tags["ref"], 0) > MAX_CITY_FARE_VND:
            skipped["coach to another province"] += 1
            continue
        road, gap_m = _join_ways(
            [
                ways[member["ref"]]
                for member in relation["members"]
                if member["type"] == "way" and member["ref"] in ways and "platform" not in member["role"]
            ]
        )
        if gap_m > max(MAX_ROAD_GAP_METERS, MAX_ROAD_GAP_SHARE * _length(road)):
            skipped["road not fully mapped"] += 1
            continue
        stop_refs = [m["ref"] for m in relation["members"] if m["type"] == "node" and m["ref"] in nodes]
        placed = order_stops(stop_refs, points, road)
        if len(placed) < max(MIN_STOPS, MIN_PLACED_STOP_SHARE * len(stop_refs)):
            skipped["stops not mapped"] += 1
            continue
        used.update(ref for _, ref in placed)
        routes.append(
            {
                "osm_id": relation["id"],
                "code": tags["ref"],
                "name": _clean(tags["name"]),
                "operating_start": hours.group(1),
                "operating_end": hours.group(2),
                "headway_minutes": _headway_minutes(tags.get("interval")),
                "fare_vnd": fares.get(tags["ref"]),
                "stop_ids": [str(ref) for _, ref in placed],
                "offsets_m": [round(offset - placed[0][0]) for offset, _ in placed],
            }
        )

    network = {
        "schema_version": 1,
        "region": "TP.HCM",
        "source": "OpenStreetMap",
        "attribution": "© OpenStreetMap contributors",
        "license": "ODbL-1.0",
        "license_url": "https://www.openstreetmap.org/copyright",
        "data_timestamp": payload["osm3s"]["timestamp_osm_base"],
        "stops": {
            str(stop_id): [
                _clean(nodes[stop_id]["tags"]["name"]),
                round(nodes[stop_id]["lat"], 5),
                round(nodes[stop_id]["lon"], 5),
            ]
            for stop_id in sorted(used)
        },
        "routes": routes,
    }
    return network, skipped


def render(network: dict[str, Any]) -> str:
    """Write one stop or route per line so that updates give a readable diff."""

    def compact(value: Any) -> str:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    head = [
        f"  {compact(key)}: {compact(value)}"
        for key, value in network.items()
        if key not in ("stops", "routes")
    ]
    stops = ",\n".join(f"    {compact(key)}: {compact(value)}" for key, value in network["stops"].items())
    routes = ",\n".join(f"    {compact(route)}" for route in network["routes"])
    head.append(f'  "stops": {{\n{stops}\n  }}')
    head.append(f'  "routes": [\n{routes}\n  ]')
    return "{\n" + ",\n".join(head) + "\n}\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--input", type=Path, help="use a saved Overpass response instead of downloading")
    args = parser.parse_args()

    payload = json.loads(args.input.read_text(encoding="utf-8")) if args.input else fetch_overpass()
    network, skipped = build_network(payload)
    if len(network["routes"]) < MIN_ROUTES:
        raise SystemExit(
            f"Only {len(network['routes'])} route directions found; the existing file was not changed."
        )
    OUTPUT_PATH.write_text(render(network), encoding="utf-8", newline="\n")
    print(
        f"Wrote {len(network['routes'])} route directions "
        f"({len({route['code'] for route in network['routes']})} routes) and {len(network['stops'])} stops."
    )
    for reason, count in skipped.most_common():
        print(f"Skipped {count}: {reason}")


if __name__ == "__main__":
    main()
