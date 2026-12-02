use actix_web::{
    App,
    dev::{ServiceFactory, ServiceRequest},
    web,
};
use utoipa::PartialSchema as _;
use utoipa::openapi::{Components, OpenApi};
use utoipa_actix_web::UtoipaApp;
use utoipa_redoc::{Redoc, Servable as _};

use crate::external::meilisearch::FacetFilter;

#[derive(serde::Serialize, Default)]
#[serde_with::skip_serializing_none]
struct OpenApiLogo {
    /// The URL pointing to the logo.
    ///
    /// MUST be in the format of a URL.
    /// It SHOULD be an absolute URL so your API definition is usable from any location.
    url: String,
    /// background color to use with the logo image.
    ///
    /// MUST be RGB color in hexadecimal format.
    #[serde(rename = "backgroundColor")]
    background_color: Option<String>,
    ///  text to use for the alt HTML tag on the logo image.
    ///
    ///  Defaults to `logo` if nothing is provided.
    #[serde(rename = "altText")]
    alt_text: Option<String>,
    /// URL pointing to the contact page.
    ///
    ///  Defaults to `info.contact.url` field from the API definition.
    href: Option<String>,
}

pub fn add_openapi_docs<T>(app: UtoipaApp<T>) -> App<T>
where
    T: ServiceFactory<ServiceRequest, Config = (), Error = actix_web::Error, InitError = ()>,
{
    let (app, mut openapi) = app.split_for_parts();

    add_static_openapi_docs(&mut openapi);
    register_extra_schemas(&mut openapi);
    app.app_data(web::Data::new(openapi.clone()))
        .service(Redoc::with_url("/api", openapi.clone()).custom_html(REDOC_HTML))
}

/// `utoipa-redoc`'s page with Redoc pinned to 2.5.4. Its own page loads `redoc/latest`, which since Redoc 3 is an ES
/// module that its classic `<script>` cannot run, so the page stays blank.
const REDOC_HTML: &str = include_str!("redoc.html");

/// Registers schemas that are referenced via `$ref` from `IntoParams`-derived
/// query structs but are otherwise invisible to `utoipa-actix-web`'s automatic
/// schema collection (it only walks request/response body types).
fn register_extra_schemas(openapi: &mut OpenApi) {
    let components = openapi.components.get_or_insert_with(Components::new);
    components
        .schemas
        .insert("FacetFilter".to_string(), FacetFilter::schema());
}

fn add_static_openapi_docs(openapi: &mut OpenApi) {
    use utoipa::openapi::extensions::ExtensionsBuilder;
    use utoipa::openapi::external_docs::ExternalDocsBuilder;
    use utoipa::openapi::tag::TagBuilder;
    use utoipa::openapi::{ContactBuilder, InfoBuilder, LicenseBuilder, ServerBuilder};
    let description = r"Navigating around TUM with excellence - An API to search for rooms,
buildings and other places

NavigaTUM is a tool developed by students for students, to help you get around at [TUM](https://tum.de). Feel free to contribute.

- [x] Interactive/static maps to look up the position of rooms or buildings
- [x] Fast and typo-tolerant search
- [x] Support for different room code formats as well as generic names
- [x] All functionality is also available via an open and well documented API
- [x] Automatically update the data from upstream datasources
- [x] Allow students/staff to easily submit feedback and data patches
- [x] Generate turn by turn navigation advice for navigating end to end
- [ ] Generate maps from CAD data sources

If you'd like to help out or join us in this adventure, we would love to talk to you.";
    openapi.info = InfoBuilder::new()
            .title("NavigaTUM")
            .description(Some(description))
            .terms_of_service(Some("https://nav.tum.de/en/about/privacy"))
            .contact(Some(
                ContactBuilder::new()
                    .name(Some("OpenSource @ TUM e.V."))
                    .url(Some("https://tum.dev/"))
                    .email(Some("navigatum@tum.de"))
                    .build()
            ))
            .license(Some(
                LicenseBuilder::new()
                    .name("GPL v3")
                    .url(Some("https://www.gnu.org/licenses/"))
                    .build()))
            .version(env!("CARGO_PKG_VERSION"))
            .extensions(Some(ExtensionsBuilder::new()
                .add("logo", serde_json::to_value(OpenApiLogo{
                    href: Some("https://nav.tum.de".to_string()),
                    url: "https://raw.githubusercontent.com/TUM-Dev/NavigaTUM/refs/heads/main/webclient/app/assets/logos/navigatum.svg".to_string(),
                    ..OpenApiLogo::default()
                }).expect("OpenApiLogo serializes to JSON cleanly"))
                .build()))
            .build();
    openapi.servers = Some(vec![
        ServerBuilder::new()
            .url("https://nav.tum.de")
            .description(Some("production"))
            .build(),
    ]);
    openapi.tags = Some(vec![
        TagBuilder::new()
            .name("locations".to_string())
            .description(Some("API to access/search for location information"))
            .build(),
        TagBuilder::new()
            .name("calendar".to_string())
            .description(Some("APIs to access calendar-data"))
            .build(),
        TagBuilder::new()
            .name("feedback".to_string())
            .description(Some("APIs to give feedback"))
            .build(),
        TagBuilder::new()
            .name("maps".to_string())
            .description(Some("API to access for map-data"))
            .build(),
        TagBuilder::new()
            .name("mensa".to_string())
            .description(Some("Live canteen menu proxy for the TUM-Dev eat-api feed"))
            .build(),
    ]);
    openapi.external_docs = Some(
        ExternalDocsBuilder::new()
            .url("https://github.com/TUM-Dev/navigatum")
            .description(Some(
                "Visit our GitHub Page for more in-depth documentation",
            ))
            .into(),
    );
    openapi.schema = "http://json-schema.org/draft-07/schema".to_string();
}

#[cfg(test)]
mod tests {
    use std::str;

    use actix_web::test::{TestRequest, call_and_read_body, init_service};
    use utoipa_actix_web::AppExt as _;

    use super::*;

    #[actix_web::test]
    async fn the_api_docs_load_a_pinned_redoc_with_the_spec_filled_in() {
        let app = init_service(add_openapi_docs(App::new().into_utoipa_app())).await;
        let body = call_and_read_body(&app, TestRequest::get().uri("/api").to_request()).await;
        let page = str::from_utf8(&body).expect("the page is UTF-8");
        assert!(
            page.contains(r#"src="https://cdn.redoc.ly/redoc/v2.5.4/bundles/redoc.standalone.js""#)
        );
        assert!(
            page.contains(r#""title":"NavigaTUM""#),
            "the spec is in the page"
        );
        assert!(!page.contains("$spec") && !page.contains("$config"));
    }
}
