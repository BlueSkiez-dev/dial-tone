import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { utf8ByteLength, validGroupNameBytes } from "../../protocol/index";
import {
  createStore,
  parseSaved,
  type SavedState,
  type StorageLike,
  serialize,
  storedSlip,
} from "./persist";
import { relayView } from "./relay-view";
import { SLIP_TEXT_MAX, type Slip, sanitizeText, TAPE_MAX } from "./tape";

const modeArb = fc.constantFrom("room", "call", "quiet" as const);
const idArb = fc.string({ minLength: 1, maxLength: 12 });
const atArb = fc.integer({ min: 0, max: 2_000_000_000_000 });
const textArb = fc
  .string({ maxLength: 80, unit: "grapheme" })
  .map((t) => sanitizeText(t));

const utf8 = new TextEncoder();
/** Valid_Group_Name strings, so the round trip keeps them (crypto 20.10). */
const groupHintArb = fc
  .string({ minLength: 1, maxLength: 8, unit: "grapheme" })
  .filter((v) => validGroupNameBytes(utf8.encode(v)));

const relayArb = fc.record({
  hop: fc.integer({ min: 0, max: 15 }),
  ttl: fc.integer({ min: 0, max: 15 }),
  multi: fc.boolean(),
  keyOffer: fc.boolean(),
});

const hopArb = fc.integer({ min: 0, max: 15 });
const placeArb = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true }).map((n) => n + 0),
  lon: fc.double({ min: -180, max: 180, noNaN: true }).map((n) => n + 0),
  accuracyM: fc.integer({ min: 0, max: 255 }),
});
const nearArb = fc.oneof(
  fc.constant({ kind: "here" as const }),
  fc.record({
    kind: fc.constant("away" as const),
    meters: fc.integer({ min: 0, max: 100000 }),
    bearing: fc.integer({ min: 0, max: 359 }),
  }),
);
const passedOnArb = fc.option(fc.constant(true as const), { nil: undefined });

const slipArb: fc.Arbitrary<Slip> = fc.oneof(
  fc
    .record({
      id: idArb,
      at: atArb,
      text: textArb,
      mode: modeArb,
      airtimeMs: fc.integer({ min: 0, max: 20000 }),
      group: fc.option(groupHintArb, { nil: undefined }),
    })
    .map(
      (r): Slip => ({
        kind: "sent",
        ...r,
        mode: r.mode as "room" | "call" | "quiet",
        bytes: utf8ByteLength(r.text),
      }),
    ),
  fc
    .record({
      id: idArb,
      at: atArb,
      text: textArb,
      hop: hopArb,
      group: groupHintArb,
      passedOn: passedOnArb,
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map(
      (r): Slip => ({
        kind: "locked",
        ...r,
        bytes: utf8ByteLength(r.text),
      }),
    ),
  fc
    .record({
      id: idArb,
      at: atArb,
      hop: hopArb,
      passedOn: passedOnArb,
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map((r): Slip => ({ kind: "locked-no-key", ...r })),
  fc
    .record({
      id: idArb,
      at: atArb,
      noticeKey: fc.constantFrom("joined", "left", "key-gone" as const),
      detail: fc.option(groupHintArb, { nil: undefined }),
      passedOn: passedOnArb,
    })
    .map((r): Slip => ({ kind: "system", ...r })),
  fc
    .record({
      id: idArb,
      at: atArb,
      text: textArb,
      hop: fc.integer({ min: 0, max: 15 }),
      passedOn: fc.option(fc.constant(true as const), { nil: undefined }),
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map(
      (r): Slip => ({
        kind: "heard",
        ...r,
        bytes: utf8ByteLength(r.text),
      }),
    ),
  fc
    .record({
      id: idArb,
      at: atArb,
      noticeKey: fc.constantFrom(
        "unsupported",
        "mic-again",
        "listening-open",
        "unreadable",
        "relay-failed",
        "key-offer",
        "key-offer-bad",
        "key-offer-same",
        "joined",
        "left",
        "key-not-saved",
        "key-may-be-cleared",
        "key-gone",
        "key-store-corrected" as const,
      ),
      passedOn: fc.option(fc.constant(true as const), { nil: undefined }),
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map((r): Slip => ({ kind: "system", ...r })),
  fc
    .record({ id: idArb, at: atArb })
    .map((r): Slip => ({ kind: "update-ready", ...r })),
  // A sent quick slip. Its `place` is memory only and must never be stored.
  fc
    .record({
      id: idArb,
      at: atArb,
      text: textArb,
      mode: modeArb,
      airtimeMs: fc.integer({ min: 0, max: 20000 }),
      group: fc.option(groupHintArb, { nil: undefined }),
      quick: fc.constantFrom("sos", "safe", "location" as const),
      place: fc.option(placeArb, { nil: undefined }),
    })
    .map(
      (r): Slip => ({
        kind: "sent",
        ...r,
        mode: r.mode as "room" | "call" | "quiet",
        bytes: utf8ByteLength(r.text),
      }),
    ),
  fc
    .record({
      kind: fc.constantFrom("sos", "safe" as const),
      id: idArb,
      at: atArb,
      text: textArb,
      hop: hopArb,
      group: fc.option(groupHintArb, { nil: undefined }),
      passedOn: passedOnArb,
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map((r): Slip => ({ ...r, bytes: utf8ByteLength(r.text) })),
  fc
    .record({
      id: idArb,
      at: atArb,
      text: textArb,
      hop: hopArb,
      group: fc.option(groupHintArb, { nil: undefined }),
      place: placeArb,
      near: fc.option(nearArb, { nil: undefined }),
      passedOn: passedOnArb,
      relay: fc.option(relayArb, { nil: undefined }),
    })
    .map(
      (r): Slip => ({
        kind: "location",
        ...r,
        bytes: utf8ByteLength(r.text),
      }),
    ),
);

const stateArb: fc.Arbitrary<SavedState> = fc.record({
  tape: fc.array(slipArb, { maxLength: TAPE_MAX }),
  draft: textArb,
  channel: modeArb.map((m) => m as "room" | "call" | "quiet"),
  flags: fc.record({
    onboarded: fc.boolean(),
    micWasGranted: fc.boolean(),
    firstPowerShown: fc.boolean(),
    groupHint: fc.option(groupHintArb, { nil: null }),
  }),
});

const timer = {
  set: () => 1,
  clear: () => {},
};

type RelaySlip = Extract<
  Slip,
  { kind: "heard" | "locked" | "locked-no-key" | "system" }
>;

function isRelaySlip(s: Slip | undefined): s is RelaySlip {
  return (
    s !== undefined &&
    (s.kind === "heard" ||
      s.kind === "locked" ||
      s.kind === "locked-no-key" ||
      s.kind === "system")
  );
}

const relaySlipArb: fc.Arbitrary<Slip> = slipArb.filter(isRelaySlip);

describe("Property 18: passedOn survives a save and load, relay data does not", () => {
  /** **Validates: Requirements 3.10, 3.11, 4.17** */
  it("keeps passedOn exactly when it was true, drops relay, and shows passed", () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.array(relaySlipArb, { maxLength: TAPE_MAX }),
        fc.boolean(),
        (base, tape, held) => {
          const loaded = parseSaved(serialize({ ...base, tape }));
          expect(loaded).not.toBeNull();
          const out = loaded?.tape ?? [];
          expect(out.length).toBe(tape.length);
          tape.forEach((orig, i) => {
            const got = out[i];
            if (!isRelaySlip(orig) || !isRelaySlip(got)) {
              throw new Error("unexpected slip kind");
            }
            expect(got.kind).toBe(orig.kind);
            expect(got.passedOn === true).toBe(orig.passedOn === true);
            expect("relay" in got).toBe(false);
            const relayable =
              got.kind === "heard" ||
              (got.kind === "system" && got.noticeKey === "unreadable");
            if (relayable) {
              // Passed on survives; anything else reloads with no action and
              // no reason line (4.6, 4.17).
              expect(relayView(got, { held, canSendNow: true }).kind).toBe(
                orig.passedOn === true ? "passed" : "none",
              );
            }
          });
        },
      ),
      { verbose: true },
    );
  });

  /** **Validates: Requirements 3.10, 4.17** */
  it("treats a stored passedOn that is not boolean true as absent without dropping the slip", () => {
    const badArb = fc.oneof(
      fc.string(),
      fc.integer(),
      fc.constant(false),
      fc.constant(null),
      fc.constant("true"),
      fc.constant(1),
    );
    fc.assert(
      fc.property(relaySlipArb, badArb, (slip, bad) => {
        const raw = JSON.stringify({
          v: 1,
          tape: [{ ...storedSlip(slip), passedOn: bad }],
        });
        const loaded = parseSaved(raw);
        expect(loaded?.tape.length).toBe(1);
        const got = loaded?.tape[0];
        expect(got).toBeDefined();
        expect(got !== undefined && "passedOn" in got).toBe(false);
      }),
      { verbose: true },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 24 generators: valid stored slips, then one hostile mutation each.

type Raw = Record<string, unknown>;

/** Notice keys a System slip may carry when stored (crypto design, persist.ts table). */
const STORED_NOTICE_KEYS: readonly string[] = [
  "unsupported",
  "mic-again",
  "listening-open",
  "unreadable",
  "relay-failed",
  "key-offer",
  "key-offer-bad",
  "key-offer-same",
  "joined",
  "left",
  "key-not-saved",
  "key-may-be-cleared",
  "key-gone",
  "key-store-corrected",
  "location-denied",
  "location-unavailable",
  "location-timeout",
  "location-unsupported",
  "location-invalid",
];
const DETAIL_NOTICE_KEYS: readonly string[] = ["joined", "left", "key-gone"];

/** Fields each kind needs; a wrong-typed value in any of them drops the slip. */
const REQUIRED: Record<Slip["kind"], readonly string[]> = {
  sent: ["kind", "id", "at", "text", "mode", "airtimeMs"],
  heard: ["kind", "id", "at", "text", "hop"],
  locked: ["kind", "id", "at", "text", "hop", "group"],
  "locked-no-key": ["kind", "id", "at", "hop"],
  sos: ["kind", "id", "at", "text", "hop"],
  safe: ["kind", "id", "at", "text", "hop"],
  location: ["kind", "id", "at", "text", "hop", "place"],
  system: ["kind", "id", "at", "noticeKey"],
  "update-ready": ["kind", "id", "at"],
};

/** The only fields a loaded slip of each kind may have. */
const ALLOWED: Record<Slip["kind"], readonly string[]> = {
  sent: [
    "kind",
    "id",
    "at",
    "text",
    "bytes",
    "mode",
    "airtimeMs",
    "group",
    "quick",
  ],
  heard: ["kind", "id", "at", "text", "bytes", "hop", "passedOn"],
  locked: ["kind", "id", "at", "text", "bytes", "hop", "group", "passedOn"],
  "locked-no-key": ["kind", "id", "at", "hop", "passedOn"],
  sos: ["kind", "id", "at", "text", "bytes", "hop", "group", "passedOn"],
  safe: ["kind", "id", "at", "text", "bytes", "hop", "group", "passedOn"],
  location: [
    "kind",
    "id",
    "at",
    "text",
    "bytes",
    "hop",
    "group",
    "passedOn",
    "place",
  ],
  system: ["kind", "id", "at", "noticeKey", "detail", "passedOn"],
  "update-ready": ["kind", "id", "at"],
};

/** Key-like bytes: plain arrays of byte values, often exactly 16 long. */
const keyBytesArb: fc.Arbitrary<number[]> = fc.oneof(
  fc.uint8Array({ minLength: 16, maxLength: 16 }).map((a) => Array.from(a)),
  fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 32 }),
);

const alnumArb = fc.constantFrom(
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
);
const loneSurrogateArb = fc.constantFrom(
  "\uD800",
  "\uDBFF",
  "\uDC00",
  "\uDFFF",
);

/** Values that are never a Valid_Group_Name, so a hint or group made of one is rejected. */
const invalidNameArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(""),
  groupHintArb.map((h) => ` ${h}`),
  groupHintArb.map((h) => `${h}\t`),
  fc
    .tuple(groupHintArb, loneSurrogateArb, groupHintArb)
    .map(([a, s, b]) => a + s + b),
  fc.tuple(loneSurrogateArb, groupHintArb).map(([s, a]) => s + a),
  fc.tuple(groupHintArb, loneSurrogateArb).map(([a, s]) => a + s),
  fc.string({ unit: alnumArb, minLength: 33, maxLength: 60 }),
  fc.integer({ min: 17, max: 30 }).map((n) => "é".repeat(n)),
  fc
    .tuple(groupHintArb, fc.integer({ min: 0, max: 0x1f }))
    .map(([a, c]) => `${a}${String.fromCharCode(c)}x`),
  fc.constant("a\u007fb"),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.constant({}),
  keyBytesArb,
);

/** Scalars or objects that are the wrong type for every required field. */
const wrongTypeArb: fc.Arbitrary<unknown> = fc.constantFrom(
  null,
  true,
  false,
  {},
  { v: 1 },
);

const badHopArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer({ min: -1000, max: -1 }),
  fc.integer({ min: 16, max: 1000 }),
  fc
    .double({ min: 0.01, max: 14.99, noNaN: true })
    .filter((d) => !Number.isInteger(d)),
  fc.constant("3"),
  fc.constant(null),
  fc.boolean(),
);

const badPassedOnArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ maxLength: 6 }),
  fc.integer(),
  fc.constant(false),
  fc.constant(null),
  fc.constant("true"),
  fc.constant({}),
);

const unknownNoticeKeyArb: fc.Arbitrary<string> = fc
  .oneof(
    fc.string({ maxLength: 20 }),
    fc.constantFrom("KEY-GONE", "key_gone", "joined ", "group-key", ""),
  )
  .filter((k) => !STORED_NOTICE_KEYS.includes(k));

const fieldNameArb = fc.constantFrom(
  "id",
  "at",
  "kind",
  "text",
  "bytes",
  "hop",
  "group",
  "detail",
  "noticeKey",
  "mode",
  "airtimeMs",
  "passedOn",
  "relay",
  "key",
);

type Mutation =
  | { readonly t: "none" }
  | { readonly t: "array"; readonly field: string; readonly value: unknown[] }
  | { readonly t: "bad-name"; readonly value: unknown }
  | {
      readonly t: "extra";
      readonly key: string;
      readonly secret: { readonly k: number[] };
      readonly relay: unknown;
      readonly text: string;
      readonly group: string;
      readonly detail: string;
    }
  | { readonly t: "passed-on"; readonly value: unknown }
  | { readonly t: "notice-key"; readonly value: string }
  | { readonly t: "hop"; readonly value: unknown }
  | {
      readonly t: "wrong-type";
      readonly pick: number;
      readonly value: unknown;
    };

const mutationArb: fc.Arbitrary<Mutation> = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ t: "none" as const }) },
  fc.record({
    t: fc.constant("array" as const),
    field: fieldNameArb,
    value: fc.oneof(keyBytesArb, fc.array(fc.string(), { maxLength: 3 })),
  }),
  fc.record({ t: fc.constant("bad-name" as const), value: invalidNameArb }),
  fc.record({
    t: fc.constant("extra" as const),
    key: fc.base64String({ minLength: 4, maxLength: 24 }),
    secret: fc.record({ k: keyBytesArb }),
    relay: relayArb,
    text: textArb,
    group: groupHintArb,
    detail: groupHintArb,
  }),
  fc.record({ t: fc.constant("passed-on" as const), value: badPassedOnArb }),
  fc.record({
    t: fc.constant("notice-key" as const),
    value: unknownNoticeKeyArb,
  }),
  fc.record({ t: fc.constant("hop" as const), value: badHopArb }),
  fc.record({
    t: fc.constant("wrong-type" as const),
    pick: fc.nat(),
    value: wrongTypeArb,
  }),
);

function without(o: Raw, field: string): Raw {
  const { [field]: _gone, ...rest } = o;
  return rest;
}

/**
 * Applies one mutation to a stored (JSON-clean) valid slip. Returns the raw
 * JSON object to store and the slip the load table says must come back, or
 * null when the table says the slip is dropped.
 */
function mutate(
  base: Raw,
  m: Mutation,
): { raw: unknown; expected: Raw | null } {
  const kind = base.kind as Slip["kind"];
  const takesDetail =
    kind === "system" && DETAIL_NOTICE_KEYS.includes(base.noticeKey as string);
  switch (m.t) {
    case "none":
      return { raw: base, expected: base };
    case "array":
      // crypto 20.13: any array-valued field drops the slip.
      return { raw: { ...base, [m.field]: m.value }, expected: null };
    case "bad-name": {
      const dropsOnArray = Array.isArray(m.value);
      if (kind === "system") {
        return {
          raw: { ...base, detail: m.value },
          expected: dropsOnArray || takesDetail ? null : base,
        };
      }
      const reads =
        kind === "sent" ||
        kind === "locked" ||
        kind === "sos" ||
        kind === "safe" ||
        kind === "location";
      return {
        raw: { ...base, group: m.value },
        expected: dropsOnArray || reads ? null : base,
      };
    }
    case "extra": {
      const raw: Raw = {
        ...base,
        key: m.key,
        secret: m.secret,
        relay: m.relay,
      };
      if (kind === "locked-no-key" || kind === "update-ready") {
        raw.text = m.text;
        raw.bytes = utf8ByteLength(m.text);
        raw.group = m.group;
      }
      if (kind === "system" && !takesDetail) raw.detail = m.detail;
      return { raw, expected: base };
    }
    case "passed-on":
      return {
        raw: { ...base, passedOn: m.value },
        expected: without(base, "passedOn"),
      };
    case "notice-key":
      return {
        raw: { ...base, noticeKey: m.value },
        expected: kind === "system" ? null : base,
      };
    case "hop": {
      const reads =
        kind === "heard" ||
        kind === "locked" ||
        kind === "locked-no-key" ||
        kind === "sos" ||
        kind === "safe" ||
        kind === "location";
      return { raw: { ...base, hop: m.value }, expected: reads ? null : base };
    }
    case "wrong-type": {
      const fields = REQUIRED[kind];
      const field = fields[m.pick % fields.length] ?? "id";
      return { raw: { ...base, [field]: m.value }, expected: null };
    }
  }
}

/** Items that are not slip objects at all. */
const junkArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer(),
  fc.string({ maxLength: 10 }),
  fc.constant(null),
  keyBytesArb,
);

const storedItemArb: fc.Arbitrary<{ raw: unknown; expected: Raw | null }> =
  fc.oneof(
    {
      weight: 9,
      arbitrary: fc.tuple(slipArb, mutationArb).map(([s, m]) => {
        const base = JSON.parse(JSON.stringify(storedSlip(s))) as Raw;
        return mutate(base, m);
      }),
    },
    {
      weight: 1,
      arbitrary: junkArb.map((raw) => ({ raw, expected: null })),
    },
  );

/** A stored Group_Hint and what it must load as ("any" means null or itself). */
const storedHintArb: fc.Arbitrary<{
  hint: unknown;
  expect: string | null | "any";
}> = fc.oneof(
  groupHintArb.map((h) => ({ hint: h, expect: h })),
  invalidNameArb.map((h) => ({ hint: h, expect: null })),
  fc.constant({ hint: undefined, expect: null }),
  fc
    .string({ unit: "binary", maxLength: 40 })
    .map((h) => ({ hint: h, expect: "any" as const })),
);

const storedFlagArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.boolean(),
  fc.constant("true"),
  fc.integer({ min: 0, max: 1 }),
  fc.constant(null),
);

function memoryStorage(items: Record<string, string>): StorageLike {
  const map = new Map(Object.entries(items));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function hasArrayDeep(v: unknown): boolean {
  if (Array.isArray(v)) return true;
  if (typeof v === "object" && v !== null) {
    return Object.values(v).some(hasArrayDeep);
  }
  return false;
}

describe("Property 24: Stored group slips and hint load safely", () => {
  /**
   * Feature: crypto, Property 24: Stored group slips and hint load safely.
   * **Validates: Requirements 20.9, 20.10, 20.13**
   */
  it("loads exactly the slips and hint the load table allows, and never throws", () => {
    fc.assert(
      fc.property(
        fc.array(storedItemArb, { maxLength: TAPE_MAX }),
        storedHintArb,
        storedFlagArb,
        storedFlagArb,
        storedFlagArb,
        fc.option(keyBytesArb, { nil: undefined }),
        (items, hint, onboarded, micWasGranted, firstPowerShown, flagKey) => {
          const rawFlags: Raw = {
            onboarded,
            micWasGranted,
            firstPowerShown,
            groupHint: hint.hint,
            ...(flagKey !== undefined ? { key: flagKey } : {}),
          };
          const store = createStore(
            memoryStorage({
              "dialtone.v1.tape": JSON.stringify(items.map((i) => i.raw)),
              "dialtone.v1.flags": JSON.stringify(rawFlags),
            }),
            { timer, enabled: true },
          );
          // A throw here fails the property: loading must never throw.
          const state = store.load();
          expect(state).not.toBeNull();
          if (state === null) return;

          // A slip is kept exactly when the table's rules hold.
          const expected = items.flatMap((i) =>
            i.expected === null ? [] : [i.expected],
          );
          expect(state.tape).toEqual(expected);

          for (const slip of state.tape) {
            const fields = Object.keys(slip);
            const allowed = ALLOWED[slip.kind];
            expect(fields.every((f) => allowed.includes(f))).toBe(true);
            expect("relay" in slip).toBe(false);
            expect(hasArrayDeep(slip)).toBe(false);
            if ("passedOn" in slip) expect(slip.passedOn).toBe(true);
            if (slip.kind === "locked-no-key") {
              expect("text" in slip).toBe(false);
              expect("bytes" in slip).toBe(false);
              expect("group" in slip).toBe(false);
            }
            if (slip.kind === "locked") {
              expect(slip.bytes).toBe(utf8ByteLength(slip.text));
              expect(validGroupNameBytes(utf8.encode(slip.group))).toBe(true);
            }
            if (slip.kind === "system" && "detail" in slip) {
              expect(DETAIL_NOTICE_KEYS.includes(slip.noticeKey)).toBe(true);
            }
          }

          // The hint loads as itself when valid, otherwise null; the other
          // flags are read the same way whatever the hint holds.
          const gotHint = state.flags.groupHint;
          if (hint.expect === "any") {
            expect(gotHint === null || gotHint === hint.hint).toBe(true);
          } else {
            expect(gotHint).toBe(hint.expect);
          }
          expect(state.flags).toEqual({
            onboarded: onboarded === true,
            micWasGranted: micWasGranted === true,
            firstPowerShown: firstPowerShown === true,
            groupHint: gotHint,
          });
          expect(hasArrayDeep(state.flags)).toBe(false);

          // What loaded survives another serialize-then-load unchanged.
          expect(parseSaved(serialize(state))).toEqual(state);
        },
      ),
      { verbose: true },
    );
  });
});

describe("Property 8: Persistence", () => {
  /** **Validates: Requirements 16.1, 16.2, 16.3** */
  it("parseSaved(serialize(s)) equals the stored shape of s", () => {
    fc.assert(
      fc.property(stateArb, (s) => {
        expect(parseSaved(serialize(s))).toEqual({
          ...s,
          tape: s.tape.map(storedSlip),
        });
      }),
    );
  });

  it("never throws on arbitrary strings and stays within the caps", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (raw) => {
        const s = parseSaved(raw);
        if (s !== null) {
          expect(s.tape.length).toBeLessThanOrEqual(TAPE_MAX);
          expect(Array.from(s.draft).length).toBeLessThanOrEqual(SLIP_TEXT_MAX);
        }
      }),
    );
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const s = parseSaved(JSON.stringify({ v: 1, tape: v, draft: v }));
        expect(s === null || s.tape.length <= TAPE_MAX).toBe(true);
      }),
    );
  });

  it("with persistence off, tape and draft are never written", () => {
    fc.assert(
      fc.property(stateArb, (s) => {
        const keys: string[] = [];
        const storage: StorageLike = {
          getItem: () => null,
          setItem: (k) => {
            keys.push(k);
          },
        };
        const store = createStore(storage, { timer, enabled: false });
        store.save(s);
        store.flush();
        expect(keys.some((k) => /tape|draft/.test(k))).toBe(false);
        expect(keys.some((k) => k.endsWith("flags"))).toBe(true);
      }),
    );
  });

  it("a throwing storage never throws out of the store", () => {
    fc.assert(
      fc.property(stateArb, fc.boolean(), (s, enabled) => {
        const storage: StorageLike = {
          getItem: () => {
            throw new Error("x");
          },
          setItem: () => {
            throw new Error("x");
          },
        };
        const store = createStore(storage, { timer, enabled });
        expect(() => {
          store.load();
          store.save(s);
          store.flush();
          store.load();
        }).not.toThrow();
      }),
    );
  });
});
