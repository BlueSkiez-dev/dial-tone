import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeLocation, distanceMeters } from "../protocol";
import {
  decodeWire,
  lateReader,
  quickPowerOn,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { type Fix, LOCATE_MS, STALE_MS } from "./model/staging";

// Feature: quick-actions, Property 22: Stale and pending positions never go out
// **Validates: Requirements 8.5, 20.8, 20.9, 20.10, 20.11, 9.6, 9.7**
//
// The real Controller (Open mode, fake transport, manual clock) with a reader the
// test resolves by hand. The reader keeps accepting results after cancel, so late
// fixes, fixes for superseded reads (different readId) and fixes after power-off or
// clear all reach the Controller. An independent oracle tracks the staging and the
// most recent accepted fix. Every LOCATION wire must carry exactly that fix, the
// staging must have no read in progress and the fix must be younger than STALE_MS
// at the Transmit activation. Everything else sends nothing.

type Action =
  | { k: "tap" }
  | { k: "cancel" }
  | { k: "clear" }
  | { k: "safe" }
  | { k: "transmit" }
  | { k: "power" }
  | { k: "advance"; ms: number }
  | { k: "fix"; back: number; fix: Fix }
  | { k: "fail"; back: number };

const fixArb: fc.Arbitrary<Fix> = fc.record({
  lat: fc.double({ min: -80, max: 80, noNaN: true, noDefaultInfinity: true }),
  lon: fc.double({ min: -170, max: 170, noNaN: true, noDefaultInfinity: true }),
  accuracyM: fc.integer({ min: 0, max: 200 }),
});

const ADVANCES = [
  1,
  1000,
  LOCATE_MS - 1,
  LOCATE_MS,
  STALE_MS - 1,
  STALE_MS,
  STALE_MS + 1,
  2 * STALE_MS,
];

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Action>({ k: "tap" }) },
  { weight: 2, arbitrary: fc.constant<Action>({ k: "cancel" }) },
  { weight: 1, arbitrary: fc.constant<Action>({ k: "clear" }) },
  { weight: 1, arbitrary: fc.constant<Action>({ k: "safe" }) },
  { weight: 5, arbitrary: fc.constant<Action>({ k: "transmit" }) },
  { weight: 1, arbitrary: fc.constant<Action>({ k: "power" }) },
  {
    weight: 4,
    arbitrary: fc
      .constantFrom(...ADVANCES)
      .map((ms): Action => ({ k: "advance", ms })),
  },
  {
    weight: 6,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 3 }), fixArb)
      .map(([back, fix]): Action => ({ k: "fix", back, fix })),
  },
  {
    weight: 2,
    arbitrary: fc
      .integer({ min: 0, max: 3 })
      .map((back): Action => ({ k: "fail", back })),
  },
);

interface Oracle {
  staging: "none" | "safe" | "location";
  reading: boolean;
  readIdx: number;
  tappedAt: number;
  pos: { fix: Fix; at: number } | null;
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Settle until the transport records a send (bounded), else give up. */
async function settleUntilSent(
  sends: readonly unknown[],
  before: number,
  tries = 40,
): Promise<void> {
  await settle();
  for (let i = 0; i < tries && sends.length === before; i++) await settle();
}

/** Settle until `done()` holds (bounded), so load can't leave a step half-run. */
async function settleUntil(done: () => boolean, tries = 40): Promise<void> {
  await settle();
  for (let i = 0; i < tries && !done(); i++) await settle();
}

async function run(actions: readonly Action[]): Promise<void> {
  const late = lateReader();
  const r = await quickRig({ reader: late.reader });
  const o: Oracle = {
    staging: "none",
    reading: false,
    readIdx: -1,
    tappedAt: 0,
    pos: null,
  };
  const settled = new Set<number>();
  const dropAll = () => {
    o.staging = "none";
    o.reading = false;
    o.pos = null;
  };

  for (const a of actions) {
    const sendsBefore = r.sends.length;
    const readsBefore = late.reads.length;
    const on = r.c.getState().power === "on";
    const now = r.clock.now();
    let isTransmit = false;

    switch (a.k) {
      case "tap": {
        r.c.stageLocation();
        await flush();
        const started = late.reads.length - readsBefore;
        if (!on) {
          expect(started).toBe(0);
        } else if (o.staging === "location" && o.reading) {
          expect(started).toBe(0);
        } else {
          expect(started).toBe(1);
          if (o.staging !== "location") o.pos = null;
          o.staging = "location";
          o.reading = true;
          o.readIdx = late.reads.length - 1;
          o.tappedAt = now;
        }
        break;
      }
      case "cancel": {
        r.c.cancelLocate();
        await flush();
        if (on && o.staging === "location" && o.reading) {
          o.reading = false;
          if (o.pos === null) o.staging = "none";
        }
        break;
      }
      case "clear": {
        r.c.clearStage();
        await flush();
        if (on) dropAll();
        break;
      }
      case "safe": {
        r.c.stageSafe();
        await flush();
        if (on) {
          o.staging = "safe";
          o.reading = false;
          o.pos = null;
        }
        break;
      }
      case "power": {
        if (on) {
          r.c.powerTap();
          await settleUntil(() => r.c.getState().power === "off");
          dropAll();
        } else {
          await quickPowerOn(r);
          await settleUntil(() => r.c.getState().power === "on");
        }
        break;
      }
      case "advance": {
        r.clock.advance(a.ms);
        await flush();
        break;
      }
      case "fix":
      case "fail": {
        if (late.reads.length === 0) break;
        const idx = Math.max(0, late.reads.length - 1 - a.back);
        const read = late.reads[idx];
        if (!read) break;
        // A promise settles once: a second result for the same read is a no-op.
        if (settled.has(idx)) {
          read.resolve({ ok: false, error: { code: "TIMEOUT" } });
          await flush();
          break;
        }
        settled.add(idx);
        const current =
          o.staging === "location" && o.reading && o.readIdx === idx;
        if (a.k === "fix") {
          read.resolve({ ok: true, value: a.fix });
          await flush();
          if (current && now - o.tappedAt < LOCATE_MS) {
            o.pos = { fix: a.fix, at: now };
            o.reading = false;
          }
        } else {
          read.resolve({ ok: false, error: { code: "TIMEOUT" } });
          await flush();
          if (current) {
            o.reading = false;
            if (o.pos === null) o.staging = "none";
          }
        }
        break;
      }
      case "transmit": {
        isTransmit = true;
        const sending = r.c.getState().tx.phase === "sending";
        const age = o.pos === null ? -1 : now - o.pos.at;
        const mayLocate =
          on &&
          !sending &&
          o.staging === "location" &&
          !o.reading &&
          o.pos !== null &&
          age < STALE_MS;
        r.c.transmit();
        if (mayLocate) await settleUntilSent(r.sends, sendsBefore);
        else await settle();
        const sent = r.sends.slice(sendsBefore);
        if (o.staging === "location" && !mayLocate) {
          // Reading, no position or stale: nothing goes out, nothing is queued,
          // and no read starts.
          expect(sent).toHaveLength(0);
          expect(late.reads.length).toBe(readsBefore);
        }
        if (mayLocate) {
          expect(sent).toHaveLength(1);
          const f = decodeWire(sent[0]?.wire);
          expect(f.header.type).toBe(1);
          const loc = decodeLocation(f.body);
          expect(loc.ok).toBe(true);
          if (loc.ok && o.pos) {
            expect(distanceMeters(o.pos.fix, loc.value)).toBeLessThanOrEqual(
              1.4,
            );
          }
        }
        for (const s of sent) {
          const f = decodeWire(s.wire);
          // A LOCATION frame only ever leaves in the allowed case.
          if (f.header.type === 1) {
            expect(mayLocate).toBe(true);
          }
        }
        if (sent.length > 0) {
          // Sent: the staging ends. Let the airtime finish.
          dropAll();
          r.clock.advance(30_000);
          await settleUntil(() => r.c.getState().tx.phase !== "sending");
          expect(r.c.getState().staging).toBeNull();
        }
        break;
      }
    }

    if (!isTransmit) {
      // Nothing but Transmit sends: not a late fix, not a cancel, not a clock jump.
      expect(r.sends.length).toBe(sendsBefore);
    }
  }
  r.c.dispose();
}

describe("Property 22: Stale and pending positions never go out", () => {
  // Each run builds a Controller (two 25 ms settles for power-on) and each
  // Transmit settles 25 ms, so 60 runs of up to 30 actions take about 15 s.
  // 120 s leaves room for a slow CI machine.
  it("a LOCATION leaves only for the current, finished, fresh, latest accepted fix", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(actionArb, { minLength: 1, maxLength: 30 }),
        run,
      ),
      { numRuns: 60, verbose: true },
    );
  }, 120_000);

  it("example: stage LOCATION, fix at once, Transmit within STALE_MS sends one LOCATION", async () => {
    const late = lateReader();
    const r = await quickRig({ reader: late.reader });
    r.c.stageLocation();
    await flush();
    expect(late.reads).toHaveLength(1);
    late.reads[0]?.resolve({
      ok: true,
      value: { lat: 10.5, lon: 20.5, accuracyM: 5 },
    });
    await flush();
    r.clock.advance(1000);
    const before = r.sends.length;
    r.c.transmit();
    await settleUntilSent(r.sends, before);
    const sent = r.sends.slice(before);
    expect(sent).toHaveLength(1);
    expect(decodeWire(sent[0]?.wire).header.type).toBe(1);
    r.c.dispose();
  }, 30_000);
});
