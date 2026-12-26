// Check one explicitly selected installation. Never follow redirects with credentials.
import assert from "node:assert/strict";

const { TODDLERBOX_ORIGIN, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
assert(TODDLERBOX_ORIGIN, "Set TODDLERBOX_ORIGIN to your installation's HTTPS origin");
const url = new URL(TODDLERBOX_ORIGIN);
assert(url.protocol === "https:" && !url.username && !url.password &&
  url.href === url.origin + "/", "Use an HTTPS origin without credentials, path, query or fragment");
const authenticated = process.argv.includes("--authenticated");
if (authenticated)
  assert(CF_ACCESS_CLIENT_ID && CF_ACCESS_CLIENT_SECRET, "Set both Access service token variables");

const paths = [
  "/", "/paint.js", "/update/", "/parent/", "/api/ready", "/api/settings",
  "/api/photos", "/api/documents", "/api/drawings", "/api/parent/session",
];
const headers = { "User-Agent": "ToddlerBox deployment check/1.0" };
for (const path of paths) {
  const res = await fetch(new URL(path, url), { headers, redirect: "manual" });
  await res.body?.cancel();
  const login = [302, 303, 307].includes(res.status) &&
    (res.headers.get("location") ?? "").includes("/cdn-cgi/access/login");
  assert(login || [401, 403].includes(res.status), "Expected Access to block " + path);
}
console.log("Anonymous requests were denied on all checked paths.");

if (authenticated) {
  const serviceHeaders = {
    ...headers,
    "CF-Access-Client-Id": CF_ACCESS_CLIENT_ID,
    "CF-Access-Client-Secret": CF_ACCESS_CLIENT_SECRET,
  };
  for (const path of paths) {
    const res = await fetch(new URL(path, url), { headers: serviceHeaders, redirect: "manual" });
    assert.equal(res.status, path === "/api/parent/session" ? 401 : 200, "Authenticated response for " + path);
    if (path === "/") {
      const html = await res.text();
      for (const name of ["paint", "photos", "music", "typing", "reading", "math"])
        assert(html.includes('id="' + name + '"'));
    } else if (path === "/api/ready") {
      assert.deepEqual(await res.json(), { app: "toddlerbox-pwa", storage: "ready" });
    } else if (path === "/update/") {
      assert.match(await res.text(), /e.data === "toddlerbox-[0-9a-f]{16}"/);
    } else if (path === "/parent/") {
      assert((await res.text()).includes('id="unlock"'));
    } else if (["/api/photos", "/api/documents", "/api/drawings"].includes(path)) {
      assert(Array.isArray((await res.json()).items));
    } else {
      await res.body?.cancel();
    }
  }
  console.log("Authenticated launcher, parent lock and storage checks passed.");
}
