import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackend } from "../src/backend.js";

let dir: string;
let dbPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "argus-admin-"));
  dbPath = join(dir, "argus.sqlite");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("captcha-admin local backend", () => {
  it("creates, lists, updates, rotates and deletes against the shared DB", async () => {
    const backend = await createBackend({ ARGUS_CONFIG_DB: dbPath });
    expect(backend.mode).toBe("local");

    const { siteKey, siteSecret } = await backend.create({
      integration: {
        siteSecret: "",
        kid: "k_default",
        tokenMode: "signed",
        allowedOrigins: ["https://app.example"],
        accessibleIps: [],
        challenges: ["pow"],
        disabled: false,
      },
      provider: { kind: "turnstile", appId: "pk", appSecret: "sk" },
    });
    expect(siteKey.startsWith("ark_live_")).toBe(true);
    expect(siteSecret.startsWith("ars_live_")).toBe(true);

    const list = await backend.list();
    expect(list).toHaveLength(1);
    // masked read
    expect(list[0]?.integration.siteSecret.startsWith("••")).toBe(true);
    expect(list[0]?.provider.kind).toBe("turnstile");

    // update origins (provider omitted keeps it)
    await backend.update(siteKey, {
      integration: {
        siteSecret: "",
        kid: "k_default",
        tokenMode: "signed",
        allowedOrigins: ["https://new.example"],
        accessibleIps: [],
        challenges: ["pow"],
        disabled: false,
      },
    });
    const after = await backend.get(siteKey);
    expect(after?.integration.allowedOrigins).toEqual(["https://new.example"]);
    expect(after?.provider.kind).toBe("turnstile");

    // rotate
    const rot = await backend.update(siteKey, {}, { rotateSecret: true });
    expect(rot.siteSecret?.startsWith("ars_live_")).toBe(true);

    // delete
    expect(await backend.remove(siteKey)).toBe(true);
    expect(await backend.list()).toHaveLength(0);
    backend.close();
  });

  it("remote mode requires a token", async () => {
    await expect(createBackend({ ARGUS_ADMIN_API: "http://x" })).rejects.toThrow(
      /ARGUS_ADMIN_TOKEN/,
    );
  });

  it("throws without a DB path or API", async () => {
    await expect(createBackend({})).rejects.toThrow(/ARGUS_CONFIG_DB|ARGUS_ADMIN_API/);
  });
});
