import {
  frameOverhead,
  LOCATION_FIXED_LEN,
  TAG_LEN,
  utf8ByteLength,
} from "../../protocol/index";
import { draftView } from "./draft";
import { type MeterView, meterView, type SendMode, wellLimit } from "./meter";
import type { Staging } from "./staging";

export interface WellView {
  readonly mode: "text" | "safe" | "location";
  /** Body bytes: Note, plus 7 for LOCATION. */
  readonly bytes: number;
  /** TEXT: wellLimit(mode). Staged: plaintextCapacity({ encrypted, multi: false }). */
  readonly limit: number;
  readonly meter: MeterView;
  readonly status: "empty" | "ok" | "too-long";
  /** 12 + body (+16 while Locked and not SOS). null when empty (TEXT only) or too long. */
  readonly wireLength: number | null;
}

/**
 * One view of the well for TEXT and staged messages. The draft is the Note
 * for a staged message. SOS is never staged, so it has no wire length here.
 */
export function wellView(
  draft: string,
  staging: Staging | null,
  send: SendMode,
): WellView {
  if (staging === null) {
    const d = draftView(draft, send);
    return {
      mode: "text",
      bytes: d.bytes,
      limit: d.limit,
      meter: d.meter,
      status: d.status,
      wireLength: d.wireLength,
    };
  }
  const fixed = staging.type === "location" ? LOCATION_FIXED_LEN : 0;
  const bytes = utf8ByteLength(draft) + fixed;
  const limit = wellLimit(send);
  const status = bytes > limit ? "too-long" : "ok";
  const tag = send === "locked" ? TAG_LEN : 0;
  return {
    mode: staging.type,
    bytes,
    limit,
    meter: meterView(bytes, limit),
    status,
    wireLength: status === "ok" ? frameOverhead(1) + bytes + tag : null,
  };
}
