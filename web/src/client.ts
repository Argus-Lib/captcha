export interface ChallengeInitResponse {
  ok: true;
  type: "pow" | "slider" | "image" | "behavior";
  ticket: string;
  expiresAt: number;
  mode: "s" | "c";
  payload: Record<string, unknown>;
}

export interface AnswerSuccess {
  ok: true;
  token: string;
  expiresAt: number;
  challenge: string;
  risk: number;
}

export interface AnswerFailure {
  ok: false;
  error: { code: string; message: string; retryable?: boolean; attemptsLeft?: number };
  next?: { type: string; ticket: string; payload: Record<string, unknown>; expiresAt: number };
}

export type AnswerResponse = AnswerSuccess | AnswerFailure;

export interface TrailPoint {
  x: number;
  y: number;
  t: number;
}

export interface ClientInfo {
  id: string;
  ua?: string;
  dpr?: number;
}

/** The embedding site's origin, derived from document.referrer (browser-set). */
export function embedOrigin(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    return new URL(document.referrer).origin;
  } catch {
    return undefined;
  }
}

export class ArgusClient {
  constructor(private endpoint: string) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(new URL(path, this.endpoint), {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "omit",
      body: JSON.stringify(body),
    });
    return (await res.json()) as T;
  }

  init(args: {
    sitekey: string;
    type?: string;
    variant?: "grid" | "text";
    cdata?: string;
    clientId?: string;
  }): Promise<ChallengeInitResponse> {
    return this.post<ChallengeInitResponse>("/v1/challenge/init", {
      sitekey: args.sitekey,
      type: args.type ?? "auto",
      variant: args.variant,
      cdata: args.cdata,
      embedOrigin: embedOrigin(),
      client: { id: args.clientId },
    });
  }

  answer(args: {
    sitekey: string;
    type: string;
    ticket: string;
    answer: Record<string, unknown>;
    trail?: TrailPoint[];
    signals?: Record<string, unknown>;
    client?: ClientInfo;
    cdata?: string;
    /** ECIES-encrypted telemetry bundle (opaque "argus.tm.v1..." string). */
    telemetry?: string;
  }): Promise<AnswerResponse> {
    return this.post<AnswerResponse>("/v1/challenge/answer", {
      sitekey: args.sitekey,
      type: args.type,
      ticket: args.ticket,
      answer: args.answer,
      // Prefer encrypted telemetry; trail/signals fallback only when absent.
      telemetry: args.telemetry,
      trail: args.telemetry ? undefined : args.trail,
      signals: args.telemetry ? undefined : args.signals,
      client: args.client,
      cdata: args.cdata,
    });
  }
}

/** Stable anonymous client id persisted in localStorage. */
export function clientId(): string {
  const key = "argus_cid";
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^c_[A-Za-z0-9]+$/.test(existing)) return existing;
    const rand = crypto.getRandomValues(new Uint8Array(16));
    const id = `c_${Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return `c_${Math.random().toString(16).slice(2, 18)}`;
  }
}
