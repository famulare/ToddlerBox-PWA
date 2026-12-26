import { createSpeechPlayer, decodeClip } from "./audio.js";
import { MATH_MODES, normalizeSettings, type Settings } from "./settings.js";
import { onPageLeave, VisitHistory } from "./ui.js";

const modes = ["Numbers", "+", "−"] as const;
type Mode = (typeof modes)[number];
type Prompt = { a: number; b: number; result: number; weight: number };

// Alpha bounds of the original 512 × 512 Reading PNGs.
const motifs = {
  cat: [27, 108, 484, 406],
  dog: [38, 77, 456, 439],
  pig: [36, 143, 470, 413],
  hen: [112, 61, 400, 463],
  fish: [71, 99, 457, 390],
  frog: [82, 91, 428, 441],
  egg: [99, 49, 413, 463],
  bun: [82, 118, 430, 392],
  crab: [68, 107, 444, 397],
  ant: [128, 137, 384, 439],
};
const animals = Object.keys(motifs) as (keyof typeof motifs)[];

function distribution(
  mode: Mode,
  maximum: number,
  lowWeight: number,
): Prompt[] {
  const prompts: Prompt[] = [];
  for (let total = 0; total <= maximum; total++) {
    const splits = mode === "Numbers" ? 1 : total + 1;
    const weight = (total <= 20 ? lowWeight : 1) / splits;
    for (let split = 0; split < splits; split++) {
      const a = mode === "+" ? split : total;
      const b = mode === "+" ? total - split : split;
      const result = mode === "−" ? total - split : total;
      prompts.push({ a, b, result, weight });
    }
  }
  return prompts;
}

function choosePrompt(prompts: Prompt[], previous?: Prompt) {
  const available = prompts.filter((prompt) => prompt !== previous);
  let pick =
    Math.random() * available.reduce((sum, prompt) => sum + prompt.weight, 0);
  for (const prompt of available) {
    pick -= prompt.weight;
    if (pick < 0) return prompt;
  }
  return available[available.length - 1];
}

function geometry(count: number, width: number, height: number) {
  const frames = Math.max(1, Math.ceil(count / 10));
  const gap = width < 350 ? 5 : 10;
  const padding = width < 200 ? 3 : 7;
  let best = { columns: 1, cell: 1, balance: Infinity, gap, padding };
  for (let columns = 1; columns <= frames; columns++) {
    const rows = Math.ceil(frames / columns);
    const cell = Math.floor(
      Math.min(
        48,
        (width - gap * (columns - 1) - (padding * 2 + 2) * columns) /
          (5 * columns),
        (height - gap * (rows - 1) - (padding * 2 + 2) * rows) / (2 * rows),
      ),
    );
    const balance = Math.abs(columns - rows);
    if (cell > best.cell || (cell === best.cell && balance < best.balance)) {
      best = { columns, cell, balance, gap, padding };
    }
  }
  return best;
}

function quantity(count: number, motif: keyof typeof motifs, removed = 0) {
  const frames = document.createElement("div");
  frames.className = "math-frames";
  frames.setAttribute("aria-hidden", "true");
  for (let start = 0; start < Math.max(count, 1); start += 10) {
    const frame = document.createElement("div");
    frame.className = "math-ten-frame";
    for (let slot = 0; slot < 10; slot++) {
      const cell = document.createElement("div");
      cell.className = "math-cell";
      const index = start + slot;
      if (index < count) {
        const object = document.createElement("img");
        object.className = "math-object";
        object.alt = "";
        object.src = "/reading/images/" + motif + ".png";
        object.draggable = false;
        if (index >= count - removed) cell.classList.add("math-removed");
        cell.append(object);
      }
      frame.append(cell);
    }
    frames.append(frame);
  }
  return frames;
}

type Visit = {
  modeIndex: number;
  example: Prompt;
  motif: keyof typeof motifs;
  revealed: boolean;
};

export function openMath(
  root: HTMLElement,
  options: Settings["math"] = {},
): () => void {
  const { maxNumber: maximum, lowNumberWeight: weight, mode, volume } =
    normalizeSettings({ math: options }).math;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const distributions = modes.map((mode) =>
    distribution(mode, maximum, weight),
  );
  const visits = new VisitHistory<Visit>();
  const app = document.createElement("section");
  app.className = "math-app";
  app.innerHTML = `
    <header class="math-header">
      <button type="button" class="math-back" aria-label="Previous question" hidden><span aria-hidden="true">‹</span></button>
      <button type="button" class="math-mode"><span></span><span aria-hidden="true">›</span></button>
    </header>
    <div class="math-question-row">
      <div class="math-question">
        <button type="button" class="math-reveal" aria-label="Reveal answer"></button>
        <div class="math-equation"></div>
      </div>
      <button type="button" class="math-next" aria-label="Next question"><span aria-hidden="true">›</span></button>
    </div>
    <div class="math-board"></div>
  `;
  root.append(app);

  const modeButton = app.querySelector<HTMLButtonElement>(".math-mode")!;
  const question = app.querySelector<HTMLElement>(".math-question")!;
  const reveal = app.querySelector<HTMLButtonElement>(".math-reveal")!;
  const equation = app.querySelector<HTMLElement>(".math-equation")!;
  const back = app.querySelector<HTMLButtonElement>(".math-back")!;
  const next = app.querySelector<HTMLButtonElement>(".math-next")!;
  const board = app.querySelector<HTMLElement>(".math-board")!;
  const voice = createSpeechPlayer(volume, 6);
  visits.push(
    makeVisit(MATH_MODES.indexOf(mode)),
  );
  let counts: number[] = [];
  let panels: HTMLElement[] = [];

  function makeVisit(modeIndex: number, previous?: Prompt): Visit {
    return {
      modeIndex,
      example: choosePrompt(distributions[modeIndex], previous),
      motif: animals[Math.floor(Math.random() * animals.length)],
      revealed: false,
    };
  }

  function numeral(value: number) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "math-numeral";
    button.textContent = String(value);
    button.setAttribute("aria-label", "Hear " + value);
    button.onclick = () => {
      speakNumber(value);
    };
    return button;
  }

  function resizeFrames() {
    const layouts = panels.map((panel, i) =>
      geometry(
        counts[i],
        Math.max(0, panel.clientWidth - 12),
        Math.max(0, panel.clientHeight - 12),
      ),
    );
    const cell = Math.min(...layouts.map((layout) => layout.cell));
    layouts.forEach(({ columns, gap, padding }, i) => {
      const style = panels[i].style;
      style.setProperty("--math-columns", String(columns));
      style.setProperty("--math-cell", cell + "px");
      style.setProperty("--math-gap", gap + "px");
      style.setProperty("--math-padding", padding + "px");
    });
  }

  function render() {
    const { modeIndex, example, motif, revealed } = visits.current!;
    const mode = modes[modeIndex];
    const { a, b, result } = example;
    const answer = revealed ? result : "?";
    const label =
      mode === "+" ? "Addition" : mode === "−" ? "Subtraction" : "Numbers";
    modeButton.firstElementChild!.textContent = mode;
    modeButton.setAttribute("aria-label", label + ". Change mode");
    back.hidden = !visits.canBack;
    next.hidden = !visits.canForward && maximum === 0;
    reveal.disabled = revealed;
    reveal.tabIndex = revealed ? -1 : 0;
    const answerToken = answer === "?" ? "?" : numeral(answer);
    if (mode === "Numbers") equation.replaceChildren(answerToken);
    else
      equation.replaceChildren(
        numeral(a),
        " " + mode + " ",
        numeral(b),
        " = ",
        answerToken,
      );
    counts =
      mode === "Numbers" ? [a] : mode === "+" ? [a, b, result] : [a, result];
    board.style.setProperty("--math-panels", String(counts.length));
    const [left, top, right, bottom] = motifs[motif];
    app.style.setProperty(
      "--math-art-size",
      51200 / Math.max(right - left, bottom - top) + "%",
    );
    app.style.setProperty("--math-art-x", -(left + right) / 10.24 + "%");
    app.style.setProperty("--math-art-y", -(top + bottom) / 10.24 + "%");
    panels = counts.map((count, index) => {
      const panel = document.createElement("div");
      panel.className = "math-panel";
      if (index > 0 && index === counts.length - 1 && !revealed) {
        panel.textContent = "?";
      } else {
        const removed = mode === "−" && index === 0 && revealed ? b : 0;
        panel.append(quantity(count, motif, removed));
      }
      return panel;
    });
    board.replaceChildren(...panels);
    resizeFrames();
  }

  // Track the question's pointer ownership across simultaneous taps and focus
  // loss. A press on the old question cannot reveal a newly selected example.
  let questionPress: number | undefined;
  question.addEventListener("pointerdown", (event) => {
    if (event.isPrimary && event.button === 0) questionPress = event.pointerId;
  });
  question.addEventListener("pointercancel", () => {
    questionPress = undefined;
  });

  function speakNumber(value: number) {
    void voice.play((audio, signal) =>
      decodeClip(audio, "/math/audio/number-" + value + ".wav", signal, 600_000),
    );
  }

  function navigate(action: "back" | "next" | "mode") {
    questionPress = undefined;
    voice.stop();
    const { modeIndex, example } = visits.current!;
    if (action === "back") {
      visits.back();
    } else if (action === "mode") {
      visits.push(makeVisit((modeIndex + 1) % modes.length));
    } else if (!visits.forward() && maximum > 0) {
      visits.push(makeVisit(modeIndex, example));
    }
    render();
  }

  modeButton.addEventListener("click", () => navigate("mode"));
  next.addEventListener("click", () => navigate("next"));
  back.addEventListener("click", () => navigate("back"));
  reveal.addEventListener("click", (event) => {
    if (event.detail > 0 && questionPress === undefined) return;
    questionPress = undefined;
    const visit = visits.current!;
    if (visit.revealed) return;
    visit.revealed = true;
    speakNumber(visit.example.result);
    const restoreFocus = event.detail === 0;
    render();
    if (restoreFocus)
      equation.querySelector<HTMLButtonElement>("button:last-child")?.focus();
  });

  function loseFocus() {
    questionPress = undefined;
    voice.stop();
  }
  onPageLeave(signal, loseFocus);
  const observer = new ResizeObserver(resizeFrames);
  observer.observe(board);
  render();

  return () => {
    observer.disconnect();
    lifetime.abort();
    voice.close();
    app.remove();
  };
}
