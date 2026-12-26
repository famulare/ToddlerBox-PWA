import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
test("concurrent offline writers fork once, including after a missed acknowledgement", async ({
  page,
  request,
  baseURL,
}) => {
  const png = await page.evaluate(
    () => document.createElement("canvas").toDataURL().split(",")[1],
  );
  const data = Buffer.from(png, "base64");
  const first = randomUUID(),
    second = randomUUID(),
    id = randomUUID();
  async function push(id, writer, mutation, base) {
    const response = await request.put("/api/drawings/" + id, {
      data,
      headers: {
        Origin: baseURL,
        "Content-Type": "image/png",
        "X-Writer": writer,
        "X-Mutation": mutation,
        ...(base ? { "X-Base-Revision": base } : {}),
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const original = await push(id, first, randomUUID());
  const changes = [randomUUID(), randomUUID()];
  const writers = [first, second];
  const both = await Promise.all(
    changes.map((m, i) => push(id, writers[i], m, original.revision)),
  );
  expect(new Set(both.map((p) => p.id)).size).toBe(2);
  const winner = both.findIndex((p) => p.id === id),
    fork = 1 - winner;
  // Edit both a second time from another writer. Retries of the lost replies
  // must still point to the correct branch without reverting those edits.
  for (const i of [winner, fork]) {
    const next = await push(
      both[i].id,
      randomUUID(),
      randomUUID(),
      both[i].revision,
    );
    expect(await push(id, writers[i], changes[i], original.revision)).toEqual(
      both[i],
    );
    const read = await request.get("/api/drawings/" + next.id);
    expect(read.headers()["x-revision"]).toBe(next.revision);
    const encoded = (await read.body()).toString("base64");
    expect(
      await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        return img.width;
      }, encoded),
    ).toBe(300);
  }
});

test("a fresh browser can edit a backed-up drawing and both offline edits return as ordinary drawings", async ({
  browser,
  request,
  baseURL,
}) => {
  const a = await browser.newContext({ ignoreHTTPSErrors:true, baseURL }),
    b = await browser.newContext({ ignoreHTTPSErrors:true, baseURL });
  try {
    const p = await a.newPage(),
      q = await b.newPage();
    await p.goto("/");
    await p.locator("#paint").click();
    await p.getByRole("button", { name: "Pink", exact: true }).click();
    await p.locator("#canvas").click();
    await p.locator("#home").click();
    async function current(page) {
      return page.evaluate(async () => {
        const lib = await import("/library.js");
        const item = await lib.picture(await lib.currentId());
        return item && { id: item.remoteId, revision: item.revision, pending: item.pending };
      });
    }
    await expect.poll(async () => (await current(p))?.pending).toBe(false);
    const original = (await current(p)).id;
    await q.goto("/");
    async function selectRemote(page, remoteId) {
      await expect
        .poll(() =>
          page.evaluate(
            async (id) =>
              (await (await import("/library.js")).catalog()).some(
                (p) => p.remoteId === id,
              ),
            remoteId,
          ),
        )
        .toBe(true);
      // Use the gallery in UI order to tap the downloaded picture.
      const which = await page.evaluate(
        async (id) =>
          (await (await import("/library.js")).pictures())
            .sort((a, b) => b.modified - a.modified)
            .findIndex((p) => p.remoteId === id),
        remoteId,
      );
      await page.locator("#paint").click();
      await page.locator("#recall").click();
      await page.getByRole("button", { name: "Drawing " + (which + 1), exact: true }).click();
    }
    await selectRemote(q, original);
    const pink = [255, 105, 180, 255];
    await expect.poll(() => q.locator("#canvas").evaluate(canvas =>
      Array.from(canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data)
    )).toEqual(pink);
    expect((await current(q)).id).toBe(original);
    await p.locator("#paint").click();
    await Promise.all([a.setOffline(true), b.setOffline(true)]);
    const mutations = [];
    for (const [page, color] of [
      [p, "Gold"],
      [q, "Blue"],
    ]) {
      await page.getByRole("button", { name: color, exact: true }).click();
      const canvas = page.locator("#canvas");
      const bounds = await canvas.boundingBox();
      await page.mouse.click(bounds.x + bounds.width / 4, bounds.y + bounds.height / 4);
      await page.locator("#home").click();
      await expect.poll(async () => (await current(page))?.pending).toBe(true);
      mutations.push((await current(page)).revision);
    }
    await a.setOffline(false);
    await b.setOffline(false);
    for (const page of [p, q])
      await expect
        .poll(async () => (await current(page))?.pending, { timeout: 12000 })
        .toBe(false);
    const ids = [(await current(p)).id, (await current(q)).id];
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(original);
    for (const [i,id] of ids.entries()) {
      if (id !== original) expect(id).toBe(mutations[i]);
      const response = await request.get("/api/drawings/" + id);
      expect(response.headers()["x-revision"]).toBe(mutations[i]);
      const pixels = await p.evaluate(async encoded => {
        const img = new Image();
        img.src = "data:image/png;base64," + encoded;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return [2,4].map(n => [...ctx.getImageData(canvas.width/n, canvas.height/n, 1, 1).data]);
      }, (await response.body()).toString("base64"));
      expect(pixels).toEqual([pink, i === 0 ? [255,215,0,255] : [65,105,225,255]]);
    }
  } finally {
    await a.close();
    await b.close();
  }
});

test("an edit made during an upload is still queued after the first reply", async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    const fetchNormally = window.fetch.bind(window);
    let first = true;
    window.fetch = async (...args) => {
      const reply = await fetchNormally(...args);
      if (first && args[1]?.method === "PUT" && reply.ok) {
        first = false;
        await new Promise(resolve => { window.releaseReply = resolve; });
      }
      return reply;
    };
  });
  await page.goto("/");
  await page.locator("#paint").click();
  await page.locator("#canvas").click();
  await page.waitForFunction(()=>Boolean(window.releaseReply));
  await page.getByRole("button", { name: "Crimson", exact: true }).click();
  await page.locator("#canvas").click();
  await page.locator("#home").click();
  await expect(page.locator("#launcher")).toBeVisible();
  const state = () =>
    page.evaluate(async () => {
      const lib = await import("/library.js");
      const item = await lib.picture(await lib.currentId());
      return {
        pending: item.pending,
        revision: item.revision,
        remoteId: item.remoteId,
      };
    });
  const final = await state();
  await page.evaluate(()=>window.releaseReply());
  await expect
    .poll(async () => (await state()).pending, { timeout: 15000 })
    .toBe(false);
  const photo = await request.get("/api/drawings/" + final.remoteId);
  expect(photo.headers()["x-revision"]).toBe(final.revision);
});
