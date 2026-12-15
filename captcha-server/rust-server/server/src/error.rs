//! HTTP error → JSON body + status, matching the node error contract.
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub code: &'static str,
    pub status: u16,
    pub message: String,
}

impl ApiError {
    pub fn new(code: &'static str, status: u16, message: impl Into<String>) -> Self {
        Self {
            code,
            status,
            message: message.into(),
        }
    }
    pub fn invalid(msg: impl Into<String>) -> Self {
        Self::new("ARGUS_INVALID_REQUEST", 400, msg)
    }
    pub fn unknown_site() -> Self {
        Self::new("ARGUS_UNKNOWN_SITEKEY", 400, "unknown sitekey")
    }
    pub fn site_disabled() -> Self {
        Self::new("ARGUS_SITE_DISABLED", 403, "site disabled")
    }
    pub fn origin_not_allowed() -> Self {
        Self::new("ARGUS_ORIGIN_NOT_ALLOWED", 403, "origin not allowed")
    }
    pub fn ip_not_allowed() -> Self {
        Self::new("ARGUS_IP_NOT_ALLOWED", 403, "ip not allowed for this site")
    }
    pub fn type_not_allowed(t: &str) -> Self {
        Self::new(
            "ARGUS_CHALLENGE_TYPE_NOT_ALLOWED",
            400,
            format!("challenge {t} not allowed"),
        )
    }
    pub fn internal() -> Self {
        Self::new("ARGUS_INTERNAL", 500, "internal error")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = json!({
            "ok": false,
            "error": { "code": self.code, "message": self.message }
        });
        (
            StatusCode::from_u16(self.status).unwrap_or(StatusCode::BAD_REQUEST),
            Json(body),
        )
            .into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
