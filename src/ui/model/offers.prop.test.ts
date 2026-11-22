/**
 * Feature: crypto, Property 12: Offer rules.
 *
 * Two runs of the same rules against one small reference model:
 * - the pure `reduceOffers`, with every event it takes (including `sheet-closed`);
 * - the group service with the fake Key_Store, fed through the receive path a controller
 *   uses (`classifyFrame`, then `parseKeyOffer`, then `hearOffer`), so own echoes, known
 *   Message_Keys and fresh message IDs of the same group are part of the sequence.
 *
 * The offers come from a pool per run that holds a group, its case variant, an NFC and an
 * NFD name, the same name with one key byte changed, and an unrelated group, so repeats,
 * near-misses and the Active_Group are all frequent.
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkWords,
  type Frame,
  groupNameText,
  keyOfferBody,
  parseKeyOffer,
} from "../../protocol/index";
import { createFakeKeyStore } from "./fake-key-store";
import {
  createGroupService,
  type GroupEffects,
  type GroupView,
  type HearOfferOutcome,
  JOIN_PATTERN,
} from "./group-model";
import type { Timer } from "./key-store-port";
import {
  NO_OFFER,
  type OfferSlip,
  type OfferState,
  reduceOffers,
} from "./offers";
import { classifyFrame, EMPTY_RECEIVE, type ReceiveState } from "./receive";
import type { Slip } from "./tape";

const PARAMS = { verbose: true } as const;
const enc = new TextEncoder();

interface Entry {
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
  readonly name: string;
}

/** Pool names, by index. `TextEncoder` does not normalise, so 2 (NFC) and 3 (NFD) differ. */
const NAMES = [
  "Shelter", // 0: base
  "shelter", // 1: case variant, same key
  "Caf\u00e9", // 2: NFC, same key
  "Cafe\u0301", // 3: NFD of 2, same key
  "Shelter", // 4: base name, one key byte changed
  "North", // 5: other key, other name
] as const;
const POOL_SIZE = NAMES.length;
/** Names that `groupNameFromText` keeps byte for byte, so a create can make them. */
const CREATABLE = [0, 1, 2, 4, 5] as const;

const keyArb = fc.uint8Array({ minLength: 16, maxLength: 16 });

const poolArb: fc.Arbitrary<readonly Entry[]> = fc
  .record({
    k: keyArb,
    flipAt: fc.integer({ min: 0, max: 15 }),
    flipXor: fc.integer({ min: 1, max: 255 }),
    k2: keyArb,
  })
  .map(({ k, flipAt, flipXor, k2 }) => {
    const flipped = k.slice();
    flipped[flipAt] = (flipped[flipAt] ?? 0) ^ flipXor;
    const keys = [k, k, k, k, flipped, k2];
    return NAMES.map((n, i) => {
      const nameBytes = enc.encode(n);
      return {
        key: (keys[i] as Uint8Array).slice(),
        nameBytes,
        name: groupNameText(nameBytes),
      };
    });
  });

const idxArb = fc.integer({ min: 0, max: POOL_SIZE - 1 });

function at(pool: readonly Entry[], i: number): Entry {
  const e = pool[i];
  if (e === undefined) throw new Error(`no pool entry ${i}`);
  return e;
}

/** Reference model of the heard rules, first match wins (design: "Offer rules"). */
function expectHeard(
  pending: number | null,
  active: number | null,
  idx: number,
): { slip: OfferSlip; pending: number | null; note: "keep" | "set" | "clear" } {
  if (pending === idx) return { slip: "none", pending, note: "keep" };
  if (active === idx) return { slip: "key-offer-same", pending, note: "keep" };
  if (pending !== null) return { slip: "key-offer", pending, note: "set" };
  return { slip: "key-offer", pending: idx, note: "clear" };
}

// --- pure reducer -------------------------------------------------------

type PureEvent =
  | { type: "heard"; idx: number; active: number | null }
  | { type: "ignore" }
  | { type: "join-done" }
  | { type: "power-off" }
  | { type: "sheet-closed" };

const pureEventArb: fc.Arbitrary<PureEvent> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      type: fc.constant("heard" as const),
      idx: idxArb,
      active: fc.option(idxArb, { nil: null }),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ type: "ignore" as const }) },
  { weight: 1, arbitrary: fc.constant({ type: "join-done" as const }) },
  { weight: 1, arbitrary: fc.constant({ type: "power-off" as const }) },
  { weight: 2, arbitrary: fc.constant({ type: "sheet-closed" as const }) },
);

// --- service harness ----------------------------------------------------

/** A timer that never fires: every fake store call here settles at once. */
function idleTimer(): Timer {
  let seq = 0;
  return {
    set: () => ++seq,
    clear: () => {},
  };
}

interface Recorder {
  readonly effects: GroupEffects;
  readonly views: GroupView[];
  readonly slips: Slip[];
  readonly hints: (string | null)[];
  readonly closes: string[];
  readonly patterns: (number | number[])[];
  last(): GroupView;
}

function recorder(): Recorder {
  const r: Recorder = {
    views: [],
    slips: [],
    hints: [],
    closes: [],
    patterns: [],
    last() {
      const v = r.views[r.views.length - 1];
      if (v === undefined) throw new Error("no view yet");
      return v;
    },
    effects: {
      hintSet: (name) => r.hints.push(name),
      slip: (slip) => r.slips.push(slip),
      sheetOpen: () => {},
      sheetClose: () => r.closes.push("close"),
      sheetCloseIf: (id) => r.closes.push(`close-if:${id}`),
      vibrate: (pattern) => r.patterns.push(pattern),
      listen: () => {},
      send: () => Promise.resolve("ok"),
      view: (v) => r.views.push(v),
    },
  };
  return r;
}

function noticeKeys(slips: readonly Slip[]): string[] {
  return slips.map((s) => (s.kind === "system" ? s.noticeKey : s.kind));
}

/** Waits until a Pending_Offer, if any, shows its check words. */
async function flush(r: Recorder): Promise<void> {
  const until = Date.now() + 5000;
  for (;;) {
    const o = r.last().offer;
    if (o === null || o.checkWords !== null) return;
    if (Date.now() > until) throw new Error("check words never arrived");
    await new Promise<void>((done) => setImmediate(done));
  }
}

function hex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** The key in every encoding Requirements 5.5, 5.11 and 6.4 name. */
function encodings(key: Uint8Array): string[] {
  const b64 = btoa(String.fromCharCode(...key));
  const h = hex(key);
  return [
    h,
    h.toUpperCase(),
    b64,
    b64.replace(/=+$/, ""),
    b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    Array.from(key).join(","),
  ];
}

/** Fails on any byte array, any array of 16 numbers, or any string holding a key encoding. */
function assertNoKeyBytes(value: unknown, forbidden: readonly string[]): void {
  if (typeof value === "string") {
    for (const f of forbidden) {
      if (value.includes(f)) throw new Error(`key bytes in "${value}"`);
    }
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    throw new Error("byte array in a slip, view or hint");
  }
  if (
    Array.isArray(value) &&
    value.length === 16 &&
    value.every((n) => typeof n === "number")
  ) {
    throw new Error("array of 16 numbers in a slip, view or hint");
  }
  for (const v of Object.values(value)) assertNoKeyBytes(v, forbidden);
}

type ServiceEvent =
  | { type: "hear"; idx: number; id: number | null; ownEcho: boolean }
  | { type: "join"; twice: boolean; saveFails: boolean }
  | { type: "ignore" }
  | { type: "power-off" }
  | { type: "create"; idx: number };

const serviceEventArb: fc.Arbitrary<ServiceEvent> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      type: fc.constant("hear" as const),
      idx: idxArb,
      // null: a fresh message ID; 0 to 2: one of three IDs shared across the run.
      id: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null }),
      ownEcho: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant("join" as const),
      twice: fc.boolean(),
      saveFails: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ type: "ignore" as const }) },
  { weight: 1, arbitrary: fc.constant({ type: "power-off" as const }) },
  {
    weight: 1,
    arbitrary: fc.record({
      type: fc.constant("create" as const),
      idx: fc.constantFrom(...CREATABLE),
    }),
  },
);

describe("Feature: crypto, Property 12: Offer rules", () => {
  /**
   * **Validates: Requirements 5.1, 7.1, 7.2, 7.3, 7.4, 7.7, 7.8, 23.11**
   */
  it("reduceOffers follows the four heard rules and the clearing events", () => {
    fc.assert(
      fc.property(
        poolArb,
        fc.array(pureEventArb, { minLength: 1, maxLength: 30 }),
        (pool, events) => {
          let s: OfferState = NO_OFFER;
          let pending: number | null = null;
          let note = false;

          for (const ev of events) {
            if (ev.type === "heard") {
              const e = at(pool, ev.idx);
              const offer = {
                key: e.key.slice(),
                nameBytes: e.nameBytes.slice(),
              };
              const a = ev.active === null ? null : at(pool, ev.active);
              const active =
                a === null
                  ? null
                  : { key: a.key.slice(), nameBytes: a.nameBytes.slice() };
              const want = expectHeard(pending, ev.active, ev.idx);
              const r = reduceOffers(s, { type: "heard", offer, active });
              expect(r.slip).toBe(want.slip);
              if (want.note === "keep") expect(r.state).toBe(s); // no state change
              pending = want.pending;
              if (want.note === "set") note = true;
              if (want.note === "clear") note = false;
              // The frame's arrays change after the call: the Pending_Offer must not.
              offer.key.fill(0);
              offer.nameBytes.fill(0);
              s = r.state;
            } else {
              const r = reduceOffers(s, ev);
              expect(r.slip).toBe("none");
              if (ev.type === "sheet-closed") note = false;
              else {
                pending = null;
                note = false;
              }
              s = r.state;
            }

            expect(s.ignoredNote).toBe(note);
            if (pending === null) {
              expect(s.pending).toBeNull();
            } else {
              const p = at(pool, pending);
              expect(s.pending?.key).toEqual(p.key);
              expect(s.pending?.nameBytes).toEqual(p.nameBytes);
            }
          }
        },
      ),
      { ...PARAMS, numRuns: 300 },
    );
  });

  /**
   * **Validates: Requirements 5.1, 5.3, 5.6, 5.7, 5.10, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3, 7.4, 7.7, 7.8, 23.11**
   */
  it("the group service with the fake store follows the same rules through the receive path", async () => {
    await fc.assert(
      fc.asyncProperty(
        poolArb,
        fc.option(idxArb, { nil: null }),
        fc.array(serviceEventArb, { minLength: 1, maxLength: 30 }),
        async (pool, initial, events) => {
          const words: string[][] = [];
          for (const e of pool) {
            const w = await checkWords(e.key, e.nameBytes);
            if (!w.ok) throw new Error(`checkWords failed: ${w.error.code}`);
            words.push([...w.value]);
          }
          const forbidden = pool.flatMap((e) => encodings(e.key));

          const r = recorder();
          const first = initial === null ? null : at(pool, initial);
          const store = createFakeKeyStore(
            first === null
              ? {}
              : {
                  record: {
                    key: first.key,
                    nameBytes: first.nameBytes,
                    locked: true,
                  },
                },
          );
          let nextKey = new Uint8Array(16);
          const svc = createGroupService({
            store,
            timer: idleTimer(),
            hint: null,
            effects: r.effects,
            rng: (n) => nextKey.slice(0, n),
            now: () => 1000,
          });
          await svc.start();

          // Reference model.
          let active: number | null = initial;
          let persisted = true;
          let record: number | null = initial;
          let pending: number | null = null;
          let note = false;
          const seen = new Set<string>();

          let rs: ReceiveState = EMPTY_RECEIVE;
          let fresh = 0;
          let checkedViews = 0;
          let checkedSlips = 0;
          let checkedHints = 0;

          const slotId = (slot: number): Uint8Array => {
            const id = new Uint8Array(8);
            id[0] = 0xa0 + slot;
            return id;
          };
          const freshId = (): Uint8Array => {
            const id = new Uint8Array(8);
            id[7] = ++fresh;
            return id;
          };

          for (const [step, ev] of events.entries()) {
            const slipsBefore = r.slips.length;
            const closesBefore = r.closes.length;
            const patternsBefore = r.patterns.length;
            const logBefore = store.log.length;
            let wantSlips: string[] = [];
            let wantCloses: string[] = [];
            let wantPatterns: (number | number[])[] = [];
            let storeTouched = false;

            switch (ev.type) {
              case "hear": {
                const e = at(pool, ev.idx);
                const id = ev.id === null ? freshId() : slotId(ev.id);
                const body = keyOfferBody(e.key, e.nameBytes);
                if (!body.ok)
                  throw new Error("pool entry is not a valid offer");
                const frame: Frame = {
                  header: {
                    version: 1,
                    type: 4,
                    encrypted: false,
                    hop: 0,
                    ttl: 0,
                    messageId: id,
                    index: 0,
                    total: 1,
                  },
                  body: body.value,
                };
                // What the controller does with a heard frame (Requirements 5.7, 5.10).
                const c = classifyFrame(rs, {
                  frame,
                  ownEcho: ev.ownEcho,
                  atMs: step,
                });
                rs = c.next;
                let outcome: HearOfferOutcome | null = null;
                if (c.action.kind === "key-offer") {
                  const parsed = parseKeyOffer(c.action.frame);
                  if (!parsed.ok) throw new Error("parseKeyOffer failed");
                  outcome = svc.hearOffer(parsed.value);
                }

                const key = hex(id);
                const dropped = ev.ownEcho || seen.has(key);
                if (!ev.ownEcho) seen.add(key);
                if (dropped) {
                  expect(outcome).toBeNull();
                } else {
                  const want = expectHeard(pending, active, ev.idx);
                  const open = pending === null && want.pending !== null;
                  pending = want.pending;
                  if (want.note === "set") note = true;
                  if (want.note === "clear") note = false;
                  expect(outcome).toEqual({
                    slip: want.slip,
                    pending: pending !== null,
                    ignoredNote: note,
                    open,
                  });
                }
                await flush(r);
                break;
              }
              case "join": {
                const had = pending;
                if (had !== null && ev.saveFails) store.script("save", "fail");
                if (ev.twice) await Promise.all([svc.join(), svc.join()]);
                else await svc.join();
                if (had !== null) {
                  const replaced = active !== null;
                  wantSlips = ev.saveFails
                    ? ["joined", "key-not-saved"]
                    : ["joined"];
                  wantCloses = ["close"];
                  wantPatterns = [[...JOIN_PATTERN]];
                  storeTouched = true;
                  active = had;
                  persisted = !ev.saveFails;
                  if (!ev.saveFails) record = had;
                  else if (replaced) record = null; // Requirement 7.9 delete
                  pending = null;
                  note = false;
                  const joined = r.slips[slipsBefore];
                  expect(joined).toMatchObject({
                    kind: "system",
                    noticeKey: "joined",
                    detail: at(pool, had).name,
                  });
                }
                break;
              }
              case "ignore": {
                svc.ignoreOffer();
                pending = null;
                note = false;
                break;
              }
              case "power-off": {
                if (pending !== null || note)
                  wantCloses = ["close-if:key-offer"];
                svc.powerOff();
                pending = null;
                note = false;
                break;
              }
              case "create": {
                const e = at(pool, ev.idx);
                nextKey = e.key.slice();
                await svc.create(e.name, true);
                storeTouched = true;
                active = ev.idx;
                persisted = true;
                record = ev.idx;
                break;
              }
            }

            // Slips, Sheet closes, haptics and store calls of this step.
            expect(noticeKeys(r.slips.slice(slipsBefore))).toEqual(wantSlips);
            expect(r.closes.slice(closesBefore)).toEqual(wantCloses);
            expect(r.patterns.slice(patternsBefore)).toEqual(wantPatterns);
            if (!storeTouched) expect(store.log.length).toBe(logBefore);

            // Offer and group as the view shows them.
            const v = r.last();
            if (pending === null) {
              expect(v.offer).toBeNull();
            } else {
              expect(v.offer).toEqual({
                name: at(pool, pending).name,
                checkWords: words[pending],
                ignoredNote: note,
                replacing:
                  active !== null && active !== pending
                    ? at(pool, active).name
                    : null,
              });
            }
            if (active === null) {
              expect(v.group).toBeNull();
              expect(svc.active()).toBeNull();
            } else {
              const a = at(pool, active);
              expect(v.group).toEqual({
                name: a.name,
                checkWords: words[active],
                locked: true,
                persisted,
              });
              expect(svc.active()?.nameBytes).toEqual(a.nameBytes);
            }
            // The record holds the Active_Group's key bytes after a successful save.
            if (record === null) {
              expect(store.record()).toBeNull();
            } else {
              const p = at(pool, record);
              expect(store.record()).toEqual({
                key: p.key,
                nameBytes: p.nameBytes,
                locked: true,
              });
            }

            // No key bytes in any slip, view or hint (Requirements 5.5, 5.11, 6.4).
            assertNoKeyBytes(r.views.slice(checkedViews), forbidden);
            assertNoKeyBytes(r.slips.slice(checkedSlips), forbidden);
            assertNoKeyBytes(r.hints.slice(checkedHints), forbidden);
            checkedViews = r.views.length;
            checkedSlips = r.slips.length;
            checkedHints = r.hints.length;
          }
        },
      ),
      { ...PARAMS, numRuns: 100 },
    );
  }, 120_000);
});
