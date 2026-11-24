import { sendModeOf } from "./group-model";
import type { UiState } from "./reducer";
import { sendBlock } from "./staging";
import { wellView } from "./well";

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
  | "sos-hold"
  | "finding"
  | "still-finding"
  | "position-old"
  | "search-cancelled"
  | "sos-heard"
  | "staged-safe"
  | "staged-location"
  | "already-staged"
  | "already-reading"
  | "cleared"
  /** Announce-only: reach the aria-live region, never the visible hint. */
  | "sos-confirm-open"
  | "sos-confirm-open-locked"
  | "sos-confirm-closed";

/** Flash keys that reach the aria-live region only. */
export type AnnounceKey =
  | "sos-confirm-open"
  | "sos-confirm-open-locked"
  | "sos-confirm-closed";

function isAnnounceOnly(key: string): key is AnnounceKey {
  return (
    key === "sos-confirm-open" ||
    key === "sos-confirm-open-locked" ||
    key === "sos-confirm-closed"
  );
}

export interface StatusView {
  readonly leds: Readonly<Record<LedId, boolean>>;
  readonly code: ResultCode;
  readonly hintKey: HintKey;
  /** Shown beside ATDT while sending. */
  readonly airtimeMs: number | null;
  /** True while a Location read is in progress (Cancel_Control). */
  readonly cancelable: boolean;
  /** True only for the sos-hold row: the window adds the SOS_Open_Notice line. */
  readonly sosOpen: boolean;
  /** Live announce-only flash, for the hidden part of the aria-live region. */
  readonly announce: AnnounceKey | null;
}

/**
 * "soft": aria-disabled and focusable. Activation announces why nothing is
 * sent (reading, stale or no position). Every other blocked state is "disabled".
 */
export type TransmitState = "default" | "sending" | "disabled" | "soft";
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
    return {
      leds: leds([]),
      code: "— — —",
      hintKey: "off",
      airtimeMs: null,
      cancelable: false,
      sosOpen: false,
      announce: null,
    };
  }
  if (s.power === "selftest") {
    return {
      leds: leds(["MR", "AA", "CD", "OH", "RD", "SD"]),
      code: "ATZ",
      hintKey: "selftest",
      airtimeMs: null,
      cancelable: false,
      sosOpen: false,
      announce: null,
    };
  }
  const reading = s.staging?.type === "location" && s.staging.reading;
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
    cancelable: reading,
    sosOpen: hintKey === "sos-hold",
    announce:
      s.flash !== null && now < s.flash.until && isAnnounceOnly(s.flash.key)
        ? s.flash.key
        : null,
  });

  if (s.fault !== null) return row(["MR"], "ERROR", "fault");
  if (now < s.errorUntil) return row(["MR"], "ERROR", "send-error");
  if (s.tx.phase === "sending") {
    return row(["MR", "SD"], "ATDT", "sending", s.tx.airtimeMs);
  }
  if (now < s.connectUntil) {
    return row(["MR", "RD"], "CONNECT", s.connectSos ? "sos-heard" : "connect");
  }
  if (now < s.carrier.shownUntil) {
    return row(["MR", "CD"], "CARRIER", "carrier");
  }
  const tooLong =
    wellView(s.draft, s.staging, sendModeOf(s.group)).status === "too-long";
  /** Idle rows: first match wins. */
  const idleHint = (fallback: HintKey): HintKey => {
    if (s.sos.hold !== null) return "sos-hold";
    if (tooLong && (aa.length > 0 || NO_MIC.includes(s.mic))) return "too-long";
    if (
      s.flash !== null &&
      now < s.flash.until &&
      !isAnnounceOnly(s.flash.key)
    ) {
      return s.flash.key;
    }
    if (reading) return "finding";
    if (sendBlock(s.staging, now) === "stale") return "position-old";
    return fallback;
  };
  if (aa.length > 0) {
    return row(
      ["MR"],
      "OK",
      idleHint(s.micProcessingWarn ? "processing" : "listening"),
    );
  }
  if (NO_MIC.includes(s.mic)) {
    return row(["MR"], "OK", idleHint("no-mic"));
  }
  return row(
    ["MR"],
    "NO CARRIER",
    idleHint(s.latchPressed && live ? "hidden" : "latch-off"),
  );
}

/** `now` ages a staged position (sendBlock). */
export function transmitState(s: UiState, now = 0): TransmitState {
  if (s.power !== "on" || s.fault !== null) return "disabled";
  if (s.tx.phase === "sending") return "sending";
  // crypto Requirement 11.6: no send before the Active_Group is known.
  if (s.group.load === "pending") return "disabled";
  if (wellView(s.draft, s.staging, sendModeOf(s.group)).status !== "ok") {
    return "disabled";
  }
  return sendBlock(s.staging, now) === null ? "default" : "soft";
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
