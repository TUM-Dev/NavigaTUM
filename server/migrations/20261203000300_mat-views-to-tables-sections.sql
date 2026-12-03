-- The views were never refreshed outside of tests; the tables hold the rows a refresh would have
-- produced, loaded from `buildings_section.parquet` and `rooms_section.parquet`.

DROP MATERIALIZED VIEW buildings_section;
DROP MATERIALIZED VIEW rooms_section;

CREATE TABLE buildings_section
(
    key     TEXT NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    id      TEXT,
    name    TEXT,
    thumb   TEXT,
    subtext TEXT,
    visible BOOLEAN
);

CREATE INDEX buildings_section_id_idx ON buildings_section (key);

CREATE TABLE rooms_section
(
    key           TEXT NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    usage_name    TEXT,
    location_id   TEXT,
    location_name TEXT
);

CREATE INDEX rooms_section_id_idx ON rooms_section (key);
