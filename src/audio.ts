// Piano and speech are media playback, including when an iPhone is in Silent Mode.
export function createPlaybackContext(): AudioContext {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  try {
    if (session) session.type = "playback";
  } catch {
    // Embedded browsers may expose a read-only session. Keep their default routing.
  }
  return new AudioContext();
}

// Offline WAV assets use the same fetch/decode path for Math speech and Music.
export async function decodeClip(
  context: AudioContext,
  url: string,
  signal: AbortSignal,
  maxBytes?: number,
) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error("Audio unavailable: " + url);
  const bytes = await response.arrayBuffer();
  if (maxBytes !== undefined && bytes.byteLength > maxBytes)
    throw Error("Audio exceeds clip budget");
  return context.decodeAudioData(bytes);
}

export function createOutputGain(
  context: AudioContext,
  volume: number,
): GainNode {
  const gain = context.createGain();
  gain.gain.value = volume;
  gain.connect(context.destination);
  return gain;
}

type SpeechLoader = (
  context: AudioContext,
  signal: AbortSignal,
) => Promise<AudioBuffer>;

interface SpeechProgress {
  onProgress?: (seconds: number | null) => void;
  onEnd?: () => void;
}

export function createSpeechPlayer(volume: number, maxDuration: number) {
  let context: AudioContext | undefined;
  let active: { request: AbortController; progress: SpeechProgress } | undefined;
  let source: AudioBufferSourceNode | undefined;
  let gain: GainNode | undefined;
  let deadline = 0;
  let frame = 0;
  let closed = false;

  function stop() {
    const previous = active;
    active = undefined;
    previous?.request.abort();
    window.clearTimeout(deadline);
    window.cancelAnimationFrame(frame);
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
    gain?.disconnect();
    gain = undefined;
    previous?.progress.onProgress?.(null);
  }

  async function play(load: SpeechLoader, progress: SpeechProgress = {}) {
    if (closed) return;
    stop();
    const request = new AbortController();
    active = { request, progress };
    deadline = window.setTimeout(stop, 8000);
    try {
      const audio = (context ??= createPlaybackContext());
      // Resume within the tap, before awaiting assets or decoding.
      const resumed = audio.resume();
      const [buffer] = await Promise.all([load(audio, request.signal), resumed]);
      if (request.signal.aborted) return;
      if (
        audio.state !== "running" ||
        !(buffer.duration > 0 && buffer.duration <= maxDuration)
      ) {
        stop();
        return;
      }

      const playback = audio.createBufferSource();
      gain = createOutputGain(audio, volume);
      playback.buffer = buffer;
      playback.connect(gain);
      const start = audio.currentTime;
      playback.onended = () => {
        if (request.signal.aborted) return;
        const finished =
          audio.state === "running" &&
          audio.currentTime - start >= buffer.duration - 0.05;
        playback.disconnect();
        source = undefined;
        stop();
        if (finished) progress.onEnd?.();
      };
      playback.start(0);
      source = playback;
      window.clearTimeout(deadline);
      deadline = window.setTimeout(stop, (buffer.duration + 1) * 1000);

      const onProgress = progress.onProgress;
      if (onProgress) {
        const update = () => {
          onProgress(audio.currentTime - start);
          if (!request.signal.aborted)
            frame = window.requestAnimationFrame(update);
        };
        update();
      }
    } catch {
      if (!request.signal.aborted) stop();
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    stop();
    void context?.close().catch(() => {});
  }

  return { play, stop, close };
}
