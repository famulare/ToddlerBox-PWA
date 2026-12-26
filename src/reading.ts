import { createSpeechPlayer } from "./audio.js";
import { normalizeSettings, type NormalizedSettings, type Settings } from "./settings.js";
import { createRail, onPageLeave, railButton, VisitHistory } from "./ui.js";

const ASSETS = "/reading/";
const RATE = 44100;
type Clip = [offset: number, frames: number];

interface Card {
  id: string;
  kind: "words" | "letters";
  text: string;
  units: string[];
  sets: NormalizedSettings["reading"]["wordSets"];
  letterAudio: NormalizedSettings["reading"]["letterAudio"] | null;
  image: string;
  preview: number;
  whole: Clip;
  voice: [start: number, end: number];
  sounds: Clip[];
}

interface Visit {
  card: Card;
  revealed: boolean;
}

function button(label: string, cssClass: string, action: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = cssClass;
  element.textContent = label;
  element.addEventListener("click", action);
  return element;
}

function arrow(label: string, direction: string, action: () => void) {
  const element = button("", `reading-arrow reading-${direction}`, action);
  element.setAttribute("aria-label", label);
  return element;
}

let previousCard: string | undefined;

export function openReading(
  root: HTMLElement,
  options: Settings["reading"] = {},
): () => void {
  const { mode, letterAudio, letterCase, wordSets: groups, volume } =
    normalizeSettings({ reading: options }).reading;
  const uppercase = mode === "letters" && letterCase === "uppercase";
  const label = (text: string) => (uppercase ? text.toUpperCase() : text);

  const lifetime = new AbortController();
  const speech = createSpeechPlayer(volume, 12);
  const activity = document.createElement("section");
  activity.className = "reading-activity";
  activity.setAttribute("aria-label", "Reading");
  const sidebar = document.createElement("div");
  sidebar.className = "reading-sidebar";
  const toggles = document.createElement("div");
  toggles.className = "reading-toggles";
  const words = button("abc", "", () => setPictures(false));
  const pictures = button("Pictures", "", () => setPictures(true));
  toggles.append(words, pictures);
  const rail = createRail("Reading cards");
  rail.classList.add("reading-rail");
  sidebar.append(toggles, rail);

  const panel = document.createElement("div");
  panel.className = "reading-panel";
  const units = document.createElement("div");
  units.className = "reading-units";
  const read = button("", "reading-read", () => void play());
  const illustration = button("", "reading-illustration", () => void play());
  const picture = document.createElement("img");
  picture.alt = "";
  illustration.append(picture);
  panel.append(units, read, illustration);
  const back = arrow("Back", "back", () => {
    speech.stop();
    navigate(-1);
  });
  const next = arrow("Next", "next", () => {
    speech.stop();
    if (!navigate(1)) chooseNext();
  });
  const navigation = document.createElement("div");
  navigation.className = "reading-navigation";
  navigation.append(next, back);
  activity.append(sidebar, panel, navigation);
  root.replaceChildren(activity);

  let cards: Card[] = [];
  const history = new VisitHistory<Visit>();
  const failed = new Set<Card>();
  const rows = new Map<
    Card,
    { button: HTMLButtonElement; preview: HTMLElement; text: HTMLElement }
  >();
  let showPictures = true;
  let previewsReady = false;
  let bank: Promise<DataView> | undefined;

  function loadBank() {
    return (bank ??= fetch(`${ASSETS}${mode}.pcm`, { signal: lifetime.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Reading speech unavailable");
        const bytes = await response.arrayBuffer();
        if (
          !bytes.byteLength ||
          bytes.byteLength % 2 ||
          bytes.byteLength >= 25 * 1024 * 1024
        )
          throw new Error("Invalid Reading speech bank");
        return new DataView(bytes);
      })
      .catch((error) => {
        bank = undefined;
        throw error;
      }));
  }

  function setPictures(enabled: boolean) {
    showPictures = enabled;
    words.setAttribute("aria-pressed", String(!enabled));
    pictures.setAttribute("aria-pressed", String(enabled));
    for (const row of rows.values()) {
      row.preview.hidden = !enabled || !previewsReady;
      row.text.hidden = !row.preview.hidden;
    }
  }

  const availableVisit = ({ card }: Visit) => !failed.has(card);

  function navigate(direction: -1 | 1) {
    const visit =
      direction < 0
        ? history.back(availableVisit)
        : history.forward(availableVisit);
    if (!visit) return false;
    renderCard();
    return true;
  }

  function select(card: Card) {
    if (failed.has(card)) return;
    speech.stop();
    if (history.current?.card === card) history.current.revealed = false;
    else history.push({ card, revealed: false });
    renderCard();
  }

  function chooseNext() {
    const available = cards.filter((card) => !failed.has(card));
    const current = history.current?.card.id ?? previousCard;
    const candidates = available.filter((card) => card.id !== current);
    if (candidates.length)
      select(candidates[Math.floor(Math.random() * candidates.length)]);
    else if (!history.current && available.length) select(available[0]);
  }

  function updateNavigation() {
    back.hidden = !history.hasBack(availableVisit);
    next.hidden =
      !history.hasForward(availableVisit) &&
      !cards.some(
        (card) => card !== history.current?.card && !failed.has(card),
      );
  }

  function renderCard() {
    const visit = history.current;
    panel.hidden = !visit;
    updateNavigation();
    if (!visit) return;
    const { card } = visit;
    for (const [item, row] of rows)
      row.button.setAttribute("aria-pressed", String(card === item));
    rows.get(card)?.button.scrollIntoView({ block: "nearest" });
    units.replaceChildren(
      ...card.units.map((unit, index) =>
        button(label(unit), "reading-unit", () => void play(index)),
      ),
    );
    units.style.setProperty(
      "--reading-letters",
      String(card.units.join("").length),
    );
    read.textContent = label(card.text);
    illustration.setAttribute("aria-label", `Repeat ${label(card.text)}`);
    illustration.hidden = !visit.revealed;
    picture.removeAttribute("src");
    if (visit.revealed) picture.src = ASSETS + card.image;
  }

  function markUnavailable(card: Card) {
    failed.add(card);
    const row = rows.get(card);
    if (row) row.button.disabled = true;
    updateNavigation();
  }

  function play(index?: number) {
    const visit = history.current;
    if (!visit || failed.has(visit.card)) {
      speech.stop();
      return;
    }
    const { card } = visit;
    const unit = index === undefined ? undefined : card.sounds[index];
    const [offset, frames] = unit ?? card.whole;
    if (
      !Number.isInteger(offset) ||
      !Number.isInteger(frames) ||
      offset < 0 ||
      frames <= 0 ||
      frames > 12 * RATE
    ) {
      speech.stop();
      markUnavailable(card);
      return;
    }

    const [voiceStart, voiceEnd] = unit ? [0, frames] : card.voice;
    void speech.play(
      async (audio, signal) => {
        const data = await loadBank();
        signal.throwIfAborted();
        if (2 * (offset + frames) > data.byteLength) {
          markUnavailable(card);
          throw new Error("Reading clip extends outside the speech bank");
        }
        const buffer = audio.createBuffer(1, frames, RATE);
        const pcm = buffer.getChannelData(0);
        for (let i = 0; i < frames; i++)
          pcm[i] = data.getInt16((offset + i) * 2, true) / 32768;
        return buffer;
      },
      {
        onProgress(seconds) {
          const elapsed = (seconds ?? -1) * RATE;
          const voiced = elapsed >= voiceStart && elapsed < voiceEnd;
          for (const [i, node] of Array.from(units.children).entries()) {
            node.classList.toggle(
              "reading-speaking",
              voiced && (index === undefined || index === i),
            );
          }
        },
        onEnd() {
          if (index === undefined && !visit.revealed) {
            visit.revealed = true;
            illustration.hidden = false;
            picture.src = ASSETS + card.image;
          }
        },
      },
    );
  }

  picture.addEventListener("error", () => {
    if (lifetime.signal.aborted || illustration.hidden) return;
    const visit = history.current;
    if (!visit) return;
    visit.revealed = false;
    illustration.hidden = true;
    markUnavailable(visit.card);
  });

  function showDeck(catalogue: Card[]) {
    if (lifetime.signal.aborted) return;
    cards = catalogue.filter(
      (card) =>
        card.kind === mode &&
        (mode === "words"
          ? card.sets.some((tag) => groups.includes(tag))
          : card.letterAudio === letterAudio),
    );
    for (const card of cards) {
      const text = document.createElement("span");
      text.textContent = label(card.text);
      const preview = document.createElement("span");
      preview.className = "reading-preview";
      preview.setAttribute("aria-hidden", "true");
      const x = -56 * (card.preview % 10);
      const y = -56 * Math.floor(card.preview / 10);
      preview.style.backgroundPosition = `${x}px ${y}px`;
      const row = railButton(label(card.text), () => select(card));
      row.setAttribute("aria-label", label(card.text));
      row.replaceChildren(text, preview);
      rows.set(card, { button: row, text, preview });
      rail.append(row);
    }
    setPictures(showPictures);
    chooseNext();
  }

  panel.hidden = true;
  back.hidden = true;
  next.hidden = true;
  setPictures(true);
  const atlas = new Image();
  atlas.src = ASSETS + "previews.png";
  void atlas
    .decode()
    .then(() => {
      if (lifetime.signal.aborted) return;
      previewsReady = true;
      setPictures(showPictures);
    })
    .catch((error) => {
      if (!lifetime.signal.aborted) console.warn("Reading previews unavailable", error);
    });
  void fetch(ASSETS + "catalog.json", { signal: lifetime.signal })
    .then((response) => {
      if (!response.ok) throw new Error("Reading cards unavailable");
      return response.json();
    })
    .then(showDeck)
    .catch((error) => {
      if (!lifetime.signal.aborted) console.warn("Reading catalog unavailable", error);
    });
  void loadBank().catch((error) => {
    if (!lifetime.signal.aborted) console.warn("Reading speech unavailable", error);
  });
  onPageLeave(lifetime.signal, speech.stop);

  return () => {
    previousCard = history.current?.card.id ?? previousCard;
    lifetime.abort();
    speech.close();
    activity.remove();
  };
}
