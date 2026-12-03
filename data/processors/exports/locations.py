"""
Write the location tables that the server loads in place of the `api_data.json` blob.

The rows come from `api_data.json` itself, read back after `export.export_for_api` wrote it, so
the tables hold exactly the data the blob holds. Localised values are split the way the server
splits the blob (`DelocalisedValues::delocalise` in `server/src/setup/database/data.rs`): an
object with a `de` or `en` key becomes that language's string, or `""` if the language is missing.

Only the fields the server reads are exported. Any unknown field inside them is an error instead of
a silent loss, so a new field cannot vanish from the API without someone deciding where it goes.
"""

from collections.abc import Mapping
from pathlib import Path
from typing import Literal

import dataframely as dy
import orjson
import polars as pl
from external.schemas.location_images import LocationImagesSchema
from external.schemas.locations import (
    LocationAliasesSchema,
    LocationBuildingsOverviewSchema,
    LocationComputedPropsSchema,
    LocationDetailsSchema,
    LocationFloorsSchema,
    LocationIrisCoverageSchema,
    LocationOpeningHoursSchema,
    LocationRoomsOverviewChildrenSchema,
    LocationRoomsOverviewUsagesSchema,
    LocationsSchema,
)
from external.schemas.operators import OperatorsSchema
from external.schemas.parents import ParentsSchema
from external.schemas.ranking_factors import RankingFactorsSchema
from external.schemas.sources import SourcesSchema
from external.schemas.urls import UrlsSchema
from pipeline_types import Entry, Json

OUTPUT_DIR = Path(__file__).parent.parent.parent / "output"

type Lang = Literal["de", "en"]
type Row = dict[str, Json]

# The server's file name for each table, next to the schema that types it.
TABLES: dict[str, type[dy.Schema]] = {
    "locations": LocationsSchema,
    "location_details": LocationDetailsSchema,
    "ranking_factors": RankingFactorsSchema,
    "operators_de": OperatorsSchema,
    "operators_en": OperatorsSchema,
    "parents": ParentsSchema,
    "sources": SourcesSchema,
    "urls_de": UrlsSchema,
    "urls_en": UrlsSchema,
    "location_images": LocationImagesSchema,
    "location_aliases": LocationAliasesSchema,
    "location_computed_props": LocationComputedPropsSchema,
    "location_floors": LocationFloorsSchema,
    "location_iris_coverage": LocationIrisCoverageSchema,
    "location_buildings_overview": LocationBuildingsOverviewSchema,
    "location_rooms_overview_usages": LocationRoomsOverviewUsagesSchema,
    "location_rooms_overview_children": LocationRoomsOverviewChildrenSchema,
    "location_opening_hours": LocationOpeningHoursSchema,
}

_PROPS_KEYS = frozenset(
    {
        "computed",
        "floors",
        "links",
        "comment",
        "calendar_url",
        "tumonline_room_nr",
        "operator",
        "iris_coverage_building_ids",
    }
)
_OPENING_HOURS_KEYS = ("osm", "source_url", "last_update", "valid_from", "valid_until", "service")
_RANKING_KEYS = ("rank_type", "rank_combined", "rank_usage", "rank_custom", "rank_boost")


def localised(value: Json, lang: Lang) -> Json:
    """Pick one language the way the server's delocalise does; pass anything else through."""
    if isinstance(value, Mapping) and ("de" in value or "en" in value):
        return value.get(lang, "")
    return value


def _check_keys(where: str, value: Mapping[str, Json], allowed: frozenset[str] | tuple[str, ...]) -> None:
    """Fail on fields this exporter does not model, instead of dropping them."""
    unknown = set(value) - set(allowed)
    if unknown:
        raise ValueError(f"{where} has fields the location tables do not model: {sorted(unknown)}")


def _plain(where: str, value: Json) -> Json:
    """Return a value that has a single column; a localised value there would lose a language."""
    if isinstance(value, Mapping) and ("de" in value or "en" in value):
        raise ValueError(f"{where} is localised, but its column holds a single language")
    return value


def _both(row: Row, column: str, value: Json) -> None:
    """Set the `_de`/`_en` pair of a localised column."""
    row[f"{column}_de"] = localised(value, "de")
    row[f"{column}_en"] = localised(value, "en")


class LocationTables:
    """Rows of every location table, collected one entry at a time."""

    def __init__(self) -> None:
        self.rows: dict[str, list[Row]] = {name: [] for name in TABLES}
        # Operators are shared between entries, so they are collected by id and written once.
        self.operators: dict[int, Mapping[str, Json]] = {}

    def add(self, entry: Entry) -> None:
        """Split one exported entry into the rows of every table."""
        key: str = entry["id"]
        props = entry.get("props") or {}
        _check_keys(f"{key}.props", props, _PROPS_KEYS)
        self._add_location(key, entry, props)
        self._add_details(key, entry)
        self._add_operator(key, props)
        self._add_lists(key, entry, props)
        self._add_sections(key, entry.get("sections") or {})
        if (opening_hours := entry.get("opening_hours")) is not None:
            _check_keys(f"{key}.opening_hours", opening_hours, _OPENING_HOURS_KEYS)
            self.rows["location_opening_hours"].append(
                {"key": key}
                | {k: _plain(f"{key}.opening_hours.{k}", opening_hours.get(k)) for k in _OPENING_HOURS_KEYS}
            )

    def _add_location(self, key: str, entry: Entry, props: Mapping[str, Json]) -> None:
        coords = entry["coords"]
        _check_keys(f"{key}.coords", coords, ("lat", "lon", "source", "accuracy"))
        operator = props.get("operator")
        usage = entry.get("usage")
        row: Row = {
            "key": key,
            "type": entry["type"],
            "lat": coords["lat"],
            "lon": coords["lon"],
            "coordinate_source": coords["source"],
            "coordinate_accuracy": coords.get("accuracy"),
            "calendar_url": _plain(f"{key}.props.calendar_url", props.get("calendar_url")),
            "tumonline_room_nr": props.get("tumonline_room_nr"),
            "operator_id": operator["id"] if operator is not None else None,
        }
        _both(row, "name", entry["name"])
        _both(row, "type_common_name", entry["type_common_name"])
        _both(row, "comment", props.get("comment"))
        _both(row, "usage_name", usage.get("name") if usage is not None else None)
        self.rows["locations"].append(row)

    def _add_details(self, key: str, entry: Entry) -> None:
        maps = entry["maps"]
        _check_keys(f"{key}.maps", maps, ("default",))
        ranking = entry["ranking_factors"]
        _check_keys(f"{key}.ranking_factors", ranking, _RANKING_KEYS)
        self.rows["ranking_factors"].append({"id": key} | {k: ranking.get(k) for k in _RANKING_KEYS})
        sections = entry.get("sections") or {}
        buildings_overview = sections.get("buildings_overview")
        self.rows["location_details"].append(
            {
                "key": key,
                "maps_default": maps["default"],
                "mensa_canteen_id": entry.get("mensa_canteen_id"),
                "has_imgs": entry.get("imgs") is not None,
                "buildings_overview_n_visible": buildings_overview["n_visible"] if buildings_overview else None,
                "has_rooms_overview": sections.get("rooms_overview") is not None,
            }
        )

    def _add_operator(self, key: str, props: Mapping[str, Json]) -> None:
        if (operator := props.get("operator")) is None:
            return
        _check_keys(f"{key}.props.operator", operator, ("id", "url", "code", "name"))
        known = self.operators.setdefault(operator["id"], operator)
        if known != operator:
            raise ValueError(f"{key}.props.operator differs from another entry's operator {operator['id']}")

    def _add_lists(self, key: str, entry: Entry, props: Mapping[str, Json]) -> None:
        for position, alias in enumerate(entry["aliases"]):
            self.rows["location_aliases"].append({"key": key, "position": position, "alias": alias})

        parents = entry["parents"]
        for position, (parent_id, name, parent_type) in enumerate(
            zip(parents, entry["parent_names"], entry["parent_types"], strict=True)
        ):
            self.rows["parents"].append(
                {
                    "key": key,
                    "id": parent_id,
                    "name": localised(name, "de"),
                    "position": position,
                    "name_en": localised(name, "en"),
                    "type": parent_type,
                }
            )

        for position, prop in enumerate(props.get("computed") or []):
            _check_keys(f"{key}.props.computed[{position}]", prop, ("name", "text"))
            row: Row = {"key": key, "position": position}
            _both(row, "name", prop["name"])
            _both(row, "text", prop["text"])
            self.rows["location_computed_props"].append(row)

        for position, link in enumerate(props.get("links") or []):
            _check_keys(f"{key}.props.links[{position}]", link, ("text", "url"))
            for lang in ("de", "en"):
                self.rows[f"urls_{lang}"].append(
                    {
                        "key": key,
                        "url": localised(link.get("url"), lang),
                        "text": localised(link["text"], lang),
                        "position": position,
                    }
                )

        for position, floor in enumerate(props.get("floors") or []):
            _check_keys(
                f"{key}.props.floors[{position}]",
                floor,
                ("id", "floor", "name", "tumonline", "type", "mezzanine_shift", "trivial"),
            )
            row = {
                "key": key,
                "position": position,
                "id": floor["id"],
                "floor": floor["floor"],
                "tumonline": floor["tumonline"],
                "type": floor["type"],
                "mezzanine_shift": floor.get("mezzanine_shift"),
                "trivial": floor.get("trivial"),
            }
            _both(row, "name", floor["name"])
            self.rows["location_floors"].append(row)

        for position, building_id in enumerate(props.get("iris_coverage_building_ids") or []):
            self.rows["location_iris_coverage"].append({"key": key, "position": position, "building_id": building_id})

        for position, img in enumerate(entry.get("imgs") or []):
            where = f"{key}.imgs[{position}]"
            _check_keys(where, img, ("name", "author", "source", "license"))
            parts = {part: img.get(part) or {} for part in ("author", "source", "license")}
            row = {"key": key, "name": img["name"]}
            for part, value in parts.items():
                _check_keys(f"{where}.{part}", value, ("text", "url"))
                row[f"{part}_url"] = _plain(f"{where}.{part}.url", value.get("url"))
                row[f"{part}_text"] = _plain(f"{where}.{part}.text", value.get("text"))
            self.rows["location_images"].append(row | {"position": position})

        sources = entry["sources"]
        _check_keys(f"{key}.sources", sources, ("base", "patched"))
        # The details response reads `patched` off the source rows, so an entry needs one to keep it.
        if not sources["base"] and sources.get("patched") is not None:
            raise ValueError(f"{key}.sources.patched is set, but there is no source row to hold it")
        for position, source in enumerate(sources["base"]):
            _check_keys(f"{key}.sources.base[{position}]", source, ("name", "url"))
            self.rows["sources"].append(
                {
                    "key": key,
                    "url": source.get("url"),
                    "name": source["name"],
                    "patched": sources.get("patched"),
                    "position": position,
                }
            )

    def _add_sections(self, key: str, sections: Mapping[str, Json]) -> None:
        _check_keys(f"{key}.sections", sections, ("buildings_overview", "rooms_overview"))
        if (buildings_overview := sections.get("buildings_overview")) is not None:
            _check_keys(f"{key}.sections.buildings_overview", buildings_overview, ("entries", "n_visible"))
            for position, item in enumerate(buildings_overview["entries"]):
                _check_keys(
                    f"{key}.sections.buildings_overview.entries[{position}]",
                    item,
                    ("id", "type", "name", "subtext", "thumb"),
                )
                row: Row = {
                    "key": key,
                    "position": position,
                    "id": item["id"],
                    "type": item["type"],
                    "name": _plain(f"{key}.sections.buildings_overview.entries[{position}].name", item["name"]),
                    "thumb": item.get("thumb"),
                }
                _both(row, "subtext", item["subtext"])
                self.rows["location_buildings_overview"].append(row)
        if (rooms_overview := sections.get("rooms_overview")) is not None:
            _check_keys(f"{key}.sections.rooms_overview", rooms_overview, ("usages",))
            for usage_position, usage in enumerate(rooms_overview["usages"]):
                _check_keys(
                    f"{key}.sections.rooms_overview.usages[{usage_position}]", usage, ("name", "count", "children")
                )
                row = {"key": key, "position": usage_position, "count": usage["count"]}
                _both(row, "name", usage["name"])
                self.rows["location_rooms_overview_usages"].append(row)
                for position, child in enumerate(usage["children"]):
                    _check_keys(
                        f"{key}.sections.rooms_overview.usages[{usage_position}].children[{position}]",
                        child,
                        ("id", "name"),
                    )
                    self.rows["location_rooms_overview_children"].append(
                        {
                            "key": key,
                            "usage_position": usage_position,
                            "position": position,
                            "id": child["id"],
                            "name": _plain(
                                f"{key}.sections.rooms_overview.usages[{usage_position}].children[{position}].name",
                                child["name"],
                            ),
                        }
                    )

    def frames(self) -> dict[str, pl.DataFrame]:
        """Validate every table against its schema."""
        for lang in ("de", "en"):
            self.rows[f"operators_{lang}"] = [
                {
                    "id": operator_id,
                    "url": operator.get("url"),
                    "code": operator.get("code"),
                    "name": localised(operator.get("name"), lang),
                }
                for operator_id, operator in sorted(self.operators.items())
            ]
        frames: dict[str, pl.DataFrame] = {}
        for name, schema in TABLES.items():
            frame = pl.DataFrame(self.rows[name], schema=pl.Schema(schema), strict=True)
            frames[name] = schema.validate(frame, cast=False)
        return frames


def location_tables(entries: list[Entry]) -> dict[str, pl.DataFrame]:
    """Split the exported entries into the validated location tables."""
    tables = LocationTables()
    for entry in entries:
        tables.add(entry)
    return tables.frames()


def export_location_tables() -> None:
    """Write one `<table>.parquet` per location table, from the `api_data.json` written before."""
    OUTPUT_DIR.mkdir(exist_ok=True)
    entries = orjson.loads((OUTPUT_DIR / "api_data.json").read_bytes())
    for name, frame in location_tables(entries).items():
        frame.write_parquet(OUTPUT_DIR / f"{name}.parquet")


if __name__ == "__main__":
    export_location_tables()
