//! SQLite config store (rusqlite) reading/writing the same `sites` table the
//! Node CLI/admin use (see captcha-schema/schema.sql). Hot reload polls the
//! file mtime, like the node server.
use std::collections::HashMap;
use std::sync::Mutex;

use rusqlite::types::ValueRef;
use rusqlite::{params, Connection};

use crate::config::{
    IntegrationView, ProviderConfig, ProviderView, SiteConfig, SiteDifficulty, SiteView,
};

const SCHEMA: &str = include_str!("schema.sql");
const MASK: &str = "••••••";

/// Generate a sitekey (ark_live_) + site secret (ars_live_).
pub fn generate_credentials() -> (String, String) {
    (
        format!("ark_live_{}", random_b64url(9)),
        format!("ars_live_{}", random_b64url(24)),
    )
}
pub fn generate_secret() -> String {
    format!("ars_live_{}", random_b64url(24))
}
fn random_b64url(n: usize) -> String {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    use rand::RngCore;
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(&b)
}

fn mask(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 4 {
        MASK.to_string()
    } else {
        format!(
            "{MASK}{}",
            &chars[chars.len() - 4..].iter().collect::<String>()
        )
    }
}

fn unmask(s: &str) -> Option<String> {
    if s.starts_with(MASK) {
        None
    } else {
        Some(s.to_string())
    }
}

fn parse_json<T: for<'de> serde::Deserialize<'de>>(s: Option<String>, fallback: T) -> T {
    s.and_then(|v| {
        if v.is_empty() {
            None
        } else {
            serde_json::from_str(&v).ok()
        }
    })
    .unwrap_or(fallback)
}

pub struct SqliteStore {
    conn: Mutex<Connection>,
    path: String,
}

impl SqliteStore {
    /// Open (create) a DB at `path`, or an in-memory DB for ":memory:".
    pub fn open(path: &str) -> Result<Self, String> {
        let conn = if path == ":memory:" {
            Connection::open_in_memory()
        } else {
            Connection::open(path)
        }
        .map_err(|e| e.to_string())?;
        conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: path.to_string(),
        })
    }

    pub fn all(&self) -> HashMap<String, SiteConfig> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = match conn.prepare("SELECT * FROM sites") {
            Ok(s) => s,
            Err(_) => return HashMap::new(),
        };
        let cols: Vec<String> = stmt.column_names().iter().map(|c| c.to_string()).collect();
        let mut rows = match stmt.query([]) {
            Ok(r) => r,
            Err(_) => return HashMap::new(),
        };
        let mut out = HashMap::new();
        while let Ok(Some(row)) = rows.next() {
            let mut map: HashMap<String, Option<String>> = HashMap::new();
            for (i, c) in cols.iter().enumerate() {
                map.insert(c.clone(), col_as_string(row, i));
            }
            let sitekey = map.get("sitekey").cloned().flatten().unwrap_or_default();
            out.insert(sitekey.clone(), row_to_site(&map));
        }
        out
    }

    pub fn get(&self, sitekey: &str) -> Option<SiteConfig> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT * FROM sites WHERE sitekey = ?").ok()?;
        let cols: Vec<String> = stmt.column_names().iter().map(|c| c.to_string()).collect();
        let mut rows = stmt.query([sitekey]).ok()?;
        let row = rows.next().ok()??;
        let mut map: HashMap<String, Option<String>> = HashMap::new();
        for (i, c) in cols.iter().enumerate() {
            map.insert(c.clone(), col_as_string(row, i));
        }
        Some(row_to_site(&map))
    }

    pub fn upsert(&self, sitekey: &str, s: &SiteConfig) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let pc = s.provider_config.clone().unwrap_or_default();
        conn.execute(
            "INSERT INTO sites (sitekey,provider,secret,kid,allowed_origins,challenges,\
             provider_app_id,provider_app_secret,provider_options,accessible_ips,token_mode,\
             ttl_sec,token_ttl_sec,mode,difficulty,disabled,updated_at) \
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) \
             ON CONFLICT(sitekey) DO UPDATE SET provider=excluded.provider,secret=excluded.secret,\
             kid=excluded.kid,allowed_origins=excluded.allowed_origins,challenges=excluded.challenges,\
             provider_app_id=excluded.provider_app_id,provider_app_secret=excluded.provider_app_secret,\
             provider_options=excluded.provider_options,accessible_ips=excluded.accessible_ips,\
             token_mode=excluded.token_mode,ttl_sec=excluded.ttl_sec,token_ttl_sec=excluded.token_ttl_sec,\
             mode=excluded.mode,difficulty=excluded.difficulty,disabled=excluded.disabled,updated_at=excluded.updated_at",
            params![
                sitekey,
                s.provider_kind(),
                s.secret,
                s.kid,
                serde_json::to_string(&s.allowed_origins).unwrap(),
                serde_json::to_string(&s.challenges).unwrap(),
                pc.app_id,
                pc.app_secret,
                pc.options.map(|o| serde_json::to_string(&o).unwrap()),
                serde_json::to_string(&s.accessible_ips.clone().unwrap_or_default()).unwrap(),
                s.token_mode(),
                s.ttl_sec,
                s.token_ttl_sec,
                s.mode,
                s.difficulty.as_ref().map(|d| serde_json::to_string(d).unwrap()),
                if s.disabled { 1 } else { 0 },
                now,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete(&self, sitekey: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM sites WHERE sitekey = ?", [sitekey])
            .map(|n| n > 0)
            .unwrap_or(false)
    }

    pub fn max_updated_at(&self) -> i64 {
        let conn = self.conn.lock().unwrap();
        conn.query_row("SELECT COALESCE(MAX(updated_at),0) FROM sites", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap_or(0)
    }

    /// Coarse change stamp from the file mtime (0 for in-memory).
    pub fn disk_stamp(&self) -> u64 {
        if self.path == ":memory:" {
            return 0;
        }
        std::fs::metadata(&self.path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }
}

fn col_as_string(row: &rusqlite::Row, i: usize) -> Option<String> {
    match row.get_ref(i) {
        Ok(ValueRef::Null) => None,
        Ok(ValueRef::Integer(n)) => Some(n.to_string()),
        Ok(ValueRef::Real(f)) => Some(f.to_string()),
        Ok(ValueRef::Text(t)) => Some(String::from_utf8_lossy(t).to_string()),
        _ => None,
    }
}

fn row_to_site(m: &HashMap<String, Option<String>>) -> SiteConfig {
    let g = |k: &str| m.get(k).cloned().flatten();
    let mut site = SiteConfig {
        kid: g("kid").unwrap_or_else(|| "k_default".into()),
        secret: g("secret").unwrap_or_default(),
        provider: Some(g("provider").unwrap_or_else(|| "argus".into())),
        allowed_origins: parse_json(g("allowed_origins"), vec!["*".to_string()]),
        challenges: parse_json(
            g("challenges"),
            vec![
                "behavior".into(),
                "pow".into(),
                "slider".into(),
                "image".into(),
            ],
        ),
        token_mode: Some(g("token_mode").unwrap_or_else(|| "signed".into())),
        disabled: g("disabled").as_deref() == Some("1"),
        accessible_ips: Some(parse_json(g("accessible_ips"), vec![])),
        ..Default::default()
    };
    if let Some(v) = g("ttl_sec").and_then(|v| v.parse().ok()) {
        site.ttl_sec = Some(v);
    }
    if let Some(v) = g("token_ttl_sec").and_then(|v| v.parse().ok()) {
        site.token_ttl_sec = Some(v);
    }
    site.mode = g("mode").filter(|v| !v.is_empty());
    if let Some(d) = g("difficulty").and_then(|v| serde_json::from_str::<SiteDifficulty>(&v).ok()) {
        site.difficulty = Some(d);
    }
    let app_id = g("provider_app_id");
    let app_secret = g("provider_app_secret");
    let options = g("provider_options").and_then(|v| serde_json::from_str(&v).ok());
    if app_id.is_some() || app_secret.is_some() || options.is_some() {
        site.provider_config = Some(ProviderConfig {
            app_id,
            app_secret,
            options,
        });
    }
    site
}

// ---- SiteView mapping (mirrors @argus-lib/captcha-server/config) ----

pub fn to_view(sitekey: &str, s: &SiteConfig) -> SiteView {
    let provider = if s.provider_kind() == "argus" {
        ProviderView {
            kind: "argus".into(),
            app_id: None,
            app_secret: None,
            options: None,
        }
    } else {
        ProviderView {
            kind: s.provider_kind().to_string(),
            app_id: s.provider_config.as_ref().and_then(|p| p.app_id.clone()),
            app_secret: s
                .provider_config
                .as_ref()
                .and_then(|p| p.app_secret.clone())
                .map(|v| mask(&v)),
            options: s.provider_config.as_ref().and_then(|p| p.options.clone()),
        }
    };
    SiteView {
        site_key: sitekey.to_string(),
        integration: IntegrationView {
            site_secret: if s.secret.is_empty() {
                String::new()
            } else {
                mask(&s.secret)
            },
            kid: s.kid.clone(),
            token_mode: s.token_mode().to_string(),
            allowed_origins: s.allowed_origins.clone(),
            accessible_ips: s.accessible_ips.clone().unwrap_or_default(),
            challenges: s.challenges.clone(),
            ttl_sec: s.ttl_sec,
            token_ttl_sec: s.token_ttl_sec,
            disabled: s.disabled,
        },
        provider,
    }
}

/// Merge a partial SiteView over an existing config (secrets kept when masked).
pub fn from_view(
    view: &SiteView,
    existing: Option<&SiteConfig>,
    rotated_secret: Option<String>,
) -> SiteConfig {
    let provider_kind = if view.provider.kind.is_empty() {
        existing
            .map(|s| s.provider_kind().to_string())
            .unwrap_or_else(|| "argus".into())
    } else {
        view.provider.kind.clone()
    };
    let secret = if let Some(r) = rotated_secret {
        r
    } else {
        unmask(&view.integration.site_secret)
            .or_else(|| existing.map(|s| s.secret.clone()))
            .unwrap_or_default()
    };
    let provider_config = if provider_kind == "argus" {
        None
    } else {
        let ex = existing.and_then(|s| s.provider_config.clone());
        Some(ProviderConfig {
            app_id: view
                .provider
                .app_id
                .clone()
                .or_else(|| ex.as_ref().and_then(|p| p.app_id.clone())),
            app_secret: unmask(view.provider.app_secret.as_deref().unwrap_or(""))
                .or_else(|| ex.as_ref().and_then(|p| p.app_secret.clone())),
            options: view
                .provider
                .options
                .clone()
                .or_else(|| ex.as_ref().and_then(|p| p.options.clone())),
        })
    };
    let existing = existing.cloned().unwrap_or_default();
    SiteConfig {
        kid: if view.integration.kid.is_empty() {
            existing.kid
        } else {
            view.integration.kid.clone()
        },
        secret,
        provider: Some(provider_kind),
        provider_config,
        allowed_origins: if view.integration.allowed_origins.is_empty() {
            vec!["*".into()]
        } else {
            view.integration.allowed_origins.clone()
        },
        challenges: if view.integration.challenges.is_empty() {
            vec![
                "behavior".into(),
                "pow".into(),
                "slider".into(),
                "image".into(),
            ]
        } else {
            view.integration.challenges.clone()
        },
        accessible_ips: Some(view.integration.accessible_ips.clone()),
        token_mode: if view.integration.token_mode.is_empty() {
            existing.token_mode
        } else {
            Some(view.integration.token_mode.clone())
        },
        ttl_sec: view.integration.ttl_sec.or(existing.ttl_sec),
        token_ttl_sec: view.integration.token_ttl_sec.or(existing.token_ttl_sec),
        disabled: view.integration.disabled,
        mode: existing.mode,
        difficulty: existing.difficulty,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_site_through_db() {
        let store = SqliteStore::open(":memory:").unwrap();
        let site = SiteConfig {
            kid: "k".into(),
            secret: "ars_live_abcdefgh".into(),
            provider: Some("turnstile".into()),
            provider_config: Some(ProviderConfig {
                app_id: Some("pk".into()),
                app_secret: Some("sk".into()),
                options: None,
            }),
            allowed_origins: vec!["https://a".into()],
            challenges: vec!["pow".into()],
            ttl_sec: Some(90),
            ..Default::default()
        };
        store.upsert("ark_x", &site).unwrap();
        let got = store.get("ark_x").unwrap();
        assert_eq!(got.secret, "ars_live_abcdefgh");
        assert_eq!(
            got.provider_config.unwrap().app_secret.as_deref(),
            Some("sk")
        );
        assert_eq!(got.ttl_sec, Some(90));
        assert_eq!(store.all().len(), 1);
        assert!(store.delete("ark_x"));
    }

    #[test]
    fn to_view_masks_and_from_view_keeps_secret() {
        let site = SiteConfig {
            kid: "k".into(),
            secret: "ars_live_XYZ1234".into(),
            allowed_origins: vec!["*".into()],
            challenges: vec!["pow".into()],
            ..Default::default()
        };
        let v = to_view("ark_x", &site);
        assert!(v.integration.site_secret.starts_with(MASK));
        let back = from_view(&v, Some(&site), None);
        assert_eq!(back.secret, "ars_live_XYZ1234");
    }
}
