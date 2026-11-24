/** Great-circle distance, bearing and 8-point compass. Pure math, no imports. */

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

export type CompassPoint = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

/** Mean Earth radius in metres (IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

const RAD = Math.PI / 180;
const POINTS: readonly CompassPoint[] = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
];

/** Haversine distance in metres. */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const p1 = a.lat * RAD;
  const p2 = b.lat * RAD;
  const dp = (b.lat - a.lat) * RAD;
  const dl = (b.lon - a.lon) * RAD;
  const sp = Math.sin(dp / 2);
  const sl = Math.sin(dl / 2);
  let h = sp * sp + Math.cos(p1) * Math.cos(p2) * sl * sl;
  h = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Initial bearing from a to b in degrees, in [0, 360). */
export function bearingDegrees(a: LatLon, b: LatLon): number {
  const p1 = a.lat * RAD;
  const p2 = b.lat * RAD;
  const dl = (b.lon - a.lon) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x =
    Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const deg = (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;
  // A tiny negative value can round up to exactly 360.
  return deg >= 360 || !Number.isFinite(deg) ? 0 : deg;
}

/** 8-point compass for a bearing. Non-finite input maps to N. */
export function compassPoint(bearing: number): CompassPoint {
  if (!Number.isFinite(bearing)) return "N";
  const b = ((bearing % 360) + 360) % 360;
  const index = Math.floor(((b + 22.5) % 360) / 45);
  return POINTS[index] ?? "N";
}
