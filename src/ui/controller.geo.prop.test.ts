import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeGeolocation,
  type GeoMode,
  heardQuick,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { LOCATE_MS } from "./model/staging";
import { createPositionReader } from "./position-reader";

// Feature: quick-actions, Property 17: Geolocation call discipline
// **Validates: Requirements 8.1, 8.2, 8.3, 19.18**
//
// The real Controller and the real Position_Reader run on a fake
// `navigator.geolocation` that counts getCurrentPosition, watchPosition and
// clearWatch calls and captures the options. Random action sequences power on,
// hear LOCATION, SAFE and SOS frames, change mode, stage SAFE, press Transmit,
// run SOS and let timers fire. getCurrentPosition may start only inside a
// Location tap, once per accepted tap, with the fixed options. watchPosition
// and clearWatch are never called.

type Action =
  | "locationTap"
  | "cancelLocate"
  | "stageSafe"
  | "clearStage"
  | "transmit"
  | "powerTap"
  | "latchTap"
  | "setChannelRoom"
  | "setChannelCall"
  | "setChannelQuiet"
  | "setSendLocked"
  | "setSendOpen"
  | "hearLocation"
  | "hearSafe"
  | "hearSos"
  | "sosHold"
  | "sosConfirm"
  | "flushGeo"
  | "waitShort"
  | "waitLong";

const NON_TAP: Action[] = [
  "cancelLocate",
  "stageSafe",
  "clearStage",
  "transmit",
  "powerTap",
  "latchTap",
  "setChannelRoom",
  "setChannelCall",
  "setChannelQuiet",
  "setSendLocked",
  "setSendOpen",
  "hearLocation",
  "hearSafe",
  "hearSos",
  "sosHold",
  "sosConfirm",
  "flushGeo",
  "waitShort",
  "waitLong",
];

const modeArb = fc.constantFrom<GeoMode>(
  "pending",
  "ok",
  "denied",
  "unavailable",
  "timeout",
);

const noTapArb = fc.array(fc.constantFrom(...NON_TAP), { maxLength: 25 });
const anyArb = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.constant<Action>("locationTap") },
    { weight: 8, arbitrary: fc.constantFrom(...NON_TAP) },
  ),
  { maxLength: 25 },
);

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function run(
  mode: GeoMode,
  group: boolean,
  actions: readonly Action[],
): Promise<void> {
  const fake = fakeGeolocation(mode);
  vi.stubGlobal("navigator", { geolocation: fake.geo });
  vi.stubGlobal("isSecureContext", true);
  const r = await quickRig({
    readerFactory: (clock) => createPositionReader(clock),
    group: group ? { locked: false } : undefined,
  });
  // Power-on finished inside quickRig: it started no read.
  expect(fake.counts.getCurrentPosition).toBe(0);

  let acceptedTaps = 0;
  let taps = 0;
  for (const a of actions) {
    const before = fake.counts.getCurrentPosition;
    const idBefore = r.c.getState().staging;
    const readIdBefore =
      idBefore?.type === "location" && idBefore.reading
        ? idBefore.readId
        : null;
    switch (a) {
      case "locationTap":
        taps++;
        r.c.stageLocation();
        break;
      case "cancelLocate":
        r.c.cancelLocate();
        break;
      case "stageSafe":
        r.c.stageSafe();
        break;
      case "clearStage":
        r.c.clearStage();
        break;
      case "transmit":
        r.c.transmit();
        break;
      case "powerTap":
        r.c.powerTap();
        break;
      case "latchTap":
        r.c.latchTap();
        break;
      case "setChannelRoom":
        r.c.setChannel("room");
        break;
      case "setChannelCall":
        r.c.setChannel("call");
        break;
      case "setChannelQuiet":
        r.c.setChannel("quiet");
        break;
      case "setSendLocked":
        r.c.setSendLocked(true);
        break;
      case "setSendOpen":
        r.c.setSendLocked(false);
        break;
      case "hearLocation":
        r.fake.injectFrame(heardQuick("location", "here"), false);
        break;
      case "hearSafe":
        r.fake.injectFrame(heardQuick("safe", "ok"), false);
        break;
      case "hearSos":
        r.fake.injectFrame(heardQuick("sos", "help"), false);
        break;
      case "sosHold":
        r.c.sosPointer("down");
        r.clock.advance(2100);
        r.c.sosPointer("up");
        break;
      case "sosConfirm":
        r.c.sosPointer("click");
        r.c.sosConfirm();
        break;
      case "flushGeo":
        fake.flush();
        break;
      case "waitShort":
        r.clock.advance(700);
        break;
      case "waitLong":
        r.clock.advance(LOCATE_MS + 5000);
        break;
    }
    await flush();
    const delta = fake.counts.getCurrentPosition - before;
    if (a === "locationTap") {
      expect(delta).toBeLessThanOrEqual(1);
      const st = r.c.getState().staging;
      const started =
        st?.type === "location" && st.reading && st.readId !== readIdBefore;
      // A tap that began a new read called getCurrentPosition exactly once.
      // (A read that fails at once clears the staging, so only the "reading" side is checkable.)
      if (started) expect(delta).toBe(1);
      // A tap while powered off or already reading starts nothing.
      if (r.c.getState().power !== "on" || readIdBefore !== null)
        expect(delta).toBe(0);
      acceptedTaps += delta;
    } else {
      // Every other action: no read, no matter what it does.
      expect(delta).toBe(0);
    }
  }
  await settle();

  expect(fake.counts.getCurrentPosition).toBe(acceptedTaps);
  expect(fake.counts.getCurrentPosition).toBeLessThanOrEqual(taps);
  if (taps === 0) expect(fake.counts.getCurrentPosition).toBe(0);
  expect(r.reads()).toBe(fake.counts.getCurrentPosition);
  expect(fake.counts.watchPosition).toBe(0);
  expect(fake.counts.clearWatch).toBe(0);
  for (const o of fake.options) {
    expect(o).toEqual({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30000,
    });
  }
  r.c.dispose();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Property 17: Geolocation call discipline", () => {
  it("the design's read limit is 30 s", () => {
    expect(LOCATE_MS).toBe(30000);
  });

  // Each run builds a Controller and settles a 25 ms power-on twice, so 60 runs
  // of up to 25 actions take a few seconds. 90 s leaves slow CI room.
  it("reads start only inside accepted Location taps, never watch", async () => {
    await fc.assert(fc.asyncProperty(modeArb, fc.boolean(), anyArb, run), {
      numRuns: 60,
    });
  }, 90_000);

  it("a run with no Location tap never calls geolocation at all", async () => {
    await fc.assert(fc.asyncProperty(modeArb, fc.boolean(), noTapArb, run), {
      numRuns: 50,
    });
  }, 90_000);
});
