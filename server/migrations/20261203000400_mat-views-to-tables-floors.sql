-- The views read `props.floors` as an object, but it is a list, so a refresh produced one all-NULL
-- row. The tables hold what they were meant to: every distinct floor, loaded from
-- `floors_de.parquet` and `floors_en.parquet`.

DROP MATERIALIZED VIEW floors_de;
DROP MATERIALIZED VIEW floors_en;

CREATE TABLE floors_de
(
    id        INTEGER,
    floor     TEXT,
    tumonline TEXT,
    type      TEXT,
    name      TEXT
);

CREATE TABLE floors_en
(
    id        INTEGER,
    floor     TEXT,
    tumonline TEXT,
    type      TEXT,
    name      TEXT
);
