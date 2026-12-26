// Parent uploads normalize photos into immutable JPEG objects. The child browses read-only.
import { json, respond } from "./http.js";

export const validPhotoId = /^[a-f0-9]{64}$/;
export async function photos(request, bucket) {
  if (request.method !== "GET") return respond(null, { status: 405 });
  const url = new URL(request.url);
  if (url.pathname === "/api/photos") {
    const page = await bucket.list({
      prefix: "photos/",
      limit: 100,
      cursor: url.searchParams.get("cursor") || undefined,
      include: ["customMetadata"],
    });
    return json(
      {
        items: page.objects.filter((o) => o.key.endsWith(".jpg") && validPhotoId.test(o.key.slice(7, -4))).map((o) => ({
          id: o.key.slice(7, -4),
          name: o.customMetadata?.name || "Photo",
          modified: o.uploaded.toISOString(),
        })),
        cursor: page.truncated ? page.cursor : null,
      },
    );
  }
  const id = url.pathname.slice("/api/photos/".length);
  if (!validPhotoId.test(id)) return respond(null, { status: 404 });
  const o = await bucket.get("photos/" + id + ".jpg");
  return o
    ? respond(o.body, {
        headers: { "Content-Type": "image/jpeg" },
      })
    : respond(null, { status: 404 });
}
