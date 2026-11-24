import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  bearingDegrees,
  compassPoint,
  distanceMeters,
  EARTH_RADIUS_M,
  type LatLon,
} from "./geo";
import { decodeLocation, encodeLocation } from "./location";

// On failure fast-check's error message includes the seed and path.
// Replay with: fc.assert(property, { seed, path }).
const RUNS = { numRuns: 300 };

/** Half the circumference, 20,015,087 m (pi * R), with a little float slack. */
const MAX_M = Math.PI * EARTH_RADIUS_M + 1e-6;

const lat = fc.oneof(
  fc.double({ min: -90, max: 90, noNaN: true }),
  fc.constantFrom(-90, 90, 0),
);
const lon = fc.oneof(
  fc.double({ min: -180, max: 180, noNaN: true }),
  fc.constantFrom(-180, 180, 0),
);
const position: fc.Arbitrary<LatLon> = fc.record({ lat, lon });

/** The antipode of p: opposite latitude, longitude shifted by 180 degrees. */
function antipode(p: LatLon): LatLon {
  return { lat: -p.lat, lon: p.lon > 0 ? p.lon - 180 : p.lon + 180 };
}

describe("Property 6: Distance is a metric on the sphere", () => {
  // Feature: quick-actions, Property 6: Distance is a metric on the sphere
  /**
   * **Validates: Requirements 3.1, 3.3, 3.4, 19.7**
   */
  test("finite, non-negative, symmetric, zero on self, at most pi*R", () => {
    fc.assert(
      fc.property(position, position, (a, b) => {
        const d = distanceMeters(a, b);
        expect(Number.isFinite(d)).toBe(true);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(MAX_M);
        expect(Math.abs(d - distanceMeters(b, a))).toBeLessThanOrEqual(1e-6);
        expect(distanceMeters(a, a)).toBe(0);
      }),
      RUNS,
    );
  });

  test("antipodes and pole/meridian pairs stay in bounds", () => {
    fc.assert(
      fc.property(position, (a) => {
        const d = distanceMeters(a, antipode(a));
        expect(Number.isFinite(d)).toBe(true);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(MAX_M);
        // An antipode is half the circumference away.
        expect(Math.abs(d - Math.PI * EARTH_RADIUS_M)).toBeLessThan(1);
      }),
      RUNS,
    );
  });
});

describe("Property 7: Triangle inequality", () => {
  // Feature: quick-actions, Property 7: Triangle inequality
  /**
   * **Validates: Requirements 3.1, 19.8**
   */
  test("distance(a,c) <= distance(a,b) + distance(b,c) within 0.1 m", () => {
    // haversine via atan2(sqrt(h), sqrt(1-h)) is only accurate to ~1e-8 rad
    // (~0.06 m) near antipodal points, so the tolerance must exceed that.
    fc.assert(
      fc.property(position, position, position, (a, b, c) => {
        const direct = distanceMeters(a, c);
        const via = distanceMeters(a, b) + distanceMeters(b, c);
        expect(direct).toBeLessThanOrEqual(via + 0.1);
      }),
      RUNS,
    );
  });
});

describe("Property 8: Bearing range and compass totality", () => {
  // Feature: quick-actions, Property 8: Bearing range and compass totality
  const ORDER = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

  /**
   * **Validates: Requirements 3.2, 3.4, 3.7, 19.9**
   */
  test("bearing is finite and in [0, 360)", () => {
    fc.assert(
      fc.property(position, position, (a, b) => {
        const d = bearingDegrees(a, b);
        expect(Number.isFinite(d)).toBe(true);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThan(360);
      }),
      RUNS,
    );
  });

  test("compassPoint matches the oracle for bearings in [0, 360)", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({ min: 0, max: 360, maxExcluded: true, noNaN: true }),
          fc.constantFrom(0, 22.5, 67.5, 337.5, 359.999999),
        ),
        (b) => {
          const expected = ORDER[Math.floor(((b + 22.5) % 360) / 45)];
          expect(compassPoint(b)).toBe(expected);
        },
      ),
      RUNS,
    );
  });

  test("compassPoint is total for any number, including non-finite", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double(),
          fc.constantFrom(
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
          ),
        ),
        (n) => {
          expect(ORDER).toContain(compassPoint(n));
        },
      ),
      RUNS,
    );
  });
});

describe("Property 9: Codec error in metres", () => {
  // Feature: quick-actions, Property 9: Codec error in metres
  /**
   * **Validates: Requirements 2.2, 19.9**
   */
  test("decode(encode(a)) is within 1.4 m of a for in-range positions", () => {
    fc.assert(
      fc.property(position, (a) => {
        const enc = encodeLocation(a);
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        const dec = decodeLocation(enc.value);
        expect(dec.ok).toBe(true);
        if (!dec.ok) return;
        expect(
          distanceMeters(a, { lat: dec.value.lat, lon: dec.value.lon }),
        ).toBeLessThanOrEqual(1.4);
      }),
      RUNS,
    );
  });
});
