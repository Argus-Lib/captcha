//! Trail feature extraction + rule-based behavior scoring.
//! Bit-for-bit port of backend-sdk/captcha-nodejs/src/scoring/{trail,behavior}.ts.
use serde::Deserialize;

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct TrailPoint {
    pub x: f64,
    pub y: f64,
    pub t: f64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TrailFeatures {
    pub sample_count: usize,
    pub duration_ms: f64,
    pub dt_variance: f64,
    pub reversals: u32,
    pub straightness_residual: f64,
    pub start_jitter: f64,
    pub speed_cv: f64,
    pub timing_cv: f64,
    pub y_reversals: u32,
}

/// Normalize a raw trail: drop non-finite, sort by `t`, cap at `max` (default 128).
pub fn normalize_trail(trail: &[TrailPoint], max: usize) -> Vec<TrailPoint> {
    let mut clean: Vec<TrailPoint> = trail
        .iter()
        .copied()
        .filter(|p| p.x.is_finite() && p.y.is_finite() && p.t.is_finite())
        .collect();
    clean.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap_or(std::cmp::Ordering::Equal));
    clean.truncate(max);
    clean
}

fn cv(arr: &[f64]) -> f64 {
    if arr.is_empty() {
        return 0.0;
    }
    let mean = arr.iter().sum::<f64>() / arr.len() as f64;
    if mean <= 0.0 {
        return 0.0;
    }
    let variance = arr.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / arr.len() as f64;
    variance.sqrt() / mean
}

pub fn extract_trail_features(trail: &[TrailPoint]) -> TrailFeatures {
    let n = trail.len();
    if n < 2 {
        return TrailFeatures {
            sample_count: n,
            ..Default::default()
        };
    }
    let duration_ms = trail[n - 1].t - trail[0].t;
    let dts: Vec<f64> = (1..n).map(|i| trail[i].t - trail[i - 1].t).collect();
    let mean = dts.iter().sum::<f64>() / dts.len() as f64;
    let dt_variance = dts.iter().map(|b| (b - mean).powi(2)).sum::<f64>() / dts.len() as f64;

    // direction reversals along x
    let mut reversals = 0u32;
    let mut last_dir = 0.0f64;
    for i in 1..n {
        let dx = trail[i].x - trail[i - 1].x;
        let dir = dx.signum();
        if dir != 0.0 {
            if last_dir != 0.0 && dir != last_dir {
                reversals += 1;
            }
            last_dir = dir;
        }
    }

    // straightness: max perpendicular distance to line from first to last
    let p0 = trail[0];
    let p1 = trail[n - 1];
    let vx = p1.x - p0.x;
    let vy = p1.y - p0.y;
    let len = vx.hypot(vy).max(f64::EPSILON);
    let len = if len == 0.0 { 1.0 } else { len };
    let mut max_residual = 0.0f64;
    for p in trail {
        let residual = (vy * (p.x - p0.x) - vx * (p.y - p0.y)).abs() / len;
        if residual > max_residual {
            max_residual = residual;
        }
    }

    // start jitter: magnitude of movement among first few points
    let k = n.min(4);
    let mut start_jitter = 0.0f64;
    for i in 1..k {
        start_jitter += (trail[i].x - trail[i - 1].x).hypot(trail[i].y - trail[i - 1].y);
    }

    // per-segment speed over MOVING points only (exclude stationary dwell tail)
    let mut speeds = Vec::new();
    let mut move_dts = Vec::new();
    for i in 1..n {
        let dx = trail[i].x - trail[i - 1].x;
        let dy = trail[i].y - trail[i - 1].y;
        let dt = trail[i].t - trail[i - 1].t;
        if dt > 0.0 && (dx != 0.0 || dy != 0.0) {
            speeds.push(dx.hypot(dy) / dt);
            move_dts.push(dt);
        }
    }
    let speed_cv = cv(&speeds);
    let timing_cv = cv(&move_dts);

    // y-direction reversals
    let mut y_reversals = 0u32;
    let mut last_y_dir = 0.0f64;
    for i in 1..n {
        let dy = trail[i].y - trail[i - 1].y;
        let dir = dy.signum();
        if dir != 0.0 {
            if last_y_dir != 0.0 && dir != last_y_dir {
                y_reversals += 1;
            }
            last_y_dir = dir;
        }
    }

    TrailFeatures {
        sample_count: n,
        duration_ms,
        dt_variance,
        reversals,
        straightness_residual: max_residual,
        start_jitter,
        speed_cv,
        timing_cv,
        y_reversals,
    }
}

#[derive(Debug, Clone)]
pub struct HardReject {
    pub rejected: bool,
    pub reason: Option<&'static str>,
}

pub fn hard_reject_trail(f: &TrailFeatures) -> HardReject {
    let rej = |r: &'static str| HardReject {
        rejected: true,
        reason: Some(r),
    };
    if f.sample_count < 5 {
        return rej("too_few_samples");
    }
    if f.duration_ms < 200.0 {
        return rej("too_fast");
    }
    if f.duration_ms > 120000.0 {
        return rej("too_slow");
    }
    if f.sample_count >= 8 && f.speed_cv < 0.08 {
        return rej("uniform_speed");
    }
    if f.sample_count >= 8 && f.speed_cv > 0.0 && f.timing_cv < 0.05 {
        return rej("uniform_timing");
    }
    if f.straightness_residual < 0.6 && f.y_reversals == 0 && f.sample_count >= 12 {
        return rej("perfectly_straight");
    }
    HardReject {
        rejected: false,
        reason: None,
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct BehaviorSignals {
    pub visibility_changes: Option<i64>,
    pub focus_events: Option<i64>,
    pub key_events: Option<i64>,
    pub duration_ms: Option<f64>,
    pub first_interaction_ms: Option<f64>,
    pub pointer_type: Option<String>,
    pub device_pixel_ratio: Option<f64>,
    pub touch_support: Option<bool>,
    pub ua: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BehaviorScore {
    pub score: i64,
    pub reasons: Vec<String>,
    pub hard_rejected: bool,
}

fn first_interaction_score(ms: Option<f64>) -> i64 {
    match ms {
        None => 0,
        Some(ms) if (150.0..=5000.0).contains(&ms) => 15,
        Some(ms) if ms < 150.0 => 2,
        Some(ms) if ms <= 15000.0 => 8,
        Some(_) => 3,
    }
}

fn is_mobile_ua(ua: &str) -> bool {
    let l = ua.to_lowercase();
    l.contains("mobile") || l.contains("android") || l.contains("iphone") || l.contains("ipad")
}

fn device_coherence(s: &BehaviorSignals) -> i64 {
    let ua = s.ua.as_deref().unwrap_or("");
    let mobile = is_mobile_ua(ua);
    if mobile && s.touch_support == Some(false) {
        return 0;
    }
    if !mobile && s.touch_support == Some(true) {
        return 3;
    }
    if let Some(dpr) = s.device_pixel_ratio {
        if dpr <= 0.0 {
            return 0;
        }
    }
    10
}

#[derive(Debug, Clone, Default)]
pub struct BehaviorInput {
    pub trail: Vec<TrailPoint>,
    pub signals: BehaviorSignals,
}

pub fn score_behavior(input: &BehaviorInput) -> BehaviorScore {
    let trail = normalize_trail(&input.trail, 128);
    let f = extract_trail_features(&trail);
    let s = &input.signals;
    let mut reasons: Vec<String> = Vec::new();

    let hard = hard_reject_trail(&f);
    if hard.rejected {
        return BehaviorScore {
            score: 0,
            reasons: vec![hard.reason.unwrap_or("hard_reject").to_string()],
            hard_rejected: true,
        };
    }

    let mut score = 0i64;

    let fi = first_interaction_score(s.first_interaction_ms);
    score += fi;
    if fi < 15 {
        reasons.push("first_interaction_odd".into());
    }

    if f.sample_count >= 8 {
        score += 20;
    } else if f.sample_count >= 5 {
        score += 10;
        reasons.push("few_pointer_moves".into());
    }

    if f.straightness_residual > 1.5 {
        score += 15;
    } else if f.straightness_residual > 0.3 {
        score += 8;
    } else {
        reasons.push("path_too_straight".into());
    }

    if f.dt_variance > 1.0 {
        score += 10;
    } else {
        reasons.push("dt_uniform".into());
    }

    if (300.0..=8000.0).contains(&f.duration_ms) {
        score += 10;
    } else if f.duration_ms > 8000.0 {
        score += 5;
    } else {
        reasons.push("duration_odd".into());
    }

    if f.reversals <= 3 {
        score += 10;
    } else if f.reversals <= 8 {
        score += 5;
    } else {
        reasons.push("too_many_reversals".into());
    }

    if s.visibility_changes.unwrap_or(0) <= 2 {
        score += 5;
    }

    let dc = device_coherence(s);
    score += dc;
    if dc < 10 {
        reasons.push("device_incoherent".into());
    }

    if s.key_events.unwrap_or(0) > 0 {
        score += 5;
    }

    BehaviorScore {
        score: score.min(100),
        reasons,
        hard_rejected: false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BehaviorDecision {
    Pass,
    EscalatePow,
    EscalateSlider,
}

pub fn decision_for_score(score: i64) -> BehaviorDecision {
    if score >= 70 {
        BehaviorDecision::Pass
    } else if score >= 40 {
        BehaviorDecision::EscalatePow
    } else {
        BehaviorDecision::EscalateSlider
    }
}

/// Device-fingerprint consistency risk (port of behavior.ts fingerprintRisk).
/// `fp` is the decrypted client fingerprint (arbitrary JSON). Returns (0..100, reasons).
pub fn fingerprint_risk(fp: &serde_json::Value) -> (i64, Vec<String>) {
    if !fp.is_object() {
        return (0, vec![]);
    }
    let mut risk = 0i64;
    let mut reasons: Vec<String> = Vec::new();
    let s = |k: &str| fp.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let ua = s("ua");
    let webgl = s("webgl").to_lowercase();
    let platform = s("platform").to_lowercase();
    let mobile = is_mobile_ua(ua);

    if fp.get("webdriver").and_then(|v| v.as_bool()) == Some(true) {
        risk += 40;
        reasons.push("fp_webdriver".into());
    }
    if ["swiftshader", "llvmpipe", "software", "mesa offscreen"]
        .iter()
        .any(|k| webgl.contains(k))
    {
        risk += 30;
        reasons.push("fp_software_webgl".into());
    }
    if webgl == "none" {
        risk += 12;
        reasons.push("fp_no_webgl".into());
    }
    if mobile
        && !platform.is_empty()
        && ["win32", "win64", "macintel", "linux x86"]
            .iter()
            .any(|k| platform.contains(k))
    {
        risk += 20;
        reasons.push("fp_ua_platform_mismatch".into());
    }
    if mobile && fp.get("touchSupport").and_then(|v| v.as_bool()) == Some(false) {
        risk += 20;
        reasons.push("fp_mobile_no_touch".into());
    }
    if fp.get("hardwareConcurrency").and_then(|v| v.as_i64()) == Some(0) {
        risk += 10;
        reasons.push("fp_no_cores".into());
    }
    if fp
        .get("languages")
        .and_then(|v| v.as_array())
        .map(|a| a.is_empty())
        == Some(true)
    {
        risk += 8;
        reasons.push("fp_no_languages".into());
    }
    if ua.is_empty() {
        risk += 8;
        reasons.push("fp_no_ua".into());
    }
    (risk.clamp(0, 100), reasons)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn human_trail() -> Vec<TrailPoint> {
        // Smoothstep-eased drag + sin wobble + jittery timing (variable speed
        // AND variable dt) — like a real mouse drag.
        (0..24)
            .map(|i| {
                let u = i as f64 / 23.0;
                let ease = u * u * (3.0 - 2.0 * u);
                TrailPoint {
                    x: 8.0 + ease * 180.0 + (i as f64 * 1.7).sin() * 3.0,
                    y: 40.0 + (i as f64 * 2.3).cos() * 5.0,
                    t: i as f64 * 45.0 + (i as f64 * 1.1).sin() * 7.0,
                }
            })
            .collect()
    }

    #[test]
    fn human_like_trail_passes_hard_reject() {
        let f = extract_trail_features(&human_trail());
        assert!(!hard_reject_trail(&f).rejected, "features: {f:?}");
    }

    #[test]
    fn constant_velocity_straight_is_rejected() {
        // Perfectly straight, uniform speed, regular timing = bot.
        let trail: Vec<TrailPoint> = (0..20)
            .map(|i| TrailPoint {
                x: i as f64 * 10.0,
                y: 0.0,
                t: i as f64 * 16.0,
            })
            .collect();
        let f = extract_trail_features(&trail);
        assert!(hard_reject_trail(&f).rejected);
    }

    #[test]
    fn too_fast_rejected() {
        let trail: Vec<TrailPoint> = (0..10)
            .map(|i| TrailPoint {
                x: i as f64,
                y: i as f64,
                t: i as f64 * 10.0,
            })
            .collect();
        let f = extract_trail_features(&trail);
        assert_eq!(hard_reject_trail(&f).reason, Some("too_fast"));
    }

    #[test]
    fn decision_thresholds() {
        assert_eq!(decision_for_score(70), BehaviorDecision::Pass);
        assert_eq!(decision_for_score(40), BehaviorDecision::EscalatePow);
        assert_eq!(decision_for_score(39), BehaviorDecision::EscalateSlider);
    }
}
