import { createRecall, onPageLeave, railButton } from "./ui.js";
import { syncSoon } from "./sync.js";
import * as library from "./library.js";
import { canvasBlob, loadImage } from "./media.js";

export async function openPaint(root: HTMLElement): Promise<() => Promise<void>> {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const app = document.createElement("section");
  app.className = "paint-app";
  app.hidden = true;
  app.innerHTML = `
      <aside aria-label="Paint tools">
        <div id="tools"></div>
        <div id="sizes"></div>
        <div id="palette"></div>
        <div id="actions">
          <button id="recall" aria-label="Recall">
            <canvas width="192" height="144" aria-hidden="true"></canvas>
          </button>
          <button id="new">New</button>
          <button id="undo" disabled>Undo</button>
          <button id="redo" disabled>Redo</button>
        </div>
      </aside>
      <section id="paper">
        <canvas
          id="canvas"
          width="1024"
          height="768"
          aria-label="Drawing paper"
        ></canvas>
      </section>
    `;
  root.append(app);
  const recall = createRecall(app, "Recall pictures", signal, closeGallery);
  const gallery = recall.rail;
  gallery.id = "gallery";
  recall.shade.id = "shade";
  gallery.classList.add("paint-gallery");

  function el<T extends HTMLElement = HTMLElement>(id: string) {
    return app.querySelector<T>("#" + id)!;
  }
  const canvas = el<HTMLCanvasElement>("canvas");
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const colors = [
    "#000000",
    "#ffffff",
    "#dc143c",
    "#ff7f00",
    "#ffd700",
    "#228b22",
    "#4169e1",
    "#8a2be2",
    "#ff69b4",
    "#d2691e",
    "#696969",
    "#00bfff",
    "#9acd32",
    "#a52a2a",
  ];
  const names = [
    "Black",
    "White",
    "Crimson",
    "Orange",
    "Gold",
    "Green",
    "Blue",
    "Violet",
    "Pink",
    "Chocolate",
    "Gray",
    "Sky blue",
    "Yellow green",
    "Brown",
  ];
  let color = colors[0],
    tool = "brush_round",
    size = 12;
  let id: string = crypto.randomUUID(),
    revision: string | undefined;
  let generation = 0,
    saved = 0,
    busy = false;
  let write: Promise<void> = Promise.resolve();
  let transitionWork: Promise<void> | undefined;
  const undo: ImageData[] = [];
  const redo: ImageData[] = [];
  const undoButton = el<HTMLButtonElement>("undo");
  const redoButton = el<HTMLButtonElement>("redo");
  const preview = el("recall").querySelector("canvas")!;
  const previewCtx = preview.getContext("2d", { alpha: false })!;

  function updateActions() {
    previewCtx.drawImage(canvas, 0, 0, preview.width, preview.height);
    undoButton.disabled = undo.length === 0;
    redoButton.disabled = redo.length === 0;
  }

  let finger: number | undefined,
    x = 0,
    y = 0;
  let timer: number | undefined;
  let warmTimer: number | undefined;
  let urls: string[] = [];
  const snapshot = (width = canvas.width) => {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = Math.round((width * canvas.height) / canvas.width);
    c.getContext("2d")!.drawImage(canvas, 0, 0, c.width, c.height);
    return c;
  };
  function save() {
    clearTimeout(timer);
    write = write
      .catch(() => {})
      .then(async () => {
        if (saved === generation) return;
        const checkpoint = generation;
        const thumbnail = snapshot(128);
        const [full, thumb] = await Promise.all([
          canvasBlob(canvas),
          canvasBlob(thumbnail).finally(() => {
            thumbnail.width = thumbnail.height = 0;
          }),
        ]);
        const item = await library.save(
          {
            id,
            revision: crypto.randomUUID(),
            png: await full.arrayBuffer(),
            thumbnail: await thumb.arrayBuffer(),
            pending: true,
            modified: Date.now(),
          },
          revision,
        );
        id = item.id;
        revision = item.revision;
        saved = checkpoint;
        syncSoon();
      });
    return write;
  }
  function report(error: unknown) {
    console.error("ToddlerBox could not complete the operation", error);
  }
  function saveSoon() {
    clearTimeout(timer);
    timer = window.setTimeout(() => save().catch(report), 250);
  }
  function blank() {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  let preparedUndo: ImageData | undefined;
  function warmUndo() {
    if (!preparedUndo && finger === undefined)
      preparedUndo = ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  function currentPixels() {
    return preparedUndo ?? ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  function remember() {
    if (undo.length === 10) undo.shift();
    undo.push(currentPixels());
    redo.length = 0;
    preparedUndo = undefined;
  }
  function end() {
    if (finger === undefined) return;
    const pointer = finger;
    finger = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    updateActions();
    clearTimeout(warmTimer);
    warmTimer = window.setTimeout(warmUndo, 0);
    saveSoon();
  }
  function transition(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    end();
    transitionWork = save()
      .then(action)
      .catch(report)
      .finally(() => {
        busy = false;
        transitionWork = undefined;
      });
  }
  async function load(next: string) {
    const item = await library.picture(next);
    const img = item ? await loadImage(new Blob([item.png], { type: "image/png" })) : undefined;
    await library.select(next);
    blank();
    if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    id = next;
    revision = item?.revision;
    generation = saved = 0;
    undo.length = 0;
    redo.length = 0;
    preparedUndo = undefined;
    updateActions();
    warmUndo();
  }
  function closeGallery() {
    gallery.replaceChildren();
    urls.forEach(URL.revokeObjectURL);
    urls = [];
  }
  function option(
    group: string,
    label: string,
    selected: boolean,
    choose: () => void,
    icon?: string,
    swatch?: string,
  ) {
    const b = document.createElement("button");
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-pressed", String(selected));
    if (icon) {
      const img = new Image();
      img.alt = "";
      img.src = "/icons/" + icon + ".png";
      b.append(img);
    }
    if (swatch) b.style.backgroundColor = swatch;
    b.onclick = () => {
      if (busy || finger !== undefined) return;
      choose();
      for (const child of el(group).children)
        child.setAttribute("aria-pressed", String(child === b));
    };
    el(group).append(b);
  }
  ["brush_round", "fountain_pen", "eraser", "paint_bucket"].forEach((t, i) =>
    option(
      "tools",
      ["Brush", "Fountain pen", "Eraser", "Fill"][i],
      i === 0,
      () => (tool = t),
      t,
    ),
  );
  [4, 12, 28].forEach((v, i) =>
    option(
      "sizes",
      ["Thin", "Medium", "Thick"][i],
      i === 1,
      () => (size = v),
      ["line_thin", "line_medium", "line_fat"][i],
    ),
  );
  colors.forEach((c, i) =>
    option("palette", names[i], i === 0, () => (color = c), undefined, c),
  );

  // The solid brush color beside a smoothed edge tells us how much ink covered
  // that pixel. Preserve that coverage when changing the background underneath.
  const inks = new Map<number, Uint8Array>();
  const packedColors = new Map<string, number>();
  for (const hex of colors) {
    const rgb = parseInt(hex.slice(1), 16);
    const bytes = Uint8Array.of(rgb >> 16, rgb >> 8, rgb, 255);
    const packed = new Uint32Array(bytes.buffer)[0];
    inks.set(packed, bytes);
    packedColors.set(hex, packed);
  }

  function recolorEdge(
    image: ImageData, source: Uint32Array, i: number,
    background: Uint8ClampedArray, paint: Uint8Array,
  ) {
    const { width, height, data } = image;
    const x = i % width, y = Math.floor(i / width);
    const offset = 4 * i;
    const dr = data[offset] - background[0];
    const dg = data[offset + 1] - background[1];
    const db = data[offset + 2] - background[2];
    let bestError = 4, bestCoverage = 0;
    for (let row = Math.max(0, y - 2); row <= Math.min(height - 1, y + 2); row++) {
      for (let col = Math.max(0, x - 2); col <= Math.min(width - 1, x + 2); col++) {
        const j = row * width + col;
        const packed = source[j];
        const ink = inks.get(packed);
        if (!ink) continue;
        // A single gray antialias pixel can match a palette swatch by chance.
        const solid = (col > 0 && source[j - 1] === packed) ||
          (col + 1 < width && source[j + 1] === packed) ||
          (row > 0 && source[j - width] === packed) ||
          (row + 1 < height && source[j + width] === packed);
        if (!solid) continue;
        const r = ink[0] - background[0], g = ink[1] - background[1], b = ink[2] - background[2];
        const length = r * r + g * g + b * b;
        if (!length) continue;
        const coverage = (dr * r + dg * g + db * b) / length;
        if (coverage <= 0 || coverage > 1) continue;
        const error = (dr - coverage * r) ** 2 + (dg - coverage * g) ** 2 + (db - coverage * b) ** 2;
        if (error < bestError || (error === bestError && coverage > bestCoverage)) {
          bestError = error;
          bestCoverage = coverage;
        }
      }
    }
    if (bestCoverage > 0)
      for (let ch = 0; ch < 3; ch++)
        data[offset + ch] += (1 - bestCoverage) * (paint[ch] - background[ch]);
  }

  function fill(px: number, py: number) {
    const w = canvas.width, h = canvas.height;
    const image = ctx.getImageData(0, 0, w, h);
    const pixels = new Uint32Array(image.data.buffer);
    const replacement = packedColors.get(color)!;
    const start =
      Math.min(h - 1, Math.max(0, Math.floor(py))) * w +
      Math.min(w - 1, Math.max(0, Math.floor(px)));
    const target = pixels[start];
    if (target === replacement) return false;
    const stack = new Uint32Array(pixels.length);
    const source = pixels.slice();
    const background = image.data.slice(4 * start, 4 * start + 3);
    const paint = inks.get(replacement)!;
    const seenEdge = new Uint8Array(pixels.length);
    let n = 0;
    function edge(i: number) {
      if (source[i] === target || seenEdge[i]) return;
      seenEdge[i] = 1;
      recolorEdge(image, source, i, background, paint);
    }
    function add(i: number) {
      if (source[i] !== target) {
        edge(i);
      } else if (pixels[i] === target) {
        pixels[i] = replacement;
        stack[n++] = i;
      }
    }
    add(start);
    while (n) {
      const i = stack[--n];
      const left = i % w > 0, right = i % w < w - 1;
      if (left) add(i - 1);
      if (right) add(i + 1);
      if (i >= w) {
        add(i - w);
        if (left) edge(i - w - 1);
        if (right) edge(i - w + 1);
      }
      if (i < pixels.length - w) {
        add(i + w);
        if (left) edge(i + w - 1);
        if (right) edge(i + w + 1);
      }
    }
    remember();
    ctx.putImageData(image, 0, 0);
    return true;
  }
  function draw(e: PointerEvent, first = false) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((e.clientX - rect.left) * canvas.width) / rect.width,
      py = ((e.clientY - rect.top) * canvas.height) / rect.height;
    if (tool === "paint_bucket") {
      if (!first || !fill(px, py)) return;
    } else {
      if (first) remember();
      const ink = tool === "eraser" ? "white" : color;
      const width =
        tool === "fountain_pen"
          ? first ? size * 0.7 : size *
            (0.35 +
              0.65 * Math.abs(Math.sin(Math.atan2(py - y, px - x) - Math.PI / 4)))
          : size;
      ctx.fillStyle = ctx.strokeStyle = ink;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      if (first) {
        ctx.arc(px, py, width / 2, 0, 2 * Math.PI);
        ctx.fill();
      } else {
        ctx.moveTo(x, y);
        ctx.lineTo(px, py);
        ctx.stroke();
      }
    }
    x = px;
    y = py;
    generation++;
  }
  canvas.onpointerdown = (e) => {
    if (busy || finger !== undefined || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    finger = e.pointerId;
    draw(e, true);
  };
  canvas.onpointermove = (e) => {
    if (e.pointerId !== finger) return;
    const samples = e.getCoalescedEvents?.() ?? [];
    for (const point of samples.length ? samples : [e]) draw(point);
  };
  canvas.onpointerup = (e) => {
    if (e.pointerId === finger) {
      draw(e);
      end();
    }
  };
  canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
    if (e.pointerId === finger) end();
  };

  function stepHistory(from: ImageData[], to: ImageData[]) {
    if (busy || finger !== undefined || from.length === 0) return;
    to.push(currentPixels());
    preparedUndo = from.pop()!;
    ctx.putImageData(preparedUndo, 0, 0);
    generation++;
    updateActions();
    saveSoon();
  }
  undoButton.onclick = () => stepHistory(undo, redo);
  redoButton.onclick = () => stepHistory(redo, undo);
  el("new").onclick = () => transition(() => load(crypto.randomUUID()));
  el("recall").onclick = () =>
    transition(async () => {
      if (!recall.shade.hidden) { recall.close(); return; }
      const items = (await library.pictures())
        .filter((item) => item.id !== id)
        .sort((a, b) => b.modified - a.modified);
      const currentUrl = URL.createObjectURL(await canvasBlob(preview));
      urls.push(currentUrl);
      gallery.append(railButton("Current drawing", recall.close, currentUrl));
      for (const [i, item] of items.entries()) {
        const url = URL.createObjectURL(new Blob([item.thumbnail], { type: "image/png" }));
        urls.push(url);
        gallery.append(railButton("Drawing " + (i + 1), () =>
          transition(async () => {
            await load(item.id);
            recall.close();
          }), url));
      }
      recall.open();
    });

  await load((await library.currentId()) ?? crypto.randomUUID());
  app.hidden = false;
  onPageLeave(signal, () => {
    end();
    if (generation !== saved) void save().catch(report);
  });
  const retry = window.setInterval(() => {
    if (!busy && generation !== saved) void save().catch(report);
  }, 10000);

  return async () => {
    await transitionWork;
    busy = true;
    end();
    try {
      await save();
    } catch (error) {
      busy = false;
      throw error;
    }
    lifetime.abort();
    clearInterval(retry);
    clearTimeout(timer);
    clearTimeout(warmTimer);
    recall.close();
    undo.length = redo.length = 0;
    preparedUndo = undefined;
    canvas.width = canvas.height = preview.width = preview.height = 0;
    app.remove();
  };
}
