//! Multi-provider verification gateway (mirror of providers/builtin.ts + index.ts).
//!
//! turnstile / recaptcha: form-POST to the vendor siteverify over reqwest.
//! tencent: requires TC3 signed SDK creds — returns an explicit not-configured
//!   code unless options carry the vendor secret (we don't sign TC3 here yet).
//! aliyun / douyin: explicit *_ADAPTER_NOT_CONFIGURED stubs (as in node).
use serde_json::{json, Value};

use crate::config::ProviderConfig;
use crate::error::ApiError;

pub const PROVIDERS: [&str; 5] = ["turnstile", "recaptcha", "tencent", "aliyun", "douyin"];

pub fn list_providers() -> Vec<&'static str> {
    PROVIDERS.to_vec()
}

/// Widget spec handed to the browser SDK via GET /v1/providers/:sitekey.
pub fn widget_spec(kind: &str, cfg: Option<&ProviderConfig>) -> Value {
    match kind {
        "argus" => json!({"provider": "argus", "selfHosted": true}),
        "turnstile" => json!({
            "provider": "turnstile", "selfHosted": false,
            "scriptUrl": "https://challenges.cloudflare.com/turnstile/v0/api.js",
            "siteKey": cfg.and_then(|c| c.app_id.clone()),
        }),
        "recaptcha" => json!({
            "provider": "recaptcha", "selfHosted": false,
            "scriptUrl": "https://www.google.com/recaptcha/api.js",
            "siteKey": cfg.and_then(|c| c.app_id.clone()),
        }),
        "tencent" => json!({
            "provider": "tencent", "selfHosted": false,
            "scriptUrl": "https://turing.captcha.qcloud.com/TCaptcha.js",
            "siteKey": cfg.and_then(|c| c.app_id.clone()),
        }),
        "aliyun" => json!({
            "provider": "aliyun", "selfHosted": false,
            "scriptUrl": "https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js",
            "siteKey": cfg.and_then(|c| c.app_id.clone()),
        }),
        "douyin" => json!({
            "provider": "douyin", "selfHosted": false,
            "scriptUrl": "https://lf-c-flwb.bytetos.com/obj/rc-client-security/web/stable/1.0.0.29/bdms.js",
            "siteKey": cfg.and_then(|c| c.app_id.clone()),
        }),
        other => json!({"provider": other, "selfHosted": false}),
    }
}

pub struct ProviderResult {
    pub success: bool,
    pub provider: String,
    pub codes: Option<Vec<String>>,
    pub risk: Option<i64>,
}

async fn post_form(url: &str, form: &[(&str, String)]) -> Result<Value, ApiError> {
    let client = reqwest::Client::new();
    let resp = client
        .post(url)
        .form(form)
        .send()
        .await
        .map_err(|_| ApiError::new("PROVIDER_ERROR", 502, "provider request failed"))?;
    resp.json::<Value>()
        .await
        .map_err(|_| ApiError::new("PROVIDER_ERROR", 502, "provider bad response"))
}

pub async fn verify(
    kind: &str,
    token: &str,
    cfg: Option<&ProviderConfig>,
    remoteip: Option<&str>,
) -> ProviderResult {
    let app_secret = cfg.and_then(|c| c.app_secret.clone()).unwrap_or_default();
    match kind {
        "turnstile" => {
            let mut form = vec![("secret", app_secret), ("response", token.to_string())];
            if let Some(ip) = remoteip {
                form.push(("remoteip", ip.to_string()));
            }
            match post_form(
                "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                &form,
            )
            .await
            {
                Ok(j) => ProviderResult {
                    success: j.get("success").and_then(|v| v.as_bool()).unwrap_or(false),
                    provider: "turnstile".into(),
                    codes: j.get("error-codes").and_then(|v| v.as_array()).map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str().map(|s| s.to_string()))
                            .collect()
                    }),
                    risk: None,
                },
                Err(_) => ProviderResult {
                    success: false,
                    provider: "turnstile".into(),
                    codes: Some(vec!["PROVIDER_ERROR".into()]),
                    risk: None,
                },
            }
        }
        "recaptcha" => {
            let mut form = vec![
                ("secret", app_secret.clone()),
                ("response", token.to_string()),
            ];
            if let Some(ip) = remoteip {
                form.push(("remoteip", ip.to_string()));
            }
            match post_form("https://www.google.com/recaptcha/api/siteverify", &form).await {
                Ok(j) => {
                    let success = j.get("success").and_then(|v| v.as_bool()).unwrap_or(false);
                    let score = j.get("score").and_then(|v| v.as_f64());
                    let min_score = cfg
                        .and_then(|c| c.options.as_ref())
                        .and_then(|o| o.get("minScore"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    let low = score.map(|s| s < min_score).unwrap_or(false);
                    ProviderResult {
                        success: success && !low,
                        provider: "recaptcha".into(),
                        codes: if low {
                            Some(vec!["SCORE_TOO_LOW".into()])
                        } else {
                            None
                        },
                        risk: score.map(|s| ((1.0 - s) * 100.0).round() as i64),
                    }
                }
                Err(_) => ProviderResult {
                    success: false,
                    provider: "recaptcha".into(),
                    codes: Some(vec!["PROVIDER_ERROR".into()]),
                    risk: None,
                },
            }
        }
        "tencent" => ProviderResult {
            success: false,
            provider: "tencent".into(),
            codes: Some(vec!["TENCENT_SDK_REQUIRED".into()]),
            risk: None,
        },
        other => ProviderResult {
            success: false,
            provider: other.to_string(),
            codes: Some(vec![format!(
                "{}_ADAPTER_NOT_CONFIGURED",
                other.to_uppercase()
            )]),
            risk: None,
        },
    }
}
