//! Slider puzzle renderer (mirrors node render/slider-scene.ts renderSlider).
//! Answer (targetX/targetY) is the FIRST two PRNG outputs — before the scene and
//! the (JS-sort) piece shape — so it matches TS exactly given the same seed.
use argus_captcha::prng::rand_int;
use tiny_skia::{Color, Paint, PathBuilder, Pixmap, Transform};

use super::{fill_rect, rgba, to_png};

pub const TRACK_WIDTH: i64 = 340;
pub const TRACK_HEIGHT: i64 = 170;
pub const PIECE_SIZE: i64 = 52;
pub const PIECE_PAD: i64 = 11; // round(52 * 0.22)

pub struct SliderScene {
    pub background_png: Vec<u8>,
    pub piece_png: Vec<u8>,
    pub width: i64,
    pub height: i64,
    pub piece_size: i64,
    pub piece_pad: i64,
    pub piece_dim: i64,
    pub target_x: i64,
    pub target_y: i64,
}

fn rand_rgb(rng: &mut impl FnMut() -> f64) -> (u8, u8, u8) {
    (
        rand_int(rng, 0, 255) as u8,
        rand_int(rng, 0, 255) as u8,
        rand_int(rng, 0, 255) as u8,
    )
}

pub fn render_slider(seed_hex: &str) -> SliderScene {
    let width = TRACK_WIDTH;
    let height = TRACK_HEIGHT;
    let mut rng = super::rng_for(seed_hex);

    // ANSWER: first two rng calls (margin = 52+11+2 = 65).
    let margin = PIECE_SIZE + PIECE_PAD + 2;
    let target_x = rand_int(&mut rng, margin, width - margin);
    let target_y = rand_int(&mut rng, margin, height - margin);

    // Scene (consume rng in the same order as buildScene):
    let shape_count = 4 + rand_int(&mut rng, 0, 3);
    let shapes: Vec<(i64, i64, i64)> = (0..shape_count)
        .map(|_| {
            let cx = rand_int(&mut rng, 0, width);
            let cy = rand_int(&mut rng, 0, height);
            let r = rand_int(&mut rng, 12, 48);
            (cx, cy, r)
        })
        .collect();
    struct Speck {
        x: i64,
        y: i64,
        w: i64,
        h: i64,
        light: bool,
        a: f64,
    }
    let specks: Vec<Speck> = (0..120)
        .map(|_| {
            let x = rand_int(&mut rng, 0, width);
            let y = rand_int(&mut rng, 0, height);
            let w = 1 + rand_int(&mut rng, 0, 2);
            let h = 1 + rand_int(&mut rng, 0, 2);
            let light = rand_int(&mut rng, 0, 1) == 0;
            let a = 0.03 + rng() * 0.06;
            Speck {
                x,
                y,
                w,
                h,
                light,
                a,
            }
        })
        .collect();
    let arcs: Vec<(i64, i64, i64)> = (0..2)
        .map(|_| {
            let cx = rand_int(&mut rng, 0, width);
            let cy = rand_int(&mut rng, 0, height);
            let r = rand_int(&mut rng, 30, 80);
            (cx, cy, r)
        })
        .collect();
    let c1 = rand_rgb(&mut rng);
    let c2 = rand_rgb(&mut rng);
    // NOTE: randomPieceShape consumes rng via JS Array.sort (engine-defined). We
    // don't reproduce it — the answer is already computed above — so the shape
    // is drawn as a plain rounded square; a gap/piece still matches each other.

    let mut bg = Pixmap::new(width as u32, height as u32).expect("bg pixmap");
    // gradient-ish fill: two bands approximating the linear gradient
    for y in 0..height {
        let t = y as f64 / height as f64;
        let r = (c1.0 as f64 * (1.0 - t) + c2.0 as f64 * t) as u8;
        let g = (c1.1 as f64 * (1.0 - t) + c2.1 as f64 * t) as u8;
        let b = (c1.2 as f64 * (1.0 - t) + c2.2 as f64 * t) as u8;
        fill_rect(
            &mut bg,
            0.0,
            y as f64,
            width as f64,
            1.0,
            rgba(r, g, b, 255),
        );
    }
    for (cx, cy, r) in &shapes {
        let mut pb = PathBuilder::new();
        pb.push_circle(*cx as f32, *cy as f32, *r as f32);
        fill_path(&mut bg, pb, rgba(255, 255, 255, 26));
    }
    for s in &specks {
        let col = if s.light {
            rgba(255, 255, 255, (s.a * 255.0) as u8)
        } else {
            rgba(0, 0, 0, (s.a * 255.0) as u8)
        };
        fill_rect(&mut bg, s.x as f64, s.y as f64, s.w as f64, s.h as f64, col);
    }
    for (cx, cy, r) in &arcs {
        let mut pb = PathBuilder::new();
        pb.push_circle(*cx as f32, *cy as f32, *r as f32);
        fill_path(&mut bg, pb, rgba(255, 255, 255, 8));
    }

    // Piece: crop the gap region into a piece-sized pixmap, then outline it.
    let piece_dim = PIECE_SIZE + PIECE_PAD * 2;
    let mut piece = Pixmap::new(piece_dim as u32, piece_dim as u32).expect("piece pixmap");
    let sx = (target_x - PIECE_PAD).max(0) as u32;
    let sy = (target_y - PIECE_PAD).max(0) as u32;
    piece.draw_pixmap(
        0,
        0,
        bg.as_ref(),
        &tiny_skia::PixmapPaint::default(),
        Transform::from_translate(-(sx as f32), -(sy as f32)),
        None,
    );
    // outline
    if let Some(rect) =
        tiny_skia::Rect::from_xywh(0.0, 0.0, piece_dim as f32 - 1.0, piece_dim as f32 - 1.0)
    {
        let mut paint = Paint::default();
        paint.set_color(rgba(0, 0, 0, 90));
        paint.anti_alias = true;
        let stroke = tiny_skia::Stroke {
            width: 1.5,
            ..Default::default()
        };
        let mut pb = PathBuilder::new();
        pb.push_rect(rect);
        if let Some(path) = pb.finish() {
            piece.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
        }
    }

    // Gap marker on the background: dark tint + light outline.
    if let Some(rect) = tiny_skia::Rect::from_xywh(
        target_x as f32,
        target_y as f32,
        PIECE_SIZE as f32,
        PIECE_SIZE as f32,
    ) {
        let mut pb = PathBuilder::new();
        pb.push_rect(rect);
        if let Some(path) = pb.finish() {
            let mut fill = Paint::default();
            fill.set_color(rgba(0, 0, 0, 30));
            bg.fill_path(
                &path,
                &fill,
                tiny_skia::FillRule::Winding,
                Transform::identity(),
                None,
            );
            let mut stroke_paint = Paint::default();
            stroke_paint.set_color(rgba(255, 255, 255, 140));
            stroke_paint.anti_alias = true;
            let stroke = tiny_skia::Stroke {
                width: 1.5,
                ..Default::default()
            };
            bg.stroke_path(&path, &stroke_paint, &stroke, Transform::identity(), None);
        }
    }

    SliderScene {
        background_png: to_png(&bg),
        piece_png: to_png(&piece),
        width,
        height,
        piece_size: PIECE_SIZE,
        piece_pad: PIECE_PAD,
        piece_dim,
        target_x,
        target_y,
    }
}

fn fill_path(pm: &mut Pixmap, pb: PathBuilder, color: Color) {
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
