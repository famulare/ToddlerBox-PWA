import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("document writes require runs and list their previews", async ({ request, baseURL }) => {
  const id = randomUUID();
  const headers = {
    Origin: baseURL,
    "Content-Type": "application/json",
    "X-Writer": randomUUID(),
    "X-Mutation": randomUUID(),
  };
  const path = "/api/documents/" + id;
  const missing = await request.put(path, { headers, data: "" });
  expect(missing.status()).toBe(400);
  const invalid = await request.put(path, {
    headers,
    data: { data: { version: 1, runs: [null] }, preview: "Invalid page" },
  });
  expect(invalid.status()).toBe(400);
  expect(invalid.headers()["x-content-type-options"]).toBe("nosniff");
  const preview = "雪".repeat(150);
  const valid = await request.put(path, {
    headers,
    data: { data: { version: 1, runs: [{ text: preview }] }, preview },
  });
  expect(valid.status()).toBe(200);
  // Keep the UTF-8 preview when multiple devices save the same page over time.
  let base = headers["X-Mutation"];
  for (let count = 0; count < 18; count++) {
    const mutation = randomUUID();
    const update = await request.put(path, {
      headers: {
        ...headers,
        "X-Writer": randomUUID(),
        "X-Mutation": mutation,
        "X-Base-Revision": base,
      },
      data: { data: { version: 1, runs: [{ text: preview }] }, preview },
    });
    expect(update.status()).toBe(200);
    expect(await update.json()).toEqual({ id, revision: mutation });
    base = mutation;
  }
  const listing = await (await request.get("/api/documents")).json();
  expect(listing.items).toContainEqual(expect.objectContaining({ id, preview }));
});

test("ZIP rejects a missing selection before starting a download", async ({ request, baseURL }) => {
  const headers = { Origin: baseURL };
  expect((await request.post("/api/parent/unlock", {
    headers, data: "local-test-only",
  })).status()).toBe(204);
  const empty = await request.post("/api/parent/zip", { headers, data: "" });
  expect(empty.status()).toBe(400);
  const missing = await request.post("/api/parent/zip", {
    headers,
    form: { file: "drawings/" + randomUUID() },
  });
  expect(missing.status()).toBe(404);
  expect(missing.headers()["content-disposition"]).toBeUndefined();
  expect(missing.headers()["cache-control"]).toBe("private, no-store");
});
