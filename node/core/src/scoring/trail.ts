export interface TrailPoint {
  x: number;
  y: number;
  t: number;
}

export interface TrailFeatures {
  sampleCount: number;
  durationMs: number;
  dtVariance: number;
  reversals: number;
  straightnessResidual: number;
  startJitter: number;
}

/** Normalize a raw trail (drop non-finite, sort by t). */
export function normalizeTrail(trail: TrailPoint[] | undefined, max = 128): TrailPoint[] {
  if (!Array.isArray(trail)) return [];
  const clean = trail
    .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t)
    .slice(0, max);
  return clean;
}

export function extractTrailFeatures(trail: TrailPoint[]): TrailFeatures {
  const n = trail.length;
  if (n < 2) {
    return { sampleCount: n, durationMs: 0, dtVariance: 0, reversals: 0, straightnessResidual: 0, startJitter: 0 };
  }
  const durationMs = (trail[n - 1] as TrailPoint).t - (trail[0] as TrailPoint).t;
  const dts: number[] = [];
  for (let i = 1; i < n; i++) dts.push((trail[i] as TrailPoint).t - (trail[i - 1] as TrailPoint).t);
  const mean = dts.reduce((a, b) => a + b, 0) / dts.length;
  const dtVariance = dts.reduce((a, b) => a + (b - mean) ** 2, 0) / dts.length;

  // direction reversals along x
  let reversals = 0;
  let lastDir = 0;
  for (let i = 1; i < n; i++) {
    const dx = (trail[i] as TrailPoint).x - (trail[i - 1] as TrailPoint).x;
    const dir = Math.sign(dx);
    if (dir !== 0) {
      if (lastDir !== 0 && dir !== lastDir) reversals++;
      lastDir = dir;
    }
  }

  // straightness: max perpendicular distance to line from first to last
  const p0 = trail[0] as TrailPoint;
  const p1 = trail[n - 1] as TrailPoint;
  const vx = p1.x - p0.x;
  const vy = p1.y - p0.y;
  const len = Math.hypot(vx, vy) || 1;
  let maxResidual = 0;
  for (const p of trail) {
    const residual = Math.abs(vy * (p.x - p0.x) - vx * (p.y - p0.y)) / len;
    if (residual > maxResidual) maxResidual = residual;
  }

  // start jitter: magnitude of movement among the first few points
  const k = Math.min(4, n);
  let startJitter = 0;
  for (let i = 1; i < k; i++) {
    startJitter += Math.hypot((trail[i] as TrailPoint).x - (trail[i - 1] as TrailPoint).x, (trail[i] as TrailPoint).y - (trail[i - 1] as TrailPoint).y);
  }

  return { sampleCount: n, durationMs, dtVariance, reversals, straightnessResidual: maxResidual, startJitter };
}

export interface HardReject {
  rejected: boolean;
  reason?: string;
}

/** Hard machine tells that bypass scoring (spec/challenges/slider.md). */
export function hardRejectTrail(f: TrailFeatures): HardReject {
  if (f.sampleCount < 5) return { rejected: true, reason: "too_few_samples" };
  if (f.durationMs < 200) return { rejected: true, reason: "too_fast" };
  if (f.durationMs > 120000) return { rejected: true, reason: "too_slow" };
  return { rejected: false };
}
