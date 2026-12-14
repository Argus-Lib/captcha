//! Image grid renderer (mirrors node render/icon-grid-scene.ts renderGrid).
//! Answer (targetCells/targetShape) derives from the PRNG in the same order;
//! shapes are drawn with tiny-skia.
use argus_captcha::prng::{rand_int, seed_to_int};
use tiny_skia::{Color, Paint, PathBuilder, Pixmap, Transform};

use super::{fill_rect, hsl, rgba, to_png};

pub const SHAPES: [&str; 8] = [
    "star", "triangle", "circle", "square", "cross", "diamond", "heart", "arrow",
];

fn label(shape: &str) -> &'static str {
    match shape {
        "star" => "stars",
        "triangle" => "triangles",
        "circle" => "circles",
        "square" => "squares",
        "cross" => "crosses",
        "diamond" => "diamonds",
        "heart" => "hearts",
        _ => "arrows",
    }
}

pub struct GridScene {
    pub png: Vec<u8>,
    pub width: i64,
    pub height: i64,
    pub rows: i64,
    pub cols: i64,
    pub prompt: String,
    pub target_count: i64,
    pub target_cells: Vec<i64>,
    pub target_shape: String,
}

fn shuffle(rng: &mut impl FnMut() -> f64, n: usize) -> Vec<i64> {
    let mut a: Vec<i64> = (0..n as i64).collect();
    for i in (1..n).rev() {
        let j = (rng() * (i + 1) as f64).floor() as usize;
        a.swap(i, j.min(i));
    }
    a
}

fn pick_excluding(rng: &mut impl FnMut() -> f64, target: &str) -> &'static str {
    let choices: Vec<&'static str> = SHAPES.iter().copied().filter(|s| *s != target).collect();
    let i = (rng() * choices.len() as f64).floor() as usize;
    choices[i.min(choices.len() - 1)]
}

pub fn render_grid(seed_hex: &str, target_count: i64) -> GridScene {
    let width: i64 = 300;
    let height = width;
    let rows: i64 = 4;
    let cols: i64 = 4;
    let mut rng = super::rng_for(seed_hex);
    let mut pm = Pixmap::new(width as u32, height as u32).expect("pixmap");

    // bg color (consumes 1 rng)
    let (br, bg, bb) = hsl(rand_int(&mut rng, 0, 360), 20, 92);
    fill_rect(
        &mut pm,
        0.0,
        0.0,
        width as f64,
        height as f64,
        rgba(br, bg, bb, 255),
    );

    let cell_w = width as f64 / cols as f64;
    let cell_h = height as f64 / rows as f64;
    let total = (rows * cols) as usize;

    // target shape (1 rng)
    let ti = (rng() * SHAPES.len() as f64).floor() as usize;
    let target_shape = SHAPES[ti.min(SHAPES.len() - 1)].to_string();
    // shuffle (0 rng — Fisher-Yates j uses rng each i from total-1..1 → total-1 rng calls)
    let indices = shuffle(&mut rng, total);
    let mut target_cells: Vec<i64> = indices[..target_count.min(total as i64) as usize].to_vec();
    target_cells.sort_unstable();

    for i in 0..total {
        let r = (i as i64) / cols;
        let c = (i as i64) % cols;
        // PRNG order: cx-jitter, cy-jitter, [shape pick if non-target], size, rotate, h, s, l
        let cx = c as f64 * cell_w + cell_w / 2.0 + (rng() - 0.5) * 8.0;
        let cy = r as f64 * cell_h + cell_h / 2.0 + (rng() - 0.5) * 8.0;
        let is_target = target_cells.contains(&(i as i64));
        let shape: &str = if is_target {
            &target_shape
        } else {
            pick_excluding(&mut rng, &target_shape)
        };
        let size = cell_w * 0.3 * (0.85 + rng() * 0.3);
        let rot = (rng() - 0.5) * 0.6;
        let (cr, cg, cb) = hsl(
            rand_int(&mut rng, 0, 360),
            rand_int(&mut rng, 50, 85),
            rand_int(&mut rng, 35, 60),
        );
        draw_shape(&mut pm, shape, cx, cy, size, rot, rgba(cr, cg, cb, 255));
    }

    // faint grid lines
    for c in 1..cols {
        fill_rect(
            &mut pm,
            c as f64 * cell_w - 0.5,
            0.0,
            1.0,
            height as f64,
            rgba(0, 0, 0, 20),
        );
    }
    for r in 1..rows {
        fill_rect(
            &mut pm,
            0.0,
            r as f64 * cell_h - 0.5,
            width as f64,
            1.0,
            rgba(0, 0, 0, 20),
        );
    }

    GridScene {
        png: to_png(&pm),
        width,
        height,
        rows,
        cols,
        prompt: format!("Click all the {}", label(&target_shape)),
        target_count,
        target_cells,
        target_shape,
    }
}

fn fill_path(pm: &mut Pixmap, pb: PathBuilder, color: Color, transform: Transform) {
    if let Some(path) = pb.finish() {
        let mut paint = Paint::default();
        paint.set_color(color);
        paint.anti_alias = true;
        pm.fill_path(&path, &paint, tiny_skia::FillRule::Winding, transform, None);
    }
}

fn draw_shape(pm: &mut Pixmap, shape: &str, cx: f64, cy: f64, r: f64, rot: f64, color: Color) {
    let t = Transform::from_rotate_at(rot.to_degrees() as f32, cx as f32, cy as f32);
    match shape {
        "circle" => {
            let mut pb = PathBuilder::new();
            pb.push_circle(cx as f32, cy as f32, r as f32);
            fill_path(pm, pb, color, t);
        }
        "square" => {
            if let Some(rect) = tiny_skia::Rect::from_xywh(
                (cx - r) as f32,
                (cy - r) as f32,
                (r * 2.0) as f32,
                (r * 2.0) as f32,
            ) {
                let mut pb = PathBuilder::new();
                pb.push_rect(rect);
                fill_path(pm, pb, color, t);
            }
        }
        "triangle" => {
            let mut pb = PathBuilder::new();
            pb.move_to(cx as f32, (cy - r) as f32);
            pb.line_to((cx + r) as f32, (cy + r) as f32);
            pb.line_to((cx - r) as f32, (cy + r) as f32);
            pb.close();
            fill_path(pm, pb, color, t);
        }
        "diamond" => {
            let mut pb = PathBuilder::new();
            pb.move_to(cx as f32, (cy - r) as f32);
            pb.line_to((cx + r) as f32, cy as f32);
            pb.line_to(cx as f32, (cy + r) as f32);
            pb.line_to((cx - r) as f32, cy as f32);
            pb.close();
            fill_path(pm, pb, color, t);
        }
        "star" => {
            let spikes = 5.0;
            let outer = r;
            let inner = r * 0.45;
            let mut pb = PathBuilder::new();
            for i in 0..10 {
                let rad = if i % 2 == 0 { outer } else { inner };
                let ang = (std::f64::consts::PI / spikes) * i as f64 - std::f64::consts::PI / 2.0;
                let x = cx + ang.cos() * rad;
                let y = cy + ang.sin() * rad;
                if i == 0 {
                    pb.move_to(x as f32, y as f32);
                } else {
                    pb.line_to(x as f32, y as f32);
                }
            }
            pb.close();
            fill_path(pm, pb, color, t);
        }
        "cross" => {
            let w = r * 0.4;
            for (x, y, rw, rh) in [
                (cx - w, cy - r, w * 2.0, r * 2.0),
                (cx - r, cy - w, r * 2.0, w * 2.0),
            ] {
                if let Some(rect) =
                    tiny_skia::Rect::from_xywh(x as f32, y as f32, rw as f32, rh as f32)
                {
                    let mut pb = PathBuilder::new();
                    pb.push_rect(rect);
                    fill_path(pm, pb, color, t);
                }
            }
        }
        "heart" => {
            let k = r * 0.9;
            let mut pb = PathBuilder::new();
            pb.move_to(cx as f32, (cy + k * 0.6) as f32);
            pb.cubic_to(
                (cx + k) as f32,
                (cy - k * 0.4) as f32,
                (cx + k * 0.4) as f32,
                (cy - k) as f32,
                cx as f32,
                (cy - k * 0.3) as f32,
            );
            pb.cubic_to(
                (cx - k * 0.4) as f32,
                (cy - k) as f32,
                (cx - k) as f32,
                (cy - k * 0.4) as f32,
                cx as f32,
                (cy + k * 0.6) as f32,
            );
            pb.close();
            fill_path(pm, pb, color, t);
        }
        _ => {
            // arrow
            let mut pb = PathBuilder::new();
            pb.move_to(cx as f32, (cy - r) as f32);
            pb.line_to((cx + r) as f32, cy as f32);
            pb.line_to((cx + r * 0.4) as f32, cy as f32);
            pb.line_to((cx + r * 0.4) as f32, (cy + r) as f32);
            pb.line_to((cx - r * 0.4) as f32, (cy + r) as f32);
            pb.line_to((cx - r * 0.4) as f32, cy as f32);
            pb.line_to((cx - r) as f32, cy as f32);
            pb.close();
            fill_path(pm, pb, color, t);
        }
    }
    let _ = seed_to_int("");
}
