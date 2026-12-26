import { json, readLimitedBytes, requireSameOrigin, respond, uuid } from "./http.js";
import { validDocumentRuns } from "./drawings.js";
import { downloadZip } from "client-zip";

const encoder = new TextEncoder();
const duration = 30 * 60;
const cookie = "__Secure-toddlerbox-parent";
const api = "/api/parent";
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
async function signer(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
async function validSession(request, key) {
  const value = (request.headers.get("Cookie") || "")
    .split(/;\s*/)
    .find((c) => c.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
  if (!value || !/^\d{10}\.[a-f0-9]{64}$/.test(value)) return false;
  const [expires, mac] = value.split(".");
  if (
    +expires <= Date.now() / 1000 ||
    +expires > Date.now() / 1000 + duration + 1
  )
    return false;
  const signature = Uint8Array.from(mac.match(/../g), (pair) =>
    parseInt(pair, 16),
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode("parent:" + expires),
  );
}
function sessionCookie(value, age) {
  return (
    cookie +
    "=" +
    value +
    "; Path=/api/parent; Max-Age=" +
    age +
    "; HttpOnly; Secure; SameSite=Strict"
  );
}
async function importPhoto(request, bucket, url) {
  if (request.headers.get("Content-Type") !== "image/jpeg")
    return json({ error: "JPEG required" }, 415);
  const { bytes, status, error } = await readLimitedBytes(request, 8 * 1024 * 1024);
  if (!bytes) return json({ error }, status);
  if (
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes[2] !== 255 ||
    bytes.at(-2) !== 255 ||
    bytes.at(-1) !== 217
  )
    return json({ error: "Invalid JPEG" }, 400);
  const id = hex(await crypto.subtle.digest("SHA-256", bytes));
  const name = (url.searchParams.get("name") || "Photo")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 150);
  const inserted = await bucket.put("photos/" + id + ".jpg", bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { name },
    httpMetadata: { contentType: "image/jpeg" },
  });
  return json({ id, added: !!inserted });
}
const extension = { drawings: "png", documents: "json" };
function parseSelection(value) {
  const [kind, id, extra] = value.split("/");
  if (!Object.hasOwn(extension, kind) || !uuid.test(id) || extra !== undefined)
    return;
  return { kind, id, key: kind + "/" + id + "." + extension[kind] };
}
async function downloadOne(bucket, selection, rich) {
  const item = await bucket.get(selection.key);
  if (!item) return;
  const name = item.uploaded.toISOString().slice(0, 10) + "-" + selection.id;
  if (selection.kind === "drawings")
    return { name: name + ".png", input: item.body, type: "image/png" };
  if (rich)
    return { name: name + ".json", input: item.body, type: "application/json" };
  let page;
  try {
    page = await item.json();
  } catch {
    return;
  }
  if (!validDocumentRuns(page)) return;
  const text = page.data.runs.map((run) => run.text).join("");
  return {
    name: name + ".txt",
    input: text,
    type: "text/plain; charset=utf-8",
    rich: JSON.stringify(page),
  };
}
async function exportZip(request, bucket) {
  const { bytes, status, error } = await readLimitedBytes(request, 512 * 1024);
  if (!bytes) return json({ error }, status);
  const form = new URLSearchParams(new TextDecoder().decode(bytes));
  const selected = [...new Set(form.getAll("file"))].map(parseSelection);
  if (!selected.length || selected.some((v) => !v))
    return json({ error: "Select drawings or typing pages" }, 400);
  // Resolve missing selections before sending ZIP headers. Keep body readers
  // and buffered document exports serial when actually writing the archive.
  for (let offset = 0; offset < selected.length; offset += 6) {
    const objects = await Promise.all(selected.slice(offset, offset + 6).map(({ key }) => bucket.head(key)));
    if (objects.some((object) => !object)) return json({ error: "Selected file is unavailable" }, 404);
  }
  async function* files() {
    for (const selection of selected) {
      const file = await downloadOne(bucket, selection, false);
      if (!file) throw Error("Selected file is unavailable");
      yield { name: selection.kind + "/" + file.name, input: file.input };
      if (selection.kind === "documents") {
        yield {
          name: "documents/" + file.name.replace(/\.txt$/, ".json"),
          input: file.rich,
        };
      }
    }
  }
  return respond(downloadZip(files()).body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="ToddlerBox.zip"',
    },
  });
}
export async function parent(request, env) {
  if (!env.PARENT_KEY) return json({ error: "Parent unlock unavailable" }, 503);
  const url = new URL(request.url);
  const path = url.pathname.slice(api.length);
  if (request.method !== "GET" && !requireSameOrigin(request, url))
    return json({ error: "Origin required" }, 403);
  const key = await signer(env.PARENT_KEY);
  if (path === "/unlock" && request.method === "POST") {
    const limit = await env.PARENT_ATTEMPTS.limit({
      key: request.headers.get("CF-Connecting-IP") || "local",
    });
    if (!limit.success) return json({ error: "Try again in one minute" }, 429);
    const { bytes, status, error } = await readLimitedBytes(request, 256);
    if (!bytes) return json({ error }, status);
    const [supplied, expected] = await Promise.all([
      crypto.subtle.digest("SHA-256", bytes),
      crypto.subtle.digest("SHA-256", encoder.encode(env.PARENT_KEY)),
    ]);
    if (!crypto.subtle.timingSafeEqual(supplied, expected))
      return json({ error: "Incorrect parent key" }, 403);
    const expires = Math.floor(Date.now() / 1000) + duration;
    const mac = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode("parent:" + expires),
    );
    return respond(null, {
      status: 204,
      headers: {
        "Set-Cookie": sessionCookie(expires + "." + hex(mac), duration),
      },
    });
  }
  if (path === "/lock" && request.method === "POST")
    return respond(null, {
      status: 204,
      headers: { "Set-Cookie": sessionCookie("", 0) },
    });
  if (!(await validSession(request, key)))
    return json({ error: "Unlock the parent page" }, 401);
  if (path === "/session" && request.method === "GET")
    return json({ unlocked: true });
  if (path === "/photos" && request.method === "POST")
    return importPhoto(request, env.FAMILY, url);
  if (path === "/zip" && request.method === "POST")
    return exportZip(request, env.FAMILY);
  if (path.startsWith("/download/") && request.method === "GET") {
    const selection = parseSelection(path.slice("/download/".length));
    const file =
      selection &&
      (await downloadOne(env.FAMILY, selection, url.searchParams.has("rich")));
    if (file)
      return respond(file.input, {
        headers: {
          "Content-Type": file.type,
          "Content-Disposition": 'attachment; filename="' + file.name + '"',
        },
      });
  }
  if (path === "/settings" && request.method === "PUT") {
    const { bytes, status, error } = await readLimitedBytes(request, 4096);
    if (!bytes) return json({ error }, status);
    let value;
    try {
      value = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return json({ error: "Invalid settings" }, 400);
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      return json({ error: "Invalid settings" }, 400);
    await env.FAMILY.put("settings/activities.json", JSON.stringify(value), {
      httpMetadata: { contentType: "application/json" },
    });
    return json({ saved: true });
  }
  return json({ error: "Unknown parent action" }, 404);
}
