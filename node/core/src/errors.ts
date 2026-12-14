/** Error codes (mirror spec/errors.md). */

export type ServiceErrorCode =
  | "ARGUS_INVALID_REQUEST"
  | "ARGUS_UNKNOWN_SITEKEY"
  | "ARGUS_SITE_DISABLED"
  | "ARGUS_ORIGIN_NOT_ALLOWED"
  | "ARGUS_IP_NOT_ALLOWED"
  | "ARGUS_CHALLENGE_TYPE_NOT_ALLOWED"
  | "ARGUS_CHALLENGE_INVALID"
  | "ARGUS_CHALLENGE_EXPIRED"
  | "ARGUS_ANSWER_FORMAT"
  | "ARGUS_ANSWER_INCORRECT"
  | "ARGUS_RISK_TOO_HIGH"
  | "ARGUS_TOO_MANY_FAILURES"
  | "ARGUS_RATE_LIMITED"
  | "ARGUS_ASSET_INVALID"
  | "ARGUS_CENTRAL_REQUIRED"
  | "ARGUS_INTERNAL";

export type TokenErrorCode =
  | "TOKEN_MALFORMED"
  | "TOKEN_BAD_SIGNATURE"
  | "TOKEN_UNKNOWN_KID"
  | "TOKEN_EXPIRED"
  | "TOKEN_NOT_YET_VALID"
  | "TOKEN_WRONG_SITEKEY"
  | "TOKEN_CDATA_MISMATCH"
  | "TOKEN_CLIENT_MISMATCH"
  | "TOKEN_REPLAYED"
  | "TOKEN_REPLAY_STORE_ERROR";

/** Thrown by service-side helpers (challenge/ticket layer). */
export class ArgusError extends Error {
  readonly code: ServiceErrorCode;
  readonly retryable: boolean;
  readonly httpStatus: number;
  constructor(code: ServiceErrorCode, httpStatus: number, retryable = false, message?: string) {
    super(message ?? code);
    this.name = "ArgusError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

/** Token verification always returns a value; never throws for ordinary failures. */
export type VerifyResult =
  | { valid: true; code?: undefined; claims: import("./types.js").TokenClaims }
  | { valid: false; code: TokenErrorCode; claims?: undefined };
