/**
 * Key_Offer_Codec: the KEY_OFFER body (Group_Key followed by Group_Name bytes)
 * and the Valid_Group_Name rules. Pure, total, never throws. UTF-8 is checked
 * by a hand-written walk, so the only runtime facility used is TextEncoder.
 */

import { GROUP_KEY_LEN, GROUP_NAME_MAX } from "./budget";
import type { ErrorOf, Frame, Result } from "./types";
import { err, ok } from "./types";

export type KeyOfferErrorCode =
  | "BAD_KEY_LENGTH"
  | "BAD_NAME"
  | "NOT_KEY_OFFER"
  | "BODY_TOO_SHORT";

/** Why a typed name is not usable, in the order the Create sheet reports it. */
export type GroupNameReason = "EMPTY" | "BAD_CHAR" | "TOO_LONG";

const TYPE_KEY_OFFER = 4;

/**
 * Walks UTF-8 once and returns the code points, or null when the bytes are
 * ill-formed: overlong forms (C0, C1, E0 80..9F, F0 80..8F), encoded
 * surrogates (ED A0..BF), values above U+10FFFF (F4 90.., F5..FF), stray
 * continuation bytes and sequences cut short by the end of the array.
 */
function decodeScalars(bytes: Uint8Array): number[] | null {
  const out: number[] = [];
  const n = bytes.length;
  let i = 0;
  while (i < n) {
    const b0 = bytes[i] ?? -1;
    if (b0 >= 0 && b0 <= 0x7f) {
      out.push(b0);
      i += 1;
      continue;
    }
    let need: number;
    let cp: number;
    let lo = 0x80;
    let hi = 0xbf;
    if (b0 >= 0xc2 && b0 <= 0xdf) {
      need = 1;
      cp = b0 & 0x1f;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      need = 2;
      cp = b0 & 0x0f;
      if (b0 === 0xe0) lo = 0xa0;
      else if (b0 === 0xed) hi = 0x9f;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      need = 3;
      cp = b0 & 0x07;
      if (b0 === 0xf0) lo = 0x90;
      else if (b0 === 0xf4) hi = 0x8f;
    } else {
      return null;
    }
    // A missing byte reads as -1 and fails every range check below.
    const b1 = bytes[i + 1] ?? -1;
    if (b1 < lo || b1 > hi) return null;
    cp = (cp << 6) | (b1 & 0x3f);
    for (let k = 2; k <= need; k += 1) {
      const b = bytes[i + k] ?? -1;
      if (b < 0x80 || b > 0xbf) return null;
      cp = (cp << 6) | (b & 0x3f);
    }
    out.push(cp);
    i += 1 + need;
  }
  return out;
}

function isControl(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);
}

function isWhitespace(cp: number): boolean {
  return String.fromCodePoint(cp).trim() === "";
}

/** true iff the bytes are a Valid_Group_Name. */
export function validGroupNameBytes(bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array)) return false;
  if (bytes.length < 1 || bytes.length > GROUP_NAME_MAX) return false;
  const cps = decodeScalars(bytes);
  if (cps === null) return false;
  const first = cps[0];
  const last = cps[cps.length - 1];
  if (first === undefined || last === undefined) return false;
  if (isWhitespace(first) || isWhitespace(last)) return false;
  for (const cp of cps) {
    if (isControl(cp)) return false;
  }
  return true;
}

/** key (16) followed by name bytes. Name must be a Valid_Group_Name. Key length is checked first. */
export function keyOfferBody(
  key: Uint8Array,
  nameBytes: Uint8Array,
): Result<Uint8Array, ErrorOf<"BAD_KEY_LENGTH" | "BAD_NAME">> {
  if (!(key instanceof Uint8Array) || key.length !== GROUP_KEY_LEN) {
    return err("BAD_KEY_LENGTH");
  }
  if (!validGroupNameBytes(nameBytes)) return err("BAD_NAME");
  const body = new Uint8Array(GROUP_KEY_LEN + nameBytes.length);
  body.set(key, 0);
  body.set(nameBytes, GROUP_KEY_LEN);
  return ok(body);
}

/** NOT_KEY_OFFER (type is not 4), BODY_TOO_SHORT (< GROUP_KEY_LEN), BAD_NAME. New arrays, no aliasing. */
export function parseKeyOffer(
  frame: Frame,
): Result<
  { key: Uint8Array; nameBytes: Uint8Array },
  ErrorOf<"NOT_KEY_OFFER" | "BODY_TOO_SHORT" | "BAD_NAME">
> {
  if (frame?.header?.type !== TYPE_KEY_OFFER) return err("NOT_KEY_OFFER");
  const body = frame.body;
  if (!(body instanceof Uint8Array) || body.length < GROUP_KEY_LEN) {
    return err("BODY_TOO_SHORT");
  }
  const nameBytes = body.slice(GROUP_KEY_LEN);
  if (!validGroupNameBytes(nameBytes)) return err("BAD_NAME");
  return ok({ key: body.slice(0, GROUP_KEY_LEN), nameBytes });
}

/** Typed text to bytes: trim, NFC, then check. The reason is for the Create sheet (Requirement 1.3). */
export function groupNameFromText(
  typed: string,
): Result<{ name: string; nameBytes: Uint8Array }, ErrorOf<GroupNameReason>> {
  if (typeof typed !== "string") return err("EMPTY");
  const name = typed.trim().normalize("NFC");
  if (name.length === 0) return err("EMPTY");
  // for..of yields a lone surrogate as its own one-unit string, and a valid
  // pair as one code point of U+10000 or above.
  for (const ch of name) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isControl(cp) || (cp >= 0xd800 && cp <= 0xdfff)) {
      return err("BAD_CHAR");
    }
  }
  const nameBytes = new TextEncoder().encode(name);
  if (nameBytes.length > GROUP_NAME_MAX) return err("TOO_LONG");
  // Defensive: trim and the scan above already cover every byte rule.
  if (!validGroupNameBytes(nameBytes)) return err("BAD_CHAR");
  return ok({ name, nameBytes });
}

/** Decodes valid name bytes to a string for display. Only call after validGroupNameBytes. Returns "" for ill-formed bytes. */
export function groupNameText(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) return "";
  const cps = decodeScalars(bytes);
  if (cps === null) return "";
  let text = "";
  for (const cp of cps) text += String.fromCodePoint(cp);
  return text;
}
