//! Challenge init + verify per type (mirror of challenges/registry.ts and
//! the challenge assembly in routes/helpers.ts).
use argus_captcha::pow::check_pow;
use argus_captcha::scoring::{
    decision_for_score, extract_trail_features, fingerprint_risk, hard_reject_trail,
    normalize_trail, score_behavior, BehaviorDecision, BehaviorInput, BehaviorSignals, TrailPoint,
};
use argus_captcha::ticket::{seal_asset, seal_ticket, AssetTicket, ChallengeTicket};
use rand::RngCore;
use serde_json::{json, Value};

use crate::config::SiteConfig;
use crate::render::grid::render_grid;
use crate::render::slider::render_slider;
use crate::render::text::render_text;
use crate::state::AppState;

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn new_seed() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn new_jti() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    crate::state::b64url(&b)
}

fn new_challenge_hex() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub struct BuiltChallenge {
    pub ticket: String,
    pub ch_type: String,
    pub payload: Value,
    pub expires_at: i64,
}

pub struct InitInput {
    pub ch_type: String,
    pub variant: Option<String>,
    pub sitekey: String,
    pub site: SiteConfig,
    pub seed: String,
    pub risk: i64,
    pub now: i64,
    pub ticket_exp: i64,
    pub pow_bits: i64,
    pub master_key: Vec<u8>,
    pub public_url: String,
}

struct InitResult {
    ans: Value,
    payload: Value,
    asset_seeds: Vec<String>,
}

fn init_for(input: &InitInput) -> InitResult {
    match input.ch_type.as_str() {
        "pow" => {
            let challenge = new_challenge_hex();
            let difficulty_bits = (input.pow_bits + (input.risk / 25).min(4)).clamp(12, 24);
            InitResult {
                ans: json!({ "challenge": challenge, "difficultyBits": difficulty_bits }),
                payload: json!({ "algorithm": "sha256", "challenge": challenge, "difficultyBits": difficulty_bits }),
                asset_seeds: vec![],
            }
        }
        "slider" => {
            let scene = render_slider(&input.seed);
            let dwell_min =
                200 + (rand::random::<f64>() * 200.0).floor() as i64 + (input.risk * 3).min(300);
            let tol = input
                .site
                .difficulty
                .as_ref()
                .and_then(|d| d.slider_tolerance_px)
                .unwrap_or(9);
            InitResult {
                ans: json!({ "x": scene.target_x, "y": scene.target_y, "tol": tol, "dwellMinMs": dwell_min }),
                payload: json!({
                    "width": scene.width, "height": scene.height, "pieceSize": scene.piece_size,
                    "piecePad": scene.piece_pad, "pieceDim": scene.piece_dim, "dwellMinMs": dwell_min, "track": "2d"
                }),
                asset_seeds: vec![input.seed.clone(), input.seed.clone()],
            }
        }
        "image" => {
            if input.variant.as_deref() == Some("text") {
                let scene = render_text(&input.seed, 5);
                InitResult {
                    ans: json!({ "text": scene.text, "width": scene.width }),
                    payload: json!({ "width": scene.width, "height": scene.height, "length": scene.length, "charset": "alnum-upper", "variant": "text" }),
                    asset_seeds: vec![input.seed.clone()],
                }
            } else {
                let target_count = input
                    .site
                    .difficulty
                    .as_ref()
                    .and_then(|d| d.image_targets)
                    .unwrap_or(3);
                let scene = render_grid(&input.seed, target_count);
                InitResult {
                    ans: json!({ "cells": scene.target_cells, "rows": scene.rows, "cols": scene.cols, "targetCount": target_count, "width": scene.width }),
                    payload: json!({
                        "width": scene.width, "height": scene.height,
                        "grid": { "rows": scene.rows, "cols": scene.cols }, "prompt": scene.prompt,
                        "targetCount": target_count, "maxClicks": target_count + 1, "variant": "grid"
                    }),
                    asset_seeds: vec![input.seed.clone()],
                }
            }
        }
        _ => InitResult {
            // behavior — intentionally empty payload
            ans: json!({ "gate": true }),
            payload: json!({}),
            asset_seeds: vec![],
        },
    }
}

/// Build a fresh challenge, seal the answer into a ticket, return public payload.
pub fn build_challenge(
    state: &AppState,
    site: &SiteConfig,
    sitekey: &str,
    ch_type: &str,
    variant: Option<&str>,
    risk: i64,
) -> BuiltChallenge {
    let now = now_unix();
    let ttl = site.ttl_sec.unwrap_or(120).min(300);
    let seed = new_seed();
    let input = InitInput {
        ch_type: ch_type.to_string(),
        variant: variant.map(|s| s.to_string()),
        sitekey: sitekey.to_string(),
        site: site.clone(),
        seed: seed.clone(),
        risk,
        now,
        ticket_exp: now + ttl,
        pow_bits: state.config.pow_bits,
        master_key: state.config.master_key.clone(),
        public_url: state.config.public_url.clone(),
    };
    let result = init_for(&input);

    let ticket = ChallengeTicket {
        v: 1,
        sk: sitekey.to_string(),
        ch: ch_type.to_string(),
        jti: new_jti(),
        iat: now,
        exp: now + ttl,
        risk,
        attempts: 0,
        ans: result.ans,
        seed: seed.clone(),
        tk: None,
    };
    let sealed = seal_ticket(&state.config.master_key, &ticket);

    let mut payload = result.payload;
    if let Some(obj) = payload.as_object_mut() {
        if !result.asset_seeds.is_empty() {
            let w = obj.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
            let h = obj.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
            if ch_type == "slider" && result.asset_seeds.len() >= 2 {
                let bg = seal_asset(
                    &state.config.master_key,
                    &AssetTicket {
                        v: 1,
                        sk: sitekey.into(),
                        ch: ch_type.into(),
                        seed: result.asset_seeds[0].clone(),
                        w,
                        h,
                        variant: "bg".into(),
                        exp: now + ttl,
                    },
                );
                let dim = obj.get("pieceDim").and_then(|v| v.as_i64()).unwrap_or(74);
                let piece = seal_asset(
                    &state.config.master_key,
                    &AssetTicket {
                        v: 1,
                        sk: sitekey.into(),
                        ch: ch_type.into(),
                        seed: result.asset_seeds[1].clone(),
                        w: dim,
                        h: dim,
                        variant: "piece".into(),
                        exp: now + ttl,
                    },
                );
                obj.insert(
                    "backgroundUrl".into(),
                    json!(format!("{}/v1/asset/{bg}.png", state.config.public_url)),
                );
                obj.insert(
                    "pieceUrl".into(),
                    json!(format!("{}/v1/asset/{piece}.png", state.config.public_url)),
                );
            } else {
                let variant_str = variant.unwrap_or("grid");
                let asset = seal_asset(
                    &state.config.master_key,
                    &AssetTicket {
                        v: 1,
                        sk: sitekey.into(),
                        ch: ch_type.into(),
                        seed: result.asset_seeds[0].clone(),
                        w,
                        h,
                        variant: variant_str.into(),
                        exp: now + ttl,
                    },
                );
                obj.insert(
                    "assetUrl".into(),
                    json!(format!("{}/v1/asset/{asset}.png", state.config.public_url)),
                );
            }
        }
    }

    BuiltChallenge {
        ticket: sealed,
        ch_type: ch_type.to_string(),
        payload,
        expires_at: now + ttl,
    }
}

// ---------------- Verify ----------------

pub struct AnswerInput {
    pub answer: Value,
    pub trail: Vec<TrailPoint>,
    pub signals: Option<BehaviorSignals>,
    pub fingerprint: Option<Value>,
}

pub struct VerifyOutcome {
    pub ok: bool,
    pub risk: i64,
    pub reason: Option<String>,
    pub escalate: Option<String>,
}

fn fail(ticket: &ChallengeTicket, add: i64, reason: &str, escalate: Option<&str>) -> VerifyOutcome {
    VerifyOutcome {
        ok: false,
        risk: (ticket.risk + add).min(100),
        reason: Some(reason.into()),
        escalate: escalate.map(|s| s.to_string()),
    }
}

pub fn verify_challenge(ticket: &ChallengeTicket, input: &AnswerInput) -> VerifyOutcome {
    match ticket.ch.as_str() {
        "pow" => verify_pow(ticket, input),
        "slider" => verify_slider(ticket, input),
        "image" => verify_image(ticket, input),
        _ => verify_behavior(ticket, input),
    }
}

fn verify_pow(ticket: &ChallengeTicket, input: &AnswerInput) -> VerifyOutcome {
    let challenge = ticket
        .ans
        .get("challenge")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let bits = ticket
        .ans
        .get("difficultyBits")
        .and_then(|v| v.as_i64())
        .unwrap_or(0) as u32;
    let nonce = input.answer.get("nonce").and_then(|v| v.as_u64());
    let nonce = match nonce {
        Some(n) if n <= u32::MAX as u64 => n as u32,
        _ => return fail(ticket, 0, "bad_nonce", None),
    };
    if !check_pow(challenge, bits, nonce) {
        return fail(ticket, 0, "pow_failed", None);
    }
    VerifyOutcome {
        ok: true,
        risk: (ticket.risk + 5).min(100),
        reason: None,
        escalate: None,
    }
}

fn verify_slider(ticket: &ChallengeTicket, input: &AnswerInput) -> VerifyOutcome {
    let ans_x = ticket.ans.get("x").and_then(|v| v.as_i64()).unwrap_or(0) as f64;
    let ans_y = ticket.ans.get("y").and_then(|v| v.as_i64()).unwrap_or(0) as f64;
    let tol = ticket.ans.get("tol").and_then(|v| v.as_i64()).unwrap_or(9) as f64;
    let dwell_min = ticket
        .ans
        .get("dwellMinMs")
        .and_then(|v| v.as_i64())
        .unwrap_or(0) as f64;
    let sub_x = input.answer.get("x").and_then(|v| v.as_f64());
    let sub_y = input.answer.get("y").and_then(|v| v.as_f64());
    let (sub_x, sub_y) = match (sub_x, sub_y) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => (x, y),
        _ => return fail(ticket, 0, "bad_offset", None),
    };

    let trail = normalize_trail(&input.trail, 128);
    let features = extract_trail_features(&trail);
    let hard = hard_reject_trail(&features);
    if hard.rejected {
        return fail(ticket, 40, hard.reason.unwrap_or("rejected"), Some("pow"));
    }
    if (sub_x - ans_x).abs() > tol || (sub_y - ans_y).abs() > tol {
        return fail(ticket, 10, "offset_mismatch", None);
    }
    if dwell_min > 0.0 && trail.len() > 1 {
        let last = trail[trail.len() - 1];
        let dwell_start = last.t - dwell_min;
        let rested = trail.iter().any(|p| {
            p.t <= dwell_start && (p.x - ans_x).abs() <= tol && (p.y - ans_y).abs() <= tol
        });
        if !rested {
            return fail(ticket, 20, "release_too_fast", None);
        }
    }
    let scored = score_behavior(&BehaviorInput {
        trail: trail.clone(),
        signals: input.signals.clone().unwrap_or_default(),
    });
    if scored.hard_rejected {
        return fail(ticket, 40, "trail_rejected", Some("pow"));
    }
    let (fp_risk, fp_reasons) = input
        .fingerprint
        .as_ref()
        .map(fingerprint_risk)
        .unwrap_or((0, vec![]));
    if fp_risk >= 50 {
        return fail(
            ticket,
            fp_risk,
            &format!("fingerprint:{}", fp_reasons.join(",")),
            Some("pow"),
        );
    }
    let risk = (100 - scored.score + ticket.risk + fp_risk / 2).clamp(0, 100);
    VerifyOutcome {
        ok: true,
        risk,
        reason: None,
        escalate: None,
    }
}

fn verify_image(ticket: &ChallengeTicket, input: &AnswerInput) -> VerifyOutcome {
    // text variant
    if let Some(text) = ticket.ans.get("text").and_then(|v| v.as_str()) {
        let submitted = input
            .answer
            .get("text")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_uppercase())
            .unwrap_or_default();
        if submitted.is_empty() {
            return fail(ticket, 0, "empty_text", None);
        }
        let matches = submitted.len() == text.len()
            && argus_captcha::crypto::ct_eq(submitted.as_bytes(), text.as_bytes());
        if !matches {
            return fail(ticket, 10, "text_mismatch", None);
        }
        return VerifyOutcome {
            ok: true,
            risk: (ticket.risk + 5).min(100),
            reason: None,
            escalate: None,
        };
    }

    // grid variant
    let rows = ticket.ans.get("rows").and_then(|v| v.as_i64()).unwrap_or(4);
    let cols = ticket.ans.get("cols").and_then(|v| v.as_i64()).unwrap_or(4);
    let target_count = ticket
        .ans
        .get("targetCount")
        .and_then(|v| v.as_i64())
        .unwrap_or(3);
    let width = ticket
        .ans
        .get("width")
        .and_then(|v| v.as_i64())
        .unwrap_or(300);
    let cell_w = width as f64 / cols as f64;
    let cell_h = width as f64 / rows as f64;

    let mut picked: Vec<i64> = Vec::new();
    if let Some(cells) = input.answer.get("cells").and_then(|v| v.as_array()) {
        for c in cells {
            let idx = c.as_i64().unwrap_or(-1);
            if idx < 0 || idx >= rows * cols {
                return fail(ticket, 0, "bad_cell", None);
            }
            picked.push(idx);
        }
    } else if let Some(clicks) = input.answer.get("clicks").and_then(|v| v.as_array()) {
        for c in clicks {
            let x = c.get("x").and_then(|v| v.as_f64());
            let y = c.get("y").and_then(|v| v.as_f64());
            let (x, y) = match (x, y) {
                (Some(x), Some(y)) if x.is_finite() && y.is_finite() => (x, y),
                _ => return fail(ticket, 0, "bad_click", None),
            };
            let col = (x / cell_w).floor() as i64;
            let row = (y / cell_h).floor() as i64;
            if row < 0 || row >= rows || col < 0 || col >= cols {
                return fail(ticket, 0, "click_outside", None);
            }
            picked.push(row * cols + col);
        }
    } else {
        return fail(ticket, 0, "bad_click", None);
    }

    let target_set: Vec<i64> = ticket
        .ans
        .get("cells")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_default();
    let mut picked_unique = picked.clone();
    picked_unique.sort_unstable();
    picked_unique.dedup();
    let hits = picked_unique
        .iter()
        .filter(|i| target_set.contains(i))
        .count() as i64;
    let misses = picked_unique
        .iter()
        .filter(|i| !target_set.contains(i))
        .count() as i64;
    if hits < target_count || misses > 1 {
        return fail(ticket, 10, "grid_mismatch", None);
    }
    VerifyOutcome {
        ok: true,
        risk: (ticket.risk + 5).min(100),
        reason: None,
        escalate: None,
    }
}

fn verify_behavior(_ticket: &ChallengeTicket, input: &AnswerInput) -> VerifyOutcome {
    let scored = score_behavior(&BehaviorInput {
        trail: input.trail.clone(),
        signals: input.signals.clone().unwrap_or_default(),
    });
    if scored.hard_rejected {
        return VerifyOutcome {
            ok: false,
            risk: 100,
            reason: scored.reasons.first().cloned(),
            escalate: Some("slider".into()),
        };
    }
    match decision_for_score(scored.score) {
        BehaviorDecision::Pass => VerifyOutcome {
            ok: true,
            risk: (100 - scored.score).clamp(0, 100),
            reason: None,
            escalate: None,
        },
        d => VerifyOutcome {
            ok: false,
            risk: (100 - scored.score).clamp(0, 100),
            reason: Some(format!("behavior_{}", scored.score)),
            escalate: Some(if d == BehaviorDecision::EscalatePow {
                "pow".into()
            } else {
                "slider".into()
            }),
        },
    }
}
