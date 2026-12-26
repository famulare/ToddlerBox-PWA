// Keep scrolling native so touch, trackpad, wheel and keyboard have the same behavior in every chooser.
export function createRail(label: string): HTMLElement {
  const rail = document.createElement("section");
  rail.className = "choice-rail";
  rail.setAttribute("aria-label", label);
  enhanceRail(rail);
  return rail;
}
export function railButton(
  label: string,
  onSelect: () => void,
  imageUrl?: string,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  if (imageUrl) {
    const image = new Image();
    image.alt = "";
    image.src = imageUrl;
    button.append(image);
  } else {
    button.textContent = label;
  }
  button.onclick = onSelect;
  return button;
}

export class VisitHistory<T> {
  private visits: T[] = [];
  private index = -1;
  get current(): T | undefined {
    return this.visits[this.index];
  }
  push(item: T) {
    this.visits.splice(this.index + 1, Infinity, item);
    if (this.visits.length > 100) this.visits.shift();
    this.index = this.visits.length - 1;
  }
  private find(step: number, allow?: (item: T) => boolean) {
    for (
      let i = this.index + step;
      i >= 0 && i < this.visits.length;
      i += step
    ) {
      if (!allow || allow(this.visits[i])) return i;
    }
    return -1;
  }
  hasBack(allow?: (item: T) => boolean) {
    return this.find(-1, allow) >= 0;
  }
  hasForward(allow?: (item: T) => boolean) {
    return this.find(1, allow) >= 0;
  }
  get canBack() {
    return this.hasBack();
  }
  get canForward() {
    return this.hasForward();
  }
  private move(step: number, allow?: (item: T) => boolean) {
    const next = this.find(step, allow);
    if (next < 0) return;
    this.index = next;
    return this.current;
  }
  back(allow?: (item: T) => boolean) {
    return this.move(-1, allow);
  }
  forward(allow?: (item: T) => boolean) {
    return this.move(1, allow);
  }
}

// Touch and trackpad scrolling remain native. A mouse can drag the strip
// without selecting the button under the pointer when the drag ends.
export function enhanceRail(rail: HTMLElement): void {
  let drag:
    | {
        id: number;
        x: number;
        y: number;
        left: number;
        top: number;
        moved: boolean;
      }
    | undefined;
  let suppressClick = false;

  rail.addEventListener("pointerdown", (event) => {
    suppressClick = false;
    drag = undefined;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: rail.scrollLeft,
      top: rail.scrollTop,
      moved: false,
    };
  });
  rail.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId || !(event.buttons & 1)) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(x, y) >= 10) {
      drag.moved = true;
      rail.setPointerCapture(event.pointerId);
    }
    if (drag.moved) {
      rail.scrollLeft = drag.left - x;
      rail.scrollTop = drag.top - y;
    }
  });
  rail.addEventListener("pointerleave", () => {
    if (!drag?.moved) drag = undefined;
  });
  rail.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    suppressClick = drag.moved;
    drag = undefined;
  });
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    rail.addEventListener(type, (event) => {
      if (drag?.id === event.pointerId) drag = undefined;
    });
  }
  rail.addEventListener(
    "click",
    (event) => {
      if (suppressClick && event.detail > 0) event.stopPropagation();
      suppressClick = false;
    },
    true,
  );
}

export function onPageLeave(signal: AbortSignal, handler: (event: Event) => void) {
  window.addEventListener("blur", handler, { signal });
  window.addEventListener("pagehide", handler, { signal });
  document.addEventListener("visibilitychange", (event) => {
    if (document.hidden) handler(event);
  }, { signal });
}

export function createRecall(
  root: HTMLElement,
  label: string,
  signal: AbortSignal,
  onClose: () => void,
) {
  const shade = document.createElement("div");
  shade.className = "recall-shade";
  shade.hidden = true;
  const rail = createRail(label);
  rail.classList.add("recall-rail");
  shade.append(rail);
  root.append(shade);
  function close() {
    if (shade.hidden) return;
    shade.hidden = true;
    rail.replaceChildren();
    onClose();
  }
  shade.addEventListener("click", (event) => {
    if (event.target === shade) close();
  }, { signal });
  return {
    shade,
    rail,
    open: () => { shade.hidden = false; },
    close,
  };
}
