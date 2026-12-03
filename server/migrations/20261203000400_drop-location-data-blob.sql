-- `de` and `en` stop storing the `api_data.json` blob. The columns generated from it become
-- plain columns that keep their values; the server now loads them from `locations.parquet`.
-- `hash` goes with the incremental load it keyed.

ALTER TABLE de
    DROP COLUMN hash,
    ALTER COLUMN lat DROP EXPRESSION,
    ALTER COLUMN lon DROP EXPRESSION,
    ALTER COLUMN name DROP EXPRESSION,
    ALTER COLUMN type_common_name DROP EXPRESSION,
    ALTER COLUMN type DROP EXPRESSION,
    ALTER COLUMN calendar_url DROP EXPRESSION,
    ALTER COLUMN coordinate_accuracy DROP EXPRESSION,
    ALTER COLUMN coordinate_source DROP EXPRESSION,
    ALTER COLUMN comment DROP EXPRESSION,
    ALTER COLUMN tumonline_room_nr DROP EXPRESSION,
    ALTER COLUMN usage_id DROP EXPRESSION,
    ALTER COLUMN operator_id DROP EXPRESSION;

ALTER TABLE en
    ALTER COLUMN lat DROP EXPRESSION,
    ALTER COLUMN lon DROP EXPRESSION,
    ALTER COLUMN name DROP EXPRESSION,
    ALTER COLUMN type_common_name DROP EXPRESSION,
    ALTER COLUMN type DROP EXPRESSION,
    ALTER COLUMN calendar_url DROP EXPRESSION,
    ALTER COLUMN coordinate_accuracy DROP EXPRESSION,
    ALTER COLUMN coordinate_source DROP EXPRESSION,
    ALTER COLUMN comment DROP EXPRESSION,
    ALTER COLUMN tumonline_room_nr DROP EXPRESSION,
    ALTER COLUMN usage_id DROP EXPRESSION,
    ALTER COLUMN operator_id DROP EXPRESSION;

-- Without CASCADE, so anything still reading the blob fails the migration instead of vanishing.
ALTER TABLE de DROP COLUMN data;
ALTER TABLE en DROP COLUMN data;
