//! Loads the location tables from the `<table>.parquet` files the data pipeline writes.
//!
//! Every table is replaced as a whole, inside the caller's transaction: readers keep seeing the
//! old rows until it commits, and never a mix of old and new tables. The tables are listed once,
//! in [`TABLES`], with the Postgres type of each column; the parquet file must have exactly those
//! columns, so a renamed or missing column fails the load instead of loading NULLs.

use std::collections::HashMap;
use std::env;

use anyhow::Context as _;
use bytes::Bytes;
use parquet::file::reader::{FileReader as _, SerializedFileReader};
use parquet::record::Field;
use sqlx::postgres::PgArguments;
use sqlx::query::Query;
use sqlx::{Postgres, Transaction};
use tracing::debug;

use crate::setup::file_loader;
use ColumnType::{Boolean, Integer, Text};

/// The Postgres type of a column, which decides how its parquet values are read and bound.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ColumnType {
    Text,
    Integer,
    Boolean,
}

impl ColumnType {
    /// The array type `UNNEST` binds the column as.
    const fn array_type(self) -> &'static str {
        match self {
            Self::Text => "text[]",
            Self::Integer => "int4[]",
            Self::Boolean => "bool[]",
        }
    }
}

/// A table that is loaded from `<name>.parquet`.
#[derive(Debug)]
struct Table {
    name: &'static str,
    columns: &'static [(&'static str, ColumnType)],
}

/// Every location table, parents before the tables that reference them.
const TABLES: &[Table] = &[
    Table {
        name: "location_details",
        columns: &[
            ("key", Text),
            ("maps_default", Text),
            ("mensa_canteen_id", Text),
            ("sources_patched", Boolean),
            ("has_imgs", Boolean),
            ("rank_combined", Integer),
            ("rank_type", Integer),
            ("rank_usage", Integer),
            ("rank_boost", Integer),
            ("rank_custom", Integer),
            ("operator_id", Integer),
            ("operator_url", Text),
            ("operator_code", Text),
            ("operator_name_de", Text),
            ("operator_name_en", Text),
            ("buildings_overview_n_visible", Integer),
            ("has_rooms_overview", Boolean),
        ],
    },
    Table {
        name: "location_aliases",
        columns: &[("key", Text), ("position", Integer), ("alias", Text)],
    },
    Table {
        name: "location_parents",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("id", Text),
            ("name_de", Text),
            ("name_en", Text),
            ("type", Text),
        ],
    },
    Table {
        name: "location_computed_props",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("name_de", Text),
            ("name_en", Text),
            ("text_de", Text),
            ("text_en", Text),
        ],
    },
    Table {
        name: "location_links",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("text_de", Text),
            ("text_en", Text),
            ("url_de", Text),
            ("url_en", Text),
        ],
    },
    Table {
        name: "location_floors",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("id", Integer),
            ("floor", Text),
            ("name_de", Text),
            ("name_en", Text),
            ("tumonline", Text),
            ("type", Text),
            ("mezzanine_shift", Integer),
            ("trivial", Boolean),
        ],
    },
    Table {
        name: "location_iris_coverage",
        columns: &[("key", Text), ("position", Integer), ("building_id", Text)],
    },
    Table {
        name: "location_imgs",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("name", Text),
            ("author_text", Text),
            ("author_url", Text),
            ("license_text", Text),
            ("license_url", Text),
        ],
    },
    Table {
        name: "location_sources",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("name", Text),
            ("url", Text),
        ],
    },
    Table {
        name: "location_buildings_overview",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("id", Text),
            ("type", Text),
            ("name", Text),
            ("subtext_de", Text),
            ("subtext_en", Text),
            ("thumb", Text),
        ],
    },
    Table {
        name: "location_rooms_overview_usages",
        columns: &[
            ("key", Text),
            ("position", Integer),
            ("name_de", Text),
            ("name_en", Text),
            ("count", Integer),
        ],
    },
    Table {
        name: "location_rooms_overview_children",
        columns: &[
            ("key", Text),
            ("usage_position", Integer),
            ("position", Integer),
            ("id", Text),
            ("name", Text),
        ],
    },
    Table {
        name: "location_opening_hours",
        columns: &[
            ("key", Text),
            ("osm", Text),
            ("source_url", Text),
            ("last_update", Text),
            ("valid_from", Text),
            ("valid_until", Text),
            ("service", Text),
        ],
    },
    // The tables below replace the materialized views of the same names.
    Table {
        name: "computed_properties",
        columns: &[
            ("key", Text),
            ("building_codes", Text),
            ("address", Text),
            ("postcode", Integer),
            ("city", Text),
            ("level", Text),
            ("arch_name", Text),
            ("room_cnt", Integer),
            ("room_cnt_without_corridors", Integer),
            ("building_cnt", Integer),
        ],
    },
    Table {
        name: "buildings_section",
        columns: &[
            ("key", Text),
            ("id", Text),
            ("name", Text),
            ("thumb", Text),
            ("subtext", Text),
            ("visible", Boolean),
        ],
    },
    Table {
        name: "rooms_section",
        columns: &[
            ("key", Text),
            ("usage_name", Text),
            ("location_id", Text),
            ("location_name", Text),
        ],
    },
    Table {
        name: "floors_de",
        columns: FLOORS_COLUMNS,
    },
    Table {
        name: "floors_en",
        columns: FLOORS_COLUMNS,
    },
];

const FLOORS_COLUMNS: &[(&str, ColumnType)] = &[
    ("id", Integer),
    ("floor", Text),
    ("tumonline", Text),
    ("type", Text),
    ("name", Text),
];

/// Rows per insert statement, as in the `de`/`en` load.
const BATCH_SIZE: usize = 2_000;

/// The values of one column, in row order.
#[derive(Debug)]
enum Column {
    Text(Vec<Option<String>>),
    Integer(Vec<Option<i32>>),
    Boolean(Vec<Option<bool>>),
}

impl Column {
    const fn new(column_type: ColumnType) -> Self {
        match column_type {
            ColumnType::Text => Self::Text(Vec::new()),
            ColumnType::Integer => Self::Integer(Vec::new()),
            ColumnType::Boolean => Self::Boolean(Vec::new()),
        }
    }

    fn len(&self) -> usize {
        match self {
            Self::Text(values) => values.len(),
            Self::Integer(values) => values.len(),
            Self::Boolean(values) => values.len(),
        }
    }

    /// Appends one parquet value, which must fit the column's type.
    fn push(&mut self, field: &Field) -> anyhow::Result<()> {
        match (self, field) {
            (Self::Text(values), Field::Null) => values.push(None),
            (Self::Integer(values), Field::Null) => values.push(None),
            (Self::Boolean(values), Field::Null) => values.push(None),
            (Self::Text(values), Field::Str(value)) => values.push(Some(value.clone())),
            // Polars writes `Int16` as a parquet short; accepting it keeps a narrower export loadable.
            (Self::Integer(values), Field::Short(value)) => values.push(Some(i32::from(*value))),
            (Self::Integer(values), Field::Int(value)) => values.push(Some(*value)),
            (Self::Boolean(values), Field::Bool(value)) => values.push(Some(*value)),
            (_, field) => anyhow::bail!("the column cannot hold the value {field:?}"),
        }
        Ok(())
    }

    /// Clones the rows `start..start + len` and binds them as one `UNNEST` array.
    fn bind_batch<'q>(
        &self,
        query: Query<'q, Postgres, PgArguments>,
        start: usize,
        len: usize,
    ) -> Query<'q, Postgres, PgArguments> {
        fn batch<T: Clone>(values: &[T], start: usize, len: usize) -> Vec<T> {
            values.iter().skip(start).take(len).cloned().collect()
        }
        match self {
            Self::Text(values) => query.bind(batch(values, start, len)),
            Self::Integer(values) => query.bind(batch(values, start, len)),
            Self::Boolean(values) => query.bind(batch(values, start, len)),
        }
    }
}

impl Table {
    /// The statement that inserts one batch: `INSERT INTO t (a, b) SELECT * FROM UNNEST($1::text[], $2::int4[])`.
    fn insert_sql(&self) -> String {
        let names = self
            .columns
            .iter()
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(", ");
        let arrays = self
            .columns
            .iter()
            .enumerate()
            .map(|(i, (_, column_type))| format!("${}::{}", i + 1, column_type.array_type()))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "INSERT INTO {table} ({names}) SELECT * FROM UNNEST({arrays})",
            table = self.name
        )
    }

    /// Reads the parquet file into one [`Column`] per table column, in [`Table::columns`] order.
    fn decode(&self, body: Vec<u8>) -> anyhow::Result<Vec<Column>> {
        let mut columns: HashMap<&str, (ColumnType, Column)> = self
            .columns
            .iter()
            .map(|&(name, column_type)| (name, (column_type, Column::new(column_type))))
            .collect();
        let reader = SerializedFileReader::new(Bytes::from(body))?;
        let mut rows = 0_usize;
        for row in reader.get_row_iter(None)? {
            let row = row?;
            for (name, field) in row.get_column_iter() {
                let Some((column_type, column)) = columns.get_mut(name.as_str()) else {
                    anyhow::bail!("{}.parquet has the unknown column {name}", self.name);
                };
                column
                    .push(field)
                    .with_context(|| format!("{}.{name} is {column_type:?}", self.name))?;
            }
            rows += 1;
            for (name, (_, column)) in &columns {
                anyhow::ensure!(
                    column.len() == rows,
                    "{}.parquet row {rows} has no value for the column {name}",
                    self.name
                );
            }
        }
        // `columns` was built from `self.columns`, so every name is present.
        Ok(self
            .columns
            .iter()
            .filter_map(|(name, _)| columns.remove(name).map(|(_, column)| column))
            .collect())
    }

    /// Replaces every row of the table with the rows of `<name>.parquet`.
    #[tracing::instrument(skip(self, tx), fields(table = self.name))]
    async fn load(&self, cdn_url: &str, tx: &mut Transaction<'_, Postgres>) -> anyhow::Result<()> {
        let filename = format!("{}.parquet", self.name);
        let body = file_loader::load_file_or_download(&filename, cdn_url).await?;
        let columns = self.decode(body)?;
        let rows = columns.first().map_or(0, Column::len);

        // `table` and every column name are compile-time literals from `TABLES`, never input.
        let delete = sqlx::AssertSqlSafe(format!("DELETE FROM {}", self.name));
        sqlx::query(delete).execute(&mut **tx).await?;
        let insert = self.insert_sql();
        for start in (0..rows).step_by(BATCH_SIZE) {
            let mut query = sqlx::query(sqlx::AssertSqlSafe(insert.clone()));
            for column in &columns {
                query = column.bind_batch(query, start, BATCH_SIZE);
            }
            query.execute(&mut **tx).await?;
        }
        debug!(rows, "loaded");
        Ok(())
    }
}

/// Replaces the rows of every location table, within `tx`.
///
/// `de` must already hold every key the files refer to.
#[tracing::instrument(skip(tx))]
pub(super) async fn load_all(tx: &mut Transaction<'_, Postgres>) -> anyhow::Result<()> {
    let cdn_url = env::var("CDN_URL").unwrap_or_else(|_| "https://nav.tum.de/cdn".to_string());
    for table in TABLES {
        table.load(&cdn_url, tx).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use insta::Settings;

    use super::*;
    use crate::setup::tests::PostgresTestContainer;

    #[test]
    fn insert_sql_unnests_every_column_in_order() {
        let table = Table {
            name: "t",
            columns: &[("key", Text), ("position", Integer), ("ok", Boolean)],
        };
        assert_eq!(
            table.insert_sql(),
            "INSERT INTO t (key, position, ok) SELECT * FROM UNNEST($1::text[], $2::int4[], $3::bool[])"
        );
    }

    #[test]
    fn push_rejects_a_value_of_another_type() {
        let mut column = Column::new(Integer);
        assert!(column.push(&Field::Str("1".to_string())).is_err());
        assert!(column.push(&Field::Short(1)).is_ok());
        assert!(column.push(&Field::Null).is_ok());
        assert_eq!(column.len(), 2);
    }

    /// The specs in [`TABLES`] must match the migrations, column for column, or loading fails at runtime.
    #[tokio::test]
    #[tracing_test::traced_test]
    async fn tables_match_the_schema() {
        let pg = PostgresTestContainer::new().await;
        for table in TABLES {
            let actual: Vec<(String, String)> = sqlx::query_as(
                "SELECT column_name::text, udt_name::text FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position",
            )
            .bind(table.name)
            .fetch_all(&pg.pool)
            .await
            .unwrap();
            let expected: Vec<(String, String)> = table
                .columns
                .iter()
                .map(|(name, column_type)| {
                    let udt = column_type.array_type().trim_end_matches("[]");
                    ((*name).to_string(), udt.to_string())
                })
                .collect();
            assert_eq!(
                actual, expected,
                "{} does not match its migration",
                table.name
            );
        }
    }

    /// The tables loaded from the files in `data/output` (pin them: a missing file downloads production data).
    ///
    /// One snapshot per table, of every row in a total order. This is the per-table equivalence
    /// gate: record it before a change, then `cargo insta test --review` after.
    #[ignore = "slow, and needs pinned files in `data/output`; run explicitly"]
    #[tokio::test]
    #[tracing_test::traced_test]
    async fn table_snapshots() {
        let pg = PostgresTestContainer::new().await;
        pg.load_data_retrying().await;
        for table in TABLES {
            let rows: Vec<serde_json::Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                "SELECT to_jsonb(t) FROM {name} t ORDER BY t",
                name = table.name
            )))
            .fetch_all(&pg.pool)
            .await
            .unwrap();
            let mut settings = Settings::clone_current();
            settings.set_snapshot_path("location_table_snapshots");
            settings.bind(|| insta::assert_json_snapshot!(table.name, rows));
        }
    }
}
