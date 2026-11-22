import fc from "fast-check";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeFrame,
  encodeFrame,
  frameOverhead,
  GGWAVE_MAX_PAYLOAD,
  GROUP_KEY_LEN,
  importGroupKey,
  MESSAGE_ID_LEN,
  makeFrames,
  messageKey,
  newMessageId,
  openBody,
  sealBody,
  TAG_LEN,
} from "../../protocol/index";
import { installRecordingCrypto } from "../../protocol/test-support/recording-subtle";
import { wellLimit } from "./meter";
import { SEND_TTL } from "./send";
import { buildSealedWire, ID_ATTEMPTS } from "./send-sealed";

// Passthrough mock: send-sealed.ts imports these through the protocol index, so
// each call goes through a spy that the properties below can count.
vi.mock("../../protocol/index", async (importOriginal) => {
  const m = await importOriginal<typeof import("../../protocol/index")>();
  return {
    ...m,
    newMessageId: vi.fn(m.newMessageId),
    sealBody: vi.fn(m.sealBody),
    makeFrames: vi.fn(m.makeFrames),
    encodeFrame: vi.fn(m.encodeFrame),
  };
});

const spies = {
  newMessageId: vi.mocked(newMessageId),
  sealBody: vi.mocked(sealBody),
  makeFrames: vi.mocked(makeFrames),
  encodeFrame: vi.mocked(encodeFrame),
};

const enc = new TextEncoder();
const bytesOf = (s: string): number => enc.encode(s).length;
const codePoints = (s: string): number => [...s].length;

/** Encrypted_Limit, read from the protocol (112 at the time of writing). */
const LIMIT = wellLimit("locked");
const MAX_DRAFT = 4 * LIMIT;

// 1-, 2-, 3- and 4-byte code points, so character and byte counts differ.
const ascii = fc.constantFrom("a", "Z", "7", " ");
const multi = fc.constantFrom("é", "€", "漢", "😀");
const unit = fc.oneof(ascii, multi);

const inRange = (lo: number, hi: number) => (s: string) => {
  const n = bytesOf(s);
  return n >= lo && n <= hi;
};

/** Takes units until the draft reaches `target` bytes (at most 3 bytes past it). */
const toTarget = (lo: number, hi: number) =>
  fc
    .tuple(
      fc.integer({ min: lo, max: hi - 3 }),
      fc.array(unit, { minLength: hi, maxLength: hi }),
    )
    .map(([target, units]) => {
      let s = "";
      for (const u of units) {
        if (bytesOf(s) >= target) break;
        s += u;
      }
      return s;
    });

/** Drafts of 113 to 4 x 112 UTF-8 bytes. */
const overLimit = toTarget(LIMIT + 1, MAX_DRAFT).filter(
  inRange(LIMIT + 1, MAX_DRAFT),
);

/** At most 112 code points but over 112 bytes. */
const fewCharsManyBytes = fc
  .array(
    fc.oneof({ arbitrary: multi, weight: 3 }, { arbitrary: ascii, weight: 1 }),
    { minLength: Math.ceil(LIMIT / 4), maxLength: LIMIT },
  )
  .map((a) => a.join(""))
  .filter((s) => codePoints(s) <= LIMIT && inRange(LIMIT + 1, MAX_DRAFT)(s));

/** Arbitrary Unicode code points, kept to the over-limit byte range. */
const arbitraryOver = fc
  .string({ unit: "binary", minLength: Math.ceil(LIMIT / 4), maxLength: 160 })
  .filter(inRange(LIMIT + 1, MAX_DRAFT));

/** Fixed edges: one byte over, the 4 x 112 maximum, 57 "é", 38 "€", 112 emoji. */
const edges = fc.constantFrom(
  "a".repeat(LIMIT + 1),
  "a".repeat(MAX_DRAFT),
  "é".repeat(LIMIT / 2 + 1),
  "€".repeat(38),
  "😀".repeat(LIMIT),
  `${"a".repeat(LIMIT - 1)}é`,
);

/** Empty or 113 to 448 bytes: every draft the Locked guard must reject. */
const rejected = fc.oneof(
  fc.constant(""),
  edges,
  overLimit,
  fewCharsManyBytes,
  arbitraryOver,
);

/** Drafts of 1 to 112 bytes, including exactly 112 bytes of multi-byte text. */
const accepted = fc.oneof(
  toTarget(1, LIMIT).filter(inRange(1, LIMIT)),
  fc.constantFrom("é".repeat(LIMIT / 2), "a".repeat(LIMIT), "😀".repeat(28)),
);

const KEY_BYTES = Uint8Array.from(
  { length: GROUP_KEY_LEN },
  (_, i) => 0xa0 + i,
);
let key: CryptoKey;
/** Same key bytes without the encrypt usage, so WebCrypto rejects a seal. */
let decryptOnly: CryptoKey;

beforeAll(async () => {
  // Imported with the real WebCrypto, before any recording wrapper is installed.
  const k = await importGroupKey(KEY_BYTES);
  if (!k.ok) throw new Error("key import failed");
  key = k.value;
  decryptOnly = await crypto.subtle.importKey(
    "raw",
    KEY_BYTES,
    "AES-GCM",
    false,
    ["decrypt"],
  );
});

beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * Feature: crypto, Property 13: Locked send length guard.
 *
 * `buildSealedWire` takes no transport, so it cannot reach `UiTransport.send`;
 * an error result with no `value` is the "no wire" half of the property.
 */
describe("Property 13: Locked send length guard", () => {
  const PARAMS = { verbose: true, numRuns: 300 } as const;

  it("generators cover the ranges the property names", () => {
    expect(LIMIT).toBe(112);
    expect(bytesOf("😀".repeat(LIMIT))).toBe(MAX_DRAFT);
    expect(codePoints("€".repeat(38))).toBeLessThanOrEqual(LIMIT);
    expect(bytesOf("€".repeat(38))).toBeGreaterThan(LIMIT);
  });

  /** **Validates: Requirements 8.8, 12.6, 12.8, 23.7** */
  it("empty and over-limit drafts fail before any protocol or WebCrypto call", async () => {
    await fc.assert(
      fc.asyncProperty(rejected, async (text) => {
        vi.clearAllMocks();
        const rec = installRecordingCrypto();
        let r: Awaited<ReturnType<typeof buildSealedWire>>;
        try {
          r = await buildSealedWire(text, key, []);
        } finally {
          rec.restore();
        }
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error.code).toBe(bytesOf(text) === 0 ? "EMPTY" : "TOO_LONG");
        expect("value" in r).toBe(false);
        expect(spies.newMessageId).not.toHaveBeenCalled();
        expect(spies.sealBody).not.toHaveBeenCalled();
        expect(spies.makeFrames).not.toHaveBeenCalled();
        expect(spies.encodeFrame).not.toHaveBeenCalled();
        expect(rec.calls).toEqual([]);
      }),
      PARAMS,
    );
  });

  /** **Validates: Requirements 8.8, 12.6** (control: the spies see accepted drafts) */
  it("drafts of 1 to 112 bytes pass the guard and reach every spy", async () => {
    await fc.assert(
      fc.asyncProperty(accepted, async (text) => {
        vi.clearAllMocks();
        const rec = installRecordingCrypto();
        let r: Awaited<ReturnType<typeof buildSealedWire>>;
        try {
          r = await buildSealedWire(text, key, []);
        } finally {
          rec.restore();
        }
        expect(r.ok).toBe(true);
        expect(spies.newMessageId).toHaveBeenCalled();
        expect(spies.sealBody).toHaveBeenCalledTimes(1);
        expect(spies.makeFrames).toHaveBeenCalledTimes(1);
        expect(spies.encodeFrame).toHaveBeenCalledTimes(1);
        expect(rec.calls.map((c) => c.method)).toContain("encrypt");
      }),
      { ...PARAMS, numRuns: 100 },
    );
  });
});

type SealOutcome = "real" | "stub-error" | "decrypt-only";

const id8 = fc.uint8Array({
  minLength: MESSAGE_ID_LEN,
  maxLength: MESSAGE_ID_LEN,
});

/**
 * One Locked build. `pool` holds distinct IDs: all but the last are already in
 * the Relay_State, the last is fresh. The scripted RNG returns `collisions`
 * seen IDs first (picked by `picks`), then the fresh ID, or a wrong-length
 * array when `badDraw` is set. `decoy` adds the fresh ID's index-1 key to
 * `seen`, which must not block it (the check is on `messageKey(id, 0)`).
 */
const sealedScenario = fc.record({
  text: accepted,
  pool: fc.uniqueArray(id8, {
    minLength: 2,
    maxLength: 6,
    selector: (id) => messageKey(id, 0),
  }),
  collisions: fc.integer({ min: 0, max: ID_ATTEMPTS }),
  picks: fc.array(fc.nat(), {
    minLength: ID_ATTEMPTS,
    maxLength: ID_ATTEMPTS,
  }),
  badDraw: fc.oneof(
    { arbitrary: fc.constant(false), weight: 5 },
    { arbitrary: fc.constant(true), weight: 1 },
  ),
  decoy: fc.boolean(),
  seal: fc.oneof(
    { arbitrary: fc.constant<SealOutcome>("real"), weight: 4 },
    { arbitrary: fc.constant<SealOutcome>("stub-error"), weight: 1 },
    { arbitrary: fc.constant<SealOutcome>("decrypt-only"), weight: 1 },
  ),
});

/** True when `needle` appears as a contiguous run inside `hay`. */
function containsRun(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

function keySnapshot(k: CryptoKey) {
  return {
    type: k.type,
    extractable: k.extractable,
    algorithm: JSON.stringify(k.algorithm),
    usages: [...k.usages],
  };
}

/**
 * Feature: crypto, Property 14: Sealed send.
 *
 * The plaintext-absence check runs only for drafts of 4 bytes or more: a 1- to
 * 3-byte run can appear by chance in random ciphertext or a random message ID
 * (about 11% for one byte), so it would flake without proving a leak.
 */
describe("Property 14: Sealed send", () => {
  const PARAMS = { verbose: true, numRuns: 150 } as const;

  /** **Validates: Requirements 8.7, 8.9, 8.10, 8.12, 8.15, 23.14** */
  it("builds one sealed TEXT wire under a fresh ID, or fails with nothing open", async () => {
    await fc.assert(
      fc.asyncProperty(sealedScenario, async (s) => {
        vi.clearAllMocks();
        const seenIds = s.pool.slice(0, -1);
        const fresh = s.pool[s.pool.length - 1];
        if (!fresh) throw new Error("pool too small");
        const seen = seenIds.map((id) => messageKey(id, 0));
        if (s.decoy) seen.push(messageKey(fresh, 1));

        let draws = 0;
        const rng = (n: number): Uint8Array => {
          const i = draws++;
          if (i < s.collisions) {
            const id = seenIds[(s.picks[i] ?? 0) % seenIds.length];
            if (!id) throw new Error("no seen ID");
            return id.slice();
          }
          if (s.badDraw) return new Uint8Array(n - 1);
          return fresh.slice();
        };

        const stub: { calls: number; id: number[] | null } = {
          calls: 0,
          id: null,
        };
        const failingSeal: typeof sealBody = async (_k, header) => {
          stub.calls += 1;
          stub.id = [...header.messageId];
          return { ok: false, error: { code: "SEAL_FAILED" } };
        };

        const useKey = s.seal === "decrypt-only" ? decryptOnly : key;
        const textBefore = s.text;
        const seenBefore = [...seen];
        const poolBefore = s.pool.map((id) => [...id]);
        const keyBefore = keySnapshot(useKey);

        const r = await buildSealedWire(s.text, useKey, seen, {
          rng,
          ...(s.seal === "stub-error" ? { seal: failingSeal } : {}),
        });

        // Inputs are unchanged whatever the outcome.
        expect(s.text).toBe(textBefore);
        expect(seen).toEqual(seenBefore);
        expect(s.pool.map((id) => [...id])).toEqual(poolBefore);
        expect(keySnapshot(useKey)).toEqual(keyBefore);

        const idFails = s.collisions === ID_ATTEMPTS || s.badDraw;
        if (idFails) {
          // Requirement 8.15: three collisions or a failed draw, no seal.
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.error.code).toBe("ID_FAILED");
          expect("value" in r).toBe(false);
          expect(spies.newMessageId).toHaveBeenCalledTimes(
            s.collisions === ID_ATTEMPTS ? ID_ATTEMPTS : s.collisions + 1,
          );
          expect(spies.sealBody).not.toHaveBeenCalled();
          expect(stub.calls).toBe(0);
          expect(spies.makeFrames).not.toHaveBeenCalled();
          expect(spies.encodeFrame).not.toHaveBeenCalled();
          return;
        }

        // Requirement 8.9: one draw per collision, then the fresh ID.
        expect(spies.newMessageId).toHaveBeenCalledTimes(s.collisions + 1);

        if (s.seal !== "real") {
          // Failed seal: SEAL_FAILED, no wire, never an open fallback.
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.error.code).toBe("SEAL_FAILED");
          expect("value" in r).toBe(false);
          if (s.seal === "stub-error") {
            expect(stub.calls).toBe(1);
            expect(stub.id).toEqual([...fresh]);
            expect(spies.sealBody).not.toHaveBeenCalled();
          } else {
            expect(spies.sealBody).toHaveBeenCalledTimes(1);
          }
          expect(spies.makeFrames).not.toHaveBeenCalled();
          expect(spies.encodeFrame).not.toHaveBeenCalled();
          return;
        }

        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const plain = enc.encode(s.text);
        const n = plain.length;
        const { wire, messageId } = r.value;

        // Requirement 8.12: exact length, within the ggwave cap.
        expect(r.value.bytes).toBe(n);
        expect(wire.length).toBe(n + frameOverhead(1) + TAG_LEN);
        expect(wire.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);

        // Requirements 8.9, 8.10: the fresh ID, whose index-0 key was unseen.
        expect([...messageId]).toEqual([...fresh]);
        expect(seen).not.toContain(messageKey(messageId, 0));

        // Requirement 8.7: one encrypted TEXT frame, 1 of 1, hop 0, SEND_TTL.
        const f = decodeFrame(wire);
        expect(f.ok).toBe(true);
        if (!f.ok) return;
        expect(f.value.header).toMatchObject({
          type: 0,
          encrypted: true,
          hop: 0,
          ttl: SEND_TTL,
          index: 0,
          total: 1,
        });
        expect([...f.value.header.messageId]).toEqual([...messageId]);
        expect(spies.sealBody).toHaveBeenCalledTimes(1);
        expect(spies.makeFrames).toHaveBeenCalledTimes(1);
        expect(spies.encodeFrame).toHaveBeenCalledTimes(1);

        const opened = await openBody(key, f.value);
        expect(opened.ok).toBe(true);
        if (!opened.ok) return;
        expect([...opened.value]).toEqual([...plain]);
        if (n >= 4) expect(containsRun(wire, plain)).toBe(false);

        // Requirement 23.14: a second build of the same draft takes another ID.
        const again = await buildSealedWire(s.text, key, seen);
        expect(again.ok).toBe(true);
        if (again.ok) {
          expect([...again.value.messageId]).not.toEqual([...messageId]);
        }
      }),
      PARAMS,
    );
  });
});
