import { createOutputGain, createPlaybackContext, decodeClip } from "./audio.js";
import { normalizeSettings, type Settings } from "./settings.js";
import { createRail, onPageLeave, railButton } from "./ui.js";

const musicPath = "/music/";
const lowPitch = 48;
const highPitch = 72;
const maxVoices = 8;
const gainFade = 0.003;
const lookAhead = 2800;
const melody = "#4299af";
const harmony = "#dfab51";
const noteNames = [
  "C",
  "C sharp",
  "D",
  "D sharp",
  "E",
  "F",
  "F sharp",
  "G",
  "G sharp",
  "A",
  "A sharp",
  "B",
];
const sharpNotes = new Set([1, 3, 6, 8, 10]);
const shortTitles: Record<string, string> = {
  mary: "Little Lamb",
  twinkle: "Twinkle",
  row: "Row Your Boat",
  mulberry: "Mulberry Bush",
};

type Song = {
  id: string;
  title: string;
  audio: string;
  cues: string;
  duration_ms: number;
};
type Note = {
  pitch: number;
  start_ms: number;
  duration_ms: number;
  voice: string;
};
type Recording = { buffer: AudioBuffer; notes: Note[] };
type Key = { button: HTMLButtonElement; left: number; width: number };
type Voice = {
  source: AudioBufferSourceNode;
  level: GainNode;
  envelope: GainNode;
  gain: number;
};

async function asset(path: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(musicPath + path, { signal });
  if (!response.ok) throw new Error(`Music asset unavailable: ${path}`);
  return response;
}

async function decode(
  context: AudioContext,
  path: string,
  signal: AbortSignal,
): Promise<AudioBuffer> {
  return decodeClip(context, musicPath + path, signal);
}

class Piano {
  private readonly samples = new Map<number, Promise<AudioBuffer>>();
  private readonly held = new Map<number, { pitch: number; voice?: Voice }>();
  private readonly tails = new Set<Voice>();
  private readonly retiring = new Set<Voice>();

  constructor(
    private context: AudioContext,
    private output: GainNode,
    private signal: AbortSignal,
  ) {}

  private sample(pitch: number) {
    const cached = this.samples.get(pitch);
    if (cached) return cached;
    // Each recorded note has its own attack and decay.
    const sample = decode(this.context, `keys/${pitch}.wav`, this.signal);
    this.samples.set(pitch, sample);
    void sample.catch((error: unknown) => {
      if (this.samples.get(pitch) === sample) this.samples.delete(pitch);
      if (!this.signal.aborted) console.warn("Piano sample unavailable", error);
    });
    return sample;
  }

  async prepare() {
    // Load in octaves' worth of small batches, leaving room for the song transfer.
    for (
      let pitch = lowPitch;
      pitch <= highPitch && !this.signal.aborted;
      pitch += 5
    ) {
      await Promise.allSettled(
        Array.from({ length: Math.min(5, highPitch - pitch + 1) }, (_, i) =>
          this.sample(pitch + i),
        ),
      );
    }
  }

  press(token: number, pitch: number | undefined) {
    this.release(token);
    if (pitch === undefined || this.held.size === maxVoices) return;
    const held: { pitch: number; voice?: Voice } = { pitch };
    this.held.set(token, held);
    void this.sample(pitch)
      .then((buffer) => {
        if (
          this.held.get(token) !== held ||
          this.signal.aborted ||
          this.context.state !== "running"
        )
          return;
        const heldVoices = Array.from(
          this.held.values(),
          (entry) => entry.voice,
        ).filter((voice) => voice !== undefined);
        const now = this.context.currentTime;
        const oldestTail = this.tails.values().next().value;
        if (heldVoices.length + this.tails.size >= maxVoices && oldestTail)
          this.retire(oldestTail, now);
        const existing = [...heldVoices, ...this.tails];
        const gain = 0.7 / (existing.length + 1);
        // Move outgoing and incoming levels together to preserve headroom
        // without a step in a note that is already sounding.
        for (const voice of existing) {
          if (voice.gain <= gain) continue;
          voice.gain = gain;
          voice.level.gain.setTargetAtTime(gain, now, gainFade);
        }
        const source = this.context.createBufferSource();
        const level = this.context.createGain();
        const envelope = this.context.createGain();
        source.buffer = buffer;
        const overlaps = existing.length > 0 || this.retiring.size > 0;
        level.gain.value = overlaps ? 0 : gain;
        if (overlaps) level.gain.setTargetAtTime(gain, now, gainFade);
        source.connect(envelope).connect(level).connect(this.output);
        const voice = { source, level, envelope, gain };
        held.voice = voice;
        source.onended = () => {
          if (held.voice === voice) held.voice = undefined;
          this.tails.delete(voice);
          this.retiring.delete(voice);
          level.disconnect();
        };
        source.start(now);
      })
      .catch(() => {
        // Failed sample preparation leaves the visual key responsive and quiet.
      });
  }

  release(token: number) {
    const voice = this.held.get(token)?.voice;
    this.held.delete(token);
    if (!voice) return;
    const now = this.context.currentTime;
    this.tails.add(voice);
    voice.envelope.gain.setValueCurveAtTime(
      [1, 0.5625, 0.25, 0.0625, 0],
      now,
      0.6,
    );
    voice.source.stop(now + 0.6);
  }

  private retire(voice: Voice, now: number) {
    this.tails.delete(voice);
    this.retiring.add(voice);
    voice.level.gain.setTargetAtTime(0, now, gainFade);
    voice.source.stop(now + 10 * gainFade);
  }

  private stop(voice: Voice) {
    this.tails.delete(voice);
    this.retiring.delete(voice);
    voice.source.onended = null;
    voice.level.disconnect();
    voice.source.stop();
  }

  clear() {
    for (const voice of this.tails) this.stop(voice);
    for (const voice of this.retiring) this.stop(voice);
    for (const entry of this.held.values())
      if (entry.voice) this.stop(entry.voice);
    this.held.clear();
  }
}

function button(label: string, className?: string) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  if (className) element.className = className;
  return element;
}

export function openMusic(
  root: HTMLElement,
  options: Settings["music"] = {},
): () => void {
  const { volume, latencyMs, autoplay: initialAutoplay } = normalizeSettings({ music: options }).music;
  const life = new AbortController();
  const { signal } = life;
  const activity = document.createElement("section");
  activity.className = "music";
  activity.setAttribute("aria-label", "Music");
  const controls = document.createElement("aside");
  controls.className = "music-controls";
  const rail = createRail("Songs");
  const freeButton = button("Free Play", "music-free");
  const transport = document.createElement("div");
  transport.className = "music-transport";
  const playButton = button("Play", "music-play");
  const autoplayButton = button("Autoplay", "music-autoplay");
  transport.append(playButton, autoplayButton);
  controls.append(rail, freeButton, transport);

  const performance = document.createElement("div");
  performance.className = "music-performance";
  const title = document.createElement("h2");
  title.className = "music-title";
  const progress = document.createElement("progress");
  progress.max = 1;
  progress.value = 0;
  progress.setAttribute("aria-label", "Song progress");
  const canvas = document.createElement("canvas");
  canvas.className = "music-notes";
  canvas.setAttribute("aria-hidden", "true");
  const keyboard = document.createElement("div");
  keyboard.className = "music-keyboard";
  keyboard.setAttribute("role", "group");
  keyboard.setAttribute("aria-label", "Piano keyboard");
  performance.append(title, progress, canvas, keyboard);
  activity.append(controls, performance);
  root.replaceChildren(activity);

  const keys = new Map<number, Key>();
  const whiteKeys = 15;
  let whites = 0;
  for (let pitch = lowPitch; pitch <= highPitch; pitch++) {
    const black = sharpNotes.has(pitch % 12);
    const left = (whites - (black ? 0.31 : 0)) / whiteKeys;
    const width = (black ? 0.62 : 1) / whiteKeys;
    const key = button(
      "",
      `music-key ${black ? "music-black" : "music-white"}`,
    );
    key.dataset.pitch = String(pitch);
    key.setAttribute(
      "aria-label",
      `${noteNames[pitch % 12]} ${Math.floor(pitch / 12) - 1}`,
    );
    key.style.left = `${left * 100}%`;
    key.style.width = `${width * 100}%`;
    keys.set(pitch, { button: key, left, width });
    keyboard.append(key);
    if (!black) whites++;
  }

  let context: AudioContext | undefined;
  let piano: Piano | undefined;
  let musicGain: GainNode | undefined;
  let songs: Song[] = [];
  const rows: HTMLButtonElement[] = [];
  let index = 0;
  let autoplay = initialAutoplay;
  let free = false;
  let status:
    | "stopped"
    | "loading"
    | "playing"
    | "paused"
    | "gap"
    | "paused-gap" = "stopped";
  let recording: Recording | undefined;
  let source: AudioBufferSourceNode | undefined;
  let loadedTrack: AbortController | undefined;
  let offset = 0;
  let startTime = 0;
  let gapUntil = 0;
  let gapRemaining = 0;
  let frame = 0;
  const failed = new Set<number>();
  const pointers = new Map<number, number | undefined>();
  const activeColors = new Map<number, string>();
  const drawing = canvas.getContext("2d");
  let lastPosition = -1;
  let lastRecording: Recording | undefined;

  function scheduleRender() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(render);
  }

  function updateControls() {
    scheduleRender();
    title.textContent = free ? "" : (songs[index]?.title ?? "");
    progress.hidden = free;
    transport.hidden = free;
    freeButton.setAttribute("aria-pressed", String(free));
    autoplayButton.setAttribute("aria-pressed", String(autoplay));
    playButton.textContent = ["playing", "loading", "gap"].includes(status)
      ? "Pause"
      : "Play";
    for (const [i, row] of rows.entries())
      row.setAttribute("aria-pressed", String(!free && i === index));
  }

  function ensureAudio() {
    if (signal.aborted) return;
    try {
      if (!context) {
        context = createPlaybackContext();
        musicGain = createOutputGain(context, volume);
        piano = new Piano(context, musicGain, signal);
        void piano.prepare();
      }
      if (context.state !== "running") {
        // Request activation in the same stack as the launcher or Music tap.
        void context.resume().catch((error: unknown) => {
          if (!signal.aborted) console.warn("Music audio unavailable", error);
        });
      }
    } catch (error) {
      console.warn("Music audio unavailable", error);
    }
  }

  function position() {
    if (!source || !context) return offset;
    return Math.min(
      recording?.buffer.duration ?? Infinity,
      offset + Math.max(0, context.currentTime - startTime),
    );
  }

  function stopStream() {
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = undefined;
  }

  function finishTrack() {
    if (autoplay && failed.size < songs.length) {
      status = "gap";
      gapUntil = window.performance.now() + 600;
    } else status = "stopped";
    updateControls();
  }

  function startRecording() {
    if (
      !context ||
      !musicGain ||
      context.state !== "running" ||
      !recording ||
      status !== "loading"
    )
      return;
    const next = context.createBufferSource();
    next.buffer = recording.buffer;
    next.connect(musicGain);
    source = next;
    startTime = context.currentTime;
    status = "playing";
    next.onended = () => {
      if (signal.aborted || next !== source) return;
      offset = recording!.buffer.duration;
      stopStream();
      finishTrack();
    };
    next.start(startTime, offset);
    updateControls();
  }

  function select(trackIndex: number, manual = true) {
    if (!songs.length || signal.aborted) return;
    if (manual) failed.clear();
    stopStream();
    loadedTrack?.abort();
    loadedTrack = new AbortController();
    const load = loadedTrack.signal;
    ensureAudio();
    index = trackIndex;
    const song = songs[index];
    offset = 0;
    recording = undefined;
    free = false;
    status = "loading";
    updateControls();
    rows[index].scrollIntoView({ block: "nearest" });
    if (!context) {
      status = "stopped";
      updateControls();
      return;
    }
    const audio = context;
    void Promise.all([
      decode(audio, song.audio, load),
      asset(song.cues, load).then(
        (response) => response.json() as Promise<{ notes: Note[] }>,
      ),
    ])
      .then(([buffer, cues]) => {
        if (signal.aborted || load.aborted) return;
        recording = { buffer, notes: cues.notes };
        startRecording();
      })
      .catch((error: unknown) => {
        if (signal.aborted || load.aborted) return;
        console.warn(`Song unavailable: ${song.id}`, error);
        failed.add(index);
        if (status === "paused") {
          status = "stopped";
          updateControls();
        } else finishTrack();
      });
  }

  function pause() {
    if (status === "gap") {
      gapRemaining = Math.max(0, gapUntil - window.performance.now());
      status = "paused-gap";
    } else {
      offset = position();
      stopStream();
      status = "paused";
    }
    updateControls();
  }

  function onPlay() {
    ensureAudio();
    if (
      ["playing", "gap"].includes(status) ||
      (status === "loading" && context?.state === "running")
    )
      pause();
    else if (status === "paused-gap") {
      gapUntil = window.performance.now() + gapRemaining;
      status = "gap";
    } else if (status === "paused" || status === "loading") {
      status = "loading";
      startRecording();
    } else if (recording) {
      offset = 0;
      status = "loading";
      startRecording();
    } else select(index);
    updateControls();
  }

  function enterFreePlay() {
    ensureAudio();
    clearKeys();
    loadedTrack?.abort();
    stopStream();
    recording = undefined;
    offset = 0;
    status = "stopped";
    free = true;
    updateControls();
  }

  function pitchAt(event: PointerEvent) {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    return element instanceof HTMLButtonElement && keyboard.contains(element)
      ? Number(element.dataset.pitch)
      : undefined;
  }

  function hold(token: number, pitch: number | undefined) {
    if (pointers.has(token) && pointers.get(token) === pitch) return;
    pointers.set(token, pitch);
    piano?.press(token, pitch);
    scheduleRender();
  }

  function release(token: number) {
    pointers.delete(token);
    piano?.release(token);
    scheduleRender();
  }

  function clearKeys() {
    piano?.clear();
    pointers.clear();
    scheduleRender();
  }

  keyboard.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || pointers.size >= maxVoices) return;
      event.preventDefault();
      ensureAudio();
      keyboard.setPointerCapture(event.pointerId);
      hold(event.pointerId, pitchAt(event));
    },
    { signal },
  );
  keyboard.addEventListener(
    "pointermove",
    (event) => {
      if (pointers.has(event.pointerId)) hold(event.pointerId, pitchAt(event));
    },
    { signal },
  );
  keyboard.addEventListener(
    "lostpointercapture",
    (event) => release(event.pointerId),
    { signal },
  );
  keyboard.addEventListener(
    "pointercancel",
    (event) => release(event.pointerId),
    { signal },
  );
  keyboard.addEventListener(
    "pointerup",
    (event) => {
      ensureAudio();
      release(event.pointerId);
    },
    { signal },
  );
  keyboard.addEventListener(
    "keydown",
    (event) => {
      if (
        !(event.target instanceof HTMLButtonElement) ||
        !["Enter", " "].includes(event.key)
      )
        return;
      event.preventDefault();
      if (event.repeat || pointers.size >= maxVoices) return;
      ensureAudio();
      hold(-1, Number(event.target.dataset.pitch));
    },
    { signal },
  );
  keyboard.addEventListener(
    "keyup",
    (event) => {
      if (["Enter", " "].includes(event.key)) release(-1);
    },
    { signal },
  );
  keyboard.addEventListener("focusout", () => release(-1), { signal });
  onPageLeave(signal, (event) => {
    clearKeys();
    if (event.type !== "blur" && ["playing", "loading", "gap"].includes(status))
      pause();
  });
  freeButton.addEventListener("click", enterFreePlay, { signal });
  playButton.addEventListener("click", onPlay, { signal });
  autoplayButton.addEventListener(
    "click",
    () => {
      autoplay = !autoplay;
      if (!autoplay && (status === "gap" || status === "paused-gap"))
        status = "stopped";
      updateControls();
    },
    { signal },
  );

  function render() {
    frame = 0;
    if (status === "loading") startRecording();
    if (status === "gap" && window.performance.now() >= gapUntil) {
      let candidate = (index + 1) % songs.length;
      while (failed.has(candidate)) candidate = (candidate + 1) % songs.length;
      select(candidate, false);
    }

    const duration = (recording?.buffer.duration ?? 0) * 1000;
    const current = Math.max(
      0,
      Math.min(duration, position() * 1000 - latencyMs),
    );
    const notes = new Map<number, string>();
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    const resized = canvas.width !== width || canvas.height !== height;
    if (resized) {
      canvas.width = width;
      canvas.height = height;
    }
    const redraw =
      resized || current !== lastPosition || recording !== lastRecording;
    if (redraw && drawing) drawing.clearRect(0, 0, width, height);
    if (recording)
      for (const note of recording.notes) {
        const end = note.start_ms + note.duration_ms;
        if (note.start_ms > current + lookAhead) break;
        if (end <= current) continue;
        const color = note.voice === "melody" ? melody : harmony;
        const key = keys.get(note.pitch);
        if (!key) continue;
        if (redraw && drawing) {
          const y = height * (1 - (end - current) / lookAhead);
          const barHeight = Math.max(
            3,
            (height * note.duration_ms) / lookAhead - 3,
          );
          drawing.fillStyle = color;
          drawing.beginPath();
          drawing.roundRect(
            width * (key.left + key.width * 0.1),
            y,
            width * key.width * 0.8,
            barHeight,
            4,
          );
          drawing.fill();
        }
        if (
          note.start_ms <= current &&
          (color === melody || !notes.has(note.pitch))
        )
          notes.set(note.pitch, color);
      }
    for (const pitch of pointers.values())
      if (pitch !== undefined) notes.set(pitch, melody);
    for (const [pitch, key] of keys) {
      const color = notes.get(pitch) ?? "";
      if (activeColors.get(pitch) === color) continue;
      activeColors.set(pitch, color);
      key.button.style.backgroundColor = color;
    }
    if (redraw) {
      const length = songs[index]?.duration_ms ?? 0;
      progress.value = length > 0 ? current / length : 0;
    }
    lastPosition = current;
    lastRecording = recording;
    if (["playing", "loading", "gap"].includes(status)) scheduleRender();
  }

  updateControls();
  ensureAudio();
  void asset("catalog.json", signal)
    .then((response) => response.json() as Promise<{ tracks: Song[] }>)
    .then(({ tracks }) => {
      if (signal.aborted) return;
      songs = tracks;
      for (const [i, song] of songs.entries()) {
        const row = railButton(
          shortTitles[song.id] ?? song.title,
          () => select(i),
          musicPath + `song-${i}.png`,
        );
        const label = document.createElement("span");
        label.textContent = shortTitles[song.id] ?? song.title;
        row.append(label);
        row.setAttribute("aria-label", song.title);
        rows.push(row);
        rail.append(row);
      }
      if (!free) select(0);
    })
    .catch((error: unknown) => {
      if (!signal.aborted) console.warn("Music catalog unavailable", error);
    });
  const observer = new ResizeObserver(scheduleRender);
  observer.observe(canvas);

  return () => {
    life.abort();
    loadedTrack?.abort();
    cancelAnimationFrame(frame);
    observer.disconnect();
    clearKeys();
    stopStream();
    if (context) void context.close().catch(() => {});
    activity.remove();
  };
}
