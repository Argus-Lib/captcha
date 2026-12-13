import { createCanvas } from "@napi-rs/canvas";
import { mulberry32, pick, randInt, seedToInt, shuffle } from "./prng.js";
import { hsl } from "./noise.js";

// biome-ignore lint/suspicious/noExplicitAny: node-canvas context
type Ctx = any;

export type Shape =
  | "star"
  | "triangle"
  | "circle"
  | "square"
  | "cross"
  | "diamond"
  | "heart"
  | "arrow";

export const SHAPES: Shape[] = ["star", "triangle", "circle", "square", "cross", "diamond", "heart", "arrow"];
const SHAPE_LABEL: Record<Shape, string> = {
  star: "stars",
  triangle: "triangles",
  circle: "circles",
  square: "squares",
  cross: "crosses",
  diamond: "diamonds",
  heart: "hearts",
  arrow: "arrows",
};

export interface GridScene {
  png: Buffer;
  width: number;
  height: number;
  rows: number;
  cols: number;
  prompt: string;
  targetCount: number;
  /** Secret: target cell indices [row*cols+col]. */
  targetCells: number[];
  targetShape: Shape;
}

function pathShape(ctx: Ctx, shape: Shape, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  switch (shape) {
    case "circle": {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "square": {
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      break;
    }
    case "triangle": {
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy + r);
      ctx.lineTo(cx - r, cy + r);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "diamond": {
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "star": {
      const spikes = 5;
      const outer = r;
      const inner = r * 0.45;
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? outer : inner;
        const ang = (Math.PI / spikes) * i - Math.PI / 2;
        const x = cx + Math.cos(ang) * rad;
        const y = cy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "cross": {
      const w = r * 0.4;
      ctx.fillRect(cx - w, cy - r, w * 2, r * 2);
      ctx.fillRect(cx - r, cy - w, r * 2, w * 2);
      break;
    }
    case "heart": {
      const k = r * 0.9;
      ctx.moveTo(cx, cy + k * 0.6);
      ctx.bezierCurveTo(cx + k, cy - k * 0.4, cx + k * 0.4, cy - k, cx, cy - k * 0.3);
      ctx.bezierCurveTo(cx - k * 0.4, cy - k, cx - k, cy - k * 0.4, cx, cy + k * 0.6);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "arrow": {
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx + r * 0.4, cy);
      ctx.lineTo(cx + r * 0.4, cy + r);
      ctx.lineTo(cx - r * 0.4, cy + r);
      ctx.lineTo(cx - r * 0.4, cy);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
      break;
    }
  }
}

export function renderGrid(seedHex: string, targetCount = 3, width = 300, rows = 4, cols = 4): GridScene {
  const rng = mulberry32(seedToInt(seedHex));
  const height = width;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = hsl(randInt(rng, 0, 360), 20, 92);
  ctx.fillRect(0, 0, width, height);

  const cellW = width / cols;
  const cellH = height / rows;
  const total = rows * cols;

  const targetShape = pick(rng, SHAPES);
  const indices = shuffle(
    rng,
    Array.from({ length: total }, (_, i) => i),
  );
  const targetCells = indices.slice(0, targetCount).sort((a, b) => a - b);

  for (let i = 0; i < total; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const cx = c * cellW + cellW / 2 + (rng() - 0.5) * 8;
    const cy = r * cellH + cellH / 2 + (rng() - 0.5) * 8;
    const shape = targetCells.includes(i) ? targetShape : pick(rng, SHAPES.filter((s) => s !== targetShape));
    const size = cellW * 0.3 * (0.85 + rng() * 0.3);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((rng() - 0.5) * 0.6);
    ctx.translate(-cx, -cy);
    ctx.fillStyle = hsl(randInt(rng, 0, 360), randInt(rng, 50, 85), randInt(rng, 35, 60));
    pathShape(ctx, shape, cx, cy, size);
    ctx.restore();
  }

  // faint grid + noise
  ctx.strokeStyle = "rgba(0,0,0,0.08)";
  ctx.lineWidth = 1;
  for (let c = 1; c < cols; c++) {
    ctx.beginPath();
    ctx.moveTo(c * cellW, 0);
    ctx.lineTo(c * cellW, height);
    ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * cellH);
    ctx.lineTo(width, r * cellH);
    ctx.stroke();
  }

  return {
    png: canvas.toBuffer("image/png"),
    width,
    height,
    rows,
    cols,
    prompt: `Click all the ${SHAPE_LABEL[targetShape]}`,
    targetCount,
    targetCells,
    targetShape,
  };
}

// ----------------- Text variant -----------------

const CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface TextScene {
  png: Buffer;
  width: number;
  height: number;
  length: number;
  /** Secret. */
  text: string;
}

export function renderText(seedHex: string, length = 5, width = 240, height = 90): TextScene {
  const rng = mulberry32(seedToInt(seedHex));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = hsl(randInt(rng, 0, 360), 15, 90);
  ctx.fillRect(0, 0, width, height);

  // clutter lines
  for (let i = 0; i < 6; i++) {
    ctx.strokeStyle = hsl(randInt(rng, 0, 360), 40, 60, 0.5);
    ctx.lineWidth = randInt(rng, 1, 2);
    ctx.beginPath();
    ctx.moveTo(rng() * width, rng() * height);
    ctx.lineTo(rng() * width, rng() * height);
    ctx.stroke();
  }

  let text = "";
  const slot = width / (length + 1);
  for (let i = 0; i < length; i++) {
    const ch = CHARSET[Math.floor(rng() * CHARSET.length)] as string;
    text += ch;
    const x = slot * (i + 1);
    const y = height / 2 + (rng() - 0.5) * 8;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((rng() - 0.5) * 0.7);
    ctx.font = `bold ${randInt(rng, 32, 44)}px sans-serif`;
    ctx.fillStyle = hsl(randInt(rng, 0, 360), randInt(rng, 40, 80), randInt(rng, 25, 50));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }

  // noise dots
  for (let i = 0; i < Math.floor(width * height * 0.03); i++) {
    ctx.fillStyle = `rgba(0,0,0,${rng() * 0.18})`;
    ctx.fillRect(rng() * width, rng() * height, 1, 1);
  }

  return { png: canvas.toBuffer("image/png"), width, height, length, text };
}
