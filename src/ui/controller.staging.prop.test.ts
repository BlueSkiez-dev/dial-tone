import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ProfileId } from "../audio";
import { decodeLocation } from "../protocol";
import {
  decodeWire,
  type QuickRig,
  quickPowerOn,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { STALE_MS } from "./model/staging";
import type { FakeScript } from "./position-reader";

// Feature: quick-actions, Property 16: Staging model
// **Validates: Requirements 4.3, 7.1, 8.4, 20.1, 20.3, 20.4, 20.5, 20.6, 19.17**
//
// The real Controller runs on a fake transport, a manual clock and a scripted fake
// Position_Reader. An independent model (below) predicts the staging after every
// operation. No Transmit and no SOS is ever pressed, so nothing may be sent.
//
// The model resolves a read at the exact time the script says, so the test advances
// the clock to that time, settles the read's promise, and only then moves on. (One big
// advance would run the promise handlers at the end time and could push a fix past the
// 30 s limit; that is a test artifact, not a Controller case.)

const LOCATE_MS = 30_000;

type Op =
  | { t: "safe" }
  | { t: "loc" }
  | { t: "clear" }
  | { t: "cancel" }
  | { t: "draft"; text: string }
  | { t: "channel"; channel: ProfileId }
  | { t: "power" }
  | { t: "advance"; ms: number };

const scriptArb: fc.Arbitrary<FakeScript> = fc.oneof(
  fc.record({
    kind: fc.constant("ok" as const),
    delayMs: fc.integer({ min: 0, max: 20_000 }),
  }),
  fc.record({
    kind: fc.constantFrom("denied" as const, "timeout" as const),
    delayMs: fc.integer({ min: 0, max: 20_000 }),
  }),
  fc.constant({ kind: "pending" as const }),
);

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: fc.constant({ t: "safe" } as const) },
  { weight: 4, arbitrary: fc.constant({ t: "loc" } as const) },
  { weight: 2, arbitrary: fc.constant({ t: "clear" } as const) },
  { weight: 2, arbitrary: fc.constant({ t: "cancel" } as const) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant("draft" as const),
      text: fc.string({ maxLength: 40 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant("channel" as const),
      channel: fc.constantFrom<ProfileId>("room", "call", "quiet"),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ t: "power" } as const) },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant("advance" as const),
      ms: fc.integer({ min: 0, max: 40_000 }),
    }),
  },
);

type MStaging =
  | null
  | { type: "safe" }
  | { type: "location"; reading: boolean; hasPosition: boolean };

interface Model {
  on: boolean;
  staging: MStaging;
  draft: string;
  /** Resolution time of the one read in progress, and whether it delivers a fix. */
  read: { at: number; fix: boolean } | null;
  accepted: number;
  /** Time of the fix held in the staged Location, when it has one. */
  posAt: number | null;
}

function scriptOutcome(s: FakeScript, now: number) {
  if (s.kind === "pending") return { at: now + LOCATE_MS, fix: false };
  return { at: now + s.delayMs, fix: s.kind === "ok" };
}

function finishRead(m: Model, fix: boolean, at: number): void {
  m.read = null;
  const s = m.staging;
  if (s === null || s.type !== "location" || !s.reading) return;
  if (fix) m.posAt = at;
  if (fix) m.staging = { type: "location", reading: false, hasPosition: true };
  else if (s.hasPosition) m.staging = { ...s, reading: false };
  else m.staging = null;
}

async function step(
  r: QuickRig,
  m: Model,
  script: FakeScript,
  op: Op,
): Promise<void> {
  const now = r.c.now();
  switch (op.t) {
    case "safe":
      r.c.stageSafe();
      if (m.on) {
        m.read = null; // a reading Location is cancelled by the replacement
        m.staging = { type: "safe" };
      }
      return;
    case "loc": {
      r.c.stageLocation();
      if (!m.on) return;
      const s = m.staging;
      if (s !== null && s.type === "location" && s.reading) return; // refused
      m.accepted++;
      m.read = scriptOutcome(script, now);
      m.staging = {
        type: "location",
        reading: true,
        hasPosition: s !== null && s.type === "location" && s.hasPosition,
      };
      return;
    }
    case "clear":
      r.c.clearStage();
      m.staging = null;
      m.read = null;
      return;
    case "cancel": {
      r.c.cancelLocate();
      const s = m.staging;
      if (s !== null && s.type === "location" && s.reading) {
        m.read = null;
        m.staging = s.hasPosition ? { ...s, reading: false } : null;
      }
      return;
    }
    case "draft":
      r.c.setDraft(op.text);
      m.draft = op.text;
      return;
    case "channel":
      r.c.setChannel(op.channel);
      return;
    case "power":
      if (m.on) {
        r.c.powerTap();
        m.on = false;
        m.staging = null;
        m.read = null;
      } else {
        await quickPowerOn(r);
        m.on = true;
      }
      return;
    case "advance": {
      const target = now + op.ms;
      while (m.read !== null && m.read.at <= target) {
        r.clock.advance(Math.max(0, m.read.at - r.c.now()));
        await settle();
        finishRead(m, m.read.fix, m.read.at);
      }
      r.clock.advance(target - r.c.now());
      return;
    }
  }
}

function project(r: QuickRig): MStaging {
  const s = r.c.getState().staging;
  if (s === null) return null;
  if (s.type === "safe") return { type: "safe" };
  return {
    type: "location",
    reading: s.reading,
    hasPosition: s.position !== null,
  };
}

/**
 * One Transmit after the sequence, checked against the model. Powered off, or a staging
 * that is reading, has no position or is stale: nothing goes out and staging is kept.
 * Otherwise exactly one quick frame of the staged type goes out with the last Note in
 * the open Send_Mode, then staging and draft are empty. With nothing staged this is a
 * plain message, which is outside this property.
 */
async function finalTransmit(r: QuickRig, m: Model): Promise<void> {
  const s = m.staging;
  if (m.on && s === null) return;
  const before = project(r);
  const draft = r.c.getState().draft;
  const channel = r.c.getState().channel;
  r.c.transmit();
  await settle();
  const sendable =
    m.on &&
    s !== null &&
    (s.type === "safe" ||
      (!s.reading &&
        s.hasPosition &&
        m.posAt !== null &&
        r.c.now() - m.posAt < STALE_MS));
  if (!sendable) {
    expect(r.sends).toHaveLength(0);
    expect(project(r)).toEqual(before);
    expect(r.c.getState().draft).toBe(draft);
    return;
  }
  expect(r.sends).toHaveLength(1);
  const sent = r.sends[0];
  expect(sent?.profile).toBe(channel);
  const f = decodeWire(sent?.wire);
  expect(f.header.encrypted).toBe(false);
  const text = new TextDecoder();
  if (s.type === "safe") {
    expect(f.header.type).toBe(2);
    expect(text.decode(f.body)).toBe(draft);
  } else {
    expect(f.header.type).toBe(1);
    const loc = decodeLocation(f.body);
    if (!loc.ok) throw new Error("decodeLocation");
    expect(text.decode(loc.value.note)).toBe(draft);
  }
  expect(r.c.getState().staging).toBeNull();
  expect(r.c.getState().draft).toBe("");
}

describe("Property 16: Staging model", () => {
  it("staging holds at most one type, replaces, clears, keeps the draft, empties at power-off and counts Location reads", async () => {
    await fc.assert(
      fc.asyncProperty(
        scriptArb,
        fc.array(opArb, { minLength: 1, maxLength: 20 }),
        async (script, ops) => {
          const r = await quickRig({ script });
          const m: Model = {
            on: true,
            staging: null,
            draft: "",
            read: null,
            accepted: 0,
            posAt: null,
          };
          for (const op of ops) {
            await step(r, m, script, op);
            expect(project(r)).toEqual(m.staging);
            expect(r.c.getState().draft).toBe(m.draft);
            expect(r.reads()).toBe(m.accepted);
            expect(r.sends).toHaveLength(0);
            if (!m.on) expect(r.c.getState().staging).toBeNull();
          }
          await finalTransmit(r, m);
        },
      ),
      { numRuns: 50 },
    );
    // Each run powers a Controller on (two 25 ms settles) and every ADVANCE that crosses
    // a read's end adds one more, so a run is up to about a second. 50 runs fit well
    // inside 180 s even on a slow CI machine.
  }, 180_000);
});
