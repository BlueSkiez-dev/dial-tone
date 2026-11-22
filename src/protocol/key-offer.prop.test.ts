import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GROUP_KEY_LEN, GROUP_NAME_MAX, MESSAGE_ID_LEN } from "./budget";
import { decodeFrame, encodeFrame } from "./frame";
import {
  type GroupNameReason,
  groupNameFromText,
  keyOfferBody,
  parseKeyOffer,
  validGroupNameBytes,
} from "./key-offer";
import { newMessageId } from "./message-id";
import { makeFrames } from "./segment";
import type { Frame, FrameHeader, MessageType } from "./types";

// verbose prints the seed and path on failure so CI failures can be replayed.
const PARAMS = { verbose: true, numRuns: 300 } as const;

const KEY_OFFER = 4 as MessageType;
/** Header (10) plus CRC trailer (2) plus key (16): wire length minus name length. */
const KEY_OFFER_FIXED_BYTES = 28;

// ---------------------------------------------------------------------------
// Shared generators. Property 11 (task 3.5) can reuse these.
// ---------------------------------------------------------------------------

const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

const messageIdBytesArb = fc.uint8Array({
  minLength: MESSAGE_ID_LEN,
  maxLength: MESSAGE_ID_LEN,
});

/** Code points that `String.prototype.trim` removes, beyond ASCII space. */
const INNER_WHITESPACE = [
  0x20, 0xa0, 0x1680, 0x2000, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f,
  0x3000, 0xfeff,
];

function isTrimWhitespace(cp: number): boolean {
  return String.fromCodePoint(cp).trim() === "";
}

/** Non-control, non-surrogate scalar values of a given UTF-8 width. */
const oneByteArb = fc.integer({ min: 0x21, max: 0x7e });
const twoByteArb = fc.integer({ min: 0xa1, max: 0x7ff });
const threeByteArb = fc
  .integer({ min: 0x800, max: 0xfffd })
  .filter((cp) => cp < 0xd800 || cp > 0xdfff);
const fourByteArb = fc.integer({ min: 0x10000, max: 0x10ffff });

/** Any usable scalar, weighted towards multi-byte so 2-, 3- and 4-byte forms all appear. */
const scalarArb = fc
  .oneof(
    { arbitrary: oneByteArb, weight: 2 },
    { arbitrary: twoByteArb, weight: 3 },
    { arbitrary: threeByteArb, weight: 3 },
    { arbitrary: fourByteArb, weight: 3 },
  )
  .filter((cp) => !isTrimWhitespace(cp));

/** Interior characters may also be whitespace (it is only banned at the ends). */
const innerScalarArb = fc.oneof(
  { arbitrary: scalarArb, weight: 9 },
  { arbitrary: fc.constantFrom(...INNER_WHITESPACE), weight: 1 },
);

function utf8Len(cp: number): number {
  if (cp < 0x80) return 1;
  if (cp < 0x800) return 2;
  if (cp < 0x10000) return 3;
  return 4;
}

/**
 * Valid_Group_Name bytes of 1 to GROUP_NAME_MAX bytes: first and last
 * characters are not whitespace, no control characters, well-formed UTF-8.
 * Characters that would overflow the budget are dropped.
 */
const anyLengthNameArb: fc.Arbitrary<Uint8Array> = fc
  .tuple(scalarArb, fc.array(innerScalarArb, { maxLength: 31 }), scalarArb)
  .map(([first, middle, last]) => {
    const cps = [first];
    let used = utf8Len(first);
    for (const cp of [...middle, last]) {
      if (used + utf8Len(cp) > GROUP_NAME_MAX) break;
      cps.push(cp);
      used += utf8Len(cp);
    }
    // The last kept character may be interior whitespace; drop trailing ones.
    while (cps.length > 1 && isTrimWhitespace(cps[cps.length - 1] ?? 0)) {
      cps.pop();
    }
    return new TextEncoder().encode(String.fromCodePoint(...cps));
  });

/**
 * Names of exactly GROUP_NAME_MAX bytes: multi-byte characters up to the
 * budget, padded with non-whitespace ASCII, plus names made of one width only
 * (16 two-byte, 8 four-byte, 10 three-byte plus 2 ASCII).
 */
const fullLengthNameArb: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc
    .tuple(
      fc.array(innerScalarArb, { maxLength: 32 }),
      fc.array(oneByteArb, { minLength: 32, maxLength: 32 }),
    )
    .map(([chars, pad]) => {
      const cps: number[] = [];
      let used = 0;
      for (const cp of chars) {
        if (used + utf8Len(cp) > GROUP_NAME_MAX) break;
        if (cps.length === 0 && isTrimWhitespace(cp)) continue;
        cps.push(cp);
        used += utf8Len(cp);
      }
      for (const cp of pad) {
        if (used === GROUP_NAME_MAX) break;
        cps.push(cp);
        used += 1;
      }
      // Pad is non-whitespace ASCII, but the budget may be filled exactly by
      // `chars` ending in whitespace; swap that last character for ASCII.
      while (isTrimWhitespace(cps[cps.length - 1] ?? 0x41)) {
        const ws = cps.pop() ?? 0x20;
        for (let i = 0; i < utf8Len(ws); i += 1) cps.push(0x41);
      }
      return new TextEncoder().encode(String.fromCodePoint(...cps));
    }),
  fc
    .array(
      twoByteArb.filter((cp) => !isTrimWhitespace(cp)),
      {
        minLength: 16,
        maxLength: 16,
      },
    )
    .map((cps) => new TextEncoder().encode(String.fromCodePoint(...cps))),
  fc
    .array(fourByteArb, { minLength: 8, maxLength: 8 })
    .map((cps) => new TextEncoder().encode(String.fromCodePoint(...cps))),
  fc
    .tuple(
      fc.array(
        threeByteArb.filter((cp) => !isTrimWhitespace(cp)),
        { minLength: 10, maxLength: 10 },
      ),
      fc.array(oneByteArb, { minLength: 2, maxLength: 2 }),
    )
    .map(([wide, ascii]) =>
      new TextEncoder().encode(String.fromCodePoint(...wide, ...ascii)),
    ),
);

/** Valid_Group_Names of 1 to GROUP_NAME_MAX bytes, with the 32-byte edge forced often. */
const validNameArb = fc.oneof(
  { arbitrary: anyLengthNameArb, weight: 3 },
  { arbitrary: fullLengthNameArb, weight: 1 },
);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// ---------------------------------------------------------------------------

describe("Property 10: KEY_OFFER round trip", () => {
  /**
   * Feature: crypto, Property 10: KEY_OFFER round trip
   * **Validates: Requirements 3.1, 3.2, 3.6, 3.8, 3.10, 23.10**
   */
  it("keyOfferBody, makeFrames, encodeFrame, decodeFrame, parseKeyOffer returns the key and name, unaliased", () => {
    fc.assert(
      fc.property(
        keyArb,
        validNameArb,
        messageIdBytesArb,
        (key, nameBytes, idBytes) => {
          // Generator sanity: 1 to 32 bytes.
          expect(nameBytes.length).toBeGreaterThanOrEqual(1);
          expect(nameBytes.length).toBeLessThanOrEqual(GROUP_NAME_MAX);

          const keyBefore = key.slice();
          const nameBefore = nameBytes.slice();

          // 3.1: key then name, in order.
          const body = keyOfferBody(key, nameBytes);
          expect(body.ok).toBe(true);
          if (!body.ok) return;
          expect(body.value.length).toBe(GROUP_KEY_LEN + nameBytes.length);
          expect(sameBytes(body.value.subarray(0, GROUP_KEY_LEN), key)).toBe(
            true,
          );
          expect(sameBytes(body.value.subarray(GROUP_KEY_LEN), nameBytes)).toBe(
            true,
          );

          // 3.8: type KEY_OFFER, E 0, total 1, index 0, hop 0, ttl 0, new ID.
          const id = newMessageId(() => idBytes.slice());
          expect(id.ok).toBe(true);
          if (!id.ok) return;
          const made = makeFrames(
            {
              type: KEY_OFFER,
              encrypted: false,
              hop: 0,
              ttl: 0,
              messageId: id.value,
            },
            [body.value],
          );
          expect(made.ok).toBe(true);
          if (!made.ok) return;
          expect(made.value.length).toBe(1);
          const frame = made.value[0];
          if (frame === undefined) return;
          expect(frame.header.total).toBe(1);
          expect(frame.header.index).toBe(0);

          // 3.6: wire is exactly 28 + name length, at most 60.
          const wire = encodeFrame(frame);
          expect(wire.ok).toBe(true);
          if (!wire.ok) return;
          expect(wire.value.length).toBe(
            KEY_OFFER_FIXED_BYTES + nameBytes.length,
          );
          expect(wire.value.length).toBeLessThanOrEqual(
            KEY_OFFER_FIXED_BYTES + GROUP_NAME_MAX,
          );

          const decoded = decodeFrame(wire.value);
          expect(decoded.ok).toBe(true);
          if (!decoded.ok) return;
          const heard = decoded.value;
          expect(heard.header.type).toBe(KEY_OFFER);
          expect(heard.header.encrypted).toBe(false);
          expect(heard.header.hop).toBe(0);
          expect(heard.header.ttl).toBe(0);
          expect(sameBytes(heard.header.messageId, idBytes)).toBe(true);
          const heardBodyBefore = heard.body.slice();

          // 3.2: key is the first 16 body bytes, name is the rest.
          const parsed = parseKeyOffer(heard);
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) return;
          expect(sameBytes(parsed.value.key, keyBefore)).toBe(true);
          expect(sameBytes(parsed.value.nameBytes, nameBefore)).toBe(true);

          // 3.10: inputs unchanged, outputs are new arrays.
          expect(sameBytes(key, keyBefore)).toBe(true);
          expect(sameBytes(nameBytes, nameBefore)).toBe(true);
          expect(sameBytes(heard.body, heardBodyBefore)).toBe(true);
          for (const out of [parsed.value.key, parsed.value.nameBytes]) {
            expect(out.buffer).not.toBe(key.buffer);
            expect(out.buffer).not.toBe(nameBytes.buffer);
            expect(out.buffer).not.toBe(heard.body.buffer);
          }
          expect(parsed.value.key.buffer).not.toBe(
            parsed.value.nameBytes.buffer,
          );
          expect(body.value.buffer).not.toBe(key.buffer);
          expect(body.value.buffer).not.toBe(nameBytes.buffer);

          // Writing to the outputs leaves the frame body and the inputs alone.
          for (const out of [parsed.value.key, parsed.value.nameBytes]) {
            for (let i = 0; i < out.length; i += 1) {
              out[i] = (out[i] ?? 0) ^ 0xff;
            }
          }
          expect(sameBytes(heard.body, heardBodyBefore)).toBe(true);
          expect(sameBytes(key, keyBefore)).toBe(true);
          expect(sameBytes(nameBytes, nameBefore)).toBe(true);
        },
      ),
      PARAMS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 11 helpers, reference models and generators
// ---------------------------------------------------------------------------

/** Largest name `frame-protocol` still carries: 140 - 12 (header, CRC) - 16 (key). */
const WIRE_NAME_MAX = 112;

/** Whitespace that `trim` removes, including the tab and line-break controls. */
const EDGE_WHITESPACE = [0x09, 0x0a, 0x0b, 0x0c, 0x0d, ...INNER_WHITESPACE];

const encoder = new TextEncoder();
// ignoreBOM keeps a leading U+FEFF, so the model sees it as whitespace.
const fatalDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function isControlCp(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);
}

function encodeCps(cps: readonly number[]): Uint8Array {
  return encoder.encode(String.fromCodePoint(...cps));
}

function cpsByteLen(cps: readonly number[]): number {
  return cps.reduce((n, cp) => n + utf8Len(cp), 0);
}

/** Keeps leading code points while they fit in `budget` UTF-8 bytes. */
function fitCps(cps: readonly number[], budget: number): number[] {
  const out: number[] = [];
  let used = 0;
  for (const cp of cps) {
    if (used + utf8Len(cp) > budget) break;
    out.push(cp);
    used += utf8Len(cp);
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Independent Valid_Group_Name model. Well-formedness comes from a fatal
 * TextDecoder (the codec itself may not use one, Requirement 3.7).
 */
function refValidName(bytes: Uint8Array): boolean {
  if (bytes.length < 1 || bytes.length > GROUP_NAME_MAX) return false;
  let text: string;
  try {
    text = fatalDecoder.decode(bytes);
  } catch {
    return false;
  }
  const cps = Array.from(text, (ch) => ch.codePointAt(0) ?? 0);
  const first = cps[0];
  const last = cps[cps.length - 1];
  if (first === undefined || last === undefined) return false;
  if (isTrimWhitespace(first) || isTrimWhitespace(last)) return false;
  return cps.every((cp) => !isControlCp(cp));
}

type RefNameResult =
  | { ok: true; name: string; nameBytes: Uint8Array }
  | { ok: false; code: GroupNameReason };

/**
 * Reference model of `groupNameFromText` (Requirements 1.2, 1.3): trim, NFC,
 * then EMPTY, BAD_CHAR (control or lone surrogate, by UTF-16 unit scan),
 * TOO_LONG (UTF-8 bytes after NFC), in that order.
 */
function refGroupNameFromText(typed: string): RefNameResult {
  const c = typed.trim().normalize("NFC");
  if (c.length === 0) return { ok: false, code: "EMPTY" };
  for (let i = 0; i < c.length; i += 1) {
    const u = c.charCodeAt(i);
    if (isControlCp(u)) return { ok: false, code: "BAD_CHAR" };
    if (u >= 0xd800 && u <= 0xdbff) {
      const next = c.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return { ok: false, code: "BAD_CHAR" };
    }
    if (u >= 0xdc00 && u <= 0xdfff) return { ok: false, code: "BAD_CHAR" };
  }
  const nameBytes = encoder.encode(c);
  if (nameBytes.length > GROUP_NAME_MAX) return { ok: false, code: "TOO_LONG" };
  return { ok: true, name: c, nameBytes };
}

function keyOfferHeader(messageId: Uint8Array): FrameHeader {
  return {
    version: 1,
    type: KEY_OFFER,
    encrypted: false,
    hop: 0,
    ttl: 0,
    messageId,
    index: 0,
    total: 1,
  };
}

/** A KEY_OFFER frame built in memory, so bodies `encodeFrame` refuses can be parsed. */
function keyOfferFrame(body: Uint8Array, messageId: Uint8Array): Frame {
  return { header: keyOfferHeader(messageId), body };
}

const controlArb = fc.oneof(
  fc.integer({ min: 0x00, max: 0x1f }),
  fc.integer({ min: 0x7f, max: 0x9f }),
);

const emptyNameArb = fc.constant(null).map(() => new Uint8Array(0));

/** Otherwise-valid names of 33 to 112 bytes: only the length is wrong. */
const tooLongNameArb: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    fc.integer({ min: GROUP_NAME_MAX + 1, max: WIRE_NAME_MAX }),
    scalarArb,
    fc.array(innerScalarArb, { maxLength: WIRE_NAME_MAX }),
    fc.array(oneByteArb, {
      minLength: WIRE_NAME_MAX,
      maxLength: WIRE_NAME_MAX,
    }),
  )
  .map(([target, first, chars, pad]) => {
    const cps = [first, ...fitCps(chars, target - utf8Len(first))];
    let used = cpsByteLen(cps);
    for (const cp of pad) {
      if (used >= target) break;
      cps.push(cp);
      used += 1;
    }
    // Swap trailing whitespace for ASCII of the same byte count.
    while (isTrimWhitespace(cps[cps.length - 1] ?? 0x41)) {
      const ws = cps.pop() ?? 0x20;
      for (let i = 0; i < utf8Len(ws); i += 1) cps.push(0x41);
    }
    return encodeCps(cps);
  });

const contArb = fc.integer({ min: 0x80, max: 0xbf });

/** One ill-formed UTF-8 sequence of each kind Requirement 3.5 lists. */
const badSeqArb: fc.Arbitrary<number[]> = fc.oneof(
  // Overlong 2-byte (C0, C1).
  fc.tuple(fc.constantFrom(0xc0, 0xc1), contArb).map(([b0, b1]) => [b0, b1]),
  // Overlong 3-byte (E0 80..9F).
  fc
    .tuple(fc.integer({ min: 0x80, max: 0x9f }), contArb)
    .map(([b1, b2]) => [0xe0, b1, b2]),
  // Overlong 4-byte (F0 80..8F).
  fc
    .tuple(fc.integer({ min: 0x80, max: 0x8f }), contArb, contArb)
    .map(([b1, b2, b3]) => [0xf0, b1, b2, b3]),
  // Encoded surrogate U+D800..U+DFFF (ED A0..BF).
  fc
    .tuple(fc.integer({ min: 0xa0, max: 0xbf }), contArb)
    .map(([b1, b2]) => [0xed, b1, b2]),
  // Above U+10FFFF (F4 90..BF, or lead F5..FF).
  fc
    .tuple(fc.integer({ min: 0x90, max: 0xbf }), contArb, contArb)
    .map(([b1, b2, b3]) => [0xf4, b1, b2, b3]),
  fc
    .tuple(
      fc.integer({ min: 0xf5, max: 0xff }),
      fc.array(contArb, { maxLength: 3 }),
    )
    .map(([b0, rest]) => [b0, ...rest]),
  // Truncated: a proper prefix of a valid 2-, 3- or 4-byte character.
  fc
    .tuple(fc.oneof(twoByteArb, threeByteArb, fourByteArb), fc.nat())
    .map(([cp, k]) => {
      const b = encodeCps([cp]);
      return Array.from(b.subarray(0, 1 + (k % (b.length - 1))));
    }),
  // Stray continuation bytes.
  fc.array(contArb, { minLength: 1, maxLength: 3 }),
  // The fixed vectors of the design's testing section.
  fc.constantFrom<number[]>(
    [0xc0, 0x80],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0xe2, 0x82],
    [0x80],
  ),
);

/**
 * At most 32 bytes, with the bad sequence at a code-point boundary of
 * otherwise valid text, so the next byte is never a continuation byte.
 */
const illFormedNameArb: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    fc.array(scalarArb, { maxLength: 6 }),
    badSeqArb,
    fc.array(scalarArb, { maxLength: 6 }),
  )
  .map(([pre, bad, post]) => {
    const budget = GROUP_NAME_MAX - bad.length;
    const head = fitCps(pre, budget);
    const tail = fitCps(post, budget - cpsByteLen(head));
    return concatBytes(encodeCps(head), Uint8Array.from(bad), encodeCps(tail));
  });

/** At most 32 bytes, whitespace first, last or both. */
const wsEdgeNameArb: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    fc.array(innerScalarArb, { maxLength: 8 }),
    fc.constantFrom(...EDGE_WHITESPACE),
    fc.constantFrom("start", "end", "both"),
  )
  .map(([core, ws, where]) => {
    const wsBytes = utf8Len(ws) * (where === "both" ? 2 : 1);
    const mid = fitCps(core, GROUP_NAME_MAX - wsBytes);
    if (where === "start") return encodeCps([ws, ...mid]);
    if (where === "end") return encodeCps([...mid, ws]);
    return encodeCps([ws, ...mid, ws]);
  });

/** At most 32 bytes, one control character anywhere (ends included). */
const controlNameArb: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    fc.array(scalarArb, { maxLength: 6 }),
    controlArb,
    fc.array(scalarArb, { maxLength: 6 }),
  )
  .map(([pre, c, post]) => {
    const budget = GROUP_NAME_MAX - utf8Len(c);
    const head = fitCps(pre, budget);
    const tail = fitCps(post, budget - cpsByteLen(head));
    return encodeCps([...head, c, ...tail]);
  });

/** Every kind of bad name from Requirements 3.5 and 23.18. */
const badNameArb = fc.oneof(
  emptyNameArb,
  tooLongNameArb,
  illFormedNameArb,
  wsEdgeNameArb,
  controlNameArb,
);

/** Arbitrary bytes, valid names and valid names with one byte replaced. */
const anyNameBytesArb = fc.oneof(
  fc.uint8Array({ maxLength: 40 }),
  validNameArb,
  badNameArb,
  fc
    .tuple(validNameArb, fc.nat(), fc.integer({ min: 0, max: 255 }))
    .map(([name, at, byte]) => {
      const out = name.slice();
      out[at % out.length] = byte;
      return out;
    }),
);

const badKeyArb = fc.oneof(
  fc
    .constantFrom(0, 15, 17)
    .chain((n) => fc.uint8Array({ minLength: n, maxLength: n })),
  fc.uint8Array({ maxLength: 64 }).filter((k) => k.length !== GROUP_KEY_LEN),
);

const cpStr = (cp: number): string => String.fromCodePoint(cp);

/** Typed sequences whose length in UTF-8 bytes changes under NFC. */
const NFC_CHANGING = [
  "e\u0301", // é composes: 3 bytes to 2
  "A\u030A", // Å composes: 3 bytes to 2
  "\u2126", // OHM SIGN to U+03A9: 3 bytes to 2
  "\u212B", // ANGSTROM SIGN to U+00C5: 3 bytes to 2
  "\u0344", // to U+0308 U+0301: 2 bytes to 4
  "\u0958", // composition exclusion: 3 bytes to 6
  "\u{1D15E}", // composition exclusion: 4 bytes to 8
];

const typedPieceArb = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0x41, max: 0x5a }).map(cpStr) },
  { weight: 3, arbitrary: scalarArb.map(cpStr) },
  { weight: 2, arbitrary: fc.constantFrom(...EDGE_WHITESPACE).map(cpStr) },
  { weight: 1, arbitrary: controlArb.map(cpStr) },
  {
    weight: 1,
    arbitrary: fc
      .integer({ min: 0xd800, max: 0xdfff })
      .map((u) => String.fromCharCode(u)),
  },
  { weight: 2, arbitrary: fc.constantFrom(...NFC_CHANGING) },
);

const wsStrArb = fc.constantFrom(...EDGE_WHITESPACE).map(cpStr);

/** Typed strings: mixed pieces, near the 32-byte edge, and raw UTF-16 units. */
const typedArb = fc.oneof(
  fc.array(typedPieceArb, { maxLength: 40 }).map((p) => p.join("")),
  fc
    .tuple(
      fc.array(wsStrArb, { maxLength: 2 }),
      fc.array(fc.integer({ min: 0x61, max: 0x7a }).map(cpStr), {
        minLength: 26,
        maxLength: 36,
      }),
      fc.array(fc.constantFrom(...NFC_CHANGING), { maxLength: 3 }),
      fc.array(wsStrArb, { maxLength: 2 }),
    )
    .map(([lead, letters, nfc, trail]) =>
      [...lead, ...letters, ...nfc, ...trail].join(""),
    ),
  fc
    .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 40 })
    .map((units) => String.fromCharCode(...units)),
);

// ---------------------------------------------------------------------------

describe("Property 11: Bad names and bad keys are rejected", () => {
  /**
   * Feature: crypto, Property 11: Bad names and bad keys are rejected
   * **Validates: Requirements 1.2, 1.3, 3.3, 3.4, 3.5, 3.9, 3.11, 23.18**
   */
  it("keyOfferBody and parseKeyOffer (in memory and after the wire) return BAD_NAME for every bad name", () => {
    fc.assert(
      fc.property(
        keyArb,
        badNameArb,
        messageIdBytesArb,
        (key, nameBytes, idBytes) => {
          // Generator sanity: the independent model agrees the name is bad.
          expect(refValidName(nameBytes)).toBe(false);
          const nameBefore = nameBytes.slice();

          // 3.9 / 23.18
          const built = keyOfferBody(key, nameBytes);
          expect(built).toEqual({ ok: false, error: { code: "BAD_NAME" } });

          // 3.5 / 23.18: the same body inside a KEY_OFFER frame.
          const body = concatBytes(key, nameBytes);
          expect(parseKeyOffer(keyOfferFrame(body, idBytes))).toEqual({
            ok: false,
            error: { code: "BAD_NAME" },
          });

          // frame-protocol carries every one of these bodies (up to 112
          // name bytes), so the codec is the only gate.
          const wire = encodeFrame(keyOfferFrame(body, idBytes));
          expect(wire.ok).toBe(true);
          if (!wire.ok) return;
          const decoded = decodeFrame(wire.value);
          expect(decoded.ok).toBe(true);
          if (!decoded.ok) return;
          expect(parseKeyOffer(decoded.value)).toEqual({
            ok: false,
            error: { code: "BAD_NAME" },
          });

          expect(sameBytes(nameBytes, nameBefore)).toBe(true);
        },
      ),
      PARAMS,
    );
  });

  it("for arbitrary name bytes, BAD_NAME is returned exactly when the independent model rejects the name", () => {
    fc.assert(
      fc.property(
        keyArb,
        anyNameBytesArb,
        messageIdBytesArb,
        (key, nameBytes, idBytes) => {
          const valid = refValidName(nameBytes);
          expect(validGroupNameBytes(nameBytes)).toBe(valid);

          const built = keyOfferBody(key, nameBytes);
          const parsed = parseKeyOffer(
            keyOfferFrame(concatBytes(key, nameBytes), idBytes),
          );
          if (valid) {
            expect(built.ok).toBe(true);
            expect(parsed.ok).toBe(true);
          } else {
            expect(built).toEqual({ ok: false, error: { code: "BAD_NAME" } });
            expect(parsed).toEqual({ ok: false, error: { code: "BAD_NAME" } });
          }
        },
      ),
      PARAMS,
    );
  });

  it("keyOfferBody returns BAD_KEY_LENGTH for any key length other than 16, before looking at the name", () => {
    fc.assert(
      fc.property(
        badKeyArb,
        fc.oneof(validNameArb, badNameArb, anyNameBytesArb),
        (key, nameBytes) => {
          expect(key.length).not.toBe(GROUP_KEY_LEN);
          // 3.3
          expect(keyOfferBody(key, nameBytes)).toEqual({
            ok: false,
            error: { code: "BAD_KEY_LENGTH" },
          });
        },
      ),
      PARAMS,
    );
  });

  it("a KEY_OFFER body under 16 bytes is BODY_TOO_SHORT and one of exactly 16 bytes is BAD_NAME", () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: GROUP_KEY_LEN - 1 }),
        keyArb,
        messageIdBytesArb,
        (shortBody, key, idBytes) => {
          // 3.11: shorter than the key.
          expect(parseKeyOffer(keyOfferFrame(shortBody, idBytes))).toEqual({
            ok: false,
            error: { code: "BODY_TOO_SHORT" },
          });

          // 3.5 / 3.11: exactly the key, zero name bytes, in memory and after the wire.
          expect(parseKeyOffer(keyOfferFrame(key, idBytes))).toEqual({
            ok: false,
            error: { code: "BAD_NAME" },
          });
          const wire = encodeFrame(keyOfferFrame(key, idBytes));
          expect(wire.ok).toBe(true);
          if (!wire.ok) return;
          const decoded = decodeFrame(wire.value);
          expect(decoded.ok).toBe(true);
          if (!decoded.ok) return;
          expect(parseKeyOffer(decoded.value)).toEqual({
            ok: false,
            error: { code: "BAD_NAME" },
          });
        },
      ),
      PARAMS,
    );
  });

  it("a frame of any other type is NOT_KEY_OFFER, and its body is never read", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<MessageType>(0, 1, 2, 3, 5),
        fc.boolean(),
        messageIdBytesArb,
        (type, encrypted, idBytes) => {
          let bodyRead = false;
          const frame: Frame = {
            header: { ...keyOfferHeader(idBytes), type, encrypted },
            get body(): Uint8Array {
              bodyRead = true;
              return new Uint8Array(GROUP_KEY_LEN + 4).fill(0x41);
            },
          };
          // 3.4
          expect(parseKeyOffer(frame)).toEqual({
            ok: false,
            error: { code: "NOT_KEY_OFFER" },
          });
          expect(bodyRead).toBe(false);
        },
      ),
      PARAMS,
    );
  });

  it("groupNameFromText agrees with the reference model: trim, NFC, then EMPTY, BAD_CHAR, TOO_LONG", () => {
    fc.assert(
      fc.property(typedArb, (typed) => {
        const want = refGroupNameFromText(typed);
        const got = groupNameFromText(typed);
        if (!want.ok) {
          expect(got).toEqual({ ok: false, error: { code: want.code } });
          return;
        }
        expect(got.ok).toBe(true);
        if (!got.ok) return;
        expect(got.value.name).toBe(want.name);
        expect(sameBytes(got.value.nameBytes, want.nameBytes)).toBe(true);
        expect(validGroupNameBytes(got.value.nameBytes)).toBe(true);
        expect(refValidName(got.value.nameBytes)).toBe(true);
      }),
      PARAMS,
    );
  });

  it("groupNameFromText measures UTF-8 bytes after NFC (pinned examples)", () => {
    // 1.2: 32 ASCII letters are accepted, 11 three-byte characters are not.
    const ascii32 = groupNameFromText("abcdefghijklmnopqrstuvwxyzABCDEF");
    expect(ascii32.ok).toBe(true);
    if (ascii32.ok) expect(ascii32.value.nameBytes.length).toBe(32);
    expect(groupNameFromText("\u20AC".repeat(11))).toEqual({
      ok: false,
      error: { code: "TOO_LONG" },
    });
    expect(groupNameFromText("\u20AC".repeat(10)).ok).toBe(true);
    expect(groupNameFromText("a".repeat(33))).toEqual({
      ok: false,
      error: { code: "TOO_LONG" },
    });

    // Trim first.
    const trimmed = groupNameFromText(" \u3000Shelter 4\t ");
    expect(trimmed.ok && trimmed.value.name).toBe("Shelter 4");

    // NFC shrinks: 16 x "e" + U+0301 is 48 bytes typed, 32 after NFC.
    const composed = groupNameFromText("e\u0301".repeat(16));
    expect(composed.ok).toBe(true);
    if (composed.ok) expect(composed.value.nameBytes.length).toBe(32);
    // NFC grows: 6 x U+0958 is 18 bytes typed, 36 after NFC.
    expect(groupNameFromText("\u0958".repeat(6))).toEqual({
      ok: false,
      error: { code: "TOO_LONG" },
    });

    // 1.3: reason order.
    expect(groupNameFromText("")).toEqual({
      ok: false,
      error: { code: "EMPTY" },
    });
    expect(groupNameFromText(" \t\u3000 ")).toEqual({
      ok: false,
      error: { code: "EMPTY" },
    });
    expect(groupNameFromText(`\u0001${"a".repeat(40)}`)).toEqual({
      ok: false,
      error: { code: "BAD_CHAR" },
    });
    expect(groupNameFromText("a\uD800b")).toEqual({
      ok: false,
      error: { code: "BAD_CHAR" },
    });
    expect(groupNameFromText("a\uDC00")).toEqual({
      ok: false,
      error: { code: "BAD_CHAR" },
    });
  });
});
