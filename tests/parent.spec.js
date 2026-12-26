import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

test("parent unlock gates imports, ZIP export and settings", async ({
  page,
  request,
  baseURL,
}) => {
  const headers = { Origin: baseURL };
  for (const route of ["photos", "zip", "settings"])
    expect(
      (await request.post("/api/parent/" + route, { headers })).status(),
    ).toBe(401);
  await page.goto("/parent/");
  await page.getByLabel("Parent key").fill("wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("status")).toContainText("Incorrect");
  await page.getByLabel("Parent key").fill("local-test-only");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(
    page.getByRole("heading", { name: "Child’s work" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Activity settings" }).click();
  await page
    .getByRole("combobox", { name: "Deck", exact: true })
    .selectOption("letters");
  await page.getByRole("button", { name: "Save activity settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved");
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Locked.");
  expect((await page.request.get("/api/parent/session")).status()).toBe(401);
  await page.goto("/");
  await page.locator("#reading").click();
  await expect(page.locator(".reading-rail button")).toHaveCount(26);
  // Restore the default deck in the disposable shared test bucket.
  await page.request.post("/api/parent/unlock", {
    headers,
    data: "local-test-only",
  });
  await page.request.put("/api/parent/settings", { headers, data: {} });
});

test("parent imports a photo and downloads child work from a second browser", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  const child = await browser.newContext({
    ignoreHTTPSErrors: true,
    baseURL,
    acceptDownloads: true,
  });
  try {
    await page.goto("/parent/");
    await page.getByLabel("Parent key").fill("local-test-only");
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByRole("button", { name: "Photos", exact: true }).click();
    const filename = "Family sample " + randomUUID() + ".png";
    const upload = {
      name: filename,
      mimeType: "image/png",
      buffer: readFileSync(new URL("./fixtures/48mp.png", import.meta.url)),
    };
    await page.locator("#files").setInputFiles(upload);
    await expect(page.locator("#results")).toContainText("added");
    await page.locator("#files").setInputFiles(upload);
    await expect(page.locator("#results")).toContainText("already in Photos");

    const kid = await child.newPage();
    await kid.goto("/");
    await kid.waitForFunction(() => navigator.serviceWorker.controller, null, {
      timeout: 60000,
    });
    await kid.locator("#photos").click();
    await expect(
      kid.getByRole("img", { name: filename, exact: true }),
    ).toBeVisible();
    const imported = kid.getByRole("img", { name: filename, exact: true });
    await expect(imported).toHaveJSProperty("naturalWidth", 2560);
    await expect(imported).toHaveJSProperty("naturalHeight", 1920);
    await child.setOffline(true);
    await kid.reload();
    await kid.locator("#photos").click();
    await expect(
      kid.getByRole("img", { name: filename, exact: true }),
    ).toBeVisible();
    await kid.getByRole("button", { name: "Home", exact: true }).click();
    await kid.locator("#typing").click();
    await kid.keyboard.type("hello parent");
    await kid.getByRole("button", { name: "Home", exact: true }).click();
    await expect(kid.locator("#launcher")).toBeVisible();
    await child.setOffline(false);
    await expect
      .poll(
        async () =>
          (await (await page.request.get("/api/documents")).json()).items
            .length,
      )
      .toBeGreaterThan(0);
    await page.getByRole("button", { name: "Child’s work" }).click();
    await page.getByRole("button", { name: "Refresh" }).click();
    const row = page.locator(".card").filter({ hasText: "hello parent" });
    await expect(row).toHaveCount(1);
    const single = await page.request.get(
      await row
        .getByRole("link", { name: "Download text" })
        .getAttribute("href"),
    );
    expect(await single.text()).toBe("hello parent");
    await row.getByRole("checkbox").check();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download selected as ZIP" })
      .click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("ToddlerBox.zip");
    const path = await file.path();
    expect(
      execFileSync("unzip", ["-p", path, "*.txt"], { encoding: "utf8" }),
    ).toBe("hello parent");
    expect(
      JSON.parse(
        execFileSync("unzip", ["-p", path, "*.json"], { encoding: "utf8" }),
      ).data.runs[0].text,
    ).toBe("hello parent");
  } finally {
    await child.close();
  }
});

test("offline parent hold saves device settings and returns to the launcher", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Parent menu" }).click({ delay: 3200 });
  await expect(page).toHaveURL(/\/parent\/$/);
  await expect(page.getByRole("heading", { name: "Activity settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Unlock" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Download selected as ZIP" })).toBeHidden();
  await page.getByRole("combobox", { name: "Start with", exact: true }).selectOption("addition");
  await page.getByLabel("Highest number").fill("0");
  await page.getByRole("button", { name: "Save activity settings" }).click();
  await expect(page.getByRole("status")).toContainText("saved on this device");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await page.locator("#math").click();
  await expect(page.locator(".math-question")).toHaveText("0 + 0 = ?");
});

test("expired ZIP and individual downloads lock the parent page inline", async ({
  page,
  request,
  baseURL,
}) => {
  const id = randomUUID(), preview = "Parent ZIP session fixture";
  const headers = {
    Origin: baseURL,
    "Content-Type": "application/json",
    "X-Writer": randomUUID(),
    "X-Mutation": randomUUID(),
  };
  const write = await request.put("/api/documents/" + id, {
    headers,
    data: { data: { version: 1, runs: [{ text: preview }] }, preview },
  });
  expect(write.status()).toBe(200);
  const payloadRequests = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/documents/" + id) payloadRequests.push(req);
  });

  await page.goto("/parent/");
  const unlock = async () => {
    await page.getByLabel("Parent key").fill("local-test-only");
    await page.getByRole("button", { name: "Unlock" }).click();
  };
  const row = page.locator(".card").filter({ hasText: preview });
  await unlock();
  await expect(row).toBeVisible();
  expect(payloadRequests).toHaveLength(0);
  await row.getByRole("checkbox").check();
  await page.request.post("/api/parent/lock", { headers: { Origin: baseURL } });
  await page.getByRole("button", { name: "Download selected as ZIP" }).click();
  await expect(page).toHaveURL(/\/parent\/$/);
  await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Unlock the parent page");

  await unlock();
  await expect(row).toBeVisible();
  await page.request.post("/api/parent/lock", { headers: { Origin: baseURL } });
  await row.getByRole("link", { name: "Download text" }).click();
  await expect(page).toHaveURL(/\/parent\/$/);
  await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  expect(payloadRequests).toHaveLength(0);
});

test("Home from an unlocked offline portal defers server lock until reconnect", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.goto("/parent/");
  await page.getByLabel("Parent key").fill("local-test-only");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("heading", { name: "Child’s work" })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole("heading", { name: "Activity settings" })).toBeVisible();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await context.setOffline(false);
  await page.goto("/parent/");
  await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  await expect.poll(async () => (await page.request.get("/api/parent/session")).status()).toBe(401);
});

test("an expired site login can be renewed before entering the parent key", async ({page}) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (path, init) => {
      if (path === (sessionStorage.expireOn || "/api/parent/session")) {
        // WebKit receives a real HTTP redirect with the same manual redirect mode as Access.
        return fetch("/api/parent-sign-in", {redirect: init.redirect});
      }
      return fetch(path, init);
    };
  });
  await page.goto("/parent/");
  const signIn = page.getByRole("link", {name: "Sign in with Cloudflare"});
  await expect(signIn).toBeVisible();
  await expect(page.getByLabel("Parent key")).toBeHidden();
  await page.evaluate(() => { sessionStorage.expireOn = "/api/parent/unlock"; });
  await signIn.click();
  await expect(page.getByLabel("Parent key")).toBeVisible();
  await page.getByLabel("Parent key").fill("local-test-only");
  await page.getByRole("button", {name: "Unlock"}).click();
  await expect(signIn).toBeVisible();
});

test("a parent page with a failed script offers recovery instead of submitting a blank form", async ({page}) => {
  await page.route("**/parent.js", route => route.abort());
  await page.goto("/parent/");
  await expect(page.getByLabel("Parent key")).toBeHidden();
  await expect(page.getByRole("link", {name: "update ToddlerBox"})).toHaveAttribute("href", "/update/");
});
