import type { Frame } from "../../protocol/index";
import {
  canRelay,
  hasSeen,
  markSeen,
  messageKey,
  reassemble,
  SEEN_MAX,
} from "../../protocol/index";
import { quickSlipFromBody, slipKindFor } from "./quick-slip";
import { type RelayMeta, type Slip, sanitizeText } from "./tape";

export interface ReceiveState {
  /** Message_Keys (`messageKey`), newest last, capped at SEEN_MAX. */
  readonly seen: readonly string[];
  /**
   * Frames of unfinished multi-frame messages by hex message id, capped at PARTIAL_MAX.
   * For a sealed message each stored frame's body is the opened plaintext chunk.
   */
  readonly partial: Readonly<Record<string, readonly Frame[]>>;
  /** Hex message ids of sealed multi-frame messages that finished or failed, newest last, capped at CLOSED_MAX. */
  readonly closed: readonly string[];
}

export { SEEN_MAX };
/** Design parameter. */
export const PARTIAL_MAX = 8;
/** Design parameter: sealed message ids remembered as finished or failed. */
export const CLOSED_MAX = 64;

export const EMPTY_RECEIVE: ReceiveState = {
  seen: [],
  partial: {},
  closed: [],
};

const TYPE_TEXT = 0;
const TYPE_KEY_OFFER = 4;

/** LOCATION (1), SAFE (2) and SOS (3). */
function isQuick(type: number): boolean {
  return type >= 1 && type <= 3;
}

/** What the controller does with one classified frame. */
export type Action =
  /** Own echo, duplicate, an unfinished open multi-frame message, or a frame of a closed sealed message. */
  | { kind: "none" }
  /** Open TEXT, unreadable or unsupported: print now. */
  | { kind: "slip"; slip: Slip; holdsWire: boolean }
  /** Encrypted TEXT: needs `openBody`, then `commitSealed`. */
  | { kind: "sealed"; frame: Frame }
  /** KEY_OFFER (type 4): goes to the group model. */
  | { kind: "key-offer"; frame: Frame };

function hex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Only ever called with plaintext: an open body or an opened sealed body. */
function decodeText(bytes: Uint8Array): string {
  return sanitizeText(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
}

function heard(
  id: string,
  atMs: number,
  payload: Uint8Array,
  relay: RelayMeta,
): Slip {
  return {
    kind: "heard",
    id,
    at: atMs,
    text: decodeText(payload),
    bytes: payload.length,
    hop: relay.hop,
    relay,
  };
}

function locked(
  id: string,
  atMs: number,
  plaintext: Uint8Array,
  group: string,
  relay: RelayMeta,
): Slip {
  return {
    kind: "locked",
    id,
    at: atMs,
    text: decodeText(plaintext),
    bytes: plaintext.length,
    hop: relay.hop,
    group,
    relay,
  };
}

/** Holds no text and no byte of the body. */
function lockedNoKey(id: string, atMs: number, relay: RelayMeta): Slip {
  return { kind: "locked-no-key", id, at: atMs, hop: relay.hop, relay };
}

function capPartial(
  partial: Record<string, readonly Frame[]>,
): Record<string, readonly Frame[]> {
  const keys = Object.keys(partial);
  for (let i = 0; keys.length - i > PARTIAL_MAX; i++) {
    delete partial[keys[i] as string];
  }
  return partial;
}

function closeId(closed: readonly string[], msgHex: string): readonly string[] {
  if (closed.includes(msgHex)) return closed;
  const next = [...closed, msgHex];
  return next.length > CLOSED_MAX ? next.slice(next.length - CLOSED_MAX) : next;
}

function withoutPartial(
  partial: Readonly<Record<string, readonly Frame[]>>,
  msgHex: string,
): Record<string, readonly Frame[]> {
  const { [msgHex]: _dropped, ...others } = partial;
  return others;
}

/** The open TEXT path, shared by `classifyFrame` and `receiveFrame`. */
function openText(
  rs: ReceiveState,
  frame: Frame,
  key: string,
  atMs: number,
): { next: ReceiveState; action: Action } {
  const h = frame.header;
  if (h.total <= 1) {
    return {
      next: rs,
      action: {
        kind: "slip",
        slip: heard(key, atMs, frame.body, {
          hop: h.hop,
          ttl: h.ttl,
          multi: false,
          keyOffer: false,
        }),
        holdsWire: canRelay(h),
      },
    };
  }

  const msgHex = hex(h.messageId);
  const collected = [...(rs.partial[msgHex] ?? []), frame];
  const result = reassemble(collected);
  const others = withoutPartial(rs.partial, msgHex);

  if (result.ok && result.value.complete) {
    return {
      next: { ...rs, partial: others },
      action: {
        kind: "slip",
        slip: heard(msgHex, atMs, result.value.payload, {
          hop: Math.max(...collected.map((f) => f.header.hop)),
          ttl: Math.min(...collected.map((f) => f.header.ttl)),
          multi: true,
          keyOffer: false,
        }),
        holdsWire: false,
      },
    };
  }

  // Incomplete, or inconsistent frames: restart this message from the newest frame.
  const kept = result.ok ? collected : [frame];
  return {
    next: { ...rs, partial: capPartial({ ...others, [msgHex]: kept }) },
    action: { kind: "none" },
  };
}

/**
 * Sync. Applies ownEcho and the Relay_State (`markSeen`) before anything async starts,
 * so a copy whose `openBody` has not returned yet is already a duplicate. Never throws.
 */
export function classifyFrame(
  rs: ReceiveState,
  ev: { frame: Frame; ownEcho: boolean; atMs: number },
): { next: ReceiveState; action: Action } {
  if (ev.ownEcho) return { next: rs, action: { kind: "none" } };
  const { frame, atMs } = ev;
  const h = frame.header;
  const key = messageKey(h.messageId, h.index);
  if (hasSeen(rs.seen, key)) return { next: rs, action: { kind: "none" } };

  const next: ReceiveState = { ...rs, seen: markSeen(rs.seen, key) };

  if (h.type === TYPE_KEY_OFFER) {
    return { next, action: { kind: "key-offer", frame } };
  }

  if (isQuick(h.type) && h.total <= 1) {
    if (h.encrypted) return { next, action: { kind: "sealed", frame } };
    return {
      next,
      action: {
        kind: "slip",
        slip: quickSlipFromBody(h, frame.body, null, atMs, {
          hop: h.hop,
          ttl: h.ttl,
          multi: false,
          keyOffer: false,
        }),
        holdsWire: canRelay(h),
      },
    };
  }

  if (h.type === TYPE_TEXT && h.encrypted) {
    // A later frame of a sealed message that already failed or finished prints nothing.
    if (h.total > 1 && rs.closed.includes(hex(h.messageId))) {
      return { next, action: { kind: "none" } };
    }
    return { next, action: { kind: "sealed", frame } };
  }

  if (h.type !== TYPE_TEXT || h.encrypted) {
    if (h.total > 1) {
      return {
        next,
        action: {
          kind: "slip",
          slip: { kind: "system", id: key, at: atMs, noticeKey: "unsupported" },
          holdsWire: false,
        },
      };
    }
    return {
      next,
      action: {
        kind: "slip",
        slip: {
          kind: "system",
          id: key,
          at: atMs,
          noticeKey: "unreadable",
          relay: { hop: h.hop, ttl: h.ttl, multi: false, keyOffer: false },
        },
        holdsWire: canRelay(h),
      },
    };
  }

  return openText(next, frame, key, atMs);
}

/**
 * Pure commit of one opened (or failed) sealed TEXT frame, run in arrival order.
 * `opened` is the plaintext from `openBody`, or null for an error or no Active_Group.
 * A null `opened` body is never decoded and none of its bytes reach the slip.
 */
export function commitSealed(
  rs: ReceiveState,
  c: {
    frame: Frame;
    opened: Uint8Array | null;
    group: string | null;
    atMs: number;
  },
): { next: ReceiveState; slip: Slip | null; holdsWire: boolean } {
  const { frame, atMs } = c;
  const h = frame.header;
  const plaintext = c.opened !== null && c.group !== null ? c.opened : null;

  if (h.total <= 1) {
    const id = messageKey(h.messageId, h.index);
    const relay: RelayMeta = {
      hop: h.hop,
      ttl: h.ttl,
      multi: false,
      keyOffer: false,
    };
    const kind = slipKindFor(h, plaintext !== null);
    let slip: Slip;
    if (plaintext === null || kind === "locked-no-key") {
      slip = lockedNoKey(id, atMs, relay);
    } else if (isQuick(h.type)) {
      slip = quickSlipFromBody(h, plaintext, c.group, atMs, relay);
    } else {
      slip = locked(id, atMs, plaintext, c.group as string, relay);
    }
    return { next: rs, slip, holdsWire: canRelay(h) };
  }

  const msgHex = hex(h.messageId);
  if (rs.closed.includes(msgHex)) {
    return { next: rs, slip: null, holdsWire: false };
  }

  const others = withoutPartial(rs.partial, msgHex);

  if (plaintext === null) {
    // First failure: one Locked_No_Key slip, opened chunks discarded, later frames silent.
    return {
      next: { ...rs, partial: others, closed: closeId(rs.closed, msgHex) },
      slip: lockedNoKey(msgHex, atMs, {
        hop: h.hop,
        ttl: h.ttl,
        multi: true,
        keyOffer: false,
      }),
      holdsWire: false,
    };
  }

  // reassemble only ever sees opened plaintext chunks, never a sealed body.
  const chunk: Frame = { header: h, body: plaintext };
  const collected = [...(rs.partial[msgHex] ?? []), chunk];
  const result = reassemble(collected);

  if (result.ok && result.value.complete) {
    return {
      next: { ...rs, partial: others, closed: closeId(rs.closed, msgHex) },
      slip: locked(msgHex, atMs, result.value.payload, c.group as string, {
        hop: Math.max(...collected.map((f) => f.header.hop)),
        ttl: Math.min(...collected.map((f) => f.header.ttl)),
        multi: true,
        keyOffer: false,
      }),
      holdsWire: false,
    };
  }

  const kept = result.ok ? collected : [chunk];
  return {
    next: { ...rs, partial: capPartial({ ...others, [msgHex]: kept }) },
    slip: null,
    holdsWire: false,
  };
}

/**
 * Turns one transport frame event into at most one slip, with no key: the open path.
 * A sealed TEXT frame commits as unopened (Locked_No_Key slip); a KEY_OFFER prints
 * nothing here, because its slip comes from the group model. Never throws.
 */
export function receiveFrame(
  rs: ReceiveState,
  ev: { frame: Frame; ownEcho: boolean; atMs: number },
): { next: ReceiveState; slip: Slip | null; holdsWire: boolean } {
  const r = classifyFrame(rs, ev);
  const a = r.action;
  switch (a.kind) {
    case "slip":
      return { next: r.next, slip: a.slip, holdsWire: a.holdsWire };
    case "sealed":
      return commitSealed(r.next, {
        frame: a.frame,
        opened: null,
        group: null,
        atMs: ev.atMs,
      });
    default:
      return { next: r.next, slip: null, holdsWire: false };
  }
}
