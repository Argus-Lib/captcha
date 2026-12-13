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
  /** Coefficient of variation of per-segment speed (0 = perfectly uniform). */
  speedCv: number;
  /** Coefficient of variation of inter-event intervals (0 = perfectly regular). */
  timingCv: number;
  /** Fraction of direction reversals in y (human drags wobble vertically). */
  yReversals: number;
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

const EMPTY_FEATURES: TrailFeatures = {
  sampleCount: 0, durationMs: 0, dtVariance: 0, reversals: 0,
  straightnessResidual: 0, startJitter: 0, speedCv: 0, timingCv: 0, yReversals: 0,
};

function cv(arr: number[]): number {
  if (arr.length === 0) return 0;
  const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
  if (mean <= 0) return 0;
  const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length;
  return Math.sqrt(variance) / mean;
}

export function extractTrailFeatures(trail: TrailPoint[]): TrailFeatures {
  const n = trail.length;
  if (n < 2) return { ...EMPTY_FEATURES, sampleCount: n };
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

  // Per-segment speed (over MOVING points only — exclude the stationary dwell
  // tail, whose zero-velocity samples would otherwise mask a scripted constant-
  // velocity drag by inflating the speed variance).
  const speeds: number[] = [];
  const moveDts: number[] = [];
  for (let i = 1; i < n; i++) {
    const dx = (trail[i] as TrailPoint).x - (trail[i - 1] as TrailPoint).x;
    const dy = (trail[i] as TrailPoint).y - (trail[i - 1] as TrailPoint).y;
    const dt = (trail[i] as TrailPoint).t - (trail[i - 1] as TrailPoint).t;
    if (dt > 0 && (dx !== 0 || dy !== 0)) {
      speeds.push(Math.hypot(dx, dy) / dt);
      moveDts.push(dt);
    }
  }
  const speedCv = cv(speeds);
  const timingCv = cv(moveDts);

  // y-direction reversals (human drags wobble vertically, machine lines don't).
  let yReversals = 0;
  let lastYDir = 0;
  for (let i = 1; i < n; i++) {
    const dy = (trail[i] as TrailPoint).y - (trail[i - 1] as TrailPoint).y;
    const dir = Math.sign(dy);
    if (dir !== 0) {
      if (lastYDir !== 0 && dir !== lastYDir) yReversals++;
      lastYDir = dir;
    }
  }

  return {
    sampleCount: n,
    durationMs,
    dtVariance,
    reversals,
    straightnessResidual: maxResidual,
    startJitter,
    speedCv,
    timingCv,
    yReversals,
  };
}

export interface HardReject {
  rejected: boolean;
  reason?: string;
}

/**
 * Hard machine tells that bypass scoring (spec/challenges/slider.md).
 *
 * These are the decisive anti-automation gates: a script that "solves" the
 * position correctly but drives it with a uniform-speed, perfectly-straight,
 * perfectly-regular line is rejected here regardless of other scores.
 */
export function hardRejectTrail(f: TrailFeatures): HardReject {
  if (f.sampleCount < 5) return { rejected: true, reason: "too_few_samples" };
  if (f.durationMs < 200) return { rejected: true, reason: "too_fast" };
  if (f.durationMs > 120000) return { rejected: true, reason: "too_slow" };
  // Perfectly uniform speed (CV ~ 0) = scripted, constant-velocity drag.
  if (f.sampleCount >= 8 && f.speedCv < 0.08) return { rejected: true, reason: "uniform_speed" };
  // Perfectly regular timing (CV ~ 0) = synthetic event spacing.
  if (f.sampleCount >= 8 && f.speedCv > 0 && f.timingCv < 0.05) return { rejected: true, reason: "uniform_timing" };
  // Dead-straight long drag with zero vertical wobble = machine line.
  if (f.straightnessResidual < 0.6 && f.yReversals === 0 && f.sampleCount >= 12) {
    return { rejected: true, reason: "perfectly_straight" };
  }
  return { rejected: false };
}
