import { frameOverhead, TAG_LEN, utf8ByteLength } from "../../protocol/index";
import { type MeterView, meterView, type SendMode, wellLimit } from "./meter";

export interface DraftView {
  readonly text: string;
  /** utf8ByteLength(text), never text.length */
  readonly bytes: number;
  /** The single-frame Well_Limit for the Send_Mode. */
  readonly limit: number;
  readonly meter: MeterView;
  readonly status: "empty" | "ok" | "too-long";
  /**
   * Frame length for airtime: bytes + frameOverhead(1), plus TAG_LEN when
   * Locked. null when empty or too long.
   */
  readonly wireLength: number | null;
}

export function draftView(text: string, mode: SendMode = "open"): DraftView {
  const bytes = utf8ByteLength(text);
  const limit = wellLimit(mode);
  const status = bytes === 0 ? "empty" : bytes > limit ? "too-long" : "ok";
  const tag = mode === "locked" ? TAG_LEN : 0;
  return {
    text,
    bytes,
    limit,
    meter: meterView(bytes, limit),
    status,
    wireLength: status === "ok" ? bytes + frameOverhead(1) + tag : null,
  };
}
