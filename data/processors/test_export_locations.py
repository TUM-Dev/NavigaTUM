import copy

import pytest
from pipeline_types import Entry

from processors.exports.location_view_tables import (
    buildings_section_rows,
    computed_properties_rows,
    floors_rows,
)
from processors.exports.locations import localised, location_tables


def _entry(**overrides: object) -> Entry:
    """Build a minimal exported entry, in the shape `api_data.json` holds it."""
    entry: Entry = {
        "id": "5602.EG.001",
        "type": "room",
        "type_common_name": {"de": "Hörsaal", "en": "Lecture hall"},
        "name": "5602.EG.001 (MI HS 1)",
        "hash": -42,
        "aliases": ["MI HS 1", "00.02.001"],
        "parents": ["root", "garching", "5602"],
        "parent_names": [{"de": "Standorte", "en": "Sites"}, "Garching", "MI-Gebäude"],
        "parent_types": ["root", "campus", "building"],
        "coords": {"lat": 48.26244490906312, "lon": 11.668, "source": "navigatum"},
        "maps": {"default": "interactive"},
        "ranking_factors": {"rank_combined": 300, "rank_type": 100, "rank_usage": 200},
        "sources": {"base": [{"name": "NavigaTUM"}]},
        "props": {
            "computed": [
                {"name": {"de": "Adresse", "en": "Address"}, "text": "Boltzmannstr. 3, 85748 Garching"},
                {"name": {"de": "Sitzplätze", "en": "Seats"}, "text": {"de": "500 Plätze", "en": "500 seats"}},
            ],
            "operator": {"id": 1, "url": "https://tum.de", "code": "TUS", "name": {"de": "TUM", "en": "TUM"}},
        },
    }
    entry.update(overrides)
    return entry


def test_localised_mirrors_the_server_split() -> None:
    """An object with a `de` or `en` key becomes one language, `""` if missing; anything else passes."""
    assert localised({"de": "Hörsaal", "en": "Lecture hall"}, "en") == "Lecture hall"
    assert localised({"de": "Hörsaal"}, "en") == ""
    assert localised("Hörsaal", "en") == "Hörsaal"
    assert localised(None, "de") is None


def test_location_tables_split_an_entry_in_order() -> None:
    """Every table gets the entry's rows, lists in their original order."""
    tables = location_tables([_entry()])

    assert tables["locations"].row(0, named=True) | {"lat": 0} == {
        "key": "5602.EG.001",
        "hash": -42,
        "type": "room",
        "lat": 0,
        "lon": 11.668,
        "coordinate_source": "navigatum",
        "coordinate_accuracy": None,
        "calendar_url": None,
        "tumonline_room_nr": None,
        "operator_id": 1,
        "name_de": "5602.EG.001 (MI HS 1)",
        "name_en": "5602.EG.001 (MI HS 1)",
        "type_common_name_de": "Hörsaal",
        "type_common_name_en": "Lecture hall",
        "comment_de": None,
        "comment_en": None,
        "usage_name_de": None,
        "usage_name_en": None,
    }
    assert tables["locations"]["lat"].to_list() == [48.26244490906312], "floats pass through unrounded"
    assert tables["location_aliases"]["alias"].to_list() == ["MI HS 1", "00.02.001"]
    assert tables["location_parents"].select("position", "id", "name_en", "type").rows() == [
        (0, "root", "Sites", "root"),
        (1, "garching", "Garching", "campus"),
        (2, "5602", "MI-Gebäude", "building"),
    ]
    assert tables["location_computed_props"].select("text_de", "text_en").rows() == [
        ("Boltzmannstr. 3, 85748 Garching", "Boltzmannstr. 3, 85748 Garching"),
        ("500 Plätze", "500 seats"),
    ]
    details = tables["location_details"].row(0, named=True)
    assert details["has_imgs"] is False
    assert details["sources_patched"] is None
    assert details["buildings_overview_n_visible"] is None
    assert details["has_rooms_overview"] is False
    assert details["rank_boost"] is None
    for name in ("location_links", "location_floors", "location_imgs", "location_opening_hours"):
        assert tables[name].is_empty(), name


def test_location_tables_keep_an_empty_imgs_list_apart_from_none() -> None:
    """An empty `imgs` list serialises as `[]`, an absent one not at all."""
    tables = location_tables([_entry(imgs=[]), _entry(id="5602")])
    assert tables["location_details"].select("key", "has_imgs").rows() == [("5602.EG.001", True), ("5602", False)]


def test_location_tables_keep_nested_rooms_overview_order() -> None:
    """Children are ordered within their usage, and an empty usage keeps its row."""
    sections = {
        "rooms_overview": {
            "usages": [
                {
                    "name": {"de": "Büro", "en": "Office"},
                    "count": 2,
                    "children": [{"id": "b", "name": "B"}, {"id": "a", "name": "A"}],
                },
                {"name": {"de": "Lager", "en": "Storage"}, "count": 0, "children": []},
            ]
        }
    }
    tables = location_tables([_entry(sections=sections)])
    assert tables["location_rooms_overview_usages"].select("position", "name_en", "count").rows() == [
        (0, "Office", 2),
        (1, "Storage", 0),
    ]
    assert tables["location_rooms_overview_children"].select("usage_position", "position", "id").rows() == [
        (0, 0, "b"),
        (0, 1, "a"),
    ]
    assert tables["location_details"]["has_rooms_overview"].to_list() == [True]


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("sections",), {"featured_overview": {"entries": []}}),
        (("maps",), {"default": "interactive", "roomfinder": {}}),
        (("props", "computed"), [{"name": "n", "text": "t", "extra": {"body": "b"}}]),
        (("props", "unknown"), 1),
    ],
)
def test_location_tables_reject_fields_they_do_not_model(path: tuple[str, ...], value: object) -> None:
    """A field the tables cannot hold fails the export instead of vanishing."""
    entry = copy.deepcopy(_entry())
    target = entry
    for part in path[:-1]:
        target = target[part]
    target[path[-1]] = value
    with pytest.raises(ValueError, match="do not model"):
        location_tables([entry])


def test_location_tables_reject_a_localised_value_in_a_single_language_column() -> None:
    """A single-language column cannot silently drop the English half."""
    entry = _entry(opening_hours={"osm": {"de": "Mo", "en": "Mo"}, "source_url": "u", "last_update": "2026-01-01"})
    with pytest.raises(ValueError, match="holds a single language"):
        location_tables([entry])


def test_computed_properties_multiply_repeated_fact_names_like_the_view() -> None:
    """Like the view's left joins, two facts of one name give two rows."""
    entry = _entry()
    entry["props"]["computed"] = [
        {"name": {"de": "Adresse", "en": "Address"}, "text": "Boltzmannstr. 3, 85748 Garching b. München"},
        {"name": {"de": "Anzahl Räume", "en": "Rooms"}, "text": "12 (10 ohne Flure)"},
        {"name": {"de": "Stockwerk", "en": "Floor"}, "text": "0"},
        {"name": {"de": "Stockwerk", "en": "Floor"}, "text": "1"},
        {"name": {"de": "Architekten-Name", "en": "Architect name"}, "text": ""},
    ]
    rows = list(computed_properties_rows(entry))
    assert [row["level"] for row in rows] == ["0", "1"]
    assert rows[0] | {"level": None} == {
        "key": "5602.EG.001",
        "building_codes": None,
        "address": "Boltzmannstr. 3",
        "postcode": 85748,
        "city": "Garching",
        "level": None,
        "arch_name": None,
        "room_cnt": 12,
        "room_cnt_without_corridors": 10,
        "building_cnt": None,
    }


def test_computed_properties_skip_entries_without_non_empty_facts() -> None:
    """The view drops empty facts, so an entry with only empty facts has no row."""
    entry = _entry()
    entry["props"]["computed"] = [{"name": {"de": "Adresse", "en": "Address"}, "text": ""}]
    assert list(computed_properties_rows(entry)) == []


def test_buildings_section_sorts_nulls_first_and_shows_fewer_than_n_visible() -> None:
    """`ORDER BY ... DESC` puts NULL first, and `visible` is `row_number < n_visible`."""
    overview = {
        "n_visible": 2,
        "entries": [
            {"id": "a", "type": "building", "name": "A", "subtext": {"de": "3 Räume", "en": "3 rooms"}},
            {"id": "b", "type": "building", "name": "B", "subtext": {"de": "Turm", "en": "Tower"}},
            {"id": "c", "type": "area", "name": "C", "subtext": {"de": "2 Gebäude, 9 Räume", "en": "x"}},
        ],
    }
    rows = list(buildings_section_rows(_entry(sections={"buildings_overview": overview})))
    assert [(row["id"], row["visible"]) for row in rows] == [("b", True), ("a", False), ("c", False)]


def test_floors_are_distinct_per_language() -> None:
    """A floor shared by several entries is listed once."""
    floor = {
        "id": 0,
        "floor": "0",
        "tumonline": "EG",
        "type": "ground",
        "name": {"de": "Erdgeschoss", "en": "Ground floor"},
    }
    entries = [_entry(props={"floors": [floor]}), _entry(id="5602", props={"floors": [floor]})]
    assert floors_rows(entries, "en") == [
        {"id": 0, "floor": "0", "tumonline": "EG", "type": "ground", "name": "Ground floor"}
    ]
