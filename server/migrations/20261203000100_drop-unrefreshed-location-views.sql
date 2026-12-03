-- These materialized views are built from the `data` blob in `de`/`en`, but nothing reads or
-- refreshes them, so they still hold whatever the migration that created them saw. `floors_de` and
-- `floors_en` cannot produce a row at all (`->>'id'` on a list). They also block dropping `data`.

DROP MATERIALIZED VIEW computed_properties;
DROP MATERIALIZED VIEW buildings_section;
DROP MATERIALIZED VIEW rooms_section;
DROP MATERIALIZED VIEW floors_de;
DROP MATERIALIZED VIEW floors_en;
