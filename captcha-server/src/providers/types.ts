import type { ProviderConfig } from "../types.js";

/** Result of verifying a token with a provider. */
export interface ProviderResult {
  success: boolean;
  /** Human-readable provider name. */
  provider: string;
  /** Error codes when success=false (provider-specific). */
  codes?: string[];
  /** Challenge type (argus only; providers are opaque). */
  challenge?: string;
  /** Risk score 0–100 if the provider exposes one. */
  risk?: number;
  /** Raw provider response (for debugging / audit; never logged with secrets). */
  raw?: unknown;
}

/** What the browser needs to render the widget for a provider. */
export interface WidgetSpec {
  provider: string;
  /** Public site key / app id for the client SDK. */
  siteKey?: string;
  /** The script URL the client should load (third-party), if any. */
  scriptUrl?: string;
  /** Whether the Argus SDK should render its own widget (self-hosted) vs 3rd-party. */
  selfHosted: boolean;
  /** Extra public options for the client (e.g. reCAPTCHA v3 action). */
  options?: Record<string, unknown>;
}

/**
 * A provider adapter. "argus" is the native provider (handled by the main
 * challenge/token flow); third-party providers only need verify() and widget().
 */
export interface Provider {
  name: string;
  /** What the client should load/render. */
  widget(config: ProviderConfig | undefined): WidgetSpec;
  /** Verify a token from the client. `remoteip` is forwarded when available. */
  verify(token: string, config: ProviderConfig | undefined, ctx: { remoteip?: string }): Promise<ProviderResult>;
}
