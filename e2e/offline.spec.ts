import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { decodeFrame, importGroupKey, openBody } from "../src/protocol";
import { copy } from "../src/ui/copy";

// Audio-transport task 13.1 / ui-shell task 6.5, on the built app: load once so
// the service worker precaches, go offline, reload, then power on, transmit and
// decode the fixture frame. Decoding offline proves the decode worker, the
// capture worklet and vendor/ggwave.js are all served from the precache.
const sidecar = JSON.parse(
  readFileSync(
    new URL("../tests/fixtures/call-known-frame.json", import.meta.url),
    "utf8",
  ),
) as { wireHex: string };

const BODY_TEXT = "Dial Tone fixture";

interface HookEvent {
  kind: string;
  phase?: string;
  wire?: Uint8Array;
}

test("offline: reload from the precache, transmit and decode the fixture", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);

  // 1. First load, online. Wait until the service worker is active (install,
  // and so the precache, is complete) and controls the page.
  await page.goto("?e2e=1");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  // Let late requests (fonts, the lazy workbox-window chunk) finish. Otherwise
  // the reload below aborts them and they show up as failures that are not
  // precache misses.
  await page.waitForLoadState("networkidle");

  // 2. Offline reload. Any miss would be a network error now.
  const failed: string[] = [];
  page.on("requestfailed", (r) =>
    failed.push(`${r.url()} ${r.failure()?.errorText ?? ""}`),
  );
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".device")).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  // Onboarding opens on first launch only; the reload keeps localStorage.
  const skip = page.getByRole("dialog").getByRole("button", { name: "Skip" });
  if (await skip.isVisible()) await skip.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 3. Power on from a real tap: worklet, worker and ggwave start offline.
  await page.getByRole("switch", { name: "Power" }).click();
  await expect(page.getByRole("switch", { name: "Power" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // 4. Decode the looped fixture from the fake microphone.
  const heard = page.locator('article.slip[data-kind="heard"]');
  await expect(heard.first()).toContainText(BODY_TEXT, { timeout: 60_000 });
  const hex = await page.evaluate(() => {
    const hook = (
      window as unknown as { __dialtone: { events: HookEvent[] } }
    ).__dialtone;
    const frame = hook.events.find((e) => e.kind === "frame");
    return frame?.wire === undefined
      ? undefined
      : Array.from(frame.wire as Uint8Array)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
  });
  expect(hex).toBe(sidecar.wireHex);

  // 5. Transmit offline: a Sent slip prints and the tx end event fires.
  await page.getByLabel("Message", { exact: true }).fill("Offline hello.");
  await page.locator(".transmit-key").click();
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __dialtone: { events: HookEvent[] } }
        ).__dialtone.events.some((e) => e.kind === "tx" && e.phase === "end"),
      ),
    )
    .toBe(true);

  expect(failed).toEqual([]);
});

// Crypto task 9.4: with the network off after one load, create a group, transmit a
// Sealed_Frame of type TEXT, reopen it with the same key, leave after the confirm.
// The wire comes from `__dialtone.sent`; the key bytes are read from the Key_Store
// record in IndexedDB (the app exposes no key through the hook).
test("offline: create group, send a sealed TEXT frame, reopen it, leave", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const g = copy.group;
  const GROUP = "Offline Camp";
  const MESSAGE = "Water at gym";

  await page.goto("?e2e=1");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await page.waitForLoadState("networkidle");

  // Offline from here: record every request and every failure.
  const origin = new URL(page.url()).origin;
  const requests: string[] = [];
  const failed: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("requestfailed", (r) =>
    failed.push(`${r.url()} ${r.failure()?.errorText ?? ""}`),
  );
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".device")).toBeVisible();

  const skip = page.getByRole("dialog").getByRole("button", { name: "Skip" });
  if (await skip.isVisible()) await skip.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("switch", { name: "Power" }).click();
  await expect(page.getByRole("switch", { name: "Power" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // Create a group.
  const bar = page.getByRole("group", { name: g.bar.group, exact: true });
  await bar.getByRole("button", { name: g.bar.key }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: g.sheet.createGroup })
    .click();
  const create = page.getByRole("dialog");
  await create.getByRole("textbox", { name: g.create.fieldLabel }).fill(GROUP);
  await create.getByRole("button", { name: g.sheet.createKey }).click();
  const share = page.locator('[data-sheet="key-share"]');
  await expect(share).toContainText(GROUP);
  await share.getByRole("button", { name: g.sheet.done }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Transmit a locked message. The sent wire is the one sealed frame.
  await page.getByRole("textbox", { name: "Message" }).fill(MESSAGE);
  const transmit = page.getByRole("button", { name: g.transmit.locked(GROUP) });
  await expect(transmit).toBeEnabled();
  await transmit.click();
  await expect(
    page.locator('article.slip[data-kind="sent"]').first(),
  ).toContainText(copy.slip.lockedLabel(GROUP), { timeout: 60_000 });

  // Reopen it with the same key.
  const readSealed = () =>
    page.evaluate(async () => {
      const hook = (window as unknown as { __dialtone: { sent: Uint8Array[] } })
        .__dialtone;
      const wire = hook.sent.at(-1);
      const key = await new Promise<Uint8Array | null>((resolve) => {
        const open = indexedDB.open("dialtone.v1");
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const db = open.result;
          const get = db
            .transaction("group", "readonly")
            .objectStore("group")
            .get("active");
          get.onsuccess = () => {
            db.close();
            const rec = get.result as { key?: Uint8Array } | undefined;
            resolve(rec?.key ?? null);
          };
          get.onerror = () => {
            db.close();
            resolve(null);
          };
        };
      });
      return wire === undefined || key === null
        ? null
        : { wire: Array.from(wire), key: Array.from(key) };
    });
  await expect.poll(async () => (await readSealed()) !== null).toBe(true);
  const sealed = await readSealed();
  if (sealed === null) throw new Error("no sealed wire or key");

  const frame = decodeFrame(Uint8Array.from(sealed.wire));
  if (!frame.ok) throw new Error(`decodeFrame: ${frame.error}`);
  expect(frame.value.header.encrypted).toBe(true);
  expect(frame.value.header.type).toBe(0); // TEXT
  const key = await importGroupKey(Uint8Array.from(sealed.key));
  if (!key.ok) throw new Error(`importGroupKey: ${key.error.code}`);
  const opened = await openBody(key.value, frame.value);
  if (!opened.ok) throw new Error(`openBody: ${opened.error.code}`);
  expect(new TextDecoder().decode(opened.value)).toBe(MESSAGE);

  // Leave through the confirm.
  await page
    .getByRole("group", { name: g.bar.groupNamed(GROUP) })
    .getByRole("button", { name: g.bar.share })
    .click();
  const share2 = page.locator('[data-sheet="key-share"]');
  await share2.getByRole("button", { name: g.sheet.leaveLink }).click();
  await expect(share2).toContainText(g.leave.ask(GROUP));
  await share2.getByRole("button", { name: g.sheet.leave }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: g.bar.group, exact: true }),
  ).toContainText(g.bar.openTitle);

  // No request left the origin, and none failed.
  expect(requests.filter((u) => !u.startsWith(origin))).toEqual([]);
  expect(failed).toEqual([]);
});
