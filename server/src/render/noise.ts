import { randInt } from "./prng.js";

// biome-ignore lint/suspicious/noExplicitAny: node-canvas context
type Ctx = any;

/** Draw procedural background (gradient + blobs + noise). */
export function drawBackground(ctx: Ctx, w: number, h: number, rng: () => number): void {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  const hue = randInt(rng, 180, 280);
  grad.addColorStop(0, hsl(hue, 40, 55));
  grad.addColorStop(1, hsl((hue + 40) % 360, 45, 40));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const blobs = randInt(rng, 6, 12);
  for (let i = 0; i < blobs; i++) {
    const cx = rng() * w;
    const cy = rng() * h;
    const r = randInt(rng, 10, 50);
    ctx.beginPath();
    ctx.fillStyle = hsl(randInt(rng, 0, 360), randInt(rng, 30, 60), randInt(rng, 35, 60), 0.35);
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // polygons
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.fillStyle = hsl(randInt(rng, 0, 360), randInt(rng, 25, 55), randInt(rng, 30, 60), 0.25);
    const cx = rng() * w;
    const cy = rng() * h;
    const sides = randInt(rng, 3, 6);
    const rad = randInt(rng, 15, 40);
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2 + rng();
      const x = cx + Math.cos(ang) * rad;
      const y = cy + Math.sin(ang) * rad;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
  drawNoise(ctx, w, h, rng, 0.06);
}

export function drawNoise(ctx: Ctx, w: number, h: number, rng: () => number, alpha = 0.08): void {
  const count = Math.floor(w * h * 0.04);
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const v = randInt(rng, 0, 255);
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    ctx.fillRect(x, y, 1, 1);
  }
}

export function hsl(h: number, s: number, l: number, a = 1): string {
  return `hsla(${h},${s}%,${l}%,${a})`;
}

/** Jigsaw (zig-zag) piece path inset at (x,y) size (size). */
export function jigsawPath(ctx: Ctx, x: number, y: number, size: number): void {
  const s = size;
  const t = s * 0.28; // tab depth
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + s * 0.4, y);
  // top tab
  ctx.quadraticCurveTo(x + s * 0.5, y - t, x + s * 0.6, y);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x + s, y + s * 0.4);
  // right tab
  ctx.quadraticCurveTo(x + s + t, y + s * 0.5, x + s, y + s * 0.6);
  ctx.lineTo(x + s, y + s);
  ctx.lineTo(x + s * 0.6, y + s);
  // bottom indentation
  ctx.quadraticCurveTo(x + s * 0.5, y + s + t * 0.6, x + s * 0.4, y + s);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x, y + s * 0.6);
  // left indentation
  ctx.quadraticCurveTo(x - t * 0.6, y + s * 0.5, x, y + s * 0.4);
  ctx.closePath();
}
