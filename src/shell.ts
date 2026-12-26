import { settings } from "./settings.js";
import { openPaint } from "./paint.js";
import { openReading } from "./reading.js";
import { openMath } from "./math.js";
import { openMusic } from "./music.js";
import { openTyping } from "./typing.js";
import { openPhotos } from "./photos.js";
import { startSync, refreshFamilyLibrary } from "./sync.js";
import { startOffline } from "./offline.js";

// Safari exposes pinch zoom as a gesture distinct from individual finger input.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, event => event.preventDefault(), {capture: true, passive: false});
}

const launcher = document.getElementById("launcher")!;
const activity = document.getElementById("activity")!;
const root = document.getElementById("activity-root")!;
const home = document.getElementById("home") as HTMLButtonElement;
type Cleanup = () => void | Promise<void>;
const activities: Record<string, (root: HTMLElement) => Cleanup | Promise<Cleanup>> = {
  paint: openPaint,
  photos: (root) => openPhotos(root, settings().photos),
  music: (root) => openMusic(root, settings().music),
  typing: openTyping,
  reading: (root) => openReading(root, settings().reading),
  math: (root) => openMath(root, settings().math),
};
let current = "",
  switching = false;
let cleanup: Cleanup | undefined;

launcher.querySelector(".launcher-grid")!.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button || switching || current || offline.activating()) return;
  cancelHold();
  switching = true;
  try {
    launcher.hidden = true;
    activity.hidden = false;
    root.dataset.app = button.id;
    cleanup = await activities[button.id](root);
    if (button.id === "photos") refreshFamilyLibrary();
    current = button.id;
  } catch (err) {
    activity.hidden = true;
    launcher.hidden = false;
    root.replaceChildren();
    console.error("Activity could not open", err);
  } finally {
    switching = false;
  }
});

home.onclick = async () => {
  if (!current || switching) return;
  switching = true;
  try {
    await cleanup?.();
    activity.hidden = true;
    root.replaceChildren();
    cleanup = undefined;
    launcher.hidden = false;
    document.getElementById(current)?.focus({ preventScroll: true });
    current = "";
  } catch (err) {
    console.error("Activity could not finish saving", err);
  } finally {
    switching = false;
    offline.atHome();
  }
};
const syncSignIn = document.getElementById("sync-sign-in")!;
startSync(needed => { syncSignIn.hidden = !needed; });
const offline = startOffline(() => !current && !switching && !launcher.hidden);

const parentMenu = document.getElementById("parent-menu")!;
const parentHint = document.getElementById("parent-hint")!;
let holdTimer: number | undefined;
let holding: number | string | undefined;

function cancelHold() {
  clearTimeout(holdTimer);
  holding = undefined;
  parentHint.hidden = true;
}
function beginHold(input: number | string) {
  if (holding !== undefined || offline.activating()) return;
  holding = input;
  parentHint.hidden = false;
  holdTimer = window.setTimeout(() => {
    cancelHold();
    location.assign("/parent/");
  }, 3000);
}

parentMenu.addEventListener("pointerdown", event => {
  if (event.isPrimary && event.button === 0) beginHold(event.pointerId);
});
parentMenu.addEventListener("pointermove", event => {
  if (holding === event.pointerId &&
      !parentMenu.contains(document.elementFromPoint(event.clientX, event.clientY))) cancelHold();
});
for (const type of ["pointerup", "pointercancel", "pointerleave"] as const)
  parentMenu.addEventListener(type, event => {
    if (holding === event.pointerId) cancelHold();
  });
parentMenu.addEventListener("contextmenu", event => event.preventDefault());
parentMenu.addEventListener("keydown", event => {
  if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) beginHold(event.key);
  }
});
parentMenu.addEventListener("keyup", event => {
  if (holding === event.key) cancelHold();
});
parentMenu.addEventListener("blur", cancelHold);
window.addEventListener("blur", cancelHold);
document.addEventListener("visibilitychange", cancelHold);
