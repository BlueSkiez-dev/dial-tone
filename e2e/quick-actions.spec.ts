import { expect, type Page, test } from "@playwright/test";
import { decodeFrame } from "../src/protocol";
import { copy } from "../src/ui/copy";

// Quick actions task 12.2 (Requirement 19.21), against the built app (preview project).
//
// Position: `window.__dialtone.setFakePosition` (only with ?e2e=1) scripts the next
// Location reads. Time: Playwright's `page.clock` fakes Date and timers, so the 30 s read
// window, the 5 min stale gate, the 2 s hold and the 5 s confirm window run in
// milliseconds. The microphone is the repo's fake device.
//
// Manual checks on real phones, not covered here: the Geolocation permission prompt on
// iOS and Android, and WebKit and iOS audio (Playwright runs Chromium only).
// Not covered: a second page hearing the SOS. The fake mic loops one fixed fixture and
// the preview build has no heard-frame injection, so the test decodes the wire that
// the first page handed to the transport and checks it is a plain (open) SOS frame.

const q = copy.quick;
const FIX = { lat: 48.8584, lon: 2.2945, accuracyM: 10 };
const TYPE = { text: 0, location: 1, safe: 2, sos: 3 } as const;

type Script =
  | { kind: "ok"; delayMs?: number; fix: typeof FIX }
  | { kind: "denied" | "unavailable" | "timeout"; delayMs?: number }
  | { kind: "pending" };

async function boot(page: Page): Promise<void> {
  await page.clock.install();
  await page.goto("?e2e=1");
  const skip = page.getByRole("dialog").getByRole("button", { name: "Skip" });
  if (await skip.isVisible()) await skip.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const power = page.getByRole("switch", { name: "Power" });
  await power.click();
  await page.clock.runFor(1000); // self-test
  await expect(power).toHaveAttribute("aria-checked", "true");
  // The fake mic loops a fixture frame. Stop listening so heard slips and hints do not
  // mix into what these tests assert. Sending still works.
  const latch = page.locator(".listen-latch-button");
  await latch.click();
  await expect(latch).toHaveAttribute("aria-pressed", "false");
  await page.clock.runFor(100);
}

const script = (page: Page, s: Script | null) =>
  page.evaluate(
    (v) =>
      (
        window as unknown as { __dialtone: { setFakePosition(v: unknown): void } }
      ).__dialtone.setFakePosition(v),
    s,
  );

const sentCount = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __dialtone: { sent: Uint8Array[] } }).__dialtone
        .sent.length,
  );

async function lastSent(page: Page) {
  const wire = await page.evaluate(() => {
    const s = (window as unknown as { __dialtone: { sent: Uint8Array[] } })
      .__dialtone.sent;
    const w = s.at(-1);
    return w === undefined ? null : Array.from(w);
  });
  if (wire === null) throw new Error("nothing sent");
  const f = decodeFrame(Uint8Array.from(wire));
  if (!f.ok) throw new Error(`decodeFrame: ${f.error.code}`);
  return f.value;
}

const notice = (page: Page, text: string) =>
  page.locator('article.slip[data-kind="system"]', { hasText: text });
const transmit = (page: Page) => page.locator(".transmit-key");
/** Keyboard activation: Playwright's click waits forever on an aria-disabled button. */
async function pressTransmit(page: Page) {
  await transmit(page).focus();
  await page.keyboard.press("Enter");
}
const hint = (page: Page) => page.locator("#status-hint");
const stamp = (page: Page) => page.locator(".stamp");
const locationKey = (page: Page) =>
  page.getByRole("button", { name: q.locationKey, exact: true });
const safeKey = (page: Page) =>
  page.getByRole("button", { name: q.safeKey, exact: true });
const sosButton = (page: Page) =>
  page.getByRole("button", { name: q.sosName, exact: true });
const sendNow = (page: Page) =>
  page.getByRole("button", { name: q.sendNow, exact: true });
const cancel = (page: Page) =>
  page.getByRole("button", { name: q.cancelName, exact: true });

async function holdSos(page: Page, ms: number) {
  const box = await sosButton(page).boundingBox();
  if (box === null) throw new Error("no SOS box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(ms);
  await page.mouse.up();
}

test("I'm safe: stage, then Transmit sends one SAFE frame", async ({ page }) => {
  await boot(page);
  await safeKey(page).click();
  await expect(stamp(page)).toHaveAttribute("data-kind", "safe");
  await expect(safeKey(page)).toHaveAttribute("aria-pressed", "true");
  expect(await sentCount(page)).toBe(0); // staging sends nothing
  await transmit(page).click();
  await expect.poll(() => sentCount(page)).toBe(1);
  const f = await lastSent(page);
  expect(f.header.type).toBe(TYPE.safe);
  expect(f.header.encrypted).toBe(false);
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toContainText(copy.slip.safeKicker);
});

test("Location: granted fix is staged, Transmit sends one LOCATION frame", async ({
  page,
}) => {
  await boot(page);
  await script(page, { kind: "ok", fix: FIX });
  await locationKey(page).click();
  await expect(stamp(page)).toHaveAttribute("data-kind", "location");
  await expect(stamp(page).locator(".stamp__age")).toContainText(q.ageNow);
  expect(await sentCount(page)).toBe(0);
  await transmit(page).click();
  await expect.poll(() => sentCount(page)).toBe(1);
  const f = await lastSent(page);
  expect(f.header.type).toBe(TYPE.location);
  expect(f.body.length).toBeGreaterThanOrEqual(7);
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toContainText(q.locationHonesty);
});

test("Location denied prints the plain notice and sends nothing", async ({
  page,
}) => {
  await boot(page);
  await script(page, { kind: "denied" });
  await locationKey(page).click();
  await expect(notice(page, q.notices.locationDenied.text)).toHaveCount(1);

  expect(await sentCount(page)).toBe(0);
});

test("Location failed fix prints the unavailable notice", async ({ page }) => {
  await boot(page);
  await script(page, { kind: "unavailable" });
  await locationKey(page).click();
  await expect(notice(page, q.notices.locationUnavailable.text)).toHaveCount(1);

  expect(await sentCount(page)).toBe(0);
});

test("Location with no answer ends at 30 s with the timeout notice", async ({
  page,
}) => {
  await boot(page);
  await script(page, { kind: "pending" });
  await locationKey(page).click();
  // Reading: the Cancel_Control shows in the Status_Window.
  await expect(cancel(page)).toBeVisible();
  // Pending: Transmit is aria-disabled (still focusable) and refuses, nothing is sent.
  await expect(transmit(page)).toHaveAttribute("aria-disabled", "true");
  await pressTransmit(page);
  expect(await sentCount(page)).toBe(0);
  await page.clock.runFor(29_000);
  await expect(cancel(page)).toBeVisible();
  await expect(notice(page, q.notices.locationTimeout.text)).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(notice(page, q.notices.locationTimeout.text)).toHaveCount(1);
  await expect(cancel(page)).toHaveCount(0);
  expect(await sentCount(page)).toBe(0);
});

test("Cancel ends a read: no slip, no error, nothing sent", async ({ page }) => {
  await boot(page);
  await script(page, { kind: "pending" });
  await locationKey(page).click();
  await expect(cancel(page)).toBeVisible();
  await cancel(page).click();
  await expect(cancel(page)).toHaveCount(0);
  await expect(hint(page)).not.toHaveText(q.finding);
  await expect(page.locator(".status-code")).not.toHaveText("ERROR");
  // Even a late answer after the Cancel changes nothing.
  await page.clock.runFor(35_000);
  await expect(notice(page, q.notices.locationTimeout.text)).toHaveCount(0);
  await expect(stamp(page).locator(".stamp__age")).toHaveCount(0);
  expect(await sentCount(page)).toBe(0);
});

test("a fix after a slow permission answer but before 30 s is accepted", async ({
  page,
}) => {
  await boot(page);
  await script(page, { kind: "ok", delayMs: 20_000, fix: FIX });
  await locationKey(page).click();
  await expect(cancel(page)).toBeVisible();
  await page.clock.runFor(19_000);
  await expect(cancel(page)).toBeVisible();
  await expect(stamp(page).locator(".stamp__age")).toHaveCount(0);
  await page.clock.runFor(2_000);
  await expect(stamp(page).locator(".stamp__age")).toContainText(q.ageNow);
  await transmit(page).click();
  await expect.poll(() => sentCount(page)).toBe(1);
  expect((await lastSent(page)).header.type).toBe(TYPE.location);
});

test("a position older than 5 minutes is marked OLD and Transmit refuses with the hint", async ({
  page,
}) => {
  await boot(page);
  await script(page, { kind: "ok", fix: FIX });
  await locationKey(page).click();
  await expect(stamp(page).locator(".stamp__age")).toBeVisible();
  await page.clock.fastForward(301_000);
  await expect(stamp(page)).toHaveAttribute("data-stale", "true");
  await expect(stamp(page).locator(".stamp__old")).toHaveText(q.old);
  await expect(transmit(page)).toHaveAttribute("aria-disabled", "true");
  await pressTransmit(page);
  await expect(hint(page)).toHaveText(q.positionOld);
  expect(await sentCount(page)).toBe(0);
  // Tapping Location again refreshes it and Transmit works.
  await locationKey(page).click();
  await expect(stamp(page)).not.toHaveAttribute("data-stale", "true");
  await transmit(page).click();
  await expect.poll(() => sentCount(page)).toBe(1);
});

test("SOS: a 2 s hold sends one plain SOS frame", async ({ page }) => {
  await boot(page);
  await holdSos(page, 2_100);
  await expect.poll(() => sentCount(page)).toBe(1);
  const f = await lastSent(page);
  expect(f.header.type).toBe(TYPE.sos);
  expect(f.header.encrypted).toBe(false);
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toContainText(q.sosHonesty);
  await expect(page.locator(".sos-card")).toHaveCount(0);
});

test("SOS: an early release sends nothing", async ({ page }) => {
  await boot(page);
  await holdSos(page, 1_000);
  await page.clock.runFor(3_000);
  expect(await sentCount(page)).toBe(0);
});

test("SOS: a tap opens the confirm window, Send SOS now sends", async ({
  page,
}) => {
  await boot(page);
  await sosButton(page).click();
  expect(await sentCount(page)).toBe(0); // a tap alone never sends
  const card = page.locator(".sos-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText(q.sendNow);
  await expect(card).toContainText(q.sosOpen);
  await expect(card).toContainText(q.sosHonesty);
  await expect(card).toContainText(q.sosHoldTip);
  await sendNow(page).click();
  await expect.poll(() => sentCount(page)).toBe(1);
  expect((await lastSent(page)).header.type).toBe(TYPE.sos);
  await expect(card).toHaveCount(0);
});

test("SOS: a tap then a 5 s wait sends nothing and closes the window", async ({
  page,
}) => {
  await boot(page);
  await sosButton(page).click();
  await expect(page.locator(".sos-card")).toBeVisible();
  await page.clock.runFor(4_000);
  await expect(page.locator(".sos-card")).toBeVisible();
  await page.clock.runFor(1_500);
  await expect(page.locator(".sos-card")).toHaveCount(0);
  expect(await sentCount(page)).toBe(0);
});

test("keyboard: quick keys, Transmit and the SOS window work without a pointer", async ({
  page,
}) => {
  await boot(page);
  await safeKey(page).focus();
  await page.keyboard.press("Enter");
  await expect(stamp(page)).toHaveAttribute("data-kind", "safe");
  await page
    .getByRole("button", { name: "Clear staged message" })
    .press("Enter");
  await expect(stamp(page)).toHaveCount(0);

  // A key press on SOS opens the window with Send now focused. Enter sends.
  await sosButton(page).focus();
  await page.keyboard.press("Space");
  await expect(sendNow(page)).toBeFocused();
  expect(await sentCount(page)).toBe(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => sentCount(page)).toBe(1);
  expect((await lastSent(page)).header.type).toBe(TYPE.sos);
});

test("SOS while Locked goes out as a plain SOS and says so", async ({ page }) => {
  test.setTimeout(120_000);
  const g = copy.group;
  const GROUP = "Quick Camp";
  await boot(page);
  const bar = page.getByRole("group", { name: g.bar.group, exact: true });
  await bar.getByRole("button", { name: g.bar.key }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: g.sheet.createGroup })
    .click();
  const create = page.getByRole("dialog");
  await create.getByRole("textbox", { name: g.create.fieldLabel }).fill(GROUP);
  await create.getByRole("button", { name: g.sheet.createKey }).click();
  await page
    .locator('[data-sheet="key-share"]')
    .getByRole("button", { name: g.sheet.done })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: g.transmit.locked(GROUP) }),
  ).toBeVisible();

  await holdSos(page, 2_100);
  await expect.poll(() => sentCount(page)).toBe(1);
  // What a second page would hear: type 3, not sealed, readable without any key.
  const f = await lastSent(page);
  expect(f.header.type).toBe(TYPE.sos);
  expect(f.header.encrypted).toBe(false);
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toContainText(q.sosOpen);
});

test("quick actions make no network request", async ({ page }) => {
  const origin = (u: string) => new URL(u).origin;
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await boot(page);
  await script(page, { kind: "ok", fix: FIX });
  await locationKey(page).click();
  await expect(stamp(page).locator(".stamp__age")).toBeVisible();
  await safeKey(page).click();
  await sosButton(page).click();
  await page.clock.runFor(6_000);
  const base = origin(page.url());
  expect(
    requests.filter((u) => !u.startsWith("data:") && origin(u) !== base),
  ).toEqual([]);
  expect(requests.filter((u) => /geolocat|api|ipinfo/i.test(u))).toEqual([]);
});
