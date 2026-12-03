//! Coordinate overrides sourced from OpenStreetMap.
//!
//! Once a room is mapped in OSM and tagged `ref:tum`, its polygon is the authoritative
//! location. osm2pgsql materialises those polygons into the `rooms` table (same database,
//! separate ownership); here we project each onto a point and rewrite the matching
//! location's coordinates.

use sqlx::{Postgres, Transaction};
use tracing::{debug, info};

/// Per-language override; `{TABLE}` is substituted with a trusted, hard-coded table name.
///
/// The point lands on the polygon (`ST_PointOnSurface`, inside even concave rooms), reprojected
/// from web mercator to WGS84; `coordinate_accuracy` is cleared because this is a precise
/// room-level coordinate.
const OVERRIDE_TEMPLATE: &str = r#"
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
"#;

/// The per-language location tables `OVERRIDE_TEMPLATE` is applied to.
const LOCALISED_TABLES: [&str; 2] = ["de", "en"];

/// Rewrites the coordinates of every location whose key matches a `ref:tum` tagged room.
///
/// `rooms` is owned by osm2pgsql and absent in migration-only setups (local dev, tests), so
/// it is not part of the schema the `sqlx::query!` macro verifies against: we guard on its
/// existence and use runtime queries. Idempotent, and run within every load, as the load
/// rewrites every location's coordinates from the pipeline's data.
#[tracing::instrument(skip(tx))]
pub(super) async fn override_room_coords(tx: &mut Transaction<'_, Postgres>) -> anyhow::Result<()> {
    let rooms_table: Option<String> =
        sqlx::query_scalar("SELECT to_regclass('public.rooms')::text")
            .fetch_one(&mut **tx)
            .await?;
    if rooms_table.is_none() {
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

    /// Mirrors the osm2pgsql-owned table: generic geometry in web mercator plus `ref:tum`.
    async fn create_rooms_table(pool: &sqlx::Pool<sqlx::Postgres>) {
        sqlx::query("CREATE TABLE rooms (ref_tum text, geom geometry NOT NULL)")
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
}
