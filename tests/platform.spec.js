import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

test("a locked parent page never starts the child sync loop", async ({ page }) => {
  const collections = [];
  page.on("request", req => {
    if (/\/api\/(drawings|documents|photos|settings)(\?|$)/.test(req.url())) collections.push(req.url());
  });
  await page.goto("/parent/");
  await expect(page.getByLabel("Parent key")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(300);
  expect(collections).toEqual([]);
});

test("a rejected upload preserves its work while another save succeeds and a repaired revision retries", async ({page}) => {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.rejections = [];
    window.fetch = async (path, init) => {
      if (init?.method === "PUT" && new Headers(init.headers).get("X-Mutation") === window.rejectRevision) {
        window.rejections.push(Date.now());
        return new Response(null, {status: 413});
      }
      return original(path, init);
    };
  });
  await page.goto("/");
  const ids = await page.evaluate(async () => {
    const store = await import("/library.js"), sync = await import("/sync.js");
    const canvas = document.createElement("canvas");
    const png = await new Promise(r=>canvas.toBlob(r));
    const bytes = await png.arrayBuffer();
    async function make() {
      return store.save({id:crypto.randomUUID(), revision:crypto.randomUUID(), png:bytes, thumbnail:bytes, modified:Date.now(), pending:true});
    }
    const bad = await make(), good = await make();
    window.rejectRevision = bad.revision;
    sync.syncSoon(0);
    return {bad:bad.id, good:good.id};
  });
  const pending = id => page.evaluate(async id => (await (await import("/library.js")).picture(id)).pending,id);
  await expect.poll(()=>pending(ids.good)).toBe(false);
  expect(await pending(ids.bad)).toBe(true);
  await page.evaluate(async id => {
    const lib = await import("/library.js"), item = await lib.picture(id), base = item.revision;
    await lib.save({...item, revision:crypto.randomUUID(), modified:Date.now()},base);
    (await import("/sync.js")).syncSoon(0);
  },ids.bad);
  await expect.poll(()=>pending(ids.bad)).toBe(false);
  expect(await page.evaluate(()=>window.rejections.length)).toBe(1);
});

test("online wakes sync immediately after a failed check or an expired login",async ({page})=>{
  await page.addInitScript(()=>{
    const original = window.fetch.bind(window);
    window.mode = 503;
    window.checks = [];
    window.fetch = async (path,init) => {
      if (path === "/api/drawings") {
        const status = window.mode;
        window.checks.push(status);
        if (status === 503) await new Promise(resolve => { window.finishFailure = resolve; });
        if (status) return new Response(null,{status});
      }
      return original(path,init);
    };
  });
  await page.goto("/");
  await expect.poll(()=>page.evaluate(()=>window.checks)).toEqual([503]);
  await page.evaluate(()=>{window.mode=401;dispatchEvent(new Event("online"));window.finishFailure();});
  await expect.poll(()=>page.evaluate(()=>window.checks),{timeout:1200}).toEqual([503,401]);
  await page.waitForTimeout(150);
  await page.evaluate(async()=>{window.mode=0;(await import("/sync.js")).syncSoon(0);});
  await page.waitForTimeout(200);
  expect(await page.evaluate(()=>window.checks)).toEqual([503,401]);
  await page.evaluate(()=>dispatchEvent(new Event("online")));
  await expect.poll(()=>page.evaluate(()=>window.checks)).toEqual([503,401,0]);
});

// A two-release loopback origin exercises the real shell, worker and activation lifecycle.
test("a waiting release leaves Paint and its offline cache intact until Home", async ({page}) => {
  test.setTimeout(90000);
  let version=1;
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(path.startsWith("/api/")) {res.writeHead(503);res.end();return;}
    try {
      const file="dist"+(path.endsWith("/") ? path+"index.html" : path);
      let data=await readFile(file);
      if(path==="/sw.js") data=Buffer.from(data.toString().replace(/const CACHE = '([^']+)'/, "const CACHE = '$1-v"+version+"'"));
      res.setHeader("Content-Type",({".js":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",".png":"image/png"})[extname(file)]||"application/octet-stream");
      res.setHeader("Cache-Control","no-store");
      res.end(data);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    await page.goto("http://127.0.0.1:"+server.address().port);
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    await page.locator("#paint").click();
    await page.locator("#canvas").click();
    version=2;
    await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update();});
    await page.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting);
    expect(await page.evaluate(()=>caches.keys())).toHaveLength(2);
    await expect(page.locator("#canvas")).toBeVisible();
    await Promise.all([
      page.waitForNavigation(),
      page.getByRole("button",{name:"Home",exact:true}).click(),
    ]);
    await expect(page.locator("#launcher")).toBeVisible();
    expect(await page.evaluate(()=>caches.keys())).toEqual([expect.stringMatching(/-v2$/)]);
    await page.locator("#paint").click();
    expect(await page.locator("#canvas").evaluate(c=>Array.from(c.getContext("2d").getImageData(512,384,1,1).data))).toEqual([0,0,0,255]);
  } finally {server.closeAllConnections();server.close();}
});

test("Home can launch Paint after a waiting update becomes redundant without replying", async ({page}) => {
  await page.addInitScript(() => {
    const worker = Object.assign(new EventTarget(), {
      state: "installed",
      postMessage(message) { window.updateRequest = message; },
    });
    const registration = Object.assign(new EventTarget(), {waiting: worker});
    Object.defineProperty(navigator.serviceWorker, "register", {value: async () => registration});
    window.failUpdate = () => {
      registration.waiting = null;
      worker.state = "redundant";
      worker.dispatchEvent(new Event("statechange"));
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => window.updateRequest === "activateAtHome");
  await page.locator("#paint").click();
  await expect(page.locator("#launcher")).toBeVisible();
  await page.evaluate(() => window.failUpdate());
  await page.locator("#paint").click();
  await expect(page.locator("#canvas")).toBeVisible();
});

test("renewing the site login from Home resumes uploads and downloads", async ({page, request, baseURL}) => {
  const remote = crypto.randomUUID();
  const headers = {Origin: baseURL, "Content-Type": "application/json", "X-Writer": crypto.randomUUID(), "X-Mutation": crypto.randomUUID()};
  const data = {version: 1, runs: [{text: "Remote page", size: 25, style: "plain"}], cursor: 0, size: 25, style: "plain"};
  expect((await request.put("/api/documents/" + remote, {headers, data: {data, preview: "Remote page"}})).ok()).toBe(true);
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (String(url).startsWith("/api/") && !sessionStorage.renewed)
        return original("/api/sync-sign-in", {redirect: "manual"});
      return original(url, options);
    };
  });
  await page.goto("/");
  const signIn = page.getByRole("link", {name: "Sign in to sync"});
  await expect(signIn).toBeVisible();
  await page.locator("#paint").click();
  await page.locator("#canvas").click();
  await expect(signIn).toBeHidden();
  await page.locator("#home").click();
  const drawing = await page.evaluate(async () => {
    const lib = await import("/library.js");
    return (await lib.picture(await lib.currentId())).remoteId;
  });
  await page.evaluate(() => { sessionStorage.renewed = "yes"; });
  await signIn.click();
  await expect(page).toHaveURL(baseURL + "/");
  await expect.poll(async () => (await request.get("/api/drawings/" + drawing)).status()).toBe(200);
  await expect.poll(() => page.evaluate(async id => (await (await import("/library.js")).documentLibrary.catalog()).some(row => row.remoteId === id), remote)).toBe(true);
  await expect(signIn).toBeHidden();
});
