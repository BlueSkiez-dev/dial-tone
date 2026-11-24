import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { decodeLocation, encodeLocation } from "./location";

// On failure fast-check's error message includes the seed and path.
// Replay with: fc.assert(property, { seed, path }).
// Later quick-actions tasks append their properties as new describe blocks
// below and reuse the generators in the "Generators" section.
const RUNS = { numRuns: 200 };

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** 2^24 - 1, the largest 24-bit quantisation step index. */
const N = 16_777_215;
/** Longest Note of a plain, single-frame LOCATION: 128 - 7 bytes. */
const NOTE_MAX_BYTES = 121;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

/** Values at and next to quantisation steps (cell centres and cell edges). */
function boundaryAxis(span: number, offset: number): fc.Arbitrary<number> {
  const step = span / N;
  const idx = fc.constantFrom(0, 1, 2, N - 2, N - 1, N, Math.floor(N / 2));
  return fc
    .tuple(
      idx,
      fc.constantFrom(0, 0.5, -0.5, 0.4999999, 0.5000001),
      fc.constantFrom(0, 1, -1),
    )
    .map(([k, frac, nudge]) => {
      let v = (k + frac) * step - offset;
      // Math.nextUp does not exist in JS; nudge by a tiny absolute amount.
      v += nudge * 1e-9;
      return clamp(v, -offset, span - offset);
    });
}

const latitude = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: -90, max: 90, noNaN: true }) },
  { weight: 2, arbitrary: fc.constantFrom(-90, 90, 0, -0) },
  { weight: 2, arbitrary: boundaryAxis(180, 90) },
);

const longitude = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: -180, max: 180, noNaN: true }) },
  { weight: 2, arbitrary: fc.constantFrom(-180, 180, 0, -0) },
  { weight: 2, arbitrary: boundaryAxis(360, 180) },
);

/** Poles, the 180-degree meridian and 0/0 as whole positions. */
const specialPosition = fc.constantFrom(
  { lat: 90, lon: 180 },
  { lat: 90, lon: -180 },
  { lat: -90, lon: 180 },
  { lat: -90, lon: -180 },
  { lat: 0, lon: 0 },
  { lat: 90, lon: 0 },
  { lat: -90, lon: 0 },
  { lat: 0, lon: 180 },
  { lat: 0, lon: -180 },
);

const position = fc.oneof(
  { weight: 4, arbitrary: fc.record({ lat: latitude, lon: longitude }) },
  { weight: 1, arbitrary: specialPosition },
);

/** Accuracy: in range, integer edges, missing, or non-finite. */
const accuracy = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: 0, max: 1000, noNaN: true }) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 1000 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(0, 0.001, 254, 254.5, 255, 255.5, 256),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(undefined, Number.NaN, Infinity, -Infinity),
  },
);

const ENCODER = new TextEncoder();

/** A scalar value that is valid UTF-8: no lone surrogates. */
const scalar = fc
  .oneof(
    { weight: 3, arbitrary: fc.integer({ min: 0x20, max: 0x7e }) }, // ASCII
    { weight: 1, arbitrary: fc.integer({ min: 0x00, max: 0x1f }) }, // controls
    { weight: 1, arbitrary: fc.integer({ min: 0x80, max: 0x7ff }) }, // 2 bytes
    { weight: 1, arbitrary: fc.integer({ min: 0x800, max: 0xd7ff }) }, // 3 bytes
    { weight: 1, arbitrary: fc.integer({ min: 0xe000, max: 0xfffd }) }, // 3 bytes
    { weight: 1, arbitrary: fc.integer({ min: 0x10000, max: 0x10ffff }) }, // 4 bytes
  )
  .map((cp) => String.fromCodePoint(cp));

/** UTF-8 Note bytes, mixed ASCII and multi-byte, at most NOTE_MAX_BYTES. */
const note = fc.array(scalar, { maxLength: NOTE_MAX_BYTES }).map((chars) => {
  const out: number[] = [];
  for (const ch of chars) {
    const bytes = ENCODER.encode(ch);
    if (out.length + bytes.length > NOTE_MAX_BYTES) break;
    out.push(...bytes);
  }
  return Uint8Array.from(out);
});

/** Notes that sit exactly on the limit, and the empty Note. */
const edgeNote = fc.constantFrom(
  new Uint8Array(0),
  new Uint8Array(NOTE_MAX_BYTES).fill(0x61),
  Uint8Array.from(
    ENCODER.encode("\u{1F4CD}".repeat(Math.floor(NOTE_MAX_BYTES / 4))),
  ),
);

const anyNote = fc.oneof(
  { weight: 5, arbitrary: note },
  { weight: 1, arbitrary: edgeNote },
);

// ---------------------------------------------------------------------------
// Property 1
// ---------------------------------------------------------------------------

// Feature: quick-actions, Property 1: Location round trip and precision bound
describe("Property 1: Location round trip and precision bound", () => {
  /**
   * **Validates: Requirements 1.3, 2.1, 2.2, 2.3, 2.7, 19.2**
   */
  test("decode(encode(x)) stays within the precision bound and keeps accuracy and Note", () => {
    fc.assert(
      fc.property(position, accuracy, anyNote, (pos, acc, n) => {
        const input = n.slice();
        const enc = encodeLocation({
          lat: pos.lat,
          lon: pos.lon,
          accuracyM: acc,
          note: input,
        });
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        expect(enc.value.length).toBe(7 + n.length);

        const dec = decodeLocation(enc.value);
        expect(dec.ok).toBe(true);
        if (!dec.ok) return;

        // Half a quantisation step, plus float slack.
        expect(Math.abs(dec.value.lat - pos.lat)).toBeLessThanOrEqual(
          90 / N + 1e-9,
        );
        expect(Math.abs(dec.value.lon - pos.lon)).toBeLessThanOrEqual(
          180 / N + 1e-9,
        );
        expect(dec.value.lat).toBeGreaterThanOrEqual(-90);
        expect(dec.value.lat).toBeLessThanOrEqual(90);
        expect(dec.value.lon).toBeGreaterThanOrEqual(-180);
        expect(dec.value.lon).toBeLessThanOrEqual(180);

        const expectedAcc =
          typeof acc === "number" && Number.isFinite(acc)
            ? Math.min(255, Math.ceil(acc))
            : 255;
        expect(dec.value.accuracyM).toBe(expectedAcc);

        expect(Array.from(dec.value.note)).toEqual(Array.from(n));

        // The returned Note is a copy of the body bytes, not a view of them.
        expect(dec.value.note.buffer).not.toBe(enc.value.buffer);
        const snapshot = Array.from(dec.value.note);
        enc.value.fill(0xff);
        expect(Array.from(dec.value.note)).toEqual(snapshot);

        // The encoder did not keep or change the caller's Note.
        expect(Array.from(input)).toEqual(Array.from(n));
      }),
      RUNS,
    );
  });

  test("a missing accuracy field encodes as 255", () => {
    fc.assert(
      fc.property(position, anyNote, (pos, n) => {
        const enc = encodeLocation({ lat: pos.lat, lon: pos.lon, note: n });
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        const dec = decodeLocation(enc.value);
        expect(dec.ok).toBe(true);
        if (!dec.ok) return;
        expect(dec.value.accuracyM).toBe(255);
        expect(Array.from(dec.value.note)).toEqual(Array.from(n));
      }),
      RUNS,
    );
  });

  test("poles, the 180-degree meridian and 0/0 decode within the bound", () => {
    fc.assert(
      fc.property(specialPosition, (pos) => {
        const enc = encodeLocation(pos);
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        const dec = decodeLocation(enc.value);
        expect(dec.ok).toBe(true);
        if (!dec.ok) return;
        expect(Math.abs(dec.value.lat - pos.lat)).toBeLessThanOrEqual(
          90 / N + 1e-9,
        );
        expect(Math.abs(dec.value.lon - pos.lon)).toBeLessThanOrEqual(
          180 / N + 1e-9,
        );
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 2
// ---------------------------------------------------------------------------

/** A 24-bit value, weighted toward 0, 1, N - 1 and all ones (N). */
const raw24 = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: N }) },
  { weight: 2, arbitrary: fc.constantFrom(0, 1, 2, N - 1, N, 0x800000) },
);

/** Any body of at least 7 bytes: raw 24-bit axes, any accuracy, any tail. */
const anyBody = fc
  .tuple(
    raw24,
    raw24,
    fc.integer({ min: 0, max: 255 }),
    fc.uint8Array({ maxLength: 40 }),
  )
  .map(([la, lo, acc, tail]) => {
    const body = new Uint8Array(7 + tail.length);
    body.set([la >>> 16, (la >>> 8) & 0xff, la & 0xff], 0);
    body.set([lo >>> 16, (lo >>> 8) & 0xff, lo & 0xff], 3);
    body[6] = acc;
    body.set(tail, 7);
    return body;
  });

// Feature: quick-actions, Property 2: Canonical form and decode range
describe("Property 2: Canonical form and decode range", () => {
  /**
   * **Validates: Requirements 2.7, 2.9, 19.3**
   */
  test("decode stays in range and re-encoding gives the same 7 bytes", () => {
    fc.assert(
      fc.property(anyBody, (body) => {
        const dec = decodeLocation(body);
        expect(dec.ok).toBe(true);
        if (!dec.ok) return;
        expect(dec.value.lat).toBeGreaterThanOrEqual(-90);
        expect(dec.value.lat).toBeLessThanOrEqual(90);
        expect(dec.value.lon).toBeGreaterThanOrEqual(-180);
        expect(dec.value.lon).toBeLessThanOrEqual(180);

        const enc = encodeLocation(dec.value);
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        expect(Array.from(enc.value.slice(0, 7))).toEqual(
          Array.from(body.slice(0, 7)),
        );
        expect(Array.from(enc.value.slice(7))).toEqual(
          Array.from(body.slice(7)),
        );
      }),
      RUNS,
    );
  });

  test("all-ones 24-bit values decode to exactly 90 and 180", () => {
    const dec = decodeLocation(
      Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0]),
    );
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;
    expect(dec.value.lat).toBe(90);
    expect(dec.value.lon).toBe(180);
  });
});

// ---------------------------------------------------------------------------
// Property 3 (codec part)
// ---------------------------------------------------------------------------

// Feature: quick-actions, Property 3: Body length and length guard (codec part)
describe("Property 3: Body length and length guard (codec part)", () => {
  /**
   * **Validates: Requirements 2.1, 19.4**
   */
  test("the encoded Location_Body is exactly 7 plus the Note byte length", () => {
    fc.assert(
      fc.property(position, accuracy, anyNote, (pos, acc, n) => {
        const enc = encodeLocation({
          lat: pos.lat,
          lon: pos.lon,
          accuracyM: acc,
          note: n,
        });
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        expect(enc.value.length).toBe(7 + n.length);
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 4
// ---------------------------------------------------------------------------

/** Out-of-range or non-finite value for an axis limited to +/-limit. */
function badAxis(limit: number): fc.Arbitrary<number> {
  return fc.oneof(
    {
      weight: 3,
      arbitrary: fc.double({ min: limit, minExcluded: true, noNaN: true }),
    },
    {
      weight: 3,
      arbitrary: fc.double({ max: -limit, maxExcluded: true, noNaN: true }),
    },
    {
      weight: 2,
      arbitrary: fc.constantFrom(
        Number.NaN,
        Infinity,
        -Infinity,
        limit + 1e-9,
        -limit - 1e-9,
        limit * 2,
        -limit * 2,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
      ),
    },
  );
}

const badLatitude = badAxis(90);
const badLongitude = badAxis(180);

// Feature: quick-actions, Property 4: Out-of-range rejection
describe("Property 4: Out-of-range rejection", () => {
  /**
   * **Validates: Requirements 2.4, 2.6, 2.10, 19.5**
   */
  test("a bad latitude returns BAD_LATITUDE, whatever the longitude", () => {
    fc.assert(
      fc.property(
        badLatitude,
        fc.oneof(longitude, badLongitude),
        accuracy,
        anyNote,
        (lat, lon, acc, n) => {
          const enc = encodeLocation({
            lat,
            lon,
            accuracyM: acc,
            note: n,
          });
          expect(enc.ok).toBe(false);
          if (enc.ok) return;
          expect(enc.error.code).toBe("BAD_LATITUDE");
        },
      ),
      RUNS,
    );
  });

  /**
   * **Validates: Requirements 2.5, 2.10, 19.5**
   */
  test("a valid latitude with a bad longitude returns BAD_LONGITUDE", () => {
    fc.assert(
      fc.property(
        latitude,
        badLongitude,
        accuracy,
        anyNote,
        (lat, lon, acc, n) => {
          const enc = encodeLocation({ lat, lon, accuracyM: acc, note: n });
          expect(enc.ok).toBe(false);
          if (enc.ok) return;
          expect(enc.error.code).toBe("BAD_LONGITUDE");
        },
      ),
      RUNS,
    );
  });

  /**
   * **Validates: Requirements 2.6**
   */
  test("NaN and infinities on both axes return BAD_LATITUDE", () => {
    const nonFinite = fc.constantFrom(Number.NaN, Infinity, -Infinity);
    fc.assert(
      fc.property(nonFinite, nonFinite, (lat, lon) => {
        const enc = encodeLocation({ lat, lon });
        expect(enc.ok).toBe(false);
        if (enc.ok) return;
        expect(enc.error.code).toBe("BAD_LATITUDE");
      }),
      { numRuns: 20 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5
// ---------------------------------------------------------------------------

/** Inputs that are not byte arrays at all. */
const nonArrayInput = fc.oneof(
  fc.constantFrom<unknown>(
    undefined,
    null,
    Number.NaN,
    0,
    -1,
    Infinity,
    true,
    false,
    "",
    "abc",
    {},
    { length: 10 },
    [],
    [1, 2, 3, 4, 5, 6, 7, 8],
    new ArrayBuffer(16),
    () => 0,
  ),
  fc.anything(),
);

// Feature: quick-actions, Property 5: Decode is total
describe("Property 5: Decode is total", () => {
  /**
   * **Validates: Requirements 2.8, 2.10, 19.6**
   */
  test("byte arrays of length 0 to 200 never throw, and under 7 bytes give BODY_TOO_SHORT", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 200 }), (body) => {
        const dec = decodeLocation(body);
        if (body.length < 7) {
          expect(dec.ok).toBe(false);
          if (dec.ok) return;
          expect(dec.error.code).toBe("BODY_TOO_SHORT");
        } else {
          expect(dec.ok).toBe(true);
        }
      }),
      RUNS,
    );
  });

  /**
   * **Validates: Requirements 2.8, 2.10, 19.6**
   */
  test("non-array inputs never throw", () => {
    fc.assert(
      fc.property(nonArrayInput, (input) => {
        expect(() =>
          decodeLocation(input as unknown as Uint8Array),
        ).not.toThrow();
      }),
      RUNS,
    );
  });
});
