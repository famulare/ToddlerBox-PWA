import { catalog, documentLibrary } from "./library.js";
import { listPhotos, syncPhotos } from "./photo-library.js";
import { HttpError, SignInRequired, listPaginated, request } from "./http.js";
import { renderScaledImage } from "./media.js";
import { isOfflineShellReady } from "./offline.js";
import {
  normalizeSettings,
  READING_WORD_SETS,
  refreshSettings,
  saveLocalSettings,
  settings,
} from "./settings.js";
import { lastSyncProblem, lastSyncTime } from "./sync.js";

const byId = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const notice = byId("notice"),
  unlock = byId<HTMLFormElement>("unlock"),
  family = byId("family");
const key = byId<HTMLInputElement>("key"),
  lock = byId<HTMLButtonElement>("lock");
const works = byId("works"),
  album = byId("album"),
  device = byId("device");
const files = byId<HTMLInputElement>("files"),
  results = byId("results");
const prefs = byId<HTMLFormElement>("preferences");
const all = byId<HTMLInputElement>("all"),
  zip = byId<HTMLButtonElement>("zip");
type Row = { id: string; modified: string; name?: string; preview?: string };
type Access = "locked" | "sign-in" | "online" | "offline";
const lockPending = "toddlerbox-parent-lock-pending";
let access: Access = "locked";
let hadSession = false;
let workToken = 0;
let albumToken = 0;
let deviceToken = 0;
let sessionToken = 0;
const groupInputs: HTMLInputElement[] = [];
for (const { id, label: name } of READING_WORD_SETS) {
  const label = document.createElement("label"),
    input = document.createElement("input");
  input.type = "checkbox";
  input.value = id;
  label.append(input, name);
  byId("groups").append(label);
  groupInputs.push(input);
}
function setAccess(next: Access) {
  byId("starting").hidden = true;
  const previous = access;
  access = next;
  workToken++;
  albumToken++;
  deviceToken++;
  unlock.hidden = next !== "locked";
  byId("sign-in").hidden = next !== "sign-in";
  const showFamily = next === "online" || next === "offline";
  family.hidden = !showFamily;
  lock.hidden = next !== "online";
  byId("sections").hidden = next !== "online";
  device.hidden = !showFamily;
  if (next === "online") {
    hadSession = true;
    selectPanel("work");
  } else {
    works.replaceChildren();
    album.replaceChildren();
    results.replaceChildren();
    if (previous !== next) key.value = "";
    selectPanel("options");
  }
}
async function api(path: string, init?: RequestInit) {
  const token = sessionToken;
  try {
    return await request(path, init);
  } catch (error) {
    if (error instanceof HttpError && error.status === 401 && token === sessionToken) {
      ++sessionToken;
      hadSession = false;
      if (error instanceof SignInRequired) {
        setAccess("sign-in");
        throw error;
      }
      setAccess("locked");
      throw Error("Unlock the parent page to continue.");
    }
    throw error;
  }
}
function report(error: unknown) {
  notice.textContent =
    error instanceof Error ? error.message : "Could not connect.";
}
async function rows(collection: string): Promise<Row[]> {
  const items = await listPaginated<Row>("/api/" + collection, api);
  return items.sort((a, b) => b.modified.localeCompare(a.modified));
}
function image(src: string, label: string) {
  const img = new Image();
  img.alt = label;
  img.loading = "lazy";
  img.src = src;
  return img;
}
function link(href: string, text: string) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  a.onclick = (event) => {
    event.preventDefault();
    void download(href).catch(report);
  };
  return a;
}
async function download(path: string, init?: RequestInit) {
  const token = sessionToken;
  const response = await api(path, init);
  const blob = await response.blob();
  if (token !== sessionToken || access !== "online") return;
  const name = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1];
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name || "ToddlerBox";
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
byId<HTMLFormElement>("exports").onsubmit = (event) => {
  event.preventDefault();
  const selected = [...works.querySelectorAll<HTMLInputElement>("[name=file]:checked")];
  if (!selected.length) return;
  const body = new URLSearchParams();
  for (const input of selected) body.append("file", input.value);
  void download("/api/parent/zip", { method: "POST", body }).catch(report);
};

function card() {
  const el = document.createElement("article");
  el.className = "card";
  return el;
}
function selection() {
  const boxes = works.querySelectorAll<HTMLInputElement>("[name=file]");
  const count = [...boxes].filter((box) => box.checked).length;
  zip.disabled = !count;
  all.checked = count > 0 && count === boxes.length;
  all.indeterminate = count > 0 && count !== boxes.length;
}
works.onchange = selection;
all.onchange = () => {
  for (const b of works.querySelectorAll<HTMLInputElement>("input"))
    b.checked = all.checked;
  selection();
};
async function showDevice(remotePhotos: Row[] = []) {
  const token = ++deviceToken;
  const [localDrawings, localDocs, localPhotos, shellReady] = await Promise.all([
    catalog(), documentLibrary.catalog(), listPhotos(), isOfflineShellReady(),
  ]);
  if (token !== deviceToken) return;
  const pending = [...localDrawings, ...localDocs].filter((item) => item.pending).length;
  const cachedIds = new Set(localPhotos.map((item) => item.id));
  const missing = remotePhotos.filter((item) => !cachedIds.has(item.id)).length;
  const lastSync = lastSyncTime(), problem = lastSyncProblem();
  const noun = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");
  device.textContent =
    "This browser has " + noun(pending, "pending save") + " and " +
    noun(localPhotos.length, "cached photo") + ". " +
    (missing ? noun(missing, "photo") + " waiting to download. " : "") +
    (shellReady
      ? "Offline activities installed. "
      : "Open the child launcher online to install offline activities. ") +
    (lastSync ? "Last successful sync " + new Date(lastSync).toLocaleString() + "." : "") +
    (problem ? " " + problem : "");
}

async function showWork() {
  const token = ++workToken;
  const [drawings, docs, photos] = await Promise.all([
    rows("drawings"), rows("documents"), rows("photos"),
  ]);
  if (token !== workToken) return;
  void showDevice(photos).catch(report);
  const content = document.createDocumentFragment();
  const items = [
    ...drawings.map((row) => ({ ...row, kind: "drawings" })),
    ...docs.map((row) => ({ ...row, kind: "documents" })),
  ];
  for (const item of items.sort((a, b) =>
    b.modified.localeCompare(a.modified),
  )) {
    const el = card(),
      label = document.createElement("label"),
      input = document.createElement("input");
    const title = item.kind === "drawings" ? "Drawing" : "Typing";
    const path = item.kind + "/" + item.id,
      download = "/api/parent/download/" + path;
    input.type = "checkbox";
    input.name = "file";
    input.value = path;
    label.append(input, " " + title);
    if (item.kind === "drawings")
      el.append(image("/api/" + path, "Drawing preview"));
    else {
      const preview = document.createElement("div");
      preview.className = "preview";
      preview.textContent = item.preview === undefined ? "Typing page" : item.preview || "Blank page";
      el.append(preview);
      if (item.preview === undefined)
        void api("/api/" + path)
          .then((response) => response.json())
          .then((value) => {
            if (token === workToken) preview.textContent = value.preview || "Blank page";
          })
          .catch(() => {});

    }
    const date = document.createElement("small");
    date.textContent = new Date(item.modified).toLocaleString();
    el.append(
      label,
      date,
      link(download, "Download " + (item.kind === "drawings" ? "PNG" : "text")),
    );
    if (item.kind === "documents")
      el.append(link(download + "?rich", "Download styled JSON"));
    content.append(el);
  }
  if (!items.length)
    content.append("Synced drawings and typing pages will appear here.");
  works.replaceChildren(content);
  selection();
}
async function showAlbum() {
  const token = ++albumToken;
  const items = await rows("photos");
  if (token !== albumToken) return;
  album.replaceChildren(
    ...items.map((item) => {
      const el = card(),
        name = item.name || "Photo";
      el.append(image("/api/photos/" + item.id, name), name);
      return el;
    }),
  );
}
function field(name: string) {
  return prefs.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
}
function check(name: string) {
  return field(name) as HTMLInputElement;
}
function loadOptions(raw: unknown) {
  const value = normalizeSettings(raw);
  field("reading-mode").value = value.reading.mode;
  field("letter-case").value = value.reading.letterCase;
  field("letter-audio").value = value.reading.letterAudio;
  const wordSets = new Set<string>(value.reading.wordSets);
  for (const box of groupInputs) box.checked = wordSets.has(box.value);
  field("reading-volume").value = String(value.reading.volume);
  field("math-mode").value = value.math.mode;
  field("maximum").value = String(value.math.maxNumber);
  field("weight").value = String(value.math.lowNumberWeight);
  field("math-volume").value = String(value.math.volume);
  check("autoplay").checked = value.music.autoplay;
  field("music-volume").value = String(value.music.volume);
  field("latency").value = String(value.music.latencyMs);
  check("arrows").checked = value.photos.showArrows;
}
prefs.onsubmit = async (e) => {
  e.preventDefault();
  const wordSets = groupInputs
    .filter((box) => box.checked)
    .map((box) => box.value);
  if (!wordSets.length) {
    notice.textContent = "Choose at least one word set.";
    return;
  }
  const value = normalizeSettings({
    reading: {
      mode: field("reading-mode").value,
      letterCase: field("letter-case").value,
      letterAudio: field("letter-audio").value,
      wordSets,
      volume: +field("reading-volume").value,
    },
    math: {
      mode: field("math-mode").value,
      maxNumber: +field("maximum").value,
      lowNumberWeight: +field("weight").value,
      volume: +field("math-volume").value,
    },
    music: {
      autoplay: check("autoplay").checked,
      volume: +field("music-volume").value,
      latencyMs: +field("latency").value,
    },
    photos: { showArrows: check("arrows").checked },
  });
  try {
    if (access === "offline") {
      loadOptions(saveLocalSettings(value));
      notice.textContent = "Settings saved on this device until it reconnects.";
      return;
    }
    if (access !== "online") return;
    await api("/api/parent/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    });
    saveLocalSettings(value);
    notice.textContent =
      "Settings saved. Reopen the activity after the device connects.";
  } catch (err) {
    report(err);
  }
};
async function normalize(file: File) {
  if (
    !/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type) &&
    !/\.(jpe?g|png|webp|gif|hei[cf])$/i.test(file.name)
  )
    throw Error("Unsupported photo format");
  if (file.size > 40 * 1024 * 1024) throw Error("Photo exceeds 40 MiB");
  return renderScaledImage(file, 2560, "image/jpeg", 0.88, 250_000_000);
}
files.onchange = async () => {
  const chosen = Array.from(files.files || []);
  files.disabled = true;
  results.replaceChildren();
  try {
    for (const file of chosen) {
      const li = document.createElement("li");
      results.append(li);
      li.textContent = file.name + " — importing…";
      try {
        const blob = await normalize(file);
        if (access !== "online") return;
        const reply = await (
          await api("/api/parent/photos?name=" + encodeURIComponent(file.name), {
            method: "POST",
            body: blob,
          })
        ).json();
        li.textContent =
          file.name + (reply.added ? " — added" : " — already in Photos");
      } catch (err) {
        if (access !== "online") {
          report(err);
          return;
        }
        li.textContent =
          file.name +
          " — " +
          (err instanceof Error ? err.message : "Import failed");
      }
    }
    await showAlbum();
    void syncPhotos().catch(report);
  } catch (err) {
    report(err);
  } finally {
    files.value = "";
    files.disabled = false;
  }
};
const panels = [...document.querySelectorAll<HTMLButtonElement>("[data-panel]")];
function selectPanel(id: string) {
  for (const section of ["work", "photos", "options"])
    byId(section).hidden = section !== id;
  for (const button of panels)
    button.setAttribute("aria-pressed", String(button.dataset.panel === id));
}
for (const button of panels) button.onclick = () => {
  const id = button.dataset.panel!;
  selectPanel(id);
  notice.textContent = "";
  if (id === "photos") void showAlbum().catch(report);
};

async function open() {
  setAccess("online");
  notice.textContent = "";
  loadOptions(settings());
  const token = sessionToken;
  await Promise.all([
    showWork(),
    refreshSettings().then((value) => {
      if (access === "online" && token === sessionToken) loadOptions(value);
    }),
  ]);
}

function openOffline() {
  setAccess("offline");
  notice.textContent = "Offline. Activity settings apply on this device until it reconnects. Unlock, photo import, and downloads require a connection.";
  loadOptions(settings());
  void showDevice().catch(report);
}

async function sendLock(keepalive = false) {
  await request("/api/parent/lock", {
    method: "POST",
    keepalive,
    signal: AbortSignal.timeout(keepalive ? 1200 : 10000),
  });
  localStorage.removeItem(lockPending);
  hadSession = false;
}

async function checkSession() {
  const token = ++sessionToken;
  if (!navigator.onLine) {
    openOffline();
    return;
  }
  try {
    if (localStorage.getItem(lockPending)) await sendLock();
    await request("/api/parent/session");
  } catch (error) {
    if (token !== sessionToken) return;
    if (error instanceof HttpError) {
      setAccess(error instanceof SignInRequired ? "sign-in" : "locked");
      if (error instanceof SignInRequired || error.status !== 401) report(error);
      else notice.textContent = "";
    } else {
      openOffline();
    }
    return;
  }
  if (token === sessionToken) await open();
}

byId("refresh").onclick = () => { void showWork().catch(report); };

unlock.onsubmit = async (event) => {
  event.preventDefault();
  try {
    ++sessionToken;
    if (localStorage.getItem(lockPending)) await sendLock();
    await request("/api/parent/unlock", { method: "POST", body: key.value });
    key.value = "";
    await open();
  } catch (error) {
    if (error instanceof SignInRequired) setAccess("sign-in");
    report(error);
  }
};

byId("parent-home").onclick = async () => {
  ++sessionToken;
  setAccess("locked");
  try {
    if (hadSession) {
      localStorage.setItem(lockPending, "1");
      if (navigator.onLine) await sendLock(true);
    }
  } catch (error) {
    console.warn("Parent lock will retry when connected", error);
  } finally {
    location.replace("/");
  }
};
lock.onclick = async () => {
  ++sessionToken;
  localStorage.setItem(lockPending, "1");
  setAccess("locked");
  try {
    await sendLock();
    notice.textContent = "Locked.";
  } catch (error) {
    report(error);
  }
};

addEventListener("offline", () => {
  ++sessionToken;
  openOffline();
});
addEventListener("online", () => { void checkSession().catch(report); });
void checkSession().catch(report);
