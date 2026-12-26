import { test, expect } from "@playwright/test";

test("all six activities reopen from the installed shell offline", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
    timeout: 60000,
  });
  await context.setOffline(true);
  await page.reload();
  const names = ["Paint", "Photos", "Music", "Typing", "Reading", "Math"];
  await expect(page.locator(".launcher-grid button")).toHaveText(names);
  for (const name of names) {
    await page.getByRole("button", { name, exact: true }).click();
    const home = page.getByRole("button", { name: "Home", exact: true });
    await expect(home).toBeVisible();
    await expect(page.getByRole("button", {name:"Parent menu"})).toBeHidden();
    if (name === "Reading")
      await expect(
        page.getByRole("button", { name: "cat", exact: true }).first(),
      ).toBeVisible();
    await home.click();
    await expect(page.locator("#launcher")).toBeVisible();
  }
});

test("launcher menu opens from the left on hold and Home stays on the right", async ({page}) => {
  await page.goto("/");
  const menu = page.getByRole("button", {name:"Parent menu"});
  const box = await menu.boundingBox();
  expect(box.x).toBe(8);
  await expect(page.getByRole("button", {name:"Home", exact:true})).toBeHidden();
  await menu.hover();
  await page.mouse.down();
  await expect(page.getByText("Hold for 3 seconds to access parent menu")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#parent-hint")).toBeHidden();
  await page.mouse.down();
  await page.mouse.move(10, 150);
  await expect(page.locator("#parent-hint")).toBeHidden();
  await page.mouse.up();
  await menu.hover();
  await page.mouse.down();
  await page.waitForURL("**/parent/");
  await page.mouse.up();
  const home = page.getByRole("button", {name:"Home", exact:true});
  const homeBox = await home.boundingBox();
  expect(homeBox.x + homeBox.width).toBe(page.viewportSize().width - 8);
  expect(homeBox.y).toBe(box.y);
  await expect(menu).toBeHidden();
  await page.getByLabel("Parent key").fill("local-test-only");
  await page.getByRole("button", {name:"Unlock"}).click();
  await expect(page.getByRole("heading", {name:"Child’s work"})).toBeVisible();
  await home.click();
  await expect(menu).toBeVisible();
  expect((await page.request.get("/api/parent/session")).status()).toBe(401);
  await page.locator("#paint").click();
  expect(await home.boundingBox()).toEqual(homeBox);
});

test("child screens cancel Safari pinch gestures and the parent page allows them", async ({page}) => {
  const gestures = target => target.evaluate(element =>
    ["gesturestart", "gesturechange"].map(type =>
      element.dispatchEvent(new Event(type, {bubbles: true, cancelable: true}))));
  await page.goto("/");
  const music = page.getByRole("button", {name: "Music", exact: true});
  expect(await gestures(music)).toEqual([false, false]);
  await music.click();
  expect(await gestures(page.locator("#activity-root"))).toEqual([false, false]);
  await page.goto("/parent/");
  expect(await gestures(page.getByLabel("Parent key"))).toEqual([true, true]);
});
