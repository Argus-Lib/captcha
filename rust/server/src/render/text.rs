//! Text CAPTCHA renderer (mirrors node render/icon-grid-scene.ts renderText).
//! The answer string is derived from the seed in the same PRNG call order; glyphs
//! are rasterized with the bundled font (fontdue) onto a tiny-skia pixmap.
use std::sync::OnceLock;

use argus_captcha::prng::{rand_int, seed_to_int};
use fontdue::{Font, FontSettings};
use tiny_skia::Pixmap;

use super::{fill_rect, hsl, rgba, to_png};

const FONT_HEX: &str = include_str!("font.hex");
const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

fn font() -> &'static Font {
    static FONT: OnceLock<Font> = OnceLock::new();
    FONT.get_or_init(|| {
        let bytes = hex::decode(FONT_HEX.trim()).expect("decode bundled font");
        Font::from_bytes(bytes, FontSettings::default()).expect("parse bundled font")
    })
}

pub struct TextScene {
    pub png: Vec<u8>,
    pub width: i64,
    pub height: i64,
    pub length: i64,
    pub text: String,
}

pub fn render_text(seed_hex: &str, length: i64) -> TextScene {
    let width: i64 = 240;
    let height: i64 = 90;
    let mut rng = super::rng_for(seed_hex);
    let mut pm = Pixmap::new(width as u32, height as u32).expect("pixmap");

    // Background
    let (r, g, b) = hsl(rand_int(&mut rng, 0, 360), 15, 90);
    fill_rect(
        &mut pm,
        0.0,
        0.0,
        width as f64,
        height as f64,
        rgba(r, g, b, 255),
    );

    // Clutter lines (consume: h, s fixed, l fixed, w, then 4 coords each)
    for _ in 0..6 {
        let (r, g, b) = hsl(rand_int(&mut rng, 0, 360), 40, 60);
        let w = rand_int(&mut rng, 1, 2) as f64;
        let x1 = rng() * width as f64;
        let y1 = rng() * height as f64;
        let x2 = rng() * width as f64;
        let y2 = rng() * height as f64;
        draw_line(&mut pm, x1, y1, x2, y2, rgba(r, g, b, 128), w as f32);
    }

    let font = font();
    let slot = width as f64 / (length + 1) as f64;
    let mut text = String::new();
    for i in 0..length {
        // PRNG order per char: char pick, y-jitter, rotation, font size, color(h,s,l)
        let idx = (rng() * CHARSET.len() as f64).floor() as usize;
        let ch = CHARSET[idx.min(CHARSET.len() - 1)] as char;
        text.push(ch);
        let x = slot * (i + 1) as f64;
        let y = height as f64 / 2.0 + (rng() - 0.5) * 8.0;
        let rot = (rng() - 0.5) * 0.7;
        let size = rand_int(&mut rng, 32, 44) as f32;
        let (cr, cg, cb) = hsl(
            rand_int(&mut rng, 0, 360),
            rand_int(&mut rng, 40, 80),
            rand_int(&mut rng, 25, 50),
        );
        draw_glyph(&mut pm, font, ch, x, y, rot, size, rgba(cr, cg, cb, 255));
    }

    // Noise dots
    let dots = (width * height) as f64 * 0.03;
    let n = dots.floor() as i64;
    for _ in 0..n {
        let a = rng();
        let x = rng() * width as f64;
        let y = rng() * height as f64;
        fill_rect(
            &mut pm,
            x,
            y,
            1.0,
            1.0,
            rgba(0, 0, 0, (a * 0.18 * 255.0) as u8),
        );
    }

    TextScene {
        png: to_png(&pm),
        width,
        height,
        length,
        text,
    }
}

fn draw_line(
    pm: &mut Pixmap,
    x1: f64,
    y1: f64,
    x2: f64,
    y2: f64,
    color: tiny_skia::Color,
    width: f32,
) {
    let mut pb = tiny_skia::PathBuilder::new();
    pb.move_to(x1 as f32, y1 as f32);
    pb.line_to(x2 as f32, y2 as f32);
    if let Some(path) = pb.finish() {
        let mut paint = tiny_skia::Paint::default();
        paint.set_color(color);
        paint.anti_alias = true;
        let stroke = tiny_skia::Stroke {
            width,
            ..Default::default()
        };
        pm.stroke_path(
            &path,
            &paint,
            &stroke,
            tiny_skia::Transform::identity(),
            None,
        );
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_glyph(
    pm: &mut Pixmap,
    font: &Font,
    ch: char,
    x: f64,
    y: f64,
    rotation: f64,
    size: f32,
    color: tiny_skia::Color,
) {
    let (metrics, bitmap) = font.rasterize(ch, size);
    let gw = metrics.width as i32;
    let gh = metrics.height as i32;
    if gw == 0 || gh == 0 {
        return;
    }
    // Render glyph into its own pixmap, rotate, then composite centered at (x,y).
    let mut glyph = Pixmap::new(gw as u32, gh as u32).expect("glyph pixmap");
    let (cr, cg, cb) = (
        (color.red() * 255.0) as u8,
        (color.green() * 255.0) as u8,
        (color.blue() * 255.0) as u8,
    );
    for (i, cov) in bitmap.iter().enumerate() {
        if *cov == 0 {
            continue;
        }
        let px = (i % gw as usize) as u32;
        let py = (i / gw as usize) as u32;
        let idx = ((py * gw as u32 + px) * 4) as usize;
        let data = glyph.data_mut();
        data[idx] = cr;
        data[idx + 1] = cg;
        data[idx + 2] = cb;
        data[idx + 3] = *cov;
    }
    let cx = x as f32 - gw as f32 / 2.0;
    let cy = y as f32 - gh as f32 / 2.0 + metrics.height as f32 / 2.0;
    let transform =
        tiny_skia::Transform::from_rotate_at(rotation.to_degrees() as f32, x as f32, y as f32)
            .post_translate(cx, cy - metrics.height as f32 / 2.0);
    pm.draw_pixmap(
        0,
        0,
        glyph.as_ref(),
        &tiny_skia::PixmapPaint::default(),
        transform,
        None,
    );
    let _ = seed_to_int(""); // keep import used for parity note
}
