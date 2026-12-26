import { completed, readStore } from "./idb.js";
// Drawing and typing stores share this durable record format. Keep the legacy
// "pictures", "png" and "thumbnail" names for existing IndexedDB installations.
export interface SavedRecord {
  id: string;
  revision: string;
  png: ArrayBuffer;
  thumbnail: ArrayBuffer;
  modified: number;
  pending: boolean;
  remoteId?: string;
  remoteRevision?: string;
}

export function createWorkStore(name: string) {
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => {
      open.result
        .createObjectStore("pictures", { keyPath: "id" })
        .createIndex("remoteId", "remoteId", { unique: true });
      open.result.createObjectStore("settings");
      open.result.createObjectStore("outbox", { keyPath: "id" });
      open.result.createObjectStore("gallery", { keyPath: "id" });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });

  const currentId = () =>
    readStore<string | undefined>(database, "settings", "current");
  const picture = (id: string) =>
    readStore<SavedRecord | undefined>(database, "pictures", id);
  type GalleryEntry = Omit<SavedRecord, "png">;
  const pictures = () => readStore<GalleryEntry[]>(database, "gallery");

  // Gallery and sync scans need only thumbnails and metadata, even for a large canvas.
  function storePicture(tx: IDBTransaction, item: SavedRecord) {
    const { png, ...entry } = item;
    tx.objectStore("pictures").put(item);
    tx.objectStore("gallery").put(entry);
  }

  async function select(id: string) {
    const tx = (await database).transaction("settings", "readwrite");
    tx.objectStore("settings").put(id, "current");
    await completed(tx);
  }

  async function save(item: SavedRecord, base?: string) {
    const tx = (await database).transaction(
      ["settings", "pictures", "gallery"],
      "readwrite",
    );
    const table = tx.objectStore("pictures");
    const old = table.get(item.id);
    old.onsuccess = () => {
      if (old.result && old.result.revision !== base)
        item.id = crypto.randomUUID();
      else if (old.result) {
        item.remoteId = old.result.remoteId;
        item.remoteRevision = old.result.remoteRevision;
      }
      item.remoteId ??= crypto.randomUUID();
      storePicture(tx, item);
      tx.objectStore("settings").put(item.id, "current");
    };
    await completed(tx);
    return item;
  }

  async function writerId(): Promise<string> {
    const db = await database;
    const tx = db.transaction("settings", "readwrite"),
      store = tx.objectStore("settings");
    const r = store.get("writer");
    let value: string;
    r.onsuccess = () => {
      value = r.result ?? crypto.randomUUID();
      if (!r.result) store.put(value, "writer");
    };
    await completed(tx);
    return value!;
  }

  // Keep the exact in-flight PNG until its acknowledgement has committed locally.
  async function prepare(id: string): Promise<SavedRecord | undefined> {
    const db = await database;
    const tx = db.transaction(["pictures", "outbox"], "readwrite");
    const box = tx.objectStore("outbox"),
      existing = box.get(id);
    let item: SavedRecord | undefined;
    existing.onsuccess = () => {
      if (existing.result && !existing.result.rejected) {
        item = existing.result;
        return;
      }
      const r = tx.objectStore("pictures").get(id);
      r.onsuccess = () => {
        if (r.result?.pending && r.result.revision !== existing.result?.revision) {
          item = r.result;
          box.put(item);
        }
      };
    };
    await completed(tx);
    return item;
  }
  async function rejectSnapshot(item: SavedRecord) {
    const tx = (await database).transaction("outbox", "readwrite");
    const outbox = tx.objectStore("outbox");
    const req = outbox.get(item.id);
    req.onsuccess = () => {
      if (req.result?.revision === item.revision) outbox.put({ ...req.result, rejected: true });
    };
    await completed(tx);
  }

  async function acknowledge(item: SavedRecord, remoteId: string) {
    const db = await database,
      tx = db.transaction(["pictures", "outbox", "gallery"], "readwrite");
    const table = tx.objectStore("pictures"),
      req = table.get(item.id);
    req.onsuccess = () => {
      const latest: SavedRecord = req.result;
      latest.remoteId = remoteId;
      latest.remoteRevision = item.revision;
      latest.pending = latest.revision !== item.revision;
      storePicture(tx, latest);
      tx.objectStore("outbox").delete(item.id);
    };
    await completed(tx);
  }
  async function importRemote(item: SavedRecord) {
    const db = await database,
      tx = db.transaction(["pictures", "gallery"], "readwrite"),
      table = tx.objectStore("pictures");
    const req = table.index("remoteId").get(item.remoteId!);
    req.onsuccess = () => {
      const local: SavedRecord | undefined = req.result;
      if (local?.pending || local?.remoteRevision === item.remoteRevision)
        return;
      item.id = local?.id ?? item.id;
      storePicture(tx, item);
    };
    await completed(tx);
  }
  const catalog = pictures;
  return {
    currentId,
    picture,
    pictures,
    select,
    save,
    writerId,
    prepare,
    rejectSnapshot,
    acknowledge,
    importRemote,
    catalog,
  };
}

export const {
  currentId,
  picture,
  pictures,
  select,
  save,
  writerId,
  prepare,
  rejectSnapshot,
  acknowledge,
  importRemote,
  catalog,
} = createWorkStore("toddlerbox");
export const documentLibrary = createWorkStore("toddlerbox-typing");
