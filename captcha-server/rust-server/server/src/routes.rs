//! HTTP route handlers (axum). Mirrors the node API surface.
use axum::extract::{Path as AxumPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::challenges::{build_challenge, verify_challenge, AnswerInput};
use crate::config::SiteConfig;
use crate::error::{ApiError, ApiResult};
use crate::helpers::{check_origin, header_str, ip_allowed, new_request_id};
use crate::mint::mint_token;
use crate::providers::{self, verify as provider_verify, widget_spec};
use crate::render::grid::render_grid;
use crate::render::slider::render_slider;
use crate::render::text::render_text;
use crate::state::{AppState, SharedState};
use crate::store_config::{from_view, generate_credentials, generate_secret, to_view};

fn request_ip(headers: &HeaderMap) -> Option<String> {
    header_str(headers, "x-forwarded-for")
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .or_else(|| header_str(headers, "x-real-ip").map(|s| s.to_string()))
}

fn get_site(state: &AppState, sitekey: &str, headers: &HeaderMap) -> ApiResult<SiteConfig> {
    let site = state.site(sitekey).ok_or_else(ApiError::unknown_site)?;
    if site.disabled {
        return Err(ApiError::site_disabled());
    }
    // Backend-API IP allow-list (only when a client IP is known).
    let ips = site.accessible_ips.clone().unwrap_or_default();
    if let Some(ip) = request_ip(headers) {
        if !ip_allowed(Some(&ip), &ips) {
            return Err(ApiError::ip_not_allowed());
        }
    }
    Ok(site)
}

fn resolve_auto_type(site: &SiteConfig, requested: &str) -> ApiResult<String> {
    if requested.is_empty() || requested == "auto" {
        return Ok(if site.challenges.iter().any(|c| c == "behavior") {
            "behavior".to_string()
        } else {
            site.challenges
                .first()
                .cloned()
                .unwrap_or_else(|| "pow".into())
        });
    }
    if !site.challenges.iter().any(|c| c == requested) {
        return Err(ApiError::type_not_allowed(requested));
    }
    Ok(requested.to_string())
}

// ---------------- POST /v1/challenge/init ----------------
pub async fn challenge_init(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    match challenge_init_inner(&state, &headers, &body).await {
        Ok(r) => r,
        Err(e) => e.into_response(),
    }
}

async fn challenge_init_inner(
    state: &SharedState,
    headers: &HeaderMap,
    body: &Value,
) -> ApiResult<Response> {
    let sitekey = body
        .get("sitekey")
        .and_then(|v| v.as_str())
        .ok_or_else(|| ApiError::invalid("sitekey required"))?;
    let site = get_site(state, sitekey, headers)?;
    let requested = body.get("type").and_then(|v| v.as_str()).unwrap_or("auto");
    let variant = body.get("variant").and_then(|v| v.as_str());
    let risk = body
        .get("riskHint")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        .clamp(0, 100);

    // Origin allow-list (widget reports embedOrigin).
    let embed_origin = body.get("embedOrigin").and_then(|v| v.as_str());
    check_origin(
        &site,
        embed_origin,
        header_str(headers, "origin"),
        header_str(headers, "referer"),
        &state.config.public_url,
    )?;

    let ch_type = resolve_auto_type(&site, requested)?;
    let built = build_challenge(state, &site, sitekey, &ch_type, variant, risk);
    let request_id = new_request_id();
    let body = json!({
        "ok": true,
        "type": built.ch_type,
        "expiresAt": built.expires_at,
        "mode": state.config.mode,
        "payload": built.payload,
        "requestId": request_id,
    });
    let mut resp = Json(body).into_response();
    let h = resp.headers_mut();
    h.insert("x-argus-ticket", built.ticket.parse().unwrap());
    h.insert(
        "x-argus-ticket-expires",
        built.expires_at.to_string().parse().unwrap(),
    );
    h.insert(
        "access-control-expose-headers",
        "X-Argus-Ticket, X-Argus-Ticket-Expires".parse().unwrap(),
    );
    Ok(resp)
}

// ---------------- POST /v1/challenge/answer ----------------
pub async fn challenge_answer(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    match challenge_answer_inner(&state, &headers, &body).await {
        Ok(r) => r,
        Err(e) => e.into_response(),
    }
}

async fn challenge_answer_inner(
    state: &SharedState,
    headers: &HeaderMap,
    body: &Value,
) -> ApiResult<Response> {
    let sitekey = body
        .get("sitekey")
        .and_then(|v| v.as_str())
        .ok_or_else(|| ApiError::invalid("sitekey required"))?;
    let site = get_site(state, sitekey, headers)?;
    let ticket_str = header_str(headers, "x-argus-ticket")
        .map(|s| s.to_string())
        .or_else(|| {
            body.get("ticket")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })
        .ok_or_else(|| ApiError::invalid("ticket required"))?;

    // AAD binds type — try each allowed type to open the ticket.
    let mut opened = None;
    for t in &site.challenges {
        if let Some(tk) =
            argus_captcha::ticket::open_ticket(&state.config.master_key, &ticket_str, sitekey, t)
        {
            opened = Some(tk);
            break;
        }
    }
    let ticket =
        opened.ok_or_else(|| ApiError::new("ARGUS_CHALLENGE_INVALID", 400, "invalid ticket"))?;

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    if now > ticket.exp {
        return Err(ApiError::new(
            "ARGUS_CHALLENGE_EXPIRED",
            410,
            "ticket expired",
        ));
    }

    // Per-IP failure cap
    let ip = request_ip(headers).unwrap_or_else(|| "any".into());
    let fail_key = format!("argus:fail:{sitekey}:{ip}");
    if let Some(v) = state.store.get(&fail_key) {
        if v.parse::<i64>().unwrap_or(0) >= 5 {
            return Ok(Json(json!({
                "ok": false,
                "error": {"code": "ARGUS_TOO_MANY_FAILURES", "message": "too many failures", "retryable": true},
                "requestId": new_request_id(),
            }))
            .into_response());
        }
    }

    let answer = body.get("answer").cloned().unwrap_or(json!({}));
    let trail: Vec<argus_captcha::scoring::TrailPoint> = body
        .get("trail")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let mut signals: argus_captcha::scoring::BehaviorSignals = body
        .get("signals")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    // signals comes as camelCase from the client; the core struct is snake_case.
    if let Some(obj) = body.get("signals").and_then(|v| v.as_object()) {
        signals.first_interaction_ms = obj.get("firstInteractionMs").and_then(|v| v.as_f64());
        signals.visibility_changes = obj.get("visibilityChanges").and_then(|v| v.as_i64());
        signals.focus_events = obj.get("focusEvents").and_then(|v| v.as_i64());
        signals.key_events = obj.get("keyEvents").and_then(|v| v.as_i64());
        signals.duration_ms = obj.get("durationMs").and_then(|v| v.as_f64());
        signals.device_pixel_ratio = obj.get("devicePixelRatio").and_then(|v| v.as_f64());
        signals.touch_support = obj.get("touchSupport").and_then(|v| v.as_bool());
        signals.pointer_type = obj
            .get("pointerType")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        signals.ua = obj
            .get("ua")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
    }
    // fingerprint comes from telemetry in the node impl; plaintext fallback here.
    let fingerprint = body.get("fingerprint").cloned();

    let outcome = verify_challenge(
        &ticket,
        &AnswerInput {
            answer,
            trail,
            signals: Some(signals),
            fingerprint,
        },
    );

    if outcome.ok {
        state.store.del(&fail_key);
        let cdata = body.get("cdata").and_then(|v| v.as_str());
        let minted = mint_token(state, &site, sitekey, &ticket.ch, outcome.risk, cdata);
        return Ok(Json(json!({
            "ok": true,
            "token": minted.token,
            "expiresAt": minted.expires_at,
            "challenge": ticket.ch,
            "risk": outcome.risk,
            "requestId": new_request_id(),
        }))
        .into_response());
    }

    if let Some(esc) = outcome.escalate {
        let next = build_challenge(state, &site, sitekey, &esc, None, outcome.risk);
        return Ok(Json(json!({
            "ok": false,
            "error": {"code": "ARGUS_RISK_TOO_HIGH", "message": "risk too high", "retryable": true},
            "next": {"type": next.ch_type, "ticket": next.ticket, "payload": next.payload, "expiresAt": next.expires_at},
            "requestId": new_request_id(),
        }))
        .into_response());
    }

    state.store.incr(&fail_key, 600);
    Ok(Json(json!({
        "ok": false,
        "error": {"code": "ARGUS_ANSWER_INCORRECT", "message": outcome.reason.unwrap_or_default(), "retryable": true, "attemptsLeft": 1},
        "requestId": new_request_id(),
    }))
    .into_response())
}

// ---------------- GET /v1/asset/:token.png ----------------
pub async fn asset(
    State(state): State<SharedState>,
    AxumPath(token_png): AxumPath<String>,
) -> Response {
    let token = token_png.strip_suffix(".png").unwrap_or(&token_png);
    // Try every configured site (AAD binds sitekey).
    let sites = state.all_sites();
    for (sitekey, _) in sites.iter() {
        if let Some(a) = argus_captcha::ticket::open_asset(&state.config.master_key, token, sitekey)
        {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            if now > a.exp {
                break;
            }
            let png = match a.variant.as_str() {
                "piece" => render_slider(&a.seed).piece_png,
                "bg" => render_slider(&a.seed).background_png,
                "text" => render_text(&a.seed, 5).png,
                _ => render_grid(&a.seed, 3).png,
            };
            let mut resp = Response::new(axum::body::Body::from(png));
            resp.headers_mut()
                .insert("content-type", "image/png".parse().unwrap());
            resp.headers_mut()
                .insert("x-content-type-options", "nosniff".parse().unwrap());
            resp.headers_mut().insert(
                "cache-control",
                format!("private, max-age={}", (a.exp - now).max(0))
                    .parse()
                    .unwrap(),
            );
            return resp;
        }
    }
    ApiError::new("ARGUS_ASSET_INVALID", 404, "invalid asset").into_response()
}

// ---------------- POST /v1/siteverify ----------------
pub async fn siteverify(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    match siteverify_inner(&state, &headers, &body) {
        Ok(r) => r,
        Err(e) => e.into_response(),
    }
}

fn siteverify_inner(state: &SharedState, headers: &HeaderMap, body: &Value) -> ApiResult<Response> {
    let secret = body
        .get("secret")
        .and_then(|v| v.as_str())
        .ok_or_else(|| ApiError::invalid("secret required"))?;
    // Find the site owning this secret.
    let site_opt = state
        .all_sites()
        .into_iter()
        .find(|(_, s)| s.secret == secret);
    let (sitekey, site) = match site_opt {
        Some(x) => x,
        None => {
            return Ok(
                Json(json!({"success": false, "codes": ["TOKEN_BAD_SIGNATURE"]})).into_response(),
            )
        }
    };
    let ips = site.accessible_ips.clone().unwrap_or_default();
    if let Some(ip) = request_ip(headers) {
        if !ip_allowed(Some(&ip), &ips) {
            return Err(ApiError::ip_not_allowed());
        }
    }
    let response = body
        .get("response")
        .and_then(|v| v.as_str())
        .ok_or_else(|| ApiError::invalid("response required"))?;

    if response.starts_with("opt_") {
        let stored = state.store.take(&format!("argus:ot:{response}"));
        let Some(stored) = stored else {
            return Ok(
                Json(json!({"success": false, "codes": ["TOKEN_INVALID_OR_USED"]})).into_response(),
            );
        };
        let claims: Value = serde_json::from_str(&stored).unwrap_or(json!({}));
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let exp = claims.get("exp").and_then(|v| v.as_i64()).unwrap_or(0);
        if now > exp {
            return Ok(Json(json!({"success": false, "codes": ["TOKEN_EXPIRED"]})).into_response());
        }
        if let Some(sk) = body.get("sitekey").and_then(|v| v.as_str()) {
            if claims.get("sk").and_then(|v| v.as_str()) != Some(sk) {
                return Ok(
                    Json(json!({"success": false, "codes": ["TOKEN_WRONG_SITEKEY"]}))
                        .into_response(),
                );
            }
        }
        return Ok(Json(json!({
            "success": true,
            "challenge": claims.get("ch").cloned().unwrap_or(Value::Null),
            "risk": claims.get("rs").cloned().unwrap_or(Value::Null),
            "issuedAt": claims.get("iat").cloned().unwrap_or(Value::Null),
            "expiresAt": exp,
        }))
        .into_response());
    }

    let mut opts = argus_captcha::token::VerifyOptions {
        sitekey: Some(sitekey.clone()),
        ..Default::default()
    };
    if let Some(cd) = body.get("cdata").and_then(|v| v.as_str()) {
        opts.cdata = Some(cd.to_string());
    }
    if let Some(cid) = body.get("clientId").and_then(|v| v.as_str()) {
        opts.client_id = Some(cid.to_string());
        opts.client_bind_key = Some(state.config.client_bind_key.clone());
    }
    match argus_captcha::token::verify(response, secret, &opts) {
        Ok(claims) => Ok(Json(json!({
            "success": true,
            "challenge": claims.ch,
            "risk": claims.rs,
            "issuedAt": claims.iat,
            "expiresAt": claims.exp,
            "jti": claims.jti,
        }))
        .into_response()),
        Err(e) => Ok(Json(json!({"success": false, "codes": [e.code()]})).into_response()),
    }
}

// ---------------- POST /v1/verify (gateway) ----------------
pub async fn verify_gateway(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let sitekey = match body.get("sitekey").and_then(|v| v.as_str()) {
        Some(s) => s.to_string(),
        None => return ApiError::invalid("sitekey required").into_response(),
    };
    let site = match get_site(&state, &sitekey, &headers) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    if let Some(secret) = body.get("secret").and_then(|v| v.as_str()) {
        if secret != site.secret {
            return (StatusCode::UNAUTHORIZED, Json(json!({"success": false, "provider": "argus", "codes": ["GATEWAY_UNAUTHORIZED"]}))).into_response();
        }
    }
    let token = body.get("token").and_then(|v| v.as_str()).unwrap_or("");
    let provider = site.provider_kind();

    if provider == "argus" {
        if token.starts_with("opt_") {
            let stored = state.store.take(&format!("argus:ot:{token}"));
            return match stored.and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
                Some(c) => Json(json!({"success": true, "provider": "argus", "challenge": c.get("ch"), "risk": c.get("rs")})).into_response(),
                None => Json(json!({"success": false, "provider": "argus", "codes": ["TOKEN_INVALID_OR_USED"]})).into_response(),
            };
        }
        let opts = argus_captcha::token::VerifyOptions {
            sitekey: Some(sitekey.clone()),
            ..Default::default()
        };
        return match argus_captcha::token::verify(token, &site.secret, &opts) {
            Ok(c) => {
                Json(json!({"success": true, "provider": "argus", "challenge": c.ch, "risk": c.rs}))
                    .into_response()
            }
            Err(e) => Json(json!({"success": false, "provider": "argus", "codes": [e.code()]}))
                .into_response(),
        };
    }

    let remoteip = request_ip(&headers);
    let r = provider_verify(
        provider,
        token,
        site.provider_config.as_ref(),
        remoteip.as_deref(),
    )
    .await;
    Json(json!({
        "success": r.success, "provider": r.provider, "codes": r.codes, "risk": r.risk
    }))
    .into_response()
}

// ---------------- GET /v1/providers[/:sitekey] ----------------
pub async fn list_providers() -> Json<Value> {
    let mut v = vec!["argus"];
    v.extend(providers::list_providers());
    Json(json!({ "providers": v }))
}

pub async fn provider_for_site(
    State(state): State<SharedState>,
    AxumPath(sitekey): AxumPath<String>,
) -> Response {
    match state.site(&sitekey) {
        Some(site) => Json(widget_spec(
            site.provider_kind(),
            site.provider_config.as_ref(),
        ))
        .into_response(),
        None => ApiError::unknown_site().into_response(),
    }
}

// ---------------- health ----------------
pub async fn healthz() -> Json<Value> {
    Json(json!({"ok": true, "service": "argus"}))
}
pub async fn readyz(State(state): State<SharedState>) -> Json<Value> {
    Json(json!({"ok": state.store.ready(), "mode": state.config.mode}))
}

// ---------------- test mode: POST /v1/__test/solve ----------------
pub async fn test_solve(State(state): State<SharedState>, Json(body): Json<Value>) -> Response {
    if !state.config.test_mode {
        return ApiError::new("ARGUS_INVALID_REQUEST", 400, "test mode disabled").into_response();
    }
    let sitekey = body.get("sitekey").and_then(|v| v.as_str()).unwrap_or("");
    let ticket_str = body.get("ticket").and_then(|v| v.as_str()).unwrap_or("");
    let site = match state.site(sitekey) {
        Some(s) => s,
        None => return ApiError::unknown_site().into_response(),
    };
    let mut opened = None;
    for t in &site.challenges {
        if let Some(tk) =
            argus_captcha::ticket::open_ticket(&state.config.master_key, ticket_str, sitekey, t)
        {
            opened = Some(tk);
            break;
        }
    }
    let ticket = match opened {
        Some(t) => t,
        None => {
            return ApiError::new("ARGUS_CHALLENGE_INVALID", 400, "invalid ticket").into_response()
        }
    };
    // Deterministic passing fixtures (like node routes/test.ts).
    let (answer, trail, signals) = match ticket.ch.as_str() {
        "pow" => {
            let challenge = ticket
                .ans
                .get("challenge")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let bits = ticket
                .ans
                .get("difficultyBits")
                .and_then(|v| v.as_u64())
                .unwrap_or(16) as u32;
            let nonce = argus_captcha::pow::solve_pow(challenge, bits).unwrap_or(0);
            (json!({"nonce": nonce}), json!([]), json!({}))
        }
        "slider" => {
            let x = ticket.ans.get("x").and_then(|v| v.as_i64()).unwrap_or(0);
            let y = ticket.ans.get("y").and_then(|v| v.as_i64()).unwrap_or(0);
            let dwell = ticket
                .ans
                .get("dwellMinMs")
                .and_then(|v| v.as_i64())
                .unwrap_or(250);
            let trail = slider_trail(x, y, dwell);
            (json!({"x": x, "y": y}), trail, human_signals())
        }
        "image" => {
            if let Some(text) = ticket.ans.get("text").and_then(|v| v.as_str()) {
                (json!({"text": text}), json!([]), json!({}))
            } else {
                let cells = ticket.ans.get("cells").cloned().unwrap_or(json!([]));
                (json!({"cells": cells}), json!([]), json!({}))
            }
        }
        _ => (json!({}), human_trail(), human_signals()),
    };
    let payload = match ticket.ch.as_str() {
        "slider" => json!({"x": answer["x"], "y": answer["y"], "trail": trail, "signals": signals}),
        "behavior" => json!({"trail": trail, "signals": signals, "answer": answer}),
        _ => json!({"answer": answer}),
    };
    Json(json!({"type": ticket.ch, "answer": answer, "trail": trail, "signals": signals, "payload": payload})).into_response()
}

fn human_signals() -> Value {
    json!({"visibilityChanges": 0, "focusEvents": 2, "keyEvents": 1, "durationMs": 1200, "firstInteractionMs": 400, "devicePixelRatio": 2, "touchSupport": false, "ua": "Mozilla/5.0 (Macintosh)"})
}

fn human_trail() -> Value {
    // smoothstep ease + sin wobble + jittery timing
    let mut pts = vec![];
    for i in 0..24 {
        let u = i as f64 / 23.0;
        let ease = u * u * (3.0 - 2.0 * u);
        let x = 8.0 + ease * 180.0 + (i as f64 * 1.7).sin() * 3.0;
        let y = 40.0 + (i as f64 * 2.3).cos() * 5.0;
        let t = i as f64 * 45.0 + (i as f64 * 1.1).sin() * 7.0;
        pts.push(json!({"x": x, "y": y, "t": t}));
    }
    json!(pts)
}

fn slider_trail(tx: i64, ty: i64, dwell: i64) -> Value {
    // A plausible human-ish drag that ends resting at the target for dwell ms.
    let mut pts = vec![];
    let start_x = 8.0f64;
    let start_y = (ty as f64) + 4.0;
    for i in 0..20 {
        let u = i as f64 / 19.0;
        let ease = u * u * (3.0 - 2.0 * u);
        let x = start_x + (tx as f64 - start_x) * ease + (i as f64 * 1.3).sin() * 1.5;
        let y = start_y + (ty as f64 - start_y) * ease + (i as f64 * 1.9).cos() * 2.5;
        let t = i as f64 * 48.0 + (i as f64 * 0.9).sin() * 6.0;
        pts.push(json!({"x": x, "y": y, "t": t}));
    }
    let last_t = pts.last().and_then(|p| p["t"].as_f64()).unwrap_or(0.0);
    pts.push(json!({"x": tx, "y": ty, "t": last_t + dwell as f64 + 40.0}));
    json!(pts)
}

// ---------------- Admin config API ----------------
fn admin_authorized(state: &AppState, headers: &HeaderMap) -> bool {
    let Some(token) = state.config.admin_token.as_deref() else {
        return false;
    };
    header_str(headers, "x-argus-admin")
        .map(|h| h == token)
        .unwrap_or(false)
}

fn admin_guard(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    if state.config.admin_token.is_none() {
        return Err(ApiError::new(
            "ARGUS_INVALID_REQUEST",
            404,
            "admin disabled",
        ));
    }
    if !admin_authorized(state, headers) {
        return Err(ApiError::new("unauthorized", 401, "unauthorized"));
    }
    if state.config_db.is_none() {
        return Err(ApiError::new(
            "ARGUS_INTERNAL",
            503,
            "config DB not enabled",
        ));
    }
    Ok(())
}

pub async fn admin_list_providers(
    State(state): State<SharedState>,
    headers: HeaderMap,
) -> Response {
    match admin_guard(&state, &headers) {
        Ok(()) => Json(json!({ "providers": providers::list_providers() })).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn admin_list_sites(State(state): State<SharedState>, headers: HeaderMap) -> Response {
    if let Err(e) = admin_guard(&state, &headers) {
        return e.into_response();
    }
    let mut merged = state.all_sites();
    if let Some(db) = &state.config_db {
        for (k, v) in db.all() {
            merged.insert(k, v);
        }
    }
    let sites: Vec<Value> = merged
        .iter()
        .map(|(k, s)| serde_json::to_value(to_view(k, s)).unwrap())
        .collect();
    Json(json!({ "sites": sites })).into_response()
}

pub async fn admin_get_site(
    State(state): State<SharedState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if let Err(e) = admin_guard(&state, &headers) {
        return e.into_response();
    }
    let s = state
        .config_db
        .as_ref()
        .and_then(|db| db.get(&id))
        .or_else(|| state.site(&id));
    match s {
        Some(site) => Json(serde_json::to_value(to_view(&id, &site)).unwrap()).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(json!({"ok": false, "error": "not found"})),
        )
            .into_response(),
    }
}

pub async fn admin_create_site(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = admin_guard(&state, &headers) {
        return e.into_response();
    }
    let (sitekey, secret) = generate_credentials();
    let view: crate::config::SiteView =
        serde_json::from_value(body.clone()).unwrap_or(crate::config::SiteView {
            site_key: String::new(),
            integration: crate::config::IntegrationView {
                site_secret: String::new(),
                kid: "k_default".into(),
                token_mode: "signed".into(),
                allowed_origins: vec!["*".into()],
                accessible_ips: vec![],
                challenges: vec![
                    "behavior".into(),
                    "pow".into(),
                    "slider".into(),
                    "image".into(),
                ],
                ttl_sec: None,
                token_ttl_sec: None,
                disabled: false,
            },
            provider: crate::config::ProviderView {
                kind: "argus".into(),
                app_id: None,
                app_secret: None,
                options: None,
            },
        });
    let seeded = SiteConfig {
        kid: "k_default".into(),
        secret: secret.clone(),
        allowed_origins: vec!["*".into()],
        challenges: vec![
            "behavior".into(),
            "pow".into(),
            "slider".into(),
            "image".into(),
        ],
        ..Default::default()
    };
    let site = from_view(&view, Some(&seeded), Some(secret.clone()));
    if let Some(db) = &state.config_db {
        let _ = db.upsert(&sitekey, &site);
    }
    state.set_site(&sitekey, site.clone());
    let body = json!({
        "ok": true,
        "siteKey": sitekey,
        "integration": { "siteSecret": site.secret },
        "provider": { "kind": site.provider_kind() },
    });
    (StatusCode::CREATED, Json(body)).into_response()
}

pub async fn admin_update_site(
    State(state): State<SharedState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = admin_guard(&state, &headers) {
        return e.into_response();
    }
    let existing = state
        .config_db
        .as_ref()
        .and_then(|db| db.get(&id))
        .or_else(|| state.site(&id));
    let rotate = body
        .get("regenerateSecret")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let rotated = if rotate {
        Some(generate_secret())
    } else {
        None
    };

    // Merge the (possibly partial) view: reuse missing bits from the existing.
    let existing_view = existing.as_ref().map(|s| to_view(&id, s));
    let mut merged = match (
        existing_view,
        serde_json::from_value::<crate::config::SiteView>(body.clone()),
    ) {
        (Some(ev), Ok(v)) => {
            // overlay non-empty fields from the incoming view
            crate::config::SiteView {
                site_key: id.clone(),
                integration: crate::config::IntegrationView {
                    site_secret: if v.integration.site_secret.is_empty() {
                        ev.integration.site_secret
                    } else {
                        v.integration.site_secret
                    },
                    kid: if v.integration.kid.is_empty() {
                        ev.integration.kid
                    } else {
                        v.integration.kid
                    },
                    token_mode: if v.integration.token_mode.is_empty() {
                        ev.integration.token_mode
                    } else {
                        v.integration.token_mode
                    },
                    allowed_origins: if v.integration.allowed_origins.is_empty() {
                        ev.integration.allowed_origins
                    } else {
                        v.integration.allowed_origins
                    },
                    accessible_ips: v.integration.accessible_ips,
                    challenges: if v.integration.challenges.is_empty() {
                        ev.integration.challenges
                    } else {
                        v.integration.challenges
                    },
                    ttl_sec: v.integration.ttl_sec.or(ev.integration.ttl_sec),
                    token_ttl_sec: v.integration.token_ttl_sec.or(ev.integration.token_ttl_sec),
                    disabled: v.integration.disabled,
                },
                provider: if v.provider.kind.is_empty() {
                    ev.provider
                } else {
                    crate::config::ProviderView {
                        kind: v.provider.kind,
                        app_id: v.provider.app_id.or(ev.provider.app_id),
                        app_secret: v.provider.app_secret.or(ev.provider.app_secret),
                        options: v.provider.options.or(ev.provider.options),
                    }
                },
            }
        }
        (None, Ok(v)) => v,
        _ => return ApiError::invalid("bad body").into_response(),
    };
    if merged.provider.kind == "argus" {
        merged.provider.app_id = None;
        merged.provider.app_secret = None;
        merged.provider.options = None;
    }
    let site = from_view(&merged, existing.as_ref(), rotated.clone());
    if site.secret.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"ok": false, "error": "secret required"})),
        )
            .into_response();
    }
    if let Some(db) = &state.config_db {
        let _ = db.upsert(&id, &site);
    }
    state.set_site(&id, site);
    let mut resp = json!({ "ok": true, "siteKey": id });
    if let Some(sec) = rotated {
        resp["integration"] = json!({ "siteSecret": sec });
    }
    Json(resp).into_response()
}

pub async fn admin_delete_site(
    State(state): State<SharedState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if let Err(e) = admin_guard(&state, &headers) {
        return e.into_response();
    }
    let removed = state
        .config_db
        .as_ref()
        .map(|db| db.delete(&id))
        .unwrap_or(false);
    state.remove_site(&id);
    Json(json!({"ok": true, "removed": removed})).into_response()
}
