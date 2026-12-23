-- Clubs and admins now submit events on Campus-Backend (api.tum.app), and `refresh::events` mirrors
-- the ones with a pin, an image, and an end time into this table. The rows keep Campus-Backend's id,
-- so a marker keeps its tile feature id and its cached image across refreshes.
DROP VIEW events_active;
DROP VIEW events_upcoming;

-- The rows loaded from events.parquet have no Campus-Backend id; the first refresh refills the table.
TRUNCATE TABLE events;

-- Campus-Backend organisers are free text, so the TUMonline organisation goes. `image` and
-- `thumbnail` hold absolute api.tum.app URLs: the full photo for the popup and its square crop
-- for the marker.
ALTER TABLE events
    DROP COLUMN organising_org_id,
    ALTER COLUMN id DROP DEFAULT,
    ADD COLUMN thumbnail TEXT NOT NULL,
    ADD COLUMN location  TEXT NULL,
    ADD COLUMN organizer TEXT NULL,
    ADD COLUMN link      TEXT NULL;
DROP SEQUENCE events_id_seq;

-- appears_at stays out of the projection, as before: it is a server-side gate only.
CREATE VIEW events_active AS
SELECT id,
       name,
       description,
       image,
       thumbnail,
       image_author,
       location,
       organizer,
       link,
       starts_at,
       ends_at,
       ST_SetSRID(ST_MakePoint(coordinate[1], coordinate[0]), 4326)::geometry(Point, 4326) AS geometry,
       EXTRACT(EPOCH FROM starts_at)::bigint AS starts_at_epoch,
       EXTRACT(EPOCH FROM ends_at)::bigint   AS ends_at_epoch
FROM events
WHERE now() BETWEEN appears_at AND ends_at;

-- The /map "next 2 weeks" feed; a superset of events_active because appears_at is at most 48h early.
CREATE VIEW events_upcoming AS
SELECT id,
       name,
       description,
       image,
       thumbnail,
       image_author,
       location,
       organizer,
       link,
       starts_at,
       ends_at,
       ST_SetSRID(ST_MakePoint(coordinate[1], coordinate[0]), 4326)::geometry(Point, 4326) AS geometry,
       EXTRACT(EPOCH FROM starts_at)::bigint AS starts_at_epoch,
       EXTRACT(EPOCH FROM ends_at)::bigint   AS ends_at_epoch
FROM events
WHERE now() <= ends_at
  AND starts_at <= now() + INTERVAL '14 days';
