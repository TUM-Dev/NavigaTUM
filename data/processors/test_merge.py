import polars as pl

from processors.merge import add_names


def test_add_names_overrides_room_name_for_search() -> None:
    """Overrides a room's searchable name in every language field."""
    room_id = "4101.01.115"
    original_name = f"{room_id} (115, Büro)"
    df = pl.DataFrame(
        {
            "id": [room_id],
            "name": [original_name],
            "name_de": [original_name],
            "name_en": [original_name],
        },
    )

    updated = add_names(df)

    expected_name = f"{room_id} (Zahlstelle Weihenstephan)"
    updated_room = updated.filter(pl.col("id") == room_id).row(0, named=True)
    assert updated_room["name"] == expected_name
    assert updated_room["name_de"] == expected_name
    assert updated_room["name_en"] == expected_name
