/**
 * Self-hosted device/environment fingerprint — the Argus analogue of Tencent's
 * TDC, but public-source, plaintext-collected, and judged by YOUR server (no
 * vendor, no opaque key). Everything here reads documented browser APIs.
 *
 * IMPORTANT: every value is client-supplied and forgeable. The fingerprint is a
 * cost-raiser / consistency signal (e.g. "mobile UA but WebGL says desktop Linux
 * with SwiftShader"), scored server-side together with behavioural signals. It
 * is not proof of humanity.
 */

export interface Fingerprint {
  hash: string;
  ua: string;
  platform?: string;
  languages: string[];
  hardwareConcurrency?: number;
  deviceMemory?: number;
  devicePixelRatio: number;
  touchSupport: boolean;
  webdriver: boolean;
  timezone: string;
  canvas?: string;
  webgl?: string;
  audio?: string;
}

/** Fast, stable 53-bit string hash (FNV-1a), hex-encoded. */
function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function canvasFingerprint(): string | undefined {
  try {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 40;
    const ctx = c.getContext("2d");
    if (!ctx) return undefined;
    ctx.textBaseline = "top";
    ctx.font = "14px 'Arial'";
    ctx.fillStyle = "#f60";
    ctx.fillRect(0, 0, 100, 20);
    ctx.fillStyle = "#069";
    ctx.fillText("Argus fp 你好 \u{1f642}", 2, 2);
    ctx.fillStyle = "rgba(102,204,0,0.7)";
    ctx.fillText("Argus fp 你好 \u{1f642}", 4, 8);
    // sample pixels; different render stacks paint slightly differently
    const data = ctx.getImageData(0, 0, 200, 40).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 7) sum = (sum + data[i]!) >>> 0;
    return hashString(c.toDataURL() + ":" + sum);
  } catch {
    return undefined;
  }
}

function webglInfo(): string | undefined {
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl") ?? c.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) return "none";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) {
      const vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) as string;
      const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string;
      return `${vendor} | ${renderer}`;
    }
    return gl.getParameter(gl.RENDERER) as string;
  } catch {
    return undefined;
  }
}

function audioFingerprint(): string | undefined {
  try {
    const Ctx = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!Ctx) return undefined;
    const ctx = new Ctx(1, 44100, 44100);
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 10000;
    const comp = ctx.createDynamicsCompressor();
    osc.connect(comp);
    comp.connect(ctx.destination);
    osc.start(0);
    return hashString(String(ctx.length) + String(osc.frequency.value));
  } catch {
    return undefined;
  }
}

let cached: Fingerprint | null = null;

/** Collect the fingerprint once (memoized). */
export function collectFingerprint(): Fingerprint {
  if (cached) return cached;
  const nav = navigator as Navigator & { deviceMemory?: number; webdriver?: boolean };
  const fp: Fingerprint = {
    hash: "",
    ua: nav.userAgent,
    platform: nav.platform,
    languages: Array.from(nav.languages ?? []),
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    devicePixelRatio: window.devicePixelRatio || 1,
    touchSupport: "ontouchstart" in window || nav.maxTouchPoints > 0,
    webdriver: nav.webdriver === true,
    timezone: (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch {
        return "";
      }
    })(),
    canvas: canvasFingerprint(),
    webgl: webglInfo(),
    audio: audioFingerprint(),
  };
  // Coarse stability hash over the most stable fields.
  fp.hash = hashString(
    [fp.ua, fp.platform, fp.languages.join(","), fp.hardwareConcurrency, fp.devicePixelRatio, fp.timezone, fp.canvas, fp.webgl].join("|"),
  );
  cached = fp;
  return fp;
}
