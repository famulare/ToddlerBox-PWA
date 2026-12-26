import { test, expect } from "@playwright/test";

test("Music plays the selected arrangement, pauses its clock and stops at Home", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createBufferSource;
    window.musicSources = [];
    AudioContext.prototype.createBufferSource = function () {
      const source = create.call(this);
      const start = source.start.bind(source);
      const stop = source.stop.bind(source);
      source.start = (...args) => {
        start(...args);
        const trace = {
          context: this,
          duration: source.buffer.duration,
          offset: args[1] ?? 0,
          loop: source.loop,
          stopped: false,
          ended: false,
        };
        source.addEventListener("ended", () => { trace.ended = true; });
        if (trace.duration <= 2) {
          const samples = source.buffer.getChannelData(0);
          const rms = (from, to) => {
            const window = samples.subarray(from * source.buffer.sampleRate, to * source.buffer.sampleRate);
            return Math.sqrt(window.reduce((energy, sample) => energy + sample * sample, 0) / window.length);
          };
          trace.earlyRms = rms(0, 0.15);
          trace.lateRms = rms(trace.duration - 0.15, trace.duration);
        }
        window.musicSources.push(trace);
        source.stop = (...args) => {
          trace.stopped = true;
          stop(...args);
        };
      };
      return source;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Music", exact: true }).click();
  const music = page.getByRole("region", { name: "Music" });
  const progress = music.getByRole("progressbar");
  const clock = () => progress.evaluate((element) => element.value);
  await expect(music.getByRole("heading")).toHaveText("Mary Had a Little Lamb");
  await expect.poll(clock).toBeGreaterThan(0.012);
  await expect(music.getByRole("button", { name: "Autoplay" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await music.getByRole("button", { name: "Pause" }).click();
  const paused = await clock();
  await page.waitForTimeout(250);
  expect(await clock()).toBeCloseTo(paused, 3);
  await music.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(clock).toBeGreaterThan(paused + 0.005);
  expect(
    await page.evaluate(() => window.musicSources.at(-1).offset),
  ).toBeGreaterThan(0);

  await music
    .getByRole("button", { name: "New World Largo", exact: true })
    .click();
  await expect(music.getByRole("heading")).toHaveText("New World Largo");
  await expect
    .poll(() => page.evaluate(() => window.musicSources.at(-1).duration))
    .toBeCloseTo(43.5, 1);

  await music.getByRole("button", { name: "Free Play" }).click();
  await expect(progress).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.musicSources.at(-1).stopped))
    .toBe(true);
  const key = music.getByRole("button", { name: "F sharp 4", exact: true });
  await key.hover();
  await page.mouse.down();
  await expect
    .poll(() => page.evaluate(() => window.musicSources.at(-1).duration))
    .toBeCloseTo(2, 2);
  const note = await page.evaluate(() => {
    const { context, ...trace } = window.musicSources.at(-1);
    return trace;
  });
  expect(note.loop).toBe(false);
  expect(note.earlyRms).toBeGreaterThan(0.01);
  expect(note.lateRms).toBeLessThan(note.earlyRms / 4);
  await expect
    .poll(() => page.evaluate(() => window.musicSources.at(-1).ended))
    .toBe(true);
  await expect(key).toHaveCSS("background-color", "rgb(66, 153, 175)");
  expect(await page.evaluate(() => window.musicSources.at(-1).stopped)).toBe(false);
  await page.mouse.up();
  await expect(key).toHaveCSS("background-color", "rgb(43, 59, 74)");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(music).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.musicSources.at(-1).context.state))
    .toBe("closed");
});

test.describe("offline on a touch viewport", () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } });

  test("the full song rail and piano work after an offline reload", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole("button", { name: "Music", exact: true }).tap();
    const music = page.getByRole("region", { name: "Music" });
    const songs = music.getByRole("region", { name: "Songs" });
    await expect(songs.getByRole("button")).toHaveCount(18);
    await expect.poll(() => songs.locator("img").evaluateAll((icons) =>
      icons.length === 18 && icons.every((icon, index) =>
        icon.getAttribute("src") === `/music/song-${index}.png` &&
        icon.complete && icon.naturalWidth === 48 && icon.naturalHeight === 48,
      ),
    )).toBe(true);
    const progress = music.getByRole("progressbar");
    await expect
      .poll(() => progress.evaluate((element) => element.value))
      .toBeGreaterThan(0.005);

    await songs.getByRole("button", { name: "New World Largo" }).tap();
    await expect(music.getByRole("heading")).toHaveText("New World Largo");
    await expect
      .poll(() => progress.evaluate((element) => element.value))
      .toBeGreaterThan(0.005);

    await music.getByRole("button", { name: "Free Play" }).tap();
    const keyboard = music.getByRole("group", { name: "Piano keyboard" });
    await expect(keyboard.getByRole("button")).toHaveCount(25);
    await keyboard.getByRole("button", { name: "C 5", exact: true }).tap();
    await page.getByRole("button", { name: "Home", exact: true }).tap();
    await expect(music).toBeHidden();
  });
});

test("overlapping piano keys fade between voices at the configured Music volume", async ({ page }) => {
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { music: { volume: 0.25 } } }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("toddlerbox-activity-settings", JSON.stringify({ music: { volume: 0.25 } }));
    const connections = new WeakMap();
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      connections.set(this, destination);
      return connect.call(this, destination, ...args);
    };
    const create = AudioContext.prototype.createBufferSource;
    window.pianoMix = { starts: 0, jumps: [], fades: [], masterGains: [], stops: [] };
    AudioContext.prototype.createBufferSource = function () {
      const source = create.call(this);
      const start = source.start.bind(source);
      const stop = source.stop.bind(source);
      source.start = (...args) => {
        if (source.buffer.duration <= 2.01) {
          const envelope = connections.get(source);
          const level = connections.get(envelope).gain;
          const master = connections.get(connections.get(envelope));
          window.pianoMix.starts++;
          window.pianoMix.masterGains.push(master.gain?.value);
          const jump = level.setValueAtTime.bind(level);
          level.setValueAtTime = (gain, time) => {
            window.pianoMix.jumps.push(gain);
            return jump(gain, time);
          };
          const fade = level.setTargetAtTime.bind(level);
          level.setTargetAtTime = (gain, time, duration) => {
            window.pianoMix.fades.push({ gain, duration });
            return fade(gain, time, duration);
          };
          source.stop = (...args) => {
            window.pianoMix.stops.push(args[0] === undefined ? 0 : args[0] - this.currentTime);
            return stop(...args);
          };
        }
        return start(...args);
      };
      return source;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Music", exact: true }).click();
  const music = page.getByRole("region", { name: "Music" });
  const progress = music.getByRole("progressbar");
  await expect.poll(() => progress.evaluate((element) => element.value)).toBeGreaterThan(0.02);
  await music.getByRole("button", { name: "Free Play" }).click();
  await page.evaluate(async () => {
    const play = (key, type) => key.dispatchEvent(
      new KeyboardEvent(type, { key: " ", bubbles: true }),
    );
    const keys = [...document.querySelectorAll(".music-key")].slice(0, 10);
    for (const key of keys) {
      play(key, "keydown");
      // Allow the preloaded buffer's promise to start its source before release.
      await Promise.resolve();
      play(key, "keyup");
    }
  });
  const mix = await page.evaluate(() => window.pianoMix);
  expect(mix.starts).toBe(10);
  expect(mix.jumps).toEqual([]);
  expect(mix.masterGains).toEqual(Array(10).fill(0.25));
  expect(mix.fades.some(({ gain, duration }) => gain > 0 && duration > 0)).toBe(true);
  expect(mix.fades.filter(({ gain }) => gain === 0)).toHaveLength(2);
  expect(mix.stops.every((delay) => delay > 0)).toBe(true);
});

test("Music replays its decoded track, pauses on pagehide and rests between renders", async ({ page }) => {
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { music: { autoplay: false } } }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("toddlerbox-activity-settings", JSON.stringify({ music: { autoplay: false } }));
    window.songTrace = { starts: 0, stops: 0, fetches: 0, frames: 0 };
    const request = window.fetch;
    window.fetch = (url, ...args) => {
      if (url === "/music/mary.wav") window.songTrace.fetches++;
      return request(url, ...args);
    };
    const frame = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      if (callback.name === "render") window.songTrace.frames++;
      return frame(callback);
    };
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function () {
      const source = create.call(this);
      const start = source.start.bind(source);
      const stop = source.stop.bind(source);
      source.stop = (...args) => {
        if (source.buffer.duration > 2) window.songTrace.stops++;
        return stop(...args);
      };
      source.start = (...args) => {
        if (source.buffer.duration <= 2) return start(...args);
        window.songTrace.starts++;
        // End the initial song early so the replay path can run immediately.
        if (window.songTrace.starts === 1) return start(args[0], args[1], 0.15);
        return start(...args);
      };
      return source;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Music", exact: true }).click();
  const music = page.getByRole("region", { name: "Music" });
  const play = music.getByRole("button", { name: "Play", exact: true });
  const progress = music.getByRole("progressbar");
  const state = () => page.evaluate(() => window.songTrace);
  await expect.poll(async () => (await state()).starts).toBe(1);
  await expect(play).toBeVisible();
  await play.click();
  await expect.poll(async () => (await state()).starts).toBe(2);
  expect((await state()).fetches).toBe(1);

  const stopsBeforeHide = (await state()).stops;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect(play).toBeVisible();
  expect((await state()).stops).toBe(stopsBeforeHide + 1);
  await page.waitForTimeout(50);
  const position = await progress.evaluate((element) => element.value);
  const frames = (await state()).frames;
  await page.waitForTimeout(150);
  expect(await progress.evaluate((element) => element.value)).toBe(position);
  expect((await state()).frames).toBe(frames);
});
