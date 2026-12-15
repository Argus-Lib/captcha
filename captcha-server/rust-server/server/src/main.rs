//! Argus CAPTCHA server (Rust) — entrypoint.
//!
//! Env bootstrap mirrors node-server / @argus-lib/captcha-server/config loadConfig:
//!   ARGUS_MASTER_KEY (required, 32-byte base64url)
//!   ARGUS_PUBLIC_URL, ARGUS_POW_BITS, ARGUS_TEST_MODE, ARGUS_ADMIN_TOKEN
//!   ARGUS_CONFIG_DB      shared SQLite config (read; merged over env sites)
//!   ARGUS_SITEKEY / ARGUS_SITE_SECRET / ARGUS_KID / ARGUS_ALLOWED_ORIGINS (single-site env)
//!   PORT / HOST
use std::collections::HashMap;

use argus_server::config::SiteConfig;
use argus_server::{build_state, router, spawn_reload, BuildOptions};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    if let Err(e) = run().await {
        eprintln!("fatal: {e}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let env = |k: &str| std::env::var(k).ok();

    let master_key =
        env("ARGUS_MASTER_KEY").ok_or("ARGUS_MASTER_KEY is required (32 bytes, base64url)")?;

    let mut sites: HashMap<String, SiteConfig> = HashMap::new();
    // Single-site env bootstrap.
    if let (Some(sitekey), Some(secret)) = (env("ARGUS_SITEKEY"), env("ARGUS_SITE_SECRET")) {
        sites.insert(
            sitekey,
            SiteConfig {
                kid: env("ARGUS_KID").unwrap_or_else(|| "k_default".into()),
                secret,
                allowed_origins: env("ARGUS_ALLOWED_ORIGINS")
                    .unwrap_or_else(|| "*".into())
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .collect(),
                challenges: vec![
                    "behavior".into(),
                    "pow".into(),
                    "slider".into(),
                    "image".into(),
                ],
                token_mode: Some(env("ARGUS_TOKEN_MODE").unwrap_or_else(|| "signed".into())),
                provider: Some("argus".into()),
                ..Default::default()
            },
        );
    }

    let pow_bits = env("ARGUS_POW_BITS").and_then(|v| v.parse::<i64>().ok());
    let test_mode = env("ARGUS_TEST_MODE").as_deref() == Some("1");
    let admin_token = env("ARGUS_ADMIN_TOKEN");
    let config_db_path = env("ARGUS_CONFIG_DB");
    let public_url = env("ARGUS_PUBLIC_URL").or_else(|| {
        let port = env("PORT").unwrap_or_else(|| "8080".into());
        Some(format!("http://localhost:{port}"))
    });

    let state = build_state(BuildOptions {
        master_key,
        public_url,
        pow_bits,
        test_mode,
        admin_token,
        config_db_path,
        sites,
    })?;

    spawn_reload(state.clone());
    let app = router(state);

    let host = env("HOST").unwrap_or_else(|| "0.0.0.0".into());
    let port: u16 = env("PORT").and_then(|p| p.parse().ok()).unwrap_or(8080);
    let addr = format!("{host}:{port}");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| e.to_string())?;
    tracing::info!("Argus (rust) listening on http://{addr}");
    axum::serve(listener, app)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}
