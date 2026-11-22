import type { Result } from "../../protocol/index";
import {
  encodeFrame,
  GGWAVE_MAX_PAYLOAD,
  hasSeen,
  keyOfferBody,
  makeFrames,
  messageKey,
  newMessageId,
  sealBody,
  splitPayload,
} from "../../protocol/index";
import { wellLimit } from "./meter";
import { type BuiltWire, SEND_TTL } from "./send";

type Rng = Parameters<typeof newMessageId>[0];

/** Why a Locked draft could not be built. None of these sends anything open. */
export type SealedBuildError =
  | "EMPTY"
  | "TOO_LONG"
  | "ID_FAILED"
  | "SEAL_FAILED"
  | "FRAME_FAILED";

/** Most `newMessageId` draws per sealed build (Requirement 8.9). */
export const ID_ATTEMPTS = 3;

export interface SealedBuildDeps {
  readonly rng?: Rng;
  readonly seal?: typeof sealBody;
}

/**
 * Builds the single-frame, encrypted TEXT wire for a Locked draft
 * (Requirements 8.7 to 8.15). Empty and over-limit drafts fail before any
 * protocol or WebCrypto call. Each build draws fresh message IDs and skips any
 * whose Message_Key is already in `seen`. Any failure returns an error; there
 * is no open fallback (Requirement 8.14). The wire is `N + 12 + 16` bytes.
 */
export async function buildSealedWire(
  text: string,
  key: CryptoKey,
  seen: readonly string[],
  deps: SealedBuildDeps = {},
): Promise<Result<BuiltWire, { code: SealedBuildError }>> {
  const payload = new TextEncoder().encode(text);
  if (payload.length === 0) return fail("EMPTY");
  if (payload.length > wellLimit("locked")) return fail("TOO_LONG");

  const parts = splitPayload(payload, {
    encrypted: true,
    utf8Boundaries: true,
  });
  if (!parts.ok || parts.value.length !== 1 || !parts.value[0]) {
    return fail("TOO_LONG");
  }
  const chunk = parts.value[0];

  let messageId: Uint8Array | null = null;
  for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
    const id = newMessageId(deps.rng);
    if (!id.ok) return fail("ID_FAILED");
    if (!hasSeen(seen, messageKey(id.value, 0))) {
      messageId = id.value;
      break;
    }
  }
  if (messageId === null) return fail("ID_FAILED");

  const seal = deps.seal ?? sealBody;
  const sealed = await seal(
    key,
    { messageId, type: 0, index: 0, total: 1 },
    chunk,
  );
  if (!sealed.ok) return fail("SEAL_FAILED");

  const frames = makeFrames(
    { type: 0, encrypted: true, hop: 0, ttl: SEND_TTL, messageId },
    [sealed.value],
  );
  if (!frames.ok || frames.value.length !== 1 || !frames.value[0]) {
    return fail("FRAME_FAILED");
  }

  const wire = encodeFrame(frames.value[0]);
  if (!wire.ok || wire.value.length > GGWAVE_MAX_PAYLOAD) {
    return fail("FRAME_FAILED");
  }
  return {
    ok: true,
    value: { wire: wire.value, messageId, bytes: payload.length },
  };
}

/**
 * Why a key screech could not be built. `BAD_KEY_LENGTH` and `BAD_NAME` pass
 * through from `keyOfferBody`; the controller only holds 16-byte keys, so
 * `BAD_KEY_LENGTH` is a guard, not an expected case.
 */
export type KeyScreechError =
  | "BAD_KEY_LENGTH"
  | "BAD_NAME"
  | "ID_FAILED"
  | "FRAME_FAILED";

function fail<C extends string>(code: C): { ok: false; error: { code: C } } {
  return { ok: false, error: { code } };
}

/**
 * Builds the single KEY_OFFER wire for a key screech (Requirement 3.8): type 4,
 * encrypted 0, total 1, index 0, hop 0, TTL 0, body from `keyOfferBody`.
 * Every call draws a new message ID, so a repeat screech is never a duplicate
 * (Requirement 4.4). Any failed step returns an error and nothing is sent
 * (Requirement 3.12). The wire is `28 + nameBytes.length` bytes, at most 60.
 */
export function buildKeyScreech(
  key: Uint8Array,
  nameBytes: Uint8Array,
  rng?: Rng,
): Result<Uint8Array, { code: KeyScreechError }> {
  const body = keyOfferBody(key, nameBytes);
  if (!body.ok) return fail(body.error.code);

  const id = newMessageId(rng);
  if (!id.ok) return fail("ID_FAILED");

  const frames = makeFrames(
    { type: 4, encrypted: false, hop: 0, ttl: 0, messageId: id.value },
    [body.value],
  );
  if (!frames.ok || frames.value.length !== 1 || !frames.value[0]) {
    return fail("FRAME_FAILED");
  }

  const wire = encodeFrame(frames.value[0]);
  if (!wire.ok) return fail("FRAME_FAILED");
  return { ok: true, value: wire.value };
}
