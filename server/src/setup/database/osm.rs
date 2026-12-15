//! Coordinate and floor level overrides sourced from OpenStreetMap.
//!
//! Once a room is mapped in OSM and tagged `ref:tum`, its polygon is the authoritative
//! location. osm2pgsql materialises those polygons into the `rooms` table (same database,
//! separate ownership); here we project each onto a point and rewrite the matching
//! location's coordinates, and take each floor's level from them.

use sqlx::{Postgres, Transaction};
use tracing::{debug, info};

/// Per-language override; `{TABLE}` is substituted with a trusted, hard-coded table name.
///
/// The point lands on the polygon (`ST_PointOnSurface`, inside even concave rooms), reprojected
/// from web mercator to WGS84; `coordinate_accuracy` is cleared because this is a precise
/// room-level coordinate.
const OVERRIDE_TEMPLATE: &str = r"
UPDATE {TABLE} AS t
SET lat                 = c.lat,
    lon                 = c.lon,
    coordinate_source   = 'osm',
    coordinate_accuracy = NULL
FROM (
    SELECT DISTINCT ON (ref_tum)
           ref_tum                                           AS key,
           ST_X(ST_Transform(ST_PointOnSurface(geom), 4326)) AS lon,
           ST_Y(ST_Transform(ST_PointOnSurface(geom), 4326)) AS lat
    FROM rooms
    WHERE ref_tum IS NOT NULL AND NOT ST_IsEmpty(geom)
    ORDER BY ref_tum, ST_Area(geom) DESC
) c
WHERE c.key = t.key
";

/// The per-language location tables `OVERRIDE_TEMPLATE` is applied to.
const LOCALISED_TABLES: [&str; 2] = ["de", "en"];

/// A room is on the levels of its largest polygon, and each entry of a `ref:tum` list such as
/// `5502.U1.298C;5502.EG.298C` is a room on all of that polygon's levels. A room on one level,
/// and in no list, is on it. Any other room is on the level, among its own, that most such
/// single-level rooms of its floor are on, else on its floor's short name, else, unless it is in
/// a list, on its lowest. Unmapped rooms, and list rooms none of whose levels fit, take the level most
/// mapped rooms of their building's floor are on, and parents the level most of their rooms are
/// on. Ties go to the lowest level, the first one `mode()` sees.
const FLOOR_LEVELS: &str = r"
WITH osm AS (SELECT ref_tum, level_min, level_max, listed
             FROM (SELECT trim(ref)                                                              AS ref_tum,
                          level_min,
                          level_max,
                          cardinality(string_to_array(rooms.ref_tum, ';')) > 1                   AS listed,
                          rank() OVER (PARTITION BY trim(ref) ORDER BY ST_Area(geom) DESC) AS area_rank
                   FROM rooms
                            CROSS JOIN unnest(string_to_array(rooms.ref_tum, ';')) AS ref
                   WHERE NOT ST_IsEmpty(geom)) polygons
             WHERE area_rank = 1),
     refs AS (SELECT ref_tum, min(level_min) AS level_min, max(level_max) AS level_max, bool_or(listed) AS listed
              FROM osm
              GROUP BY ref_tum),
     one_level AS (SELECT ref_tum, level_min AS level
                   FROM refs
                   WHERE level_min = level_max
                     AND NOT listed),
     floor_votes AS (SELECT split_part(ref_tum, '.', 1) AS building,
                            split_part(ref_tum, '.', 2) AS floor,
                            level,
                            count(*)                    AS rooms
                     FROM one_level
                     WHERE ref_tum LIKE '%.%.%'
                     GROUP BY 1, 2, 3),
     room_floors AS (SELECT f.key,
                            f.tumonline,
                            CASE WHEN f.floor ~ '^-?[0-9]+$' THEN f.floor::real END AS short_name_level
                     FROM location_floors f
                              JOIN de ON de.key = f.key AND de.type = 'room'),
     several_levels AS (SELECT DISTINCT ON (r.ref_tum) r.ref_tum, c.level
                        FROM refs r
                                 JOIN room_floors f ON f.key = r.ref_tum
                                 CROSS JOIN LATERAL (SELECT 0 AS rule, v.level, v.rooms
                                                     FROM floor_votes v
                                                     WHERE v.building = split_part(f.key, '.', 1)
                                                       AND v.floor = f.tumonline
                                                     UNION ALL
                                                     SELECT 1, f.short_name_level, 0
                                                     UNION ALL
                                                     SELECT 2, r.level_min, 0
                                                     WHERE NOT r.listed) c
                        WHERE (r.level_min <> r.level_max OR r.listed)
                          AND EXISTS (SELECT
                                      FROM osm o
                                      WHERE o.ref_tum = r.ref_tum
                                        AND c.level BETWEEN o.level_min AND o.level_max)
                        ORDER BY r.ref_tum, c.rule, c.rooms DESC, c.level),
     osm_levels AS (SELECT ref_tum, level
                    FROM one_level
                    UNION ALL
                    SELECT ref_tum, level
                    FROM several_levels),
     osm_floors AS (SELECT split_part(ref_tum, '.', 1)          AS building,
                           split_part(ref_tum, '.', 2)          AS floor,
                           mode() WITHIN GROUP (ORDER BY level) AS level
                    FROM osm_levels
                    WHERE ref_tum LIKE '%.%.%'
                    GROUP BY 1, 2),
     room_levels AS (SELECT r.key, r.tumonline, COALESCE(o.level, fl.level) AS level
                     FROM room_floors r
                              LEFT JOIN osm_levels o ON o.ref_tum = r.key
                              LEFT JOIN osm_floors fl
                                        ON fl.building = split_part(r.key, '.', 1) AND fl.floor = r.tumonline),
     covered AS (SELECT key AS owner, tumonline, level
                 FROM room_levels
                 WHERE level IS NOT NULL
                 UNION ALL
                 SELECT p.id, r.tumonline, r.level
                 FROM room_levels r
                          JOIN parents p ON p.key = r.key
                 WHERE r.level IS NOT NULL)
INSERT INTO location_floor_levels (key, position, level)
SELECT t.key, t.position, c.level
FROM location_floors t
         JOIN (SELECT owner, tumonline, mode() WITHIN GROUP (ORDER BY level) AS level
               FROM covered
               GROUP BY owner, tumonline) c ON c.owner = t.key AND c.tumonline = t.tumonline
";

/// POIs have no rooms below them, so they take the levels of their parent.
const POI_FLOOR_LEVELS: &str = r"
INSERT INTO location_floor_levels (key, position, level)
SELECT t.key, t.position, pl.level
FROM location_floors t
         JOIN de ON de.key = t.key AND de.type = 'poi'
         JOIN parents p ON p.key = t.key AND p.position = (SELECT max(position) FROM parents WHERE key = t.key)
         JOIN location_floors pf ON pf.key = p.id AND pf.tumonline = t.tumonline
         JOIN location_floor_levels pl ON pl.key = pf.key AND pl.position = pf.position
";

/// Whether osm2pgsql's `rooms` table exists.
///
/// `rooms` is owned by osm2pgsql and absent in migration-only setups (local dev, tests), so
/// it is not part of the schema the `sqlx::query!` macro verifies against: we guard on its
/// existence and use runtime queries.
async fn rooms_table_exists(tx: &mut Transaction<'_, Postgres>) -> anyhow::Result<bool> {
    let rooms_table: Option<String> =
        sqlx::query_scalar("SELECT to_regclass('public.rooms')::text")
            .fetch_one(&mut **tx)
            .await?;
    Ok(rooms_table.is_some())
}

/// Fills `location_floor_levels` from the `ref:tum` tagged rooms, within every load.
#[tracing::instrument(skip(tx))]
pub(super) async fn override_floor_levels(
    tx: &mut Transaction<'_, Postgres>,
) -> anyhow::Result<()> {
    if !rooms_table_exists(tx).await? {
        debug!("rooms table absent (osm2pgsql not loaded); skipping ref:tum floor levels");
        return Ok(());
    }
    let floors = sqlx::query(FLOOR_LEVELS)
        .execute(&mut **tx)
        .await?
        .rows_affected();
    let pois = sqlx::query(POI_FLOOR_LEVELS)
        .execute(&mut **tx)
        .await?
        .rows_affected();
    info!(floors, pois, "applied ref:tum floor levels");
    Ok(())
}

/// Rewrites the coordinates of every location whose key matches a `ref:tum` tagged room.
///
/// Idempotent, and run within every load, as the load rewrites every location's coordinates
/// from the pipeline's data.
#[tracing::instrument(skip(tx))]
pub(super) async fn override_room_coords(tx: &mut Transaction<'_, Postgres>) -> anyhow::Result<()> {
    if !rooms_table_exists(tx).await? {
        debug!("rooms table absent (osm2pgsql not loaded); skipping ref:tum coordinate override");
        return Ok(());
    }

    // If a ref:tum is mapped to more than one polygon, the template prefers the larger one.
    for table in LOCALISED_TABLES {
        // `table` is a hard-coded literal, never user input, so the interpolation is safe.
        let sql = sqlx::AssertSqlSafe(OVERRIDE_TEMPLATE.replace("{TABLE}", table));
        let updated = sqlx::query(sql).execute(&mut **tx).await?.rows_affected();
        info!(table, updated, "applied ref:tum coordinate override");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::setup::tests::PostgresTestContainer;
    use rstest::rstest;

    /// `replace` must substitute the `{TABLE}` token, and the result must name the table.
    /// The cases mirror `LOCALISED_TABLES`, so every table the override runs against is covered.
    #[rstest]
    #[case::de("de")]
    #[case::en("en")]
    fn substitutes_placeholders_only(#[case] table: &str) {
        assert!(
            super::LOCALISED_TABLES.contains(&table),
            "case `{table}` is not a table the override actually runs against"
        );
        let sql = super::OVERRIDE_TEMPLATE.replace("{TABLE}", table);

        assert!(
            sql.contains(&format!("UPDATE {table} AS t")),
            "table not substituted:{sql}"
        );
        assert!(!sql.contains("{TABLE}"), "placeholder left behind:{sql}");
    }

    /// Mirrors the osm2pgsql-owned table: generic geometry in web mercator plus `ref:tum` and levels.
    async fn create_rooms_table(pool: &sqlx::Pool<sqlx::Postgres>) {
        sqlx::query(
            "CREATE TABLE rooms (ref_tum text, level_min real NOT NULL DEFAULT 0, \
             level_max real NOT NULL DEFAULT 0, geom geometry NOT NULL)",
        )
        .execute(pool)
        .await
        .unwrap();
    }

    /// Seeds a `de`+`en` room at (0,0) with a building-accurate non-OSM coordinate, as the
    /// data pipeline would produce it.
    async fn seed_room(pool: &sqlx::Pool<sqlx::Postgres>, key: &str) {
        for sql in [
            "INSERT INTO de(key, name, type, type_common_name, lat, lon, coordinate_source, coordinate_accuracy) \
             VALUES ($1, $1, 'room', 'room', 0, 0, 'inferred', 'building')",
            "INSERT INTO en(key, name, type, type_common_name, lat, lon, coordinate_source, coordinate_accuracy) \
             VALUES ($1, $1, 'room', 'room', 0, 0, 'inferred', 'building')",
        ] {
            sqlx::query(sql).bind(key).execute(pool).await.unwrap();
        }
    }

    /// Inserts a square `ref:tum` room of half-width `half` degrees centred on (`lon`, `lat`),
    /// stored in web mercator like osm2pgsql does.
    async fn insert_osm_room(
        pool: &sqlx::Pool<sqlx::Postgres>,
        ref_tum: &str,
        lon: f64,
        lat: f64,
        half: f64,
    ) {
        let wkt = format!(
            "POLYGON(({w} {s},{e} {s},{e} {n},{w} {n},{w} {s}))",
            w = lon - half,
            e = lon + half,
            s = lat - half,
            n = lat + half,
        );
        sqlx::query(
            "INSERT INTO rooms(ref_tum, geom) \
             VALUES ($1, ST_Transform(ST_SetSRID(ST_GeomFromText($2), 4326), 3857))",
        )
        .bind(ref_tum)
        .bind(wkt)
        .execute(pool)
        .await
        .unwrap();
    }

    /// `(lat, lon, coordinate_source, coordinate_accuracy)` of one location.
    type Coords = (f64, f64, String, Option<String>);

    async fn coords(pool: &sqlx::Pool<sqlx::Postgres>, query: &'static str, key: &str) -> Coords {
        sqlx::query_as(query)
            .bind(key)
            .fetch_one(pool)
            .await
            .unwrap()
    }
    const DE_COORDS: &str =
        "SELECT lat, lon, coordinate_source, coordinate_accuracy FROM de WHERE key=$1";
    const EN_COORDS: &str =
        "SELECT lat, lon, coordinate_source, coordinate_accuracy FROM en WHERE key=$1";

    async fn override_room_coords(pool: &sqlx::Pool<sqlx::Postgres>) {
        let mut tx = pool.begin().await.unwrap();
        super::override_room_coords(&mut tx).await.unwrap();
        tx.commit().await.unwrap();
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn no_op_when_rooms_table_absent() {
        let pg = PostgresTestContainer::new().await;
        seed_room(&pg.pool, "0101.01.116").await;

        override_room_coords(&pg.pool).await;

        let (lat, _, source, _) = coords(&pg.pool, DE_COORDS, "0101.01.116").await;
        assert_eq!(source, "inferred");
        assert!(lat.abs() < f64::EPSILON, "lat was {lat}");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn overrides_tagged_room_in_both_languages() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_room(&pg.pool, "0101.01.116").await;
        seed_room(&pg.pool, "0101.01.117").await; // untagged, must stay untouched
        insert_osm_room(&pg.pool, "0101.01.116", 11.6674, 48.2624, 0.0005).await;

        override_room_coords(&pg.pool).await;

        for query in [DE_COORDS, EN_COORDS] {
            let (lat, lon, source, accuracy) = coords(&pg.pool, query, "0101.01.116").await;
            assert_eq!(source, "osm");
            assert!(
                accuracy.is_none(),
                "OSM coords are room-precise: {accuracy:?}"
            );
            assert!((lat - 48.2624).abs() < 0.001, "lat was {lat}");
            assert!((lon - 11.6674).abs() < 0.001, "lon was {lon}");
        }

        let (_, _, untouched, _) = coords(&pg.pool, DE_COORDS, "0101.01.117").await;
        assert_eq!(untouched, "inferred");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn prefers_larger_polygon_on_duplicate_ref() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_room(&pg.pool, "0101.01.116").await;
        insert_osm_room(&pg.pool, "0101.01.116", 11.0, 48.0, 0.0001).await; // small
        insert_osm_room(&pg.pool, "0101.01.116", 12.0, 49.0, 0.001).await; // large, wins

        override_room_coords(&pg.pool).await;

        let (lat, lon, _, _) = coords(&pg.pool, DE_COORDS, "0101.01.116").await;
        assert!((lat - 49.0).abs() < 0.001, "lat was {lat}");
        assert!((lon - 12.0).abs() < 0.001, "lon was {lon}");
    }

    async fn insert_osm_room_on_levels(
        pool: &sqlx::Pool<sqlx::Postgres>,
        ref_tum: &str,
        (level_min, level_max): (f32, f32),
        half: f64,
    ) {
        sqlx::query(
            "INSERT INTO rooms(ref_tum, level_min, level_max, geom) \
             VALUES ($1, $2, $3, ST_Transform(ST_Buffer(ST_SetSRID(ST_MakePoint(11.6, 48.2), 4326), $4, 'quad_segs=1'), 3857))",
        )
        .bind(ref_tum)
        .bind(level_min)
        .bind(level_max)
        .bind(half)
        .execute(pool)
        .await
        .unwrap();
    }

    /// One row per level of `level=<levels joined by ;>` with the same polygon, as osm2pgsql writes them.
    async fn insert_osm_room_on_level_list(
        pool: &sqlx::Pool<sqlx::Postgres>,
        ref_tum: &str,
        levels: &[f32],
    ) {
        for &level in levels {
            insert_osm_room_on_levels(pool, ref_tum, (level, level), 0.001).await;
        }
    }

    async fn seed_location(
        pool: &sqlx::Pool<sqlx::Postgres>,
        key: &str,
        r#type: &str,
        parents: &[&str],
        floors: &[&str],
    ) {
        sqlx::query(
            "INSERT INTO de(key, name, type, type_common_name, lat, lon, coordinate_source) \
             VALUES ($1, $1, $2, $2, 0, 0, 'inferred')",
        )
        .bind(key)
        .bind(r#type)
        .execute(pool)
        .await
        .unwrap();
        for (position, parent) in (0_i32..).zip(parents) {
            sqlx::query("INSERT INTO parents(key, position, id) VALUES ($1, $2, $3)")
                .bind(key)
                .bind(position)
                .bind(parent)
                .execute(pool)
                .await
                .unwrap();
        }
        for (position, tumonline) in (0_i32..).zip(floors) {
            sqlx::query(
                "INSERT INTO location_floors(key, position, id, floor, name_de, name_en, tumonline, type) \
                 VALUES ($1, $2, $2, $3, $4, $4, $4, 'upper')",
            )
            .bind(key)
            .bind(position)
            .bind(short_name(tumonline))
            .bind(tumonline)
            .execute(pool)
            .await
            .unwrap();
        }
    }

    /// The short name `data/processors/sections.py` gives an unpatched floor, e.g. `-1` for `U1`.
    fn short_name(tumonline: &str) -> String {
        if tumonline == "EG" {
            "0".to_string()
        } else if let Some(basement) = tumonline.strip_prefix('U') {
            format!("-{basement}")
        } else {
            tumonline
                .parse::<u8>()
                .map_or_else(|_| tumonline.to_string(), |upper| upper.to_string())
        }
    }

    /// Seeds `building` with `floors`, and every room of `rooms` on the floor its key names.
    async fn seed_building(
        pool: &sqlx::Pool<sqlx::Postgres>,
        building: &str,
        floors: &[&str],
        rooms: &[&str],
    ) {
        seed_location(pool, building, "building", &["root"], floors).await;
        for room in rooms {
            let floor = room.split('.').nth(1).unwrap();
            seed_location(pool, room, "room", &["root", building], &[floor]).await;
        }
    }

    /// `<key> <tumonline> <level>` of each floor of `key`, or of every location; `-` for no level.
    async fn floor_levels(pool: &sqlx::Pool<sqlx::Postgres>, key: Option<&str>) -> String {
        let rows: Vec<(String, String, Option<f32>)> = sqlx::query_as(
            "SELECT f.key, f.tumonline, l.level FROM location_floors f \
             LEFT JOIN location_floor_levels l USING (key, position) \
             WHERE $1::text IS NULL OR f.key = $1 ORDER BY f.key, f.position",
        )
        .bind(key)
        .fetch_all(pool)
        .await
        .unwrap();
        rows.into_iter()
            .map(|(key, tumonline, level)| {
                let level = level.map_or_else(|| "-".to_string(), |l| l.to_string());
                format!("{key} {tumonline} {level}")
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    async fn override_floor_levels(pool: &sqlx::Pool<sqlx::Postgres>) {
        let mut tx = pool.begin().await.unwrap();
        super::override_floor_levels(&mut tx).await.unwrap();
        tx.commit().await.unwrap();
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn floor_levels_stay_null_without_rooms_table() {
        let pg = PostgresTestContainer::new().await;
        seed_location(&pg.pool, "A", "building", &["root"], &["EG", "01"]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, None).await, @r"
        A EG -
        A 01 -
        ");
    }

    /// Mezzanines OSM skips (`A`), maps at 0.5 (`C`) or as a full level (`D`), a gap (`E`) and an unmapped building (`B`).
    #[tokio::test]
    #[tracing_test::traced_test]
    async fn floor_levels_come_from_the_mapped_rooms() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        let campus = ["root", "c"];
        seed_location(
            &pg.pool,
            "c",
            "campus",
            &["root"],
            &["EG", "Z1", "01", "02", "06"],
        )
        .await;
        for (building, floors) in [
            ("A", &["EG", "Z1", "01", "02"][..]),
            ("B", &["01"]),
            ("C", &["Z1"]),
            ("D", &["Z1", "01"]),
            ("E", &["EG", "06"]),
        ] {
            seed_location(&pg.pool, building, "building", &campus, floors).await;
        }
        for room in [
            "A.EG.001", "A.Z1.001", "A.01.001", "A.01.002", "A.01.003", "A.01.004", "A.02.001",
            "B.01.001", "C.Z1.001", "D.Z1.001", "D.01.001", "E.EG.001", "E.06.001",
        ] {
            let mut parts = room.split('.');
            let (building, floor) = (parts.next().unwrap(), parts.next().unwrap());
            seed_location(&pg.pool, room, "room", &["root", "c", building], &[floor]).await;
        }
        seed_location(
            &pg.pool,
            "poi-room",
            "poi",
            &["root", "c", "A", "A.01.003"],
            &["01"],
        )
        .await;
        seed_location(
            &pg.pool,
            "poi-building",
            "poi",
            &["root", "c", "A"],
            &["EG", "Z1", "01", "02"],
        )
        .await;
        for (room, levels) in [
            ("A.EG.001", (0.0, 0.0)),
            ("A.01.001", (1.0, 1.0)),
            ("A.01.003", (2.0, 2.0)),
            ("A.01.004", (1.0, 1.0)),
            ("A.02.001", (2.0, 3.0)),
            ("C.Z1.001", (0.5, 0.5)),
            ("D.Z1.001", (1.0, 1.0)),
            ("D.01.001", (2.0, 2.0)),
            ("E.EG.001", (0.0, 0.0)),
            ("E.06.001", (6.0, 6.0)),
        ] {
            insert_osm_room_on_levels(&pg.pool, room, levels, 0.001).await;
        }
        insert_osm_room_on_levels(&pg.pool, "A.EG.001", (5.0, 5.0), 0.000_01).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, None).await, @"
        A EG 0
        A Z1 -
        A 01 1
        A 02 2
        A.01.001 01 1
        A.01.002 01 1
        A.01.003 01 2
        A.01.004 01 1
        A.02.001 02 2
        A.EG.001 EG 0
        A.Z1.001 Z1 -
        B 01 -
        B.01.001 01 -
        c EG 0
        c Z1 0.5
        c 01 1
        c 02 2
        c 06 6
        C Z1 0.5
        C.Z1.001 Z1 0.5
        D Z1 1
        D 01 2
        D.01.001 01 2
        D.Z1.001 Z1 1
        E EG 0
        E 06 6
        E.06.001 06 6
        E.EG.001 EG 0
        poi-building EG 0
        poi-building Z1 -
        poi-building 01 1
        poi-building 02 2
        poi-room 01 2
        ");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_room_on_two_levels_takes_the_level_of_its_floor() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5601", &["01"], &["5601.01.001", "5601.01.002"]).await;
        insert_osm_room_on_levels(&pg.pool, "5601.01.001", (1.0, 1.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5601.01.002", &[2.0, 1.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5601.01.002")).await, @"5601.01.002 01 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_hall_alone_on_its_floor_takes_the_level_of_its_floor_number() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5602", &["U1", "EG"], &["5602.EG.001"]).await;
        insert_osm_room_on_level_list(&pg.pool, "5602.EG.001", &[-1.0, 0.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5602.EG.001")).await, @"5602.EG.001 EG 0");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_hall_on_a_level_range_takes_the_level_of_its_floor_number() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5602", &["EG", "01"], &["5602.01.001"]).await;
        insert_osm_room_on_levels(&pg.pool, "5602.01.001", (0.0, 1.0), 0.001).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5602.01.001")).await, @"5602.01.001 01 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_hall_alone_on_a_renamed_floor_takes_the_level_of_its_short_name() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "0509", &["Z1", "02"], &["0509.02.001"]).await;
        sqlx::query("UPDATE location_floors SET floor = '1' WHERE tumonline = '02'")
            .execute(&pg.pool)
            .await
            .unwrap();
        insert_osm_room_on_level_list(&pg.pool, "0509.02.001", &[2.0, 1.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("0509.02.001")).await, @"0509.02.001 02 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_floor_with_only_a_hall_on_two_levels_keeps_its_own_level() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5508",
            &["01", "02"],
            &["5508.01.001", "5508.02.801"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5508.01.001", (1.0, 1.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5508.02.801", &[1.0, 2.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5508")).await, @r"
        5508 01 1
        5508 02 2
        ");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn an_elevator_puts_every_room_of_its_ref_list_on_that_rooms_floor() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5502",
            &["U1", "EG"],
            &["5502.U1.201", "5502.U1.298C", "5502.EG.204", "5502.EG.298C"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5502.EG.204", (0.0, 0.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5502.U1.298C;5502.EG.298C", &[0.0, -1.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5502.U1.201")).await, @"5502.U1.201 U1 -1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_floor_takes_the_level_of_its_only_mapped_room() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "0503",
            &["03", "04"],
            &["0503.03.001", "0503.04.301", "0503.04.317"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "0503.03.001", (3.0, 3.0), 0.001).await;
        insert_osm_room_on_levels(&pg.pool, "0503.04.317", (9.0, 9.0), 0.001).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("0503.04.301")).await, @"0503.04.301 04 9");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_room_on_two_levels_follows_its_floor_above_a_mezzanine() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5532",
            &["EG", "Z1", "01"],
            &["5532.EG.001", "5532.Z1.001", "5532.01.001", "5532.01.002"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5532.EG.001", (0.0, 0.0), 0.001).await;
        insert_osm_room_on_levels(&pg.pool, "5532.Z1.001", (1.0, 1.0), 0.001).await;
        insert_osm_room_on_levels(&pg.pool, "5532.01.001", (2.0, 2.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5532.01.002", &[1.0, 2.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5532.01.002")).await, @"5532.01.002 01 2");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_room_on_levels_other_than_its_floor_takes_its_lowest_level() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5601", &["01"], &["5601.01.001", "5601.01.002"]).await;
        insert_osm_room_on_levels(&pg.pool, "5601.01.001", (1.0, 1.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5601.01.002", &[5.0, 4.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5601.01.002")).await, @"5601.01.002 01 4");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_hall_alone_on_a_mezzanine_takes_its_lowest_level() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "0101", &["EG", "Z1"], &["0101.Z1.001"]).await;
        insert_osm_room_on_level_list(&pg.pool, "0101.Z1.001", &[1.0, 0.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("0101.Z1.001")).await, @"0101.Z1.001 Z1 0");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_room_on_two_levels_takes_the_more_common_one_on_its_floor() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        let rooms = [
            "5606.01.001",
            "5606.01.002",
            "5606.01.003",
            "5606.01.004",
            "5606.01.005",
        ];
        seed_building(
            &pg.pool,
            "5606",
            &["01"],
            &[&rooms[..], &["5606.01.006"]].concat(),
        )
        .await;
        for (room, level) in rooms.into_iter().zip([1.0, 1.0, 1.0, 2.0, 2.0]) {
            insert_osm_room_on_levels(&pg.pool, room, (level, level), 0.001).await;
        }
        insert_osm_room_on_level_list(&pg.pool, "5606.01.006", &[3.0, 2.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5606.01.006")).await, @"5606.01.006 01 2");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_room_on_two_levels_off_its_floors_majority_takes_its_short_name() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5606", &["01"], &["5606.01.001", "5606.01.002"]).await;
        insert_osm_room_on_levels(&pg.pool, "5606.01.001", (2.0, 2.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5606.01.002", &[0.0, 1.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5606.01.002")).await, @"5606.01.002 01 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn an_unmapped_room_takes_the_lower_level_on_a_tie() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5606",
            &["01"],
            &["5606.01.001", "5606.01.002", "5606.01.003"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5606.01.001", (2.0, 2.0), 0.001).await;
        insert_osm_room_on_levels(&pg.pool, "5606.01.002", (1.0, 1.0), 0.001).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5606.01.003")).await, @"5606.01.003 01 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_building_takes_the_lower_level_on_a_tie() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(&pg.pool, "5606", &["01"], &["5606.01.001", "5606.01.002"]).await;
        insert_osm_room_on_levels(&pg.pool, "5606.01.001", (2.0, 2.0), 0.001).await;
        insert_osm_room_on_levels(&pg.pool, "5606.01.002", (1.0, 1.0), 0.001).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5606")).await, @"5606 01 1");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn an_elevator_puts_its_ground_floor_room_on_the_ground_floor() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5502",
            &["U1", "EG"],
            &["5502.U1.298C", "5502.EG.204", "5502.EG.298C"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5502.EG.204", (0.0, 0.0), 0.001).await;
        insert_osm_room_on_level_list(&pg.pool, "5502.U1.298C;5502.EG.298C", &[0.0, -1.0]).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5502.EG.298C")).await, @"5502.EG.298C EG 0");
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_ref_list_ignores_whitespace_and_repeated_rooms() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5502",
            &["U1", "EG"],
            &["5502.U1.299D", "5502.EG.299D"],
        )
        .await;
        insert_osm_room_on_level_list(
            &pg.pool,
            "5502.U1.299D ; 5502.EG.299D;5502.EG.299D",
            &[0.0, -1.0],
        )
        .await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5502.EG.299D")).await, @"5502.EG.299D EG 0");
    }

    /// An elevator drawn once per level carries the whole list on each, so each room only fits on one of them.
    #[tokio::test]
    #[tracing_test::traced_test]
    async fn a_ref_list_on_one_level_does_not_move_the_other_floors() {
        let pg = PostgresTestContainer::new().await;
        create_rooms_table(&pg.pool).await;
        seed_building(
            &pg.pool,
            "5502",
            &["U1", "EG"],
            &["5502.U1.298C", "5502.EG.298C", "5502.EG.204"],
        )
        .await;
        insert_osm_room_on_levels(&pg.pool, "5502.U1.298C;5502.EG.298C", (-1.0, -1.0), 0.001).await;

        override_floor_levels(&pg.pool).await;

        insta::assert_snapshot!(floor_levels(&pg.pool, Some("5502.EG.204")).await, @"5502.EG.204 EG -");
    }
}
