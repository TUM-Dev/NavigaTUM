use std::borrow::Cow;

use actix_web::body::MessageBody;
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::http::{Version, header};
use actix_web::{Error, HttpMessage as _};
use tracing::Span;
use tracing::field::Empty;
use tracing_actix_web::{DefaultRootSpanBuilder, RequestId, RootSpanBuilder};

/// The fields of [`DefaultRootSpanBuilder`] without `http.client_ip`: we promise not to log IP addresses.
pub struct RootSpanWithoutClientIp;

impl RootSpanBuilder for RootSpanWithoutClientIp {
    fn on_request_start(request: &ServiceRequest) -> Span {
        let method = request.method().as_str();
        let route: Cow<'static, str> = request
            .match_pattern()
            .map_or_else(|| "default".into(), Into::into);
        let user_agent = request
            .headers()
            .get(header::USER_AGENT)
            .and_then(|h| h.to_str().ok())
            .unwrap_or("");
        let request_id = request
            .extensions()
            .get::<RequestId>()
            .map_or_else(String::new, ToString::to_string);
        let connection_info = request.connection_info();
        tracing::info_span!(
            "HTTP request",
            http.method = %method,
            http.route = %route,
            http.flavor = %http_flavor(request.version()),
            http.scheme = %connection_info.scheme(),
            http.host = %connection_info.host(),
            http.user_agent = %user_agent,
            http.target = %request.uri().path_and_query().map_or("", |p| p.as_str()),
            http.status_code = Empty,
            otel.name = %format!("{method} {route}"),
            otel.kind = "server",
            otel.status_code = Empty,
            request_id = %request_id,
            exception.message = Empty,
            exception.details = Empty,
        )
    }

    fn on_request_end<B: MessageBody>(span: Span, outcome: &Result<ServiceResponse<B>, Error>) {
        DefaultRootSpanBuilder::on_request_end(span, outcome);
    }
}

fn http_flavor(version: Version) -> Cow<'static, str> {
    match version {
        Version::HTTP_09 => "0.9".into(),
        Version::HTTP_10 => "1.0".into(),
        Version::HTTP_11 => "1.1".into(),
        Version::HTTP_2 => "2.0".into(),
        Version::HTTP_3 => "3.0".into(),
        other => format!("{other:?}").into(),
    }
}

#[cfg(test)]
mod tests {
    use actix_web::test::{TestRequest, call_service, init_service};
    use actix_web::{App, HttpResponse, get};
    use tracing_actix_web::TracingLogger;

    use super::*;

    #[get("/api/echo/{id}")]
    async fn echo() -> HttpResponse {
        tracing::info!("handled");
        HttpResponse::Ok().finish()
    }

    #[tokio::test]
    #[tracing_test::traced_test]
    async fn the_request_span_has_no_client_ip() {
        let app = init_service(
            App::new()
                .wrap(TracingLogger::<RootSpanWithoutClientIp>::new())
                .service(echo),
        )
        .await;
        let request = TestRequest::get()
            .uri("/api/echo/42?q=foo")
            .peer_addr("198.51.100.1:4242".parse().expect("a valid socket address"))
            .insert_header(("X-Forwarded-For", "203.0.113.7"))
            .insert_header((header::USER_AGENT, "test-agent"))
            .to_request();
        call_service(&app, request).await;

        insta::with_settings!({
            filters => vec![
                (r"^\S+Z", "[timestamp]"),
                (r"request_id=[0-9a-f-]{36}", "request_id=[request_id]"),
            ],
        }, {
            logs_assert(|lines| {
                insta::assert_snapshot!(lines.join("\n"), @r#"[timestamp]  INFO the_request_span_has_no_client_ip:HTTP request{http.method=GET http.route=/api/echo/{id} http.flavor=1.1 http.scheme=http http.host=localhost:8080 http.user_agent=test-agent http.target=/api/echo/42?q=foo otel.name=GET /api/echo/{id} otel.kind="server" request_id=[request_id]}: navigatum_server::request_span::tests: handled"#);
                Ok(())
            });
        });
    }
}
