import { copy } from "../copy";
import "./ModeSwitch.css";

/** Why the switch is disabled while not pending: load not finished, or a transmission in flight. */
export type ModeSwitchReason = "loading" | "busy";

export interface ModeSwitchProps {
  /** Mode_Switch position: true at Locked, false at Open. */
  locked: boolean;
  /** Load pending or a transmission in flight (Requirement 11.14). */
  disabled?: boolean;
  /** The reason exposed as the accessible description while `disabled`. Default "busy". */
  reason?: ModeSwitchReason;
  /** `switchPending`: a Key_Store write for the switch is in flight. Disables it as "saving". */
  pending?: boolean;
  /** `modeError`: show the Mode_Switch_Failure_Text (Requirement 14.14). */
  error?: boolean;
  /** Called with the new position. The parent asks the group service; the switch never does. */
  onChange?: (locked: boolean) => void;
  /** Prefix for the description ids, unique per page. */
  id?: string;
}

const REASON_TEXT = {
  loading: copy.group.mode.reasonLoading,
  saving: copy.group.mode.reasonSaving,
  busy: copy.group.mode.reasonBusy,
} as const;

/**
 * Send mode switch (Figma component set 318:18). A native `<button role="switch">` spanning the
 * 304 x 44 row, so tap, Enter and Space all reach `onClick`. While disabled it stays focusable
 * (`aria-disabled`), keeps its label and position, and ignores activation. The failure text sits
 * outside the button and is linked with `aria-describedby`.
 */
export function ModeSwitch({
  locked,
  disabled = false,
  reason = "busy",
  pending = false,
  error = false,
  onChange,
  id = "mode-switch",
}: ModeSwitchProps) {
  const off = pending || disabled;
  const reasonKey = pending ? "saving" : reason;
  const label = locked ? copy.group.mode.locked : copy.group.mode.open;
  const reasonId = `${id}-reason`;
  const failureId = `${id}-failure`;
  const describedBy =
    [off ? reasonId : null, error ? failureId : null]
      .filter((s) => s !== null)
      .join(" ") || undefined;

  return (
    <div
      class="mode-switch"
      data-locked={locked ? "true" : "false"}
      data-disabled={off ? "true" : undefined}
    >
      <button
        type="button"
        class="mode-switch-button"
        role="switch"
        aria-checked={locked ? "true" : "false"}
        aria-label={copy.group.mode.name(label)}
        aria-describedby={describedBy}
        aria-disabled={off ? "true" : undefined}
        onClick={() => {
          if (!off) onChange?.(!locked);
        }}
      >
        <span class="mode-switch-label">{label}</span>
        <span class="mode-switch-track" aria-hidden="true">
          <span class="mode-switch-thumb" />
        </span>
      </button>
      {off ? (
        <span id={reasonId} class="mode-switch-reason">
          {REASON_TEXT[reasonKey]}
        </span>
      ) : null}
      {error ? (
        <p id={failureId} class="mode-switch-failure">
          {copy.group.mode.failure}
        </p>
      ) : null}
    </div>
  );
}
