import type { Provider, ProviderResult, WidgetSpec } from "./types.js";
import type { ProviderConfig } from "../types.js";

/** Parse `{"success":true,...}` style JSON from a provider. */
async function postForm(url: string, fields: Record<string, string>): Promise<unknown> {
  const body = new URLSearchParams(fields).toString();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  return res.json();
}

// ---------------- Cloudflare Turnstile ----------------
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
export const turnstile: Provider = {
  name: "turnstile",
  widget(cfg?: ProviderConfig): WidgetSpec {
    return {
      provider: "turnstile",
      siteKey: cfg?.siteKey,
      scriptUrl: "https://challenges.cloudflare.com/turnstile/v0/api.js",
      selfHosted: false,
    };
  },
  async verify(token, cfg, ctx): Promise<ProviderResult> {
    const secret = cfg?.secretKey ?? "";
    const base = (cfg?.host ?? "https://challenges.cloudflare.com").replace(/\/+$/, "");
    const verifyUrl = base.includes("/siteverify") ? base : base + "/turnstile/v0/siteverify";
    const j = (await postForm(verifyUrl, {
      secret,
      response: token,
      remoteip: ctx.remoteip ?? "",
    })) as { success: boolean; "error-codes"?: string[] };
    return { success: !!j.success, provider: "turnstile", codes: j["error-codes"], raw: j };
  },
};

// ---------------- Google reCAPTCHA v2 / v3 ----------------
// https://developers.google.com/recaptcha/docs/verify
export const recaptcha: Provider = {
  name: "recaptcha",
  widget(cfg?: ProviderConfig): WidgetSpec {
    return {
      provider: "recaptcha",
      siteKey: cfg?.siteKey,
      scriptUrl: "https://www.google.com/recaptcha/api.js",
      selfHosted: false,
      options: cfg?.options,
    };
  },
  async verify(token, cfg, ctx): Promise<ProviderResult> {
    const secret = cfg?.secretKey ?? "";
    const base = (cfg?.host ?? "https://www.google.com").replace(/\/+$/, "");
    const verifyUrl = base.includes("/siteverify") ? base : base + "/recaptcha/api/siteverify";
    const j = (await postForm(verifyUrl, {
      secret,
      response: token,
      remoteip: ctx.remoteip ?? "",
    })) as { success: boolean; score?: number; "error-codes"?: string[]; action?: string };
    const minScore = typeof cfg?.options?.minScore === "number" ? (cfg.options.minScore as number) : 0;
    const scoreOk = typeof j.score !== "number" || j.score >= minScore;
    const success = !!j.success && scoreOk;
    // Map reCAPTCHA score (1.0=human) to our risk (0=human): risk = (1-score)*100
    const risk = typeof j.score === "number" ? Math.round((1 - j.score) * 100) : undefined;
    return {
      success,
      provider: "recaptcha",
      codes: success ? undefined : [...(j["error-codes"] ?? []), ...(scoreOk ? [] : ["SCORE_TOO_LOW"])],
      risk,
      raw: j,
    };
  },
};

// ---------------- Tencent 防水墙 (TCaptcha) ----------------
// Server-side: DescribeCaptchaResult (TC3-HMAC-SHA256 signed). Requires AppId +
// AppSecretKey + SecretId + SecretKey in providerConfig.options.
export const tencent: Provider = {
  name: "tencent",
  widget(cfg?: ProviderConfig): WidgetSpec {
    return {
      provider: "tencent",
      siteKey: cfg?.siteKey, // Tencent AppId
      scriptUrl: "https://turing.captcha.qcloud.com/TCaptcha.js",
      selfHosted: false,
      options: cfg?.options,
    };
  },
  async verify(token, cfg): Promise<ProviderResult> {
    // token is expected to be "ticket:randstr" (the client concatenates them).
    const [ticket, randstr] = token.split(":");
    const o = cfg?.options ?? {};
    const appId = cfg?.siteKey ?? (o.appId as string | undefined) ?? "";
    const appSecretKey = (o.appSecretKey as string | undefined) ?? cfg?.secretKey ?? "";
    const secretId = (o.secretId as string | undefined) ?? "";
    const secretKey = (o.secretKey as string | undefined) ?? "";
    if (!ticket || !randstr || !appId || !appSecretKey) {
      return { success: false, provider: "tencent", codes: ["MISSING_CREDENTIALS"] };
    }
    // Prefer the prebuilt Tencent SDK if available; otherwise require the user to
    // wire the signed API call. We keep this adapter credential-driven and honest:
    // without SDK or SecretId/SecretKey we can't sign the TC3 request.
    try {
      // @ts-expect-error optional peer — Tencent SDK is not a hard dependency
      const mod = await import("tencentcloud-sdk-nodejs-captcha").catch(() => null as unknown);
      if (!mod) {
        return {
          success: false,
          provider: "tencent",
          codes: ["TENCENT_SDK_REQUIRED"],
          raw: { hint: "install tencentcloud-sdk-nodejs-captcha + set secretId/secretKey; or run in proxy mode" },
        };
      }
      const CaptchaClient = mod.captcha.v20190722.Client;
      const client = new CaptchaClient({ credential: { secretId, secretKey }, region: "", profile: {} });
      const r = await client.DescribeCaptchaResult({
        CaptchaType: 9,
        Ticket: ticket,
        UserIp: "",
        Randstr: randstr,
        CaptchaAppId: Number(appId),
        AppSecretKey: appSecretKey,
      });
      const okCode = (r?.CaptchaCode ?? r?.captchaCode) === 1;
      return { success: okCode, provider: "tencent", raw: r };
    } catch {
      return { success: false, provider: "tencent", codes: ["VERIFY_ERROR"] };
    }
  },
};

// ---------------- Aliyun / Douyin (extensible placeholders) ----------------
// These providers require signed API calls with vendor-specific SDKs. The
// adapters are wired the same way; until the vendor SDK + credentials are set,
// they return a clear "adapter not configured" result rather than a false pass.
function stubProvider(name: string, scriptUrl: string): Provider {
  return {
    name,
    widget(cfg?: ProviderConfig): WidgetSpec {
      return { provider: name, siteKey: cfg?.siteKey, scriptUrl, selfHosted: false, options: cfg?.options };
    },
    async verify(): Promise<ProviderResult> {
      return {
        success: false,
        provider: name,
        codes: [`${name.toUpperCase()}_ADAPTER_NOT_CONFIGURED`],
      };
    },
  };
}

export const aliyun = stubProvider("aliyun", "https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js");
export const douyin = stubProvider("douyin", "https://lf-c-flwb.bytetos.com/obj/rc-client-security/web/stable/1.0.0.29/bdms.js");
