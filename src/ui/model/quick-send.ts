import type { Result } from "../../protocol/index";
import {
  encodeFrame,
  encodeLocation,
  GGWAVE_MAX_PAYLOAD,
  hasSeen,
  LOCATION_FIXED_LEN,
  makeFrames,
  messageKey,
  newMessageId,
  plaintextCapacity,
  SEND_TTL,
  SOS_TTL,
  type sealBody,
} from "../../protocol/index";
import type { SendMode } from "./meter";
import type { BuiltWire } from "./send";
import { ID_ATTEMPTS } from "./send-sealed";

/** Defined in src/protocol (budget.ts); re-exported for existing imports. */
export { SOS_TTL };

export type QuickType = "sos" | "safe" | "location";

type Rng = Parameters<typeof newMessageId>[0];

/** Frame type numbers: LOCATION 1, SAFE 2, SOS 3. */
const FRAME_TYPE = { location: 1, safe: 2, sos: 3 } as const;

/** The one place that decides sealing (Requirement 22.1). SOS is plain in every mode. */
export function sealedFor(type: QuickType, mode: SendMode): boolean {
  return type !== "sos" && mode === "locked";
}

export interface QuickRequest {
  readonly type: QuickType;
  readonly note: string;
  readonly position?: { lat: number; lon: number; accuracyM: number };
  readonly mode: SendMode;
  /** Present in Locked mode. A Locked SAFE or LOCATION with no key returns SEAL_FAILED. */
  readonly key?: CryptoKey;
  readonly seen?: readonly string[];
  /** Asks for a sealed frame. Default: sealedFor(type, mode). */
  readonly sealRequested?: boolean;
}

/** Injected so a test counts calls (Requirement 22.5). */
export interface QuickDeps {
  readonly sealBody: typeof sealBody;
  readonly newMessageId?: typeof newMessageId;
  readonly rng?: Rng;
}

export type QuickBuildError =
  | "SOS_NOT_SEALABLE"
  | "TOO_LONG"
  | "BAD_POSITION"
  | "ID_FAILED"
  | "SEAL_FAILED"
  | "FRAME_FAILED";

function fail(code: QuickBuildError): {
  ok: false;
  error: { code: QuickBuildError };
} {
  return { ok: false, error: { code } };
}

/** Whole body limit L shown as "N / L B". */
export function bodyLimit(type: QuickType, mode: SendMode): number {
  return plaintextCapacity({
    encrypted: sealedFor(type, mode),
    multi: false,
  });
}

/** Note limit in bytes. SOS: plain capacity in every mode. LOCATION: body limit minus 7. */
export function noteLimit(type: QuickType, mode: SendMode): number {
  const body = bodyLimit(type, mode);
  return type === "location" ? body - LOCATION_FIXED_LEN : body;
}

/**
 * The only quick-action wire builder. Sealed or plain follows `sealedFor`; a
 * failed seal never falls back to plain (Requirements 22.1 to 22.3).
 */
export async function buildQuickWire(
  r: QuickRequest,
  deps: QuickDeps,
): Promise<Result<BuiltWire, { code: QuickBuildError }>> {
  if (r.type === "sos" && r.sealRequested === true) {
    return fail("SOS_NOT_SEALABLE");
  }

  const note = new TextEncoder().encode(r.note);
  if (note.length > noteLimit(r.type, r.mode)) return fail("TOO_LONG");

  let body: Uint8Array = note;
  if (r.type === "location") {
    if (r.position === undefined) return fail("BAD_POSITION");
    const loc = encodeLocation({
      lat: r.position.lat,
      lon: r.position.lon,
      accuracyM: r.position.accuracyM,
      note,
    });
    if (!loc.ok) return fail("BAD_POSITION");
    body = loc.value;
  }

  const sealed =
    r.type !== "sos" && (r.sealRequested ?? sealedFor(r.type, r.mode));
  const draw = deps.newMessageId ?? newMessageId;
  const seen = r.seen ?? [];

  let messageId: Uint8Array | null = null;
  const attempts = sealed ? ID_ATTEMPTS : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const id = draw(deps.rng);
    if (!id.ok) return fail("ID_FAILED");
    if (!sealed || !hasSeen(seen, messageKey(id.value, 0))) {
      messageId = id.value;
      break;
    }
  }
  if (messageId === null) return fail("ID_FAILED");

  const type = FRAME_TYPE[r.type];
  let frameBody: Uint8Array = body;
  if (sealed) {
    if (r.key === undefined) return fail("SEAL_FAILED");
    const out = await deps.sealBody(
      r.key,
      { messageId, type, index: 0, total: 1 },
      body,
    );
    if (!out.ok) return fail("SEAL_FAILED");
    frameBody = out.value;
  }

  const frames = makeFrames(
    {
      type,
      encrypted: sealed,
      hop: 0,
      ttl: r.type === "sos" ? SOS_TTL : SEND_TTL,
      messageId,
    },
    [frameBody],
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
    value: { wire: wire.value, messageId, bytes: body.length },
  };
}
