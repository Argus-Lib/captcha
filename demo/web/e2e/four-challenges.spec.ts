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
    const bg = await frame.locator(".argus-slider-bg").boundingBox();
    const handle = await frame.locator(".argus-slider-handle").boundingBox();
    if (!bg || !handle) throw new Error("slider not visible");
    const scale = bg.width / Number(init.payload.width);
    const startX = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    const targetX = startX + (Number(solved.answer.x) - 4) * scale;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let x = startX; x <= targetX; x += 3) {
      await page.mouse.move(x, y + Math.sin(x) * 1.5);
      await page.waitForTimeout(20);
    }
    await page.mouse.up();
  } else if (type === "image" && solved.answer.text) {
    await frame.locator(".argus-input").fill(String(solved.answer.text));
    await frame.locator(".argus-btn").click();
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
          init.push((await r.json()) as InitPayload);
        } catch {
          /* ignore */
        }
      }
    });

    await page.goto(`${DEMO}/`, { waitUntil: "networkidle" });
    await page.click(`.tab[data-challenge="${challenge}"]`);
    const frame = page.frameLocator('iframe[title="Argus human verification"]');
    await frame.locator(".argus-checkbox").click();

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
  const resp = await page.request.post(`${DEMO}/api/submit`, { data: { message: "no token" } });
  expect(resp.status()).toBe(400);
});

test("rejects a tampered token", async ({ page }) => {
  await page.goto(`${DEMO}/`, { waitUntil: "networkidle" });
  const resp = await page.request.post(`${DEMO}/api/submit`, {
    data: { token: "argus.v1.eyJ2IjoxfQ.AAAA" },
  });
  expect(resp.status()).toBe(403);
});
