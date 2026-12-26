import { expect, test } from "@playwright/test";

// Other tests upload into the same disposable bucket. These UI tests own their
// small local photo collection, including the empty-library case.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/photos", (route) =>
    route.fulfill({ json: { items: [], cursor: null } }),
  );
});

async function cacheSyntheticPhotos(page, items) {
  await page.evaluate(async (items) => {
    const { cachePhoto } = await import("/photo-library.js");
    const canvas = document.createElement("canvas");
    canvas.width = 12;
    canvas.height = 8;
    const ctx = canvas.getContext("2d");
    for (const { id, name, modified, color } of items) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 12, 8);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      await cachePhoto({ id, name, modified, thumbnail: blob }, blob);
    }
  }, items);
}

test("Photos opens empty and displays newly cached photos while offline", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.locator("#photos").click();
  await expect(page.getByText("No photos yet", { exact: true })).toBeVisible();
  await cacheSyntheticPhotos(page, [
    { id: "1", name: "Red", modified: "2026-12-02T00:00:00Z", color: "red" },
  ]);
  await expect(page.getByRole("img", { name: "Red" })).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.locator("#photos").click();
  await expect(page.getByRole("img", { name: "Red" })).toBeVisible();
});

test("Photos selects by thumbnail and advances on a horizontal swipe", async ({
  page,
}) => {
  await page.goto("/");
  await cacheSyntheticPhotos(page, [
    { id: "2", name: "Blue", modified: "2026-12-01T00:00:00Z", color: "blue" },
    { id: "1", name: "Red", modified: "2026-12-02T00:00:00Z", color: "red" },
  ]);
  await page.locator("#photos").click();
  await expect(page.getByRole("img", { name: "Red" })).toBeVisible();
  const view = page.getByRole("region", { name: "Photo viewer" });
  const box = await view.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 6 });
  await page.mouse.up();
  await expect(view.getByRole("img", { name: "Blue" })).toBeVisible();
  const rail = page.getByRole("region", { name: "Photo thumbnails" });
  await expect(rail.getByRole("button", { name: "Blue" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await rail.getByRole("button", { name: "Red" }).click();
  await expect(view.getByRole("img", { name: "Red" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(view.getByRole("img", { name: "Blue" })).toBeVisible();
  await expect(rail.getByRole("button", { name: "Blue" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "Next photo" })).toBeHidden();
});

test("Dragging the photo chooser scrolls without selecting a thumbnail", async ({
  page,
}) => {
  await page.goto("/");
  await cacheSyntheticPhotos(
    page,
    Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      name: `Photo ${i}`,
      modified: new Date(2026, 11, 11 - i).toISOString(),
      color: "purple",
    })),
  );
  await page.locator("#photos").click();
  const rail = page.getByRole("region", { name: "Photo thumbnails" });
  const row = await rail
    .getByRole("button", { name: "Photo 1", exact: true })
    .boundingBox();
  const x = row.x + row.width / 2;
  const y = row.y + row.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 115, { steps: 8 });
  await page.mouse.up();
  expect(await rail.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    70,
  );
  await expect(
    rail.getByRole("button", { name: "Photo 0", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
