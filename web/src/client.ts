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

  private async post<T>(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ body: T; res: Response }> {
    const res = await fetch(new URL(path, this.endpoint), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { body: (await res.json()) as T, res };
  }

  async init(args: {
    sitekey: string;
    type?: string;
    variant?: "grid" | "text";
    cdata?: string;
    clientId?: string;
    /** Explicit embedding-site origin (overrides document.referrer). */
    embedOrigin?: string;
  }): Promise<ChallengeInitResponse> {
    const { body, res } = await this.post<Omit<ChallengeInitResponse, "ticket">>(
      "/v1/challenge/init",
      {
        sitekey: args.sitekey,
        type: args.type ?? "auto",
        variant: args.variant,
        cdata: args.cdata,
        embedOrigin: args.embedOrigin ?? embedOrigin(),
        client: { id: args.clientId },
      },
    );
    // The server hands the ticket in a response header so integrators never
    // handle it in the body. Capture it transparently for the answer call.
    const ticket = res.headers.get("X-Argus-Ticket") ?? "";
    return { ...body, ticket } as ChallengeInitResponse;
  }

  /** Session init: confirm the client token, learn the provider + widget config. */
  async initSession(
    sessionId: string,
    clientToken: string,
  ): Promise<{
    provider: string;
    status: string;
    widget: Record<string, unknown>;
    expiresAt: number;
  }> {
    const url = new URL(`/v1/session/${encodeURIComponent(sessionId)}`, this.endpoint);
    url.searchParams.set("ct", clientToken);
    const res = await fetch(url);
    return (await res.json()) as {
      provider: string;
      status: string;
      widget: Record<string, unknown>;
      expiresAt: number;
    };
  }

  /** Session complete: submit the solved token; marks the session completed. */
  async completeSession(
    sessionId: string,
    clientToken: string,
    token: string,
  ): Promise<{ success: boolean; codes?: string[] }> {
    const { body } = await this.post<{ success: boolean; codes?: string[] }>(
      `/v1/session/${encodeURIComponent(sessionId)}/complete`,
      { clientToken, token },
    );
    return body;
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
    // Ticket rides in the X-Argus-Ticket header, not the body.
    return this.post<AnswerResponse>(
      "/v1/challenge/answer",
      {
        sitekey: args.sitekey,
        type: args.type,
        answer: args.answer,
        // Prefer encrypted telemetry; trail/signals fallback only when absent.
        telemetry: args.telemetry,
        trail: args.telemetry ? undefined : args.trail,
        signals: args.telemetry ? undefined : args.signals,
        client: args.client,
        cdata: args.cdata,
      },
      { "X-Argus-Ticket": args.ticket },
    ).then((r) => r.body);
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
