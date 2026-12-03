"""
Schemas of the location tables the server loads instead of the `api_data.json` blob.

Every table is keyed by the entry `key`. Lists keep their order in a `position` column, as a
plain table has no row order. Localised strings come as `_de`/`_en` column pairs.

The tables that already existed before (`parents`, `sources`, `urls_de`/`urls_en`,
`location_images`, `ranking_factors`, `operators_de`/`operators_en`) keep their own schema modules.
"""

import dataframely as dy
import polars as pl


class _KeyedSchema(dy.Schema):
    key = dy.String(nullable=False, primary_key=True)

    @dy.rule()
    def key_non_empty(cls) -> pl.Expr:
        """`key` must be a non-empty entry id."""
        return pl.col("key").str.strip_chars().str.len_chars() > 0


class _OrderedSchema(_KeyedSchema):
    position = dy.Int32(nullable=False, primary_key=True, min=0)


class LocationsSchema(_KeyedSchema):
    """The scalar columns of the server's `de` and `en` tables."""

    type = dy.String(nullable=False)
    lat = dy.Float64(nullable=False)
    lon = dy.Float64(nullable=False)
    coordinate_source = dy.String(nullable=False)
    coordinate_accuracy = dy.String(nullable=True)
    calendar_url = dy.String(nullable=True)
    tumonline_room_nr = dy.Int32(nullable=True)
    operator_id = dy.Int32(nullable=True)
    name_de = dy.String(nullable=False)
    name_en = dy.String(nullable=False)
    type_common_name_de = dy.String(nullable=False)
    type_common_name_en = dy.String(nullable=False)
    comment_de = dy.String(nullable=True)
    comment_en = dy.String(nullable=True)
    # The server derives `usage_id` from the name, as `hashtext(name)`.
    usage_name_de = dy.String(nullable=True)
    usage_name_en = dy.String(nullable=True)


class LocationDetailsSchema(_KeyedSchema):
    """The details-only scalars of an entry that no other table holds: one row per entry."""

    maps_default = dy.String(nullable=False)
    mensa_canteen_id = dy.String(nullable=True)
    # `imgs` is absent on most entries but an empty list on a few; the response keeps the difference.
    has_imgs = dy.Bool(nullable=False)
    # `None` means the entry has no buildings overview, which differs from an empty one.
    buildings_overview_n_visible = dy.Int32(nullable=True, min=0)
    has_rooms_overview = dy.Bool(nullable=False)


class LocationAliasesSchema(_OrderedSchema):
    alias = dy.String(nullable=False)


class LocationComputedPropsSchema(_OrderedSchema):
    name_de = dy.String(nullable=False)
    name_en = dy.String(nullable=False)
    text_de = dy.String(nullable=False)
    text_en = dy.String(nullable=False)


class LocationFloorsSchema(_OrderedSchema):
    id = dy.Int32(nullable=False)
    floor = dy.String(nullable=False)
    name_de = dy.String(nullable=False)
    name_en = dy.String(nullable=False)
    tumonline = dy.String(nullable=False)
    type = dy.String(nullable=False)
    mezzanine_shift = dy.Int32(nullable=True)
    trivial = dy.Bool(nullable=True)


class LocationIrisCoverageSchema(_OrderedSchema):
    building_id = dy.String(nullable=False)


class LocationBuildingsOverviewSchema(_OrderedSchema):
    id = dy.String(nullable=False)
    type = dy.String(nullable=False)
    name = dy.String(nullable=False)
    subtext_de = dy.String(nullable=False)
    subtext_en = dy.String(nullable=False)
    thumb = dy.String(nullable=True)


class LocationRoomsOverviewUsagesSchema(_OrderedSchema):
    name_de = dy.String(nullable=False)
    name_en = dy.String(nullable=False)
    count = dy.Int32(nullable=False, min=0)


class LocationRoomsOverviewChildrenSchema(_OrderedSchema):
    usage_position = dy.Int32(nullable=False, primary_key=True, min=0)
    id = dy.String(nullable=False)
    name = dy.String(nullable=False)


class LocationOpeningHoursSchema(_KeyedSchema):
    osm = dy.String(nullable=False)
    source_url = dy.String(nullable=False)
    last_update = dy.String(nullable=False)
    valid_from = dy.String(nullable=True)
    valid_until = dy.String(nullable=True)
    service = dy.String(nullable=True)
