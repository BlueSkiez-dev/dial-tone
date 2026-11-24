import { copy } from "../copy";
import "./QuickKeys.css";

export interface QuickKeysProps {
  disabled?: boolean;
  /** The staged key, from `state.staging.type`. */
  pressed?: "safe" | "location" | null;
  /** True while the Location read is in progress. */
  busy?: boolean;
  /** Controller `stageSafe`. */
  onSafe?: () => void;
  /** Controller `stageLocation`. */
  onLocation?: () => void;
}

const BASE = import.meta.env.BASE_URL;
export const QUICK_SAFE_DESC_ID = "quick-safe-desc";
export const QUICK_LOCATION_DESC_ID = "quick-location-desc";

/** Two mini keys under the message well. Figma 270:389. Stage only; Transmit sends. */
export function QuickKeys(props: QuickKeysProps) {
  const disabled = props.disabled === true;
  const busy = props.busy === true;
  const pressed = props.pressed ?? null;
  return (
    <div class="quick-keys">
      <button
        type="button"
        class="quick-key"
        data-pressed={pressed === "safe" ? "true" : undefined}
        disabled={disabled}
        aria-pressed={pressed === "safe"}
        aria-describedby={QUICK_SAFE_DESC_ID}
        onClick={() => props.onSafe?.()}
      >
        <img src={`${BASE}art/icon-check.svg`} alt="" aria-hidden="true" />
        <span>{copy.quick.safeKey}</span>
      </button>
      <button
        type="button"
        class="quick-key"
        data-pressed={pressed === "location" ? "true" : undefined}
        data-busy={busy ? "true" : undefined}
        disabled={disabled}
        aria-pressed={pressed === "location"}
        aria-busy={busy}
        aria-describedby={QUICK_LOCATION_DESC_ID}
        onClick={() => props.onLocation?.()}
      >
        <img src={`${BASE}art/icon-pin.svg`} alt="" aria-hidden="true" />
        <span>{copy.quick.locationKey}</span>
      </button>
      <span id={QUICK_SAFE_DESC_ID} class="quick-desc">
        {copy.quick.stagedSafe}
      </span>
      <span id={QUICK_LOCATION_DESC_ID} class="quick-desc">
        {copy.quick.stagedLocation}
      </span>
    </div>
  );
}
