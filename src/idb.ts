export function completed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Storage write aborted"));
  });
}

export async function readStore<T>(
  database: Promise<IDBDatabase>,
  store: string,
  key?: string,
): Promise<T> {
  const db = await database;
  const table = db.transaction(store).objectStore(store);
  const request = key === undefined ? table.getAll() : table.get(key);
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
