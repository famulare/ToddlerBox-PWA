import { test, expect } from "@playwright/test";

const math = (page) => page.locator(".math-app");
const card = (page) => math(page).locator(".math-question");
const panels = (page) => math(page).locator(".math-panel");
const next = (page) => page.getByRole("button", { name: "Next question" });
const mode = (page) => page.getByRole("button", { name: /Change mode/ });

test("Math reveals by card, keeps ten-frames, and regroups arithmetic", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/");
  await page.evaluate(() => {
    Math.random = () => 0.999999;
  });
  await page.locator("#math").click();
  await expect(card(page)).toHaveText("?");
  await expect(math(page).locator(".math-ten-frame")).toHaveCount(10);
  await expect(math(page).locator(".math-object")).toHaveCount(100);
  const frame = math(page).locator(".math-ten-frame").first();
  await frame.click();
  await expect(card(page)).toHaveText("?");
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100");
  await expect(math(page).locator(".math-object")).toHaveCount(100);

  await page.evaluate(() => {
    Math.random = () => 0;
  });
  await next(page).click();
  await expect(card(page)).toHaveText("?");
  await expect(math(page).locator(".math-ten-frame")).toHaveCount(1);
  await expect(math(page).locator(".math-object")).toHaveCount(0);
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("0");
  await next(page).click();
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("1");

  await page.evaluate(() => {
    Math.random = () => 0.999999;
  });
  await mode(page).click();
  await expect(card(page)).toHaveText("100 + 0 = ?");
  await expect(panels(page)).toHaveCount(3);
  await expect(panels(page).last()).toHaveText("?");
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100 + 0 = 100");
  await expect(panels(page).last().locator(".math-ten-frame")).toHaveCount(10);
  const area = await panels(page).last().boundingBox();
  const figures = await panels(page)
    .last()
    .locator(".math-frames")
    .boundingBox();
  expect(figures.width).toBeLessThan(area.width);
  expect(figures.height).toBeLessThan(area.height);

  await mode(page).click();
  await expect(card(page)).toHaveText("100 − 100 = ?");
  await expect(math(page).locator(".math-removed")).toHaveCount(0);
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100 − 100 = 0");
  await expect(math(page).locator(".math-removed")).toHaveCount(100);
  await expect(panels(page).last().locator(".math-ten-frame")).toHaveCount(1);
  await expect(panels(page).last().locator(".math-object")).toHaveCount(0);
  await mode(page).click();
  await expect(mode(page)).toHaveAccessibleName("Numbers. Change mode");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(math(page)).toHaveCount(0);
  await expect(page.locator("#launcher")).toBeVisible();
});

test("Every Math mode speaks the revealed answer offline and replays visible numerals", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.evaluate(() => {
    Math.random = () => 0.999999;
    window.mathAudio = { fetched: [], started: 0, stopped: 0, live: new Set() };
    const fetch = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (typeof url === "string" && url.startsWith("/math/audio/"))
        window.mathAudio.fetched.push(url);
      return fetch(url, options);
    };
    const prototype = AudioBufferSourceNode.prototype;
    const { start, stop } = prototype;
    prototype.start = function (...args) {
      const audio = window.mathAudio;
      audio.started++;
      audio.live.add(this);
      this.addEventListener("ended", () => audio.live.delete(this), { once: true });
      return start.apply(this, args);
    };
    prototype.stop = function (...args) {
      window.mathAudio.stopped++;
      return stop.apply(this, args);
    };
  });
  await page.locator("#math").click();
  await expect
    .poll(() =>
      math(page)
        .locator(".math-object")
        .first()
        .evaluate((image) => image.naturalWidth),
    )
    .toBe(512);
  expect(await page.evaluate(() => window.mathAudio.fetched)).toEqual([]);
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100");
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(1);
  await page.getByRole("button", { name: "Hear 100", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(2);
  await mode(page).click();
  await page.getByRole("button", { name: "Hear 0", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(3);
  await expect(card(page)).toHaveText("100 + 0 = ?");
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100 + 0 = 100");
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(4);
  await mode(page).click();
  await expect(card(page)).toHaveText("100 − 100 = ?");
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100 − 100 = 0");
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(5);
  await page.getByRole("button", { name: "Hear 0", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.started))
    .toBe(6);
  expect(await page.evaluate(() => window.mathAudio.fetched)).toEqual(
    [100, 100, 0, 100, 0, 0].map((value) => `/math/audio/number-${value}.wav`),
  );
  await expect(page.getByRole("button", { name: "Hear answer" })).toHaveCount(0);
  await next(page).click();
  await expect
    .poll(() => page.evaluate(() => window.mathAudio.live.size))
    .toBe(0);
  expect(await page.evaluate(() => window.mathAudio.stopped)).toBeGreaterThan(0);
});

test("Math visit navigation restores revealed questions and starts a new branch", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    Math.random = () => 0.999999;
  });
  await page.locator("#math").click();
  const back = page.getByRole("button", { name: "Previous question" });
  await expect(back).toBeHidden();
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect(card(page)).toHaveText("100");
  await mode(page).click();
  await expect(card(page)).toHaveText("100 + 0 = ?");
  await card(page).click({ position: { x: 12, y: 12 } });
  await back.click();
  await expect(card(page)).toHaveText("100");
  await next(page).click();
  await expect(card(page)).toHaveText("100 + 0 = 100");
  await back.click();
  await page.evaluate(() => {
    Math.random = () => 0;
  });
  await mode(page).click();
  await expect(card(page)).toHaveText("0 + 0 = ?");
  await next(page).click();
  await expect(card(page)).toHaveText("0 + 1 = ?");
});

test("Math handles a reduced range and hides Next for a singleton", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    Math.random = () => 0.999999;
    const { openMath } = await import("/math.js");
    const container = document.createElement("main");
    document.body.replaceChildren(container);
    window.closeMathTest = openMath(container, {
      mode: "subtraction",
      maxNumber: 7,
    });
  });
  await expect(card(page)).toHaveText("7 − 7 = ?");
  await next(page).click();
  await expect(card(page)).toHaveText("7 − 6 = ?");
  await page.evaluate(async () => {
    window.closeMathTest();
    const { openMath } = await import("/math.js");
    openMath(document.querySelector("main"), { maxNumber: 0 });
  });
  await expect(next(page)).toBeHidden();
  await mode(page).click();
  await expect(card(page)).toHaveText("0 + 0 = ?");
  await expect(next(page)).toBeHidden();
  await page.getByRole("button", { name: "Previous question" }).click();
  await expect(next(page)).toBeVisible();
  await next(page).click();
  await expect(next(page)).toBeHidden();
});

test("Math cancels a pending speech fetch when leaving its question", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    Math.random = () => 0;
    window.speechRequest = { pending: false, aborted: false, started: 0 };
    const originalFetch = window.fetch;
    window.fetch = (url, options) => {
      if (typeof url !== "string" || !url.startsWith("/math/audio/"))
        return originalFetch(url, options);
      window.speechRequest.pending = true;
      return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          window.speechRequest.aborted = true;
          reject(options.signal.reason);
        }, { once: true });
      });
    };
    const originalStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.speechRequest.started++;
      return originalStart.apply(this, args);
    };
  });
  await page.locator("#math").click();
  await card(page).click({ position: { x: 12, y: 12 } });
  await expect.poll(() => page.evaluate(() => window.speechRequest.pending)).toBe(true);
  await next(page).click();
  await expect.poll(() => page.evaluate(() => window.speechRequest.aborted)).toBe(true);
  expect(await page.evaluate(() => window.speechRequest.started)).toBe(0);
  await expect(card(page)).toHaveText("?");
});
