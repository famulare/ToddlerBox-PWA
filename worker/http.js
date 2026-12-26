export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function respond(body, { status = 200, headers = {} } = {}) {
  return new Response(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
export function json(value, status = 200) {
  return respond(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
export function requireSameOrigin(request, url) {
  return request.headers.get("Origin") === url.origin;
}

// Apply the same limit whether or not the client gave a length.
export async function readLimitedBytes(request, max) {
  if (Number(request.headers.get("Content-Length")) > max)
    return { status: 413, error: "Body too large" };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: "Missing body" };
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > max) {
      await reader.cancel();
      return { status: 413, error: "Body too large" };
    }
    chunks.push(value);
  }
  if (!size) return { status: 400, error: "Missing body" };
  return { bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()) };
}
