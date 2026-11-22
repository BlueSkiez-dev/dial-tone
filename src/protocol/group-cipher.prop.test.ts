import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CRC_LEN,
  frameOverhead,
  GGWAVE_MAX_PAYLOAD,
  GROUP_KEY_LEN,
  headerLength,
  MAX_FRAMES,
  MAX_HOP,
  MAX_TTL,
  MESSAGE_ID_LEN,
  plaintextCapacity,
  TAG_LEN,
} from "./budget";
import { type CheckWordsErrorCode, checkWords } from "./check-words";
import { crc16 } from "./crc16";
import { decodeFrame, encodeFrame, patchRouting } from "./frame";
import { aadFor, ivFor } from "./frame-crypto-inputs";
import {
  type ImportErrorCode,
  importGroupKey,
  type OpenErrorCode,
  openBody,
  type SealErrorCode,
  sealBody,
} from "./group-cipher";
import { validGroupNameBytes } from "./key-offer";
import { relayWire } from "./relay";
import { makeFrames } from "./segment";
import {
  failingSubtle,
  installRecordingCrypto,
  type RecordingCrypto,
  type SubtleMethod,
} from "./test-support/recording-subtle";
import type { Frame, FrameHeader, MessageType } from "./types";
import { WORD_LIST } from "./word-list";

// verbose prints the seed and path on failure so CI failures can be replayed.
// Every run does real WebCrypto work (import, encrypt, decrypt), so this stays
// at 200 runs like check-words.prop.test.ts rather than the 500 to 1000 of the
// pure frame properties. Requirement 23.1 asks for at least 100.
const PARAMS = { verbose: true, numRuns: 200 } as const;

/**
 * Per-test timeout for properties that make several WebCrypto calls per run.
 * Vitest's 5 s default was hit under parallel load; the slow suites use the
 * same pattern (a named constant as the third `it` argument).
 */
const WEBCRYPTO_TIMEOUT = 60_000;

// ---------------------------------------------------------------------------
// Shared helpers and generators. Properties 2 to 8 and 22 (tasks 3.13 to 3.20)
// reuse these.
// ---------------------------------------------------------------------------

/** Every type except KEY_OFFER (4), which is never sealed. */
const SEALABLE_TYPES: readonly MessageType[] = [0, 1, 2, 3, 5];

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Sealed plaintext capacity for a message of `total` frames (112 single, 111 multi). */
function sealCapacity(total: number): number {
  return plaintextCapacity({ encrypted: true, multi: total > 1 });
}

/** Raw Group_Key bytes. */
const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

const messageIdArb = fc.uint8Array({
  minLength: MESSAGE_ID_LEN,
  maxLength: MESSAGE_ID_LEN,
});

const sealTypeArb = fc.constantFrom(...SEALABLE_TYPES);

/** 1 to MAX_FRAMES, with single-frame messages (the common send) drawn more often. */
const totalArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(1) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: MAX_FRAMES }) },
);

const hopArb = fc.integer({ min: 0, max: MAX_HOP });
const ttlArb = fc.integer({ min: 0, max: MAX_TTL });

/** Plaintexts of 0 to `cap` bytes, with 0 and exactly `cap` always reachable. */
function plaintextArb(cap: number): fc.Arbitrary<Uint8Array> {
  return fc.oneof(
    { weight: 1, arbitrary: fc.constant(new Uint8Array(0)) },
    {
      weight: 1,
      arbitrary: fc.uint8Array({ minLength: cap, maxLength: cap }),
    },
    { weight: 4, arbitrary: fc.uint8Array({ minLength: 0, maxLength: cap }) },
  );
}

/** One sealing input: key, header fields, routing and a plaintext within capacity. */
interface SealCase {
  readonly rawKey: Uint8Array;
  readonly messageId: Uint8Array;
  readonly type: MessageType;
  readonly total: number;
  readonly index: number;
  readonly hop: number;
  readonly ttl: number;
  readonly plaintext: Uint8Array;
}

const sealCaseArb: fc.Arbitrary<SealCase> = fc
  .record({
    rawKey: keyArb,
    messageId: messageIdArb,
    type: sealTypeArb,
    total: totalArb,
    hop: hopArb,
    ttl: ttlArb,
  })
  .chain((base) =>
    fc
      .record({
        index: fc.nat(base.total - 1),
        plaintext: plaintextArb(sealCapacity(base.total)),
      })
      .map((rest) => ({ ...base, ...rest })),
  );

/** Imports the raw key, failing the property if the import is refused. */
async function importOrFail(raw: Uint8Array): Promise<CryptoKey> {
  const imported = await importGroupKey(raw);
  if (!imported.ok) {
    throw new Error(`importGroupKey failed: ${imported.error.code}`);
  }
  return imported.value;
}

/** A Sealed_Frame built through the real pipeline, plus what went into it. */
interface Sealed {
  readonly key: CryptoKey;
  /** `sealBody` output: ciphertext || tag. */
  readonly body: Uint8Array;
  /** Frame `c.index` of the `makeFrames` result (encrypted flag set). */
  readonly frame: Frame;
  /** `encodeFrame(frame)`. */
  readonly wire: Uint8Array;
}

/**
 * Imports the key, seals the plaintext under (messageId, type, total, index),
 * then builds the frame with `makeFrames` and encodes it with `encodeFrame`.
 * Frames other than `c.index` get a TAG_LEN-byte filler body: they only exist
 * so `makeFrames` produces a message of `c.total` frames, and are never opened.
 * Throws (failing the property) if any step returns an error.
 */
async function buildSealed(c: SealCase): Promise<Sealed> {
  const key = await importOrFail(c.rawKey);
  const header = {
    messageId: c.messageId,
    type: c.type,
    total: c.total,
    index: c.index,
  };
  const sealed = await sealBody(key, header, c.plaintext);
  if (!sealed.ok) throw new Error(`sealBody failed: ${sealed.error.code}`);

  const bodies = Array.from({ length: c.total }, (_, i) =>
    i === c.index ? sealed.value : new Uint8Array(TAG_LEN),
  );
  const frames = makeFrames(
    {
      type: c.type,
      encrypted: true,
      hop: c.hop,
      ttl: c.ttl,
      messageId: c.messageId,
    },
    bodies,
  );
  if (!frames.ok) throw new Error(`makeFrames failed: ${frames.error.code}`);
  const frame = frames.value[c.index];
  if (frame === undefined)
    throw new Error("makeFrames returned too few frames");

  const wire = encodeFrame(frame);
  if (!wire.ok) throw new Error(`encodeFrame failed: ${wire.error.code}`);
  return { key, body: sealed.value, frame, wire: wire.value };
}

/** Copies of the caller-owned bytes, taken before any call. */
function snapshot(c: SealCase): {
  rawKey: Uint8Array;
  messageId: Uint8Array;
  plaintext: Uint8Array;
} {
  return {
    rawKey: c.rawKey.slice(),
    messageId: c.messageId.slice(),
    plaintext: c.plaintext.slice(),
  };
}

type OpenResult = Awaited<ReturnType<typeof openBody>>;

/**
 * Asserts that `openBody` failed with one of `codes` and carries no plaintext.
 * `label` names the change in the failure message.
 */
function expectOpenError(
  r: OpenResult,
  codes: readonly OpenErrorCode[],
  label: string,
): void {
  expect(r.ok, `${label}: openBody returned ok`).toBe(false);
  if (r.ok) return;
  expect(codes, `${label}: error code`).toContain(r.error.code);
  expect("value" in r, `${label}: failed Result carries a value`).toBe(false);
}

/** A copy of `frame` with header fields replaced; body and message ID copied. */
function withHeader(frame: Frame, patch: Partial<FrameHeader>): Frame {
  return {
    header: {
      ...frame.header,
      messageId: frame.header.messageId.slice(),
      ...patch,
    },
    body: frame.body.slice(),
  };
}

/** A copy of `frame` with the body replaced. */
function withBody(frame: Frame, body: Uint8Array): Frame {
  return {
    header: { ...frame.header, messageId: frame.header.messageId.slice() },
    body,
  };
}

/** A copy of `bytes` with byte `pos` XORed with `mask`. */
function xorAt(bytes: Uint8Array, pos: number, mask: number): Uint8Array {
  const out = bytes.slice();
  out[pos] = (out[pos] ?? 0) ^ mask;
  return out;
}

/** Rewrites the CRC trailer of a wire in place, as a relay or forger would. */
function recomputeCrc(wire: Uint8Array): Uint8Array {
  const crc = crc16(wire.subarray(0, wire.length - CRC_LEN));
  wire[wire.length - 2] = crc >> 8;
  wire[wire.length - 1] = crc & 0xff;
  return wire;
}

/** 1 to 255: an XOR mask that always changes the byte. */
const maskArb = fc.integer({ min: 1, max: 255 });

// ---------------------------------------------------------------------------

describe("Property 1: Seal and open round trip", () => {
  /**
   * Feature: crypto, Property 1: Seal and open round trip
   * **Validates: Requirements 8.1, 8.2, 8.3, 9.1, 9.10, 9.11, 23.2**
   */
  it("seals to plaintext + TAG_LEN bytes and opens to the plaintext, directly and after encode and decode", async () => {
    await fc.assert(
      fc.asyncProperty(sealCaseArb, async (c) => {
        const before = snapshot(c);

        // 8.1: the imported key is AES-GCM 128, not extractable, encrypt and decrypt only.
        const sealed = await buildSealed(c);
        expect(sealed.key.algorithm).toMatchObject({
          name: "AES-GCM",
          length: 128,
        });
        expect(sealed.key.extractable).toBe(false);
        expect([...sealed.key.usages].sort()).toEqual(["decrypt", "encrypt"]);

        // 8.2: ciphertext || tag, exactly plaintext.length + TAG_LEN bytes.
        expect(sealed.body.length).toBe(c.plaintext.length + TAG_LEN);
        expect(sealed.wire.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);

        // The frame carries the sealed body and the generated header unchanged.
        const h = sealed.frame.header;
        expect(h.encrypted).toBe(true);
        expect(h.type).toBe(c.type);
        expect(h.total).toBe(c.total);
        expect(h.index).toBe(c.index);
        expect(h.hop).toBe(c.hop);
        expect(h.ttl).toBe(c.ttl);
        expect(sameBytes(h.messageId, before.messageId)).toBe(true);
        expect(sameBytes(sealed.frame.body, sealed.body)).toBe(true);

        // 9.1, 9.11: opening the built frame directly returns the plaintext.
        const frameBodyBefore = sealed.frame.body.slice();
        const direct = await openBody(sealed.key, sealed.frame);
        expect(direct.ok).toBe(true);
        if (!direct.ok) return;
        expect(sameBytes(direct.value, before.plaintext)).toBe(true);
        // 9.10: a new array of body.length - TAG_LEN bytes that does not alias the Body.
        expect(direct.value.length).toBe(sealed.frame.body.length - TAG_LEN);
        expect(direct.value.buffer).not.toBe(sealed.frame.body.buffer);
        expect(sameBytes(sealed.frame.body, frameBodyBefore)).toBe(true);

        // 9.11: the same after encodeFrame then decodeFrame.
        const decoded = decodeFrame(sealed.wire);
        expect(decoded.ok).toBe(true);
        if (!decoded.ok) return;
        const viaWire = await openBody(sealed.key, decoded.value);
        expect(viaWire.ok).toBe(true);
        if (!viaWire.ok) return;
        expect(sameBytes(viaWire.value, before.plaintext)).toBe(true);
        expect(viaWire.value.buffer).not.toBe(decoded.value.body.buffer);

        // 23.2: key bytes, message ID and plaintext are unchanged by every call.
        expect(sameBytes(c.rawKey, before.rawKey)).toBe(true);
        expect(sameBytes(c.messageId, before.messageId)).toBe(true);
        expect(sameBytes(c.plaintext, before.plaintext)).toBe(true);
      }),
      PARAMS,
    );
  });
});

// ---------------------------------------------------------------------------

/** (b): remove `count` bytes at `at`, or insert `extra` (1 to 16 bytes) at `at`. */
type BodyLengthChange =
  | { readonly kind: "shorten"; readonly at: number; readonly count: number }
  | {
      readonly kind: "lengthen";
      readonly at: number;
      readonly extra: Uint8Array;
    };

/**
 * One parameter set for each change (a) to (g) of Property 2. Each change is
 * applied on its own to a fresh copy of the same Sealed_Frame, so every run
 * checks all seven at the cost of one import and one encrypt. `total` and
 * `index` are null when no other valid value exists (index 15, or total 1).
 */
interface TamperPlan {
  readonly bodyByte: { readonly pos: number; readonly mask: number };
  readonly bodyLength: BodyLengthChange;
  readonly idByte: { readonly pos: number; readonly mask: number };
  readonly type: MessageType;
  readonly total: number | null;
  readonly index: number | null;
  readonly wireByte: { readonly pos: number; readonly mask: number };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function constantFromOrNull(
  values: readonly number[],
): fc.Arbitrary<number | null> {
  return values.length > 0 ? fc.constantFrom(...values) : fc.constant(null);
}

function tamperPlanArb(c: SealCase): fc.Arbitrary<TamperPlan> {
  const bodyLen = c.plaintext.length + TAG_LEN;
  const wireLen = frameOverhead(c.total) + bodyLen;
  const headerLen = headerLength(c.total);

  const shortenArb: fc.Arbitrary<BodyLengthChange> = fc
    .integer({ min: 1, max: bodyLen })
    .chain((count) =>
      fc
        .nat(bodyLen - count)
        .map((at) => ({ kind: "shorten" as const, at, count })),
    );
  const lengthenArb: fc.Arbitrary<BodyLengthChange> = fc.record({
    kind: fc.constant("lengthen" as const),
    at: fc.nat(bodyLen),
    extra: fc.uint8Array({ minLength: 1, maxLength: 16 }),
  });

  // (g) positions: 0 and 2 to wireLen - 3 (skip hop-and-ttl byte 1 and the CRC).
  // Header bytes are drawn as often as the whole range, so the flag, type and
  // frame-index bits are hit in most runs, not only in about 10 of 140.
  const toWirePos = (p: number): number => (p === 0 ? 0 : p + 1);
  const wirePosArb = fc.oneof(
    fc.nat(headerLen - 2).map(toWirePos),
    fc.nat(wireLen - 4).map(toWirePos),
  );

  return fc.record({
    bodyByte: fc.record({ pos: fc.nat(bodyLen - 1), mask: maskArb }),
    bodyLength: fc.oneof(shortenArb, lengthenArb),
    idByte: fc.record({ pos: fc.nat(MESSAGE_ID_LEN - 1), mask: maskArb }),
    type: fc.constantFrom(
      ...([0, 1, 2, 3, 4, 5] as const).filter((t) => t !== c.type),
    ),
    total: constantFromOrNull(
      range(c.index + 1, MAX_FRAMES).filter((t) => t !== c.total),
    ),
    index: constantFromOrNull(
      range(0, c.total - 1).filter((i) => i !== c.index),
    ),
    wireByte: fc.record({ pos: wirePosArb, mask: maskArb }),
  });
}

const tamperCaseArb = sealCaseArb.chain((c) =>
  tamperPlanArb(c).map((plan) => ({ c, plan })),
);

function applyBodyLength(
  body: Uint8Array,
  change: BodyLengthChange,
): Uint8Array {
  if (change.kind === "shorten") {
    const out = new Uint8Array(body.length - change.count);
    out.set(body.subarray(0, change.at), 0);
    out.set(body.subarray(change.at + change.count), change.at);
    return out;
  }
  const out = new Uint8Array(body.length + change.extra.length);
  out.set(body.subarray(0, change.at), 0);
  out.set(change.extra, change.at);
  out.set(body.subarray(change.at), change.at + change.extra.length);
  return out;
}

describe("Property 2: Tamper is detected", () => {
  /**
   * Feature: crypto, Property 2: Tamper is detected
   * **Validates: Requirements 9.5, 9.12, 17.10, 23.3**
   */
  it(
    "every single change to the body, ID, type, total, index or a CRC-fixed wire byte fails to open",
    async () => {
      await fc.assert(
        fc.asyncProperty(tamperCaseArb, async ({ c, plan }) => {
          const sealed = await buildSealed(c);
          const { key, frame, wire } = sealed;

          // Control: the untouched frame opens, so the failures below come from
          // the change and not from a broken setup.
          const control = await openBody(key, frame);
          expect(control.ok, "untouched frame does not open").toBe(true);

          // (a) one body byte XOR 1 to 255. 9.5, 9.12: OPEN_FAILED.
          expectOpenError(
            await openBody(
              key,
              withBody(
                frame,
                xorAt(frame.body, plan.bodyByte.pos, plan.bodyByte.mask),
              ),
            ),
            ["OPEN_FAILED"],
            "(a) body byte",
          );

          // (b) body shortened by 1 to its length, or lengthened by 1 to 16 bytes.
          // Below TAG_LEN bytes the length check (9.4) runs first.
          const resized = applyBodyLength(frame.body, plan.bodyLength);
          expectOpenError(
            await openBody(key, withBody(frame, resized)),
            [resized.length < TAG_LEN ? "BODY_TOO_SHORT" : "OPEN_FAILED"],
            `(b) body ${plan.bodyLength.kind}`,
          );

          // (c) one message ID byte XOR 1 to 255. 17.10: OPEN_FAILED (AAD and IV).
          expectOpenError(
            await openBody(
              key,
              withHeader(frame, {
                messageId: xorAt(
                  frame.header.messageId,
                  plan.idByte.pos,
                  plan.idByte.mask,
                ),
              }),
            ),
            ["OPEN_FAILED"],
            "(c) message ID byte",
          );

          // (d) type set to another value 0 to 5. 17.10: OPEN_FAILED (AAD).
          expectOpenError(
            await openBody(key, withHeader(frame, { type: plan.type })),
            ["OPEN_FAILED"],
            `(d) type ${c.type} -> ${plan.type}`,
          );

          // (e) total set to another value 1 to 16 above index. 17.10: OPEN_FAILED (AAD).
          if (plan.total !== null) {
            expectOpenError(
              await openBody(key, withHeader(frame, { total: plan.total })),
              ["OPEN_FAILED"],
              `(e) total ${c.total} -> ${plan.total}`,
            );
          }

          // (f) index set to another value below total. 17.10: OPEN_FAILED (IV).
          if (plan.index !== null) {
            expectOpenError(
              await openBody(key, withHeader(frame, { index: plan.index })),
              ["OPEN_FAILED"],
              `(f) index ${c.index} -> ${plan.index}`,
            );
          }

          // (g) one wire byte (not hop-and-ttl, not CRC) XOR 1 to 255, CRC
          // recomputed: decodeFrame rejects it, or openBody fails.
          const forged = recomputeCrc(
            xorAt(wire, plan.wireByte.pos, plan.wireByte.mask),
          );
          const decoded = decodeFrame(forged);
          if (decoded.ok) {
            expectOpenError(
              await openBody(key, decoded.value),
              [
                "OPEN_FAILED",
                "NOT_ENCRYPTED",
                "BODY_TOO_SHORT",
                "BAD_FRAME_INDEX",
              ],
              `(g) wire byte ${plan.wireByte.pos}`,
            );
          }

          // The sealed frame and wire were never changed in place.
          expect(sameBytes(frame.body, sealed.body)).toBe(true);
          const reencoded = encodeFrame(frame);
          expect(reencoded.ok && sameBytes(reencoded.value, wire)).toBe(true);
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** Single-frame seal inputs for the relay loop: total 1, index 0, any sealable type. */
const singleSealCaseArb: fc.Arbitrary<SealCase> = fc
  .record({
    rawKey: keyArb,
    messageId: messageIdArb,
    type: sealTypeArb,
    hop: hopArb,
    ttl: ttlArb,
    plaintext: plaintextArb(sealCapacity(1)),
  })
  .map((r) => ({ ...r, total: 1, index: 0 }));

/** Most relayWire passes any wire can take: TTL and hop are 4 bits each. */
const MAX_RELAY_PASSES = 15;

describe("Property 3: Relay invariance", () => {
  /**
   * Feature: crypto, Property 3: Relay invariance
   * **Validates: Requirements 9.8, 17.5, 17.9, 23.4**
   */
  it(
    "patchRouting to any hop and TTL keeps ID, type, total, index and body, and the frame opens to the plaintext",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          sealCaseArb,
          hopArb,
          ttlArb,
          async (c, newHop, newTtl) => {
            const { key, frame, wire } = await buildSealed(c);
            const wireBefore = wire.slice();

            const patched = patchRouting(wire, newHop, newTtl);
            expect(patched.ok, "patchRouting refused a valid wire").toBe(true);
            if (!patched.ok) return;
            // patchRouting returns a copy and leaves the heard wire unchanged.
            expect(sameBytes(wire, wireBefore)).toBe(true);

            const decoded = decodeFrame(patched.value);
            expect(decoded.ok, "patched wire does not decode").toBe(true);
            if (!decoded.ok) return;
            const h = decoded.value.header;
            expect(h.hop).toBe(newHop);
            expect(h.ttl).toBe(newTtl);
            expect(h.type).toBe(frame.header.type);
            expect(h.total).toBe(frame.header.total);
            expect(h.index).toBe(frame.header.index);
            expect(h.encrypted).toBe(true);
            expect(sameBytes(h.messageId, frame.header.messageId)).toBe(true);
            expect(sameBytes(decoded.value.body, frame.body)).toBe(true);

            // 9.8, 17.9: hop, TTL and CRC are outside the authenticated data.
            const opened = await openBody(key, decoded.value);
            expect(opened.ok, "patched frame does not open").toBe(true);
            if (!opened.ok) return;
            expect(sameBytes(opened.value, c.plaintext)).toBe(true);
          },
        ),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 3: Relay invariance
   * **Validates: Requirements 9.8, 17.5, 17.9, 23.4**
   */
  it(
    "relayWire until refusal makes no crypto.subtle call, keeps the body, and every relayed wire opens",
    async () => {
      await fc.assert(
        fc.asyncProperty(singleSealCaseArb, async (c) => {
          // Seal before the recording seam goes in, so only the relay loop is recorded.
          const { key, frame, wire } = await buildSealed(c);

          const relayed: Uint8Array[] = [];
          let refusal: string | null = null;
          const seam = installRecordingCrypto();
          try {
            let current = wire;
            for (let pass = 0; pass < MAX_RELAY_PASSES + 1; pass++) {
              const next = relayWire(current);
              if (!next.ok) {
                refusal = next.error.code;
                break;
              }
              relayed.push(next.value);
              current = next.value;
            }
          } finally {
            seam.restore();
          }

          // 17.5: the relay needs no key, so it reaches no crypto.subtle method.
          expect(seam.calls, "relay loop called crypto.subtle").toEqual([]);

          // The loop stops with a refusal within 15 passes, after exactly
          // min(ttl, 15 - hop) relays.
          expect(["NO_HOPS_LEFT", "HOP_LIMIT"]).toContain(refusal);
          expect(relayed.length).toBe(Math.min(c.ttl, MAX_HOP - c.hop));
          expect(relayed.length).toBeLessThanOrEqual(MAX_RELAY_PASSES);

          // 9.8, 17.9: every wire returned ok decodes to the same message and
          // opens with the same key to the original plaintext.
          for (const [i, w] of relayed.entries()) {
            const decoded = decodeFrame(w);
            expect(decoded.ok, `pass ${i + 1} does not decode`).toBe(true);
            if (!decoded.ok) return;
            const h = decoded.value.header;
            expect(h.hop).toBe(c.hop + i + 1);
            expect(h.ttl).toBe(c.ttl - i - 1);
            expect(h.type).toBe(c.type);
            expect(sameBytes(h.messageId, frame.header.messageId)).toBe(true);
            // 17.5: the body sent is byte-for-byte the body heard.
            expect(sameBytes(decoded.value.body, frame.body)).toBe(true);

            const opened = await openBody(key, decoded.value);
            expect(opened.ok, `pass ${i + 1} does not open`).toBe(true);
            if (!opened.ok) return;
            expect(sameBytes(opened.value, c.plaintext)).toBe(true);
          }
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** A seal case and an opening key's raw bytes that differ from the sealing key. */
interface WrongKeyCase {
  readonly c: SealCase;
  readonly wrongRaw: Uint8Array;
  readonly label: string;
}

/** Generator 1: an independent random Group_Key, filtered to differ from the sealing key. */
const independentWrongKeyArb: fc.Arbitrary<WrongKeyCase> = fc
  .tuple(sealCaseArb, keyArb)
  .filter(([c, wrongRaw]) => !sameBytes(c.rawKey, wrongRaw))
  .map(([c, wrongRaw]) => ({ c, wrongRaw, label: "independent key" }));

/** Generator 2: the sealing key with exactly one of its 128 bits flipped. */
const bitFlipWrongKeyArb: fc.Arbitrary<WrongKeyCase> = fc
  .tuple(sealCaseArb, fc.nat(GROUP_KEY_LEN * 8 - 1))
  .map(([c, bit]) => ({
    c,
    wrongRaw: xorAt(c.rawKey, bit >> 3, 1 << (bit & 7)),
    label: `bit ${bit} flipped`,
  }));

/**
 * Opens the sealed frame with the wrong key, directly and after encodeFrame
 * then decodeFrame, and checks both fail with OPEN_FAILED and no plaintext.
 * The right key opening the same frame is the control.
 */
async function checkWrongKey({ c, wrongRaw, label }: WrongKeyCase) {
  // Guard: the generators must never hand back the sealing key.
  expect(
    sameBytes(wrongRaw, c.rawKey),
    `${label}: key equals sealing key`,
  ).toBe(false);
  const sealedRawBefore = c.rawKey.slice();

  const { key, frame, wire } = await buildSealed(c);
  const wrongKey = await importOrFail(wrongRaw);

  const control = await openBody(key, frame);
  expect(control.ok, "sealing key does not open the frame").toBe(true);

  // 9.5, 9.12: a different key fails the tag check, with no plaintext.
  expectOpenError(await openBody(wrongKey, frame), ["OPEN_FAILED"], label);

  const decoded = decodeFrame(wire);
  expect(decoded.ok, "sealed wire does not decode").toBe(true);
  if (!decoded.ok) return;
  expectOpenError(
    await openBody(wrongKey, decoded.value),
    ["OPEN_FAILED"],
    `${label} after decodeFrame`,
  );

  // The sealing key bytes were not changed by building the wrong key.
  expect(sameBytes(c.rawKey, sealedRawBefore)).toBe(true);
}

describe("Property 4: Wrong key fails", () => {
  /**
   * Feature: crypto, Property 4: Wrong key fails
   * **Validates: Requirements 9.5, 9.12, 23.5**
   */
  it(
    "an independent random key that differs from the sealing key fails with OPEN_FAILED",
    async () => {
      await fc.assert(
        fc.asyncProperty(independentWrongKeyArb, checkWrongKey),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 4: Wrong key fails
   * **Validates: Requirements 9.5, 9.12, 23.5**
   */
  it(
    "the sealing key with one of its 128 bits flipped fails with OPEN_FAILED",
    async () => {
      await fc.assert(
        fc.asyncProperty(bitFlipWrongKeyArb, checkWrongKey),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** IV length in bytes: message ID (8) || frame index as a 4-byte big-endian integer. */
const IV_LEN = 12;
/** AAD length in bytes: message ID (8) || type (1) || total - 1 (1). */
const AAD_LEN = 10;

/** The IV layout of the design, built by hand: ID, then index as 4 bytes big-endian. */
function referenceIv(
  messageId: Uint8Array,
  index: number,
): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(IV_LEN);
  iv.set(messageId, 0);
  iv[8] = (index >>> 24) & 0xff;
  iv[9] = (index >>> 16) & 0xff;
  iv[10] = (index >>> 8) & 0xff;
  iv[11] = index & 0xff;
  return iv;
}

/** The AAD layout of frame-protocol `aadFor`, built by hand: ID, then type, then total - 1. */
function referenceAad(
  messageId: Uint8Array,
  type: number,
  total: number,
): Uint8Array<ArrayBuffer> {
  const aad = new Uint8Array(AAD_LEN);
  aad.set(messageId, 0);
  aad[8] = type;
  aad[9] = total - 1;
  return aad;
}

/** The bytes a BufferSource argument views, or null when it is neither an ArrayBuffer nor a view. */
function bytesOf(source: unknown): Uint8Array | null {
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  return null;
}

describe("Property 5: Seal output equals a reference AES-GCM call", () => {
  /**
   * Feature: crypto, Property 5: Seal output equals a reference AES-GCM call
   * **Validates: Requirements 8.3, 17.1, 17.2, 17.3, 17.8, 23.6**
   */
  it(
    "sealBody makes one AES-GCM encrypt with the 12-byte IV, 10-byte AAD and tagLength 128, and returns what a direct call returns",
    async () => {
      await fc.assert(
        fc.asyncProperty(sealCaseArb, async (c) => {
          const expectedIv = referenceIv(c.messageId, c.index);
          const expectedAad = referenceAad(c.messageId, c.type, c.total);

          // The frame-protocol Crypto_Inputs match the hand-built layouts.
          const iv = ivFor(c.messageId, c.index);
          const aad = aadFor({
            messageId: c.messageId,
            type: c.type,
            total: c.total,
          });
          expect(iv.ok && sameBytes(iv.value, expectedIv), "ivFor layout").toBe(
            true,
          );
          expect(
            aad.ok && sameBytes(aad.value, expectedAad),
            "aadFor layout",
          ).toBe(true);

          // Import before the seam goes in, so sealBody's encrypt is the only call recorded.
          const key = await importOrFail(c.rawKey);
          const header = {
            messageId: c.messageId,
            type: c.type,
            total: c.total,
            index: c.index,
          };
          const seam = installRecordingCrypto();
          let sealed: Awaited<ReturnType<typeof sealBody>>;
          try {
            sealed = await sealBody(key, header, c.plaintext);
          } finally {
            seam.restore();
          }
          expect(sealed.ok, "sealBody failed").toBe(true);
          if (!sealed.ok) return;

          // 8.3, 17.1, 17.2, 17.3, 17.8: exactly one encrypt, with these parameters.
          expect(seam.calls.map((call) => call.method)).toEqual(["encrypt"]);
          const [params, usedKey, data] = seam.calls[0]?.args ?? [];
          expect(usedKey).toBe(key);
          expect(
            sameBytes(bytesOf(data) ?? new Uint8Array(), c.plaintext),
          ).toBe(true);
          const p = params as AesGcmParams;
          expect(p.name).toBe("AES-GCM");
          expect(p.tagLength).toBe(128);
          const recordedIv = bytesOf(p.iv);
          const recordedAad = bytesOf(p.additionalData);
          expect(recordedIv?.length, "IV length").toBe(IV_LEN);
          expect(recordedAad?.length, "AAD length").toBe(AAD_LEN);
          expect(sameBytes(recordedIv ?? new Uint8Array(), expectedIv)).toBe(
            true,
          );
          expect(sameBytes(recordedAad ?? new Uint8Array(), expectedAad)).toBe(
            true,
          );

          // 23.6: a direct WebCrypto call with the hand-built inputs gives the same body.
          const refKey = await crypto.subtle.importKey(
            "raw",
            c.rawKey.slice(),
            { name: "AES-GCM", length: 128 },
            false,
            ["encrypt"],
          );
          const reference = new Uint8Array(
            await crypto.subtle.encrypt(
              {
                name: "AES-GCM",
                iv: expectedIv,
                additionalData: expectedAad,
                tagLength: 128,
              },
              refKey,
              c.plaintext.slice(),
            ),
          );
          expect(reference.length).toBe(c.plaintext.length + TAG_LEN);
          expect(sameBytes(sealed.value, reference)).toBe(true);
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** Characters of 2, 3 and 4 UTF-8 bytes. */
const MULTI_BYTE_CHARS = ["é", "ж", "€", "語", "😀", "🛰"] as const;
/** Characters of 1 to 4 UTF-8 bytes, so character count and byte count differ. */
const UTF8_CHARS = ["a", "Z", "7", " ", ...MULTI_BYTE_CHARS] as const;

const utf8Encoder = new TextEncoder();

/**
 * UTF-8 text encoded to exactly `n` bytes: characters drawn from `charset`
 * are appended while they fit, then ASCII "a" fills the rest. Every byte
 * array is whole characters, so it decodes back to the text. With
 * MULTI_BYTE_CHARS the character count is far below `n` (at most n / 2 plus
 * the 0 to 3 filler bytes), so a text of capacity + 1 bytes or more can have
 * fewer characters than the capacity.
 */
function utf8BytesArb(
  n: number,
  charset: readonly string[] = UTF8_CHARS,
): fc.Arbitrary<Uint8Array> {
  return fc
    .array(fc.constantFrom(...charset), { minLength: n, maxLength: n })
    .map((chars) => {
      let text = "";
      let used = 0;
      for (const ch of chars) {
        const len = utf8Encoder.encode(ch).length;
        if (used + len > n) break;
        text += ch;
        used += len;
      }
      text += "a".repeat(n - used);
      return utf8Encoder.encode(text);
    });
}

/** Byte lengths from `min` to `max`, with both ends always reachable. */
function lengthArb(min: number, max: number): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 1, arbitrary: fc.constantFrom(min, max) },
    { weight: 4, arbitrary: fc.integer({ min, max }) },
  );
}

/** A seal header with a plaintext of capacity + 1 to GGWAVE_MAX_PAYLOAD bytes. */
interface OverLongCase {
  readonly rawKey: Uint8Array;
  readonly messageId: Uint8Array;
  readonly type: MessageType;
  readonly total: number;
  readonly index: number;
  readonly plaintext: Uint8Array;
}

const overLongCaseArb: fc.Arbitrary<OverLongCase> = fc
  .record({
    rawKey: keyArb,
    messageId: messageIdArb,
    type: sealTypeArb,
    total: totalArb,
  })
  .chain((base) => {
    const cap = sealCapacity(base.total);
    return fc
      .record({
        index: fc.nat(base.total - 1),
        plaintext: lengthArb(cap + 1, GGWAVE_MAX_PAYLOAD).chain((n) =>
          fc.oneof(
            fc.uint8Array({ minLength: n, maxLength: n }),
            utf8BytesArb(n),
            // Fewer characters than the capacity, more bytes than it.
            utf8BytesArb(n, MULTI_BYTE_CHARS),
          ),
        ),
      })
      .map((rest) => ({ ...base, ...rest }));
  });

describe("Property 6: Seal length guard", () => {
  /**
   * Feature: crypto, Property 6: Seal length guard
   * **Validates: Requirements 8.4, 23.17**
   */
  it(
    "a plaintext of capacity + 1 to 140 bytes returns PLAINTEXT_TOO_LONG with no crypto.subtle call, and exactly capacity bytes is sealed",
    async () => {
      await fc.assert(
        fc.asyncProperty(overLongCaseArb, async (c) => {
          const cap = sealCapacity(c.total);
          expect(cap).toBe(c.total > 1 ? 111 : 112);
          expect(c.plaintext.length).toBeGreaterThan(cap);
          expect(c.plaintext.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);

          const plaintextBefore = c.plaintext.slice();
          const messageIdBefore = c.messageId.slice();
          const header = {
            messageId: c.messageId,
            type: c.type,
            total: c.total,
            index: c.index,
          };
          const atCap = c.plaintext.slice(0, cap);

          // Import before the seam goes in, so only sealBody's calls are recorded.
          const key = await importOrFail(c.rawKey);

          // 8.4, 23.17: over capacity fails before any crypto.subtle call.
          const seam = installRecordingCrypto();
          let tooLong: Awaited<ReturnType<typeof sealBody>>;
          try {
            tooLong = await sealBody(key, header, c.plaintext);
          } finally {
            seam.restore();
          }
          expect(tooLong.ok, "over-capacity plaintext was sealed").toBe(false);
          if (tooLong.ok) return;
          expect(tooLong.error.code).toBe("PLAINTEXT_TOO_LONG");
          expect("value" in tooLong, "failed Result carries a value").toBe(
            false,
          );
          expect(seam.calls, "length guard reached crypto.subtle").toEqual([]);

          // 8.4: exactly capacity bytes is accepted, with one encrypt call.
          const boundary = installRecordingCrypto();
          let accepted: Awaited<ReturnType<typeof sealBody>>;
          try {
            accepted = await sealBody(key, header, atCap);
          } finally {
            boundary.restore();
          }
          expect(accepted.ok, "capacity-length plaintext was refused").toBe(
            true,
          );
          if (!accepted.ok) return;
          expect(accepted.value.length).toBe(cap + TAG_LEN);
          expect(boundary.calls.map((call) => call.method)).toEqual([
            "encrypt",
          ]);

          // Inputs are unchanged by both calls.
          expect(sameBytes(c.plaintext, plaintextBefore)).toBe(true);
          expect(sameBytes(c.messageId, messageIdBefore)).toBe(true);
          expect(header.type).toBe(c.type);
          expect(header.total).toBe(c.total);
          expect(header.index).toBe(c.index);
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/**
 * Calls `f` and requires it to return a Promise that resolves. A synchronous
 * throw or a rejection fails the property with `label` in the message.
 */
async function mustResolve<T>(label: string, f: () => Promise<T>): Promise<T> {
  let p: Promise<T>;
  try {
    p = f();
  } catch (e) {
    throw new Error(`${label} threw synchronously: ${String(e)}`);
  }
  expect(p, `${label} did not return a Promise`).toBeInstanceOf(Promise);
  try {
    return await p;
  } catch (e) {
    throw new Error(`${label} rejected: ${String(e)}`);
  }
}

/** A Result is either ok with a value, or not ok with an error code and no value. */
function expectResultShape(r: { readonly ok: boolean }, label: string): void {
  expect(typeof r.ok, `${label}: ok is not a boolean`).toBe("boolean");
  if (r.ok) {
    expect("value" in r, `${label}: ok Result has no value`).toBe(true);
  } else {
    expect("value" in r, `${label}: failed Result carries a value`).toBe(false);
    const error = (r as { error?: { code?: unknown } }).error;
    expect(typeof error?.code, `${label}: no error code`).toBe("string");
  }
}

/**
 * The recording seam for one call. When `subtleFails` is true, `method`
 * rejects (as real WebCrypto reports failure); the call is recorded either way.
 */
function seamFor(subtleFails: boolean, method: SubtleMethod): RecordingCrypto {
  return subtleFails ? failingSubtle(method) : installRecordingCrypto();
}

/** Runs `f` with the seam installed and always restores the real `crypto`. */
async function withSeam<T>(
  seam: RecordingCrypto,
  f: () => Promise<T>,
): Promise<T> {
  try {
    return await f();
  } finally {
    seam.restore();
  }
}

function isIntIn(n: number, min: number, max: number): boolean {
  return Number.isInteger(n) && n >= min && n <= max;
}

/** The header checks shared by seal and open (Requirements 8.6 and 9.6), in order. */
function referenceHeaderCheck(h: {
  readonly messageId: Uint8Array;
  readonly type: number;
  readonly total: number;
  readonly index: number;
}): "BAD_ID_LENGTH" | "BAD_TYPE" | "BAD_FRAME_INDEX" | null {
  if (h.messageId.length !== MESSAGE_ID_LEN) return "BAD_ID_LENGTH";
  if (!isIntIn(h.type, 0, 5)) return "BAD_TYPE";
  if (!isIntIn(h.total, 1, MAX_FRAMES)) return "BAD_FRAME_INDEX";
  if (!isIntIn(h.index, 0, h.total - 1)) return "BAD_FRAME_INDEX";
  return null;
}

/** Reference model of `openBody` (Requirement 9.6). A random body never carries a valid tag. */
function referenceOpen(c: TotalityOpenCase): OpenErrorCode {
  if (!c.encrypted) return "NOT_ENCRYPTED";
  if (c.body.length < TAG_LEN) return "BODY_TOO_SHORT";
  return referenceHeaderCheck(c) ?? "OPEN_FAILED";
}

/** Reference model of `sealBody` (Requirement 8.6). Null means ok. */
function referenceSeal(c: TotalitySealCase): SealErrorCode | null {
  const header = referenceHeaderCheck(c);
  if (header !== null) return header;
  if (c.type === 4) return "KEY_OFFER_ENCRYPTED";
  if (c.plaintext.length > sealCapacity(c.total)) return "PLAINTEXT_TOO_LONG";
  return c.subtleFails ? "SEAL_FAILED" : null;
}

/** Reference model of `importGroupKey` (Requirement 8.1). Null means ok. */
function referenceImport(c: TotalityImportCase): ImportErrorCode | null {
  if (c.raw.length !== GROUP_KEY_LEN) return "BAD_KEY_LENGTH";
  return c.subtleFails ? "IMPORT_FAILED" : null;
}

/**
 * Reference model of `checkWords` (Requirements 2.5, 2.11). Name validity
 * comes from `validGroupNameBytes`, whose own rules Property 11 checks.
 */
function referenceCheckWords(
  c: TotalityCheckWordsCase,
): CheckWordsErrorCode | null {
  if (c.key.length !== GROUP_KEY_LEN) return "BAD_KEY_LENGTH";
  if (!validGroupNameBytes(c.name)) return "BAD_NAME";
  return c.subtleFails ? "DIGEST_FAILED" : null;
}

/** -1 to 17 (Requirement 23.8), plus a few non-integers. */
const looseCountArb = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: -1, max: MAX_FRAMES + 1 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY),
  },
);

/** 0 to 5 (Requirement 23.8) most of the time, plus values outside it or non-integers. */
const looseTypeArb = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: 0, max: 5 }) },
  { weight: 1, arbitrary: fc.constantFrom(-1, 6, 255, 2.5, Number.NaN) },
);

/** 0 to 16 bytes, with exactly MESSAGE_ID_LEN drawn often so later checks are reached. */
const looseMessageIdArb = fc.oneof(
  { weight: 3, arbitrary: messageIdArb },
  { weight: 1, arbitrary: fc.uint8Array({ minLength: 0, maxLength: 16 }) },
);

/** Byte arrays of `min` to `max` bytes with the listed lengths always reachable. */
function bytesWithEdgesArb(
  min: number,
  max: number,
  edges: readonly number[],
): fc.Arbitrary<Uint8Array> {
  return fc
    .oneof(
      { weight: 4, arbitrary: fc.integer({ min, max }) },
      { weight: 1, arbitrary: fc.constantFrom(...edges) },
    )
    .chain((n) => fc.uint8Array({ minLength: n, maxLength: n }));
}

/** WebCrypto rejects in about one run in four, so the *_FAILED codes are reached. */
const subtleFailsArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant(false) },
  { weight: 1, arbitrary: fc.constant(true) },
);

interface TotalityOpenCase {
  readonly encrypted: boolean;
  readonly type: number;
  readonly hop: number;
  readonly ttl: number;
  readonly messageId: Uint8Array;
  readonly total: number;
  readonly index: number;
  readonly body: Uint8Array;
  readonly subtleFails: boolean;
}

const totalityOpenCaseArb: fc.Arbitrary<TotalityOpenCase> = fc.record({
  encrypted: fc.oneof(
    { weight: 3, arbitrary: fc.constant(true) },
    { weight: 1, arbitrary: fc.constant(false) },
  ),
  type: looseTypeArb,
  hop: hopArb,
  ttl: ttlArb,
  messageId: looseMessageIdArb,
  total: looseCountArb,
  index: looseCountArb,
  body: bytesWithEdgesArb(0, 128, [0, TAG_LEN - 1, TAG_LEN, 128]),
  subtleFails: subtleFailsArb,
});

interface TotalitySealCase {
  readonly type: number;
  readonly messageId: Uint8Array;
  readonly total: number;
  readonly index: number;
  readonly plaintext: Uint8Array;
  readonly subtleFails: boolean;
}

const totalitySealCaseArb: fc.Arbitrary<TotalitySealCase> = fc.record({
  type: looseTypeArb,
  messageId: looseMessageIdArb,
  total: looseCountArb,
  index: looseCountArb,
  plaintext: bytesWithEdgesArb(0, GGWAVE_MAX_PAYLOAD, [
    0,
    111,
    112,
    113,
    GGWAVE_MAX_PAYLOAD,
  ]),
  subtleFails: subtleFailsArb,
});

interface TotalityImportCase {
  readonly raw: Uint8Array;
  readonly subtleFails: boolean;
}

/**
 * Keys of 0 to 32 bytes, exactly GROUP_KEY_LEN in about two runs in three.
 * Only a 16-byte key reaches crypto.subtle, and IMPORT_FAILED and
 * DIGEST_FAILED also need `subtleFails`. With the old edge mix about 9% of
 * keys had 16 bytes, so DIGEST_FAILED came up in under 1% of runs and the
 * all-codes check missed it in about one test run in five. Now 200 runs miss
 * it with odds near 1 in 100,000.
 */
const totalityKeyArb = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.uint8Array({
      minLength: GROUP_KEY_LEN,
      maxLength: GROUP_KEY_LEN,
    }),
  },
  { weight: 1, arbitrary: bytesWithEdgesArb(0, 32, [0, 15, 17, 32]) },
);

const totalityImportCaseArb: fc.Arbitrary<TotalityImportCase> = fc.record({
  raw: totalityKeyArb,
  subtleFails: subtleFailsArb,
});

interface TotalityCheckWordsCase {
  readonly key: Uint8Array;
  readonly name: Uint8Array;
  readonly subtleFails: boolean;
}

/** A Valid_Group_Name of 1 to 32 ASCII letters and digits. */
const asciiNameArb = fc
  .string({
    unit: fc.constantFrom(..."abcXYZ019"),
    minLength: 1,
    maxLength: 32,
  })
  .map((s) => utf8Encoder.encode(s));

/** Names of 0 to 40 bytes: valid ones, random bytes, and each kind of invalid name. */
const totalityNameArb = fc.oneof(
  { weight: 3, arbitrary: asciiNameArb },
  { weight: 2, arbitrary: fc.uint8Array({ minLength: 0, maxLength: 40 }) },
  { weight: 1, arbitrary: fc.constant(new Uint8Array(0)) },
  // Longer than GROUP_NAME_MAX (32) bytes.
  {
    weight: 1,
    arbitrary: fc
      .integer({ min: 33, max: 40 })
      .map((n) => utf8Encoder.encode("a".repeat(n))),
  },
  // Leading or trailing whitespace, a control character, an ill-formed byte.
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(" ab", "ab ", "a\u0001b", "a\nb")
      .map((s) => utf8Encoder.encode(s)),
  },
  { weight: 1, arbitrary: fc.constant(Uint8Array.of(0x61, 0xff, 0x62)) },
);

const totalityCheckWordsCaseArb: fc.Arbitrary<TotalityCheckWordsCase> =
  fc.record({
    key: totalityKeyArb,
    name: totalityNameArb,
    subtleFails: subtleFailsArb,
  });

/** Fixed raw key for the seal and open runs; the key plays no part in the check order. */
const TOTALITY_RAW_KEY = Uint8Array.from(
  { length: GROUP_KEY_LEN },
  (_, i) => i,
);

/**
 * Asserts every code in `expected` was returned by at least one run, so the
 * generators really reach each step of the check order.
 */
function expectAllCodesSeen(
  seen: ReadonlySet<string>,
  expected: readonly string[],
  label: string,
): void {
  for (const code of expected) {
    expect(seen.has(code), `${label}: no run returned ${code}`).toBe(true);
  }
}

describe("Property 7: Seal and open are total and check in order", () => {
  /**
   * Feature: crypto, Property 7: Seal and open are total and check in order
   * **Validates: Requirements 2.5, 2.11, 8.1, 8.5, 8.6, 9.3, 9.4, 9.6, 9.7, 9.9, 23.8**
   */
  it(
    "openBody resolves to the first failing code of NOT_ENCRYPTED, BODY_TOO_SHORT, BAD_ID_LENGTH, BAD_TYPE, BAD_FRAME_INDEX, OPEN_FAILED and leaves the frame unchanged",
    async () => {
      const key = await importOrFail(TOTALITY_RAW_KEY);
      const seen = new Set<string>();
      await fc.assert(
        fc.asyncProperty(totalityOpenCaseArb, async (c) => {
          const header = {
            version: 1,
            type: c.type,
            encrypted: c.encrypted,
            hop: c.hop,
            ttl: c.ttl,
            messageId: c.messageId,
            index: c.index,
            total: c.total,
          } as unknown as FrameHeader;
          const frame: Frame = { header, body: c.body };
          const headerBefore = {
            ...header,
            messageId: header.messageId.slice(),
          };
          const bodyBefore = c.body.slice();

          const seam = seamFor(c.subtleFails, "decrypt");
          const r = await withSeam(seam, () =>
            mustResolve("openBody", () => openBody(key, frame)),
          );

          // 9.7: a resolved Result; failures carry a code and no value.
          expectResultShape(r, "openBody");
          // 9.3, 9.4, 9.6: the first failing check in the stated order.
          const expected = referenceOpen(c);
          expect(r.ok, "openBody opened a random body").toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe(expected);
          seen.add(r.error.code);

          // 9.3, 9.4: early rejections never reach crypto.subtle; the last
          // step makes exactly one decrypt.
          expect(seam.calls.map((call) => call.method)).toEqual(
            expected === "OPEN_FAILED" ? ["decrypt"] : [],
          );

          // 9.9: the frame, its body and its message ID are unchanged.
          expect(frame.header).toBe(header);
          expect(frame.body).toBe(c.body);
          expect(header).toEqual(headerBefore);
          expect(sameBytes(c.body, bodyBefore)).toBe(true);
        }),
        PARAMS,
      );
      expectAllCodesSeen(
        seen,
        [
          "NOT_ENCRYPTED",
          "BODY_TOO_SHORT",
          "BAD_ID_LENGTH",
          "BAD_TYPE",
          "BAD_FRAME_INDEX",
          "OPEN_FAILED",
        ],
        "openBody",
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 7: Seal and open are total and check in order
   * **Validates: Requirements 8.5, 8.6, 9.7, 23.8**
   */
  it(
    "sealBody resolves to the first failing code of BAD_ID_LENGTH, BAD_TYPE, BAD_FRAME_INDEX, KEY_OFFER_ENCRYPTED, PLAINTEXT_TOO_LONG, SEAL_FAILED and leaves its arguments unchanged",
    async () => {
      const key = await importOrFail(TOTALITY_RAW_KEY);
      const seen = new Set<string>();
      await fc.assert(
        fc.asyncProperty(totalitySealCaseArb, async (c) => {
          const header = {
            messageId: c.messageId,
            type: c.type,
            total: c.total,
            index: c.index,
          } as unknown as Pick<
            FrameHeader,
            "messageId" | "type" | "index" | "total"
          >;
          const headerBefore = {
            ...header,
            messageId: header.messageId.slice(),
          };
          const plaintextBefore = c.plaintext.slice();

          const seam = seamFor(c.subtleFails, "encrypt");
          const r = await withSeam(seam, () =>
            mustResolve("sealBody", () => sealBody(key, header, c.plaintext)),
          );

          // 9.7: a resolved Result; failures carry a code and no value.
          expectResultShape(r, "sealBody");
          // 8.5, 8.6: the first failing check in the stated order.
          const expected = referenceSeal(c);
          if (expected === null) {
            expect(r.ok, "sealBody refused a valid header").toBe(true);
            if (r.ok) expect(r.value.length).toBe(c.plaintext.length + TAG_LEN);
            seen.add("ok");
          } else {
            expect(r.ok, `sealBody accepted; expected ${expected}`).toBe(false);
            if (!r.ok) {
              expect(r.error.code).toBe(expected);
              seen.add(r.error.code);
            }
          }

          // 8.5 and the checks before encrypt never reach crypto.subtle.
          const reachedEncrypt =
            expected === null || expected === "SEAL_FAILED";
          expect(seam.calls.map((call) => call.method)).toEqual(
            reachedEncrypt ? ["encrypt"] : [],
          );

          // Arguments are unchanged.
          expect(header).toEqual(headerBefore);
          expect(sameBytes(c.plaintext, plaintextBefore)).toBe(true);
        }),
        PARAMS,
      );
      expectAllCodesSeen(
        seen,
        [
          "BAD_ID_LENGTH",
          "BAD_TYPE",
          "BAD_FRAME_INDEX",
          "KEY_OFFER_ENCRYPTED",
          "PLAINTEXT_TOO_LONG",
          "SEAL_FAILED",
          "ok",
        ],
        "sealBody",
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 7: Seal and open are total and check in order
   * **Validates: Requirements 8.1, 23.8**
   */
  it(
    "importGroupKey resolves to BAD_KEY_LENGTH with no crypto.subtle call for any length but 16, else IMPORT_FAILED or a key",
    async () => {
      const seen = new Set<string>();
      await fc.assert(
        fc.asyncProperty(totalityImportCaseArb, async (c) => {
          const rawBefore = c.raw.slice();
          const seam = seamFor(c.subtleFails, "importKey");
          const r = await withSeam(seam, () =>
            mustResolve("importGroupKey", () => importGroupKey(c.raw)),
          );

          expectResultShape(r, "importGroupKey");
          const expected = referenceImport(c);
          if (expected === null) {
            expect(r.ok, "importGroupKey refused 16 bytes").toBe(true);
            seen.add("ok");
          } else {
            expect(r.ok, `importGroupKey accepted; expected ${expected}`).toBe(
              false,
            );
            if (!r.ok) {
              expect(r.error.code).toBe(expected);
              seen.add(r.error.code);
            }
          }

          // 8.1: a bad length never reaches crypto.subtle.
          expect(seam.calls.map((call) => call.method)).toEqual(
            expected === "BAD_KEY_LENGTH" ? [] : ["importKey"],
          );
          expect(sameBytes(c.raw, rawBefore)).toBe(true);
        }),
        PARAMS,
      );
      expectAllCodesSeen(
        seen,
        ["BAD_KEY_LENGTH", "IMPORT_FAILED", "ok"],
        "importGroupKey",
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 7: Seal and open are total and check in order
   * **Validates: Requirements 2.5, 2.11, 23.8**
   */
  it(
    "checkWords resolves to BAD_KEY_LENGTH before BAD_NAME before DIGEST_FAILED, with no crypto.subtle call for the first two",
    async () => {
      const seen = new Set<string>();
      await fc.assert(
        fc.asyncProperty(totalityCheckWordsCaseArb, async (c) => {
          const keyBefore = c.key.slice();
          const nameBefore = c.name.slice();
          const seam = seamFor(c.subtleFails, "digest");
          const r = await withSeam(seam, () =>
            mustResolve("checkWords", () => checkWords(c.key, c.name)),
          );

          expectResultShape(r, "checkWords");
          const expected = referenceCheckWords(c);
          if (expected === null) {
            expect(r.ok, "checkWords refused a valid key and name").toBe(true);
            if (r.ok) {
              expect(r.value).toHaveLength(4);
              for (const w of r.value) expect(WORD_LIST).toContain(w);
            }
            seen.add("ok");
          } else {
            expect(
              r.ok,
              `checkWords returned words; expected ${expected}`,
            ).toBe(false);
            if (!r.ok) {
              expect(r.error.code).toBe(expected);
              seen.add(r.error.code);
            }
          }

          // 2.5, 2.11: key and name checks never reach crypto.subtle.
          const reachedDigest =
            expected === null || expected === "DIGEST_FAILED";
          expect(seam.calls.map((call) => call.method)).toEqual(
            reachedDigest ? ["digest"] : [],
          );
          expect(sameBytes(c.key, keyBefore)).toBe(true);
          expect(sameBytes(c.name, nameBefore)).toBe(true);
        }),
        PARAMS,
      );
      expectAllCodesSeen(
        seen,
        ["BAD_KEY_LENGTH", "BAD_NAME", "DIGEST_FAILED", "ok"],
        "checkWords",
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** Lowercase hex of `bytes`, used to compare IVs and to key pairs. */
function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** One `sealBody` call of Property 8: the message ID and frame index it seals under. */
interface IvPair {
  readonly messageId: Uint8Array;
  readonly index: number;
}

/**
 * 3 to 50 distinct (message ID, index) pairs. The ID pool is an anchor ID,
 * 1 to 3 near-miss IDs that differ from the anchor in exactly one byte, and
 * 0 to 3 more random IDs. Forced pairs always include the anchor at two
 * different indexes (shared ID) and every other pool ID at the anchor's first
 * index (shared index, near-misses included). Random extra pairs from the
 * pool fill the rest. Exact duplicate pairs are removed.
 */
const ivPairsArb: fc.Arbitrary<IvPair[]> = fc
  .record({
    anchor: messageIdArb,
    nearMisses: fc.array(
      fc.record({ pos: fc.nat(MESSAGE_ID_LEN - 1), mask: maskArb }),
      { minLength: 1, maxLength: 3 },
    ),
    others: fc.array(messageIdArb, { maxLength: 3 }),
    i: fc.nat(MAX_FRAMES - 1),
    jOffset: fc.integer({ min: 1, max: MAX_FRAMES - 1 }),
  })
  .chain(({ anchor, nearMisses, others, i, jOffset }) => {
    // The pool, deduplicated so a random ID equal to a near-miss counts once.
    const byHex = new Map<string, Uint8Array>();
    for (const id of [
      anchor,
      ...nearMisses.map((n) => xorAt(anchor, n.pos, n.mask)),
      ...others,
    ]) {
      byHex.set(hexOf(id), id);
    }
    const pool = [...byHex.values()];
    const j = (i + jOffset) % MAX_FRAMES;

    const forced: IvPair[] = [
      { messageId: anchor, index: i },
      { messageId: anchor, index: j },
      ...pool.slice(1).map((messageId) => ({ messageId, index: i })),
    ];

    return fc
      .array(
        fc.record({
          id: fc.nat(pool.length - 1),
          index: fc.nat(MAX_FRAMES - 1),
        }),
        { maxLength: 50 },
      )
      .map((extra) => {
        const pairs = new Map<string, IvPair>();
        const candidates = [
          ...forced,
          ...extra.flatMap((e) => {
            const messageId = pool[e.id];
            return messageId === undefined
              ? []
              : [{ messageId, index: e.index }];
          }),
        ];
        for (const p of candidates) {
          const k = `${hexOf(p.messageId)}:${p.index}`;
          if (!pairs.has(k)) pairs.set(k, p);
        }
        return [...pairs.values()].slice(0, 50);
      });
  });

describe("Property 8: IVs never repeat", () => {
  /**
   * Feature: crypto, Property 8: IVs never repeat
   * **Validates: Requirements 17.2, 23.16**
   */
  it(
    "3 to 50 sealBody calls over distinct (message ID, index) pairs pass 12-byte IVs equal to ivFor, and no two are equal",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          keyArb,
          sealTypeArb,
          fc.uint8Array({ maxLength: 16 }),
          ivPairsArb,
          async (rawKey, type, plaintext, pairs) => {
            // The generator's own guarantees: 3 to 50 pairs, none repeated.
            expect(pairs.length).toBeGreaterThanOrEqual(3);
            expect(pairs.length).toBeLessThanOrEqual(50);
            const pairKeys = pairs.map(
              (p) => `${hexOf(p.messageId)}:${p.index}`,
            );
            expect(new Set(pairKeys).size).toBe(pairs.length);

            // Import before the seam goes in, so only sealBody's encrypts are recorded.
            const key = await importOrFail(rawKey);
            const recorded: string[] = [];
            const seam = installRecordingCrypto();
            try {
              for (const [n, p] of pairs.entries()) {
                const sealed = await sealBody(
                  key,
                  {
                    messageId: p.messageId,
                    type,
                    total: MAX_FRAMES,
                    index: p.index,
                  },
                  plaintext,
                );
                expect(sealed.ok, `sealBody failed for pair ${n}`).toBe(true);

                // One new encrypt per call. The IV is read right away, so a
                // buffer reused by a later call cannot change what is compared.
                expect(seam.calls.length, `calls after pair ${n}`).toBe(n + 1);
                const call = seam.calls[n];
                if (call === undefined)
                  throw new Error(`no call for pair ${n}`);
                expect(call.method).toBe("encrypt");
                const iv = bytesOf((call.args[0] as AesGcmParams).iv);
                expect(iv?.length, `IV length for pair ${n}`).toBe(IV_LEN);
                recorded.push(hexOf(iv ?? new Uint8Array()));
              }
            } finally {
              seam.restore();
            }

            // 17.2: each IV is the hand-built ID || 4-byte big-endian index,
            // and equals ivFor for the same pair.
            for (const [n, p] of pairs.entries()) {
              const expected = hexOf(referenceIv(p.messageId, p.index));
              expect(recorded[n], `IV of pair ${n}`).toBe(expected);
              const derived = ivFor(p.messageId, p.index);
              expect(derived.ok && hexOf(derived.value)).toBe(expected);
            }

            // 23.16: no two recorded IVs are equal.
            expect(new Set(recorded).size, "an IV repeated").toBe(pairs.length);
          },
        ),
        // Up to 50 encrypts per run, so fewer runs than PARAMS (still at least 100).
        { ...PARAMS, numRuns: 100 },
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------

/** The header fields of a SealCase, as `sealBody` takes them. */
function sealHeaderOf(c: SealCase) {
  return {
    messageId: c.messageId,
    type: c.type,
    total: c.total,
    index: c.index,
  };
}

/**
 * Feature: crypto, Property 22: WebCrypto failures resolve as Results
 * (the `importGroupKey`, `sealBody` and `openBody` part; `checkWords` is in
 * check-words.prop.test.ts). Each input passes every check before the
 * WebCrypto call, so the stubbed rejection is the only cause of failure.
 * Keys and Sealed_Frames are built with the real `crypto` before the stub
 * goes in, and the stub is always restored before the assertions.
 */
describe("Property 22: WebCrypto failures resolve as Results", () => {
  /**
   * Feature: crypto, Property 22: WebCrypto failures resolve as Results
   * **Validates: Requirements 8.1, 23.21**
   */
  it(
    "a rejecting importKey makes importGroupKey resolve to IMPORT_FAILED, and the same raw key imports once restored",
    async () => {
      await fc.assert(
        fc.asyncProperty(keyArb, async (raw) => {
          const realCrypto = globalThis.crypto;
          const rawBefore = raw.slice();

          const seam = failingSubtle("importKey");
          const r = await withSeam(seam, () =>
            mustResolve("importGroupKey", () => importGroupKey(raw)),
          );
          expect(globalThis.crypto, "crypto not restored").toBe(realCrypto);

          expectResultShape(r, "importGroupKey");
          expect(r.ok, "importGroupKey returned a key").toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe("IMPORT_FAILED");
          expect(seam.calls.map((call) => call.method)).toEqual(["importKey"]);
          expect(sameBytes(raw, rawBefore)).toBe(true);

          // No broken subtle is cached: the same bytes import with the real crypto.
          const again = await importGroupKey(raw);
          expect(again.ok, "import fails after restore").toBe(true);
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 22: WebCrypto failures resolve as Results
   * **Validates: Requirements 8.6, 9.7, 23.21**
   */
  it(
    "a rejecting encrypt makes sealBody resolve to SEAL_FAILED, and the same inputs seal once restored",
    async () => {
      await fc.assert(
        fc.asyncProperty(sealCaseArb, async (c) => {
          const realCrypto = globalThis.crypto;
          const before = snapshot(c);
          const key = await importOrFail(c.rawKey);
          const header = sealHeaderOf(c);

          const seam = failingSubtle("encrypt");
          const r = await withSeam(seam, () =>
            mustResolve("sealBody", () => sealBody(key, header, c.plaintext)),
          );
          expect(globalThis.crypto, "crypto not restored").toBe(realCrypto);

          expectResultShape(r, "sealBody");
          expect(r.ok, "sealBody returned a body").toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe("SEAL_FAILED");
          expect(seam.calls.map((call) => call.method)).toEqual(["encrypt"]);
          expect(seam.calls[0]?.args[1]).toBe(key);

          // Arguments are unchanged.
          expect(header).toEqual(sealHeaderOf(c));
          expect(sameBytes(c.messageId, before.messageId)).toBe(true);
          expect(sameBytes(c.plaintext, before.plaintext)).toBe(true);

          const again = await sealBody(key, header, c.plaintext);
          expect(again.ok, "seal fails after restore").toBe(true);
          if (again.ok) {
            expect(again.value.length).toBe(c.plaintext.length + TAG_LEN);
          }
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );

  /**
   * Feature: crypto, Property 22: WebCrypto failures resolve as Results
   * **Validates: Requirements 9.5, 9.7, 23.21**
   */
  it(
    "a rejecting decrypt makes openBody resolve to OPEN_FAILED on a valid Sealed_Frame, and the frame opens once restored",
    async () => {
      await fc.assert(
        fc.asyncProperty(sealCaseArb, async (c) => {
          const realCrypto = globalThis.crypto;
          const { key, frame } = await buildSealed(c);
          const header = frame.header;
          const body = frame.body;
          const headerBefore = {
            ...header,
            messageId: header.messageId.slice(),
          };
          const bodyBefore = body.slice();

          const seam = failingSubtle("decrypt");
          const r = await withSeam(seam, () =>
            mustResolve("openBody", () => openBody(key, frame)),
          );
          expect(globalThis.crypto, "crypto not restored").toBe(realCrypto);

          expectResultShape(r, "openBody");
          expect(r.ok, "openBody returned a plaintext").toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe("OPEN_FAILED");
          expect(seam.calls.map((call) => call.method)).toEqual(["decrypt"]);
          expect(seam.calls[0]?.args[1]).toBe(key);

          // The frame, its header and its body are unchanged.
          expect(frame.header).toBe(header);
          expect(frame.body).toBe(body);
          expect(header).toEqual(headerBefore);
          expect(sameBytes(body, bodyBefore)).toBe(true);

          const again = await openBody(key, frame);
          expect(again.ok, "open fails after restore").toBe(true);
          if (again.ok) {
            expect(sameBytes(again.value, c.plaintext)).toBe(true);
          }
        }),
        PARAMS,
      );
    },
    WEBCRYPTO_TIMEOUT,
  );
});
