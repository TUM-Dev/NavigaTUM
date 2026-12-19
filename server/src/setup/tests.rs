#![allow(
    clippy::absolute_paths,
    reason = "test fixtures (testcontainer setup) reference absolute paths, like the per-file `mod tests` blocks"
)]

use meilisearch_sdk::client::Client;
use testcontainers::core::wait::HttpWaitStrategy;
use testcontainers::core::{ContainerPort, WaitFor};
use testcontainers::runners::AsyncRunner as _;
use testcontainers::{ContainerAsync, GenericImage, ImageExt as _};
use tracing::{error, info};

const POSTGRES_PORT: ContainerPort = ContainerPort::Tcp(5432);
const MEILISEARCH_PORT: ContainerPort = ContainerPort::Tcp(7700);

/// The image production runs (see `compose.yml`), so the tests run against the same database and extension versions.
// renovate: datasource=docker depName=postgis/postgis
const POSTGIS_TAG: &str = "18-3.6";

pub struct PostgresTestContainer {
    _container: ContainerAsync<GenericImage>,
    pub pool: sqlx::Pool<sqlx::Postgres>,
}

impl PostgresTestContainer {
    /// Create a postgres instance for testing against
    pub async fn new() -> Self {
        let ready = "database system is ready to accept connections";
        let container = GenericImage::new("postgis/postgis", POSTGIS_TAG)
            .with_exposed_port(POSTGRES_PORT)
            .with_wait_for(WaitFor::message_on_stdout(ready))
            .with_wait_for(WaitFor::message_on_stderr(ready))
            .with_env_var("POSTGRES_PASSWORD", "postgres")
            .with_cmd(["-c", "fsync=off"])
            .start()
            .await
            .unwrap();
        let connection_string = format!(
            "postgres://postgres:postgres@{host}:{port}/postgres",
            host = container.get_host().await.unwrap(),
            port = container.get_host_port_ipv4(POSTGRES_PORT).await.unwrap(),
        );
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect(&connection_string)
            .await
            .unwrap();
        crate::setup::database::setup(&pool).await.unwrap();
        Self {
            _container: container,
            pool,
        }
    }
    pub async fn load_data_retrying(&self) {
        // Retry up to 10 times with 2-second delays.
        // Since download operations already have their own retry logic,
        // we don't need as many outer retries to avoid excessive wait times.
        for i in 0..10 {
            let res = crate::setup::database::load_data(&self.pool).await;
            if let Err(e) = res {
                error!(error = ?e, try_num = i, "failed to load db. Retrying up to 10 times");
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            } else {
                info!("successfully initalised the db in try {i}");
                return;
            }
        }

        panic!("could not initialise db after 10 retries")
    }
}

/// The image production runs (see `compose.yml`), so the snapshots describe the engine users get.
// renovate: datasource=docker depName=getmeili/meilisearch
const MEILISEARCH_TAG: &str = "v1.60.2";

pub struct MeiliSearchTestContainer {
    _container: ContainerAsync<GenericImage>,
    pub client: Client,
}

impl MeiliSearchTestContainer {
    /// Create a meilisearch instance for testing against
    pub async fn new() -> Self {
        let container = GenericImage::new("getmeili/meilisearch", MEILISEARCH_TAG)
            .with_exposed_port(MEILISEARCH_PORT)
            .with_wait_for(WaitFor::http(
                HttpWaitStrategy::new("/health")
                    .with_port(MEILISEARCH_PORT)
                    .with_expected_status_code(200_u16),
            ))
            .with_env_var("MEILI_NO_ANALYTICS", "true")
            .start()
            .await
            .unwrap();
        let meili_url = format!(
            "http://{host}:{port}",
            host = container.get_host().await.unwrap(),
            port = container
                .get_host_port_ipv4(MEILISEARCH_PORT)
                .await
                .unwrap(),
        );

        let client = Client::new(meili_url.clone(), None::<String>).unwrap();
        super::meilisearch::setup(&client).await.unwrap();
        Self {
            _container: container,
            client,
        }
    }

    pub async fn load_data_retrying(&self) {
        // Retry up to 10 times with 2-second delays.
        // Since download_file already has 5 retries with exponential backoff,
        // we don't need as many outer retries to avoid excessive wait times.
        for i in 0..10 {
            let res = crate::setup::meilisearch::load_data(&self.client).await;
            if let Err(e) = res {
                error!(error = ?e, try_num = i, "failed to load meilisearch data. Retrying up to 10 times");
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            } else {
                info!("successfully loaded meilisearch data in try {i}");
                return;
            }
        }

        panic!("could not load meilisearch data after 10 retries")
    }

    pub async fn load_pinned_search_data(&self) {
        let documents = super::file_loader::parquet_as_documents(bytes::Bytes::from_static(
            include_bytes!("../search_executor/fixtures/search_data.parquet"),
        ))
        .unwrap();
        super::meilisearch::add_documents(&self.client, &documents)
            .await
            .unwrap();
    }
}

#[tokio::test]
#[tracing_test::traced_test]
async fn test_db_setup() {
    let pg = PostgresTestContainer::new().await;
    pg.load_data_retrying().await;
}

#[tokio::test]
#[tracing_test::traced_test]
async fn test_meilisearch_setup() {
    let ms = MeiliSearchTestContainer::new().await;
    ms.load_data_retrying().await;
}
