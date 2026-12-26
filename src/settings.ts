import { requestJson } from "./http.js";

export const READING_WORD_SETS = [
  { id: "short_a_cvc", label: "Short a" },
  { id: "short_e_cvc", label: "Short e" },
  { id: "short_i_cvc", label: "Short i" },
  { id: "short_o_cvc", label: "Short o" },
  { id: "short_u_cvc", label: "Short u" },
  { id: "digraphs", label: "Digraphs" },
  { id: "adjacent_consonants", label: "Adjacent consonants" },
] as const;

export const MATH_MODES = ["numbers", "addition", "subtraction"] as const;

export interface NormalizedSettings {
  reading: {
    mode: "words" | "letters";
    wordSets: (typeof READING_WORD_SETS)[number]["id"][];
    letterCase: "lowercase" | "uppercase";
    letterAudio: "sounds" | "names";
    volume: number;
  };
  math: {
    mode: (typeof MATH_MODES)[number];
    maxNumber: number;
    lowNumberWeight: number;
    volume: number;
  };
  music: { autoplay: boolean; volume: number; latencyMs: number };
  photos: { showArrows: boolean };
}

export type Settings = {
  [Activity in keyof NormalizedSettings]?: Partial<NormalizedSettings[Activity]>;
};

export const DEFAULT_SETTINGS: NormalizedSettings = {
  reading: {
    mode: "words",
    wordSets: READING_WORD_SETS.map(({ id }) => id),
    letterCase: "lowercase",
    letterAudio: "sounds",
    volume: 0.7,
  },
  math: { mode: "numbers", maxNumber: 100, lowNumberWeight: 12, volume: 0.7 },
  music: { autoplay: true, volume: 1, latencyMs: 0 },
  photos: { showArrows: false },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numberInRange(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function integerInRange(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function choice<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.find((option) => option === value) ?? fallback;
}

export function normalizeSettings(raw: unknown): NormalizedSettings {
  const value = record(raw);
  const reading = record(value.reading);
  const math = record(value.math);
  const music = record(value.music);
  const photos = record(value.photos);
  const defaults = DEFAULT_SETTINGS;
  const requestedGroups: unknown[] = Array.isArray(reading.wordSets) ? reading.wordSets : [];
  const validGroups = requestedGroups.length > 0 &&
    requestedGroups.every((group) => defaults.reading.wordSets.some((id) => id === group));
  return {
    reading: {
      mode: choice(reading.mode, ["words", "letters"], defaults.reading.mode),
      wordSets: defaults.reading.wordSets.filter((id) => !validGroups || requestedGroups.includes(id)),
      letterCase: choice(reading.letterCase, ["lowercase", "uppercase"], defaults.reading.letterCase),
      letterAudio: choice(reading.letterAudio, ["sounds", "names"], defaults.reading.letterAudio),
      volume: numberInRange(reading.volume, defaults.reading.volume, 0, 1),
    },
    math: {
      mode: choice(math.mode, MATH_MODES, defaults.math.mode),
      maxNumber: integerInRange(math.maxNumber, defaults.math.maxNumber, 0, 100),
      lowNumberWeight: integerInRange(math.lowNumberWeight, defaults.math.lowNumberWeight, 1, 100),
      volume: numberInRange(math.volume, defaults.math.volume, 0, 1),
    },
    music: {
      autoplay: typeof music.autoplay === "boolean" ? music.autoplay : defaults.music.autoplay,
      volume: numberInRange(music.volume, defaults.music.volume, 0, 1),
      latencyMs: numberInRange(music.latencyMs, defaults.music.latencyMs, -500, 500),
    },
    photos: {
      showArrows: typeof photos.showArrows === "boolean" ? photos.showArrows : defaults.photos.showArrows,
    },
  };
}

const storageKey = "toddlerbox-activity-settings";

export function settings(): NormalizedSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
  } catch {
    return normalizeSettings(undefined);
  }
}

export function saveLocalSettings(raw: unknown): NormalizedSettings {
  const value = normalizeSettings(raw);
  localStorage.setItem(storageKey, JSON.stringify(value));
  return value;
}

export async function refreshSettings(): Promise<NormalizedSettings> {
  return saveLocalSettings(await requestJson<unknown>("/api/settings"));
}
