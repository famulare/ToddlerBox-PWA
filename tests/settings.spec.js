import { expect, test } from "@playwright/test";

test("partial and malformed activity settings retain valid preferences and safe defaults", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { DEFAULT_SETTINGS, normalizeSettings, saveLocalSettings, settings } =
      await import("/settings.js");
    const stored = saveLocalSettings({
      reading: { mode: "letters", wordSets: ["digraphs", "digraphs"], letterCase: "x", volume: 2 },
      math: { mode: "addition", maxNumber: 2.5, lowNumberWeight: 0, volume: 0 },
      music: { autoplay: 0, volume: -1, latencyMs: -600 },
      photos: { showArrows: true },
    });
    return { defaults: DEFAULT_SETTINGS, invalid: normalizeSettings([]), stored, reloaded: settings() };
  });
  expect(result.invalid).toEqual(result.defaults);
  expect(result.reloaded).toEqual(result.stored);
  expect(result.stored).toEqual({
    reading: { ...result.defaults.reading, mode: "letters", wordSets: ["digraphs"], volume: 1 },
    math: { ...result.defaults.math, mode: "addition", volume: 0 },
    music: { ...result.defaults.music, volume: 0, latencyMs: -500 },
    photos: { showArrows: true },
  });
});
