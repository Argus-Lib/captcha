import { test, expect, type Page, type FrameLocator } from "@playwright/test";

/**
 * End-to-end: a human clicks "I'm human", solves whatever challenge appears,
 * receives a token, and submits the protected form which the SITE backend
 * verifies OFFLINE. Uses the /__test/solve hook (test mode only) to obtain the
 * correct answer so the test is deterministic.
 */

const ARGUS = process.env.ARGUS_PUBLIC_URL ?? "http://localhost:8788";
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
    body: JSON.stringify({ sitekey: "ark_live_demo", ticket, type }),
  });
  return res.json() as Promise<{ type: string; answer: Record<string, unknown> }>;
}

async function driveChallenge(page: Page, frame: FrameLocator, type: string, init: InitPayload): Promise<string> {
  const solved = await solveViaHook(init.ticket, type);
  if (type === "slider") {
    // Free-2D drag: grab the piece BODY centre, move so the body lands at
    // (targetX,targetY), then hold briefly (dwell) before releasing.
    const bg = await frame.locator(".argus-slider-bg").boundingBox();
    const piece = await frame.locator(".argus-slider-piece").boundingBox();
    if (!bg || !piece) throw new Error("slider not visible");
    const scale = bg.width / Number(init.payload.width);
    const pad = Number((init.payload as { piecePad?: number }).piecePad ?? 0) * scale;
    const bodySize = Number((init.payload as { pieceSize?: number }).pieceSize ?? 52) * scale;
    // body top-left in screen = piece.x + pad; grab body centre
    const startX = piece.x + pad + bodySize / 2;
    const startY = piece.y + pad + bodySize / 2;
    // target: body top-left at (targetX,targetY) → centre at + bodySize/2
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
    await frame.locator(".argus-input").fill(String(solved.answer.text));
    await frame.locator(".argus-btn").click();
  } else if (type === "image" && solved.answer.cells) {
    // Click each target CELL by index, then press Verify.
    const cells = solved.answer.cells as number[];
    for (const idx of cells) {
      await frame.locator(".argus-grid-cell").nth(idx).click();
      await page.waitForTimeout(80);
    }
    await frame.locator(".argus-actions .argus-btn").click();
  } else if (type === "image" && solved.answer.clicks) {
    const box = await frame.locator(".argus-image-img").boundingBox();
    if (!box) throw new Error("image not visible");
    const sc = box.width / Number(init.payload.width);
    for (const c of solved.answer.clicks as Array<{ x: number; y: number }>) {
      await frame.locator(".argus-image-img").click({ position: { x: c.x * sc, y: c.y * sc } });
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
          // The ticket now rides in the X-Argus-Ticket response header.
          const obj = (await r.json()) as Omit<InitPayload, "ticket">;
          init.push({ ...obj, ticket: r.headers()["x-argus-ticket"] ?? "" });
        } catch {
          /* ignore */
        }
      }
    });

    await page.goto(`${DEMO}/`, { waitUntil: "networkidle" });
    await page.click(`.tab[data-challenge="${challenge}"]`);
    // The "I'm human" checkbox is now on the HOST page (not in the iframe).
    await page.locator(".argus-host-check").click();
    const frame = page.frameLocator('iframe[title="Argus human verification"]');

    // wait for the matching challenge to be initialised
    await expect
      .poll(() => init.find((i) => i.type === challenge)?.ticket ?? "", { timeout: 15000 })
      .not.toBe("");
    const current = init.find((i) => i.type === challenge) as InitPayload;

    const token = await driveChallenge(page, frame, challenge, current);
    expect(token).not.toBe("");

    await page.fill("#msg", `hello from ${challenge}`);
    await page.click("#submit");
    await expect(page.locator("#result")).toContainText("Form accepted", { timeout: 5000 });
    await expect(page.locator("#result")).toContainText(`challenge=${challenge}`);
  });
}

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
