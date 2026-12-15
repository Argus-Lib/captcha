//! Argus CAPTCHA HTTP API server (axum). Rust port of captcha-server: same API
//! surface (challenges, tokens, assets, siteverify, verify gateway, providers,
//! health, admin config API) backed by the shared SQLite config.
pub mod challenges;
pub mod config;
pub mod error;
pub mod helpers;
pub mod mint;
pub mod providers;
pub mod render;
pub mod routes;
pub mod sessions;
pub mod state;
pub mod store_config;
pub mod store_mem;

use std::collections::HashMap;
use std::sync::Arc;

use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::CorsLayer;

use crate::config::SiteConfig;
use crate::state::{AppState, Config, SharedState};
use crate::store_config::SqliteStore;

/// Options for building the server state.
pub struct BuildOptions {
    pub master_key: String,
    pub public_url: Option<String>,
    pub pow_bits: Option<i64>,
    pub test_mode: bool,
    pub admin_token: Option<String>,
    pub config_db_path: Option<String>,
    pub sites: HashMap<String, SiteConfig>,
}

pub fn build_state(opts: BuildOptions) -> Result<SharedState, String> {
    let config = Config::new(
        &opts.master_key,
        opts.public_url,
        opts.pow_bits,
        opts.test_mode,
        opts.admin_token,
    )?;
    let config_db = match &opts.config_db_path {
        Some(path) => Some(Arc::new(SqliteStore::open(path)?)),
        None => None,
    };
    let mut sites = opts.sites;
    if let Some(db) = &config_db {
        for (k, v) in db.all() {
            sites.insert(k, v);
        }
    }
    Ok(Arc::new(AppState {
        config,
        sites: std::sync::Mutex::new(sites),
        store: crate::store_mem::MemoryStore::new(),
        config_db,
    }))
}

pub fn router(state: SharedState) -> Router {
    Router::new()
        .route("/v1/challenge/init", post(routes::challenge_init))
        .route("/v1/challenge/answer", post(routes::challenge_answer))
        .route("/v1/asset/:token", get(routes::asset))
        .route("/v1/siteverify", post(routes::siteverify))
        .route("/v1/verify", post(routes::verify_gateway))
        .route("/v1/providers", get(routes::list_providers))
        .route("/v1/providers/:sitekey", get(routes::provider_for_site))
        .route("/v1/healthz", get(routes::healthz))
        .route("/v1/readyz", get(routes::readyz))
        .route("/v1/session", post(sessions::create))
        .route("/v1/session/:id", get(sessions::get))
        .route("/v1/session/:id/complete", post(sessions::complete))
        .route("/v1/session/:id/verify", post(sessions::verify))
        // testMode solve: canonical node path is /__test/solve; keep /v1 alias too.
        .route("/__test/solve", post(routes::test_solve))
        .route("/v1/__test/solve", post(routes::test_solve))
        .route("/admin/api/providers", get(routes::admin_list_providers))
        .route(
            "/admin/api/sites",
            get(routes::admin_list_sites).post(routes::admin_create_site),
        )
        .route(
            "/admin/api/sites/:id",
            get(routes::admin_get_site)
                .put(routes::admin_update_site)
                .delete(routes::admin_delete_site),
        )
        .layer(CorsLayer::permissive())
        .with_state(state)
}

/// Poll the config DB for cross-process edits (hot reload), like the node server.
pub fn spawn_reload(state: SharedState) {
    let Some(db) = state.config_db.clone() else {
        return;
    };
    let mut last_stamp = db.disk_stamp();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            let stamp = db.disk_stamp();
            if stamp > last_stamp {
                last_stamp = stamp;
                let fresh = db.all();
                let mut sites = state.sites.lock().unwrap();
                for (k, v) in fresh {
                    sites.insert(k, v);
                }
            }
        }
    });
}
