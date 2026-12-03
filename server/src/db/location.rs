use sqlx::PgPool;

/// The columns of a location the preview image shows.
#[derive(Debug)]
pub struct Location {
    pub lat: f64,
    pub lon: f64,
    pub name: String,
    pub type_common_name: String,
    pub r#type: String,
}
impl Location {
    #[tracing::instrument(skip(pool))]
    pub async fn fetch_optional(
        pool: &PgPool,
        id: &str,
        should_use_english: bool,
    ) -> sqlx::Result<Option<Self>> {
        if should_use_english {
            sqlx::query_as!(
                Self,
                r#"SELECT lat,lon,name,type_common_name,type
                FROM en
                WHERE key=$1"#,
                id
            )
            .fetch_optional(pool)
            .await
        } else {
            sqlx::query_as!(
                Self,
                r#"SELECT lat,lon,name,type_common_name,type
                FROM de
                WHERE key=$1"#,
                id
            )
            .fetch_optional(pool)
            .await
        }
    }
}

#[derive(Debug, Clone)]
pub struct LocationKeyAlias {
    pub key: String,
    pub visible_id: String,
    pub r#type: String,
}
impl LocationKeyAlias {
    #[tracing::instrument(skip(pool))]
    pub async fn fetch_optional(pool: &PgPool, id: &str) -> sqlx::Result<Option<Self>> {
        sqlx::query_as!(
            Self,
            r#"
        SELECT key, visible_id, type
        FROM aliases
        WHERE alias = $1 AND key <> alias
        LIMIT 1"#,
            id
        )
        .fetch_optional(pool)
        .await
    }

    #[tracing::instrument(skip(pool))]
    pub async fn fetch_all(pool: &PgPool, id: &str) -> sqlx::Result<Vec<Self>> {
        sqlx::query_as!(
            Self,
            r#"
        SELECT DISTINCT key, visible_id, type
        FROM aliases
        WHERE alias = $1 OR key = $1"#,
            id
        )
        .fetch_all(pool)
        .await
    }

    /// Formats a redirect as its exact location type.
    pub fn redirect_exact_match(&self) -> String {
        match self.r#type.as_str() {
            "campus" => format!("/campus/{visible_id}", visible_id = self.visible_id),
            "site" | "area" => format!("/site/{visible_id}", visible_id = self.visible_id),
            "building" | "joined_building" => {
                format!("/building/{visible_id}", visible_id = self.visible_id)
            }
            "room" | "virtual_room" => format!("/room/{visible_id}", visible_id = self.visible_id),
            "poi" => format!("/poi/{visible_id}", visible_id = self.visible_id),
            _ => format!("/view/{visible_id}", visible_id = self.visible_id), // can be triggered if we add a type but don't add it here
        }
    }
}
