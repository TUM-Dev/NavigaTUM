-- The location data the details route reads, as plain tables loaded from the data pipeline's
-- `<table>.parquet` files instead of the `api_data.json` blob in `de.data`/`en.data`.
-- Lists keep their order in `position`; localised strings come as `_de`/`_en` column pairs.

CREATE TABLE location_details
(
    key                          TEXT PRIMARY KEY REFERENCES de (key) ON DELETE CASCADE,
    maps_default                 TEXT    NOT NULL,
    mensa_canteen_id             TEXT,
    -- NULL (absent) and FALSE serialise differently.
    sources_patched              BOOLEAN,
    -- Most entries have no `imgs`, a few have an empty list; the response keeps the difference.
    has_imgs                     BOOLEAN NOT NULL,
    rank_combined                INTEGER NOT NULL,
    rank_type                    INTEGER NOT NULL,
    rank_usage                   INTEGER NOT NULL,
    rank_boost                   INTEGER,
    rank_custom                  INTEGER,
    operator_id                  INTEGER,
    operator_url                 TEXT,
    operator_code                TEXT,
    operator_name_de             TEXT,
    operator_name_en             TEXT,
    -- NULL means the entry has no buildings overview, which differs from an empty one.
    buildings_overview_n_visible INTEGER CHECK (buildings_overview_n_visible >= 0),
    has_rooms_overview           BOOLEAN NOT NULL
);

CREATE TABLE location_aliases
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    alias    TEXT    NOT NULL,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_parents
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    id       TEXT    NOT NULL,
    name_de  TEXT    NOT NULL,
    name_en  TEXT    NOT NULL,
    type     TEXT    NOT NULL,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_computed_props
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    name_de  TEXT    NOT NULL,
    name_en  TEXT    NOT NULL,
    text_de  TEXT    NOT NULL,
    text_en  TEXT    NOT NULL,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_links
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    text_de  TEXT    NOT NULL,
    text_en  TEXT    NOT NULL,
    url_de   TEXT,
    url_en   TEXT,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_floors
(
    key             TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position        INTEGER NOT NULL CHECK (position >= 0),
    id              INTEGER NOT NULL,
    floor           TEXT    NOT NULL,
    name_de         TEXT    NOT NULL,
    name_en         TEXT    NOT NULL,
    tumonline       TEXT    NOT NULL,
    type            TEXT    NOT NULL,
    mezzanine_shift INTEGER,
    trivial         BOOLEAN,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_iris_coverage
(
    key         TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position    INTEGER NOT NULL CHECK (position >= 0),
    building_id TEXT    NOT NULL,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_imgs
(
    key          TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position     INTEGER NOT NULL CHECK (position >= 0),
    name         TEXT    NOT NULL,
    author_text  TEXT    NOT NULL,
    author_url   TEXT,
    license_text TEXT    NOT NULL,
    license_url  TEXT,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_sources
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    name     TEXT    NOT NULL,
    url      TEXT,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_buildings_overview
(
    key        TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position   INTEGER NOT NULL CHECK (position >= 0),
    id         TEXT    NOT NULL,
    type       TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    subtext_de TEXT    NOT NULL,
    subtext_en TEXT    NOT NULL,
    thumb      TEXT,
    PRIMARY KEY (key, position)
);

CREATE TABLE location_rooms_overview_usages
(
    key      TEXT    NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    name_de  TEXT    NOT NULL,
    name_en  TEXT    NOT NULL,
    count    INTEGER NOT NULL CHECK (count >= 0),
    PRIMARY KEY (key, position)
);

CREATE TABLE location_rooms_overview_children
(
    key            TEXT    NOT NULL,
    usage_position INTEGER NOT NULL,
    position       INTEGER NOT NULL CHECK (position >= 0),
    id             TEXT    NOT NULL,
    name           TEXT    NOT NULL,
    PRIMARY KEY (key, usage_position, position),
    FOREIGN KEY (key, usage_position) REFERENCES location_rooms_overview_usages (key, position) ON DELETE CASCADE
);

CREATE TABLE location_opening_hours
(
    key         TEXT PRIMARY KEY REFERENCES de (key) ON DELETE CASCADE,
    osm         TEXT NOT NULL,
    source_url  TEXT NOT NULL,
    last_update TEXT NOT NULL,
    valid_from  TEXT,
    valid_until TEXT,
    service     TEXT
);
