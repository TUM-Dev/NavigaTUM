-- The location data the details route reads, as plain tables loaded from the data pipeline's
-- `<table>.parquet` files instead of the `api_data.json` blob in `de.data`/`en.data`.
-- Lists keep their order in `position`; localised strings come as `_de`/`_en` column pairs.

-- The tables from #3079 get the order of their rows, and `parents` the English name and type.
-- Every start reloads them in full, so emptying them here loses nothing and lets `position` be
-- NOT NULL right away.
TRUNCATE parents, sources, urls_de, urls_en, location_images;

ALTER TABLE parents
    ADD COLUMN position INTEGER NOT NULL CHECK (position >= 0),
    ADD COLUMN name_en  TEXT,
    ADD COLUMN type     TEXT,
    ADD PRIMARY KEY (key, position);
ALTER TABLE sources
    ADD COLUMN position INTEGER NOT NULL CHECK (position >= 0),
    ADD PRIMARY KEY (key, position);
ALTER TABLE urls_de
    ADD COLUMN position INTEGER NOT NULL CHECK (position >= 0),
    ADD PRIMARY KEY (key, position);
ALTER TABLE urls_en
    ADD COLUMN position INTEGER NOT NULL CHECK (position >= 0),
    ADD PRIMARY KEY (key, position);
ALTER TABLE location_images
    ADD COLUMN position INTEGER NOT NULL CHECK (position >= 0),
    ADD PRIMARY KEY (key, position);

-- Each primary key starts with `key`, so it replaces these.
DROP INDEX parents_key_idx;
DROP INDEX sources_key_idx;
DROP INDEX urls_de_key_idx;
DROP INDEX urls_en_key_idx;
DROP INDEX location_images_key_idx;

-- The details fields no other table holds.
CREATE TABLE location_details
(
    key                          TEXT PRIMARY KEY REFERENCES de (key) ON DELETE CASCADE,
    maps_default                 TEXT    NOT NULL,
    mensa_canteen_id             TEXT,
    -- Most entries have no `imgs`, a few have an empty list; the response keeps the difference.
    has_imgs                     BOOLEAN NOT NULL,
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
    position       INTEGER NOT NULL CHECK (position >= 0),
    usage_position INTEGER NOT NULL,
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
