import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CONFIRM_MS,
  type GuardEvent,
  type GuardState,
  HOLD_MS,
  IDLE_GUARD,
  stepGuard,
} from "./sos-hold";

// Feature: quick-actions, Property 11: Hold_Guard fires only through the guard
// **Validates: Requirements 5.1, 5.3, 5.4, 5.5, 5.6, 5.9, 5.10, 5.11, 5.15, 19.12**

type Step = { e: GuardEvent; gap: number };

const gapArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 7000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 1990, max: 2010 }) },
  { weight: 3, arbitrary: fc.integer({ min: 4990, max: 5010 }) },
  { weight: 1, arbitrary: fc.constant(0) },
);

const srcArb = fc.constantFrom("pointer" as const, "key" as const);

const eventArb: fc.Arbitrary<GuardEvent> = fc.oneof(
  {
    weight: 3,
    arbitrary: srcArb.map((src): GuardEvent => ({ type: "down", src })),
  },
  {
    weight: 3,
    arbitrary: srcArb.map((src): GuardEvent => ({ type: "up", src })),
  },
  { weight: 1, arbitrary: fc.constant<GuardEvent>({ type: "repeat" }) },
  { weight: 1, arbitrary: fc.constant<GuardEvent>({ type: "cancel" }) },
  { weight: 3, arbitrary: fc.constant<GuardEvent>({ type: "click" }) },
  { weight: 3, arbitrary: fc.constant<GuardEvent>({ type: "confirm" }) },
  { weight: 1, arbitrary: fc.constant<GuardEvent>({ type: "reset" }) },
  { weight: 2, arbitrary: fc.constant<GuardEvent>({ type: "tick" }) },
);

const stepsArb: fc.Arbitrary<Step[]> = fc.array(
  fc.record({ e: eventArb, gap: gapArb }),
  { minLength: 1, maxLength: 40 },
);

/**
 * Independent replay of the rules in the requirements, written with plain
 * variables. It never imports or calls stepGuard.
 */
function oracleFires(steps: Step[]): number[] {
  let holdSrc: string | null = null;
  let holdStart = 0;
  let holdDone = false;
  let windowEnd = -1; // -1: closed
  let swallowClick = false;
  let t = 0;
  const out: number[] = [];

  for (const { e, gap } of steps) {
    t += gap;
    let fires = 0;

    // Time passes first.
    if (holdSrc !== null && !holdDone && t - holdStart >= HOLD_MS) {
      holdDone = true;
      fires++;
    }
    if (windowEnd >= 0 && t >= windowEnd) windowEnd = -1;

    if (e.type === "down") {
      if (holdSrc === null) {
        windowEnd = -1;
        holdSrc = e.src;
        holdStart = t;
        holdDone = false;
        swallowClick = false;
      }
    } else if (e.type === "up") {
      if (holdSrc === e.src) {
        const wasDone = holdDone;
        holdSrc = null;
        holdDone = false;
        if (wasDone) {
          swallowClick = e.src === "pointer";
        } else {
          swallowClick = false;
          if (e.src === "key") windowEnd = t + CONFIRM_MS;
        }
      }
    } else if (e.type === "cancel") {
      if (holdSrc !== null) {
        holdSrc = null;
        holdDone = false;
        swallowClick = false;
      }
    } else if (e.type === "click") {
      if (swallowClick) {
        swallowClick = false;
      } else if (holdSrc === null) {
        windowEnd = t + CONFIRM_MS;
      }
    } else if (e.type === "confirm") {
      if (windowEnd >= 0) {
        fires++;
        windowEnd = -1;
      }
    } else if (e.type === "reset") {
      holdSrc = null;
      holdDone = false;
      windowEnd = -1;
      swallowClick = false;
    }
    out.push(fires);
  }
  return out;
}

describe("Property 11: Hold_Guard fires only through the guard", () => {
  it("fire count per event equals the oracle, and never exceeds one per hold or window", () => {
    fc.assert(
      fc.property(stepsArb, (steps) => {
        const expected = oracleFires(steps);
        let s: GuardState = IDLE_GUARD;
        let t = 0;
        let holdFires = 0;
        steps.forEach(({ e, gap }, i) => {
          t += gap;
          const r = stepGuard(s, e, t);
          const n = r.effects.filter((x) => x === "fire").length;
          expect(n).toBe(expected[i]);
          // One event can fire at most a hold and a confirm, never two of a kind.
          expect(n).toBeLessThanOrEqual(2);
          if (e.type === "down" && r.effects.includes("hold-started"))
            holdFires = 0;
          holdFires +=
            r.effects.includes("fire") &&
            s.hold &&
            !s.hold.fired &&
            r.state.hold?.fired
              ? 1
              : 0;
          expect(holdFires).toBeLessThanOrEqual(1);
          s = r.state;
        });
      }),
      { numRuns: 500 },
    );
  });

  it("emits no fire when every hold is shorter than HOLD_MS and no confirm comes", () => {
    const shortSteps = fc.array(
      fc.record({
        src: srcArb,
        held: fc.integer({ min: 0, max: HOLD_MS - 1 }),
        pause: fc.integer({ min: 0, max: 7000 }),
      }),
      { maxLength: 15 },
    );
    fc.assert(
      fc.property(shortSteps, (taps) => {
        let s: GuardState = IDLE_GUARD;
        let t = 0;
        const all: string[] = [];
        for (const tap of taps) {
          t += tap.pause;
          s = stepGuard(s, { type: "down", src: tap.src }, t).state;
          t += tap.held;
          const r = stepGuard(s, { type: "up", src: tap.src }, t);
          all.push(...r.effects);
          s = r.state;
          const c = stepGuard(s, { type: "click" }, t);
          all.push(...c.effects);
          s = c.state;
        }
        expect(all).not.toContain("fire");
      }),
      { numRuns: 200 },
    );
  });
});
