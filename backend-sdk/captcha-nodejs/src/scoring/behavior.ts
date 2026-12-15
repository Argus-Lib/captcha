import { extractTrailFeatures, hardRejectTrail, normalizeTrail, type TrailPoint } from "./trail.js";

export interface BehaviorSignals {
  visibilityChanges?: number;
  focusEvents?: number;
  keyEvents?: number;
  durationMs?: number;
  firstInteractionMs?: number;
  pointerType?: string;
  devicePixelRatio?: number;
  touchSupport?: boolean;
  ua?: string;
}

export interface BehaviorInput {
  trail?: TrailPoint[];
  signals?: BehaviorSignals;
}

export interface BehaviorScore {
  score: number; // 0..100, higher = more human
  reasons: string[];
  hardRejected: boolean;
}

export interface BehaviorScorer {
  score(input: BehaviorInput): BehaviorScore;
}

/** First-interaction bucket score. */
function firstInteractionScore(ms: number | undefined): number {
  if (ms === undefined) return 0;
  if (ms >= 150 && ms <= 5000) return 15;
  if (ms < 150) return 2;
  if (ms <= 15000) return 8;
  return 3;
}

/** Basic device coherence: mobile UA must claim touch; desktop shouldn't claim mobile metrics. */
function deviceCoherence(s: BehaviorSignals): number {
  const ua = s.ua ?? "";
  const mobileUa = /Mobile|Android|iPhone|iPad/i.test(ua);
  if (mobileUa && s.touchSupport === false) return 0;
  if (!mobileUa && s.touchSupport === true) return 3;
  if (s.devicePixelRatio !== undefined && s.devicePixelRatio <= 0) return 0;
  return 10;
}

/**
 * Self-hosted device-fingerprint consistency scoring. Each inconsistency
 * contributes risk points (higher = more bot-like). This is the Argus analogue
 * of a vendor device-fingerprint — computed by YOUR server from the (encrypted)
 * fingerprint the client reports. Values are client-supplied and forgeable, so
 * this is a cost-raiser / tell-detector, not proof of humanity.
 *
 * Returns { risk: 0..100, reasons: string[] }.
 */
export function fingerprintRisk(fp: Record<string, unknown> | undefined): { risk: number; reasons: string[] } {
  if (!fp) return { risk: 0, reasons: [] };
  const reasons: string[] = [];
  let risk = 0;
  const str = (k: string) => (typeof fp[k] === "string" ? (fp[k] as string) : "");
  const ua = str("ua");
  const webgl = str("webgl").toLowerCase();
  const platform = str("platform").toLowerCase();
  const mobileUa = /Mobile|Android|iPhone|iPad/i.test(ua);

  if (fp.webdriver === true) {
    risk += 40;
    reasons.push("fp_webdriver");
  }
  // Headless software renderers.
  if (/swiftshader|llvmpipe|software|mesa offscreen/.test(webgl)) {
    risk += 30;
    reasons.push("fp_software_webgl");
  }
  if (webgl === "none") {
    risk += 12;
    reasons.push("fp_no_webgl");
  }
  // Environment contradictions.
  if (mobileUa && platform && /win32|win64|macintel|linux x86/i.test(platform)) {
    risk += 20;
    reasons.push("fp_ua_platform_mismatch");
  }
  if (mobileUa && fp.touchSupport === false) {
    risk += 20;
    reasons.push("fp_mobile_no_touch");
  }
  if (typeof fp.hardwareConcurrency === "number" && fp.hardwareConcurrency === 0) {
    risk += 10;
    reasons.push("fp_no_cores");
  }
  if (Array.isArray(fp.languages) && fp.languages.length === 0) {
    risk += 8;
    reasons.push("fp_no_languages");
  }
  if (!ua) {
    risk += 8;
    reasons.push("fp_no_ua");
  }
  return { risk: Math.max(0, Math.min(100, risk)), reasons };
}

export class RuleBasedScorer implements BehaviorScorer {
  score(input: BehaviorInput): BehaviorScore {
    const reasons: string[] = [];
    const trail = normalizeTrail(input.trail);
    const f = extractTrailFeatures(trail);
    const s = input.signals ?? {};

    const hard = hardRejectTrail(f);
    if (hard.rejected) {
      return { score: 0, reasons: [hard.reason ?? "hard_reject"], hardRejected: true };
    }

    let score = 0;

    // first interaction delay (15)
    const fi = firstInteractionScore(s.firstInteractionMs);
    score += fi;
    if (fi < 15) reasons.push("first_interaction_odd");

    // pointer move count (20)
    if (f.sampleCount >= 8) score += 20;
    else if (f.sampleCount >= 5) {
      score += 10;
      reasons.push("few_pointer_moves");
    }

    // path non-linearity (15)
    if (f.straightnessResidual > 1.5) score += 15;
    else if (f.straightnessResidual > 0.3) score += 8;
    else reasons.push("path_too_straight");

    // dt variance (10)
    if (f.dtVariance > 1) score += 10;
    else reasons.push("dt_uniform");

    // duration (10)
    if (f.durationMs >= 300 && f.durationMs <= 8000) score += 10;
    else if (f.durationMs > 8000) score += 5;
    else reasons.push("duration_odd");

    // reversals (10)
    if (f.reversals <= 3) score += 10;
    else if (f.reversals <= 8) score += 5;
    else reasons.push("too_many_reversals");

    // visibility (5)
    if ((s.visibilityChanges ?? 0) <= 2) score += 5;

    // device coherence (10)
    const dc = deviceCoherence(s);
    score += dc;
    if (dc < 10) reasons.push("device_incoherent");

    // key events (5)
    if ((s.keyEvents ?? 0) > 0) score += 5;

    return { score: Math.min(100, score), reasons, hardRejected: false };
  }
}

export const defaultBehaviorScorer: BehaviorScorer = new RuleBasedScorer();

export type BehaviorDecision = "pass" | "escalate_pow" | "escalate_slider";
export function decisionForScore(score: number): BehaviorDecision {
  if (score >= 70) return "pass";
  if (score >= 40) return "escalate_pow";
  return "escalate_slider";
}
