import { describe, expect, it } from "vitest";
import { bearingDegrees, compassPoint, distanceMeters } from "./geo";

const O = { lat: 0, lon: 0 };

describe("bearingDegrees", () => {
  it("gives the cardinal bearings within 0.01 degrees", () => {
    const cases: [number, number, number][] = [
      [1, 0, 0],
      [0, 1, 90],
      [-1, 0, 180],
      [0, -1, 270],
    ];
    for (const [lat, lon, want] of cases) {
      expect(Math.abs(bearingDegrees(O, { lat, lon }) - want)).toBeLessThan(
        0.01,
      );
    }
  });

  it("is 0 for a position against itself", () => {
    const a = { lat: 48.85, lon: 2.35 };
    expect(bearingDegrees(a, a)).toBe(0);
  });
});

describe("distanceMeters", () => {
  it("is 111,195 m from (0,0) to (0,1) within 100 m", () => {
    expect(
      Math.abs(distanceMeters(O, { lat: 0, lon: 1 }) - 111_195),
    ).toBeLessThan(100);
  });

  it("is about 344 km from Paris to London within 2 km", () => {
    const paris = { lat: 48.8566, lon: 2.3522 };
    const london = { lat: 51.5074, lon: -0.1278 };
    expect(Math.abs(distanceMeters(paris, london) - 344_000)).toBeLessThan(
      2000,
    );
  });

  it("is 0 for a position against itself", () => {
    const a = { lat: 10, lon: 20 };
    expect(distanceMeters(a, a)).toBe(0);
  });
});

describe("compassPoint", () => {
  it("maps bearings to the 8 points", () => {
    expect(compassPoint(0)).toBe("N");
    expect(compassPoint(359)).toBe("N");
    expect(compassPoint(45)).toBe("NE");
    expect(compassPoint(90)).toBe("E");
    expect(compassPoint(225)).toBe("SW");
    expect(compassPoint(315)).toBe("NW");
  });

  it("maps non-finite input to N", () => {
    expect(compassPoint(Number.NaN)).toBe("N");
  });
});
