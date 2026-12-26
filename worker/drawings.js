// R2 is private. Access protects the whole production origin.
// Each client serializes uploads per writer/drawing and persists the mutation UUID before sending.
import { json, readLimitedBytes, requireSameOrigin, respond, uuid } from "./http.js";
const drawing = {
  prefix: "drawings/",
  suffix: ".png",
  type: "image/png",
  encode: tagPng,
};
const document = {
  prefix: "documents/",
  suffix: ".json",
  type: "application/json",
  encode: tagDocument,
};
const metadata = (o, kind) => ({
  id: o.key.slice(kind.prefix.length, -kind.suffix.length),
  revision: o.customMetadata?.revision,
  ...(kind === document && { preview: o.customMetadata?.preview }),
  modified: o.uploaded.toISOString(),
});

async function put(request, bucket, id, kind) {
  const writer = request.headers.get("X-Writer"),
    mutation = request.headers.get("X-Mutation");
  const base = request.headers.get("X-Base-Revision");
  if (
    !uuid.test(writer) ||
    !uuid.test(mutation) ||
    mutation === id ||
    (base !== null && !uuid.test(base))
  ) {
    return json({ error: "Invalid drawing revision" }, 400);
  }
  if (request.headers.get("Content-Type") !== kind.type)
    return json({ error: "Unsupported content type" }, 415);
  const { bytes, status, error } = await readLimitedBytes(request, 8 * 1024 * 1024);
  if (!bytes) return json({ error }, status);
  const tagged = await kind.encode(new Blob([bytes]), mutation);
  if (!tagged) return json({ error: "Invalid file" }, 400);
  let target = id;
  for (let attempt = 0; attempt < 5; attempt++) {
    const old = await bucket.head(kind.prefix + target + kind.suffix);
    const receipts = readReceipts(old?.customMetadata?.writers);
    if (old && receipts.get(writer) === mutation)
      return json({ id: target, revision: mutation });
    if (target === id && (old?.customMetadata?.revision ?? null) !== base) {
      // The same retry always picks the same branch, even after a lost response.
      target = mutation;
      continue;
    }
    if (target !== id && old)
      return json({ error: "Fork identity already in use" }, 409);
    receipts.delete(writer);
    receipts.set(writer, mutation);
    // Including the unique mutation in the stored bytes also distinguishes two
    // revisions containing identical pixels for R2's ETag comparison. Store the
    // UUID in a valid PNG text chunk so R2 objects remain ordinary PNG files.
    const result = await bucket.put(
      kind.prefix + target + kind.suffix,
      tagged.body,
      {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: kind.type },
        customMetadata: {
          revision: mutation,
          writers: JSON.stringify(Object.fromEntries([...receipts].slice(-16))),
          ...(kind === document && { preview: tagged.preview }),
        },
      },
    );
    if (result) return json({ id: target, revision: mutation });
  }
  return json({ error: "Try again" }, 503);
}
function readReceipts(raw) {
  try {
    return new Map(Object.entries(JSON.parse(raw ?? "{}")).filter(
      ([writer, revision]) => uuid.test(writer) && typeof revision === "string" && uuid.test(revision),
    ));
  } catch {
    return new Map();
  }
}

export function validDocumentRuns(page) {
  return Array.isArray(page?.data?.runs) &&
    page.data.runs.every((run) => typeof run?.text === "string");
}

async function tagDocument(blob, revision) {
  try {
    const payload = JSON.parse(await blob.text());
    if (
      payload?.data?.version !== 1 ||
      !validDocumentRuns(payload) ||
      typeof payload.preview !== "string" ||
      payload.preview.length > 150
    )
      return;
    return { body: JSON.stringify({ revision, data: payload.data, preview: payload.preview }), preview: payload.preview };
  } catch {
    return;
  }
}
async function tagPng(png, mutation) {
  const signature = new Uint8Array(await png.slice(0, 8).arrayBuffer());
  if (signature.join() !== "137,80,78,71,13,10,26,10") return;
  const tail = new Uint8Array(await png.slice(-12).arrayBuffer());
  if (tail.join() !== "0,0,0,0,73,69,78,68,174,66,96,130") return;
  const text = new TextEncoder().encode("tEXtToddlerBoxRevision\0" + mutation);
  const chunk = new Uint8Array(text.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length - 4);
  chunk.set(text, 4);
  let crc = 0xffffffff;
  for (const byte of text) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return { body: new Blob([png.slice(0, -12), chunk, tail]) };
}
export async function savedWork(request, bucket, collection) {
  const kind = collection === "drawings" ? drawing : document;
  const path = "/api/" + collection;
  const url = new URL(request.url);
  if (url.pathname === path && request.method === "GET") {
    const page = await bucket.list({
      prefix: kind.prefix,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: 100,
      include: ["customMetadata"],
    });
    return json({
      items: page.objects
        .filter((row) => row.key.endsWith(kind.suffix) && uuid.test(row.key.slice(kind.prefix.length, -kind.suffix.length)))
        .map((row) => metadata(row, kind)),
      cursor: page.truncated ? page.cursor : null,
    });
  }
  const id = url.pathname.slice(path.length + 1);
  if (!uuid.test(id)) return json({ error: "Unknown picture" }, 404);
  if (request.method === "PUT") {
    if (!requireSameOrigin(request, url))
      return json({ error: "Invalid origin" }, 403);
    return put(request, bucket, id, kind);
  }
  if (request.method !== "GET")
    return json({ error: "Unsupported method" }, 405);
  const object = await bucket.get(kind.prefix + id + kind.suffix);
  if (!object) return json({ error: "Unknown picture" }, 404);
  return respond(object.body, {
    headers: {
      "Content-Type": kind.type,
      ...(object.customMetadata?.revision && { "X-Revision": object.customMetadata.revision }),
    },
  });
}
