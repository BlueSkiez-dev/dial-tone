import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkWords,
  decodeFrame,
  type Frame,
  GROUP_KEY_LEN,
  groupNameFromText,
  groupNameText,
  importGroupKey,
  keyOfferBody,
} from "../../protocol/index";
import { type Clock, createController } from "../controller";
import { createFakeTransport } from "../fake-transport";
import { draftView } from "./draft";
import {
  createFakeKeyStore,
  type FakeKeyStore,
  type FakeLogEntry,
  type FakeOutcome,
  type FakeRecordOp,
} from "./fake-key-store";
import {
  type ActiveGroupRef,
  createGroupService,
  type GroupEffects,
  type GroupService,
  type GroupView,
  sendModeOf,
} from "./group-model";
import {
  type GroupRecord,
  KEY_STORE_TIME_LIMIT_MS,
  type KeyStorePort,
  type Timer,
} from "./key-store-port";
import type { SheetId } from "./reducer";
import { buildWire } from "./send";
import { buildSealedWire } from "./send-sealed";
import { transmitState } from "./status";
import type { Slip } from "./tape";

// --- Shared harness (Properties 18 and 26) ----------------------------------

const PARAMS = { numRuns: 100, verbose: true } as const;

const enc = new TextEncoder();

/** Holds every pending handle; `fire` runs them all (the time limit is reached). */
interface FakeTimer extends Timer {
  fire(): void;
  pending(): number;
}

function fakeTimer(): FakeTimer {
  const handles = new Map<number, () => void>();
  let seq = 0;
  return {
    set(fn) {
      handles.set(++seq, fn);
      return seq;
    },
    clear(h) {
      handles.delete(h as number);
    },
    fire() {
      const fns = [...handles.values()];
      handles.clear();
      for (const fn of fns) fn();
    },
    pending() {
      return handles.size;
    },
  };
}

/** Effects recorder, as in `group-model.test.ts`. `onHint` mirrors flags.groupHint. */
interface Recorder {
  readonly effects: GroupEffects;
  readonly views: GroupView[];
  readonly slips: Slip[];
  readonly hints: (string | null)[];
  readonly sheets: SheetId[];
  readonly closes: string[];
  readonly wires: Uint8Array[];
  vibrations: number;
  last(): GroupView;
}

function recorder(onHint: (name: string | null) => void): Recorder {
  const r: Recorder = {
    views: [],
    slips: [],
    hints: [],
    sheets: [],
    closes: [],
    wires: [],
    vibrations: 0,
    last() {
      const v = r.views[r.views.length - 1];
      if (v === undefined) throw new Error("no view yet");
      return v;
    },
    effects: {
      hintSet: (name) => {
        r.hints.push(name);
        onHint(name);
      },
      slip: (slip) => r.slips.push(slip),
      sheetOpen: (id) => r.sheets.push(id),
      sheetClose: () => r.closes.push("close"),
      sheetCloseIf: (id) => r.closes.push(`close-if:${id}`),
      vibrate: () => {
        r.vibrations++;
      },
      listen: () => {},
      send: (wire) => {
        r.wires.push(wire);
        return Promise.resolve("ok");
      },
      view: (v) => r.views.push(v),
    },
  };
  return r;
}

/** One macrotask: every microtask (and every non-hanging fake store call) has run. */
function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Runs an operation to the end. A store call that is still pending after a macrotask
 * holds a guard timer; firing it makes that call reach the Key_Store_Time_Limit.
 */
async function drive<T>(
  timer: FakeTimer,
  p: Promise<T>,
  beforeFire?: () => void,
): Promise<T> {
  let done = false;
  let value: T | undefined;
  let failure: unknown = null;
  p.then(
    (v) => {
      done = true;
      value = v;
    },
    (e: unknown) => {
      done = true;
      failure = e ?? new Error("rejected");
    },
  );
  for (let i = 0; !done; i++) {
    if (i > 5000) throw new Error("operation did not settle");
    await tick();
    if (!done && timer.pending() > 0) {
      beforeFire?.();
      timer.fire();
    }
  }
  if (failure !== null) throw failure;
  return value as T;
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; !cond(); i++) {
    if (i > 5000) throw new Error("condition never held");
    await tick();
  }
}

/** One Key_Store, one timer and flags.groupHint, shared by every service built on them. */
interface World {
  readonly store: FakeKeyStore;
  readonly timer: FakeTimer;
  /** flags.groupHint: survives a reload. */
  hint: string | null;
  /** What the injected RNG returns for the next Group_Key. */
  nextKey: Uint8Array;
  svc: GroupService;
  r: Recorder;
  /** Every key bytes the run has used, for the leak scan. */
  readonly keys: Uint8Array[];
}

function makeWorld(record: GroupRecord | null, hint: string | null): World {
  const store = createFakeKeyStore({ record });
  const timer = fakeTimer();
  const w = {
    store,
    timer,
    hint,
    nextKey: new Uint8Array(GROUP_KEY_LEN),
    keys: record === null ? [] : [record.key.slice()],
  } as Omit<World, "svc" | "r"> as World;
  attach(w);
  return w;
}

/** A new service on the same store, timer and hint (an app reload). Not started. */
function attach(w: World): void {
  const r = recorder((name) => {
    w.hint = name;
  });
  w.r = r;
  w.svc = createGroupService({
    store: w.store,
    timer: w.timer,
    hint: w.hint,
    effects: r.effects,
    rng: (n) =>
      n === GROUP_KEY_LEN
        ? w.nextKey.slice()
        : crypto.getRandomValues(new Uint8Array(n)),
    now: () => 1000,
  });
}

/** Reload: build a new service on the same fake store and saved hint, then `start`. */
async function reload(w: World, load: FakeOutcome): Promise<void> {
  attach(w);
  w.store.script("load", load);
  await drive(w.timer, w.svc.start());
}

function hex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Text forms a leaked key could take outside the Key_Store record. */
function keyForms(key: Uint8Array): string[] {
  const b64 = btoa(String.fromCharCode(...key));
  const bare = b64.replace(/=+$/, "");
  return [
    hex(key),
    hex(key).toUpperCase(),
    b64,
    bare,
    bare.replace(/\+/g, "-").replace(/\//g, "_"),
    [...key].join(","),
  ];
}

/** Fails when any value holds a byte array or a text form of one of `keys`. */
function expectNoKey(values: readonly unknown[], keys: readonly Uint8Array[]) {
  const forms = keys.flatMap(keyForms);
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const f of forms) expect(v.includes(f)).toBe(false);
      return;
    }
    if (typeof v !== "object" || v === null) return;
    expect(ArrayBuffer.isView(v)).toBe(false);
    for (const x of Object.values(v)) walk(x);
  };
  for (const v of values) walk(v);
}

/** The test's own picture of the Active_Group. */
interface Known {
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
  readonly name: string;
  readonly locked: boolean;
  readonly persisted: boolean;
}

function recordOf(g: Known): GroupRecord {
  return {
    key: g.key.slice(),
    nameBytes: g.nameBytes.slice(),
    locked: g.locked,
  };
}

const ZERO_IV = new Uint8Array(12);

/** AES-GCM tag of an empty plaintext: identifies the key bytes behind a CryptoKey. */
async function tagOf(key: CryptoKey): Promise<string> {
  const out = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: ZERO_IV },
    key,
    new Uint8Array(0),
  );
  return hex(new Uint8Array(out));
}

const expectCache = new Map<
  string,
  { readonly tag: string; readonly words: readonly string[] }
>();

/** Tag and check words the shown group must have for these key and name bytes. */
async function expectedOf(key: Uint8Array, nameBytes: Uint8Array) {
  const id = `${hex(key)}:${hex(nameBytes)}`;
  const hit = expectCache.get(id);
  if (hit !== undefined) return hit;
  const imported = await importGroupKey(key.slice());
  const words = await checkWords(key.slice(), nameBytes.slice());
  if (!imported.ok || !words.ok) throw new Error("reference crypto failed");
  const e = { tag: await tagOf(imported.value), words: [...words.value] };
  expectCache.set(id, e);
  return e;
}

/** The view, the send mode and `active()` show exactly `g`, or no group and Open. */
async function expectShown(
  w: { readonly r: { last(): GroupView }; readonly svc: GroupService },
  g: Known | null,
): Promise<void> {
  const v = w.r.last();
  expect(v.load).toBe("done");
  const a = w.svc.active();
  if (g === null) {
    expect(v.group).toBeNull();
    expect(sendModeOf(v)).toBe("open");
    expect(a).toBeNull();
    return;
  }
  const e = await expectedOf(g.key, g.nameBytes);
  expect(v.group).toEqual({
    name: g.name,
    checkWords: e.words,
    locked: g.locked,
    persisted: g.persisted,
  });
  expect(sendModeOf(v)).toBe(g.locked ? "locked" : "open");
  expect(a).not.toBeNull();
  if (a === null) return;
  expect(hex(a.nameBytes)).toBe(hex(g.nameBytes));
  expect(a.locked).toBe(g.locked);
  expect(await tagOf(a.key)).toBe(e.tag); // same key bytes in memory
}

/** A Valid_Group_Name typed exactly as the create path forms it. */
function isExactName(s: string): boolean {
  const r = groupNameFromText(s);
  return r.ok && r.value.name === s;
}

function nameBytesOf(s: string): Uint8Array {
  const r = groupNameFromText(s);
  if (!r.ok) throw new Error(`not a group name: ${s}`);
  return r.value.nameBytes;
}

const nameArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "North shelter",
    "Café 3",
    "A",
    "北シェルター",
    "🏠 Camp",
    "abcdefghijklmnopqrstuvwxyzABCDEF", // exactly 32 bytes
  ),
  fc.string({ minLength: 1, maxLength: 16 }).filter(isExactName),
);

const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

const recordArb: fc.Arbitrary<GroupRecord> = fc.record({
  key: keyArb,
  nameBytes: nameArb.map((n) => enc.encode(n)),
  locked: fc.boolean(),
});

/** Outcomes of Property 18: ok, fail, and hang (the time limit is reached). */
type Outcome18 = "ok" | "fail" | "hang";
const outcomeArb: fc.Arbitrary<Outcome18> = fc.oneof(
  { arbitrary: fc.constant("ok" as const), weight: 3 },
  { arbitrary: fc.constant("fail" as const), weight: 1 },
  { arbitrary: fc.constant("hang" as const), weight: 1 },
);

type Op =
  | {
      readonly kind: "create" | "join";
      readonly name: string;
      readonly key: Uint8Array;
      readonly save: Outcome18;
      readonly remove: Outcome18; // the follow-up delete when a failed save replaced a group
    }
  | {
      readonly kind: "mode";
      readonly locked: boolean;
      readonly save: Outcome18;
    }
  | { readonly kind: "leave"; readonly remove: Outcome18 }
  | { readonly kind: "stay" }
  | { readonly kind: "reload"; readonly load: Outcome18 };

const newGroupArb = (kind: "create" | "join") =>
  fc.record({
    kind: fc.constant(kind),
    name: nameArb,
    key: keyArb,
    save: outcomeArb,
    remove: outcomeArb,
  });

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: newGroupArb("create"), weight: 3 },
  { arbitrary: newGroupArb("join"), weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant("mode" as const),
      locked: fc.boolean(),
      save: outcomeArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("leave" as const),
      remove: outcomeArb,
    }),
    weight: 3,
  },
  { arbitrary: fc.constant({ kind: "stay" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      kind: fc.constant("reload" as const),
      load: outcomeArb,
    }),
    weight: 3,
  },
);

type SlipSummary = readonly [string, string | null];

function summary(s: Slip): SlipSummary {
  return s.kind === "system" ? [s.noticeKey, s.detail ?? null] : [s.kind, null];
}

function startsSince(store: FakeKeyStore, from: number, op: FakeRecordOp) {
  return store.log.slice(from).filter((e) => e.op === op && e.phase === "start")
    .length;
}

/** What an operation must have done, beyond the shown group. */
interface Expect18 {
  readonly next: Known | null;
  readonly calls: Readonly<Record<FakeRecordOp, number>>;
  readonly slips: readonly SlipSummary[];
  readonly hints: readonly (string | null)[];
  readonly record: GroupRecord | null;
}

const NO_CALLS = { load: 0, save: 0, remove: 0 } as const;

/** Runs one operation on the world and returns what it must have done. */
async function runOp18(w: World, op: Op, g: Known | null): Promise<Expect18> {
  const recBefore = w.store.record();
  switch (op.kind) {
    case "create":
    case "join": {
      const nameBytes = nameBytesOf(op.name);
      const name = groupNameText(nameBytes);
      const key = op.key.slice();
      if (
        op.kind === "join" &&
        g !== null &&
        sameBytes(g.key, key) &&
        sameBytes(g.nameBytes, nameBytes)
      ) {
        key[0] = (key[0] ?? 0) ^ 1; // an offer equal to the group is not a join
      }
      w.keys.push(key.slice());
      const replaced = g !== null;
      const removes = replaced && op.save !== "ok";
      w.store.script("save", op.save);
      if (removes) w.store.script("remove", op.remove);
      if (op.kind === "create") {
        w.nextKey = key;
        await drive(w.timer, w.svc.create(op.name, true));
      } else {
        const heard = w.svc.hearOffer({ key, nameBytes });
        expect(heard.open).toBe(true);
        await until(() => w.r.last().offer?.checkWords != null);
        await drive(w.timer, w.svc.join());
      }
      const saved = op.save === "ok";
      const next: Known = {
        key,
        nameBytes,
        name,
        locked: true,
        persisted: saved,
      };
      const slips: SlipSummary[] = op.kind === "join" ? [["joined", name]] : [];
      if (!saved) slips.push(["key-not-saved", null]);
      return {
        next,
        calls: { load: 0, save: 1, remove: removes ? 1 : 0 },
        slips,
        hints: [saved ? name : null],
        // 7.9: a failed save of a replacing group leaves no old record once the delete
        // works; 7.10: when that delete fails too, the old record stays.
        record: saved
          ? recordOf(next)
          : removes && op.remove === "ok"
            ? null
            : recBefore,
      };
    }
    case "mode": {
      const writes = g?.persisted === true && g.locked !== op.locked;
      if (writes) w.store.script("save", op.save);
      await drive(w.timer, w.svc.setMode(op.locked));
      let next = g;
      let record = recBefore;
      if (g !== null && g.locked !== op.locked) {
        if (!g.persisted || op.save === "ok")
          next = { ...g, locked: op.locked };
        if (writes && op.save === "ok" && next !== null)
          record = recordOf(next);
        if (writes && op.save !== "ok") expect(w.r.last().modeError).toBe(true);
      }
      return {
        next,
        calls: { ...NO_CALLS, save: writes ? 1 : 0 },
        slips: [],
        hints: [],
        record,
      };
    }
    case "leave": {
      if (g !== null) w.store.script("remove", op.remove);
      w.svc.askLeave();
      if (g !== null) expect(w.r.last().share.leave).toBe("confirm");
      await drive(w.timer, w.svc.leave());
      if (g === null) {
        return {
          next: null,
          calls: NO_CALLS,
          slips: [],
          hints: [],
          record: recBefore,
        };
      }
      if (op.remove === "ok") {
        expect(w.r.last().share.leave).toBe("idle");
        return {
          next: null,
          calls: { ...NO_CALLS, remove: 1 },
          slips: [["left", g.name]],
          hints: [null],
          record: null,
        };
      }
      // (b): everything stays and the Leave_Failure_Text shows.
      expect(w.r.last().share.leave).toBe("failed");
      return {
        next: g,
        calls: { ...NO_CALLS, remove: 1 },
        slips: [],
        hints: [],
        record: recBefore,
      };
    }
    case "stay": {
      w.svc.askLeave();
      w.svc.stayInGroup();
      if (g !== null) expect(w.r.last().share.leave).toBe("idle");
      return {
        next: g,
        calls: NO_CALLS,
        slips: [],
        hints: [],
        record: recBefore,
      };
    }
    case "reload": {
      const prior = w.hint;
      await reload(w, op.load);
      const calls = { ...NO_CALLS, load: 1 };
      if (op.load === "ok" && recBefore !== null) {
        // (c): the record is the Active_Group with the saved switch position.
        const name = groupNameText(recBefore.nameBytes);
        return {
          next: {
            key: recBefore.key,
            nameBytes: recBefore.nameBytes,
            name,
            locked: recBefore.locked,
            persisted: true,
          },
          calls,
          slips: [],
          hints: [name],
          record: recBefore,
        };
      }
      // No record loads: Open; `key-gone` only when a valid hint exists (14.7, 14.11).
      const valid = prior !== null && isExactName(prior);
      return {
        next: null,
        calls,
        slips: valid ? [["key-gone", prior]] : [],
        hints: prior !== null ? [null] : [],
        record: recBefore,
      };
    }
  }
}

/** Runs `op` and checks everything Property 18 asks of it. Returns the new group. */
async function step18(
  w: World,
  op: Op,
  g: Known | null,
): Promise<Known | null> {
  const r0 = w.r;
  const at = {
    log: w.store.log.length,
    slips: r0.slips.length,
    hints: r0.hints.length,
    views: r0.views.length,
  };
  const e = await runOp18(w, op, g);
  const fresh = w.r !== r0;
  const slips = w.r.slips.slice(fresh ? 0 : at.slips);
  const hints = w.r.hints.slice(fresh ? 0 : at.hints);
  const views = w.r.views.slice(fresh ? 0 : at.views);

  for (const k of ["load", "save", "remove"] as const) {
    expect(startsSince(w.store, at.log, k)).toBe(e.calls[k]);
  }
  expect(slips.map(summary)).toEqual(e.slips);
  expect(hints).toEqual(e.hints);
  expect(w.store.record()).toEqual(e.record);
  await expectShown(w, e.next);

  // (a): a `left` slip only when the store holds no record.
  if (slips.some((s) => s.kind === "system" && s.noticeKey === "left")) {
    expect(w.store.record()).toBeNull();
  }
  // A persisted group is the record; the hint names it, and only it.
  if (e.next?.persisted) expect(w.store.record()).toEqual(recordOf(e.next));
  expect(w.hint).toBe(e.next?.persisted ? e.next.name : null);
  // No key bytes in any slip, view or hint.
  expectNoKey([...slips, ...views, ...hints], w.keys);
  return e.next;
}

// --- Property 18 ---------------------------------------------------------------

describe("group state", () => {
  /**
   * Feature: crypto, Property 18: Leave and reload
   *
   * Sequences of create, join, Mode_Switch moves, leave (delete ok, failing or reaching
   * the time limit), Stay and reload (a new service on the same fake Key_Store and the
   * saved hint, then `start`), with each store call drawn from ok, fail and hang.
   *
   * **Validates: Requirements 7.6, 7.9, 7.10, 13.3, 13.4, 13.6, 14.2, 14.5, 14.6, 14.7, 14.11, 14.13, 23.19**
   */
  it("leave and reload keep the group, the store record and the hint in step", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(recordArb, { nil: null }),
        fc.option(nameArb, { nil: null }),
        outcomeArb,
        fc.array(opArb, { minLength: 1, maxLength: 20 }),
        async (record, hint, firstLoad, ops) => {
          const w = makeWorld(record, hint);
          let g = await step18(w, { kind: "reload", load: firstLoad }, null);
          for (const op of ops) g = await step18(w, op, g);
        },
      ),
      PARAMS,
    );
  }, 120_000);
});

// --- Property 26 harness ---------------------------------------------------------

/** Outcomes of Property 26. A `late-*` call hangs until the test finishes it. */
type Outcome26 = "ok" | "fail" | "late-commit" | "late-no-commit";

const outcome26Arb: fc.Arbitrary<Outcome26> = fc.oneof(
  { arbitrary: fc.constant("ok" as const), weight: 3 },
  { arbitrary: fc.constant("fail" as const), weight: 1 },
  { arbitrary: fc.constant("late-commit" as const), weight: 2 },
  { arbitrary: fc.constant("late-no-commit" as const), weight: 2 },
);

/**
 * Late calls finished while an operation runs, as indexes into `pendingLate()` (taken
 * modulo its length). One may be the operation's own call, which then settles in time.
 */
const duringArb = fc.array(fc.nat(7), { maxLength: 2 });

type Op26 =
  | {
      readonly kind: "create" | "join";
      readonly name: string;
      readonly key: Uint8Array;
      readonly save: Outcome26;
      readonly remove: Outcome26; // the follow-up delete of Requirement 7.9
      readonly during: readonly number[];
    }
  | {
      readonly kind: "mode";
      readonly locked: boolean;
      readonly save: Outcome26;
      readonly during: readonly number[];
    }
  | {
      readonly kind: "leave";
      readonly remove: Outcome26;
      readonly during: readonly number[];
    }
  | {
      readonly kind: "reload";
      readonly load: Outcome26;
      readonly during: readonly number[];
    }
  /** "Complete a late call", then `pause` macrotasks (0: the reconcile is still running). */
  | { readonly kind: "finish"; readonly pick: number; readonly pause: number };

const newGroup26Arb = (kind: "create" | "join") =>
  fc.record({
    kind: fc.constant(kind),
    name: nameArb,
    key: keyArb,
    save: outcome26Arb,
    remove: outcome26Arb,
    during: duringArb,
  });

const op26Arb: fc.Arbitrary<Op26> = fc.oneof(
  { arbitrary: newGroup26Arb("create"), weight: 3 },
  { arbitrary: newGroup26Arb("join"), weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant("mode" as const),
      locked: fc.boolean(),
      save: outcome26Arb,
      during: duringArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("leave" as const),
      remove: outcome26Arb,
      during: duringArb,
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("reload" as const),
      load: outcome26Arb,
      during: duringArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("finish" as const),
      pick: fc.nat(7),
      pause: fc.integer({ min: 0, max: 3 }),
    }),
    weight: 5,
  },
);

/** One effect call, with the fake store's log length when it happened. */
type Event26 =
  | {
      readonly kind: "hint" | "close-if" | "sheet" | "vibrate" | "send";
      readonly at: number;
    }
  | {
      readonly kind: "view";
      readonly at: number;
      /** What the service held when it published the view (key, name bytes, position). */
      readonly shown: ActiveGroupRef | null;
    }
  | { readonly kind: "slip"; readonly at: number; readonly slip: Slip };

interface Recorder26 {
  readonly effects: GroupEffects;
  /** Every effect in call order (the 4.13 recorder of `group-model.test.ts`, plus `at`). */
  readonly events: Event26[];
  readonly views: GroupView[];
  /** (c): `left` slips printed while the fake store held a record. */
  leftWithRecord: number;
  last(): GroupView;
}

interface World26 {
  readonly store: FakeKeyStore;
  readonly timer: FakeTimer;
  /** flags.groupHint: survives a reload. */
  hint: string | null;
  nextKey: Uint8Array;
  svc: GroupService;
  r: Recorder26;
  /** The recorder of every service built in the run, oldest first. */
  readonly recorders: Recorder26[];
  /** Outcomes for the record calls of the running operation, taken at call time. */
  next: Record<FakeRecordOp, Outcome26[]>;
  /** Call id to the log length when the guard's timer fired while it was pending. */
  readonly timedOutAt: Map<number, number>;
  /** Log length when each service was built; its first load after that is `start`'s. */
  readonly attachedAt: number[];
  /**
   * Log length after the last operation that left memory and record apart on purpose,
   * with no late result to repair it: a save of create or join that failed in time
   * (Requirement 14.6) or a start load that failed in time while a record exists
   * (Requirement 14.7). -1 when none. Only a reconcile read after it brings the two back.
   */
  divergedAt: number;
}

function noScript(): Record<FakeRecordOp, Outcome26[]> {
  return { load: [], save: [], remove: [] };
}

function recorder26(w: World26, self: () => GroupService | null): Recorder26 {
  const at = (): number => w.store.log.length;
  const r: Recorder26 = {
    events: [],
    views: [],
    leftWithRecord: 0,
    last() {
      const v = r.views[r.views.length - 1];
      if (v === undefined) throw new Error("no view yet");
      return v;
    },
    effects: {
      hintSet: (name) => {
        r.events.push({ kind: "hint", at: at() });
        w.hint = name;
      },
      slip: (slip) => {
        r.events.push({ kind: "slip", at: at(), slip });
        if (
          slip.kind === "system" &&
          slip.noticeKey === "left" &&
          w.store.record() !== null
        ) {
          r.leftWithRecord++;
        }
      },
      sheetOpen: () => r.events.push({ kind: "sheet", at: at() }),
      sheetClose: () => r.events.push({ kind: "sheet", at: at() }),
      sheetCloseIf: () => r.events.push({ kind: "close-if", at: at() }),
      vibrate: () => r.events.push({ kind: "vibrate", at: at() }),
      listen: () => {},
      send: () => {
        r.events.push({ kind: "send", at: at() });
        return Promise.resolve("ok");
      },
      view: (v) => {
        r.views.push(v);
        r.events.push({
          kind: "view",
          at: at(),
          shown: self()?.active() ?? null,
        });
      },
    },
  };
  return r;
}

/**
 * Builds a service on the world's fake store (an app reload). The port hands each record
 * call the outcome the running operation drew, at call time, so a call the service skips
 * consumes nothing; every other call (each reconcile load) is `ok`.
 */
function attach26(w: World26): void {
  let self: GroupService | null = null;
  const r = recorder26(w, () => self);
  const take = (op: FakeRecordOp): void => {
    const o = w.next[op].shift();
    if (o !== undefined) w.store.script(op, o);
  };
  const port: KeyStorePort = {
    load: () => {
      take("load");
      return w.store.load();
    },
    save: (record) => {
      take("save");
      return w.store.save(record);
    },
    remove: () => {
      take("remove");
      return w.store.remove();
    },
    askPersist: () => w.store.askPersist(),
  };
  self = createGroupService({
    store: port,
    timer: w.timer,
    hint: w.hint,
    effects: r.effects,
    rng: (n) =>
      n === GROUP_KEY_LEN
        ? w.nextKey.slice()
        : crypto.getRandomValues(new Uint8Array(n)),
    now: () => 1000,
  });
  w.attachedAt.push(w.store.log.length);
  w.recorders.push(r);
  w.r = r;
  w.svc = self;
}

function makeWorld26(record: GroupRecord | null, hint: string | null): World26 {
  const w = {
    store: createFakeKeyStore({ record }),
    timer: fakeTimer(),
    hint,
    nextKey: new Uint8Array(GROUP_KEY_LEN),
    recorders: [],
    next: noScript(),
    timedOutAt: new Map(),
    attachedAt: [],
    divergedAt: -1,
  } as Omit<World26, "svc" | "r"> as World26;
  attach26(w);
  return w;
}

/** `drive`, noting which pending late calls the fired timer pushed past the limit. */
function drive26<T>(w: World26, p: Promise<T>): Promise<T> {
  return drive(w.timer, p, () => {
    for (const c of w.store.pendingLate()) {
      if (!w.timedOutAt.has(c.id)) w.timedOutAt.set(c.id, w.store.log.length);
    }
  });
}

/** One macrotask lets a late settle reach `onLate`; then wait for `settled()`. */
async function settle26(w: World26): Promise<void> {
  await drive26(
    w,
    (async () => {
      await tick();
      await w.svc.settled();
    })(),
  );
}

/** "Complete a late call": the pending `late-*` call at `pick`, if any. */
function finishPick(w: World26, pick: number): void {
  const late = w.store.pendingLate();
  if (late.length === 0) return;
  const c = late[pick % late.length];
  if (c !== undefined) w.store.finishLate(c.id);
}

/** How a call ended for the service: in time with success or failure, or past the limit. */
function resultOf(w: World26, e: FakeLogEntry): "ok" | "fail" | "late" {
  if (e.outcome === "ok") return "ok";
  if (e.outcome === "fail") return "fail";
  if (w.timedOutAt.has(e.id)) return "late";
  return e.outcome === "late-commit" ? "ok" : "fail"; // finished before the limit
}

function beginOp26(w: World26, op: Exclude<Op26, { kind: "finish" }>) {
  switch (op.kind) {
    case "create":
      w.nextKey = op.key.slice();
      return w.svc.create(op.name, true);
    case "join": {
      const heard = w.svc.hearOffer({
        key: op.key.slice(),
        nameBytes: nameBytesOf(op.name),
      });
      if (!heard.pending) return Promise.resolve(); // the offer is the Active_Group
      return (async () => {
        await until(() => w.r.last().offer?.checkWords != null);
        await w.svc.join();
      })();
    }
    case "mode":
      return w.svc.setMode(op.locked);
    case "leave":
      w.svc.askLeave();
      return w.svc.leave();
    case "reload":
      return w.svc.start();
  }
}

async function runOp26(w: World26, op: Op26): Promise<void> {
  if (op.kind === "finish") {
    finishPick(w, op.pick);
    for (let i = 0; i < op.pause; i++) await tick();
    return;
  }
  if (op.kind === "reload") {
    // IndexedDB runs the transactions on one object store in order, so the old page's
    // pending writes settle (commit or not) before the new page's load reads the store.
    for (let c = w.store.pendingLate()[0]; c !== undefined; ) {
      w.store.finishLate(c.id);
      await tick();
      c = w.store.pendingLate()[0];
    }
    await settle26(w);
    attach26(w);
  }

  const mark = w.store.log.length;
  w.next = {
    load: op.kind === "reload" ? [op.load] : [],
    save:
      op.kind === "create" || op.kind === "join" || op.kind === "mode"
        ? [op.save]
        : [],
    remove:
      op.kind === "create" || op.kind === "join" || op.kind === "leave"
        ? [op.remove]
        : [],
  };
  const p = beginOp26(w, op);
  let done = false;
  p.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  // Let the operation reach its first record call, then finish late calls inside it.
  for (let i = 0; i < 200 && !done; i++) {
    if (w.store.log.slice(mark).some((e) => e.op !== "askPersist")) break;
    await tick();
  }
  for (const pick of op.during) {
    finishPick(w, pick);
    await tick();
  }
  await drive26(w, p);
  w.next = noScript();

  // Track the divergence that only a reconcile read can end (see `divergedAt`).
  if (op.kind === "mode") return;
  const primary =
    op.kind === "reload" ? "load" : op.kind === "leave" ? "remove" : "save";
  const call = w.store.log
    .slice(mark)
    .find((e) => e.op === primary && e.phase === "start");
  if (call === undefined) return;
  const res = resultOf(w, call);
  // A save, delete or load that succeeded in time leaves shown and record equal. A failed
  // delete changes neither. A late call reconciles once it completes.
  // A new service holds nothing of the old one's memory, and a late start load reconciles.
  if (op.kind === "reload") {
    w.divergedAt =
      res === "fail" && w.store.record() !== null ? w.store.log.length : -1;
  } else if (res === "ok") {
    w.divergedAt = -1;
  } else if (res === "fail" && op.kind !== "leave") {
    w.divergedAt = w.store.log.length;
  }
}

/** Finishes every late call left, oldest first, each followed by its reconcile. */
async function finishAll26(w: World26): Promise<void> {
  for (let c = w.store.pendingLate()[0]; c !== undefined; ) {
    w.store.finishLate(c.id);
    await settle26(w);
    c = w.store.pendingLate()[0];
  }
  await settle26(w);
  expect(w.timer.pending()).toBe(0); // the timer has passed every limit
}

/** Log indexes of the reconcile loads: every load start except each service's first. */
function reconcileLoads(w: World26): number[] {
  const log = w.store.log;
  const startLoads = new Set<number>();
  for (const from of w.attachedAt) {
    const i = log.findIndex(
      (e, j) => j >= from && e.op === "load" && e.phase === "start",
    );
    if (i >= 0) startLoads.add(i);
  }
  const out: number[] = [];
  log.forEach((e, i) => {
    if (e.op === "load" && e.phase === "start" && !startLoads.has(i))
      out.push(i);
  });
  return out;
}

const tagCache = new WeakMap<CryptoKey, Promise<string>>();

function cachedTag(k: CryptoKey): Promise<string> {
  let t = tagCache.get(k);
  if (t === undefined) {
    t = tagOf(k);
    tagCache.set(k, t);
  }
  return t;
}

/** `changed` of the design on two captured groups, comparing key bytes by their tag. */
async function shownChanged(
  a: ActiveGroupRef | null,
  b: ActiveGroupRef | null,
): Promise<boolean> {
  if (a === null || b === null) return a !== b;
  if (a.locked !== b.locked || !sameBytes(a.nameBytes, b.nameBytes))
    return true;
  return (await cachedTag(a.key)) !== (await cachedTag(b.key));
}

function isCorrected(e: Event26 | undefined): boolean {
  return (
    e?.kind === "slip" &&
    e.slip.kind === "system" &&
    e.slip.noticeKey === "key-store-corrected"
  );
}

function knownOf(rec: GroupRecord): Known {
  return {
    key: rec.key,
    nameBytes: rec.nameBytes,
    name: groupNameText(rec.nameBytes),
    locked: rec.locked,
    persisted: true,
  };
}

/** (a) to (e) of Property 26, once every late call has completed and the model settled. */
async function check26(w: World26): Promise<void> {
  const log = w.store.log;
  const recon = reconcileLoads(w);
  const reconSet = new Set(recon);

  // (a) The shown group, the Mode_Switch, the Send_Mode and the hint equal the record, or
  // no group and Open with no record. A divergence the design keeps on purpose (14.6, 14.7)
  // stands until a reconcile reads the record after it; then only a persisted group is
  // checked against the record.
  const rec = w.store.record();
  const lastRead = recon[recon.length - 1] ?? -1;
  if (w.divergedAt < 0 || lastRead >= w.divergedAt) {
    await expectShown(w, rec === null ? null : knownOf(rec));
    expect(w.hint).toBe(rec === null ? null : groupNameText(rec.nameBytes));
  } else if (w.r.last().group?.persisted === true) {
    expect(rec).not.toBeNull();
    if (rec !== null) await expectShown(w, knownOf(rec));
  }

  // Each reconcile load drew `ok` and ended at once.
  for (const s of recon) {
    const e = log[s];
    expect(e?.outcome).toBe("ok");
    expect(log[s + 1]).toMatchObject({ id: e?.id, phase: "end" });
  }

  // (d) No record call was open when a reconcile load started. A call stops being open at
  // its end, or for the service when the guard's timer fired (it cannot be cancelled).
  const endAt = new Map<number, number>();
  log.forEach((e, i) => {
    if (e.phase === "end") endAt.set(e.id, i);
  });
  for (const s of recon) {
    for (let i = 0; i < s; i++) {
      const a = log[i];
      if (a === undefined || a.phase !== "start" || a.op === "askPersist")
        continue;
      const ended = (endAt.get(a.id) ?? Number.POSITIVE_INFINITY) < s;
      const timedOut =
        (w.timedOutAt.get(a.id) ?? Number.POSITIVE_INFINITY) <= s;
      expect(
        ended || timedOut,
        `${a.op} call ${a.id} open at reconcile load ${log[s]?.id}`,
      ).toBe(true);
    }
  }

  /** Index of the latest record-call start before log length `at`. */
  const lastStart = (at: number): number => {
    for (let i = at - 1; i >= 0; i--) {
      const e = log[i];
      if (e !== undefined && e.phase === "start" && e.op !== "askPersist")
        return i;
    }
    return -1;
  };

  for (const r of w.recorders) {
    // (b) A reconcile applies as hint, [close-if], view, [slip], with no await between, and
    // is the only hint while its load is the latest record call. Its slip is printed iff
    // the view changed the shown group, at most one per reconcile.
    const applied = new Set<number>();
    let attributed = 0;
    let prev: ActiveGroupRef | null = null;
    for (let i = 0; i < r.events.length; i++) {
      const e = r.events[i];
      if (e === undefined) continue;
      if (e.kind === "view") prev = e.shown;
      if (e.kind !== "hint") continue;
      const s = lastStart(e.at);
      if (!reconSet.has(s)) continue;
      expect(applied.has(s), `two applies for reconcile load at ${s}`).toBe(
        false,
      );
      applied.add(s);
      let j = i + 1;
      if (r.events[j]?.kind === "close-if") j++;
      const v = r.events[j];
      expect(v?.kind).toBe("view");
      if (v?.kind !== "view") continue;
      const corrected = isCorrected(r.events[j + 1]);
      expect(corrected).toBe(await shownChanged(prev, v.shown));
      if (corrected) attributed++;
    }
    expect(r.events.filter(isCorrected).length).toBe(attributed);

    // (b) No haptic for a reconcile: every vibrate follows a `joined` slip (Requirement 16).
    // The slip is a System_Slip, which the reducer's hold rule never lets set connectUntil;
    // GroupEffects has no other path to it.
    r.events.forEach((e, i) => {
      if (e.kind !== "vibrate") return;
      const before = r.events[i - 1];
      expect(
        before?.kind === "slip" &&
          before.slip.kind === "system" &&
          before.slip.noticeKey === "joined",
      ).toBe(true);
    });

    // (c) No `left` slip while the store held a record.
    expect(r.leftWithRecord).toBe(0);

    // (e) No send: the run plays no Key_Screech, so any send would be a reconcile's.
    // GroupEffects has no draft call, so a reconcile cannot edit the draft.
    expect(r.events.some((e) => e.kind === "send")).toBe(false);
  }
}

// --- Property 26 -------------------------------------------------------------------

describe("late store results", () => {
  /**
   * Feature: crypto, Property 26: Late store results reconcile to the record
   *
   * Sequences of create, join, leave, Mode_Switch moves, reload (a new service on the
   * same fake Key_Store, then `start`) and "complete a late call", with each record call
   * of an operation drawn from ok, fail, late-commit and late-no-commit. Late calls are
   * completed between operations (several in a row, while a reconcile runs) and inside
   * them. Reconcile loads are `ok`.
   *
   * **Validates: Requirements 14.12, 14.17, 14.18, 14.19, 14.20, 14.21, 14.23, 14.24, 14.25, 23.22**
   */
  it("late store results reconcile to the record", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(recordArb, { nil: null }),
        fc.option(nameArb, { nil: null }),
        outcome26Arb,
        fc.array(op26Arb, { minLength: 1, maxLength: 25 }),
        async (record, hint, firstLoad, ops) => {
          const w = makeWorld26(record, hint);
          await runOp26(w, { kind: "reload", load: firstLoad, during: [] });
          for (const op of ops) await runOp26(w, op);
          await finishAll26(w);
          await check26(w);
        },
      ),
      PARAMS,
    );
  }, 240_000);
});

// --- Property 19 harness ---------------------------------------------------------
// Built on the controller (fake transport, FakeKeyStore, manual clock), because a send and a
// received Sealed_Frame only exist there.

const GROUP_19 = "Ridge";
const RAW_19 = new Uint8Array(16).fill(9);
const NAME_BYTES_19 = enc.encode(GROUP_19);
const LIMIT_LOCKED = 112;
const LIMIT_OPEN = 128;

const sleep19 = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitFor19(cond: () => boolean): Promise<void> {
  for (let i = 0; !cond(); i++) {
    if (i > 3000) throw new Error("condition never held");
    await sleep19(1);
  }
}

function manualClock19(): Clock & { advance(ms: number): void } {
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

type Start19 = "locked" | "open" | "none" | "memory";
type Save19 = "ok" | "fail" | "hang";

type Op19 =
  | {
      readonly kind: "mode";
      readonly locked: boolean;
      readonly save: Save19;
      /** While a hung write is pending: a refused move and a send at the old position. */
      readonly pending: boolean;
    }
  | {
      readonly kind: "send";
      readonly text: string;
      /** Switch moves tried while the send is in flight. */
      readonly moves: readonly boolean[];
      readonly rx: boolean;
    }
  | { readonly kind: "recv"; readonly sealed: boolean; readonly n: number }
  | { readonly kind: "draft"; readonly text: string }
  | { readonly kind: "reload" };

const text19Arb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constant(""), weight: 1 },
  {
    arbitrary: fc
      .tuple(fc.constantFrom("a", "é"), fc.integer({ min: 1, max: 70 }))
      .map(([u, n]) => u.repeat(n)),
    weight: 6,
  },
  // Right around the two limits (112 locked, 128 open), in bytes.
  {
    arbitrary: fc
      .tuple(
        fc.constantFrom(LIMIT_LOCKED, LIMIT_OPEN),
        fc.integer({ min: -1, max: 1 }),
      )
      .map(([lim, d]) => "a".repeat(lim + d)),
    weight: 3,
  },
);

const op19Arb: fc.Arbitrary<Op19> = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant("mode" as const),
      locked: fc.boolean(),
      save: fc.constantFrom<Save19>("ok", "ok", "fail", "hang"),
      pending: fc.boolean(),
    }),
    weight: 5,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("send" as const),
      text: text19Arb,
      moves: fc.array(fc.boolean(), { minLength: 0, maxLength: 3 }),
      rx: fc.boolean(),
    }),
    weight: 5,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("recv" as const),
      sealed: fc.boolean(),
      n: fc.nat(9999),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("draft" as const),
      text: text19Arb,
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ kind: "reload" as const }), weight: 1 },
);

interface World19 {
  readonly store: FakeKeyStore;
  readonly storage: {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
  };
  c: ReturnType<typeof createController>;
  fake: ReturnType<typeof createFakeTransport>;
  clock: ReturnType<typeof manualClock19>;
  /** Every wire handed to the transport, since the last boot. */
  sends: Uint8Array[];
  /** The test's picture of the Active_Group. */
  group: { persisted: boolean; locked: boolean } | null;
}

/** A new controller on the world's store and storage, powered on (an app reload). */
async function boot19(w: World19): Promise<void> {
  const fake = createFakeTransport({ startDelayMs: 0 });
  const sends: Uint8Array[] = [];
  const send = fake.send.bind(fake);
  fake.send = (wire) => {
    sends.push(wire.slice());
    return send(wire);
  };
  const clock = manualClock19();
  w.fake = fake;
  w.sends = sends;
  w.clock = clock;
  w.c = createController({
    transport: fake,
    storage: w.storage,
    clock,
    vibrate: null,
    keyStore: w.store,
  });
  await w.c.groupSettled();
  w.c.powerTap();
  await sleep19(25);
  clock.advance(600);
  await sleep19(1);
}

function openFrame19(text: string): Frame {
  const built = buildWire(text);
  if (!built.ok) throw new Error("build");
  const decoded = decodeFrame(built.value.wire);
  if (!decoded.ok) throw new Error("decode");
  const f = decoded.value;
  return { ...f, header: { ...f.header, hop: 0, ttl: 3, type: 0 } };
}

async function sealedFrame19(text: string): Promise<Frame> {
  const k = await importGroupKey(RAW_19.slice());
  if (!k.ok) throw new Error("import");
  const built = await buildSealedWire(text, k.value, []);
  if (!built.ok) throw new Error("seal");
  const d = decodeFrame(built.value.wire);
  if (!d.ok) throw new Error("decode");
  return d.value;
}

async function makeWorld19(start: Start19): Promise<World19> {
  const record: GroupRecord | null =
    start === "locked" || start === "open"
      ? {
          key: RAW_19.slice(),
          nameBytes: NAME_BYTES_19.slice(),
          locked: start === "locked",
        }
      : null;
  const data = new Map<string, string>([
    [
      "dialtone.v1.flags",
      JSON.stringify({
        onboarded: true,
        micWasGranted: false,
        firstPowerShown: true,
      }),
    ],
  ]);
  const w = {
    store: createFakeKeyStore({ record }),
    storage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    },
    group: record === null ? null : { persisted: true, locked: record.locked },
  } as Omit<World19, "c" | "fake" | "clock" | "sends"> as World19;
  await boot19(w);
  if (start === "memory") {
    // Joined from a heard offer with the save failing: Locked, held in memory only.
    w.store.script("save", "fail");
    const body = keyOfferBody(RAW_19.slice(), NAME_BYTES_19.slice());
    if (!body.ok) throw new Error("offer body");
    const base = openFrame19("offer");
    w.fake.injectFrame(
      { header: { ...base.header, type: 4 }, body: body.value },
      false,
    );
    await waitFor19(() => w.c.getState().group.offer?.checkWords != null);
    w.c.joinGroup();
    await w.c.groupSettled();
    await waitFor19(() => w.c.getState().group.group !== null);
    w.group = { persisted: false, locked: true };
  }
  return w;
}

function shownLocked(w: World19): boolean | null {
  return w.c.getState().group.group?.locked ?? null;
}

/** What the view, the draft limit, the airtime and the store must show after any operation. */
function check19(w: World19): void {
  const s = w.c.getState();
  const v = s.group;
  const g = w.group;
  expect(v.load).toBe("done");
  expect(v.txBusy).toBe(false);
  expect(v.switchPending).toBe(false);
  if (g === null) {
    expect(v.group).toBeNull();
  } else {
    expect(v.group?.locked).toBe(g.locked);
    expect(v.group?.persisted).toBe(g.persisted);
  }
  const mode = sendModeOf(v);
  expect(mode).toBe(g?.locked === true ? "locked" : "open");
  // The draft follows the Send_Mode: limit 112 Locked, 128 Open.
  const d = draftView(s.draft, mode);
  expect(d.limit).toBe(mode === "locked" ? LIMIT_LOCKED : LIMIT_OPEN);
  expect(d.status === "too-long").toBe(d.bytes > d.limit);
  expect(transmitState(s)).toBe(d.status === "ok" ? "default" : "disabled");
  if (d.wireLength !== null) {
    const ms = w.fake.airtimeMs(d.wireLength);
    if (ms !== null) expect(s.airtimeByWire[d.wireLength]).toBe(ms);
  }
  // The store holds the persisted group with the shown position and the same bytes.
  const rec = w.store.record();
  if (g?.persisted === true) {
    expect(rec).not.toBeNull();
    expect(rec?.locked).toBe(g.locked);
    expect(sameBytes(rec?.key ?? new Uint8Array(), RAW_19)).toBe(true);
    expect(sameBytes(rec?.nameBytes ?? new Uint8Array(), NAME_BYTES_19)).toBe(
      true,
    );
  } else {
    expect(rec).toBeNull();
  }
}

/** One sealed or open frame heard; checks what its slip shows. */
async function recv19(w: World19, sealed: boolean, n: number): Promise<void> {
  const text = `rx${n}`;
  const before = w.c.getState().tape.length;
  const frame = sealed ? await sealedFrame19(text) : openFrame19(text);
  w.fake.injectFrame(frame, false);
  await waitFor19(() => w.c.getState().tape.length > before);
  const slip = w.c.getState().tape[before];
  if (slip === undefined) throw new Error("no slip");
  if (!sealed) {
    // An open frame is never shown as Locked, whatever the switch says.
    expect(slip).toMatchObject({ kind: "heard", text });
  } else if (w.group === null) {
    expect(slip.kind).toBe("locked-no-key");
  } else {
    // Opens in either position (Requirement 10.14).
    expect(slip).toMatchObject({ kind: "locked", text, group: GROUP_19 });
  }
}

/** Switch moves while a send, a pass-on or a screech holds `txBusy`: all refused. */
async function refusedMoves19(
  w: World19,
  moves: readonly boolean[],
): Promise<void> {
  const at = startsSince(w.store, 0, "save");
  const shown = shownLocked(w);
  const failed = w.c.getState().group.modeError;
  for (const m of moves) {
    w.c.setSendLocked(m);
    await tick();
    expect(startsSince(w.store, 0, "save")).toBe(at);
    expect(shownLocked(w)).toBe(shown);
    expect(w.c.getState().group.modeError).toBe(failed);
    expect(w.c.getState().group.switchPending).toBe(false);
  }
}

/** A Transmit tap with the draft `text`; checks the wire against the mode shown at the tap. */
async function send19(
  w: World19,
  text: string,
  moves: readonly boolean[],
  rx: boolean,
): Promise<void> {
  const c = w.c;
  c.setDraft(text);
  const s0 = c.getState();
  const mode = sendModeOf(s0.group);
  const lockedAtTap = mode === "locked";
  const d = draftView(text, mode);
  const sendsBefore = w.sends.length;
  const tapeBefore = s0.tape.length;
  const saves = startsSince(w.store, 0, "save");
  w.fake.holdSendsUntilReleased(true);
  c.transmit();
  if (d.status !== "ok") {
    await tick();
    expect(w.sends.length).toBe(sendsBefore);
    expect(c.getState().group.txBusy).toBe(false);
    expect(c.getState().draft).toBe(text);
    w.fake.holdSendsUntilReleased(false);
    return;
  }
  expect(c.getState().group.txBusy).toBe(true);
  // During the build: the switch is refused, a second tap is ignored.
  await refusedMoves19(w, moves);
  await waitFor19(() => w.sends.length === sendsBefore + 1);
  // On air: still refused.
  expect(c.getState().group.txBusy).toBe(true);
  await refusedMoves19(w, moves);
  c.transmit();
  await tick();
  expect(w.sends.length).toBe(sendsBefore + 1);
  if (rx) await recv19(w, true, 7);
  w.fake.holdSendsUntilReleased(false);
  await waitFor19(
    () => !c.getState().group.txBusy && w.sends.length === sendsBefore + 1,
  );
  expect(startsSince(w.store, 0, "save")).toBe(saves);

  const wire = w.sends[sendsBefore];
  const decoded = decodeFrame(wire ?? new Uint8Array());
  if (!decoded.ok) throw new Error("decode sent");
  expect(decoded.value.header.encrypted).toBe(lockedAtTap);
  const s = c.getState();
  expect(s.draft).toBe("");
  const sent = s.tape.slice(tapeBefore).filter((x) => x.kind === "sent");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ bytes: d.bytes });
  if (lockedAtTap) expect(sent[0]).toMatchObject({ group: GROUP_19 });
  else expect(sent[0]).not.toHaveProperty("group");
  // The in-flight moves changed nothing.
  expect(shownLocked(w)).toBe(w.group?.locked ?? null);
}

async function mode19(
  w: World19,
  op: Extract<Op19, { kind: "mode" }>,
): Promise<void> {
  const g = w.group;
  const writes = g?.persisted === true && g.locked !== op.locked;
  const saves = startsSince(w.store, 0, "save");
  if (writes) w.store.script("save", op.save);
  const noError = () => expect(w.c.getState().group.modeError).toBe(false);
  w.c.setSendLocked(op.locked);
  if (!writes) {
    // Same position, no group, or a memory-only group: no write; memory moves.
    await tick();
    await tick();
    expect(startsSince(w.store, 0, "save")).toBe(saves);
    noError();
    if (g !== null) g.locked = op.locked;
    return;
  }
  await waitFor19(() => startsSince(w.store, 0, "save") === saves + 1);
  if (op.save === "hang") {
    noError();
    expect(w.c.getState().group.switchPending).toBe(true);
    if (op.pending) {
      // Refused while the write is pending: no write, no failure text, position kept.
      w.c.setSendLocked(!op.locked);
      await tick();
      expect(startsSince(w.store, 0, "save")).toBe(saves + 1);
      noError();
      expect(shownLocked(w)).toBe(g?.locked);
      // A send now reads the position shown, the old one.
      const at = w.sends.length;
      w.c.setDraft("pending");
      w.c.transmit();
      await waitFor19(
        () => !w.c.getState().group.txBusy && w.sends.length === at + 1,
      );
      const sent = decodeFrame(w.sends[at] ?? new Uint8Array());
      if (!sent.ok) throw new Error("decode sent");
      expect(sent.value.header.encrypted).toBe(g?.locked);
      expect(w.c.getState().group.switchPending).toBe(true);
    }
    w.clock.advance(KEY_STORE_TIME_LIMIT_MS + 1);
  }
  await waitFor19(() => !w.c.getState().group.switchPending);
  // Exactly one write, with the same key and name bytes and the new position.
  expect(startsSince(w.store, 0, "save")).toBe(saves + 1);
  const call = w.store.log.filter(
    (e) => e.op === "save" && e.phase === "start",
  );
  const rec = call[call.length - 1]?.record;
  expect(rec?.locked).toBe(op.locked);
  expect(sameBytes(rec?.key ?? new Uint8Array(), RAW_19)).toBe(true);
  expect(sameBytes(rec?.nameBytes ?? new Uint8Array(), NAME_BYTES_19)).toBe(
    true,
  );
  if (op.save === "ok") {
    noError();
    if (g !== null) g.locked = op.locked;
  } else {
    // Failed or timed out: the old position stays and the failure text shows.
    expect(w.c.getState().group.modeError).toBe(true);
  }
}

async function step19(w: World19, op: Op19): Promise<void> {
  switch (op.kind) {
    case "mode":
      await mode19(w, op);
      break;
    case "send":
      await send19(w, op.text, op.moves, op.rx);
      break;
    case "recv":
      await recv19(w, op.sealed, op.n);
      break;
    case "draft":
      w.c.setDraft(op.text);
      break;
    case "reload": {
      w.c.flush();
      w.c.dispose();
      await boot19(w);
      // The position is the stored one; no record means no group, Open.
      const rec = w.store.record();
      w.group = rec === null ? null : { persisted: true, locked: rec.locked };
      break;
    }
  }
  check19(w);
}

describe("mode switch", () => {
  /**
   * Feature: crypto, Property 19: Mode switch
   *
   * Sequences of Mode_Switch moves (ok, failing or timed-out writes, refused moves while a
   * write is pending or a send is in flight), Transmit taps (Locked and Open, held on air
   * or not), sealed and open frames heard, draft changes and reloads, on the controller
   * with a fake transport and a fake Key_Store.
   *
   * **Validates: Requirements 8.17, 10.14, 11.12, 11.13, 11.14, 14.14, 14.15, 23.20**
   */
  it("the switch is read once per send, held while busy, and persisted or reverted", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Start19>("locked", "open", "none", "memory"),
        fc.array(op19Arb, { minLength: 1, maxLength: 8 }),
        async (start, ops) => {
          const w = await makeWorld19(start);
          try {
            check19(w);
            for (const op of ops) await step19(w, op);
          } finally {
            w.fake.holdSendsUntilReleased(false);
            w.c.dispose();
          }
        },
      ),
      PARAMS,
    );
  }, 300_000);
});
