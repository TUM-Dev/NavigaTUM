-- The view was never refreshed outside of tests; the table holds the rows a refresh would have
-- produced, loaded from `computed_properties.parquet`.

DROP MATERIALIZED VIEW computed_properties;

CREATE TABLE computed_properties
(
    key                        TEXT NOT NULL REFERENCES de (key) ON DELETE CASCADE,
    building_codes             TEXT,
    address                    TEXT,
    postcode                   INTEGER,
    city                       TEXT,
    level                      TEXT,
    arch_name                  TEXT,
    room_cnt                   INTEGER,
    room_cnt_without_corridors INTEGER,
    building_cnt               INTEGER
);

CREATE INDEX computed_properties_id_idx ON computed_properties (key);
