//! Deterministic challenge rendering (pure functions of the seed).
//!
//! The *answer* (target cells/text/gap position) is derived from the PRNG in the
//! exact same call order as the TypeScript reference, so it matches node/rust
//! servers given the same seed. Pixels are drawn with tiny-skia (visually
//! equivalent to the node Skia renderer; not byte-identical, which is fine —
//! nothing commits to PNG bytes).
pub mod grid;
pub mod slider;
pub mod text;

use argus_captcha::prng::mulberry32;

use tiny_skia::{Color, Paint, PathBuilder, Pixmap, Rect, Transform};

/// Build a seeded RNG from a hex seed, matching backend-sdk/captcha-nodejs render/prng.ts.
pub fn rng_for(seed_hex: &str) -> impl FnMut() -> f64 {
    mulberry32(argus_captcha::prng::seed_to_int(seed_hex))
}

pub fn rgba(r: u8, g: u8, b: u8, a: u8) -> Color {
    Color::from_rgba8(r, g, b, a)
}

/// HSL → 8-bit RGB (small, matches CSS hsl() well enough for shape color).
pub fn hsl(h: i64, s: i64, l: i64) -> (u8, u8, u8) {
    let h = h.rem_euclid(360);
    let s = (s.clamp(0, 100) as f64) / 100.0;
    let l = (l.clamp(0, 100) as f64) / 100.0;
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - (((h as f64) / 60.0) % 2.0 - 1.0).abs());
    let m = l - c / 2.0;
    let (r, g, b) = match h {
        0..=59 => (c, x, 0.0),
        60..=119 => (x, c, 0.0),
        120..=179 => (0.0, c, x),
        180..=239 => (0.0, x, c),
        240..=299 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let to8 = |v: f64| ((v + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    (to8(r), to8(g), to8(b))
}

/// Fill an axis-aligned rect.
pub fn fill_rect(pm: &mut Pixmap, x: f64, y: f64, w: f64, h: f64, color: Color) {
    if let Some(rect) = Rect::from_xywh(x as f32, y as f32, w as f32, h as f32) {
        let mut paint = Paint::default();
        paint.set_color(color);
        pm.fill_rect(rect, &paint, Transform::identity(), None);
    }
}

/// Stroke/fill a polygon path from points.
pub fn filled_polygon(pm: &mut Pixmap, pts: &[(f64, f64)], color: Color) {
    let mut pb = PathBuilder::new();
    if let Some(((x0, y0), rest)) = pts.split_first() {
        pb.move_to(*x0 as f32, *y0 as f32);
        for (x, y) in rest {
            pb.line_to(*x as f32, *y as f32);
        }
        pb.close();
        if let Some(path) = pb.finish() {
            let mut paint = Paint::default();
            paint.set_color(color);
            paint.anti_alias = true;
            pm.fill_path(
                &path,
                &paint,
                tiny_skia::FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
    }
}

/// Encode a Pixmap to PNG bytes.
pub fn to_png(pm: &Pixmap) -> Vec<u8> {
    pm.encode_png().unwrap_or_default()
}
