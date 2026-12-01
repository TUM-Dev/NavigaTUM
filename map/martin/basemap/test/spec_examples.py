# ruff: noqa: INP001 # A standalone script, not part of a package.
"""
Turn the examples of the Planetiler spec files here into test data for `shortbread.yaml`, and check it.

Adapted from martin's `tests/fixtures/osm/shortbread_examples.py`, `tests/fixtures/shapefile/ocean.py`, and
`crates/martin/tests/osm_shortbread_test.rs` (https://github.com/maplibre/martin, Apache License 2.0).

`write` writes `examples.osm.pbf` with one OSM object per `osm` example of `SPECS`, and `ocean.zip` with the record
of the `ocean` example.
Example `i` (from 0, in the order of `SPECS`, then of each file) is OSM id `i + 1`: a node for `point`, an open way for `line`, a closed way for
`polygon`, or a `type=boundary` relation of one closed way for a `polygon` with a `boundary` tag, as OSM has them.
Each geometry is 8 pixels wide at the lowest zoom its outputs expect, so `min_size` keeps it there.

`check` renders every example with `martin test run` and compares what martin makes of it with what the example
expects, as Planetiler's `verify` does. It exits with 1 when an example differs other than `INTENDED` says.

    uv run --no-project --with osmium --with pyyaml --with pyshp python -I map/martin/basemap/test/spec_examples.py write
    uv run --no-project --with osmium --with pyyaml --with pyshp python -I map/martin/basemap/test/spec_examples.py check
"""

import argparse
import io
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

import osmium
import shapefile
import yaml

HERE = Path(__file__).resolve().parent
# New examples go at the end of the last file, so the OSM ids of the others stay as they are.
SPECS = [HERE / "planetiler-examples.spec.yml", HERE / "navigatum-examples.spec.yml"]
CONFIG = HERE.parent / "shortbread.yaml"
PBF = HERE / "examples.osm.pbf"
OCEAN = HERE / "ocean.zip"
MAX_ZOOM = 15
MEMBER_WAYS = 100_000
NODES = 1_000_000

# Examples whose output differs from what they expect, with each difference `check` expects.
# navigatum-examples.spec.yml expects the new `min_height` of 0 where it is not a whole number (Planetiler gave 4),
# so that change is not listed here.
INTENDED = {
    # Planetiler failed this one too: `name` prefers `name:de`, as in every other layer.
    "boundary_labels": ["boundary_labels.name 'Name', got 'Name (de)'"],
}

type Example = dict[str, Any]
type Output = dict[str, Any]


class Yaml12Loader(yaml.SafeLoader):
    """Read scalars as YAML 1.2 does: `yes` and `no` are strings, `1.5E7` is a float."""


Yaml12Loader.yaml_implicit_resolvers = {
    key: [(tag, regex) for tag, regex in resolvers if tag not in {"tag:yaml.org,2002:bool", "tag:yaml.org,2002:float"}]
    for key, resolvers in yaml.SafeLoader.yaml_implicit_resolvers.items()
}
Yaml12Loader.add_implicit_resolver(
    "tag:yaml.org,2002:bool", re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$"), list("tTfF")
)
Yaml12Loader.add_implicit_resolver(
    "tag:yaml.org,2002:float",
    re.compile(r"^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*(?:[eE][-+]?[0-9]+)?|[0-9]+[eE][-+]?[0-9]+)$"),
    list("-+.0123456789"),
)


def examples() -> list[Example]:
    """Return the examples of the specs, with their tags as strings, as OSM has them, and the file of each."""
    out = []
    for spec in SPECS:
        # BaseLoader constructs only strings, lists, and maps.
        loaded = yaml.load(spec.read_text(), Loader=yaml.BaseLoader)  # noqa: S506
        out.extend({**example, "file": spec.name} for example in loaded["examples"])
    return out


def expectations() -> list[Output | list[Output]]:
    """Return the expected outputs of each example, with typed values."""
    out = []
    for spec in SPECS:
        # Yaml12Loader is a SafeLoader.
        loaded = yaml.load(spec.read_text(), Loader=Yaml12Loader)  # noqa: S506
        out.extend(example["output"] for example in loaded["examples"])
    return out


def as_list(outputs: Output | list[Output]) -> list[Output]:
    """Return the outputs of an example, which the spec writes as a map when there is one."""
    return outputs if isinstance(outputs, list) else [outputs]


def size(example: Example) -> float:
    """Return the degrees 8 pixels span at the lowest zoom of the example's outputs."""
    zoom = min((int(o.get("min_zoom", 0)) for o in as_list(example["output"])), default=14)
    return round(8 * 360 / (256 * 2**zoom), 7)


def coords(example: Example) -> list[tuple[float, float]]:
    """Return the example's points as lon/lat."""
    geometry = example["input"]["geometry"]
    side = size(example)
    if geometry == "point":
        return [(1, 1)]
    if geometry == "line":
        return [(1, 1), (1 + side, 1)]
    if geometry == "polygon":
        return [(1, 1), (1 + side, 1), (1 + side, 1 + side), (1, 1 + side), (1, 1)]
    numbers = [float(n) for n in re.findall(r"-?\d+(?:\.\d+)?", geometry)]
    return list(zip(numbers[::2], numbers[1::2], strict=True))


def is_polygon(example: Example) -> bool:
    """Return whether the example's input is a polygon."""
    geometry = example["input"]["geometry"]
    return geometry == "polygon" or geometry.startswith("POLYGON")


def feature_id(index: int, example: Example) -> int:
    """Return the feature id martin gives the object of example `index`: its OSM id times 10, plus its type."""
    tags = example["input"].get("tags") or {}
    if example["input"]["geometry"] == "point":
        kind = 1
    elif is_polygon(example) and "boundary" in tags:
        kind = 3
    else:
        kind = 2
    return (index + 1) * 10 + kind


def write_pbf(spec: list[Example]) -> None:
    """Write one OSM object per `osm` example to `PBF`."""
    nodes, ways, relations = [], [], []
    for index, example in enumerate(spec):
        if example["input"]["source"] != "osm":
            continue
        osm_id = index + 1
        tags = example["input"].get("tags") or {}
        points = coords(example)
        if len(points) == 1:
            nodes.append(osmium.osm.mutable.Node(id=osm_id, location=points[0], tags=tags))
            continue
        closed = points[0] == points[-1]
        refs = [NODES + osm_id * 10 + n for n in range(len(points) - closed)]
        nodes.extend(osmium.osm.mutable.Node(id=ref, location=point) for ref, point in zip(refs, points, strict=False))
        if closed:
            refs.append(refs[0])
        if closed and "boundary" in tags:
            ways.append(osmium.osm.mutable.Way(id=MEMBER_WAYS + osm_id, nodes=refs))
            members = [("w", MEMBER_WAYS + osm_id, "outer")]
            relations.append(osmium.osm.mutable.Relation(id=osm_id, members=members, tags={**tags, "type": "boundary"}))
        else:
            ways.append(osmium.osm.mutable.Way(id=osm_id, nodes=refs, tags=tags))
    PBF.unlink(missing_ok=True)
    writer = osmium.SimpleWriter(str(PBF))
    for node in sorted(nodes, key=lambda n: n.id):
        writer.add_node(node)
    for way in sorted(ways, key=lambda w: w.id):
        writer.add_way(way)
    for relation in sorted(relations, key=lambda r: r.id):
        writer.add_relation(relation)
    writer.close()


def write_ocean(spec: list[Example]) -> None:
    """
    Write the `ocean` example to `OCEAN`, laid out like osmdata.openstreetmap.de's water polygons.

    It is one square in the Atlantic, 4 pixels wide at zoom 0: 8 would make more tiles at zoom 15 than
    `martin test` renders for one case.
    """
    (example,) = [e for e in spec if e["input"]["source"] == "ocean"]
    fields = example["input"]["tags"]
    prj = (
        'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",'
        'SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],'
        'PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],'
        'PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],'
        'UNIT["Meter",1.0]]'
    )
    west, south, side = -3_000_000.0, 0.0, 40_075_016.68557849 / 64
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    with shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON) as writer:
        for name in fields:
            writer.field(name, "N", 11, 0)
        east, north = west + side, south + side
        writer.poly([[(west, south), (west, north), (east, north), (east, south), (west, south)]])
        writer.record(*(int(value) for value in fields.values()))
    # A fixed date in the .dbf and the zip entries keeps the file the same on every run.
    table = bytearray(dbf.getvalue())
    table[1:4] = bytes([126, 1, 1])
    parts = {"shp": shp.getvalue(), "shx": shx.getvalue(), "dbf": bytes(table), "prj": prj.encode(), "cpg": b"UTF-8\n"}
    with zipfile.ZipFile(OCEAN, "w") as archive:
        for ext, data in parts.items():
            entry = zipfile.ZipInfo(f"water-polygons-split-3857/water_polygons.{ext}", (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, data)


def render(martin: str, config: Path, spec: list[Example]) -> list[list[Output]]:
    """Return what martin makes of each example, from the diffs `martin test run` shows for a spec expecting none."""
    cases = []
    for index, example in enumerate(spec):
        if example["input"]["source"] == "ocean":
            cases.append({"source": "ocean", "input": {"record": 1}, "output": []})
        else:
            cases.append({"source": "shortbread", "input": {"id": feature_id(index, example)}, "output": []})
    with tempfile.TemporaryDirectory() as tmp:
        seed = Path(tmp) / "seed.spec.yaml"
        seed.write_text(yaml.safe_dump({"max_zoom": MAX_ZOOM, "cases": cases}, sort_keys=False))
        env = {**os.environ, "OSM_PBF": str(PBF), "OCEAN_ZIP": str(OCEAN), "NO_COLOR": "1"}
        # The binary is the caller's choice, as on the command line.
        run = subprocess.run(  # noqa: S603
            [martin, "test", "run", "--config", str(config), str(seed)],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
    if run.returncode not in {0, 1}:
        sys.exit(f"martin test run failed:\n{run.stdout}{run.stderr}")
    blocks: dict[tuple[str, int], list[str]] = {}
    current = None
    for line in run.stdout.splitlines():
        if header := re.match(r"^--- OUTPUT: (\S+) (\d+)$", line):
            current = blocks.setdefault((header[1], int(header[2])), [])
        elif current is not None and line.startswith("    "):
            current.append(line[4:])
        else:
            current = None
    rendered = []
    for case in cases:
        key = case["input"].get("id", case["input"].get("record"))
        lines = blocks.get((case["source"], key), [])
        # The first line names the sides, and the spec's side is "(no feature in any layer)".
        body = "\n".join(line[1:] for line in lines[1:] if line[:1] in {"+", " "})
        # Yaml12Loader is a SafeLoader.
        shown = yaml.load(body, Loader=Yaml12Loader) if body.strip() else []  # noqa: S506
        rendered.append(shown["output"] if isinstance(shown, dict) else shown or [])
    return rendered


def zooms(output: Output) -> tuple[int, int]:
    """Return the lowest and highest zoom of a feature martin renders."""
    low, high = output["zooms"].split("-")
    return int(low), int(high)


def attributes_at(output: Output, zoom: int | None) -> dict[str, Any]:
    """Return the attributes of a feature at `zoom`, or at its highest zoom."""
    low, high = zooms(output)
    zoom = max(low, min(high, high if zoom is None else zoom))
    attributes = {}
    for key, value in (output.get("attributes") or {}).items():
        if isinstance(value, dict) and "value" in value:
            if value.get("minzoom", low) <= zoom <= value.get("maxzoom", high):
                attributes[key] = value["value"]
        else:
            attributes[key] = value
    return attributes


def same_value(expected: Any, actual: Any) -> bool:
    """Return whether an attribute has the value the spec expects."""
    if isinstance(expected, bool) or isinstance(actual, bool):
        return expected is actual
    if isinstance(expected, int | float) and isinstance(actual, int | float):
        return abs(expected - actual) <= abs(expected) * 1e-12
    # The spec writes some strings unquoted, such as `housenumber: 123`.
    return str(expected) == str(actual)


def proximity(want: Output, got: Output) -> int:
    """Return how close a feature martin renders is to an expected one, to pair them up."""
    attributes = attributes_at(got, want.get("at_zoom"))
    score = 2 * (want.get("layer") == got["layer"]) + (want.get("geometry") == got["geometry"])
    for key, value in (want.get("tags") or {}).items():
        if key in attributes:
            score += 2 if same_value(value, attributes[key]) else 1
    return score


def issues(expected: list[Output], actual: list[Output]) -> list[str]:
    """Return how martin's `actual` features differ from the `expected` ones, as Planetiler's spec checks them."""
    found = []
    pending = []
    for want in expected:
        # An output with only `at_zoom` says the example has no feature at that zoom.
        if set(want) == {"at_zoom"}:
            zoom = want["at_zoom"]
            hidden = [got for got in actual if not zooms(got)[0] <= zoom <= zooms(got)[1]]
            if hidden:
                actual.remove(hidden[0])
            else:
                found.append(f"no feature at z{zoom}, got {[got['layer'] for got in actual]}")
        else:
            pending.append(want)
    if found:
        return found
    if len(pending) != len(actual):
        return [f"expected {len(pending)} features, got {len(actual)} {[got['layer'] for got in actual]}"]
    for want in pending:
        got = max(actual, key=lambda candidate: proximity(want, candidate))
        actual.remove(got)
        layer = want.get("layer", "?")
        if "layer" in want and want["layer"] != got["layer"]:
            found.append(f"layer {layer}, got {got['layer']}")
        if "geometry" in want and want["geometry"] != got["geometry"]:
            found.append(f"{layer} geometry {want['geometry']}, got {got['geometry']}")
        if "min_zoom" in want and int(want["min_zoom"]) != zooms(got)[0]:
            found.append(f"{layer} min_zoom {want['min_zoom']}, got {zooms(got)[0]}")
        attributes = attributes_at(got, want.get("at_zoom"))
        for key, value in (want.get("tags") or {}).items():
            # Planetiler leaves out an attribute whose value is ''.
            expected_value = None if value == "" else value
            actual_value = attributes.pop(key, None)
            if expected_value is None and actual_value is None:
                continue
            if actual_value is None:
                found.append(f"{layer}.{key} {expected_value!r}, got none")
            elif expected_value is None or not same_value(expected_value, actual_value):
                found.append(f"{layer}.{key} {expected_value!r}, got {actual_value!r}")
        if want.get("allow_extra_tags") is False:
            found.extend(f"{layer}.{key} not expected, got {value!r}" for key, value in attributes.items())
    return found


def check(martin: str, config: Path) -> bool:
    """Print how martin's output differs from each example, and return whether it only does as `INTENDED` says."""
    spec = examples()
    counts = {path.name: [0, 0, 0] for path in SPECS}
    for example, expected, rendered in zip(spec, expectations(), render(martin, config, spec), strict=True):
        tags = example["input"].get("tags") or {}
        actual = rendered
        # Planetiler reads a closed way of a `polygon` example as a polygon only, unlike OSM files.
        if is_polygon(example) and "boundary" not in tags and tags.get("area") != "yes":
            actual = [output for output in rendered if output["geometry"] != "line"]
        found = issues(as_list(expected), actual)
        count = counts[example["file"]]
        if not found:
            count[0] += 1
            continue
        if sorted(found) == sorted(INTENDED.get(example["name"], [])):
            count[1] += 1
            title = f"{example['file']}: {example['name']} (intended)"
        else:
            count[2] += 1
            title = f"{example['file']}: {example['name']}"
        sys.stdout.write(f"{title}:\n" + "".join(f"  {issue}\n" for issue in found))
    for name, (matched, intended, unexpected) in counts.items():
        total = matched + intended + unexpected
        sys.stdout.write(f"{name}: {matched} of {total} match, {intended} differ as intended, {unexpected} differ\n")
    return all(unexpected == 0 for _, _, unexpected in counts.values())


def main() -> None:
    """Run the command the arguments name."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["write", "check"])
    parser.add_argument("--martin", default="martin", help="the martin binary to check with")
    parser.add_argument("--config", default=CONFIG, type=Path, help="the configuration to check")
    args = parser.parse_args()
    if args.command == "write":
        spec = examples()
        write_pbf(spec)
        write_ocean(spec)
    elif not check(args.martin, args.config):
        sys.exit(1)


if __name__ == "__main__":
    main()
