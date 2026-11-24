import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeFrame } from "../protocol";
import { type Clock, createController } from "./controller";
import { createFakeTransport } from "./fake-transport";
import { CONFIRM_MS, HOLD_MS } from "./model/sos-hold";
import { createFakePosition, type FakeScript } from "./position-reader";

// Feature: quick-actions, Property 12: SOS is never sent without the guard
// **Validates: Requirements 4.11, 5.7, 5.18, 6.1, 19.13**
//
// The real Controller runs on a fake transport and a manual clock. Random
// sequences of every public action (guard events, transmit, staging, power,
// group and channel changes) are replayed against an independent oracle that
// knows only the written rules: a hold of HOLD_MS, or a confirm inside the
// CONFIRM_MS window opened by a tap. It never imports stepGuard.

type Action =
  | { k: "sosPointer"; ev: "down" | "up" | "cancel" | "click" }
  | { k: "sosKey"; ev: "down" | "up" | "repeat" }
  | { k: "sosCancel" }
  | { k: "sosConfirm" }
  | { k: "transmit" }
  | { k: "stageSafe" }
  | { k: "stageLocation" }
  | { k: "cancelLocate" }
  | { k: "clearStage" }
  | { k: "powerTap" }
  | { k: "latchTap" }
  | { k: "setChannel"; ch: "room" | "call" | "quiet" }
  | { k: "setDraft"; text: string }
  | { k: "group"; locked: boolean }
  | { k: "setSendLocked"; locked: boolean }
  | { k: "wait" };

type Step = { gap: number; a: Action };

const gapArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 7000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 1990, max: 2010 }) },
  { weight: 3, arbitrary: fc.integer({ min: 4990, max: 5010 }) },
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 300 }) },
);

const c = <T extends Action>(x: T) => fc.constant<Action>(x);

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  ...(["down", "up", "cancel", "click"] as const).map((ev) => ({
    weight: 4,
    arbitrary: c({ k: "sosPointer", ev }),
  })),
  ...(["down", "up", "repeat"] as const).map((ev) => ({
    weight: 3,
    arbitrary: c({ k: "sosKey", ev }),
  })),
  { weight: 1, arbitrary: c({ k: "sosCancel" }) },
  { weight: 4, arbitrary: c({ k: "sosConfirm" }) },
  { weight: 2, arbitrary: c({ k: "transmit" }) },
  { weight: 1, arbitrary: c({ k: "stageSafe" }) },
  { weight: 1, arbitrary: c({ k: "stageLocation" }) },
  { weight: 1, arbitrary: c({ k: "cancelLocate" }) },
  { weight: 1, arbitrary: c({ k: "clearStage" }) },
  { weight: 1, arbitrary: c({ k: "powerTap" }) },
  { weight: 1, arbitrary: c({ k: "latchTap" }) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom("room" as const, "call" as const, "quiet" as const)
      .map((ch): Action => ({ k: "setChannel", ch })),
  },
  {
    weight: 1,
    arbitrary: fc.boolean().map((locked): Action => ({ k: "group", locked })),
  },
  {
    weight: 1,
    arbitrary: fc
      .boolean()
      .map((locked): Action => ({ k: "setSendLocked", locked })),
  },
  { weight: 2, arbitrary: c({ k: "wait" }) },
);

const textArb = (max: number) =>
  fc
    .array(fc.constantFrom("a", "b", " ", "é", "€", "😀"), { maxLength: max })
    .map((xs) => xs.join(""));

const scriptArb: fc.Arbitrary<FakeScript> = fc.oneof(
  fc.record({
    kind: fc.constant("ok" as const),
    delayMs: fc.integer({ min: 0, max: 40_000 }),
  }),
  fc.record({
    kind: fc.constantFrom("denied" as const, "unavailable" as const),
    delayMs: fc.integer({ min: 0, max: 6000 }),
  }),
  fc.constant<FakeScript>({ kind: "pending" }),
);

/** Independent replay of the guard rules. Plain variables, no stepGuard. */
class Oracle {
  fires = 0;
  private t = 0;
  private holdSrc: string | null = null;
  private holdStart = 0;
  private holdDone = false;
  private windowEnd = -1;
  private swallowClick = false;

  /** Time passes: a finished hold fires, an expired window closes. */
  passTime(gap: number): void {
    this.t += gap;
    if (
      this.holdSrc !== null &&
      !this.holdDone &&
      this.t - this.holdStart >= HOLD_MS
    ) {
      this.holdDone = true;
      this.fires++;
    }
    if (this.windowEnd >= 0 && this.t >= this.windowEnd) this.windowEnd = -1;
  }

  reset(): void {
    this.holdSrc = null;
    this.holdDone = false;
    this.windowEnd = -1;
    this.swallowClick = false;
  }

  /** Feeds a guard event. `enabled` is the Controller's power and fault gate. */
  event(a: Action, enabled: boolean): void {
    const t = this.t;
    if (a.k === "sosPointer" || a.k === "sosKey") {
      const src = a.k === "sosPointer" ? "pointer" : "key";
      if (a.ev === "down") {
        if (!enabled || this.holdSrc !== null) return;
        this.windowEnd = -1;
        this.holdSrc = src;
        this.holdStart = t;
        this.holdDone = false;
        this.swallowClick = false;
      } else if (a.ev === "up") {
        if (this.holdSrc !== src) return;
        const done = this.holdDone;
        this.holdSrc = null;
        this.holdDone = false;
        if (done) {
          this.swallowClick = src === "pointer";
        } else {
          this.swallowClick = false;
          if (src === "key") this.windowEnd = t + CONFIRM_MS;
        }
      } else if (a.ev === "cancel") {
        this.dropHold();
      } else if (a.ev === "click") {
        if (!enabled) return;
        if (this.swallowClick) this.swallowClick = false;
        else if (this.holdSrc === null) this.windowEnd = t + CONFIRM_MS;
      }
    } else if (a.k === "sosCancel") {
      this.dropHold();
    } else if (a.k === "sosConfirm") {
      if (!enabled) return;
      if (this.windowEnd >= 0) {
        this.fires++;
        this.windowEnd = -1;
      }
    }
  }

  private dropHold(): void {
    if (this.holdSrc === null) return;
    this.holdSrc = null;
    this.holdDone = false;
    this.swallowClick = false;
  }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 1));

function manualClock(): Clock & { advance(ms: number): void } {
  let t = 1000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    set(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clear(h) {
      timers.delete(h as number);
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, v]) => v.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
      }
      t = end;
    },
  };
}

const FLAGS = JSON.stringify({
  onboarded: true,
  micWasGranted: false,
  firstPowerShown: true,
});

/**
 * Runs one sequence. `exact`: the draft is always short, so every guard fire must
 * produce a frame and the counts must match the oracle exactly. Otherwise a long
 * draft may refuse a fire (TOO_LONG), so frames sent are at most the oracle's fires.
 */
async function run(
  steps: Step[],
  script: FakeScript,
  texts: string[],
  exact: boolean,
): Promise<void> {
  const clock = manualClock();
  const fake = createFakeTransport({ startDelayMs: 0 });
  const sos: { encrypted: boolean; total: number }[] = [];
  // An instant send: Transmit, SAFE and SOS frames are recorded, never delayed.
  fake.send = async (wire) => {
    const d = decodeFrame(wire);
    if (d.ok && d.value.header.type === 3) {
      sos.push({
        encrypted: d.value.header.encrypted,
        total: d.value.header.total,
      });
    }
    return {
      ok: true,
      value: {
        protocol: "DT_FASTEST",
        airtimeMs: 100,
        startFrame: 0,
        endFrame: 1,
      },
    };
  };
  const store = new Map<string, string>([["dialtone.v1.flags", FLAGS]]);
  const ctl = createController({
    transport: fake,
    storage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    clock,
    vibrate: null,
    keyStore: null,
    positionReader: createFakePosition(script, clock),
  });
  const oracle = new Oracle();
  const on = () => {
    const s = ctl.getState();
    return s.power === "on" && s.fault === null;
  };

  try {
    ctl.powerTap();
    await flush();
    clock.advance(600);
    await flush();
    let n = 0;
    for (const { gap, a } of steps) {
      clock.advance(gap);
      await flush();
      oracle.passTime(gap);
      const enabled = on();
      oracle.event(a, enabled);
      switch (a.k) {
        case "sosPointer":
          ctl.sosPointer(a.ev);
          break;
        case "sosKey":
          ctl.sosKey(a.ev);
          break;
        case "sosCancel":
          ctl.sosCancel();
          break;
        case "sosConfirm":
          ctl.sosConfirm();
          break;
        case "transmit":
          ctl.transmit();
          break;
        case "stageSafe":
          ctl.stageSafe();
          break;
        case "stageLocation":
          ctl.stageLocation();
          break;
        case "cancelLocate":
          ctl.cancelLocate();
          break;
        case "clearStage":
          ctl.clearStage();
          break;
        case "powerTap":
          ctl.powerTap();
          break;
        case "latchTap":
          ctl.latchTap();
          break;
        case "setChannel":
          ctl.setChannel(a.ch);
          break;
        case "setDraft":
          ctl.setDraft(a.text);
          break;
        case "group":
          ctl.sheetOpen("key-create");
          ctl.createGroup("Crew", true);
          await ctl.groupSettled();
          ctl.setSendLocked(a.locked);
          await ctl.groupSettled();
          break;
        case "setSendLocked":
          ctl.setSendLocked(a.locked);
          await ctl.groupSettled();
          break;
        case "wait":
          break;
      }
      // Draft changes ride along with every step so Notes of every size are tried.
      const text = texts[n++ % texts.length];
      if (text !== undefined && a.k === "wait") ctl.setDraft(text);
      await flush();
      // Power off or a fault ends the guard (resetQuick), so the oracle restarts too.
      if (!on()) oracle.reset();

      expect(sos.length).toBeLessThanOrEqual(oracle.fires);
      if (exact) expect(sos.length).toBe(oracle.fires);
    }
    for (const f of sos) {
      expect(f.encrypted).toBe(false); // never sealed, in either mode
      expect(f.total).toBe(1);
    }
  } finally {
    ctl.dispose();
  }
}

describe("Property 12: SOS is never sent without the guard", () => {
  it("sends exactly as many SOS frames as the oracle's holds and confirms (short Notes)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ gap: gapArb, a: actionArb }), {
          minLength: 1,
          maxLength: 18,
        }),
        scriptArb,
        fc.array(textArb(20), { minLength: 1, maxLength: 4 }),
        (steps, script, texts) => run(steps, script, texts, true),
      ),
      { numRuns: 100 },
    );
  }, 240_000);

  it("never sends more SOS frames than the oracle allows, with Notes up to 200 bytes", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ gap: gapArb, a: actionArb }), {
          minLength: 1,
          maxLength: 18,
        }),
        scriptArb,
        fc.array(textArb(80), { minLength: 1, maxLength: 4 }),
        (steps, script, texts) => run(steps, script, texts, false),
      ),
      { numRuns: 100 },
    );
  }, 240_000);

  it("a pointer hold of HOLD_MS sends one, under HOLD_MS none, a tap and confirm under CONFIRM_MS one, at CONFIRM_MS none", async () => {
    const cases: [string, Step[], number][] = [
      [
        "hold 2000",
        [
          { gap: 0, a: { k: "sosPointer", ev: "down" } },
          { gap: HOLD_MS, a: { k: "sosPointer", ev: "up" } },
        ],
        1,
      ],
      [
        "hold 1999",
        [
          { gap: 0, a: { k: "sosPointer", ev: "down" } },
          { gap: HOLD_MS - 1, a: { k: "sosPointer", ev: "up" } },
          { gap: 0, a: { k: "sosPointer", ev: "click" } },
        ],
        0,
      ],
      [
        "tap then confirm at 4999",
        [
          { gap: 0, a: { k: "sosPointer", ev: "click" } },
          { gap: CONFIRM_MS - 1, a: { k: "sosConfirm" } },
        ],
        1,
      ],
      [
        "tap then confirm at 5000",
        [
          { gap: 0, a: { k: "sosPointer", ev: "click" } },
          { gap: CONFIRM_MS, a: { k: "sosConfirm" } },
        ],
        0,
      ],
    ];
    for (const [, steps, count] of cases) {
      const oracle = new Oracle();
      for (const s of steps) {
        oracle.passTime(s.gap);
        oracle.event(s.a, true);
      }
      expect(oracle.fires).toBe(count);
      await run(steps, { kind: "pending" }, [""], true);
    }
  });
});
