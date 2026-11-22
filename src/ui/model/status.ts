import { draftView } from "./draft";
import { sendModeOf } from "./group-model";
import type { UiState } from "./reducer";

export type LedId = "MR" | "AA" | "CD" | "OH" | "RD" | "SD";
export type ResultCode =
  | "— — —"
  | "ATZ"
  | "OK"
  | "ATDT"
  | "CARRIER"
  | "CONNECT"
  | "NO CARRIER"
  | "ERROR";

/** Resolved to text in copy.ts. */
export type HintKey =
  | "off"
  | "selftest"
  | "fault"
  | "send-error"
  | "sending"
  | "connect"
  | "carrier"
  | "listening"
  | "processing"
  | "hidden"
  | "latch-off"
  | "no-mic"
  | "too-long"
  | "sos-hold";

export interface StatusView {
  readonly leds: Readonly<Record<LedId, boolean>>;
  readonly code: ResultCode;
  readonly hintKey: HintKey;
  /** Shown beside ATDT while sending. */
  readonly airtimeMs: number | null;
}

export type TransmitState = "default" | "sending" | "disabled";
export type ListenState = "listening" | "off" | "no-mic" | "disabled";
export type SignalDirection = "idle" | "up" | "down";

const NO_MIC: readonly string[] = [
  "denied",
  "no_device",
  "busy",
  "insecure",
  "error",
  "lost",
];

function leds(on: readonly LedId[]): Record<LedId, boolean> {
  return {
    MR: on.includes("MR"),
    AA: on.includes("AA"),
    CD: on.includes("CD"),
    OH: on.includes("OH"),
    RD: on.includes("RD"),
    SD: on.includes("SD"),
  };
}

/** First matching row of the table in requirement 8.3 wins. */
export function statusView(s: UiState, now: number): StatusView {
  if (s.power === "off") {
    return { leds: leds([]), code: "— — —", hintKey: "off", airtimeMs: null };
  }
  if (s.power === "selftest") {
    return {
      leds: leds(["MR", "AA", "CD", "OH", "RD", "SD"]),
      code: "ATZ",
      hintKey: "selftest",
      airtimeMs: null,
    };
  }
  const oh: LedId[] = s.channel === "call" ? ["OH"] : [];
  const live = s.mic === "live";
  /** AA follows listening in every powered-on row (Figma, user decision). */
  const aa: LedId[] = s.latchPressed && live && s.foreground ? ["AA"] : [];
  const row = (
    on: readonly LedId[],
    code: ResultCode,
    hintKey: HintKey,
    airtimeMs: number | null = null,
  ): StatusView => ({
    leds: leds([...on, ...aa, ...oh]),
    code,
    hintKey,
    airtimeMs,
  });

  if (s.fault !== null) return row(["MR"], "ERROR", "fault");
  if (now < s.errorUntil) return row(["MR"], "ERROR", "send-error");
  if (s.tx.phase === "sending") {
    return row(["MR", "SD"], "ATDT", "sending", s.tx.airtimeMs);
  }
  if (now < s.connectUntil) return row(["MR", "RD"], "CONNECT", "connect");
  if (now < s.carrier.shownUntil) {
    return row(["MR", "CD"], "CARRIER", "carrier");
  }
  const tooLong = draftView(s.draft, sendModeOf(s.group)).status === "too-long";
  if (aa.length > 0) {
    return row(
      ["MR"],
      "OK",
      tooLong ? "too-long" : s.micProcessingWarn ? "processing" : "listening",
    );
  }
  if (NO_MIC.includes(s.mic)) {
    return row(["MR"], "OK", tooLong ? "too-long" : "no-mic");
  }
  return row(
    ["MR"],
    "NO CARRIER",
    s.latchPressed && live ? "hidden" : "latch-off",
  );
}
export function transmitState(s: UiState): TransmitState {
  if (s.power !== "on" || s.fault !== null) return "disabled";
  if (s.tx.phase === "sending") return "sending";
  // crypto Requirement 11.6: no send before the Active_Group is known.
  if (s.group.load === "pending") return "disabled";
  return draftView(s.draft, sendModeOf(s.group)).status === "ok"
    ? "default"
    : "disabled";
}

/** Independent of `foreground`: a hidden page with a live mic still reads Listening. */
export function listenState(s: UiState): ListenState {
  if (s.power !== "on") return "disabled";
  if (NO_MIC.includes(s.mic)) return "no-mic";
  return s.mic === "live" && s.latchPressed ? "listening" : "off";
}

export function signalDirection(s: UiState, now: number): SignalDirection {
  if (s.power !== "on") return "idle";
  if (s.tx.phase === "sending") return "up";
  if (now < s.connectUntil) return "down";
  return "idle";
}

/** True during the Transmit key flash after a BUSY send. */
export function transmitFlash(s: UiState, now: number): boolean {
  return s.power === "on" && now < s.busyUntil;
}
