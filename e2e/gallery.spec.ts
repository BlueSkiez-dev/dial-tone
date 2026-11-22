import { expect, test } from "@playwright/test";
import { openGallery, type Snapshot, snapshot } from "./helpers";

// One row per GalleryName (src/ui/model/gallery.ts). The expected values follow the
// status table (requirement 8.3) applied to each fixture.
// `slips` is the number of slips on the Tape; 0 means the empty text shows.
interface Row {
  code: string;
  leds: string[];
  sheet?: string;
  lit?: number;
  over?: boolean;
  slips?: number;
}

const READY = { code: "OK", leds: ["MR", "AA"] };
const NO_CARRIER = { code: "NO CARRIER", leds: ["MR"] };
// State 12 and the denied sheets: Figma reads OK, AA dark.
const MIC_OFF = { code: "OK", leds: ["MR"] };

const ROWS: Record<string, Row> = {
  off: { code: "— — —", leds: [] },
  selftest: { code: "ATZ", leds: ["MR", "AA", "CD", "OH", "RD", "SD"] },
  ready: { ...READY, lit: 8 },
  sending: { code: "ATDT", leds: ["MR", "AA", "SD"], lit: 8 },
  hearing: { code: "CARRIER", leds: ["MR", "AA", "CD"] },
  received: { code: "CONNECT", leds: ["MR", "AA", "RD"], slips: 2 },
  "sos-held": { code: "ATDT", leds: ["MR", "AA"] },
  "sos-received": { code: "OK", leds: ["MR", "AA", "OH"] },
  call: { code: "OK", leds: ["MR", "AA", "OH"] },
  quiet: READY,
  "too-long": { ...READY, lit: 24, over: true },
  "mic-off": MIC_OFF,
  "not-listening": NO_CARRIER,
  "tape-expanded": { ...READY, slips: 5 },
  legend: READY,
  beige: { ...READY, slips: 1 }, // same slip as first-power; the reachability test compares them
  "onboarding-1": { code: "— — —", leds: [], sheet: "onboarding-1" },
  "onboarding-2": { code: "— — —", leds: [], sheet: "onboarding-2" },
  "onboarding-3": { code: "— — —", leds: [], sheet: "onboarding-3" },
  "first-power": { ...READY, slips: 1 }, // the "Listening while open" system slip (Figma New 04)
  "mic-denied": { ...MIC_OFF, sheet: "microphone" },
  "mic-reset": { ...MIC_OFF, sheet: "microphone" },
  "install-sheet": { ...READY, sheet: "install" },
  "install-notice": READY,
  "update-ready": { ...READY, slips: 1 },
  "key-open": { ...READY, sheet: "key-open" },
  "key-create": { ...READY, sheet: "key-create" },
  "key-share": { ...READY, sheet: "key-share" },
  "key-join": { ...READY, sheet: "key-join" },
  "key-offer": { ...READY, sheet: "key-offer" },
  "group-screen-07": { ...READY, sheet: "key-open" },
  "group-screen-08": { ...READY, sheet: "key-create" },
  "group-screen-09": { ...READY, sheet: "key-share" },
  "group-screen-10": { ...READY, sheet: "key-join" },
  "group-screen-11": { ...READY, sheet: "key-offer" },
  "group-screen-12": { ...READY, slips: 2 },
  "group-screen-13": { ...READY, slips: 1 },
};

// Component-only names (Figma component frames): the part alone, no device.
// `part` is the `data-part` of the wrapper, `sel` something that part must show.
const PARTS: Record<string, { part: string; sel: string; text?: string }> = {
  "group-bar-open": {
    part: "bar",
    sel: ".gallery-part",
    text: "Anyone nearby can read",
  },
  "group-bar-loading": { part: "bar", sel: ".gallery-part" },
  "group-bar-locked-switch": { part: "bar", sel: ".gallery-part", text: "Locked \u00b7 " },
  "group-bar-held-open": { part: "bar", sel: ".gallery-part", text: "Shelter B" },
  "group-bar-locked": { part: "bar", sel: ".gallery-part", text: "Locked \u00b7 " },
  "mode-switch-locked": { part: "mode-switch", sel: ".gallery-part" },
  "mode-switch-open": { part: "mode-switch", sel: ".gallery-part" },
  "mode-switch-locked-disabled": { part: "mode-switch", sel: ".gallery-part" },
  "mode-switch-open-disabled": { part: "mode-switch", sel: ".gallery-part" },
  "check-words": { part: "check-words", sel: ".gallery-part", text: "abandon" },
  "locked-slip": { part: "slip", sel: '.gallery-part .slip[data-kind="locked"]' },
  "locked-no-key-slip": {
    part: "slip",
    sel: '.gallery-part .slip[data-kind="locked-no-key"]',
  },
};

for (const [name, p] of Object.entries(PARTS)) {
  test(`gallery ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openGallery(page, name);
    await expect(page.locator(".device")).toHaveCount(0);
    await expect(page.locator(`.gallery-part[data-part="${p.part}"]`)).toHaveCount(1);
    await expect(page.locator(p.sel).first()).toBeVisible();
    if (p.text !== undefined) {
      await expect(page.locator(".gallery-part")).toContainText(p.text, {
        ignoreCase: true,
      });
    }
    expect(errors).toEqual([]);
  });
}

for (const [name, row] of Object.entries(ROWS)) {
  test(`gallery ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openGallery(page, name);

    const snap: Snapshot = await snapshot(page);
    expect(snap.code).toBe(row.code);
    expect(snap.leds).toEqual(row.leds);
    expect(snap.sheet).toBe(row.sheet ?? null);
    expect(snap.lit).toBe(row.lit ?? 0);
    expect(snap.over).toBe(row.over ?? false);

    // Tape heading, and the empty text when there is no paper.
    await expect(page.locator(".listen-latch-caption")).toHaveText("Tape");
    const slips = row.slips ?? 0;
    if (slips === 0) {
      await expect(page.locator(".tape-empty")).toHaveText(
        "No paper yet. Messages you send and hear print here, and anything you hear can be passed on to the next phone.",
      );
    } else {
      await expect(page.locator(".tape .slip")).toHaveCount(slips);
    }
    expect(errors).toEqual([]);
  });
}

test("gallery covers every GalleryName", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("src/ui/model/gallery.ts", "utf8");
  const block = /export type GalleryName =([\s\S]*?);/.exec(src)?.[1] ?? "";
  const names = [...block.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(0);
  expect(names.sort()).toEqual(
    [...Object.keys(ROWS), ...Object.keys(PARTS)].sort(),
  );
});

test("gallery sos-held renders the SOS button with the ring part filled", async ({
  page,
}) => {
  await openGallery(page, "sos-held");
  await expect(page.locator(".sos-button")).toHaveAttribute(
    "data-state",
    "holding",
  );
  await expect(page.locator(".sos-progress")).toHaveAttribute(
    "data-fill",
    "0.600",
  );
});

test("gallery sos-received renders the SOS slip with its band", async ({
  page,
}) => {
  await openGallery(page, "sos-received");
  await expect(page.locator('.slip[data-kind="sos"]')).toHaveCount(1);
  await expect(page.locator(".sos-slip-band")).toHaveText("*** SOS ***");
  await expect(page.locator(".status-window [data-led='OH']")).toHaveAttribute(
    "data-on",
    "true",
  );
});

test("the live app (no state) renders no SOS parts", async ({ page }) => {
  await page.goto("/");
  await page.locator(".device").waitFor();
  await expect(page.locator(".sos-button")).toHaveCount(0);
  await expect(page.locator(".sos-slip-band")).toHaveCount(0);
  await expect(page.locator('.slip[data-kind="sos"]')).toHaveCount(0);
  await expect(page.locator(".sos-wrap")).toHaveCount(0);
});

test("an unknown ?state= falls back to the live app", async ({ page }) => {
  await page.goto("/?state=nope");
  await page.locator(".device").waitFor();
  await expect(page.locator(".sos-button")).toHaveCount(0);
});

// Group key bar words line (Figma 270:375, 318:21): wraps in a 167 px column, never cut off, and the
// text block matches Figma (name at y 9.5, words at y 24.5 inside the 66 px display).
for (const [name, height] of [
  ["group-bar-locked-switch", 118],
  ["group-bar-locked", 66.05],
] as const) {
  test(`gallery ${name}: words line wraps, fits, and matches Figma`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openGallery(page, name);
    const bar = page.locator(".group-key-bar");
    // The gallery part is wider than the 304 px component; pin the Figma width for the measurement.
    await bar.evaluate((el) => {
      el.style.width = "304px";
    });
    const words = page.locator(".group-key-words");
    await expect(words).toBeVisible();

    const measure = () =>
      page.evaluate(() => {
        const r = (s: string) => document.querySelector(s)?.getBoundingClientRect();
        const w = document.querySelector(".group-key-words") as HTMLElement;
        const lh = Number.parseFloat(getComputedStyle(w).lineHeight);
        const d = r(".group-key-display");
        const n = r(".group-key-name");
        const b = r(".group-key-bar");
        const wr = w.getBoundingClientRect();
        if (!d || !n || !b) throw new Error("missing");
        return {
          bar: b.height,
          display: d.height,
          nameY: n.top - d.top,
          wordsY: wr.top - d.top,
          wordsH: wr.height,
          lines: Math.round(wr.height / lh),
          clipped: w.scrollHeight > w.clientHeight,
          inBar: wr.bottom <= b.bottom && wr.right <= d.right,
          inDisplay: wr.bottom <= d.bottom,
          width: wr.width,
          overflowX: w.scrollWidth > w.clientWidth,
        };
      });

    // The Figma fixture (YARROW LANTERN JADE CIRRUS wraps to two lines at 167 px).
    const m = await measure();
    expect(m.bar).toBeCloseTo(height, 1);
    expect(m.clipped).toBe(false);
    expect(m.inBar && m.inDisplay).toBe(true);
    expect(m.wordsH).toBeGreaterThanOrEqual(32);
    expect(m.nameY).toBeCloseTo(9.5, 0);
    expect(m.wordsY).toBeCloseTo(24.5, 0);
    expect(m.width).toBeCloseTo(166.6, 0);

    // Longest realistic line: the four longest WORD_LIST words (8 letters). Words are never cut off, bar height is unchanged.
    await words.evaluate((el) => {
      el.textContent = "Locked \u00b7 ABSTRACT ACCIDENT ACOUSTIC ANNOUNCE";
    });
    const long = await measure();
    // 8-letter words need a third line at 167 px (about 24 characters per line); it still fits the display.
    expect(long.lines).toBeLessThanOrEqual(3);
    expect(long.nameY).toBeGreaterThanOrEqual(0);
    expect(long.clipped).toBe(false);
    expect(long.overflowX).toBe(false);
    expect(long.inBar && long.inDisplay).toBe(true);
    expect(long.bar).toBeCloseTo(height, 1);
    await expect(bar).toBeVisible();
  });
}

test("group-screen-12: the live bar keeps 118 px and shows the whole words line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openGallery(page, "group-screen-12");
  const m = await page.evaluate(() => {
    const w = document.querySelector(".group-key-words") as HTMLElement;
    const b = document.querySelector(".group-key-bar") as HTMLElement;
    const d = document.querySelector(".group-key-display") as HTMLElement;
    const wr = w.getBoundingClientRect();
    const dr = d.getBoundingClientRect();
    return {
      bar: b.getBoundingClientRect().height,
      clipped: w.scrollHeight > w.clientHeight,
      inDisplay: wr.bottom <= dr.bottom && wr.top >= dr.top,
      nameY: (document.querySelector(".group-key-name") as HTMLElement).getBoundingClientRect().top - dr.top,
    };
  });
  expect(m.bar).toBeCloseTo(118, 1);
  expect(m.clipped).toBe(false);
  expect(m.inDisplay).toBe(true);
  expect(m.nameY).toBeCloseTo(9.5, 0);
});
