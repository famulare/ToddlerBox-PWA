import { test, expect } from "@playwright/test";
const pixel = (page) =>
  page
    .locator("#canvas")
    .evaluate((c) => [...c.getContext("2d").getImageData(512, 384, 1, 1).data]);
async function dot(page) {
  await page.locator("#canvas").click();
}
test("Recall previews the picture and Redo restores undone strokes", async ({ page, context }) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.locator("#paint").click();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  const recall = page.getByRole("button", { name: "Recall", exact: true });
  const paper = page.locator("#canvas");
  const preview = recall.locator("canvas");
  async function expectColor(color) {
    for (const surface of [paper, preview]) {
      await expect.poll(() => surface.evaluate(c =>
        [...c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data]
      )).toEqual(color);
    }
  }
  const white = [255, 255, 255, 255], black = [0, 0, 0, 255], red = [220, 20, 60, 255];
  await expect(redo).toBeDisabled();
  await expect(undo).toBeDisabled();
  await expectColor(white);
  await recall.click();
  await expect(page.locator("#gallery button")).toHaveCount(1);
  await page.getByRole("button", { name: "Current drawing", exact: true }).click();
  await page.getByRole("button", { name: "Thick" }).click();
  await dot(page);
  await page.getByRole("button", { name: "Crimson" }).click();
  await dot(page);
  await expectColor(red);
  await undo.click();
  await expectColor(black);
  await undo.click();
  await expectColor(white);
  await redo.click();
  await expectColor(black);

  await recall.click();
  await expect(page.locator("#gallery img")).toHaveCount(1);
  await page.getByRole("button", { name: "Current drawing", exact: true }).click();
  await expect(undo).toBeEnabled();
  await redo.click();
  await expectColor(red);
  await expect(redo).toBeDisabled();
  await undo.click();
  await dot(page);
  await expect(redo).toBeDisabled();

  await undo.click();
  await page.locator("#new").click();
  await expectColor(white);
  await expect(redo).toBeDisabled();
  await recall.click();
  await page.getByRole("button", { name: "Drawing 1", exact: true }).click();
  await expectColor(black);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});

test("two offline pictures survive closure; editing recalled pixels keeps the same picture", async ({
  page,
  context,
}) => {
  page.on("console", (msg) => console.log(msg.type(), msg.text()));
  page.on("pageerror", (err) => console.error(err));
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Paint", exact: true }).click();
  await dot(page);
  await page.getByText("New", { exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([255, 255, 255, 255]);
  await page.getByRole("button", { name: "Crimson", exact: true }).click();
  await dot(page);
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await page.close();
  const cold = await context.newPage();
  await cold.goto("/");
  await cold.locator("#paint").click();
  await expect.poll(() => pixel(cold)).toEqual([220, 20, 60, 255]);
  await cold.locator("#recall").click();
  await expect(cold.locator("#gallery img")).toHaveCount(2);
  await cold.getByRole("button", { name: "Drawing 1", exact: true }).click();
  await expect.poll(() => pixel(cold)).toEqual([0, 0, 0, 255]);
  await cold.getByRole("button", { name: "Fill", exact: true }).click();
  await cold.getByRole("button", { name: "Blue", exact: true }).click();
  await dot(cold);
  await expect.poll(() => pixel(cold)).toEqual([65, 105, 225, 255]);
  await cold.locator("#undo").click();
  await expect.poll(() => pixel(cold)).toEqual([0, 0, 0, 255]);
  await cold.locator("#recall").click();
  await expect(cold.locator("#gallery img")).toHaveCount(2);
  await expect(cold.locator("#gallery button").first()).toHaveAccessibleName("Current drawing");
  await cold.locator("#shade").click({ position: { x: 600, y: 100 } });
  await expect(cold.locator("#shade")).toBeHidden();
});

test("a failed save keeps the current canvas open and New can be retried", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#paint").click();
  await dot(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "pictures") {
        this.transaction.abort();
        window.failedPaintSave = true;
        return;
      }
      return put.apply(this, args);
    };
    window.restorePaintWrites = () => {
      IDBObjectStore.prototype.put = put;
    };
  });
  await page.locator("#new").click();
  await page.waitForFunction(() => window.failedPaintSave);
  expect(await pixel(page)).toEqual([0, 0, 0, 255]);
  await page.evaluate(() => window.restorePaintWrites());
  await page.locator("#new").click();
  await expect.poll(() => pixel(page)).toEqual([255, 255, 255, 255]);
  await page.locator("#recall").click();
  await page.getByRole("button", { name: "Drawing 1", exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([0, 0, 0, 255]);
});

test("the Paint menu and paper share a vertical center", async ({ page }) => {
  await page.goto("/");
  await page.locator("#paint").click();
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [1024, 600]]) {
    await page.setViewportSize({ width, height });
    const menu = await page.locator(".paint-app aside").boundingBox();
    const paper = await page.locator("#canvas").boundingBox();
    const offset = menu.y + menu.height / 2 - (paper.y + paper.height / 2);
    expect(Math.abs(offset), `center offset at ${width} × ${height}`).toBeLessThan(1);
  }
});

test("fill reaches the antialiased inside edge of a drawn outline", async ({ page }) => {
  await page.goto("/");
  await page.locator("#paint").click();
  const paper = page.locator("#canvas");
  const box = await paper.boundingBox();
  const move = (x, y) => page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await move(0.5, 0.2);
  await page.mouse.down();
  await move(0.8, 0.5);
  await move(0.5, 0.8);
  await move(0.2, 0.5);
  await move(0.5, 0.2);
  await page.mouse.up();

  // Each row crosses the sloping black line from the untouched exterior into the fill.
  const strip = () => paper.evaluate(c => Array.from(c.getContext("2d")
    .getImageData(200, 290, 312, 24).data));
  const before = await strip();
  await page.getByRole("button", { name: "Fill", exact: true }).click();
  await page.getByRole("button", { name: "Crimson" }).click();
  await dot(page);
  const after = await strip();
  let blended = 0;
  for (let y = 0; y < 24; y++) {
    let inside = false;
    for (let x = 0; x < 312; x++) {
      const i = 4 * (y * 312 + x);
      const background = before[i] / 255;
      if (background === 0) inside = true;
      const expected = inside ? [220, 20, 60].map(v => Math.round(v * background))
                              : before.slice(i, i + 3);
      if (inside && background > 0 && background < 1) blended++;
      for (let ch = 0; ch < 3; ch++)
        if (Math.abs(after[i + ch] - expected[ch]) > 2)
          throw Error(`Pixel at ${x},${y}: expected ${expected}, got ${after.slice(i, i + 3)}`);
    }
  }
  expect(blended).toBeGreaterThan(0);
  expect(await pixel(page)).toEqual([220, 20, 60, 255]);
  await page.locator("#undo").click();
  expect(await strip()).toEqual(before);
});

test("Filling white paper with white leaves history and storage empty", async ({ page }) => {
  await page.goto("/");
  await page.locator("#paint").click();
  await page.getByRole("button", { name: "Fill", exact: true }).click();
  await page.getByRole("button", { name: "White", exact: true }).click();
  await page.locator("#canvas").click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  const pictures = await page.evaluate(async () => (await import("/library.js")).pictures());
  expect(pictures).toEqual([]);
});
