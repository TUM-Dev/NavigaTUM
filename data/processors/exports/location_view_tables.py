"""
Write the tables that replace the materialized views derived from the `api_data.json` blob.

Each function reproduces the SQL of the view it replaces, so the table holds the rows a refresh of
the view would have produced. The views read the German half of the blob, and so do these.
"""

import itertools
import re
from collections.abc import Callable, Iterator
from pathlib import Path

import dataframely as dy
import orjson
import polars as pl
from external.schemas.locations import (
    BuildingsSectionSchema,
    ComputedPropertiesSchema,
    FloorsSchema,
    RoomsSectionSchema,
)
from pipeline_types import Entry, Json

from processors.exports.locations import Lang, localised

OUTPUT_DIR = Path(__file__).parent.parent.parent / "output"

type Row = dict[str, Json]

# The German fact names `computed_properties` pivots into columns, by column.
_COMPUTED_FACTS = {
    "building_codes": "Gebäudekennungen",
    "address": "Adresse",
    "level": "Stockwerk",
    "arch_name": "Architekten-Name",
    "room_cnt": "Anzahl Räume",
    "building_cnt": "Anzahl Gebäude",
}
_ROOM_CNT_RE = re.compile(r"([0-9]+) Räume")
_BUILDING_CNT_RE = re.compile(r"([0-9]+) Gebäude")


def _split_part(text: str | None, delimiter: str, field: int) -> str | None:
    """Postgres `split_part`: the 1-based `field`, or `""` past the end."""
    if text is None:
        return None
    parts = text.split(delimiter)
    return parts[field - 1] if field <= len(parts) else ""


def _to_integer(text: str | None) -> int | None:
    """Postgres `::integer`, which also rejects an empty string."""
    return None if text is None else int(text)


def _first_number(pattern: re.Pattern[str], text: str | None) -> int | None:
    """Postgres `substring(text, pattern)::integer`: the first capture group of the first match."""
    if text is None or (match := pattern.search(text)) is None:
        return None
    return int(match.group(1))


def computed_properties_rows(entry: Entry) -> Iterator[Row]:
    """Yield the `computed_properties` rows of one entry (`20250102145836_unified-room-data-model.sql`)."""
    facts = [
        (localised(fact["name"], "de"), localised(fact["text"], "de"))
        for fact in (entry.get("props") or {}).get("computed") or []
    ]
    facts = [(name, text) for name, text in facts if text is not None and text != ""]
    if not facts:
        return
    values = {
        column: [text for name, text in facts if name == fact_name] or [None]
        for column, fact_name in _COMPUTED_FACTS.items()
    }
    # The view left-joins every fact name, so repeated names multiply into one row per combination.
    for combination in itertools.product(*values.values()):
        fact = dict(zip(values, combination, strict=True))
        address = fact["address"]
        room_cnt = fact["room_cnt"]
        yield {
            "key": entry["id"],
            "building_codes": fact["building_codes"],
            "address": _split_part(address, ", ", 1),
            "postcode": _to_integer(_split_part(_split_part(address, ", ", 2), " ", 1)),
            "city": _split_part(_split_part(address, ", ", 2), " ", 2),
            "level": fact["level"],
            "arch_name": fact["arch_name"],
            "room_cnt": _to_integer(_split_part(room_cnt, " (", 1)),
            "room_cnt_without_corridors": (
                _to_integer(_split_part(_split_part(room_cnt, "(", 2), " ", 1))
                if room_cnt is not None and "(" in room_cnt
                else None
            ),
            "building_cnt": _to_integer(fact["building_cnt"]),
        }


def buildings_section_rows(entry: Entry) -> Iterator[Row]:
    """Yield the `buildings_section` rows of one entry (`20250104004314_sections-table.sql`)."""
    overview = (entry.get("sections") or {}).get("buildings_overview")
    if overview is None:
        return
    items = []
    for item in overview["entries"]:
        subtext = localised(item.get("subtext"), "de")
        items.append((item, subtext, _first_number(_BUILDING_CNT_RE, subtext), _first_number(_ROOM_CNT_RE, subtext)))

    # `ORDER BY building_cnt DESC, room_cnt DESC` sorts NULL first. Ties have no defined order in
    # the view; the stable sort keeps the export order.
    def descending_nulls_first(value: int | None) -> tuple[bool, int]:
        return (value is not None, -(value or 0))

    items.sort(key=lambda i: (descending_nulls_first(i[2]), descending_nulls_first(i[3])))
    for row_number, (item, subtext, _, _) in enumerate(items, start=1):
        yield {
            "key": entry["id"],
            "id": item.get("id"),
            "name": localised(item.get("name"), "de"),
            "thumb": item.get("thumb"),
            "subtext": subtext,
            # Kept as the view computes it: `<` and not `<=`, and NULL without an `n_visible`.
            "visible": row_number < n_visible if (n_visible := overview.get("n_visible")) is not None else None,
        }


def rooms_section_rows(entry: Entry) -> Iterator[Row]:
    """Yield the `rooms_section` rows of one entry (`20250104004314_sections-table.sql`)."""
    overview = (entry.get("sections") or {}).get("rooms_overview")
    if overview is None:
        return
    for usage in overview["usages"]:
        for child in usage["children"]:
            yield {
                "key": entry["id"],
                "usage_name": localised(usage["name"], "de"),
                "location_id": child.get("id"),
                "location_name": localised(child.get("name"), "de"),
            }


def floors_rows(entries: list[Entry], lang: Lang) -> list[Row]:
    """
    Every distinct floor in `props.floors`, the intent of `floors_de`/`floors_en`.

    The views themselves never worked: they read `props.floors` as an object, but it is a list,
    so a refresh yields a single all-NULL row.
    """
    seen: dict[tuple[Json, ...], Row] = {}
    for entry in entries:
        for floor in (entry.get("props") or {}).get("floors") or []:
            row: Row = {
                "id": floor["id"],
                "floor": floor["floor"],
                "tumonline": floor["tumonline"],
                "type": floor["type"],
                "name": localised(floor["name"], lang),
            }
            seen.setdefault(tuple(row.values()), row)
    return list(seen.values())


def _frame(schema: type[dy.Schema], rows: list[Row]) -> pl.DataFrame:
    return schema.validate(pl.DataFrame(rows, schema=pl.Schema(schema), strict=True), cast=False)


def location_view_tables(entries: list[Entry]) -> dict[str, pl.DataFrame]:
    """Build every table that replaces a view, by table name."""

    def each(rows_of: Callable[[Entry], Iterator[Row]]) -> list[Row]:
        return [row for entry in entries for row in rows_of(entry)]

    return {
        "computed_properties": _frame(ComputedPropertiesSchema, each(computed_properties_rows)),
        "buildings_section": _frame(BuildingsSectionSchema, each(buildings_section_rows)),
        "rooms_section": _frame(RoomsSectionSchema, each(rooms_section_rows)),
        "floors_de": _frame(FloorsSchema, floors_rows(entries, "de")),
        "floors_en": _frame(FloorsSchema, floors_rows(entries, "en")),
    }


def export_location_view_tables() -> None:
    """Write one `<table>.parquet` per replaced view, from the `api_data.json` written before."""
    OUTPUT_DIR.mkdir(exist_ok=True)
    entries: list[Entry] = orjson.loads((OUTPUT_DIR / "api_data.json").read_bytes())
    for name, frame in location_view_tables(entries).items():
        frame.write_parquet(OUTPUT_DIR / f"{name}.parquet")
