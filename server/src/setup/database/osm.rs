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

/// Unmapped rooms take the most common level of their building's floor, and rooms spanning
/// several levels count at the lowest.
const FLOOR_LEVELS: &str = r"
WITH osm AS (SELECT DISTINCT ON (ref_tum) ref_tum, level_min AS level
             FROM rooms
             WHERE ref_tum IS NOT NULL AND NOT ST_IsEmpty(geom)
             ORDER BY ref_tum, ST_Area(geom) DESC),
     osm_floors AS (SELECT split_part(ref_tum, '.', 1)                AS building,
                           split_part(ref_tum, '.', 2)                AS floor,
                           mode() WITHIN GROUP (ORDER BY level) AS level
                    FROM osm
                    WHERE ref_tum LIKE '%.%.%'
                    GROUP BY 1, 2),
     room_levels AS (SELECT f.key, f.tumonline, COALESCE(o.level, fl.level) AS level
                     FROM location_floors f
                              JOIN de ON de.key = f.key AND de.type = 'room'
                              LEFT JOIN osm o ON o.ref_tum = f.key
                              LEFT JOIN osm_floors fl
                                        ON fl.building = split_part(f.key, '.', 1) AND fl.floor = f.tumonline),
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
                 VALUES ($1, $2, $2, $3, $3, $3, $3, 'upper')",
            )
            .bind(key)
            .bind(position)
            .bind(tumonline)
            .execute(pool)
            .await
            .unwrap();
        }
    }

    async fn floor_levels(pool: &sqlx::Pool<sqlx::Postgres>) -> String {
        let rows: Vec<(String, String, Option<f32>)> = sqlx::query_as(
            "SELECT f.key, f.tumonline, l.level FROM location_floors f \
             LEFT JOIN location_floor_levels l USING (key, position) ORDER BY f.key, f.position",
        )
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

        insta::assert_snapshot!(floor_levels(&pg.pool).await, @r"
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

        insta::assert_snapshot!(floor_levels(&pg.pool).await, @"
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
}
