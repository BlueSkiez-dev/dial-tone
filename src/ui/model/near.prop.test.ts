import fc from "fast-check";
import { describe, it } from "vitest";
import { formatCoords, formatDistance } from "./near";
import { positionAge, STALE_MS } from "./staging";

const HALF_CIRCUMFERENCE_M = Math.PI * 6_371_008.8;
const EPS = 1e-6;

const distance = fc.oneof(
  fc.double({
    min: 0,
    max: HALF_CIRCUMFERENCE_M,
    noNaN: true,
    noDefaultInfinity: true,
  }),
  fc.double({ min: 0, max: 1100, noNaN: true, noDefaultInfinity: true }),
  fc.double({
    min: 99_000,
    max: 101_000,
    noNaN: true,
    noDefaultInfinity: true,
  }),
);

// Feature: quick-actions, Property 23: Distance, coordinate and age formatting
describe("Property 23: Distance, coordinate and age formatting", () => {
  /** **Validates: Requirements 12.3, 12.6** */
  it("formatDistance picks the range and stays within the error bound", () => {
    fc.assert(
      fc.property(distance, (d) => {
        const f = formatDistance(d);
        if (d < 5) return f.kind === "here";
        if (f.kind === "here") return false;
        const num = Number.parseFloat(f.text);
        if (d < 995) {
          // nearest 10 m
          return (
            f.kind === "m" &&
            /^\d+ m$/.test(f.text) &&
            num % 10 === 0 &&
            Math.abs(num - d) <= 5 + EPS
          );
        }
        if (d < 1000) {
          // rounds up into km at 1000 m
          return f.kind === "m"
            ? /^\d+ m$/.test(f.text) && Math.abs(num - d) <= 5 + EPS
            : /^1\.0 km$/.test(f.text) && Math.abs(num * 1000 - d) <= 50 + EPS;
        }
        if (d < 99_950) {
          return (
            f.kind === "km" &&
            /^\d+\.\d km$/.test(f.text) &&
            Math.abs(num * 1000 - d) <= 50 + EPS
          );
        }
        return (
          f.kind === "km" &&
          /^\d+ km$/.test(f.text) &&
          Math.abs(num * 1000 - d) <= 500 + EPS
        );
      }),
      { numRuns: 300 },
    );
  });

  /** **Validates: Requirements 12.7** */
  it("formatCoords has two signed 4-decimal values and never -0.0000", () => {
    const tiny = fc.double({
      min: -0.00005,
      max: 0.00005,
      noNaN: true,
      noDefaultInfinity: true,
    });
    const lat = fc.oneof(
      fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
      tiny,
      fc.constant(-0),
    );
    const lon = fc.oneof(
      fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
      tiny,
      fc.constant(-0),
    );
    fc.assert(
      fc.property(lat, lon, (la, lo) => {
        const s = formatCoords(la, lo);
        const m = /^(-?\d+\.\d{4}), (-?\d+\.\d{4})$/.exec(s);
        if (m === null) return false;
        if (s.includes("-0.0000")) return false;
        return (
          Math.abs(Number(m[1]) - la) <= 0.00005 + EPS &&
          Math.abs(Number(m[2]) - lo) <= 0.00005 + EPS
        );
      }),
      { numRuns: 300 },
    );
  });

  /** **Validates: Requirements 20.16, 20.17** */
  it("positionAge gives minutes, text and stale for ages 0 to 600,000 ms", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 600_000 }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        (age, readAt) => {
          const r = positionAge(readAt, readAt + age);
          const n = Math.floor(age / 60_000);
          const text =
            n === 0 ? "position from <1 min ago" : `position from ${n} min ago`;
          return (
            r.minutes === n && r.text === text && r.stale === age >= STALE_MS
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});
