"""Unit tests for scripts/build_hcmc_bus_network.py. No network."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

_SCRIPT_PATH = Path(__file__).resolve().parents[3] / "scripts" / "build_hcmc_bus_network.py"
_STEP = 0.005  # about 550 m


def _load_builder():
    spec = importlib.util.spec_from_file_location("build_hcmc_bus_network", _SCRIPT_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = _load_builder()


def _node(ref: int, east: float, *, lat: float = 10.7699) -> dict:
    """A stop just south of an eastbound street, so on its right-hand side."""
    return {
        "type": "node",
        "id": ref,
        "lat": lat,
        "lon": 106.70 + east * _STEP,
        "tags": {"name": f"Trạm {ref}"},
    }


def _way(ref: int, start: float, end: float) -> dict:
    return {
        "type": "way",
        "id": ref,
        "geometry": [
            {"lat": 10.77, "lon": 106.70 + start * _STEP},
            {"lat": 10.77, "lon": 106.70 + end * _STEP},
        ],
    }


def _relation(*, stops: list[int], ways: list[int], **tags: str) -> dict:
    return {
        "type": "relation",
        "id": 900,
        "members": [{"type": "node", "ref": s, "role": "platform"} for s in stops]
        + [{"type": "way", "ref": w, "role": ""} for w in ways],
        "tags": {
            "network": builder.NETWORK,
            "ref": "45",
            "name": "Đông -  Tây",
            "opening_hours": "Mo-Su 04:45-22:00",
            "interval": "00:10-00:20",
            "charge": "6000 VND",
            "fee": "yes",
            **tags,
        },
    }


def _payload(*relations: dict, nodes: list[dict] | None = None, ways: list[dict] | None = None) -> dict:
    return {
        "osm3s": {"timestamp_osm_base": "2026-12-23T00:00:00Z"},
        "elements": [
            *relations,
            *(nodes or [_node(i, i) for i in range(1, 6)]),
            *(ways or [_way(1, 0, 3), _way(2, 6, 3)]),
        ],
    }


def test_shuffled_stops_are_put_in_driving_order_with_road_distances():
    # Way 2 is drawn against the driving direction, as is common in OSM.
    network, skipped = builder.build_network(_payload(_relation(stops=[4, 1, 5, 3, 2], ways=[1, 2])))

    route = network["routes"][0]
    assert route["stop_ids"] == ["1", "2", "3", "4", "5"]
    assert route["offsets_m"][0] == 0
    assert route["offsets_m"][-1] == pytest.approx(4 * _STEP * 109_200, rel=0.01)
    assert (route["name"], route["fare_vnd"], route["headway_minutes"]) == ("Đông - Tây", 6000, 15)
    assert (route["operating_start"], route["operating_end"]) == ("04:45", "22:00")
    assert not skipped


def test_a_street_driven_both_ways_uses_the_pass_with_the_stop_on_the_right():
    # Out along the street and back: stop 6 is on the north side, so it is served on the way back.
    nodes = [_node(i, i) for i in range(1, 6)] + [_node(6, 2.5, lat=10.7701)]
    network, _ = builder.build_network(
        _payload(
            _relation(stops=[1, 6, 2, 3, 4, 5], ways=[1, 2, 2, 1]),
            nodes=nodes,
        )
    )
    assert network["routes"][0]["stop_ids"] == ["1", "2", "3", "4", "5", "6"]


def test_road_sections_in_the_wrong_order_and_stray_pieces_are_repaired():
    first_half, second_half, stray = [1, 2], [3, 4], 5
    ways = [_way(1, 0, 1), _way(2, 1, 2.9), _way(3, 3, 4), _way(4, 4, 6), _way(5, 30, 30.2)]
    network, skipped = builder.build_network(
        _payload(
            _relation(stops=[1, 2, 3, 4, 5], ways=[*second_half, stray, *first_half]),
            ways=ways,
        )
    )
    assert not skipped
    route = network["routes"][0]
    assert route["stop_ids"] == ["1", "2", "3", "4", "5"]
    assert route["offsets_m"][-1] == pytest.approx(4 * _STEP * 109_200, rel=0.03)


def test_fares_use_the_higher_direction_and_stay_empty_when_unknown():
    stops, ways = [1, 2, 3, 4, 5], [1, 2]
    unknown = _relation(stops=stops, ways=ways, charge="")
    unknown["tags"]["ref"] = "99"
    network, _ = builder.build_network(
        _payload(
            {**_relation(stops=stops, ways=ways, charge="5000 VND"), "id": 1},
            {**_relation(stops=stops, ways=ways, charge="6000 VND"), "id": 2},
            unknown,
        )
    )
    fares = [(route["code"], route["fare_vnd"]) for route in network["routes"]]
    assert fares == [("45", 6000), ("45", 6000), ("99", None)]


@pytest.mark.parametrize(
    ("tags", "ways", "reason"),
    [
        ({"fee": "no"}, None, "free shuttle, may not be open to everyone"),
        ({"charge": "150000 VND"}, None, "coach to another province"),
        ({"opening_hours": "Mo-Fr 07:10,16:30"}, None, "no daily timetable"),
        ({}, [_way(1, 0, 1), _way(2, 5, 6)], "road not fully mapped"),
        ({}, [_way(1, 0, 1), _way(2, 1, 2)], "stops not mapped"),
    ],
)
def test_unusable_routes_are_skipped_with_a_reason(tags, ways, reason):
    relation = _relation(stops=[1, 2, 3, 4, 5], ways=[1, 2], **tags)
    network, skipped = builder.build_network(_payload(relation, ways=ways))
    assert network["routes"] == []
    assert network["stops"] == {}
    assert dict(skipped) == {reason: 1}


def test_routes_of_other_provinces_are_ignored():
    relation = _relation(stops=[1, 2, 3, 4, 5], ways=[1, 2], network="Xe buýt Đồng Nai")
    network, skipped = builder.build_network(_payload(relation))
    assert network["routes"] == []
    assert not skipped


def test_a_small_download_does_not_replace_the_existing_file(tmp_path, monkeypatch):
    output = tmp_path / "network.json"
    output.write_text("old", encoding="utf-8")
    source = tmp_path / "raw.json"
    source.write_text(json.dumps(_payload(_relation(stops=[1, 2, 3, 4, 5], ways=[1, 2]))), encoding="utf-8")
    monkeypatch.setattr(builder, "OUTPUT_PATH", output)
    monkeypatch.setattr("sys.argv", ["build", "--input", str(source)])

    with pytest.raises(SystemExit):
        builder.main()
    assert output.read_text(encoding="utf-8") == "old"

    monkeypatch.setattr(builder, "MIN_ROUTES", 1)
    builder.main()
    saved = json.loads(output.read_text(encoding="utf-8"))
    assert saved["license"] == "ODbL-1.0"
    assert len(saved["routes"]) == 1
