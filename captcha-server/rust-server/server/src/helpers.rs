//! Request helpers: IP/origin checks, request ids, JSON body extraction.
use axum::http::HeaderMap;

use crate::config::SiteConfig;
use crate::error::{ApiError, ApiResult};

pub fn new_request_id() -> String {
    format!("req_{}", uuid::Uuid::new_v4().simple())
}

fn ipv4_to_u32(ip: &str) -> Option<u32> {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut n: u32 = 0;
    for p in parts {
        let v: u32 = p.parse().ok()?;
        if v > 255 {
            return None;
        }
        n = (n << 8) | v;
    }
    Some(n)
}

fn ipv4_in_cidr(ip: &str, base: &str, bits: u32) -> bool {
    match (ipv4_to_u32(ip), ipv4_to_u32(base)) {
        (Some(a), Some(b)) if bits <= 32 => {
            let mask = if bits == 0 {
                0
            } else {
                u32::MAX << (32 - bits)
            };
            (a & mask) == (b & mask)
        }
        _ => false,
    }
}

/// Check an IP against a CIDR-or-exact allow-list. Empty list = unrestricted.
pub fn ip_allowed(ip: Option<&str>, allow: &[String]) -> bool {
    if allow.is_empty() {
        return true;
    }
    let ip = match ip {
        Some(i) => i,
        None => return false,
    };
    let norm = ip.strip_prefix("::ffff:").unwrap_or(ip);
    for entry in allow {
        let e = entry.trim();
        if e.is_empty() {
            continue;
        }
        if e == norm {
            return true;
        }
        if let Some((base, bits)) = e.split_once('/') {
            if let Ok(b) = bits.parse::<u32>() {
                if ipv4_in_cidr(norm, base, b) {
                    return true;
                }
            }
        }
    }
    false
}

fn safe_origin(url: &str) -> Option<String> {
    // crude origin extraction: scheme://host[:port]
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split('/').next()?;
    Some(format!("{scheme}://{host}"))
}

/// Enforce a site's origin allow-list (mirrors backend-sdk/captcha-nodejs set). `embed_origin`
/// is reported by the widget from document.referrer.
pub fn check_origin(
    site: &SiteConfig,
    embed_origin: Option<&str>,
    req_origin: Option<&str>,
    req_referer: Option<&str>,
    service_origin: &str,
) -> ApiResult<()> {
    if site.allowed_origins.iter().any(|o| o == "*") {
        return Ok(());
    }
    let claimed = embed_origin
        .map(|s| s.to_string())
        .or_else(|| req_referer.and_then(safe_origin))
        .or_else(|| req_origin.map(|s| s.to_string()));
    let claimed = match claimed {
        Some(c) => c,
        None => return Ok(()), // non-browser clients may send no origin
    };
    if claimed == service_origin {
        return Ok(());
    }
    if site.allowed_origins.iter().any(|o| o == &claimed) {
        return Ok(());
    }
    Err(ApiError::origin_not_allowed())
}

pub fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}
