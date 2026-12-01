use std::env;

use crate::limited::vec::LimitedVec;
use crate::setup::file_loader;
use bytes::Bytes;
use parquet::file::reader::{FileReader as _, SerializedFileReader};
use parquet::record::Field;
use sqlx::{Postgres, Transaction};
use tracing::warn;

#[derive(Debug, Clone)]
#[expect(
    clippy::struct_field_names,
    reason = "the `alias` field intentionally matches the type name to mirror the data model"
)]
pub(super) struct Alias {
    alias: String,
    /// the key is the id of the entry
    key: String,
    /// what we display in the url
    r#type: String,
    visible_id: String,
}

/// What storing one batch of aliases did.
struct BatchOutcome {
    stored: u64,
    /// Up to three keys of skipped aliases, for the log.
    missing_keys_sample: Vec<String>,
}

/// Stores one batch of aliases, skipping those whose entry is not in `de`.
///
/// A foreign key violation would abort the whole transaction, so a missing entry is filtered out
/// instead. The `(alias, key)` pairs must be unique, as `ON CONFLICT DO UPDATE` cannot affect a row
/// twice in one statement.
async fn store_batch(
    batch: Vec<Alias>,
    tx: &mut Transaction<'_, Postgres>,
) -> Result<BatchOutcome, sqlx::Error> {
    let len = batch.len();
    let mut aliases = Vec::with_capacity(len);
    let mut keys = Vec::with_capacity(len);
    let mut types = Vec::with_capacity(len);
    let mut visible_ids = Vec::with_capacity(len);
    for alias in batch {
        aliases.push(alias.alias);
        keys.push(alias.key);
        types.push(alias.r#type);
        visible_ids.push(alias.visible_id);
    }
    let stored = sqlx::query!(
        r#"INSERT INTO aliases (alias, key, type, visible_id)
        SELECT new.alias, new.key, new.type, new.visible_id
        FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[]) AS new(alias, key, type, visible_id)
        WHERE EXISTS (SELECT 1 FROM de WHERE de.key = new.key)
        ON CONFLICT (alias,key) DO UPDATE SET
         key = EXCLUDED.key,
         type = EXCLUDED.type,
         visible_id = EXCLUDED.visible_id"#,
        &aliases,
        &keys,
        &types,
        &visible_ids,
    )
    .execute(&mut **tx)
    .await?
    .rows_affected();

    let missing_keys_sample = if usize::try_from(stored).is_ok_and(|stored| stored < len) {
        sqlx::query_scalar!(
            r#"SELECT DISTINCT new.key AS "key!"
            FROM UNNEST($1::text[]) AS new(key)
            WHERE NOT EXISTS (SELECT 1 FROM de WHERE de.key = new.key)
            ORDER BY new.key
            LIMIT 3"#,
            &keys,
        )
        .fetch_all(&mut **tx)
        .await?
    } else {
        Vec::new()
    };
    Ok(BatchOutcome {
        stored,
        missing_keys_sample,
    })
}
#[tracing::instrument]
pub async fn download_updates() -> anyhow::Result<LimitedVec<Alias>> {
    let cdn_url = env::var("CDN_URL").unwrap_or_else(|_| "https://nav.tum.de/cdn".to_string());
    let body = file_loader::load_file_or_download("alias_data.parquet", &cdn_url).await?;
    let mut aliase = Vec::<Alias>::new();
    let reader = SerializedFileReader::new(Bytes::from(body))?;
    for row in reader.get_row_iter(None)? {
        let row = row?;
        let mut id = String::new();
        let mut r#type = String::new();
        let mut visible_id_opt: Option<String> = None;
        let mut nested_aliases: Vec<String> = Vec::new();
        for (col_name, field) in row.get_column_iter() {
            match (col_name.as_str(), field) {
                ("id", Field::Str(v)) => id.clone_from(v),
                ("type", Field::Str(v)) => r#type.clone_from(v),
                ("visible_id", Field::Str(v)) => visible_id_opt = Some(v.clone()),
                ("aliases", Field::ListInternal(list)) => {
                    for el in list.elements() {
                        if let Field::Str(s) = el {
                            nested_aliases.push(s.clone());
                        }
                    }
                }
                _ => {}
            }
        }
        let visible_id = visible_id_opt.unwrap_or_else(|| id.clone());
        aliase.push(Alias {
            alias: id.clone(),
            key: id.clone(),
            r#type: r#type.clone(),
            visible_id: visible_id.clone(),
        });
        aliase.push(Alias {
            alias: visible_id.clone(),
            key: id.clone(),
            r#type: r#type.clone(),
            visible_id: visible_id.clone(),
        });
        for alias in nested_aliases {
            aliase.push(Alias {
                alias,
                key: id.clone(),
                r#type: r#type.clone(),
                visible_id: visible_id.clone(),
            });
        }
    }
    Ok(LimitedVec(aliase))
}
#[tracing::instrument(skip(tx))]
pub async fn load_all_to_db(
    aliases: LimitedVec<Alias>,
    tx: &mut Transaction<'_, Postgres>,
) -> anyhow::Result<()> {
    let unique = super::last_per_key(aliases.0, |alias| (alias.alias.clone(), alias.key.clone()));
    let total = unique.len();
    let mut stored = 0_u64;
    let mut missing_keys_sample = Vec::new();
    let mut aliases = unique.into_iter();
    loop {
        let batch: Vec<_> = aliases.by_ref().take(super::BATCH_SIZE).collect();
        if batch.is_empty() {
            break;
        }
        let outcome = store_batch(batch, tx).await?;
        stored += outcome.stored;
        missing_keys_sample.extend(outcome.missing_keys_sample);
    }
    missing_keys_sample.truncate(3);
    for key in missing_keys_sample {
        warn!(
            key,
            "skipped the aliases of an entry that is not in the database (sample of up to 3)"
        );
    }
    let skipped = u64::try_from(total)?.saturating_sub(stored);
    if skipped > 0 {
        warn!(
            skipped,
            total, "skipped aliases of entries that are not in the database"
        );
    }
    Ok(())
}

#[cfg(test)]
#[expect(
    clippy::unwrap_used,
    reason = "test fixtures and assertions, consistent with the other setup tests"
)]
mod tests {
    use super::{Alias, load_all_to_db};
    use crate::limited::vec::LimitedVec;
    use crate::setup::tests::PostgresTestContainer;

    fn alias(alias: &str, key: &str) -> Alias {
        Alias {
            alias: alias.to_string(),
            key: key.to_string(),
            r#type: "room".to_string(),
            visible_id: key.to_string(),
        }
    }

    async fn seed_entry(pg: &PostgresTestContainer) {
        let data = serde_json::json!({
            "name": "present",
            "type": "room",
            "type_common_name": "room",
            "coords": { "lat": 0.0, "lon": 0.0, "source": "inferred", "accuracy": "building" },
        });
        sqlx::query("INSERT INTO de(key, data, hash) VALUES ('present', $1, 0)")
            .bind(&data)
            .execute(&pg.pool)
            .await
            .unwrap();
    }

    async fn load(pg: &PostgresTestContainer, aliases: Vec<Alias>) -> Vec<(String, String)> {
        let mut tx = pg.pool.begin().await.unwrap();
        load_all_to_db(LimitedVec(aliases), &mut tx).await.unwrap();
        tx.commit().await.unwrap();
        sqlx::query_as("SELECT alias, visible_id FROM aliases ORDER BY alias")
            .fetch_all(&pg.pool)
            .await
            .unwrap()
    }

    /// An alias of an entry that is not in `de` violates the foreign key. That must cost only
    /// this alias, not the others stored in the same transaction.
    #[tokio::test]
    #[tracing_test::traced_test]
    async fn aliases_of_missing_entries_do_not_drop_the_others() {
        let pg = PostgresTestContainer::new().await;
        seed_entry(&pg).await;
        let stored = load(
            &pg,
            vec![
                alias("first", "present"),
                alias("orphan", "missing"),
                alias("second", "present"),
            ],
        )
        .await;
        let aliases: Vec<&str> = stored.iter().map(|(alias, _)| alias.as_str()).collect();
        assert_eq!(aliases, ["first", "second"]);
        assert!(logs_contain(r#"key="missing""#));
        assert!(logs_contain("skipped=1 total=3"));
    }

    /// The parquet lists an entry's id and its `visible_id` as aliases, which are often the same.
    /// A batched upsert cannot touch one row twice, so the last duplicate has to win beforehand.
    #[tokio::test]
    async fn the_last_duplicate_alias_wins() {
        let pg = PostgresTestContainer::new().await;
        seed_entry(&pg).await;
        let mut last = alias("same", "present");
        last.visible_id = "last".to_string();
        let stored = load(&pg, vec![alias("same", "present"), last]).await;
        assert_eq!(stored, [("same".to_string(), "last".to_string())]);
    }
}
