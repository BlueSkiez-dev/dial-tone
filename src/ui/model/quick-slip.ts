import type { FrameHeader, MessageType } from "../../protocol/index";
import { decodeLocation, messageKey } from "../../protocol/index";
import { type RelayMeta, type Slip, sanitizeText } from "./tape";

/** Slip kind chosen for a decoded single frame. */
export type MappedSlip =
  | "heard"
  | "locked" // TEXT, plain and opened-sealed
  | "location"
  | "safe"
  | "sos" // plain, or opened-sealed (Lock_Mark from the group name)
  | "locked-no-key" // sealed, not opened, types 0..3
  | "key-offer" // type 4
  | "unreadable"; // type 5 and anything else

/**
 * Total mapping from header type, encrypted flag and open result to a slip kind.
 * `opened` is meaningful only when `encrypted` is true.
 */
export function slipKindFor(
  h: { readonly type: MessageType; readonly encrypted: boolean },
  opened: boolean,
): MappedSlip {
  switch (h.type) {
    case 0:
      return h.encrypted ? (opened ? "locked" : "locked-no-key") : "heard";
    case 1:
      return h.encrypted && !opened ? "locked-no-key" : "location";
    case 2:
      return h.encrypted && !opened ? "locked-no-key" : "safe";
    case 3:
      return h.encrypted && !opened ? "locked-no-key" : "sos";
    case 4:
      return "key-offer";
    default:
      return "unreadable";
  }
}

/** What `quickSlipFromBody` returns: a quick slip, or the `unreadable` system slip. */
export type QuickSlipResult = Extract<
  Slip,
  { kind: "sos" | "safe" | "location" | "system" }
>;

function lenient(bytes: Uint8Array): string {
  return sanitizeText(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
}

/**
 * Builds a sos, safe or location slip from a plaintext body (an open body or an
 * opened sealed body). `group` is the Group_Name for an opened sealed frame, else null.
 * A LOCATION body under 7 bytes, or any other type, gives the `unreadable` system slip
 * with relay meta and no coordinates.
 */
export function quickSlipFromBody(
  header: Pick<FrameHeader, "type" | "messageId" | "index" | "hop">,
  body: Uint8Array,
  group: string | null,
  atMs: number,
  relay: RelayMeta,
): QuickSlipResult {
  const id = messageKey(header.messageId, header.index);
  const unreadable: QuickSlipResult = {
    kind: "system",
    id,
    at: atMs,
    noticeKey: "unreadable",
    relay,
  };
  const base = {
    id,
    at: atMs,
    hop: relay.hop,
    relay,
    ...(group !== null ? { group } : {}),
  };
  if (header.type === 2 || header.type === 3) {
    return {
      ...base,
      kind: header.type === 2 ? "safe" : "sos",
      text: lenient(body),
      bytes: body.length,
    };
  }
  if (header.type === 1) {
    const loc = decodeLocation(body);
    if (!loc.ok) return unreadable;
    return {
      ...base,
      kind: "location",
      text: lenient(loc.value.note),
      bytes: body.length,
      place: {
        lat: loc.value.lat,
        lon: loc.value.lon,
        accuracyM: loc.value.accuracyM,
      },
    };
  }
  return unreadable;
}
