import { describe, expect, it } from "vitest";
import { compassPoint } from "../../protocol/index";
import {
  formatCoords,
  formatDistance,
  nearFor,
  showsAccuracyLine,
} from "./near";

/** The distance line the slip shows: "<distance> <point> of you". */
function line(
  own: { lat: number; lon: number },
  place: { lat: number; lon: number },
) {
  const near = nearFor(own, place);
  if (near === null || near.kind === "here") return null;
  const d = formatDistance(near.meters);
  if (d.kind === "here") return null;
  return `${d.text} ${compassPoint(near.bearing)} of you`;
}

describe("formatCoords (12.3)", () => {
  it("shows four decimals, comma and space", () => {
    expect(formatCoords(6.4612, 3.4031)).toBe("6.4612, 3.4031");
  });
  it("keeps signs and rounds to four decimals", () => {
    expect(formatCoords(-33.86882, 151.20931)).toBe("-33.8688, 151.2093");
  });
  it("never shows -0.0000", () => {
    expect(formatCoords(-0.00001, -0.00004)).toBe("0.0000, 0.0000");
  });
});

describe("formatDistance (12.6, 12.7)", () => {
  it("rounds below 1 km to the nearest 10 m", () => {
    expect(formatDistance(450)).toEqual({ kind: "m", text: "450 m" });
    expect(formatDistance(454)).toEqual({ kind: "m", text: "450 m" });
    expect(formatDistance(455)).toEqual({ kind: "m", text: "460 m" });
  });
  it("treats 4 m as here and 5 m as 10 m", () => {
    expect(formatDistance(4)).toEqual({ kind: "here" });
    expect(formatDistance(0)).toEqual({ kind: "here" });
    expect(formatDistance(5)).toEqual({ kind: "m", text: "10 m" });
  });
  it("rounds 995 m up to 1.0 km", () => {
    expect(formatDistance(995)).toEqual({ kind: "km", text: "1.0 km" });
    expect(formatDistance(994)).toEqual({ kind: "m", text: "990 m" });
  });
  it("shows one decimal from 1 km", () => {
    expect(formatDistance(1234)).toEqual({ kind: "km", text: "1.2 km" });
    expect(formatDistance(99_940)).toEqual({ kind: "km", text: "99.9 km" });
  });
  it("switches to whole km at 99.95 km", () => {
    expect(formatDistance(99_950)).toEqual({ kind: "km", text: "100 km" });
    expect(formatDistance(344_000)).toEqual({ kind: "km", text: "344 km" });
  });
});

describe("nearFor and the distance line (12.4)", () => {
  const own = { lat: 6.4612, lon: 3.4031 };

  it("is null without an Own_Position", () => {
    expect(nearFor(null, own)).toBeNull();
  });
  it("is here for the same spot", () => {
    expect(nearFor(own, own)).toEqual({ kind: "here" });
  });
  it("reads '1.2 km NE of you'", () => {
    // about 0.85 km north and 0.85 km east
    const place = { lat: own.lat + 0.00765, lon: own.lon + 0.00765 };
    expect(line(own, place)).toBe("1.2 km NE of you");
  });
  it("reads '450 m SW of you'", () => {
    // about 318 m south and 318 m west
    const d = 0.00286;
    const place = { lat: own.lat - d, lon: own.lon - d };
    expect(line(own, place)).toBe("450 m SW of you");
  });
});

describe("accuracy line rule (12.10)", () => {
  const away = (meters: number) =>
    ({ kind: "away", meters, bearing: 0 }) as const;

  it("always shows for the accuracy byte 255, with or without a distance", () => {
    expect(showsAccuracyLine(255, null)).toBe(true);
    expect(showsAccuracyLine(255, away(50_000))).toBe(true);
  });
  it("does not show without an Own_Position for a known accuracy", () => {
    expect(showsAccuracyLine(254, null)).toBe(false);
  });
  it("compares against the rounded distance shown", () => {
    // 124 m shows as "120 m"
    expect(showsAccuracyLine(120, away(124))).toBe(false);
    expect(showsAccuracyLine(121, away(124))).toBe(true);
    // 1234 m shows as "1.2 km" = 1200 m; accuracy is at most 254 here
    expect(showsAccuracyLine(254, away(1234))).toBe(false);
  });
  it("shows for any non-zero accuracy at your position", () => {
    expect(showsAccuracyLine(3, { kind: "here" })).toBe(true);
    expect(showsAccuracyLine(0, { kind: "here" })).toBe(false);
  });
});
