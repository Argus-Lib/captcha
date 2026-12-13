import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { mulberry32, randInt, seedToInt } from "./prng.js";

export interface SliderScene {
  backgroundPng: Buffer;
  piecePng: Buffer;
  width: number;
  height: number;
  /** Body size of the gap (px). */
  pieceSize: number;
  /** Margin around the piece body inside the piece image (for outward tabs). */
  piecePad: number;
  /** Full piece image dimension = pieceSize + 2*piecePad. */
  pieceDim: number;
  /** Secret answer: gap top-left x/y. Only stored in the encrypted ticket. */
  targetX: number;
  targetY: number;
}

export const TRACK_WIDTH = 340;
export const TRACK_HEIGHT = 170;
export const PIECE_SIZE = 52;
// Extra margin around the piece so outward-bulging jigsaw tabs have room.
export const PIECE_PAD = Math.round(PIECE_SIZE * 0.22);

interface Rgb {
  r: number;
  g: number;
  b: number;
}
const rgb = (c: Rgb) => `rgb(${c.r},${c.g},${c.b})`;
const randRgb = (rng: () => number): Rgb => ({
  r: randInt(rng, 0, 255),
  g: randInt(rng, 0, 255),
  b: randInt(rng, 0, 255),
});

interface PieceShape {
  tabs: { side: "top" | "right" | "bottom" | "left"; out: boolean; pos: number }[];
}

function randomPieceShape(rng: () => number): PieceShape {
  const sides = ["top", "right", "bottom", "left"] as const;
  const shuffled = [...sides].sort(() => rng() - 0.5).slice(0, 1 + randInt(rng, 0, 2));
  return {
    tabs: shuffled.map((side) => ({ side, out: rng() < 0.5, pos: 0.3 + rng() * 0.4 })),
  };
}

/**
 * Trace a jigsaw piece: rounded-square body with 1..3 semicircle tabs (each out
 * or in). The GAP and the PIECE use the same shape, so the piece overlays the gap
 * exactly. Coordinates occupy [ox, ox+size] × [oy, oy+size].
 */
function tracePiece(
  ctx: SKRSContext2D,
  ox: number,
  oy: number,
  size: number,
  shape: PieceShape,
): void {
  const r = Math.max(3, size * 0.12); // corner radius
  const knob = size * 0.16; // tab radius
  const span = 1 - (2 * knob) / size;
  const tabOf = (side: string) => shape.tabs.find((t) => t.side === side);
  const along = (side: string): number => {
    const t = tabOf(side);
    return t ? t.pos * span + knob / size : 0.5;
  };

  ctx.beginPath();
  ctx.moveTo(ox + r, oy);

  // TOP (left→right)
  {
    const t = tabOf("top");
    if (!t) {
      ctx.lineTo(ox + size - r, oy);
    } else {
      const x1 = ox + along("top") * size;
      ctx.lineTo(x1, oy);
      ctx.arc(x1 + knob, oy, knob, Math.PI, 0, !t.out);
      ctx.lineTo(ox + size - r, oy);
    }
  }
  ctx.arcTo(ox + size, oy, ox + size, oy + r, r);

  // RIGHT (top→bottom)
  {
    const t = tabOf("right");
    if (!t) {
      ctx.lineTo(ox + size, oy + size - r);
    } else {
      const y1 = oy + along("right") * size;
      ctx.lineTo(ox + size, y1);
      ctx.arc(ox + size, y1 + knob, knob, -Math.PI / 2, Math.PI / 2, !t.out);
      ctx.lineTo(ox + size, oy + size - r);
    }
  }
  ctx.arcTo(ox + size, oy + size, ox + size - r, oy + size, r);

  // BOTTOM (right→left)
  {
    const t = tabOf("bottom");
    if (!t) {
      ctx.lineTo(ox + r, oy + size);
    } else {
      const x1 = ox + size - along("bottom") * size;
      ctx.lineTo(x1, oy + size);
      ctx.arc(x1 - knob, oy + size, knob, 0, Math.PI, !t.out);
      ctx.lineTo(ox + r, oy + size);
    }
  }
  ctx.arcTo(ox, oy + size, ox, oy + size - r, r);

  // LEFT (bottom→top)
  {
    const t = tabOf("left");
    if (!t) {
      ctx.lineTo(ox, oy + r);
    } else {
      const y1 = oy + size - along("left") * size;
      ctx.lineTo(ox, y1);
      ctx.arc(ox, y1 - knob, knob, Math.PI / 2, -Math.PI / 2, !t.out);
      ctx.lineTo(ox, oy + r);
    }
  }
  ctx.arcTo(ox, oy, ox + r, oy, r);
  ctx.closePath();
}

interface Scene {
  c1: Rgb;
  c2: Rgb;
  shapes: { cx: number; cy: number; r: number }[];
  specks: { x: number; y: number; w: number; h: number; light: boolean; a: number }[];
  arcs: { cx: number; cy: number; r: number }[];
}

function buildScene(rng: () => number): Scene {
  const shapes = Array.from({ length: 4 + randInt(rng, 0, 3) }, () => ({
    cx: randInt(rng, 0, TRACK_WIDTH),
    cy: randInt(rng, 0, TRACK_HEIGHT),
    r: randInt(rng, 12, 48),
  }));
  const specks = Array.from({ length: 120 }, () => ({
    x: randInt(rng, 0, TRACK_WIDTH),
    y: randInt(rng, 0, TRACK_HEIGHT),
    w: 1 + randInt(rng, 0, 2),
    h: 1 + randInt(rng, 0, 2),
    light: randInt(rng, 0, 1) === 0,
    a: 0.03 + rng() * 0.06,
  }));
  const arcs = Array.from({ length: 2 }, () => ({
    cx: randInt(rng, 0, TRACK_WIDTH),
    cy: randInt(rng, 0, TRACK_HEIGHT),
    r: randInt(rng, 30, 80),
  }));
  return { c1: randRgb(rng), c2: randRgb(rng), shapes, specks, arcs };
}

function paintScene(ctx: SKRSContext2D, scene: Scene): void {
  const g = ctx.createLinearGradient(0, 0, TRACK_WIDTH, TRACK_HEIGHT);
  g.addColorStop(0, rgb(scene.c1));
  g.addColorStop(1, rgb(scene.c2));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, TRACK_WIDTH, TRACK_HEIGHT);

  ctx.fillStyle = "rgba(255,255,255,0.10)";
  for (const s of scene.shapes) {
    ctx.beginPath();
    ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Speckle noise — anti-CV (breaks "find darkest window" heuristics).
  for (const s of scene.specks) {
    ctx.fillStyle = s.light ? `rgba(255,255,255,${s.a})` : `rgba(0,0,0,${s.a})`;
    ctx.fillRect(s.x, s.y, s.w, s.h);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (const a of scene.arcs) {
    ctx.beginPath();
    ctx.arc(a.cx, a.cy, a.r, 0, Math.PI * 1.4);
    ctx.stroke();
  }
}

/**
 * Pure function of `seed`: same seed → same scene (and same targetX/Y/shape).
 * The gap is only pixels — no coordinate is encoded in any URL or payload.
 */
export function renderSlider(seedHex: string, width = TRACK_WIDTH, height = TRACK_HEIGHT): SliderScene {
  const rng = mulberry32(seedToInt(seedHex));

  // Keep the gap (and its padded sampling box) fully inside the background.
  const margin = PIECE_SIZE + PIECE_PAD + 2;
  const targetX = randInt(rng, margin, width - margin);
  const targetY = randInt(rng, margin, height - margin);

  const scene = buildScene(rng);
  const shape = randomPieceShape(rng);

  // --- Background: full scene, no gap marker yet ---
  const bgCanvas = createCanvas(width, height);
  const bgCtx = bgCanvas.getContext("2d");
  paintScene(bgCtx, scene);

  // --- Piece: copy the gap region's pixels (including the pad) so tabs sample
  // real background. Body at (PAD,PAD); clipped to the jigsaw outline. ---
  const pieceDim = PIECE_SIZE + PIECE_PAD * 2;
  const pieceCanvas = createCanvas(pieceDim, pieceDim);
  const pCtx = pieceCanvas.getContext("2d");
  pCtx.save();
  tracePiece(pCtx, PIECE_PAD, PIECE_PAD, PIECE_SIZE, shape);
  pCtx.clip();
  pCtx.drawImage(
    bgCanvas,
    targetX - PIECE_PAD,
    targetY - PIECE_PAD,
    pieceDim,
    pieceDim,
    0,
    0,
    pieceDim,
    pieceDim,
  );
  pCtx.restore();
  tracePiece(pCtx, PIECE_PAD, PIECE_PAD, PIECE_SIZE, shape);
  pCtx.strokeStyle = "rgba(0,0,0,0.35)";
  pCtx.lineWidth = 1.5;
  pCtx.stroke();

  // --- Gap marker: light tint + white outline (NOT a dark block, which CV
  // attacks trivially locate). Pixels only. ---
  tracePiece(bgCtx, targetX, targetY, PIECE_SIZE, shape);
  bgCtx.fillStyle = "rgba(0,0,0,0.12)";
  bgCtx.fill();
  bgCtx.strokeStyle = "rgba(255,255,255,0.55)";
  bgCtx.lineWidth = 1.5;
  bgCtx.stroke();

  return {
    backgroundPng: bgCanvas.toBuffer("image/png"),
    piecePng: pieceCanvas.toBuffer("image/png"),
    width,
    height,
    pieceSize: PIECE_SIZE,
    piecePad: PIECE_PAD,
    pieceDim,
    targetX,
    targetY,
  };
}
