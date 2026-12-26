import { parent } from "./parent.js";
import { photos } from "./photos.js";
import { savedWork } from "./drawings.js";
import { json, respond } from "./http.js";

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    // A network navigation lets Cloudflare Access renew the login even with a cached parent page.
    if (path === "/api/sync-sign-in" && request.method === "GET")
      return respond(null, { status: 302, headers: { Location: "/" } });
    if (path === "/api/parent-sign-in" && request.method === "GET")
      return respond(null, { status: 302, headers: { Location: "/parent/" } });
    if (path.startsWith("/api/parent/")) return parent(request, env);
    if (path === "/api/settings" && request.method === "GET") {
      const item = await env.FAMILY.get("settings/activities.json");
      return json(item ? await item.json() : {});
    }
    const collection = path.split("/")[2];
    if (path.startsWith("/api/") && ["drawings", "documents"].includes(collection))
      return savedWork(request, env.FAMILY, collection);
    if (path === "/api/photos" || path.startsWith("/api/photos/"))
      return photos(request, env.FAMILY);
    if (path !== "/api/ready") return json({ error: "Not found" }, 404);
    if (request.method !== "GET" && request.method !== "HEAD")
      return respond(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    // A missing object is fine. A missing or inaccessible binding throws.
    await env.FAMILY.head("ops/readiness");
    return request.method === "HEAD"
      ? respond(null, { headers: { "Content-Type": "application/json" } })
      : json({ app: "toddlerbox-pwa", storage: "ready" });
  },
};
