import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeFrame,
  GGWAVE_MAX_PAYLOAD,
  GROUP_KEY_LEN,
  importGroupKey,
  newMessageId,
  sealBody,
} from "../../protocol/index";
import type { SendMode } from "./meter";
import {
  buildQuickWire,
  noteLimit,
  type QuickDeps,
  type QuickType,
  SOS_TTL,
} from "./quick-send";
import {
  type Fix,
  LOCATE_MS,
  reduceStaging,
  type StageEffect,
  type StageEvent,
  type Staging,
} from "./staging";

// Shared helpers for the staging property tests (tasks 3.12, 3.13, 3.15).

const enc = new TextEncoder();
const bytesOf = (s: string): number => enc.encode(s).length;

let key: CryptoKey;
beforeAll(async () => {
  const k = await importGroupKey(new Uint8Array(GROUP_KEY_LEN).fill(7));
  if (!k.ok) throw new Error("test key import failed");
  key = k.value;
});

/** Counting fakes that delegate to the real protocol functions. */
function countingDeps(): {
  deps: QuickDeps;
  calls: { id: number; seal: number };
} {
  const calls = { id: 0, seal: 0 };
  const deps: QuickDeps = {
    newMessageId: ((rng) => {
      calls.id++;
      return newMessageId(rng);
    }) as typeof newMessageId,
    sealBody: ((...a: Parameters<typeof sealBody>) => {
      calls.seal++;
      return sealBody(...a);
    }) as typeof sealBody,
  };
  return { deps, calls };
}

// 1-, 2-, 3- and 4-byte code points, so character and byte counts differ.
const unit = fc.constantFrom("a", "Z", " ", "é", "€", "漢", "😀");

/** A Note of exactly `n` UTF-8 bytes, or null if the units cannot hit it. */
function noteOfBytes(units: string[], n: number): string {
  let s = "";
  for (const u of units) {
    if (bytesOf(s) + bytesOf(u) <= n) s += u;
  }
  // Pad with ASCII to land exactly on n.
  return s + "a".repeat(n - bytesOf(s));
}

const modes: SendMode[] = ["open", "locked"];
const types: QuickType[] = ["sos", "safe", "location"];

const unitsArb = fc.array(unit, { minLength: 0, maxLength: 200 });

describe("Property 3: Body length and length guard (builder part)", () => {
  // Feature: quick-actions, Property 3: Body length and length guard (builder part)
  // Validates: Requirements 1.9, 4.4, 6.3, 14.1, 19.4, 20.7
  it("over-limit Notes give TOO_LONG with zero fake calls", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...types),
        fc.constantFrom(...modes),
        unitsArb,
        fc.integer({ min: 1, max: 6 }),
        async (type, mode, units, over) => {
          const limit = noteLimit(type, mode);
          const note = noteOfBytes(units, limit + over);
          expect(bytesOf(note)).toBe(limit + over);
          const { deps, calls } = countingDeps();
          const r = await buildQuickWire(
            {
              type,
              mode,
              note,
              key,
              position: { lat: 6.46, lon: 3.4, accuracyM: 10 },
            },
            deps,
          );
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.error.code).toBe("TOO_LONG");
          expect(calls.id).toBe(0);
          expect(calls.seal).toBe(0);
        },
      ),
      { numRuns: 150 },
    );
  });

  it("Notes at or under the limit build a wire of at most 140 bytes", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...types),
        fc.constantFrom(...modes),
        unitsArb,
        fc.integer({ min: 0, max: 8 }),
        async (type, mode, units, under) => {
          const limit = noteLimit(type, mode);
          const note = noteOfBytes(units, limit - under);
          expect(bytesOf(note)).toBe(limit - under);
          const { deps } = countingDeps();
          const r = await buildQuickWire(
            {
              type,
              mode,
              note,
              key,
              position: { lat: -33.9, lon: 151.2, accuracyM: 5 },
            },
            deps,
          );
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(r.value.wire.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("Property 19: SOS is never sealed", () => {
  // Feature: quick-actions, Property 19: SOS is never sealed
  // Validates: Requirements 1.7, 22.1, 22.2, 22.3, 22.5, 19.22
  it("SOS is plain with SOS_TTL and zero sealBody calls; sealRequested true is refused", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...modes),
        fc.boolean(),
        unitsArb,
        fc.integer({ min: 0, max: 8 }),
        fc.constantFrom<boolean | undefined>(undefined, false, true),
        async (mode, withKey, units, under, sealRequested) => {
          const limit = noteLimit("sos", mode);
          const note = noteOfBytes(units, limit - under);
          const { deps, calls } = countingDeps();
          const r = await buildQuickWire(
            {
              type: "sos",
              mode,
              note,
              ...(withKey ? { key } : {}),
              ...(sealRequested === undefined ? {} : { sealRequested }),
            },
            deps,
          );
          expect(calls.seal).toBe(0);
          if (sealRequested === true) {
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.error.code).toBe("SOS_NOT_SEALABLE");
            expect(calls.id).toBe(0);
            return;
          }
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          const f = decodeFrame(r.value.wire);
          expect(f.ok).toBe(true);
          if (!f.ok) return;
          expect(f.value.header.encrypted).toBe(false);
          expect(f.value.header.ttl).toBe(SOS_TTL);
          expect(Array.from(f.value.body)).toEqual(
            Array.from(enc.encode(note)),
          );
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("Property 20: Location read window", () => {
  // Feature: quick-actions, Property 20: Location read window
  // Validates: Requirements 8.1, 8.6, 8.15, 9.3, 9.6, 9.7, 19.23
  it("a fix is accepted iff the read is current and arrives within LOCATE_MS of the tap", () => {
    const fixArb: fc.Arbitrary<Fix> = fc.record({
      lat: fc.double({ min: -90, max: 90, noNaN: true }),
      lon: fc.double({ min: -180, max: 180, noNaN: true }),
      accuracyM: fc.double({ min: 0, max: 10_000, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }), // tap time on the fake clock
        fc.integer({ min: 0, max: 40_000 }), // fix arrival after the tap
        fc.option(fc.integer({ min: 0, max: 40_000 }), { nil: null }), // cancel
        fc.integer({ min: 0, max: 40_000 }), // permission answered
        fc.integer({ min: 1, max: 1000 }),
        fixArb,
        (tapAt, t, cancelAt, permAt, readId, fix) => {
          const effects: StageEffect[] = [];
          let s: Staging | null = null;
          const apply = (e: StageEvent): void => {
            const r = reduceStaging(s, e);
            s = r.staging;
            effects.push(...r.effects);
          };
          apply({ type: "tap-location", readId, now: tapAt });

          // Fake clock: order events by time. On ties, cancel and timeout
          // come before the fix. The permission answer has no staging event.
          type Step = { at: number; rank: number; e: StageEvent | null };
          const steps: Step[] = [
            { at: permAt, rank: 0, e: null },
            { at: LOCATE_MS, rank: 1, e: { type: "read-failed", readId } },
            { at: t, rank: 2, e: { type: "fix", readId, fix, now: tapAt + t } },
          ];
          if (cancelAt !== null)
            steps.push({
              at: cancelAt,
              rank: 1,
              e: { type: "read-cancelled", readId },
            });
          steps.sort((a, b) => a.at - b.at || a.rank - b.rank);
          for (const st of steps) if (st.e) apply(st.e);

          const cancelled = cancelAt !== null && cancelAt <= t;
          const accepted = !cancelled && t < LOCATE_MS;
          const own = effects.filter((x) => x.type === "own-position");
          const out = s as Staging | null;

          if (accepted) {
            expect(out).not.toBeNull();
            if (out?.type !== "location") throw new Error("not location");
            expect(out.position).toEqual({ ...fix, readAt: tapAt + t });
            expect(out.reading).toBe(false);
            expect(own).toEqual([{ type: "own-position", fix, at: tapAt + t }]);
          } else {
            expect(out).toBeNull();
            expect(own).toEqual([]);
          }
          if (cancelled && (cancelAt as number) < LOCATE_MS) {
            expect(effects).toContainEqual({
              type: "say",
              key: "search-cancelled",
            });
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
