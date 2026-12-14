//! Backend-opened verification sessions (mirror of routes/sessions.ts).
//!
//!   POST /v1/session {sitekey, secret, cdata?}  → {sessionId, clientToken, widget, …}
//!   GET  /v1/session/:id?ct=<clientToken>       → {provider, status, widget, …}
//!   POST /v1/session/:id/complete {clientToken, token}
//!   POST /v1/session/:id/verify {secret}        → one-time consume
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::config::SiteConfig;
use crate::providers::widget_spec;
use crate::state::{b64url, SharedState};

const SESSION_TTL: i64 = 300;

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn ct_hash(token: &str) -> String {
    // FNV-1a 32-bit over UTF-16 code units (matches JS charCodeAt).
    let mut h: u32 = 0x811c_9dc5;
    for u in token.encode_utf16() {
        h ^= u as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

fn widget_for(site: &SiteConfig, sitekey: &str) -> Value {
    let provider = site.provider_kind();
    if provider == "argus" {
        // The web SDK renders the Argus challenge inline; the server serves no widget files.
        return json!({ "provider": "argus", "selfHosted": true, "sitekey": sitekey });
    }
    let mut spec = widget_spec(provider, site.provider_config.as_ref());
    if let Some(o) = spec.as_object_mut() {
        o.insert("sitekey".into(), json!(sitekey));
    }
    spec
}

fn load(state: &SharedState, id: &str) -> Option<Value> {
    state
        .store
        .get(&format!("argus:session:{id}"))
        .and_then(|s| serde_json::from_str(&s).ok())
}

pub async fn create(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let sitekey = body.get("sitekey").and_then(|v| v.as_str()).unwrap_or("");
    let secret = body.get("secret").and_then(|v| v.as_str()).unwrap_or("");
    if sitekey.is_empty() || secret.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"ok": false, "error": "sitekey+secret required"})),
        )
            .into_response();
    }
    let Some(site) = state.site(sitekey) else {
        return Json(json!({"ok": false, "error": "unknown site"})).into_response();
    };
    if secret != site.secret {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({"ok": false, "error": "unauthorized"})),
        )
            .into_response();
    }
    let _ = headers;
    let mut idb = [0u8; 18];
    let mut ctb = [0u8; 24];
    use rand::RngCore;
    rand::thread_rng().fill_bytes(&mut idb);
    rand::thread_rng().fill_bytes(&mut ctb);
    let session_id = format!("sess_{}", b64url(&idb));
    let client_token = b64url(&ctb);
    let now = now_unix();
    let exp = now + SESSION_TTL;
    let rec = json!({
        "sitekey": sitekey, "provider": site.provider_kind(),
        "ctHash": ct_hash(&client_token), "status": "pending",
        "cdata": body.get("cdata"), "iat": now, "exp": exp
    });
    state.store.set(
        &format!("argus:session:{session_id}"),
        &rec.to_string(),
        SESSION_TTL as u64,
    );
    Json(json!({
        "ok": true, "sessionId": session_id, "clientToken": client_token,
        "provider": site.provider_kind(),
        "widget": widget_for(&site, sitekey),
        "expiresAt": exp,
    }))
    .into_response()
}

pub async fn get(
    State(state): State<SharedState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<std::collections::HashMap<String, String>>,
) -> Response {
    let Some(rec) = load(&state, &id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({"ok": false, "error": "session not found"})),
        )
            .into_response();
    };
    if now_unix() > rec["exp"].as_i64().unwrap_or(0) {
        return (
            StatusCode::GONE,
            Json(json!({"ok": false, "error": "session expired"})),
        )
            .into_response();
    }
    let ct = q.get("ct").cloned().unwrap_or_default();
    if ct.is_empty() || ct_hash(&ct) != rec["ctHash"].as_str().unwrap_or("") {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"ok": false, "error": "invalid client token"})),
        )
            .into_response();
    }
    let sitekey = rec["sitekey"].as_str().unwrap_or("");
    let Some(site) = state.site(sitekey) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({"ok": false, "error": "unknown site"})),
        )
            .into_response();
    };
    Json(json!({
        "ok": true, "provider": rec["provider"], "status": rec["status"],
        "widget": widget_for(&site, sitekey), "expiresAt": rec["exp"],
    }))
    .into_response()
}

pub async fn complete(
    State(state): State<SharedState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    let Some(mut rec) = load(&state, &id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({"success": false, "error": "session not found"})),
        )
            .into_response();
    };
    let ct = body
        .get("clientToken")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if ct.is_empty() || ct_hash(ct) != rec["ctHash"].as_str().unwrap_or("") {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"success": false, "error": "invalid client token"})),
        )
            .into_response();
    }
    if rec["status"].as_str() == Some("completed") {
        return Json(json!({"success": true})).into_response();
    }
    let token = match body.get("token").and_then(|v| v.as_str()) {
        Some(t) => t.to_string(),
        None => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({"success": false, "error": "token required"})),
            )
                .into_response()
        }
    };
    let sitekey = rec["sitekey"].as_str().unwrap_or("").to_string();
    let Some(site) = state.site(&sitekey) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({"success": false, "error": "unknown site"})),
        )
            .into_response();
    };
    // Reuse the gateway verify logic (native path here).
    let vr = verify_native(&state, &site, &sitekey, &token);
    if vr.is_none() {
        return Json(json!({"success": false, "codes": ["TOKEN_INVALID_OR_USED"]})).into_response();
    }
    let (challenge, risk) = vr.unwrap();
    rec["status"] = json!("completed");
    rec["challenge"] = json!(challenge);
    rec["risk"] = json!(risk);
    let ttl = (rec["exp"].as_i64().unwrap_or(0) - now_unix()).max(1) as u64;
    state
        .store
        .set(&format!("argus:session:{id}"), &rec.to_string(), ttl);
    Json(json!({"success": true})).into_response()
}

pub async fn verify(
    State(state): State<SharedState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    let Some(raw) = state.store.take(&format!("argus:session:{id}")) else {
        return Json(json!({"success": false, "codes": ["SESSION_INVALID_OR_USED"]}))
            .into_response();
    };
    let rec: Value = match serde_json::from_str(&raw) {
        Ok(r) => r,
        Err(_) => {
            return Json(json!({"success": false, "codes": ["SESSION_MALFORMED"]})).into_response()
        }
    };
    let secret = body.get("secret").and_then(|v| v.as_str()).unwrap_or("");
    let sitekey = rec["sitekey"].as_str().unwrap_or("");
    let Some(site) = state.site(sitekey) else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({"success": false, "codes": ["UNAUTHORIZED"]})),
        )
            .into_response();
    };
    if secret != site.secret {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({"success": false, "codes": ["UNAUTHORIZED"]})),
        )
            .into_response();
    }
    if now_unix() > rec["exp"].as_i64().unwrap_or(0) {
        return Json(json!({"success": false, "codes": ["SESSION_EXPIRED"]})).into_response();
    }
    if rec["status"].as_str() != Some("completed") {
        return Json(json!({"success": false, "codes": ["SESSION_NOT_COMPLETED"]})).into_response();
    }
    Json(json!({"success": true, "provider": rec["provider"], "challenge": rec["challenge"], "risk": rec["risk"]})).into_response()
}

/// Native token verify returning (challenge, risk) or None. Mirrors gateway argus path.
fn verify_native(
    state: &SharedState,
    site: &SiteConfig,
    sitekey: &str,
    token: &str,
) -> Option<(String, i64)> {
    if token.starts_with("opt_") {
        let stored = state.store.take(&format!("argus:ot:{token}"))?;
        let c: Value = serde_json::from_str(&stored).ok()?;
        return Some((
            c["ch"].as_str().unwrap_or("").to_string(),
            c["rs"].as_i64().unwrap_or(0),
        ));
    }
    let opts = argus_captcha::token::VerifyOptions {
        sitekey: Some(sitekey.to_string()),
        ..Default::default()
    };
    argus_captcha::token::verify(token, &site.secret, &opts)
        .ok()
        .map(|c| (c.ch, c.rs))
}
