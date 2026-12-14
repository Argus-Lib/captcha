//! In-process end-to-end tests for the Rust API server (router via oneshot).
use std::collections::HashMap;

use argus_server::config::SiteConfig;
use argus_server::{build_state, router, BuildOptions};
use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

const MK: &str = "ASNFZ4mrze8BI0VniavN7w5cUYr6LwN9gUhykbpT1zo";
const SK: &str = "ark_test_rust";
const SECRET: &str = "ars_test_rust_0123456789abcdef01234567";

fn app() -> axum::Router {
    let mut sites = HashMap::new();
    sites.insert(
        SK.to_string(),
        SiteConfig {
            kid: "k_test".into(),
            secret: SECRET.into(),
            allowed_origins: vec!["*".into()],
            challenges: vec![
                "behavior".into(),
                "pow".into(),
                "slider".into(),
                "image".into(),
            ],
            token_mode: Some("signed".into()),
            provider: Some("argus".into()),
            ..Default::default()
        },
    );
    let state = build_state(BuildOptions {
        master_key: MK.into(),
        public_url: Some("http://localhost:8080".into()),
        pow_bits: Some(10),
        test_mode: true,
        admin_token: Some("tok".into()),
        config_db_path: Some(":memory:".into()),
        sites,
    })
    .unwrap();
    router(state)
}

async fn send(
    app: &mut axum::Router,
    req: Request<Body>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(json!({"_raw_len": bytes.len()}));
    (status, headers, body)
}

fn json_req(method: &str, uri: &str, ticket: Option<&str>, body: Value) -> Request<Body> {
    let mut b = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json");
    if let Some(t) = ticket {
        b = b.header("x-argus-ticket", t);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

async fn init(app: &mut axum::Router, ty: &str, extra: Value) -> (String, Value) {
    let mut payload = json!({"sitekey": SK, "type": ty});
    if let Some(o) = extra.as_object() {
        for (k, v) in o {
            payload[k] = v.clone();
        }
    }
    let (status, headers, body) =
        send(app, json_req("POST", "/v1/challenge/init", None, payload)).await;
    assert_eq!(status, StatusCode::OK, "init {ty} failed: {body}");
    let ticket = headers
        .get("x-argus-ticket")
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    (ticket, body)
}

async fn solve(app: &mut axum::Router, ticket: &str) -> Value {
    let (_, _, body) = send(
        app,
        json_req(
            "POST",
            "/__test/solve",
            None,
            json!({"sitekey": SK, "ticket": ticket}),
        ),
    )
    .await;
    body
}

async fn answer(app: &mut axum::Router, ticket: &str, solve: &Value) -> Value {
    let payload = json!({
        "sitekey": SK,
        "answer": solve["answer"],
        "trail": solve["trail"],
        "signals": solve["signals"],
    });
    let (_, _, body) = send(
        app,
        json_req("POST", "/v1/challenge/answer", Some(ticket), payload),
    )
    .await;
    body
}

#[tokio::test]
async fn pow_flow_mints_and_verifies() {
    let mut app = app();
    let (ticket, _) = init(&mut app, "pow", json!({})).await;
    let s = solve(&mut app, &ticket).await;
    let ans = answer(&mut app, &ticket, &s).await;
    assert_eq!(ans["ok"], true, "pow answer: {ans}");
    let token = ans["token"].as_str().unwrap().to_string();
    let (_, _, sv) = send(
        &mut app,
        json_req(
            "POST",
            "/v1/siteverify",
            None,
            json!({"secret": SECRET, "response": token, "sitekey": SK}),
        ),
    )
    .await;
    assert_eq!(sv["success"], true, "siteverify: {sv}");
    assert_eq!(sv["challenge"], "pow");
}

#[tokio::test]
async fn slider_flow_and_asset_png() {
    let mut app = app();
    let (ticket, init_body) = init(&mut app, "slider", json!({})).await;
    // asset URL from the init payload returns a PNG
    let url = init_body["payload"]["backgroundUrl"].as_str().unwrap();
    let path = url.replace("http://localhost:8080", "");
    let req = Request::builder().uri(path).body(Body::empty()).unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers().get("content-type").unwrap(), "image/png");
    let png = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&png[..4], &[0x89, b'P', b'N', b'G']);

    let s = solve(&mut app, &ticket).await;
    let ans = answer(&mut app, &ticket, &s).await;
    assert_eq!(ans["ok"], true, "slider answer: {ans}");
}

#[tokio::test]
async fn image_grid_and_text_flow() {
    let mut app = app();
    let (ticket, _) = init(&mut app, "image", json!({})).await;
    let s = solve(&mut app, &ticket).await;
    let ans = answer(&mut app, &ticket, &s).await;
    assert_eq!(ans["ok"], true, "grid answer: {ans}");

    let (ticket2, _) = init(&mut app, "image", json!({"variant": "text"})).await;
    let s2 = solve(&mut app, &ticket2).await;
    let ans2 = answer(&mut app, &ticket2, &s2).await;
    assert_eq!(ans2["ok"], true, "text answer: {ans2}");
}

#[tokio::test]
async fn behavior_flow_passes_human_fixture() {
    let mut app = app();
    let (ticket, _) = init(&mut app, "behavior", json!({})).await;
    let s = solve(&mut app, &ticket).await;
    let ans = answer(&mut app, &ticket, &s).await;
    assert_eq!(ans["ok"], true, "behavior: {ans}");
}

#[tokio::test]
async fn admin_api_requires_token_and_creates_site() {
    let mut app = app();
    // unauthorized
    let req = Request::builder()
        .uri("/admin/api/sites")
        .body(Body::empty())
        .unwrap();
    let (status, _, _) = send(&mut app, req).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // create
    let req = Request::builder()
        .method("POST")
        .uri("/admin/api/sites")
        .header("content-type", "application/json")
        .header("x-argus-admin", "tok")
        .body(Body::from(json!({"integration": {"allowedOrigins": ["https://x"], "challenges": ["pow"]}, "provider": {"kind": "argus"}}).to_string()))
        .unwrap();
    let (status, _, body) = send(&mut app, req).await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(body["siteKey"].as_str().unwrap().starts_with("ark_live_"));
    assert!(body["integration"]["siteSecret"]
        .as_str()
        .unwrap()
        .starts_with("ars_live_"));
}

#[tokio::test]
async fn session_flow_backend_opens_frontend_completes_backend_verifies() {
    let mut app = app();
    // 1) backend opens a session
    let (status, _, body) = send(
        &mut app,
        json_req(
            "POST",
            "/v1/session",
            None,
            json!({"sitekey": SK, "secret": SECRET}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "session create: {body}");
    let sid = body["sessionId"].as_str().unwrap().to_string();
    let ct = body["clientToken"].as_str().unwrap().to_string();

    // 2) frontend init with the client token
    let req = Request::builder()
        .uri(format!("/v1/session/{sid}?ct={ct}"))
        .body(Body::empty())
        .unwrap();
    let (status, _, body) = send(&mut app, req).await;
    assert_eq!(status, StatusCode::OK, "session get: {body}");
    assert_eq!(body["status"], "pending");

    // produce a real token via the pow flow
    let (ticket, _) = init(&mut app, "pow", json!({})).await;
    let s = solve(&mut app, &ticket).await;
    let ans = answer(&mut app, &ticket, &s).await;
    let token = ans["token"].as_str().unwrap().to_string();

    // 3) frontend completes
    let (status, _, body) = send(
        &mut app,
        json_req(
            "POST",
            &format!("/v1/session/{sid}/complete"),
            None,
            json!({"clientToken": ct, "token": token}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "complete: {body}");
    assert_eq!(body["success"], true);

    // 4) backend verifies (one-time consume)
    let (status, _, body) = send(
        &mut app,
        json_req(
            "POST",
            &format!("/v1/session/{sid}/verify"),
            None,
            json!({"secret": SECRET}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "verify: {body}");
    assert_eq!(body["success"], true);
    assert_eq!(body["challenge"], "pow");

    // second verify is rejected (consumed)
    let (_, _, body) = send(
        &mut app,
        json_req(
            "POST",
            &format!("/v1/session/{sid}/verify"),
            None,
            json!({"secret": SECRET}),
        ),
    )
    .await;
    assert_eq!(body["success"], false);
}
