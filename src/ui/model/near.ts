/**
 * Display formatting for quick-action positions (quick-actions Requirement 12).
 * Pure. Geo comes through the protocol public exports only.
 */

import {
  bearingDegrees,
  distanceMeters,
  type LatLon,
} from "../../protocol/index";

import type { NearView } from "./tape";

/** `NearView` is defined in tape.ts; re-exported so existing imports keep working. */
export type { NearView };

export type FormattedDistance =
  | { kind: "here" }
  | { kind: "m" | "km"; text: string };

/** Switch from one-decimal to whole kilometres at this distance. */
const WHOLE_KM_M = 99_950;

function fixed4(n: number): string {
  const s = n.toFixed(4);
  return s === "-0.0000" ? "0.0000" : s;
}

/** "6.4612, 3.4031": four decimals each, display only. */
export function formatCoords(lat: number, lon: number): string {
  return `${fixed4(lat)}, ${fixed4(lon)}`;
}

/** Distance and bearing from `own` to `place`, or null without an Own_Position. */
export function nearFor(own: LatLon | null, place: LatLon): NearView | null {
  if (own === null) return null;
  const meters = distanceMeters(own, place);
  const rounded = formatDistance(meters);
  if (rounded.kind === "here") return { kind: "here" };
  return { kind: "away", meters, bearing: bearingDegrees(own, place) };
}

/** Accuracy byte value meaning "255 m or worse or unknown". */
const ACCURACY_UNKNOWN = 255;

/**
 * Requirement 12.10: show "Position may be inaccurate" when the accuracy byte
 * is 255, or when the accuracy is larger than the rounded distance shown
 * ("here" counts as 0 m). Without an Own_Position only the 255 rule applies.
 */
export function showsAccuracyLine(
  accuracyM: number,
  near: NearView | null,
): boolean {
  if (!Number.isFinite(accuracyM) || accuracyM >= ACCURACY_UNKNOWN) return true;
  if (near === null) return false;
  if (near.kind === "here") return accuracyM > 0;
  const d = formatDistance(near.meters);
  if (d.kind === "here") return accuracyM > 0;
  const shown = Number.parseFloat(d.text) * (d.kind === "km" ? 1000 : 1);
  return accuracyM > shown;
}

/**
 * Below 1 km: nearest 10 m, "here" when that is 0 (under 5 m). If rounding
 * reaches 1000 it switches to km. From 1 km: one decimal up to 99.95 km, whole km above.
 */
export function formatDistance(meters: number): FormattedDistance {
  const m = Number.isFinite(meters) && meters > 0 ? meters : 0;
  if (m < 1000) {
    const r = Math.round(m / 10) * 10;
    if (r === 0) return { kind: "here" };
    if (r < 1000) return { kind: "m", text: `${r} m` };
  }
  if (m < WHOLE_KM_M)
    return { kind: "km", text: `${(m / 1000).toFixed(1)} km` };
  return { kind: "km", text: `${Math.round(m / 1000)} km` };
}
