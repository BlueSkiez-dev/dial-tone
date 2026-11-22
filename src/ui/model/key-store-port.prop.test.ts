import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GROUP_KEY_LEN, GROUP_NAME_MAX } from "../../protocol/index";
import { validateRecord } from "./key-store-port";

const PARAMS = { numRuns: 500, verbose: true } as const;

const enc = new TextEncoder();

/** A generated field value, tagged with whether Requirement 14.9 accepts it. */
interface Tagged {
  readonly value: unknown;
  readonly ok: boolean;
}

const ABSENT = Symbol("absent");

/** Valid_Group_Names: 1 to GROUP_NAME_MAX bytes, no control character, no space at either end. */
const validNameArb: fc.Arbitrary<Tagged> = fc
  .tuple(
    fc.constantFrom("A", "z", "7", "é", "Ω", "中", "🙂", "-"),
    fc.array(fc.constantFrom("a", "B", " ", "ß", "ü", "日", "🔥", "."), {
      maxLength: 8,
    }),
    fc.option(fc.constantFrom("Q", "4", "ñ", "語", "🌊", "!"), {
      nil: "",
    }),
  )
  // trimEnd: with no last character, a middle ending in a space must not end the name.
  .map(([a, mid, z]) => enc.encode((a + mid.join("")).trimEnd() + z))
  .filter((b) => b.length <= GROUP_NAME_MAX)
  .map((value) => ({ value, ok: true }));

/** Name values that are not a Valid_Group_Name, or not bytes at all. */
const badNameArb: fc.Arbitrary<Tagged> = fc
  .oneof(
    fc.constant<unknown>(new Uint8Array(0)),
    fc
      .integer({ min: GROUP_NAME_MAX + 1, max: GROUP_NAME_MAX + 8 })
      .map((n) => new Uint8Array(n).fill(0x41)),
    fc
      .constantFrom(" lead", "trail ", "\u00a0nbsp", "ctl\u0007x", "del\u007f")
      .map((s) => enc.encode(s)),
    fc.constant(Uint8Array.of(0x41, 0xff, 0x42)), // not UTF-8
    fc.constant(Uint8Array.of(0xed, 0xa0, 0x80)), // encoded surrogate
    fc.constantFrom<unknown>("Shelter", [0x53, 0x68], null, 7),
  )
  .map((value) => ({ value, ok: false }));

const validKeyArb: fc.Arbitrary<Tagged> = fc
  .uint8Array({ minLength: GROUP_KEY_LEN, maxLength: GROUP_KEY_LEN })
  .map((value) => ({ value, ok: true }));

/** Key values that are not exactly GROUP_KEY_LEN raw bytes. */
const badKeyArb: fc.Arbitrary<Tagged> = fc
  .oneof(
    fc
      .integer({ min: 0, max: 40 })
      .filter((n) => n !== GROUP_KEY_LEN)
      .map((n): unknown => new Uint8Array(n)),
    fc.array(fc.integer({ min: 0, max: 255 }), {
      minLength: GROUP_KEY_LEN,
      maxLength: GROUP_KEY_LEN,
    }),
    fc.constant(new ArrayBuffer(GROUP_KEY_LEN)),
    fc.constant(new Uint16Array(GROUP_KEY_LEN)),
    fc.constantFrom<unknown>("0123456789abcdef", null, 16),
  )
  .map((value) => ({ value, ok: false }));

const absentArb: fc.Arbitrary<Tagged> = fc.constant({
  value: ABSENT,
  ok: false,
});

const lockedArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.boolean(),
  fc.constant(ABSENT),
  fc.constantFrom<unknown>("true", "false", 0, 1, null, [], {}),
);

/** Extra fields a stored value might carry; the result must not keep them. */
const extraArb = fc.dictionary(
  fc.constantFrom("cryptoKey", "words", "pending", "v", "hint", "name"),
  fc.anything(),
  { maxKeys: 3 },
);

interface Case {
  readonly raw: unknown;
  readonly expected: {
    readonly key: Uint8Array;
    readonly nameBytes: Uint8Array;
    readonly locked: boolean;
  } | null;
}

const objectCaseArb: fc.Arbitrary<Case> = fc
  .record({
    key: fc.oneof(
      { weight: 3, arbitrary: validKeyArb },
      { weight: 1, arbitrary: badKeyArb },
      { weight: 1, arbitrary: absentArb },
    ),
    name: fc.oneof(
      { weight: 3, arbitrary: validNameArb },
      { weight: 1, arbitrary: badNameArb },
      { weight: 1, arbitrary: absentArb },
    ),
    locked: lockedArb,
    extra: extraArb,
  })
  .map(({ key, name, locked, extra }): Case => {
    const raw: Record<string, unknown> = { ...extra };
    if (key.value !== ABSENT) raw.key = key.value;
    if (name.value !== ABSENT) raw.nameBytes = name.value;
    if (locked !== ABSENT) raw.locked = locked;
    return {
      raw,
      expected:
        key.ok && name.ok
          ? {
              key: key.value as Uint8Array,
              nameBytes: name.value as Uint8Array,
              locked: typeof locked === "boolean" ? locked : true,
            }
          : null,
    };
  });

/** Values that are not a record object, including one that throws when read. */
const nonObjectCaseArb: fc.Arbitrary<Case> = fc
  .oneof(
    fc.constantFrom<unknown>(null, undefined, 0, "record", true),
    fc.array(fc.anything(), { maxLength: 3 }),
    fc.constant<unknown>(
      Object.defineProperty({}, "key", {
        get() {
          throw new Error("read");
        },
      }),
    ),
  )
  .map((raw): Case => ({ raw, expected: null }));

describe("Property 21: Key record validation", () => {
  /**
   * Feature: crypto, Property 21: Key record validation
   * **Validates: Requirements 14.1, 14.9**
   */
  it("accepts only a 16-byte key with a Valid_Group_Name, loads locked as true when missing or not boolean, never throws, and returns exactly key, nameBytes and locked", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          { weight: 4, arbitrary: objectCaseArb },
          { weight: 1, arbitrary: nonObjectCaseArb },
        ),
        ({ raw, expected }) => {
          let got: unknown = "not called";
          expect(() => {
            got = validateRecord(raw);
          }).not.toThrow();
          if (expected === null) {
            expect(got).toBeNull();
            return;
          }
          const r = got as Record<string, unknown>;
          expect(r).not.toBeNull();
          expect(Object.keys(r).sort()).toEqual(["key", "locked", "nameBytes"]);
          expect(r.key).toBeInstanceOf(Uint8Array);
          expect(r.nameBytes).toBeInstanceOf(Uint8Array);
          expect(Array.from(r.key as Uint8Array)).toEqual(
            Array.from(expected.key),
          );
          expect(Array.from(r.nameBytes as Uint8Array)).toEqual(
            Array.from(expected.nameBytes),
          );
          expect(r.locked).toBe(expected.locked);
        },
      ),
      PARAMS,
    );
  });
});
