import type { ProfileId } from "../../audio/index";

/** Keys resolved to text in copy.ts. */
export type NoticeKey =
  | "unsupported"
  | "mic-again"
  | "listening-open"
  | "unreadable"
  | "relay-failed"
  | "key-offer"
  | "key-offer-bad"
  | "key-offer-same"
  | "joined"
  | "left"
  | "key-not-saved"
  | "key-may-be-cleared"
  | "key-gone"
  | "key-store-corrected"
  | "send-failed"
  | "quick-too-long"
  | "sos-not-sealable"
  | "location-denied"
  | "location-unavailable"
  | "location-timeout"
  | "location-unsupported"
  | "location-invalid";

/** Routing facts of a heard frame, kept in memory only and never persisted. */
export interface RelayMeta {
  readonly hop: number;
  readonly ttl: number;
  readonly multi: boolean;
  readonly keyOffer: boolean;
}

/** A position carried by a quick-action LOCATION slip. */
export interface QuickPlace {
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
}

/** Where a heard position lies relative to this phone's own position. */
export type NearView =
  | { readonly kind: "here" }
  | {
      readonly kind: "away";
      readonly meters: number;
      readonly bearing: number;
    };

export type Slip =
  | {
      readonly kind: "sent";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly mode: ProfileId;
      readonly airtimeMs: number;
      /** Group_Name the message was sealed under; absent for an open send. */
      readonly group?: string;
      /** Quick action this slip was sent as. Absent for a TEXT send. */
      readonly quick?: "sos" | "safe" | "location";
      /** SOS only: the Send_Mode was Locked when it went out, so the slip adds the SOS_Open_Notice. */
      readonly sosWhileLocked?: true;
      /** LOCATION only. Memory only: never persisted. */
      readonly place?: QuickPlace;
    }
  | {
      readonly kind: "heard";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly hop: number;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      /** A sealed TEXT message this phone opened. */
      readonly kind: "locked";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly hop: number;
      /** Group_Name of the key that opened it. */
      readonly group: string;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      /** A sealed TEXT message this phone could not open. Holds no text. */
      readonly kind: "locked-no-key";
      readonly id: string;
      readonly at: number;
      readonly hop: number;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      /** A heard SOS, plain or opened from a sealed frame. */
      readonly kind: "sos";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly hop: number;
      readonly group?: string;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      readonly kind: "safe";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly hop: number;
      readonly group?: string;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      readonly kind: "location";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly bytes: number;
      readonly hop: number;
      readonly group?: string;
      readonly place: QuickPlace;
      /** Distance and direction from this phone, added at print time. Never persisted. */
      readonly near?: NearView;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | {
      readonly kind: "system";
      readonly id: string;
      readonly at: number;
      readonly noticeKey: NoticeKey;
      /** Extra text for the notice, such as the Group_Name of `joined`, `left` or `key-gone`. */
      readonly detail?: string;
      readonly relay?: RelayMeta;
      readonly passedOn?: true;
    }
  | { readonly kind: "update-ready"; readonly id: string; readonly at: number };

/**
 * Gallery-only slip kind, rendered by the Slip component but never created by the live app.
 * `locked`, `locked-no-key`, `sos`, `safe` and `location` are live kinds of `Slip`.
 */
export interface GallerySlip {
  readonly kind: "relayed";
  readonly id: string;
  readonly at: number;
  readonly text?: string;
  readonly hop?: number;
  readonly mode?: ProfileId;
}

export const TAPE_COLLAPSED = 3;
/** Design parameter. Oldest slips are dropped first. */
export const TAPE_MAX = 50;
/** Design parameter (requirement 7.12): longest slip text. */
export const SLIP_TEXT_MAX = 1024;

/** Appends a slip (the tape is oldest first) and drops the oldest beyond TAPE_MAX. */
export function pushSlip(tape: readonly Slip[], slip: Slip): readonly Slip[] {
  const next = [...tape, slip];
  return next.length > TAPE_MAX ? next.slice(next.length - TAPE_MAX) : next;
}

/** Newest first. Collapsed shows the latest TAPE_COLLAPSED slips. */
export function visibleSlips(
  tape: readonly Slip[],
  expanded: boolean,
): { slips: readonly Slip[]; hidden: number } {
  const newestFirst = tape.slice().reverse();
  if (expanded) return { slips: newestFirst, hidden: 0 };
  return {
    slips: newestFirst.slice(0, TAPE_COLLAPSED),
    hidden: Math.max(0, tape.length - TAPE_COLLAPSED),
  };
}

/** Strips control characters (C0, DEL, C1) and caps at SLIP_TEXT_MAX characters. */
export function sanitizeText(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping controls is the purpose
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
  if (clean.length <= SLIP_TEXT_MAX) return clean;
  return Array.from(clean).slice(0, SLIP_TEXT_MAX).join("");
}
