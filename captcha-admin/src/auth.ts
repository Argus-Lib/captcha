/**
 * Admin auth: a single shared token (ARGUS_ADMIN_TOKEN), like the server's
 * admin API. The console stores it in an HTTP-only cookie after login; in
 * remote mode it is forwarded to the server's /admin/api/* as x-argus-admin.
 */
import { timingSafeEqual } from "node:crypto";

const COOKIE = "argus_admin";

export function tokenMatches(expected: string | undefined, provided: unknown): boolean {
  if (!expected || typeof provided !== "string" || provided.length === 0) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const adminCookie = {
  name: COOKIE,
  options: { httpOnly: true, sameSite: "strict" as const, path: "/", maxAge: 12 * 60 * 60 },
};
