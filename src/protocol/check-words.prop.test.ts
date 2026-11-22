import { createHash } from "node:crypto";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { GROUP_KEY_LEN, GROUP_NAME_MAX } from "./budget";
import { checkWords } from "./check-words";
import { validGroupNameBytes } from "./key-offer";
import {
  failingSubtle,
  type RecordingCrypto,
} from "./test-support/recording-subtle";
import { WORD_LIST } from "./word-list";

// verbose prints the seed and path on failure so CI failures can be replayed.
const PARAMS = { verbose: true, numRuns: 200 } as const;

const WORDS = new Set(WORD_LIST);
const utf8 = new TextEncoder();

// ---------------------------------------------------------------------------
// Independent reference: node:crypto SHA-256 and BigInt bit extraction
// (Requirement 2.2). Shares no code with check-words.ts.
// ---------------------------------------------------------------------------

function referenceWords(key: Uint8Array, nameBytes: Uint8Array): string[] {
  const hex = createHash("sha256")
    .update("dialtone check words v1", "ascii")
    .update(Uint8Array.of(0x00))
    .update(key)
    .update(nameBytes)
    .digest("hex");
  const n = BigInt(`0x${hex}`);
  const words: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    // Bit 0 is the top bit of the 256-bit big-endian number.
    const index = Number((n >> BigInt(256 - 11 * (i + 1))) & 0x7ffn);
    words.push(WORD_LIST[index] ?? `<missing ${index}>`);
  }
  return words;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameWords(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((w, i) => w === b[i]);
}

// ---------------------------------------------------------------------------
// Shared generators. Property 22 (task 3.9) can reuse these.
// ---------------------------------------------------------------------------

const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

const ALNUM = [
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
];
const alnumArb = fc.constantFrom(...ALNUM);

/** Non-control, non-surrogate scalars of every UTF-8 width (space included). */
const scalarArb = fc.oneof(
  fc.integer({ min: 0x20, max: 0x7e }),
  fc.integer({ min: 0xa0, max: 0x7ff }),
  fc
    .integer({ min: 0x800, max: 0xfffd })
    .filter((cp) => cp < 0xd800 || cp > 0xdfff),
  fc.integer({ min: 0x10000, max: 0x10ffff }),
);

/** Trim, cut to GROUP_NAME_MAX bytes on a code point boundary, trim again. */
function fitName(text: string): string {
  let out = "";
  let used = 0;
  for (const ch of text.trim()) {
    const len = utf8.encode(ch).length;
    if (used + len > GROUP_NAME_MAX) break;
    out += ch;
    used += len;
  }
  return out.trim();
}

/** Valid_Group_Name bytes of 1 to GROUP_NAME_MAX bytes, mixed widths, plus full 32-byte names. */
const validNameArb: fc.Arbitrary<Uint8Array> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc
      .array(scalarArb, { minLength: 1, maxLength: 32 })
      .map((cps) => fitName(String.fromCodePoint(...cps)))
      .filter((s) => s.length > 0)
      .map((s) => utf8.encode(s)),
  },
  {
    weight: 1,
    arbitrary: fc
      .string({ unit: alnumArb, minLength: 1, maxLength: GROUP_NAME_MAX })
      .map((s) => utf8.encode(s)),
  },
);

/** Names whose case or Unicode normalisation forms differ in bytes (Requirement 2.12). */
const variantBaseArb = fc.oneof(
  fc.constantFrom(
    "Café",
    "Cafe\u0301",
    "Shelter 4",
    "Ångström",
    "\ufb01eld",
    "Straße",
    "Ωmega",
  ),
  validNameArb.map((b) => new TextDecoder().decode(b)),
);
const variantFnArb = fc.constantFrom<(s: string) => string>(
  (s) => s.toUpperCase(),
  (s) => s.toLowerCase(),
  (s) => s.normalize("NFC"),
  (s) => s.normalize("NFD"),
  (s) => s.normalize("NFKC"),
);

interface Pair {
  kind: string;
  k1: Uint8Array;
  n1: Uint8Array;
  k2: Uint8Array;
  n2: Uint8Array;
}

/** Pairs sharing the key, sharing the name with one key byte changed, case/normalisation variants, copies, and independent pairs. */
const pairArb: fc.Arbitrary<Pair> = fc.oneof(
  fc
    .tuple(keyArb, validNameArb, validNameArb)
    .filter(([, a, b]) => !sameBytes(a, b))
    .map(([k, n1, n2]) => ({ kind: "same key", k1: k, n1, k2: k.slice(), n2 })),
  fc
    .tuple(
      keyArb,
      validNameArb,
      fc.nat(GROUP_KEY_LEN - 1),
      fc.integer({ min: 1, max: 255 }),
    )
    .map(([k, n, pos, x]) => {
      const k2 = k.slice();
      k2[pos] = (k2[pos] ?? 0) ^ x;
      return { kind: "one key byte", k1: k, n1: n, k2, n2: n.slice() };
    }),
  fc
    .tuple(keyArb, variantBaseArb, variantFnArb)
    .map(([k, base, fn]) => ({
      kind: "variant",
      k1: k,
      n1: utf8.encode(base),
      k2: k.slice(),
      n2: utf8.encode(fn(base)),
    }))
    .filter((p) => validGroupNameBytes(p.n1) && validGroupNameBytes(p.n2)),
  fc.tuple(keyArb, validNameArb).map(([k, n]) => ({
    kind: "copy",
    k1: k,
    n1: n,
    k2: k.slice(),
    n2: n.slice(),
  })),
  fc
    .tuple(keyArb, validNameArb, keyArb, validNameArb)
    .map(([k1, n1, k2, n2]) => ({ kind: "independent", k1, n1, k2, n2 })),
);

/** Code points that `String.prototype.trim` removes. */
const WHITESPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
];

/** Ill-formed UTF-8 sequences, each rejected by itself and between ASCII letters. */
const BAD_UTF8: readonly (readonly number[])[] = [
  [0x80],
  [0xbf],
  [0xc0, 0x80],
  [0xc1, 0xbf],
  [0xc3],
  [0xe2, 0x82],
  [0xe0, 0x80, 0x80],
  [0xed, 0xa0, 0x80],
  [0xf0, 0x80, 0x80, 0x80],
  [0xf4, 0x90, 0x80, 0x80],
  [0xf5, 0x80, 0x80, 0x80],
  [0xff],
];

const shortAsciiArb = fc.string({
  unit: alnumArb,
  minLength: 1,
  maxLength: 20,
});

/** Invalid names, by rule: empty, too long, whitespace at an end, control character, ill-formed UTF-8. */
const invalidNameArb: fc.Arbitrary<{ rule: string; bytes: Uint8Array }> =
  fc.oneof(
    fc.constant({ rule: "empty", bytes: new Uint8Array(0) }),
    fc
      .oneof(
        fc.string({
          unit: alnumArb,
          minLength: GROUP_NAME_MAX + 1,
          maxLength: 64,
        }),
        fc
          .array(fc.integer({ min: 0xc0, max: 0x7ff }), {
            minLength: GROUP_NAME_MAX / 2 + 1,
            maxLength: 32,
          })
          .map((cps) => String.fromCodePoint(...cps)),
      )
      .map((s) => ({ rule: "too long", bytes: utf8.encode(s) })),
    fc
      .tuple(shortAsciiArb, fc.constantFrom(...WHITESPACE), fc.boolean())
      .map(([s, ws, lead]) => {
        const w = String.fromCodePoint(ws);
        return { rule: "whitespace", bytes: utf8.encode(lead ? w + s : s + w) };
      }),
    fc
      .tuple(
        shortAsciiArb,
        fc.oneof(
          fc.integer({ min: 0x00, max: 0x1f }),
          fc.integer({ min: 0x7f, max: 0x9f }),
        ),
        fc.nat(),
      )
      .map(([s, cp, at]) => {
        const cut = at % (s.length + 1);
        const text = s.slice(0, cut) + String.fromCodePoint(cp) + s.slice(cut);
        return { rule: "control", bytes: utf8.encode(text) };
      }),
    fc
      .tuple(shortAsciiArb, fc.constantFrom(...BAD_UTF8), fc.nat())
      .map(([s, seq, at]) => {
        const ascii = [...utf8.encode(s)];
        const cut = at % (ascii.length + 1);
        const bytes = [...ascii.slice(0, cut), ...seq, ...ascii.slice(cut)];
        return { rule: "utf8", bytes: Uint8Array.from(bytes) };
      }),
  );

// ---------------------------------------------------------------------------

describe("Property 9: Check words", () => {
  /**
   * Feature: crypto, Property 9: Check words
   * **Validates: Requirements 2.1, 2.3, 2.4, 2.5, 2.11, 2.12, 23.9**
   */
  it("returns four Word_List words equal to the reference, the same on every call, inputs unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(keyArb, validNameArb, async (key, nameBytes) => {
        expect(validGroupNameBytes(nameBytes)).toBe(true);
        const keyBefore = key.slice();
        const nameBefore = nameBytes.slice();

        const [a, b] = await Promise.all([
          checkWords(key, nameBytes),
          checkWords(key, nameBytes),
        ]);
        const c = await checkWords(key, nameBytes);

        expect(a.ok).toBe(true);
        if (!a.ok || !b.ok || !c.ok) {
          expect.fail("checkWords failed on a valid key and name");
          return;
        }
        // 2.1: exactly four words, lowercase Word_List spelling.
        expect(a.value.length).toBe(4);
        for (const w of a.value) expect(WORDS.has(w)).toBe(true);
        // 2.2 and 2.12: the exact bytes, hashed as specified.
        expect([...a.value]).toEqual(referenceWords(keyBefore, nameBefore));
        // 2.3: deterministic, including concurrent calls.
        expect(sameWords(a.value, b.value)).toBe(true);
        expect(sameWords(a.value, c.value)).toBe(true);
        // 2.1: inputs unchanged.
        expect(sameBytes(key, keyBefore)).toBe(true);
        expect(sameBytes(nameBytes, nameBefore)).toBe(true);
      }),
      PARAMS,
    );
  });

  /**
   * Feature: crypto, Property 9: Check words
   * **Validates: Requirements 2.4, 2.12, 23.9**
   */
  it("two results are equal if and only if the key bytes and the name bytes are equal", async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, async ({ k1, n1, k2, n2 }) => {
        const r1 = await checkWords(k1, n1);
        const r2 = await checkWords(k2, n2);
        if (!r1.ok || !r2.ok) {
          expect.fail("checkWords failed on a valid key and name");
          return;
        }
        const sameInput = sameBytes(k1, k2) && sameBytes(n1, n2);
        // A 44-bit collision between random distinct inputs has odds near 2^-44.
        expect(sameWords(r1.value, r2.value)).toBe(sameInput);
        expect([...r2.value]).toEqual(referenceWords(k2, n2));
      }),
      PARAMS,
    );
  });

  /**
   * Feature: crypto, Property 9: Check words
   * **Validates: Requirements 2.5, 23.9**
   */
  it("a key of any other length returns BAD_KEY_LENGTH whatever the name", async () => {
    const anyNameArb = fc.oneof(
      validNameArb,
      invalidNameArb.map((n) => n.bytes),
      fc.uint8Array({ maxLength: 40 }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc
          .integer({ min: 0, max: 48 })
          .filter((n) => n !== GROUP_KEY_LEN)
          .chain((n) => fc.uint8Array({ minLength: n, maxLength: n })),
        anyNameArb,
        async (key, nameBytes) => {
          const keyBefore = key.slice();
          const nameBefore = nameBytes.slice();
          const r = await checkWords(key, nameBytes);
          expect(r).toEqual({ ok: false, error: { code: "BAD_KEY_LENGTH" } });
          expect(sameBytes(key, keyBefore)).toBe(true);
          expect(sameBytes(nameBytes, nameBefore)).toBe(true);
        },
      ),
      PARAMS,
    );
  });

  /**
   * Feature: crypto, Property 9: Check words
   * **Validates: Requirements 2.11, 2.12, 23.9**
   */
  it("an invalid name with a good key returns BAD_NAME, with no trimming or repair", async () => {
    await fc.assert(
      fc.asyncProperty(keyArb, invalidNameArb, async (key, { bytes }) => {
        expect(validGroupNameBytes(bytes)).toBe(false);
        const keyBefore = key.slice();
        const nameBefore = bytes.slice();
        const r = await checkWords(key, bytes);
        expect(r).toEqual({ ok: false, error: { code: "BAD_NAME" } });
        expect(sameBytes(key, keyBefore)).toBe(true);
        expect(sameBytes(bytes, nameBefore)).toBe(true);
      }),
      PARAMS,
    );
  });
});

// ---------------------------------------------------------------------------

/** Settles a promise into a plain record, so a rejection is observed instead of thrown. */
async function settle<T>(
  run: () => Promise<T>,
): Promise<
  | { kind: "resolved"; value: T }
  | { kind: "rejected"; reason: unknown }
  | { kind: "threw"; reason: unknown }
> {
  let promise: Promise<T>;
  try {
    promise = run();
  } catch (reason) {
    return { kind: "threw", reason };
  }
  return promise.then(
    (value) => ({ kind: "resolved" as const, value }),
    (reason) => ({ kind: "rejected" as const, reason }),
  );
}

function digestCalls(stub: RecordingCrypto): number {
  return stub.calls.filter((c) => c.method === "digest").length;
}

/** Inputs that fail before the digest: a wrong-length key with any name, or a good key with an invalid name. */
const earlyFailArb: fc.Arbitrary<{
  key: Uint8Array;
  nameBytes: Uint8Array;
  code: "BAD_KEY_LENGTH" | "BAD_NAME";
}> = fc.oneof(
  fc
    .tuple(
      fc
        .integer({ min: 0, max: 48 })
        .filter((n) => n !== GROUP_KEY_LEN)
        .chain((n) => fc.uint8Array({ minLength: n, maxLength: n })),
      fc.oneof(
        validNameArb,
        invalidNameArb.map((n) => n.bytes),
      ),
    )
    .map(([key, nameBytes]) => ({
      key,
      nameBytes,
      code: "BAD_KEY_LENGTH" as const,
    })),
  fc.tuple(keyArb, invalidNameArb).map(([key, { bytes }]) => ({
    key,
    nameBytes: bytes,
    code: "BAD_NAME" as const,
  })),
);

describe("Property 22: WebCrypto failures resolve as Results (checkWords)", () => {
  let stub: RecordingCrypto | null = null;
  afterEach(() => {
    stub?.restore();
    stub = null;
  });

  /**
   * Feature: crypto, Property 22: WebCrypto failures resolve as Results
   * **Validates: Requirements 2.15, 23.21**
   */
  it("a rejecting digest gives DIGEST_FAILED with no words, and the promise resolves", async () => {
    const s = failingSubtle("digest");
    stub = s;
    await fc.assert(
      fc.asyncProperty(keyArb, validNameArb, async (key, nameBytes) => {
        s.calls.length = 0;
        const out = await settle(() => checkWords(key, nameBytes));
        expect(out.kind).toBe("resolved");
        if (out.kind !== "resolved") return;
        expect(out.value).toEqual({
          ok: false,
          error: { code: "DIGEST_FAILED" },
        });
        expect("value" in out.value).toBe(false);
        // The stub was reached, so the failure came from the digest call.
        expect(digestCalls(s)).toBe(1);
      }),
      PARAMS,
    );
  });

  /**
   * Feature: crypto, Property 22: WebCrypto failures resolve as Results
   * **Validates: Requirements 2.15, 23.21**
   */
  it("a bad key or name still returns its own error before digest is reached", async () => {
    const s = failingSubtle("digest");
    stub = s;
    await fc.assert(
      fc.asyncProperty(earlyFailArb, async ({ key, nameBytes, code }) => {
        s.calls.length = 0;
        const out = await settle(() => checkWords(key, nameBytes));
        expect(out.kind).toBe("resolved");
        if (out.kind !== "resolved") return;
        expect(out.value).toEqual({ ok: false, error: { code } });
        expect("value" in out.value).toBe(false);
        expect(digestCalls(s)).toBe(0);
      }),
      PARAMS,
    );
  });
});
