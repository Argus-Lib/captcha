import { test, expect, type Page } from "@playwright/test";

/**
 * End-to-end: a human clicks "I'm human" in the inline SDK widget, solves
 * whatever challenge appears, receives a token, and submits the protected form
 * which the SITE backend verifies OFFLINE. Uses the /__test/solve hook (test
 * mode only) to obtain the correct answer so the test is deterministic.
 */

const ARGUS = process.env.ARGUS_PUBLIC_URL ?? "http://localhost:8780";
const DEMO = process.env.DEMO_URL ?? "http://localhost:5174";

interface InitPayload {
  ticket: string;
  type: string;
  payload: Record<string, unknown>;
}

async function solveViaHook(ticket: string, type: string) {
  const res = await fetch(`${ARGUS}/__test/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sitekey: process.env.ARGUS_SITEKEY ?? "ark_live_demo", ticket, type }),
  });
  return res.json() as Promise<{ type: string; answer: Record<string, unknown> }>;
}

async function driveChallenge(page: Page, type: string, init: InitPayload): Promise<string> {
  const solved = await solveViaHook(init.ticket, type);
  if (type === "slider") {
    // Free-2D drag: grab the piece BODY centre, move so the body lands at
    // (targetX,targetY), then hold briefly (dwell) before releasing.
    const bg = await page.locator(".argus-slider-bg").boundingBox();
    const piece = await page.locator(".argus-slider-piece").boundingBox();
    if (!bg || !piece) throw new Error("slider not visible");
    const scale = bg.width / Number(init.payload.width);
    const pad = Number((init.payload as { piecePad?: number }).piecePad ?? 0) * scale;
    const bodySize = Number((init.payload as { pieceSize?: number }).pieceSize ?? 52) * scale;
    const startX = piece.x + pad + bodySize / 2;
    const startY = piece.y + pad + bodySize / 2;
    const tx = bg.x + Number(solved.answer.x) * scale + bodySize / 2;
    const ty = bg.y + Number(solved.answer.y) * scale + bodySize / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      await page.mouse.move(
        startX + (tx - startX) * f + Math.sin(i) * 1.5,
        startY + (ty - startY) * f + Math.cos(i) * 1.5,
      );
      await page.waitForTimeout(18);
    }
    await page.waitForTimeout(450); // dwell
    await page.mouse.up();
  } else if (type === "image" && solved.answer.text) {
    await page.locator(".argus-input").fill(String(solved.answer.text));
    await page.locator(".argus-btn").click();
  } else if (type === "image" && solved.answer.cells) {
    // Click each target CELL by index, then press Verify.
    const cells = solved.answer.cells as number[];
    for (const idx of cells) {
      await page.locator(".argus-grid-cell").nth(idx).click();
      await page.waitForTimeout(80);
    }
    await page.locator(".argus-actions .argus-btn").click();
  } else if (type === "image" && solved.answer.clicks) {
    const box = await page.locator(".argus-image-img").boundingBox();
    if (!box) throw new Error("image not visible");
    const sc = box.width / Number(init.payload.width);
    for (const c of solved.answer.clicks as Array<{ x: number; y: number }>) {
      await page.locator(".argus-image-img").click({ position: { x: c.x * sc, y: c.y * sc } });
      await page.waitForTimeout(100);
    }
  }
  // pow and behavior solve themselves inside the widget; just wait for the token.
  const cap = page.locator("#cap");
  await expect(cap).not.toHaveValue("", { timeout: 15000 });
  return cap.inputValue();
}

for (const challenge of ["pow", "slider", "image"]) {
  test(`protected form passes with ${challenge} challenge`, async ({ page }) => {
    const init: InitPayload[] = [];
    page.on("response", async (r) => {
      if (r.url().endsWith("/v1/challenge/init")) {
        try {
          // The ticket rides in the X-Argus-Ticket response header.
          const obj = (await r.json()) as Omit<InitPayload, "ticket">;
          init.push({ ...obj, ticket: r.headers()["x-argus-ticket"] ?? "" });
        } catch {
          /* ignore */
        }
      }
    });

    await page.goto(`${DEMO}/?challenge=${challenge}`, { waitUntil: "networkidle" });
    // Inline widget: the "I'm human" checkbox is rendered in this page.
    await page.locator(".argus-checkbox").click();

    // wait for the matching challenge to be initialised
    await expect
      .poll(() => init.find((i) => i.type === challenge)?.ticket ?? "", { timeout: 15000 })
      .not.toBe("");
    const current = init.find((i) => i.type === challenge) as InitPayload;

    // Visible challenges open in a centered modal dialog over the page.
    await expect(page.locator(".argus-popup-overlay")).toBeVisible();
    await expect(page.locator(".argus-popup")).toBeVisible();

    const token = await driveChallenge(page, challenge, current);
    expect(token).not.toBe("");

    await page.fill("#msg", `hello from ${challenge}`);
    await page.click("#submit");
    await expect(page.locator("#result")).toContainText("Form accepted", { timeout: 5000 });
    await expect(page.locator("#result")).toContainText(`challenge=${challenge}`);
    // The modal closes once the challenge passes.
    await expect(page.locator(".argus-popup-overlay")).toHaveCount(0);
  });
}

test("closing the challenge popup returns to the idle checkbox", async ({ page }) => {
  await page.goto(`${DEMO}/?challenge=slider`, { waitUntil: "networkidle" });
  await page.locator(".argus-checkbox").click();
  await expect(page.locator(".argus-popup")).toBeVisible({ timeout: 15000 });
  await page.locator(".argus-popup-close").click();
  await expect(page.locator(".argus-popup-overlay")).toHaveCount(0);
  await expect(page.locator(".argus-checkbox")).toBeEnabled();
  // Escape also dismisses the modal.
  await page.locator(".argus-checkbox").click();
  await expect(page.locator(".argus-popup")).toBeVisible({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".argus-popup-overlay")).toHaveCount(0);
});

test("rejects submission with no token", async ({ page }) => {
  await page.goto(`${DEMO}/`, { waitUntil: "networkidle" });
  // Missing token → middleware blocks with 403 (captcha_required).
  const resp = await page.request.post(`${DEMO}/api/submit`, { data: { message: "no token" } });
  expect(resp.status()).toBe(403);
});

test("rejects a tampered token", async ({ page }) => {
  await page.goto(`${DEMO}/`, { waitUntil: "networkidle" });
  const resp = await page.request.post(`${DEMO}/api/submit`, {
    data: { token: "argus.v1.eyJ2IjoxfQ.AAAA" },
  });
  expect(resp.status()).toBe(403);
});
