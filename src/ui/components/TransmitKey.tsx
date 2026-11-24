import { copy } from "../copy";
import { type GroupView, sendModeOf } from "../model/group-model";
import type { TransmitState } from "../model/status";
import "../styles/transmit-key.css";

/**
 * Accessible name of the Transmit key from the Send_Mode (crypto Requirements 11.5, 11.6):
 * the full Group_Name while Locked, "Transmit, open channel" while Open, and undefined
 * while the Key_Store load is pending, so the name says neither "locked" nor "open channel".
 */
export function transmitName(view: GroupView): string | undefined {
  if (view.load === "pending") return undefined;
  const group = view.group;
  return sendModeOf(view) === "locked" && group !== null
    ? copy.group.transmit.locked(group.name)
    : copy.group.transmit.open;
}

export interface TransmitKeyProps {
  state: TransmitState;
  /** Encoder airtime of the current draft; null while unknown. */
  airtimeMs: number | null;
  /** Strip fill while sending, 0 to 1. Values outside the range are clamped. */
  progress?: number;
  /** Brief BUSY flash (from `busyUntil`), separate from Sending and Disabled. */
  flash?: boolean;
  /**
   * Accessible name (crypto Requirement 11.5): "Transmit, locked to <name>" or
   * "Transmit, open channel". Omitted while the Key_Store load is pending (11.6), so the
   * name is the visible label only. Kept while disabled or sending.
   */
  name?: string;
  /**
   * Id of the Status_Window hint that says why a `soft` key does not send. Used only in
   * the `soft` state, so a natively disabled key never carries a stale reference.
   */
  describedBy?: string;
  onTap?: () => void;
}

/** "ATDT · 2.2 s", or a dash while the airtime is unknown. */
export function transmitSubLabel(airtimeMs: number | null): string {
  if (airtimeMs === null || !Number.isFinite(airtimeMs)) return "ATDT · —";
  return `ATDT · ${(airtimeMs / 1000).toFixed(1)} s`;
}

export function clampProgress(p: number | undefined): number {
  if (p === undefined || !Number.isFinite(p)) return 0;
  return Math.min(1, Math.max(0, p));
}

/** Primary dark keycap. Figma component 213:343. */
export function TransmitKey(props: TransmitKeyProps) {
  const { state } = props;
  const disabled = state === "disabled";
  const sending = state === "sending";
  const soft = state === "soft";
  const flash = props.flash === true && state === "default";
  const label = sending ? "Sending" : flash ? "Busy" : "Transmit";
  const fill = sending ? clampProgress(props.progress) : 0;
  return (
    <button
      type="button"
      class="transmit-key"
      data-state={state}
      data-flash={flash ? "true" : undefined}
      disabled={disabled}
      aria-label={props.name}
      aria-disabled={soft ? "true" : undefined}
      aria-describedby={soft ? props.describedBy : undefined}
      aria-busy={sending ? "true" : undefined}
      onClick={() => {
        if (!disabled && !sending) props.onTap?.();
      }}
    >
      <span class="transmit-key-label">{label}</span>
      <span class="transmit-key-sub">{transmitSubLabel(props.airtimeMs)}</span>
      <span class="transmit-key-strip" aria-hidden="true">
        <span
          class="transmit-key-fill"
          style={{ width: `${(fill * 100).toFixed(1)}%` }}
        />
      </span>
    </button>
  );
}
