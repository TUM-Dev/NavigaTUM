"""Regression tests for the /search export document (TUM-Dev/NavigaTUM#3399)."""

from pathlib import Path

import polars as pl
import pytest
from pipeline_types import Entry
from utils import TranslatableStr

import processors.export as export_mod
from processors.export import address_variants, export_for_search, search_address
from processors.images import ImageSource


def _data() -> dict[str, Entry]:
    """Minimal chain root -> garching -> 5204 (short_name UTG), mirroring the real areatree line."""
    return {
        "root": {"id": "root", "type": "root", "name": TranslatableStr("Standorte", "Sites"), "parents": []},
        "garching": {
            "id": "garching",
            "type": "site",
            "name": TranslatableStr("Garching", "Garching"),
            "type_common_name": TranslatableStr("Standort", "Site"),
            "parents": ["root"],
            "ranking_factors": {"rank_combined": 100},
        },
        "5204": {
            "id": "5204",
            "type": "building",
            "name": TranslatableStr("Umformtechnik und Gießereiwesen (MW25)", "Metal Forming and Casting"),
            "short_name": "UTG",
            "visible_id": "utg",
            "type_common_name": TranslatableStr("Gebäude", "Building"),
            "parents": ["root", "garching"],
            "props": {"address": {"street": "Boltzmannstr. 15", "plz_place": "85748 Garching b. München"}},
            "ranking_factors": {"rank_combined": 100},
        },
    }


def _search_docs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> pl.DataFrame:
    """Run the real search export against `_data()` in isolation and read back the documents."""
    monkeypatch.setattr(export_mod, "OUTPUT_DIR_PATH", tmp_path)
    monkeypatch.setattr(export_mod, "load_events", list)
    monkeypatch.setattr(export_mod, "event_search_documents", lambda *_a, **_k: [])
    monkeypatch.setattr(ImageSource, "load_all", classmethod(lambda _cls: {}))
    export_for_search(_data())
    return pl.read_parquet(tmp_path / "search_data.parquet")


def test_building_own_short_name_is_indexed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A building's own short_name reaches its search document, so `utg` finds building 5204 itself (#3399)."""
    df = _search_docs(tmp_path, monkeypatch)
    building = next(r for r in df.to_dicts() if r["room_code"] == "5204")

    assert building["short_name"] == "UTG"


def test_entries_without_a_short_name_index_null(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Entries lacking a short_name emit null (not an empty string), matching other optional fields."""
    df = _search_docs(tmp_path, monkeypatch)
    garching = next(r for r in df.to_dicts() if r["room_code"] == "garching")

    assert garching["short_name"] is None


def test_visible_id_codes_are_searchable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A code only held by the visible_id finds the building and, with a room word, its rooms (`z9 audimax`)."""
    data = _data()
    data["0509"] = {
        "id": "0509",
        "type": "building",
        "name": TranslatableStr("Neubau Innenhof", "Neubau Innenhof"),
        "short_name": "Wienandsbau",
        "visible_id": "z9",
        "type_common_name": TranslatableStr("Gebäude", "Building"),
        "parents": ["root", "garching"],
        "ranking_factors": {"rank_combined": 100},
    }
    data["0509.EG.980"] = {
        "id": "0509.EG.980",
        "type": "room",
        "name": TranslatableStr("0509.EG.980 (Audimax)", "0509.EG.980 (Audimax)"),
        "aliases": ["0980@0509"],
        "type_common_name": TranslatableStr("Hörsaal", "Lecture hall"),
        "parents": ["root", "garching", "0509"],
        "ranking_factors": {"rank_combined": 100},
    }
    monkeypatch.setattr(export_mod, "OUTPUT_DIR_PATH", tmp_path)
    monkeypatch.setattr(export_mod, "load_events", list)
    monkeypatch.setattr(export_mod, "event_search_documents", lambda *_a, **_k: [])
    monkeypatch.setattr(ImageSource, "load_all", classmethod(lambda _cls: {}))
    export_for_search(data)
    docs = {r["room_code"]: r for r in pl.read_parquet(tmp_path / "search_data.parquet").to_dicts()}

    assert docs["0509"]["aliases"] == ["z9"]
    assert docs["0509.EG.980"]["aliases"] == ["0980@0509"]
    assert "z9" in docs["0509.EG.980"]["parent_keywords"]


def test_visible_ids_equal_to_the_id_are_not_repeated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Most entries' visible_id is their id, which `room_code` already indexes."""
    df = _search_docs(tmp_path, monkeypatch)
    garching = next(r for r in df.to_dicts() if r["room_code"] == "garching")

    assert garching["aliases"] == []


@pytest.mark.parametrize(
    ("address", "expected"),
    [
        ("Boltzmannstr. 3, 85748", ["Boltzmannstraße 3, 85748"]),
        ("Prinzregentenstraße 68, 81675", ["Prinzregentenstr. 68, 81675"]),
        ("Ismaninger Str. 22", ["Ismaninger Straße 22"]),
        ("Coubertinplatz 1", ["Coubertinpl. 1"]),
        ("Dietlindenstr./Biedersteiner Str. 29", ["Dietlindenstraße/Biedersteiner Straße 29"]),
        ("Dr. Albert-Frank-Str. 32", ["Dr. Albert-Frank-Straße 32"]),
        ("Am Coulombwall 6", []),
    ],
)
def test_address_variants(address: str, expected: list[str]) -> None:
    """Every address also gets indexed in its other spellings, so typing either abbreviation finds it."""
    assert address_variants(address) == expected


@pytest.mark.parametrize(
    ("address", "expected"),
    [
        ({"street": "Boltzmannstr. 3", "plz_place": "85748 Garching b. München"}, "Boltzmannstr. 3, 85748"),
        ({}, None),
    ],
)
def test_search_address(address: dict[str, str], expected: str | None) -> None:
    """The street and the postcode are indexed, the place is not."""
    assert search_address(address) == expected


def test_building_address_is_indexed_with_its_variants(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A building's own address reaches its search document, together with its spelled-out variant."""
    df = _search_docs(tmp_path, monkeypatch)
    building = next(r for r in df.to_dicts() if r["room_code"] == "5204")

    assert (building["address"], building["address_variants"]) == (
        "Boltzmannstr. 15, 85748",
        ["Boltzmannstraße 15, 85748"],
    )


def test_entries_without_an_address_index_null(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Entries lacking an address emit null and no variants."""
    df = _search_docs(tmp_path, monkeypatch)
    garching = next(r for r in df.to_dicts() if r["room_code"] == "garching")

    assert (garching["address"], garching["address_variants"]) == (None, [])
