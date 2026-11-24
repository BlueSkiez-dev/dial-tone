import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeLocation, encodeLocation } from "../protocol";
import { createController } from "./controller";
import {
  heardQuick,
  memoryStorage,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { createFakeTransport } from "./fake-transport";
import type { Fix } from "./model/staging";
import { createFakePosition } from "./position-reader";

// Feature: quick-actions, Property 18: No position in storage
// **Validates: Requirements 8.10, 12.8, 16.1, 19.19**
//
// The real Controller runs on a recording memory storage. Random sequences of
// own reads (Location taps that resolve), sends of LOCATION, receipts of heard
// LOCATIONs, power cycles and tape pushes (heard SAFE and SOS slips) run on a
// manual clock. After every step the test serialises every stored value
// (memory storage, plus recording localStorage and sessionStorage fakes) and
// checks that:
//   - no own coordinate appears, as a raw double, formatted with 3 to 8
//     decimals, or as the encoded 24-bit body (hex, base64, JSON byte list);
//   - a stored sent slip has no `place` and no `near`;
//   - a stored heard LOCATION slip has no `near` and keeps exactly the sender's
//     place (as decoded from the wire), which is the only position allowed.
// Finally a new Controller loads the storage and its tape has no own position.
//
// Own fixes sit in lat 10..40, lon 10..170 and heard fixes in the opposite
// quadrant, so a heard place never equals an own one. The sender's place is
// checked by equality and removed from the text before the substring scan.

type Step =
  | { t: "read"; fix: Fix }
  | { t: "send" }
  | { t: "hear"; fix: Fix; note: string }
  | { t: "power" }
  | { t: "push"; kind: "safe" | "sos" }
  | { t: "wait" };

const accArb = fc.integer({ min: 1, max: 200 });
const ownFixArb: fc.Arbitrary<Fix> = fc.record({
  lat: fc.double({ min: 10, max: 40, noNaN: true }),
  lon: fc.double({ min: 10, max: 170, noNaN: true }),
  accuracyM: accArb,
});
const heardFixArb: fc.Arbitrary<Fix> = fc.record({
  lat: fc.double({ min: -80, max: -50, noNaN: true }),
  lon: fc.double({ min: -170, max: -10, noNaN: true }),
  accuracyM: accArb,
});

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: ownFixArb.map((fix): Step => ({ t: "read", fix })) },
  { weight: 4, arbitrary: fc.constant<Step>({ t: "send" }) },
  {
    weight: 4,
    arbitrary: fc
      .tuple(heardFixArb, fc.constantFrom("", "here", "bridge", "ok"))
      .map(([fix, note]): Step => ({ t: "hear", fix, note })),
  },
  { weight: 2, arbitrary: fc.constant<Step>({ t: "power" }) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<"safe" | "sos">("safe", "sos")
      .map((kind): Step => ({ t: "push", kind })),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ t: "wait" }) },
);

const flushMicro = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function recordingStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

/** Every string a phone's own fix could be written as. */
function needles(own: Fix): string[] {
  const out = new Set<string>();
  const enc = encodeLocation(own);
  if (!enc.ok) throw new Error("encode");
  const dec = decodeLocation(enc.value);
  if (!dec.ok) throw new Error("decode");
  for (const v of [own.lat, own.lon, dec.value.lat, dec.value.lon]) {
    out.add(String(v));
    for (let p = 3; p <= 8; p++) out.add(v.toFixed(p));
  }
  const body = enc.value;
  const coords = body.slice(0, 6);
  for (const b of [body, coords]) {
    out.add(Buffer.from(b).toString("hex"));
    out.add(Buffer.from(b).toString("base64").replace(/=+$/, ""));
    out.add(JSON.stringify(Array.from(b)));
    out.add(Array.from(b).join(","));
  }
  // Short needles (an integer coordinate gives "10") match tape JSON, hex IDs
  // and timestamps by chance. Integer coordinates are still covered by the
  // toFixed forms, which contain a decimal point.
  return [...out].filter((n) => n.length >= MIN_NEEDLE);
}

const MIN_NEEDLE = 5;

type Obj = Record<string, unknown>;

/**
 * Checks one stored tape value. Returns its text with the allowed heard places
 * removed, ready for the substring scan.
 */
function checkTape(raw: string, heardPlaces: readonly Fix[]): string {
  const tape = JSON.parse(raw) as Obj[];
  const stripped = tape.map((slip) => {
    expect(slip).not.toHaveProperty("near");
    expect(slip).not.toHaveProperty("relay");
    if (slip.kind === "sent") {
      expect(slip).not.toHaveProperty("place");
      return slip;
    }
    if (slip.kind === "location") {
      expect(heardPlaces).toContainEqual(slip.place);
      expect(Object.keys(slip.place as Obj).sort()).toEqual([
        "accuracyM",
        "lat",
        "lon",
      ]);
      const { place: _place, ...rest } = slip;
      return rest;
    }
    expect(slip).not.toHaveProperty("place");
    return slip;
  });
  return JSON.stringify(stripped);
}

function scan(
  stores: readonly Map<string, string>[],
  owns: readonly Fix[],
  heardPlaces: readonly Fix[],
): void {
  const all = owns.flatMap(needles);
  for (const data of stores) {
    for (const [k, v] of data) {
      const text = k.endsWith(".tape") ? checkTape(v, heardPlaces) : v;
      for (const n of all) expect(text, `${k} holds ${n}`).not.toContain(n);
    }
  }
}

async function run(steps: readonly Step[]): Promise<void> {
  const local = recordingStorage();
  const session = recordingStorage();
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", session);

  let current: Fix = { lat: 20, lon: 20, accuracyM: 10 };
  const r = await quickRig({
    readerFactory: (clock) => ({
      read: (o) =>
        createFakePosition(
          { kind: "ok", delayMs: 100, fix: current },
          clock,
        ).read(o),
    }),
  });
  const owns: Fix[] = [];
  const heardPlaces: Fix[] = [];

  for (const s of steps) {
    switch (s.t) {
      case "read":
        current = s.fix;
        owns.push(s.fix);
        r.c.stageLocation();
        r.clock.advance(200);
        await flushMicro();
        break;
      case "send":
        r.c.transmit();
        await settle();
        r.clock.advance(100);
        await flushMicro();
        break;
      case "hear": {
        const enc = encodeLocation(s.fix);
        if (!enc.ok) throw new Error("encode");
        const dec = decodeLocation(enc.value);
        if (!dec.ok) throw new Error("decode");
        heardPlaces.push({
          lat: dec.value.lat,
          lon: dec.value.lon,
          accuracyM: dec.value.accuracyM,
        });
        r.fake.injectFrame(heardQuick("location", s.note, s.fix), false);
        await flushMicro();
        break;
      }
      case "power":
        r.c.powerTap();
        await settle();
        r.clock.advance(600);
        await settle();
        break;
      case "push":
        r.fake.injectFrame(heardQuick(s.kind, "ok"), false);
        await flushMicro();
        break;
      case "wait":
        r.clock.advance(400);
        await flushMicro();
        break;
    }
    r.c.flush();
    scan([r.storage.data, local.data, session.data], owns, heardPlaces);
  }

  // The tape must be stored in the end so the reload below is meaningful.
  r.clock.advance(400);
  r.c.flush();
  scan([r.storage.data, local.data, session.data], owns, heardPlaces);
  expect(local.data.size).toBe(0);
  expect(session.data.size).toBe(0);

  // Reload from storage: a second Controller on a copy of the stored values.
  const copy = memoryStorage(Object.fromEntries(r.storage.data));
  const reloaded = createController({
    transport: createFakeTransport({ startDelayMs: 0 }),
    storage: copy,
    clock: r.clock,
    vibrate: null,
    keyStore: null,
  });
  const tape = reloaded.getState().tape;
  for (const slip of tape) {
    expect(slip).not.toHaveProperty("near");
    if (slip.kind === "sent") expect(slip).not.toHaveProperty("place");
    if (slip.kind === "location")
      expect(heardPlaces).toContainEqual(slip.place);
  }
  const loadedText = JSON.stringify(
    tape.map((slip) => {
      if (slip.kind !== "location") return slip;
      const { place: _p, ...rest } = slip;
      return rest;
    }),
  );
  for (const n of owns.flatMap(needles)) expect(loadedText).not.toContain(n);
  reloaded.dispose();
  r.c.dispose();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Property 18: No position in storage", () => {
  it("a sent LOCATION is stored as a quick slip without place or near (not vacuous)", async () => {
    const own: Fix = { lat: 23.456789, lon: 101.234567, accuracyM: 9 };
    const r = await quickRig({
      script: { kind: "ok", delayMs: 100, fix: own },
    });
    r.c.stageLocation();
    r.clock.advance(200);
    await flushMicro();
    r.c.transmit();
    await settle();
    r.c.flush();
    const raw = r.storage.data.get("dialtone.v1.tape");
    const tape = JSON.parse(raw ?? "[]") as Obj[];
    const sent = tape.find((s) => s.kind === "sent");
    expect(sent?.quick).toBe("location");
    expect(sent).not.toHaveProperty("place");
    expect(sent).not.toHaveProperty("near");
    scan([r.storage.data], [own], []);
    r.c.dispose();
  });

  it("the scan still detects a real leak and ignores an integer-coordinate false positive", () => {
    const own: Fix = { lat: 10, lon: 39.5990123, accuracyM: 2 };
    const clean = new Map([["dialtone.v1.tape", '[{"id":"10ab","at":10}]']]);
    expect(() => scan([clean], [own], [])).not.toThrow();
    const decimal = new Map([["k", "lat=10.000"]]);
    expect(() => scan([decimal], [own], [])).toThrow();
    const enc = encodeLocation(own);
    if (!enc.ok) throw new Error("encode");
    const hex = new Map([["k", `x${Buffer.from(enc.value).toString("hex")}`]]);
    expect(() => scan([hex], [own], [])).toThrow();
  });

  // Each run builds a Controller (about 50 ms of real settling) and each send or
  // power step settles 25 to 50 ms more, so 50 runs of up to 14 steps take
  // 15 to 40 s. 180 s leaves slow CI room.
  it("no own position, in any form, reaches storage; sent slips lose place; heard keep the sender's", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 14 }), run),
      { numRuns: 50 },
    );
  }, 180_000);
});
