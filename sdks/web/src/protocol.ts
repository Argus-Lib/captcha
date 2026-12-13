/** postMessage protocol between the host page and the Argus widget iframe. */
export const PROTOCOL_VERSION = "1";

export interface HostInitMessage {
  source: "argus-host";
  version: string;
  type: "argus:init";
  payload: {
    sitekey: string;
    endpoint: string;
    cdata?: string;
    challenge?: "auto" | "pow" | "slider" | "image" | "behavior";
    theme?: "light" | "dark" | "auto";
    language?: "en" | "zh";
  };
}

export interface HostExecuteMessage {
  source: "argus-host";
  version: string;
  type: "argus:execute" | "argus:reset";
}

export interface WidgetReadyMessage {
  source: "argus-widget";
  version: string;
  type: "argus:ready";
  payload: { version: string };
}

export interface WidgetResultMessage {
  source: "argus-widget";
  version: string;
  type: "argus:result";
  payload: { token: string; expiresAt: number; challenge: string; risk: number };
}

export interface WidgetErrorMessage {
  source: "argus-widget";
  version: string;
  type: "argus:error";
  payload: { code: string; message: string };
}

export interface WidgetResizeMessage {
  source: "argus-widget";
  version: string;
  type: "argus:resize";
  payload: { height: number };
}

export type HostMessage = HostInitMessage | HostExecuteMessage;
export type WidgetMessage = WidgetReadyMessage | WidgetResultMessage | WidgetErrorMessage | WidgetResizeMessage;

export function isHostMessage(data: unknown): data is HostMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { source?: string }).source === "argus-host" &&
    typeof (data as { type?: string }).type === "string"
  );
}

export function isWidgetMessage(data: unknown): data is WidgetMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { source?: string }).source === "argus-widget" &&
    typeof (data as { type?: string }).type === "string"
  );
}
