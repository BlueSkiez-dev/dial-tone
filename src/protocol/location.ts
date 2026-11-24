/** LOCATION body: lat (3 bytes), lon (3 bytes), accuracy (1 byte), then the Note. */

import type { ErrorOf, Result } from "./types";
import { err, ok } from "./types";

export const LOCATION_FIXED_LEN = 7;
/** Accuracy byte meaning "255 m or worse, or unknown". */
export const ACCURACY_UNKNOWN = 255;

export type LocationErrorCode =
  | "BAD_LATITUDE"
  | "BAD_LONGITUDE"
  | "BODY_TOO_SHORT";

export interface LocationFix {
  readonly lat: number;
  readonly lon: number;
  /** Metres. Missing or non-finite encodes as 255. */
  readonly accuracyM?: number;
  /** UTF-8 Note bytes. Default: empty. */
  readonly note?: Uint8Array;
}

export interface DecodedLocation {
  readonly lat: number;
  readonly lon: number;
  /** 0..255. 255 means "255 m or worse, or unknown". */
  readonly accuracyM: number;
  /** A copy. Never aliases the input. */
  readonly note: Uint8Array;
}

/** 2^24 - 1: the largest 24-bit value. */
const N = 16_777_215;

function validAxis(v: unknown, limit: number): v is number {
  return (
    typeof v === "number" && Number.isFinite(v) && v >= -limit && v <= limit
  );
}

function quantise(shifted: number, span: number): number {
  const q = Math.round((shifted * N) / span);
  return Math.min(N, Math.max(0, q));
}

export function encodeLocation(
  x: LocationFix,
): Result<Uint8Array, ErrorOf<"BAD_LATITUDE" | "BAD_LONGITUDE">> {
  if (!x || typeof x !== "object") return err("BAD_LATITUDE");
  if (!validAxis(x.lat, 90)) return err("BAD_LATITUDE");
  if (!validAxis(x.lon, 180)) return err("BAD_LONGITUDE");
  const lat24 = quantise(x.lat + 90, 180);
  const lon24 = quantise(x.lon + 180, 360);
  const acc =
    typeof x.accuracyM === "number" && Number.isFinite(x.accuracyM)
      ? Math.min(255, Math.max(0, Math.ceil(x.accuracyM)))
      : ACCURACY_UNKNOWN;
  const note = x.note instanceof Uint8Array ? x.note : new Uint8Array(0);
  const body = new Uint8Array(LOCATION_FIXED_LEN + note.length);
  body[0] = (lat24 >>> 16) & 0xff;
  body[1] = (lat24 >>> 8) & 0xff;
  body[2] = lat24 & 0xff;
  body[3] = (lon24 >>> 16) & 0xff;
  body[4] = (lon24 >>> 8) & 0xff;
  body[5] = lon24 & 0xff;
  body[6] = acc;
  body.set(note, LOCATION_FIXED_LEN);
  return ok(body);
}

export function decodeLocation(
  body: Uint8Array,
): Result<DecodedLocation, ErrorOf<"BODY_TOO_SHORT">> {
  if (!(body instanceof Uint8Array) || body.length < LOCATION_FIXED_LEN) {
    return err("BODY_TOO_SHORT");
  }
  const b = (i: number): number => body[i] ?? 0;
  const lat24 = b(0) * 65536 + b(1) * 256 + b(2);
  const lon24 = b(3) * 65536 + b(4) * 256 + b(5);
  const lat = Math.min(90, Math.max(-90, (lat24 * 180) / N - 90));
  const lon = Math.min(180, Math.max(-180, (lon24 * 360) / N - 180));
  return ok({
    lat,
    lon,
    accuracyM: b(6),
    note: body.slice(LOCATION_FIXED_LEN),
  });
}
