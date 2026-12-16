use std::env;
use std::fmt::{self, Debug, Formatter};
use std::sync::Arc;
use std::sync::{PoisonError, RwLock};
use std::time::{Duration, Instant};

use jiff::Timestamp;
use oauth2::basic::{BasicClient, BasicTokenResponse};
use oauth2::url::Url;
use oauth2::{AuthUrl, ClientId, ClientSecret, Scope, TokenResponse as _, TokenUrl};
use reqwest::{StatusCode, redirect};
use serde::Deserialize;
use tokio::time::sleep;
use tracing::error;

const KEEP_ALIVE: Duration = Duration::from_secs(30);
/// How much of an unexpected response body [`ListEventsError::UnexpectedStatus`] keeps for the logs.
const MAX_LOGGED_BODY_CHARS: usize = 500;

/// Why [`APIRequestor::list_events`] could not list the events of a room.
#[derive(Debug, thiserror::Error)]
pub enum ListEventsError {
    /// Connectum has no calendar for the room, either because it does not know the room or because
    /// the room has no calendar.
    #[error("connectum has no calendar for this room: {reason}")]
    NoCalendar { reason: String },
    /// Connectum answered with an error that says nothing about whether the room has a calendar.
    #[error("connectum answered {status}: {body}")]
    UnexpectedStatus { status: StatusCode, body: String },
    /// Connectum answered successfully, but not with a list of events.
    #[error("connectum answered with a body that is not a list of events: {0}")]
    Decode(#[from] serde_json::Error),
    /// The request failed before Connectum answered completely.
    #[error(transparent)]
    Request(#[from] reqwest::Error),
}

/// The problem details Connectum answers with when it rejects a request.
#[derive(Deserialize)]
struct ConnectumProblem {
    status: u16,
    title: String,
}

#[derive(Clone)]
pub struct APIRequestor {
    client: reqwest::Client,
    oauth_token: OauthAccessToken,
}
#[expect(
    clippy::missing_fields_in_debug,
    reason = "Debug intentionally elides the http client; only token state matters in logs"
)]
impl Debug for APIRequestor {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        let mut base = f.debug_struct("APIRequestor");
        if !self.oauth_token.should_refresh_token() {
            base.field("token", &self.oauth_token);
        }
        base.finish()
    }
}
impl Default for APIRequestor {
    fn default() -> Self {
        let client = reqwest::Client::builder()
            .tcp_keepalive(KEEP_ALIVE)
            .http2_keep_alive_while_idle(true)
            .http2_keep_alive_interval(KEEP_ALIVE)
            .gzip(true)
            .build()
            .expect("the request client builder is correctly configured");
        Self {
            client,
            oauth_token: OauthAccessToken::new(),
        }
    }
}
impl APIRequestor {
    pub async fn list_events(&mut self, id: &str) -> Result<Vec<ConnectumEvent>, ListEventsError> {
        let token = self.oauth_token.get_possibly_refreshed_token().await;

        let url = format!("https://campus.tum.de/tumonline/co/connectum/api/rooms/{id}/calendars");

        let response = self.client.get(&url).bearer_auth(token).send().await?;
        let status = response.status();
        let body = response.bytes().await?;
        parse_list_events_response(status, &body)
    }
}

fn parse_list_events_response(
    status: StatusCode,
    body: &[u8],
) -> Result<Vec<ConnectumEvent>, ListEventsError> {
    if status.is_success() {
        return Ok(serde_json::from_slice(body)?);
    }
    // Only Connectum's own problem details say that the room has no calendar. A bare 404, for
    // example from a proxy in front of it after the API moved, says nothing about the room.
    if status == StatusCode::NOT_FOUND
        && let Ok(problem) = serde_json::from_slice::<ConnectumProblem>(body)
        && problem.status == StatusCode::NOT_FOUND.as_u16()
    {
        return Err(ListEventsError::NoCalendar {
            reason: problem.title,
        });
    }
    Err(ListEventsError::UnexpectedStatus {
        status,
        body: String::from_utf8_lossy(body)
            .chars()
            .take(MAX_LOGGED_BODY_CHARS)
            .collect(),
    })
}

#[derive(Deserialize)]
pub struct ConnectumEvent {
    pub id: i32,
    pub room_code: String,
    pub start_at: Timestamp,
    pub end_at: Timestamp,
    /// Connectum leaves out both titles of some bookings, such as several exams in `4317.EG.003`.
    pub title_de: Option<String>,
    pub title_en: Option<String>,
    pub stp_type: Option<String>,
    pub entry_type: String,
    pub detailed_entry_type: String,
}
#[derive(Clone)]
struct OauthAccessToken(Arc<RwLock<Option<(Instant, BasicTokenResponse)>>>);

impl OauthAccessToken {
    fn new() -> Self {
        Self(Arc::new(RwLock::new(None)))
    }
    fn should_refresh_token(&self) -> bool {
        let token = &self.0.read().expect("lock is not poisoned");
        token.as_ref().is_none_or(|(start, token)| {
            //expires_in ^= how long until it expires. Pretty misleading
            token.expires_in().is_none_or(|expires_in| {
                (expires_in < start.elapsed())
                    || (expires_in
                        .checked_sub(start.elapsed())
                        .expect("checked above: expires_in >= start.elapsed()")
                        < Duration::from_secs(30))
            })
        })
    }
    #[tracing::instrument(ret(level = tracing::Level::TRACE))]
    async fn try_refresh_token(&self) -> anyhow::Result<String> {
        if self.should_refresh_token() {
            let new_token = Self::fetch_new_oauth_token().await?;
            let mut token = self.0.write().expect("lock is not poisoned");
            token.replace(new_token);
        }
        Ok(self.unwrap_token())
    }
    fn unwrap_token(&self) -> String {
        let token = self.0.read().expect("lock is not poisoned");
        token
            .as_ref()
            .expect("the token has been set in the last step")
            .1
            .access_token()
            .secret()
            .clone()
    }

    #[tracing::instrument(ret(level = tracing::Level::TRACE))]
    async fn fetch_new_oauth_token() -> anyhow::Result<(Instant, BasicTokenResponse)> {
        let client_id = env::var("CONNECTUM_OAUTH_CLIENT_ID")
          .map_err(|e| anyhow::anyhow!("cannot get environment variable CONNECTUM_OAUTH_CLIENT_ID to use this endpoint: {e:?}"))?
          .trim()
          .to_string();
        if client_id.is_empty() {
            anyhow::bail!(
                "environment variable CONNECTUM_OAUTH_CLIENT_ID is present, but empty. It is necessary to use this endpoint"
            )
        }
        let client_secret = env::var("CONNECTUM_OAUTH_CLIENT_SECRET")
          .map_err(|e| anyhow::anyhow!("cannot get environment variable CONNECTUM_OAUTH_CLIENT_SECRET to use this endpoint: {e:?}"))?
          .trim()
          .to_string();
        if client_secret.is_empty() {
            anyhow::bail!(
                "environment variable CONNECTUM_OAUTH_CLIENT_ID is present, but empty. It is necessary to use this endpoint"
            )
        }

        // for urls see https://campus.tum.de/tumonline/co/public/sec/auth/isalms/CAMPUSonline_SP/.well-known/openid-configuration
        let auth_url = Url::parse(
            "https://campus.tum.de/tumonline/co/public/sec/auth/realms/CAMPUSonline_SP/protocol/openid-connect/auth",
        )?;
        let token_url = Url::parse(
            "https://campus.tum.de/tumonline/co/public/sec/auth/realms/CAMPUSonline_SP/protocol/openid-connect/token",
        )?;

        let http_client = reqwest::Client::builder()
            // no redirects to prevent [SSRF-vulns](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
            .redirect(redirect::Policy::none())
            .build()?;
        let http_client = oauth2_reqwest::ReqwestClient::from(http_client);
        let token = BasicClient::new(ClientId::new(client_id))
            .set_client_secret(ClientSecret::new(client_secret))
            .set_auth_uri(AuthUrl::from_url(auth_url))
            .set_token_uri(TokenUrl::from_url(token_url))
            .exchange_client_credentials()
            .add_scope(Scope::new("connectum-rooms.read".into()))
            .request_async(&http_client)
            .await;
        Ok((Instant::now(), token?))
    }

    async fn get_possibly_refreshed_token(&self) -> String {
        loop {
            match self.try_refresh_token().await {
                Ok(token) => return token,
                Err(e) => {
                    error!(error = ?e, "retrying to get oauth token");
                    sleep(Duration::from_secs(10)).await;
                }
            }
        }
    }
}
impl Debug for OauthAccessToken {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        let token = self.0.read().unwrap_or_else(PoisonError::into_inner);
        let start_elapsed = token.as_ref().map(|(start, _)| start.elapsed());
        let mut base = f.debug_struct("Token");
        if let Some(start_elapsed) = start_elapsed {
            base.field("started_ago", &start_elapsed);
        }
        base.finish()
    }
}
