/**
 * Group_Cipher: the Group_Key and AES-GCM sealing of frame bodies.
 *
 * Key: GROUP_KEY_LEN random bytes, imported as a non-extractable AES-GCM key.
 * Seal and open: IV from `ivFor(messageId, index)`, AAD from
 * `aadFor({ messageId, type, total })`, tag of TAG_LEN bytes. Hop, TTL, the
 * multi-frame flag and the CRC are never read, so relays can patch routing.
 *
 * WebCrypto is reached only through the global `crypto`, read on every call.
 * No module state holds a key. The async functions never throw or reject:
 * every failure resolves to an error Result.
 */

import {
  GROUP_KEY_LEN,
  MAX_FRAMES,
  MESSAGE_ID_LEN,
  plaintextCapacity,
  TAG_LEN,
} from "./budget";
import { aadFor, ivFor } from "./frame-crypto-inputs";
import type { ErrorOf, Frame, FrameHeader, Result } from "./types";
import { err, ok } from "./types";

export type NewGroupKeyErrorCode = "BAD_RNG";
/** IMPORT_FAILED: the WebCrypto importKey call rejected (Requirement 8.1). */
export type ImportErrorCode = "BAD_KEY_LENGTH" | "IMPORT_FAILED";
export type SealErrorCode =
  | "BAD_ID_LENGTH"
  | "BAD_TYPE"
  | "BAD_FRAME_INDEX"
  | "KEY_OFFER_ENCRYPTED"
  | "PLAINTEXT_TOO_LONG"
  | "SEAL_FAILED";
export type OpenErrorCode =
  | "NOT_ENCRYPTED"
  | "BODY_TOO_SHORT"
  | "BAD_ID_LENGTH"
  | "BAD_TYPE"
  | "BAD_FRAME_INDEX"
  | "OPEN_FAILED";

/** Same shape as message-id.ts Rng: called with the number of bytes wanted. */
export type KeyRng = (n: number) => Uint8Array;

/** The fields of a header that the cipher authenticates (AAD) or derives the IV from. */
export type SealHeader = Pick<
  FrameHeader,
  "messageId" | "type" | "index" | "total"
>;

const ALGORITHM = "AES-GCM";
/** KEY_OFFER carries the key itself and is never sealed. */
const TYPE_KEY_OFFER = 4;
const KEY_BITS = GROUP_KEY_LEN * 8;
const TAG_BITS = TAG_LEN * 8;

/** Read on every call, never cached (Requirement 19.7). */
const webcrypto = (): SubtleCrypto => globalThis.crypto.subtle;

function defaultKeyRng(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function isIntInRange(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}

type HeaderCheckCode = "BAD_ID_LENGTH" | "BAD_TYPE" | "BAD_FRAME_INDEX";

/** The shared header checks of seal and open, in order. Null when all pass. */
function checkHeader(h: SealHeader): HeaderCheckCode | null {
  if (
    !(h.messageId instanceof Uint8Array) ||
    h.messageId.length !== MESSAGE_ID_LEN
  ) {
    return "BAD_ID_LENGTH";
  }
  if (!isIntInRange(h.type, 0, 5)) return "BAD_TYPE";
  if (!isIntInRange(h.total, 1, MAX_FRAMES)) return "BAD_FRAME_INDEX";
  if (!isIntInRange(h.index, 0, h.total - 1)) return "BAD_FRAME_INDEX";
  return null;
}

/** IV and AAD for a header that passed `checkHeader`. Null only if the Crypto_Inputs disagree. */
function gcmParams(h: SealHeader): AesGcmParams | null {
  const aad = aadFor({ messageId: h.messageId, type: h.type, total: h.total });
  const iv = ivFor(h.messageId, h.index);
  if (!aad.ok || !iv.ok) return null;
  return {
    name: ALGORITHM,
    iv: new Uint8Array(iv.value),
    additionalData: new Uint8Array(aad.value),
    tagLength: TAG_BITS,
  };
}

/**
 * GROUP_KEY_LEN random bytes in a new array that shares no memory with the
 * RNG's output. Returns BAD_RNG when the RNG returns anything else, and never
 * falls back to the default RNG when an injected RNG misbehaves.
 */
export function newGroupKey(
  rng: KeyRng = defaultKeyRng,
): Result<Uint8Array, ErrorOf<NewGroupKeyErrorCode>> {
  const bytes = rng(GROUP_KEY_LEN);
  if (!(bytes instanceof Uint8Array) || bytes.length !== GROUP_KEY_LEN) {
    return err("BAD_RNG");
  }
  return ok(bytes.slice());
}

/**
 * AES-GCM, 128 bits, extractable false, usages exactly ["encrypt", "decrypt"].
 * A `raw` that is not GROUP_KEY_LEN bytes returns BAD_KEY_LENGTH without
 * reaching WebCrypto. Never throws or rejects.
 */
export async function importGroupKey(
  raw: Uint8Array,
): Promise<Result<CryptoKey, ErrorOf<ImportErrorCode>>> {
  if (!(raw instanceof Uint8Array) || raw.length !== GROUP_KEY_LEN) {
    return err("BAD_KEY_LENGTH");
  }
  try {
    const key = await webcrypto().importKey(
      "raw",
      raw.slice(),
      { name: ALGORITHM, length: KEY_BITS },
      false,
      ["encrypt", "decrypt"],
    );
    return ok(key);
  } catch {
    return err("IMPORT_FAILED");
  }
}

/**
 * Returns ciphertext || tag, exactly plaintext.length + TAG_LEN bytes.
 * Errors, in order: BAD_ID_LENGTH, BAD_TYPE, BAD_FRAME_INDEX,
 * KEY_OFFER_ENCRYPTED, PLAINTEXT_TOO_LONG, SEAL_FAILED. Never throws or rejects.
 */
export async function sealBody(
  key: CryptoKey,
  header: SealHeader,
  plaintext: Uint8Array,
): Promise<Result<Uint8Array, ErrorOf<SealErrorCode>>> {
  try {
    const bad = checkHeader(header);
    if (bad !== null) return err(bad);
    if (header.type === TYPE_KEY_OFFER) return err("KEY_OFFER_ENCRYPTED");
    if (!(plaintext instanceof Uint8Array)) return err("SEAL_FAILED");
    const capacity = plaintextCapacity({
      encrypted: true,
      multi: header.total > 1,
    });
    if (plaintext.length > capacity) return err("PLAINTEXT_TOO_LONG");

    const params = gcmParams(header);
    if (params === null) return err("SEAL_FAILED");
    const buffer = await webcrypto().encrypt(params, key, plaintext.slice());
    if (
      !(buffer instanceof ArrayBuffer) ||
      buffer.byteLength !== plaintext.length + TAG_LEN
    ) {
      return err("SEAL_FAILED");
    }
    return ok(new Uint8Array(buffer));
  } catch {
    return err("SEAL_FAILED");
  }
}

/**
 * Opens the Body of a Sealed_Frame (ciphertext || tag). Returns a new array of
 * body.length - TAG_LEN bytes that does not alias the Body; a Body of exactly
 * TAG_LEN bytes opens to an empty array.
 * Errors, in order: NOT_ENCRYPTED, BODY_TOO_SHORT, BAD_ID_LENGTH, BAD_TYPE,
 * BAD_FRAME_INDEX, OPEN_FAILED. Never throws or rejects.
 */
export async function openBody(
  key: CryptoKey,
  frame: Frame,
): Promise<Result<Uint8Array, ErrorOf<OpenErrorCode>>> {
  try {
    const { header, body } = frame;
    if (header.encrypted !== true) return err("NOT_ENCRYPTED");
    if (!(body instanceof Uint8Array)) return err("OPEN_FAILED");
    if (body.length < TAG_LEN) return err("BODY_TOO_SHORT");
    const bad = checkHeader(header);
    if (bad !== null) return err(bad);

    const params = gcmParams(header);
    if (params === null) return err("OPEN_FAILED");
    const buffer = await webcrypto().decrypt(params, key, body.slice());
    if (
      !(buffer instanceof ArrayBuffer) ||
      buffer.byteLength !== body.length - TAG_LEN
    ) {
      return err("OPEN_FAILED");
    }
    return ok(new Uint8Array(buffer));
  } catch {
    return err("OPEN_FAILED");
  }
}
