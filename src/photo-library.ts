import { completed, readStore } from "./idb.js";
import { request, listPaginated } from "./http.js";
import { makeThumbnail } from "./media.js";

export interface PhotoEntry {
  id: string;
  name: string;
  modified: string;
  thumbnail: Blob;
}
const database = new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open("toddlerbox-photos", 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore("photos");
    req.result.createObjectStore("previews", { keyPath: "id" });
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
interface StoredPhoto {
  bytes: ArrayBuffer;
  type: string;
}
type StoredEntry = Omit<PhotoEntry, "thumbnail"> & { thumbnail: ArrayBuffer };
export async function getPhoto(id: string) {
  const stored = await readStore<StoredPhoto | undefined>(
    database,
    "photos",
    id,
  );
  return stored && new Blob([stored.bytes], { type: stored.type });
}
export async function listPhotos() {
  return (await readStore<StoredEntry[]>(database, "previews"))
    .map((row) => ({
      ...row,
      thumbnail: new Blob([row.thumbnail], { type: "image/png" }),
    }))
    .sort(
      (a, b) =>
        b.modified.localeCompare(a.modified) || a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
}
export async function cachePhoto(entry: PhotoEntry, blob: Blob) {
  const [bytes, preview] = await Promise.all([
    blob.arrayBuffer(),
    entry.thumbnail.arrayBuffer(),
  ]);
  const tx = (await database).transaction(["photos", "previews"], "readwrite");
  tx.objectStore("photos").put({ bytes, type: blob.type }, entry.id);
  tx.objectStore("previews").put({ ...entry, thumbnail: preview });
  await completed(tx);
  dispatchEvent(new Event("toddlerbox-photos"));
}
let inFlight: Promise<void> | undefined;
export function syncPhotos(): Promise<void> {
  if (!inFlight)
    inFlight = downloadPhotos().finally(() => {
      inFlight = undefined;
    });
  return inFlight;
}
async function downloadPhotos() {
  const keys = (await database).transaction("previews").objectStore("previews").getAllKeys();
  const local = new Set(await new Promise<IDBValidKey[]>((resolve, reject) => {
    keys.onsuccess = () => resolve(keys.result);
    keys.onerror = () => reject(keys.error);
  }));
  const rows = await listPaginated<Omit<PhotoEntry, "thumbnail">>("/api/photos");
  for (const item of rows) {
    if (local.has(item.id)) continue;
    const blob = await (await request("/api/photos/" + item.id)).blob();
    const thumbnail = new Blob([await makeThumbnail(blob)], { type: "image/png" });
    await cachePhoto({ ...item, thumbnail }, blob);
  }
}
