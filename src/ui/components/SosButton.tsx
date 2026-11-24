import { copy } from "../copy";
import "./SosButton.css";

export type SosButtonState = "default" | "holding" | "disabled";

export type SosPointerEvent = "down" | "up" | "cancel" | "click";
export type SosKeyEvent = "down" | "up" | "repeat";

export interface SosButtonProps {
  state: SosButtonState;
  /** Ring fill while holding, 0 to 1 (2 s hold), from `holdProgress(state.sos, now)`. Clamped. */
  progress?: number;
  /** Extra description id (for example a status hint). The hold tip is always described. */
  describedBy?: string;
  /** Controller `sosPointer`. */
  onPointer?: (ev: SosPointerEvent) => void;
  /** Controller `sosKey`. */
  onKey?: (ev: SosKeyEvent) => void;
}

const BASE = import.meta.env.BASE_URL;
const RADIUS = 36.5;
export const SOS_RING_CIRCUMFERENCE = 2 * Math.PI * RADIUS;
export const SOS_TIP_ID = "sos-hold-tip";

export function sosRingFill(p: number | undefined): number {
  if (p === undefined || !Number.isFinite(p)) return 0;
  return Math.min(1, Math.max(0, p));
}

const isActivationKey = (key: string) => key === " " || key === "Enter";

/**
 * Hold-to-send SOS in a recessed collar. Figma 213:377. Only forwards DOM events to the
 * Controller guard; it never sends. A click opens the confirm window and sends nothing.
 */
export function SosButton(props: SosButtonProps) {
  const { state } = props;
  const disabled = state === "disabled";
  const holding = state === "holding";
  const fill = holding ? sosRingFill(props.progress) : 0;
  const dash = (SOS_RING_CIRCUMFERENCE * fill).toFixed(2);
  const describedBy = props.describedBy
    ? `${props.describedBy} ${SOS_TIP_ID}`
    : SOS_TIP_ID;
  return (
    <div class="sos-wrap">
      <button
        type="button"
        class="sos-button"
        data-state={state}
        disabled={disabled}
        aria-label={copy.quick.sosName}
        aria-describedby={describedBy}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          props.onPointer?.("down");
        }}
        onPointerUp={() => props.onPointer?.("up")}
        onPointerLeave={() => props.onPointer?.("cancel")}
        onPointerCancel={() => props.onPointer?.("cancel")}
        onClick={() => props.onPointer?.("click")}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (!isActivationKey(e.key)) return;
          e.preventDefault();
          if (disabled) return;
          props.onKey?.(e.repeat ? "repeat" : "down");
        }}
        onKeyUp={(e) => {
          if (!isActivationKey(e.key)) return;
          e.preventDefault();
          if (disabled) return;
          props.onKey?.("up");
        }}
      >
        <img
          class="sos-collar"
          src={`${BASE}art/sos-ring.svg`}
          alt=""
          aria-hidden="true"
        />
        <span class="sos-cap" aria-hidden="true">
          SOS
        </span>
        <svg
          class="sos-progress"
          viewBox="0 0 78 78"
          aria-hidden="true"
          data-fill={fill.toFixed(3)}
        >
          <circle
            cx="39"
            cy="39"
            r={RADIUS}
            fill="none"
            stroke-width="3.4"
            stroke-linecap="round"
            stroke-dasharray={`${dash} ${SOS_RING_CIRCUMFERENCE.toFixed(2)}`}
            transform="rotate(-90 39 39)"
          />
        </svg>
      </button>
      <span class="sos-label" aria-hidden="true">
        {copy.quick.sosLabel}
      </span>
      <span id={SOS_TIP_ID} class="sos-tip">
        {copy.quick.sosHoldTip}
      </span>
    </div>
  );
}
