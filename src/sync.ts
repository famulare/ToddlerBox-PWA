import * as library from "./library.js";
import { request, listPaginated, HttpError } from "./http.js";
import { makeThumbnail } from "./media.js";
import { syncPhotos } from "./photo-library.js";
import { refreshSettings } from "./settings.js";

async function synchronize(
  store: ReturnType<typeof library.createWorkStore>,
  endpoint: string,
  contentType: string,
  preview: (blob: Blob) => Promise<ArrayBuffer>,
) {
  const writer = await store.writerId();
  for (const row of await store.catalog()) {
    if (!row.pending) continue;
    const item = await store.prepare(row.id);
    if (!item) continue;
    let response;
    try {
      response = await request(
        endpoint + "/" + (item.remoteId ?? item.id),
        {
          method: "PUT",
          body: item.png,
          headers: {
            "Content-Type": contentType,
            "X-Writer": writer,
            "X-Mutation": item.revision,
            ...(item.remoteRevision
              ? { "X-Base-Revision": item.remoteRevision }
              : {}),
          },
        },
      );
    } catch (error) {
      if (error instanceof HttpError && [400, 409, 413, 415, 422].includes(error.status)) {
        await store.rejectSnapshot(item);
        continue;
      }
      throw error;
    }
    const result = await response.json();
    if (
      result.revision !== item.revision ||
      ![item.remoteId ?? item.id, item.revision].includes(result.id)
    )
      throw Error("Unrecognized save acknowledgement");
    await store.acknowledge(item, result.id);
  }
  const known = new Map(
    (await store.catalog()).map((entry) => [entry.remoteId, entry]),
  );
  type Remote = { id: string; revision: string; modified: string };
  for (const remote of await listPaginated<Remote>(endpoint)) {
    const local = known.get(remote.id);
    if (local?.pending || local?.remoteRevision === remote.revision) continue;
    const response = await request(endpoint + "/" + remote.id),
      revision = response.headers.get("X-Revision");
    if (!revision) throw Error("Missing image revision");
    const blob = await response.blob();
    await store.importRemote({
      id: crypto.randomUUID(),
      remoteId: remote.id,
      revision,
      remoteRevision: revision,
      png: await blob.arrayBuffer(),
      thumbnail: await preview(blob),
      modified: Date.parse(remote.modified),
      pending: false,
    });
  }

}

// Only the child shell starts polling. Importing storage helpers on the parent page is inert.
let reportSignIn: (needed: boolean) => void = () => {};
let started = false, running = false, authPaused = false;
let timer: number | undefined, due = Infinity, resyncWait = Infinity;
let wakeGeneration = 0;
let nextAttempt = 0, delay = 2000, nextFamilyRefresh = 0;

export function lastSyncProblem() {
  return localStorage.getItem("toddlerbox-sync-problem");
}
export function lastSyncTime() {
  return localStorage.getItem("toddlerbox-last-sync");
}
export function syncSoon(wait = 1500) {
  if (!started || authPaused || !navigator.onLine || document.hidden) return;
  if (running) {
    resyncWait = Math.min(resyncWait, wait);
    return;
  }
  const at = Math.max(Date.now() + wait, nextAttempt);
  if (timer !== undefined && due <= at) return;
  clearTimeout(timer);
  due = at;
  timer = window.setTimeout(run, Math.max(0, at - Date.now()));
}

async function run() {
  timer = undefined;
  if (running || !navigator.onLine || document.hidden) return;
  running = true;
  const generation = wakeGeneration;
  let wait = 30000;
  try {
    await navigator.locks.request("toddlerbox-sync", { ifAvailable: true }, async lock => {
      if (!lock) { wait = 2000; return; }
      const work = [
        synchronize(library, "/api/drawings", "image/png", makeThumbnail),
        synchronize(library.documentLibrary, "/api/documents", "application/json", async blob => {
          const { preview } = JSON.parse(await blob.text());
          return new TextEncoder().encode(String(preview ?? "").slice(0, 150)).buffer;
        }),
      ];
      const refreshFamily = Date.now() >= nextFamilyRefresh;
      if (refreshFamily) {
        work.push(syncPhotos(), refreshSettings().then(() => {}));
      }
      const results = await Promise.allSettled(work);
      const errors = results.filter(result => result.status === "rejected");
      if (generation === wakeGeneration && errors.some(result => result.reason instanceof HttpError && result.reason.authExpired)) {
        authPaused = true;
        reportSignIn(true);
      }
      if (errors.length) throw errors[0].reason;
      if (refreshFamily && generation === wakeGeneration) nextFamilyRefresh = Date.now() + 30000;
      localStorage.removeItem("toddlerbox-sync-problem");
      reportSignIn(false);
      localStorage.setItem("toddlerbox-last-sync", new Date().toISOString());
    });
    nextAttempt = 0;
    delay = 2000;
  } catch (error) {
    if (generation === wakeGeneration) {
      const reason = authPaused ? "Sign in from Home to resume sync."
        : error instanceof HttpError ? "Sync will retry (HTTP " + error.status + ")."
        : "Sync could not finish on this device and will retry.";
      localStorage.setItem("toddlerbox-sync-problem", reason);
      nextAttempt = Date.now() + delay;
      wait = delay;
      delay = Math.min(delay * 2, 120000);
    }
  } finally {
    running = false;
    wait = Math.min(wait, resyncWait);
    resyncWait = Infinity;
    syncSoon(wait);
  }
}
export function refreshFamilyLibrary() {
  nextFamilyRefresh = 0;
  syncSoon(0);
}
export function startSync(showSignIn: (needed: boolean) => void) {
  if (started) return;
  started = true;
  reportSignIn = showSignIn;
  function wake() {
    wakeGeneration++;
    clearTimeout(timer);
    timer = undefined;
    nextAttempt = 0;
    delay = 2000;
    authPaused = false;
    refreshFamilyLibrary();
  }
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", wake);
  wake();
}
