-- Nothing reads these, and nothing ever has. The materialized views were never refreshed outside
-- of tests (`floors_de`/`floors_en` could not even produce a row), and the tables only ever got
-- rewritten by their own loaders.

DROP MATERIALIZED VIEW computed_properties;
DROP MATERIALIZED VIEW buildings_section;
DROP MATERIALIZED VIEW rooms_section;
DROP MATERIALIZED VIEW floors_de;
DROP MATERIALIZED VIEW floors_en;

DROP TABLE ranking_factors;
DROP TABLE operators_de;
DROP TABLE operators_en;
DROP TABLE sources;
DROP TABLE usages;
DROP TABLE urls_de;
DROP TABLE urls_en;
DROP TABLE parents;
DROP TABLE location_images;

-- Generated from the `data` blob, but nothing selects them.
ALTER TABLE de
    DROP COLUMN tumonline_room_nr,
    DROP COLUMN usage_id,
    DROP COLUMN operator_id;
ALTER TABLE en
    DROP COLUMN tumonline_room_nr,
    DROP COLUMN usage_id,
    DROP COLUMN operator_id;
