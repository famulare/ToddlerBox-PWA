import { expect, test } from "@playwright/test";

async function openReading(page, offlineContext) {
  await page.goto("/");
  if (offlineContext) {
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await offlineContext.setOffline(true);
  }
  await page.locator("#reading").click();
  await page.getByRole("button", { name: "abc", exact: true }).click();
  const rail = page.getByRole("region", { name: "Reading cards" });
  await expect(rail.getByRole("button")).toHaveCount(75);
  return rail;
}

test("Offline Reading isolates grouped sounds and reveals only after whole speech", async ({
  page,
  context,
}) => {
  const rail = await openReading(page, context);
  await rail.getByRole("button", { name: "ship", exact: true }).click();
  await expect(page.locator(".reading-unit")).toHaveText(["sh", "i", "p"]);
  await page.locator(".reading-unit").first().click();
  await expect(page.locator(".reading-unit").first()).toHaveClass(
    /reading-speaking/,
  );
  await page.locator(".reading-unit").last().click();
  await expect(page.locator(".reading-unit").last()).toHaveClass(
    /reading-speaking/,
  );
  await expect(page.locator(".reading-unit").first()).not.toHaveClass(
    /reading-speaking/,
  );
  await expect(page.locator(".reading-speaking")).toHaveCount(0);
  const picture = page.getByRole("button", {
    name: "Repeat ship",
    includeHidden: true,
  });
  await expect(picture).toBeHidden();
  await page.locator(".reading-read").click();
  await expect(picture).toBeHidden();
  await expect(picture).toBeVisible();
  await expect(picture.locator("img")).toHaveAttribute(
    "src",
    "/reading/images/ship.png",
  );
  await picture.click();
  await expect(page.locator(".reading-speaking").first()).toBeVisible();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#reading")).toBeVisible();
  await expect(page.locator(".reading-speaking")).toHaveCount(0);
});

test("Reading history restores visits and stops pending speech on navigation", async ({
  page,
}) => {
  const rail = await openReading(page);
  const cat = rail.getByRole("button", { name: "cat", exact: true });
  await cat.click();
  await page.locator(".reading-read").click();
  await expect(page.getByRole("button", { name: "Repeat cat" })).toBeVisible();
  await rail.getByRole("button", { name: "dog", exact: true }).click();
  await page.locator(".reading-read").click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repeat cat" })).toBeVisible();
  await cat.click();
  await expect(page.locator(".reading-illustration")).toBeHidden();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator(".reading-read")).toHaveText("dog");
  await expect(page.locator(".reading-illustration")).toBeHidden();
  await page.getByRole("button", { name: "Pictures", exact: true }).click();
  await expect(
    rail
      .getByRole("button", { name: "dog", exact: true })
      .locator(".reading-preview"),
  ).toBeVisible();
});

test("Reading's configured letter-name deck keeps letter taps separate from picture reveal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(async () => {
    const { openReading } = await import("/reading.js");
    document.querySelector("#launcher").hidden = true;
    document.querySelector("#activity").hidden = false;
    openReading(document.querySelector("#activity-root"), {
      mode: "letters",
      letterAudio: "names",
      letterCase: "uppercase",
    });
  });
  const rail = page.getByRole("region", { name: "Reading cards" });
  await expect(rail.getByRole("button")).toHaveCount(26);
  await page.getByRole("button", { name: "abc", exact: true }).click();
  await rail.getByRole("button", { name: "Q", exact: true }).click();
  const letter = page.locator(".reading-unit");
  await expect(letter).toHaveText("Q");
  // A single phoneme can finish between two Playwright polling intervals.
  await letter.evaluate(el => {
    const observer = new MutationObserver(() => {
      if (el.classList.contains("reading-speaking")) {
        el.dataset.wasHighlighted = "yes";
        observer.disconnect();
      }
    });
    observer.observe(el, {attributes: true, attributeFilter: ["class"]});
  });
  await letter.click();
  await expect(letter).toHaveAttribute("data-was-highlighted", "yes");
  await expect(letter).not.toHaveClass(/reading-speaking/);
  await expect(page.locator(".reading-illustration")).toBeHidden();
  await page.locator(".reading-read").click();
  const quilt = page.getByRole("button", { name: "Repeat Q" });
  await expect(quilt).toBeVisible();
  await expect(quilt.locator("img")).toHaveAttribute(
    "src",
    "/reading/images/quilt.png",
  );
});

test("Reading keeps Back directly below Next in landscape and portrait", async ({
  page,
}) => {
  await openReading(page);
  const next = page.getByRole("button", { name: "Next", exact: true });
  const back = page.getByRole("button", { name: "Back", exact: true });
  await expect(back).toBeHidden();
  const firstNext = await next.boundingBox();
  await next.click();
  await expect(back).toBeVisible();
  expect(await next.boundingBox()).toEqual(firstNext);

  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const forward = await next.boundingBox();
    const backward = await back.boundingBox();
    expect(backward.x).toBe(forward.x);
    expect(backward.y - forward.y - forward.height).toBeGreaterThanOrEqual(6);
    expect(backward.y - forward.y - forward.height).toBeLessThanOrEqual(10);
    expect(backward.y + backward.height).toBeLessThan(viewport.height);
  }
});
