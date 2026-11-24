import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  FIX,
  manualReader,
  type QuickRig,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { STALE_MS } from "./model/staging";
import { transmitState } from "./model/status";
import { createFakePosition, type PositionReader } from "./position-reader";

// Feature: quick-actions, Property 21: Transmit age gate
// **Validates: Requirements 20.9, 20.10, 20.11, 20.18, 19.24**
//
// The real Controller runs on a fake transport and a manual clock. The first
// Location read returns a fix at once. When the case needs a read in progress,
// a second Location tap starts a read that the test never resolves.

const MAX_AGE = 600_000;

/** Ages 0 to 600,000 ms, weighted near STALE_MS and on both sides of it. */
const ageArb = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(STALE_MS - 1, STALE_MS, STALE_MS + 1),
  },
  {
    weight: 2,
    arbitrary: fc.integer({ min: STALE_MS - 5000, max: STALE_MS + 5000 }),
  },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: MAX_AGE }) },
);

const noteArb = fc.constantFrom("", "at the bridge", "é€語");

/** First read: a fix after 0 ms. Later reads: pending until the end of the test. */
function readerAfterFirstFix(clockRig: {
  clock: () => QuickRig["clock"];
}): PositionReader {
  const manual = manualReader().reader;
  let first: PositionReader | null = null;
  return {
    read(o) {
      if (first === null) {
        first = createFakePosition(
          { kind: "ok", delayMs: 0, fix: FIX },
          clockRig.clock(),
        );
        return first.read(o);
      }
      return manual.read(o);
    },
  };
}

async function stagedAtAge(age: number, reading: boolean, note: string) {
  const ref: { rig: QuickRig | null } = { rig: null };
  const r = await quickRig({
    reader: readerAfterFirstFix({
      clock: () => {
        if (ref.rig === null) throw new Error("rig");
        return ref.rig.clock;
      },
    }),
  });
  ref.rig = r;
  r.c.setDraft(note);
  r.c.stageLocation();
  await settle();
  r.clock.advance(0);
  await settle();
  r.clock.advance(age);
  await settle();
  if (reading) {
    r.c.stageLocation();
    await settle();
  }
  return r;
}

describe("Property 21: Transmit age gate", () => {
  it("a staged LOCATION goes out once iff its age is below STALE_MS and no read is in progress", async () => {
    await fc.assert(
      fc.asyncProperty(
        ageArb,
        fc.boolean(),
        noteArb,
        async (age, reading, note) => {
          const r = await stagedAtAge(age, reading, note);
          const readsBefore = r.reads();
          const stagingBefore = structuredClone(r.c.getState().staging);
          const draftBefore = r.c.getState().draft;
          const now = r.clock.now();
          const blocked = reading || age >= STALE_MS;

          expect(r.c.getState().staging).toMatchObject({
            type: "location",
            reading,
          });
          // The Transmit key state agrees with the gate.
          expect(transmitState(r.c.getState(), now)).toBe(
            blocked ? "soft" : "default",
          );

          r.c.transmit();
          await settle();

          if (!blocked) {
            expect(r.sends).toHaveLength(1);
            expect(r.c.getState().staging).toBeNull();
          } else {
            expect(r.sends).toHaveLength(0);
            expect(r.c.getState().staging).toEqual(stagingBefore);
            expect(r.c.getState().draft).toBe(draftBefore);
            expect(r.reads()).toBe(readsBefore);
            expect(r.c.getState().flash?.key).toBe(
              reading ? "still-finding" : "position-old",
            );
            expect(transmitState(r.c.getState(), r.clock.now())).toBe("soft");
          }
        },
      ),
      { numRuns: 60 },
    );
  }, 90_000);

  it("a SAFE ignores the age and the read flag", async () => {
    await fc.assert(
      fc.asyncProperty(
        ageArb,
        fc.boolean(),
        noteArb,
        async (age, reading, note) => {
          const r = await stagedAtAge(age, reading, note);
          r.c.stageSafe();
          expect(r.c.getState().staging).toEqual({ type: "safe" });
          expect(transmitState(r.c.getState(), r.clock.now())).toBe("default");
          r.c.transmit();
          await settle();
          expect(r.sends).toHaveLength(1);
        },
      ),
      { numRuns: 50 },
    );
  }, 90_000);
});
