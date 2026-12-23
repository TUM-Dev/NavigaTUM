//! Mirrors Campus-Backend's published events into `events`, which Martin serves to the map.
//!
//! Clubs and admins submit and moderate events on Campus-Backend (api.tum.app). The map shows
//! the ones with a pin, an uploaded photo, and an end time, so each refresh replaces the table
//! with those.

mod appears_at;

use std::env;
use std::time::Duration;

use anyhow::Context as _;
use jiff::Timestamp;
use jiff_sqlx::ToSqlx as _;
use serde::Deserialize;
use sqlx::PgPool;
use tokio::time::sleep;
use tracing::{debug, error, warn};
use url::Url;

const DEFAULT_CAMPUS_BACKEND_URL: &str = "https://api.tum.app/";
const REFRESH_INTERVAL: Duration = Duration::from_mins(5);

/// One entry of `GET /v1/events`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CampusBackendEvent {
    id: String,
    title: String,
    #[serde(default)]
    description: String,
    starts_at: Timestamp,
    ends_at: Option<Timestamp>,
    #[serde(default)]
    date_only: bool,
    #[serde(default)]
    location: String,
    #[serde(default)]
    organizer: String,
    #[serde(default)]
    link: String,
    #[serde(default)]
    image_url: String,
    /// The square crop of an uploaded photo; imported feed images have none.
    #[serde(default)]
    thumbnail_url: String,
    #[serde(default)]
    image_author: String,
    coordinate: Option<Coordinate>,
}

#[derive(Deserialize)]
struct Coordinate {
    latitude: f64,
    longitude: f64,
}

#[derive(Debug, PartialEq)]
struct MapEvent {
    id: i64,
    name: String,
    description: String,
    image: String,
    thumbnail: String,
    image_author: String,
    location: Option<String>,
    organizer: Option<String>,
    link: Option<String>,
    latitude: f64,
    longitude: f64,
    starts_at: Timestamp,
    ends_at: Timestamp,
    appears_at: Timestamp,
}

impl CampusBackendEvent {
    /// `Ok(None)` for the events the map leaves out: those without a pin, an uploaded photo, or an
    /// end time, and date-only ones, whose midnight times would read as clock times in the popup.
    fn into_map_event(self, files: &Url) -> anyhow::Result<Option<MapEvent>> {
        let (Some(coordinate), Some(ends_at)) = (self.coordinate, self.ends_at) else {
            return Ok(None);
        };
        if self.thumbnail_url.is_empty() || self.date_only {
            return Ok(None);
        }
        let id = self
            .id
            .parse()
            .with_context(|| format!("the event id {:?} is not a number", self.id))?;
        anyhow::ensure!(ends_at >= self.starts_at, "the event ends before it starts");
        Ok(Some(MapEvent {
            id,
            name: self.title,
            description: self.description,
            image: file_url(&self.image_url, files)?,
            thumbnail: file_url(&self.thumbnail_url, files)?,
            image_author: self.image_author,
            location: non_empty(self.location),
            organizer: non_empty(self.organizer),
            link: web_link(&self.link),
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            starts_at: self.starts_at,
            ends_at,
            appears_at: appears_at::appears_at(self.starts_at, ends_at)?,
        }))
    }
}

/// The privacy policy names api.tum.app as the only event image host, so other hosts are refused.
fn file_url(url: &str, files: &Url) -> anyhow::Result<String> {
    let url = Url::parse(url).with_context(|| format!("the image URL {url:?} is invalid"))?;
    anyhow::ensure!(
        url.as_str().starts_with(files.as_str()),
        "the image {url} is not under {files}"
    );
    Ok(url.into())
}

/// Only http(s) links reach the popup, so a `javascript:` link can never render as one.
fn web_link(link: &str) -> Option<String> {
    let url = Url::parse(link).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.into())
}

fn non_empty(text: String) -> Option<String> {
    (!text.trim().is_empty()).then_some(text)
}

struct CampusBackend {
    client: reqwest::Client,
    events: Url,
    files: Url,
}

impl CampusBackend {
    fn new(base_url: &str) -> anyhow::Result<Self> {
        let base = Url::parse(base_url)
            .with_context(|| format!("CAMPUS_BACKEND_URL {base_url:?} is not a URL"))?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .gzip(true)
            .build()?;
        Ok(Self {
            client,
            events: base.join("v1/events")?,
            files: base.join("files/")?,
        })
    }

    /// Without `from`, Campus-Backend lists the events that end after today's midnight in Berlin, so
    /// an event stays in the mirror until the day after it ends, past both views' `ends_at` cut-off.
    async fn fetch(&self) -> anyhow::Result<Vec<MapEvent>> {
        let listed: Vec<CampusBackendEvent> = self
            .client
            .get(self.events.clone())
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let mut events = Vec::new();
        for event in listed {
            let id = event.id.clone();
            match event.into_map_event(&self.files) {
                Ok(Some(event)) => events.push(event),
                Ok(None) => {}
                Err(e) => {
                    warn!(id, error = ?e, "leaving an invalid Campus-Backend event off the map");
                }
            }
        }
        Ok(events)
    }

    /// A failed fetch returns before the transaction, so the map keeps the previous events.
    async fn refresh(&self, pool: &PgPool) -> anyhow::Result<usize> {
        let events = self.fetch().await?;
        let mut tx = pool.begin().await?;
        sqlx::query!("DELETE FROM events").execute(&mut *tx).await?;
        for event in &events {
            sqlx::query!(
                "INSERT INTO events(id, name, description, image, thumbnail, image_author, location, organizer, link, coordinate, starts_at, ends_at, appears_at) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, POINT($10, $11), $12, $13, $14)",
                event.id,
                event.name,
                event.description,
                event.image,
                event.thumbnail,
                event.image_author,
                event.location,
                event.organizer,
                event.link,
                event.latitude,
                event.longitude,
                event.starts_at.to_sqlx(),
                event.ends_at.to_sqlx(),
                event.appears_at.to_sqlx(),
            )
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(events.len())
    }
}

#[tracing::instrument(skip(pool))]
pub async fn mirror_campus_backend(pool: &PgPool) {
    let base_url =
        env::var("CAMPUS_BACKEND_URL").unwrap_or_else(|_| DEFAULT_CAMPUS_BACKEND_URL.to_string());
    let campus_backend = match CampusBackend::new(&base_url) {
        Ok(campus_backend) => campus_backend,
        Err(e) => {
            error!(error = ?e, "the map shows no events");
            return;
        }
    };
    loop {
        match campus_backend.refresh(pool).await {
            Ok(count) => debug!(count, "mirrored the Campus-Backend events"),
            Err(e) => {
                error!(error = ?e, "could not refresh the Campus-Backend events; the map keeps the previous ones");
            }
        }
        sleep(REFRESH_INTERVAL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::setup::tests::PostgresTestContainer;
    use actix_web::http::StatusCode;
    use actix_web::{App, HttpResponse, HttpServer, rt, web};
    use jiff::SignedDuration;
    use pretty_assertions::assert_eq;
    use serde_json::{Value, json};

    const FILES: &str = "https://api.tum.app/files/";

    /// A theatre club's play as `GET /v1/events` lists it once the club has pinned the venue and uploaded a poster.
    fn tempest() -> Value {
        json!({
            "id": "2490",
            "title": "The Tempest",
            "description": "Begleitet das AcTUM-Ensemble auf einer fesselnden Reise!\n\nDas Stück ist auf Englisch!",
            "startsAt": "2027-01-06T18:30:00Z",
            "endsAt": "2027-01-06T21:00:00Z",
            "dateOnly": false,
            "location": "Forum2 - Nadistraße 3, 80809 München",
            "organizer": "AcTUM",
            "link": "https://ac-tum.de/tempest",
            "imageUrl": "https://api.tum.app/files/events/2490/poster.jpg",
            "sourceId": "",
            "sourceTitle": "",
            "clubId": "4",
            "coordinate": {"latitude": 48.18165, "longitude": 11.55862},
            "thumbnailUrl": "https://api.tum.app/files/events/2490/thumb-500.jpg",
            "imageAuthor": "AcTUM e.V."
        })
    }

    fn map_event(event: Value) -> anyhow::Result<Option<MapEvent>> {
        let event: CampusBackendEvent = serde_json::from_value(event)?;
        event.into_map_event(&Url::parse(FILES)?)
    }

    #[test]
    fn a_pinned_event_with_a_poster_and_an_end_reaches_the_map() {
        let event = map_event(tempest()).unwrap();

        assert_eq!(
            event,
            Some(MapEvent {
                id: 2490,
                name: "The Tempest".to_string(),
                description: "Begleitet das AcTUM-Ensemble auf einer fesselnden Reise!\n\nDas Stück ist auf Englisch!".to_string(),
                image: "https://api.tum.app/files/events/2490/poster.jpg".to_string(),
                thumbnail: "https://api.tum.app/files/events/2490/thumb-500.jpg".to_string(),
                image_author: "AcTUM e.V.".to_string(),
                location: Some("Forum2 - Nadistraße 3, 80809 München".to_string()),
                organizer: Some("AcTUM".to_string()),
                link: Some("https://ac-tum.de/tempest".to_string()),
                latitude: 48.18165,
                longitude: 11.55862,
                starts_at: "2027-01-06T18:30:00Z".parse().unwrap(),
                ends_at: "2027-01-06T21:00:00Z".parse().unwrap(),
                appears_at: "2027-01-06T09:45:00Z".parse().unwrap(),
            })
        );
    }

    #[test]
    fn an_event_without_a_pin_stays_off_the_map() {
        let mut tempest = tempest();
        tempest["coordinate"] = Value::Null;

        assert_eq!(map_event(tempest).unwrap(), None);
    }

    #[test]
    fn an_event_with_a_feed_image_but_no_uploaded_photo_stays_off_the_map() {
        let mut tempest = tempest();
        tempest["imageUrl"] = json!("https://api.tum.app/files/news/newspread/a1b2c3.jpg");
        tempest["thumbnailUrl"] = json!("");
        tempest["imageAuthor"] = json!("");

        assert_eq!(map_event(tempest).unwrap(), None);
    }

    #[test]
    fn an_event_without_an_end_stays_off_the_map() {
        let mut tempest = tempest();
        tempest["endsAt"] = Value::Null;

        assert_eq!(map_event(tempest).unwrap(), None);
    }

    #[test]
    fn a_date_only_event_stays_off_the_map() {
        let mut tempest = tempest();
        tempest["dateOnly"] = json!(true);
        tempest["startsAt"] = json!("2027-01-05T23:00:00Z");
        tempest["endsAt"] = json!("2027-01-06T23:00:00Z");

        assert_eq!(map_event(tempest).unwrap(), None);
    }

    #[test]
    fn an_event_that_ends_before_it_starts_is_rejected() {
        let mut tempest = tempest();
        tempest["endsAt"] = json!("2027-01-06T17:00:00Z");

        assert!(map_event(tempest).is_err());
    }

    #[test]
    fn a_photo_hosted_elsewhere_is_rejected() {
        let mut tempest = tempest();
        tempest["thumbnailUrl"] = json!("https://tracker.example.com/pixel.jpg");

        assert!(map_event(tempest).is_err());
    }

    #[test]
    fn a_javascript_link_is_dropped() {
        let mut tempest = tempest();
        tempest["link"] = json!("javascript:alert(document.cookie)");

        let event = map_event(tempest).unwrap().unwrap();

        assert_eq!(event.link, None);
    }

    #[test]
    fn an_event_without_a_location_or_organizer_leaves_them_out() {
        let mut tempest = tempest();
        tempest["location"] = json!("");
        tempest["organizer"] = json!("");

        let event = map_event(tempest).unwrap().unwrap();

        assert_eq!((event.location, event.organizer), (None, None));
    }

    /// Starts a stand-in for api.tum.app whose `GET /v1/events` answers `status` with `body`.
    fn start_campus_backend(status: StatusCode, body: Value) -> CampusBackend {
        let server = HttpServer::new(move || {
            let body = body.clone();
            App::new().route(
                "/v1/events",
                web::get().to(move || {
                    let body = body.clone();
                    async move { HttpResponse::build(status).json(body) }
                }),
            )
        })
        .workers(1)
        .bind(("127.0.0.1", 0))
        .unwrap();
        let base_url = format!("http://{}/", server.addrs()[0]);
        rt::spawn(server.run());
        let mut campus_backend = CampusBackend::new(&base_url).unwrap();
        // The fixtures' photos are on api.tum.app, not on the stand-in.
        campus_backend.files = Url::parse(FILES).unwrap();
        campus_backend
    }

    async fn event_names(pool: &PgPool) -> Vec<String> {
        sqlx::query_scalar("SELECT name FROM events ORDER BY id")
            .fetch_all(pool)
            .await
            .unwrap()
    }

    #[actix_web::test]
    async fn a_refresh_mirrors_only_the_events_the_map_shows() {
        let pg = PostgresTestContainer::new().await;
        let mut unpinned = tempest();
        unpinned["id"] = json!("2491");
        unpinned["title"] = json!("Probe: The Tempest");
        unpinned["coordinate"] = Value::Null;
        let campus_backend = start_campus_backend(StatusCode::OK, json!([tempest(), unpinned]));

        let count = campus_backend.refresh(&pg.pool).await.unwrap();

        assert_eq!(count, 1);
        assert_eq!(event_names(&pg.pool).await, ["The Tempest"]);
    }

    #[actix_web::test]
    async fn a_refresh_removes_events_campus_backend_no_longer_lists() {
        let pg = PostgresTestContainer::new().await;
        start_campus_backend(StatusCode::OK, json!([tempest()]))
            .refresh(&pg.pool)
            .await
            .unwrap();

        start_campus_backend(StatusCode::OK, json!([]))
            .refresh(&pg.pool)
            .await
            .unwrap();

        assert_eq!(event_names(&pg.pool).await, Vec::<String>::new());
    }

    #[actix_web::test]
    async fn a_failed_refresh_keeps_the_previous_events() {
        let pg = PostgresTestContainer::new().await;
        start_campus_backend(StatusCode::OK, json!([tempest()]))
            .refresh(&pg.pool)
            .await
            .unwrap();

        let failed = start_campus_backend(StatusCode::SERVICE_UNAVAILABLE, json!({}))
            .refresh(&pg.pool)
            .await;

        assert!(failed.is_err());
        assert_eq!(event_names(&pg.pool).await, ["The Tempest"]);
    }

    #[actix_web::test]
    async fn tonights_play_is_active_and_next_weeks_only_upcoming() {
        let pg = PostgresTestContainer::new().await;
        let now = Timestamp::now();
        let mut tonight = tempest();
        tonight["startsAt"] = json!((now + SignedDuration::from_mins(30)).to_string());
        tonight["endsAt"] = json!((now + SignedDuration::from_hours(3)).to_string());
        let mut next_week = tempest();
        next_week["id"] = json!("2492");
        next_week["title"] = json!("The Tempest (second night)");
        next_week["startsAt"] = json!((now + SignedDuration::from_hours(24 * 7)).to_string());
        next_week["endsAt"] = json!((now + SignedDuration::from_hours(24 * 7 + 3)).to_string());
        start_campus_backend(StatusCode::OK, json!([tonight, next_week]))
            .refresh(&pg.pool)
            .await
            .unwrap();

        let active: Vec<String> = sqlx::query_scalar("SELECT name FROM events_active")
            .fetch_all(&pg.pool)
            .await
            .unwrap();
        let upcoming: Vec<String> =
            sqlx::query_scalar("SELECT name FROM events_upcoming ORDER BY id")
                .fetch_all(&pg.pool)
                .await
                .unwrap();

        assert_eq!(active, ["The Tempest"]);
        assert_eq!(upcoming, ["The Tempest", "The Tempest (second night)"]);
    }
}
