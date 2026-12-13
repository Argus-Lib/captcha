import type { TrailPoint } from "./client.js";

/** Samples pointer/touch motion relative to an element; caps at 128 points. */
export class TrailSampler {
  private points: TrailPoint[] = [];
  private started = 0;
  private maxPoints = 128;
  private started_at = 0;
  private lastT = 0;

  reset(): void {
    this.points = [];
    this.started = 0;
    this.started_at = 0;
    this.lastT = 0;
  }

  start(): void {
    this.started = 1;
    this.started_at = performance.now();
  }

  /** Record an absolute screen/client point. */
  record(clientX: number, clientY: number, rect: DOMRect): void {
    if (!this.started) this.start();
    if (this.points.length >= this.maxPoints) return;
    const t = Math.round(performance.now() - this.started_at);
    this.points.push({ x: Math.round(clientX - rect.left), y: Math.round(clientY - rect.top), t });
    this.lastT = t;
  }

  points_(): TrailPoint[] {
    return this.points.slice();
  }

  durationMs(): number {
    return this.lastT;
  }

  sampleCount(): number {
    return this.points.length;
  }
}

export interface Signals {
  visibilityChanges: number;
  focusEvents: number;
  keyEvents: number;
  durationMs: number;
  firstInteractionMs: number;
  pointerType: string;
  devicePixelRatio: number;
  touchSupport: boolean;
  ua: string;
}

/** Collects coarse page-level signals used by the behavioral scorer. */
export class SignalCollector {
  private visibilityChanges = 0;
  private focusEvents = 0;
  private keyEvents = 0;
  private firstInteractionMs = 0;
  private firstMark = 0;
  private mountedAt = performance.now();
  private pointerType = "mouse";

  constructor() {
    this.mountedAt = performance.now();
    document.addEventListener("visibilitychange", this.onVis);
    window.addEventListener("focus", this.onFocus);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("pointerdown", this.onPointer);
  }

  private markFirst(): void {
    if (this.firstMark === 0) {
      this.firstMark = performance.now();
      this.firstInteractionMs = Math.round(this.firstMark - this.mountedAt);
    }
  }
  private onVis = () => {
    this.visibilityChanges++;
  };
  private onFocus = () => {
    this.focusEvents++;
  };
  private onBlur = () => {
    // count blur as activity boundary only
  };
  private onKey = () => {
    this.keyEvents++;
    this.markFirst();
  };
  private onPointer = (e: PointerEvent) => {
    this.pointerType = e.pointerType || "mouse";
    this.markFirst();
  };

  collect(extra?: { durationMs?: number }): Signals {
    if (this.firstMark === 0) this.firstInteractionMs = 999999;
    return {
      visibilityChanges: this.visibilityChanges,
      focusEvents: this.focusEvents,
      keyEvents: this.keyEvents,
      durationMs: extra?.durationMs ?? Math.round(performance.now() - this.mountedAt),
      firstInteractionMs: this.firstInteractionMs,
      pointerType: this.pointerType,
      devicePixelRatio: window.devicePixelRatio || 1,
      touchSupport: "ontouchstart" in window || navigator.maxTouchPoints > 0,
      ua: navigator.userAgent,
    };
  }

  dispose(): void {
    document.removeEventListener("visibilitychange", this.onVis);
    window.removeEventListener("focus", this.onFocus);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("pointerdown", this.onPointer);
  }
}
