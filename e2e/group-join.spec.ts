import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
  createGgwaveModem,
  type GgwaveFactoryResult,
} from "../src/audio/ggwave-modem";
import { PROFILES, protocolFor } from "../src/audio/profiles";
import { encodeWav } from "../src/audio/testing/wav";
import { checkWords } from "../src/protocol";
import { copy } from "../src/ui/copy";
import { buildKeyScreech } from "../src/ui/model/send-sealed";

// Crypto task 9.3: a heard KEY_OFFER opens the Key offer sheet; Ignore leaves the
// group alone; the looped offer is heard again; Join group locks the phone. The fake
// microphone plays a generated WAV (test-results/, not committed) of one key screech.
const NAME = "Harbor Two";
const KEY = Uint8Array.from({ length: 16 }, (_, i) => 0x30 + i * 7);
const RATE = 48_000;
const WAV = fileURLToPath(
  new URL("../test-results/key-offer/key-offer.wav", import.meta.url),
);
const g = copy.group;

test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${WAV}`,
    ],
  },
});

// Runs before the browser launches (no browser fixture is requested here).
test.beforeAll(async () => {
  // Two screeches of the same group with different message IDs, 12 s apart. A replay of
  // the same wire would be dropped as a duplicate frame, so the second hearing needs
  // its own ID. The gap leaves time to tap Ignore before the second one arrives.
  const name = new TextEncoder().encode(NAME);
  const wires = [buildKeyScreech(KEY, name), buildKeyScreech(KEY, name)].map(
    (w) => {
      if (!w.ok) throw new Error(`buildKeyScreech: ${w.error.code}`);
      return w.value;
    },
  );
  const factory = createRequire(import.meta.url)(
    "../vendor/ggwave.js",
  ) as () => Promise<GgwaveFactoryResult>;
  const modem = await createGgwaveModem(factory, { txSampleRate: RATE });
  try {
    const profile = PROFILES.call;
    const waves = wires.map((w) =>
      modem.modulate(w, protocolFor(profile, 0), profile.volume),
    );
    const total = waves.reduce((n, w) => n + w.length, 0);
    const samples = new Float32Array(total + 14 * RATE);
    let at = RATE;
    for (const w of waves) {
      samples.set(w, at);
      at += w.length + 12 * RATE;
    }
    mkdirSync(dirname(WAV), { recursive: true });
    writeFileSync(WAV, encodeWav(samples, RATE));
  } finally {
    modem.dispose();
  }
});

test("join flow: heard offer, Ignore, heard again, Join group, reload keeps it", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const words = await checkWords(KEY, new TextEncoder().encode(NAME));
  if (!words.ok) throw new Error(`checkWords: ${words.error.code}`);

  await page.goto("?e2e=1");
  await page.getByRole("dialog").getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("switch", { name: "Power" }).click();
  await expect(page.getByRole("switch", { name: "Power" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  const offer = page.locator('[data-sheet="key-offer"]');
  const openBar = page.getByRole("group", { name: g.bar.group, exact: true });

  // First hearing: the sheet shows the name and the four check words.
  await expect(offer).toBeVisible({ timeout: 60_000 });
  await expect(offer).toContainText(g.offer.title(NAME));
  await expect(
    offer.getByRole("img", { name: g.bar.checkWords(words.value) }),
  ).toBeVisible();

  // Ignore: the group is unchanged (still the open bar).
  await offer.getByRole("button", { name: g.sheet.ignore }).click();
  await expect(offer).toHaveCount(0);
  await expect(openBar).toContainText(g.bar.openTitle);

  // The second screech has a new message ID. After Ignore it is a new offer.
  await expect(offer).toBeVisible({ timeout: 60_000 });
  await expect(
    offer.getByRole("img", { name: g.bar.checkWords(words.value) }),
  ).toBeVisible();
  await offer.getByRole("button", { name: g.sheet.join }).click();

  // Joined: the Locked bar and the Locked mode switch.
  await expect(offer).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: g.bar.groupNamed(NAME) }),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", { name: g.mode.name(g.mode.locked) }),
  ).toBeVisible();

  // Reload: the group comes back from IndexedDB.
  await page.reload();
  await expect(
    page.getByRole("group", { name: g.bar.groupNamed(NAME) }),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", { name: g.mode.name(g.mode.locked) }),
  ).toBeVisible();
});
