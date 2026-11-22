/**
 * Check_Words_Deriver: four words from the Word_List that both phones show,
 * so people can confirm they hold the same Group_Key and Group_Name.
 *
 * words = 4 x 11 bits of SHA-256("dialtone check words v1" || 0x00 || key || name).
 * WebCrypto is reached only through the global `crypto`, read on every call.
 * Never throws, never rejects: every failure resolves to an error Result.
 */

import { GROUP_KEY_LEN } from "./budget";
import { validGroupNameBytes } from "./key-offer";
import type { ErrorOf, Result } from "./types";
import { err, ok } from "./types";
import { WORD_LIST } from "./word-list";

/** DIGEST_FAILED: the SHA-256 digest call rejected (Requirement 2.15). */
export type CheckWordsErrorCode =
  | "BAD_KEY_LENGTH"
  | "BAD_NAME"
  | "DIGEST_FAILED";

export type CheckWordsValue = readonly [string, string, string, string];

/** The 23 ASCII bytes of the domain-separation label. */
const LABEL = "dialtone check words v1";
const DIGEST_LEN = 32;
const BITS_PER_WORD = 11;

/** Reads `count` bits starting at `start`, bit 0 being the top bit of byte 0, as a big-endian number. */
function readBits(bytes: Uint8Array, start: number, count: number): number {
  let n = 0;
  for (let k = 0; k < count; k += 1) {
    const bit = start + k;
    const byte = bytes[bit >> 3] ?? 0;
    n = (n << 1) | ((byte >> (7 - (bit & 7))) & 1);
  }
  return n;
}

/** Returns a Promise that resolves to a Result. Never rejects, never throws. */
export async function checkWords(
  key: Uint8Array,
  nameBytes: Uint8Array,
): Promise<Result<CheckWordsValue, ErrorOf<CheckWordsErrorCode>>> {
  if (!(key instanceof Uint8Array) || key.length !== GROUP_KEY_LEN) {
    return err("BAD_KEY_LENGTH");
  }
  if (!validGroupNameBytes(nameBytes)) return err("BAD_NAME");

  // Fresh input array: the caller's key and name bytes are only read, never handed over.
  const label = new TextEncoder().encode(LABEL);
  const input = new Uint8Array(
    label.length + 1 + key.length + nameBytes.length,
  );
  input.set(label, 0);
  input[label.length] = 0x00;
  input.set(key, label.length + 1);
  input.set(nameBytes, label.length + 1 + key.length);

  let digest: Uint8Array;
  try {
    const buffer = await globalThis.crypto.subtle.digest("SHA-256", input);
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== DIGEST_LEN) {
      return err("DIGEST_FAILED");
    }
    digest = new Uint8Array(buffer);
  } catch {
    return err("DIGEST_FAILED");
  }

  const words: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const word = WORD_LIST[readBits(digest, BITS_PER_WORD * i, BITS_PER_WORD)];
    // Unreachable with the 2048-word list: an 11-bit index is always in range.
    if (word === undefined) return err("DIGEST_FAILED");
    words.push(word);
  }
  const [w0 = "", w1 = "", w2 = "", w3 = ""] = words;
  return ok([w0, w1, w2, w3] as const);
}
