import polars as pl

from processors.merge import add_names


def test_add_names_overrides_room_name_for_search() -> None:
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
    assert updated.row(0, named=True)["name"] == expected_name
    assert updated.row(0, named=True)["name_de"] == expected_name
    assert updated.row(0, named=True)["name_en"] == expected_name
