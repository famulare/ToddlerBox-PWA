import { getPhoto, listPhotos, type PhotoEntry } from "./photo-library.js";
import { normalizeSettings, type Settings } from "./settings.js";
import { createRail, onPageLeave, railButton } from "./ui.js";

export function openPhotos(
  root: HTMLElement,
  options: Settings["photos"] = {},
): () => void {
  const { showArrows } = normalizeSettings({ photos: options }).photos;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const activity = document.createElement("section");
  activity.className = "photos-activity";
  activity.setAttribute("aria-label", "Photos");
  const rail = createRail("Photo thumbnails");
  rail.classList.add("photos-rail");

  const stage = document.createElement("section");
  stage.className = "photos-stage";
  stage.setAttribute("aria-label", "Photo viewer");
  stage.tabIndex = 0;
  const mainPhoto = new Image();
  mainPhoto.className = "photos-image";
  mainPhoto.draggable = false;
  mainPhoto.hidden = true;
  const empty = document.createElement("div");
  empty.className = "photos-empty";
  empty.hidden = true;
  const icon = new Image();
  icon.alt = "";
  icon.src = "/icons/photos.png";
  const caption = document.createElement("p");
  caption.textContent = "No photos yet";
  empty.append(icon, caption);

  function arrow(label: string, direction: number) {
    const control = document.createElement("button");
    control.type = "button";
    control.className =
      direction < 0
        ? "photos-arrow photos-previous"
        : "photos-arrow photos-next";
    control.setAttribute("aria-label", label);
    control.hidden = true;
    control.addEventListener("click", () => move(direction), { signal });
    return control;
  }

  const previous = arrow("Previous photo", -1);
  const next = arrow("Next photo", 1);
  stage.append(mainPhoto, empty, previous, next);
  activity.append(rail, stage);
  root.replaceChildren(activity);

  let photos: PhotoEntry[] = [];
  let selected: PhotoEntry | undefined;
  let activeUrl: string | undefined;
  let selection = 0;
  let refresh = 0;
  let swipe: { id: number; x: number; y: number } | undefined;
  const thumbnails = new Map<
    HTMLButtonElement,
    { blob: Blob; image: HTMLImageElement; url?: string }
  >();

  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!(target instanceof HTMLButtonElement)) continue;
        const item = thumbnails.get(target);
        if (!item) continue;
        if (isIntersecting && !item.url) {
          item.url = URL.createObjectURL(item.blob);
          item.image.src = item.url;
        } else if (!isIntersecting && item.url) {
          item.image.removeAttribute("src");
          URL.revokeObjectURL(item.url);
          item.url = undefined;
        }
      }
    },
    { root: rail, rootMargin: "220px 0px" },
  );

  function clearThumbnails() {
    observer.disconnect();
    for (const item of thumbnails.values())
      if (item.url) URL.revokeObjectURL(item.url);
    thumbnails.clear();
  }

  function clearPhoto() {
    mainPhoto.hidden = true;
    mainPhoto.removeAttribute("src");
    if (activeUrl) URL.revokeObjectURL(activeUrl);
    activeUrl = undefined;
  }

  function updateSelected() {
    for (const row of thumbnails.keys())
      row.setAttribute("aria-pressed", String(row.dataset.id === selected?.id));
  }

  async function select(photo: PhotoEntry) {
    const turn = ++selection;
    selected = photo;
    clearPhoto();
    updateSelected();
    rail.querySelector('button[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    try {
      const blob = await getPhoto(photo.id);
      if (signal.aborted || turn !== selection || !blob) return;
      const url = URL.createObjectURL(blob);
      activeUrl = url;
      mainPhoto.alt = photo.name;
      mainPhoto.src = url;
      await mainPhoto.decode();
      if (!signal.aborted && turn === selection) mainPhoto.hidden = false;
    } catch (error) {
      if (!signal.aborted && turn === selection) {
        console.warn("Photo unavailable", error);
        clearPhoto();
      }
    }
  }

  function move(direction: number) {
    if (!selected || photos.length < 2) return;
    const index = photos.findIndex((photo) => photo.id === selected?.id);
    const offset = (index + direction + photos.length) % photos.length;
    void select(photos[offset]);
  }

  async function reload() {
    const turn = ++refresh;
    const ordered = await listPhotos().catch((error: unknown) => {
      if (!signal.aborted) console.warn("Photo catalog unavailable", error);
      return null;
    });
    if (signal.aborted || turn !== refresh || !ordered) return;
    empty.hidden = ordered.length > 0;
    previous.hidden = next.hidden = !showArrows || ordered.length < 2;
    if (
      photos.length === ordered.length &&
      ordered.every(
        (photo, i) =>
          photos[i].id === photo.id && photos[i].modified === photo.modified,
      )
    )
      return;

    const current = selected;
    const scroll = rail.scrollTop;
    clearThumbnails();
    photos = ordered;
    const fragment = document.createDocumentFragment();
    for (const photo of ordered) {
      const row = railButton(photo.name, () => void select(photo));
      row.dataset.id = photo.id;
      const image = new Image();
      image.alt = "";
      row.replaceChildren(image);
      thumbnails.set(row, { blob: photo.thumbnail, image });
      observer.observe(row);
      fragment.append(row);
    }
    rail.replaceChildren(fragment);
    rail.scrollTop = scroll;
    const retained = ordered.find((photo) => photo.id === current?.id);
    if (retained && retained.modified === current?.modified) {
      updateSelected();
    } else if (retained || ordered.length) {
      void select(retained ?? ordered[0]);
    } else {
      selection++;
      selected = undefined;
      clearPhoto();
    }
  }

  stage.addEventListener("pointerdown", (event) => {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      (event.target as Element).closest("button")
    )
      return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
    stage.setPointerCapture(event.pointerId);
  }, { signal });
  stage.addEventListener("pointerup", (event) => {
    if (swipe?.id !== event.pointerId) return;
    const x = event.clientX - swipe.x;
    const y = event.clientY - swipe.y;
    swipe = undefined;
    if (Math.abs(x) > 80 && Math.abs(x) > Math.abs(y)) move(x < 0 ? 1 : -1);
  }, { signal });
  function cancelSwipe(event: PointerEvent) {
    if (swipe?.id === event.pointerId) swipe = undefined;
  }
  stage.addEventListener("pointercancel", cancelSwipe, { signal });
  stage.addEventListener("lostpointercapture", cancelSwipe, { signal });
  document.addEventListener("keydown", (event) => {
    const direction =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    move(direction);
  }, { signal });

  onPageLeave(signal, () => { swipe = undefined; });
  window.addEventListener("toddlerbox-photos", () => void reload(), { signal });
  void reload();

  return () => {
    lifetime.abort();
    clearThumbnails();
    clearPhoto();
    activity.remove();
  };
}
