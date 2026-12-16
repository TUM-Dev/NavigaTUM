use std::collections::HashMap;
use std::fmt::{self, Debug, Formatter};

use crate::external::connectum::ConnectumEvent;
use crate::limited::hash_map::LimitedHashMap;
use crate::limited::vec::LimitedVec;
use jiff::Timestamp;
use jiff_sqlx::ToSqlx as _;
use sqlx::postgres::PgQueryResult;
use sqlx::{PgPool, Postgres, Transaction};
use tracing::{debug, error, warn};

pub struct CalendarLocation {
    pub key: String,
    pub name: String,
    pub last_calendar_scrape_at: Option<Timestamp>,
    pub calendar_url: Option<String>,
    pub type_common_name: String,
    pub r#type: String,
}

impl CalendarLocation {
    #[tracing::instrument(skip(pool))]
    pub(crate) async fn get_locations(
        pool: &PgPool,
        ids: &[String],
    ) -> anyhow::Result<LimitedVec<Self>> {
        // Not `query_as!`: its `.into()` cannot map `Option<jiff_sqlx::Timestamp>` to `Option<Timestamp>`.
        let res = sqlx::query!(
            "SELECT key,name,last_calendar_scrape_at,calendar_url,type,type_common_name FROM de WHERE key = ANY($1::text[])",
            ids
        )
        .fetch_all(pool)
        .await?
        .into_iter()
        .map(|row| Self {
            key: row.key,
            name: row.name,
            last_calendar_scrape_at: row.last_calendar_scrape_at.map(jiff_sqlx::Timestamp::to_jiff),
            calendar_url: row.calendar_url,
            type_common_name: row.type_common_name,
            r#type: row.r#type,
        })
        .collect();
        Ok(LimitedVec(res))
    }

    /// Forgets the calendar of a room that Connectum has no calendar for, together with its events.
    ///
    /// Without a `calendar_url`, the room is neither scraped nor offered a calendar. This lasts only
    /// until the next data load restores `calendar_url` from the data, so a room that Connectum
    /// learns about later is scraped again.
    #[tracing::instrument(skip(pool))]
    pub(crate) async fn forget_calendar(pool: &PgPool, key: &str) -> Result<(), sqlx::Error> {
        let mut tx = pool.begin().await?;
        sqlx::query!("UPDATE de SET calendar_url = NULL WHERE key = $1", key)
            .execute(&mut *tx)
            .await?;
        sqlx::query!("UPDATE en SET calendar_url = NULL WHERE key = $1", key)
            .execute(&mut *tx)
            .await?;
        Event::delete(&mut tx, key).await?;
        tx.commit().await
    }
}
#[expect(
    clippy::missing_fields_in_debug,
    reason = "Debug intentionally elides last_modified_at and aliased keys for log readability"
)]
impl Debug for CalendarLocation {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        let mut base = f.debug_struct("CalendarLocation");
        base.field("building", &self.key).field("name", &self.name);
        if let Some(from) = &self.last_calendar_scrape_at {
            base.field("from", from);
        }
        base.finish()
    }
}

pub struct LocationEvents {
    pub events: LimitedVec<Event>,
    pub location: CalendarLocation,
}
impl LocationEvents {
    #[tracing::instrument(skip(pool))]
    pub(crate) async fn get_from_db(
        pool: &PgPool,
        locations: Vec<CalendarLocation>,
        start_after: &Timestamp,
        end_before: &Timestamp,
    ) -> anyhow::Result<LimitedHashMap<String, Self>> {
        let mut located_events: HashMap<String, Self> = HashMap::new();
        for location in locations {
            let events = sqlx::query_as!(
            Event,
            r#"SELECT id,room_code,start_at,end_at,title_de,title_en,stp_type,entry_type,detailed_entry_type
            FROM calendar
            WHERE room_code = $1 AND start_at >= $2 AND end_at <= $3"#,
            location.key,
            start_after.to_sqlx(),
            end_before.to_sqlx()
        )
                .fetch_all(pool)
                .await?;
            located_events.insert(
                location.key.clone(),
                Self {
                    location,
                    events: events.into(),
                },
            );
        }
        Ok(LimitedHashMap(located_events))
    }
}

pub struct Event {
    pub id: i32,
    pub room_code: String,
    pub start_at: Timestamp,
    pub end_at: Timestamp,
    pub title_de: String,
    pub title_en: String,
    pub stp_type: Option<String>,
    pub entry_type: String,
    pub detailed_entry_type: String,
}
impl Event {
    #[tracing::instrument(skip(pool))]
    pub async fn store_all(
        pool: &PgPool,
        events: LimitedVec<Self>,
        id: &str,
    ) -> anyhow::Result<()> {
        // insert into db
        let mut tx = pool.begin().await?;
        if let Err(e) = Self::delete(&mut tx, id).await {
            error!(error = ?e, "could not delete existing events");
            tx.rollback().await?;
            return Err(e.into());
        }
        let mut failed: Option<(usize, sqlx::Error)> = None;
        for event in &events.0 {
            // conflicts cannot occur because all values for said room were dropped
            if let Err(e) = event.store(&mut tx).await {
                failed = match failed {
                    Some((i, e0)) => Some((i + 1, e0)),
                    None => Some((1, e)),
                };
            }
        }
        if let Some((cnt, e)) = failed {
            warn!(
                error = ?e,
                cnt,
                total = events.len(),
                "events could not be inserted because",
            );
        }
        tx.commit().await?;
        debug!(?id, "finished inserting into the db");
        Ok(())
    }
    #[tracing::instrument(skip(tx))]
    async fn delete(tx: &mut Transaction<'_, Postgres>, id: &str) -> Result<(), sqlx::Error> {
        loop {
            // deliberately somewhat low to not have too long blocking segments
            let res = sqlx::query!(
                r#"
                    WITH rows_to_delete AS (
                        SELECT id
                        FROM calendar WHERE room_code = $1
                        LIMIT 1000
                    )
                    
                    DELETE FROM calendar
                    WHERE id IN (SELECT id FROM rows_to_delete);"#,
                id
            )
            .execute(&mut **tx)
            .await?;
            if res.rows_affected() == 0 {
                return Ok(());
            }
        }
    }
    #[tracing::instrument(skip(pool))]
    pub async fn update_last_calendar_scrape_at(
        pool: &PgPool,
        id: &str,
        scrape_at: &Timestamp,
    ) -> Result<PgQueryResult, sqlx::Error> {
        sqlx::query!(
            "UPDATE en SET last_calendar_scrape_at = $1 WHERE key=$2",
            scrape_at.to_sqlx(),
            id
        )
        .execute(pool)
        .await?;
        sqlx::query!(
            "UPDATE de SET last_calendar_scrape_at = $1 WHERE key=$2",
            scrape_at.to_sqlx(),
            id
        )
        .execute(pool)
        .await
    }

    #[tracing::instrument(skip(tx))]
    pub async fn store(
        &self,
        tx: &mut Transaction<'_, Postgres>,
    ) -> Result<PgQueryResult, sqlx::Error> {
        sqlx::query!(
            r#"INSERT INTO calendar (id,room_code,start_at,end_at,title_de,title_en,stp_type,entry_type,detailed_entry_type)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (id) DO UPDATE SET
             room_code = EXCLUDED.room_code,
             start_at = EXCLUDED.start_at,
             end_at = EXCLUDED.end_at,
             title_de = EXCLUDED.title_de,
             title_en = EXCLUDED.title_en,
             stp_type = EXCLUDED.stp_type,
             entry_type = EXCLUDED.entry_type,
             detailed_entry_type = EXCLUDED.detailed_entry_type"#,
            self.id,
            self.room_code,
            self.start_at.to_sqlx(),
            self.end_at.to_sqlx(),
            self.title_de,
            self.title_en,
            self.stp_type,
            self.entry_type,
            self.detailed_entry_type,
        ).execute(&mut **tx).await
    }
}

impl Debug for Event {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        let duration = (self.end_at - self.start_at).as_mins();
        f.debug_tuple("Event")
            .field(&format!(
                "{start} ({duration_h}h{duration_min:?}m): {title}",
                start = self.start_at,
                duration_min = duration % 60,
                duration_h = duration / 60,
                title = self.title_de
            ))
            .finish()
    }
}
impl From<ConnectumEvent> for Event {
    fn from(value: ConnectumEvent) -> Self {
        Self {
            id: value.id,
            room_code: value.room_code,
            start_at: value.start_at,
            end_at: value.end_at,
            title_de: value.title_de,
            title_en: value.title_en,
            stp_type: value.stp_type,
            entry_type: value.entry_type,
            detailed_entry_type: value.detailed_entry_type,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::setup::tests::PostgresTestContainer;
    use pretty_assertions::assert_eq;

    async fn insert_room_with_an_event(pool: &PgPool, key: &str, event_id: i32) {
        for sql in [
            "INSERT INTO de(key, name, type, type_common_name, lat, lon, coordinate_source, calendar_url) \
             VALUES ($1, $1, 'room', 'Hörsaal', 48.1, 11.5, 'inferred', 'https://campus.tum.de/x')",
            "INSERT INTO en(key, name, type, type_common_name, lat, lon, coordinate_source, calendar_url) \
             VALUES ($1, $1, 'room', 'Hörsaal', 48.1, 11.5, 'inferred', 'https://campus.tum.de/x')",
        ] {
            sqlx::query(sql).bind(key).execute(pool).await.unwrap();
        }
        let event = Event {
            id: event_id,
            room_code: key.to_string(),
            start_at: "2026-12-16T08:00:00Z".parse().unwrap(),
            end_at: "2026-12-16T10:00:00Z".parse().unwrap(),
            title_de: "Analysis 1".to_string(),
            title_en: "Analysis 1".to_string(),
            stp_type: Some("Vorlesung".to_string()),
            entry_type: "lecture".to_string(),
            detailed_entry_type: "Abhaltung".to_string(),
        };
        Event::store_all(pool, LimitedVec(vec![event]), key)
            .await
            .unwrap();
    }

    /// The `calendar_url` of `key` in `de` and `en`, and how many events `key` has.
    async fn calendar_of(pool: &PgPool, key: &str) -> (Option<String>, Option<String>, i64) {
        sqlx::query_as(
            "SELECT (SELECT calendar_url FROM de WHERE key = $1), \
                    (SELECT calendar_url FROM en WHERE key = $1), \
                    (SELECT COUNT(*) FROM calendar WHERE room_code = $1)",
        )
        .bind(key)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn forgetting_a_calendar_clears_its_url_and_events_only_for_that_room() {
        let pg = PostgresTestContainer::new().await;
        insert_room_with_an_event(&pg.pool, "2941.EG.010L", 1).await;
        insert_room_with_an_event(&pg.pool, "5602.EG.001", 2).await;

        CalendarLocation::forget_calendar(&pg.pool, "2941.EG.010L")
            .await
            .unwrap();

        assert_eq!(calendar_of(&pg.pool, "2941.EG.010L").await, (None, None, 0));
        let url = Some("https://campus.tum.de/x".to_string());
        assert_eq!(
            calendar_of(&pg.pool, "5602.EG.001").await,
            (url.clone(), url, 1)
        );
    }

    #[tokio::test]
    async fn forgetting_an_already_forgotten_calendar_succeeds() {
        let pg = PostgresTestContainer::new().await;
        insert_room_with_an_event(&pg.pool, "2941.EG.010L", 1).await;

        CalendarLocation::forget_calendar(&pg.pool, "2941.EG.010L")
            .await
            .unwrap();
        CalendarLocation::forget_calendar(&pg.pool, "2941.EG.010L")
            .await
            .unwrap();

        assert_eq!(calendar_of(&pg.pool, "2941.EG.010L").await, (None, None, 0));
    }
}
