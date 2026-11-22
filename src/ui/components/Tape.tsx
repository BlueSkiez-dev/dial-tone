import { copy } from "../copy";
import type { SlipRelayView } from "../model/relay-view";
import { type Slip as SlipModel, visibleSlips } from "../model/tape";
import { Slip } from "./Slip";
import "./Tape.css";

export interface TapeProps {
  /** The tape, oldest first (as the model keeps it). Shown newest first. */
  slips: readonly SlipModel[];
  expanded: boolean;
  onToggle?: () => void;
  /** Id of the slip that was just added: it prints line by line, and Heard text resolves. */
  freshId?: string | null;
  /** Pass it on state per slip (action, reason, passed or none). Omit for no relay UI. */
  relay?: (slip: SlipModel) => SlipRelayView | undefined;
  /** Called with the slip id when the Pass it on action is tapped. */
  onPassOn?: (id: string) => void;
  /** True while an Active_Group exists (from `GroupView` at render): open Heard slips show the Open_Mark. */
  groupHeld?: boolean;
  onLater?: () => void;
  onRestart?: () => void;
}

/** The thermal-printer list of slips. Figma State 14 (284:2). */
export function Tape(props: TapeProps) {
  const { slips, expanded } = props;
  if (slips.length === 0) {
    return (
      <section class="tape" aria-label={copy.tape.label}>
        <div class="tape-slot" aria-hidden="true" />
        <p class="tape-empty">{copy.tape.empty}</p>
      </section>
    );
  }
  const view = visibleSlips(slips, expanded);
  const canToggle = expanded || view.hidden > 0;
  return (
    <section class="tape" aria-label={copy.tape.label}>
      <div class="tape-slot" aria-hidden="true" />
      <div class="tape-slips" role="log" aria-live="polite">
        {view.slips.map((slip) => (
          <Slip
            key={slip.id}
            slip={slip}
            fresh={props.freshId === slip.id}
            relay={props.relay?.(slip)}
            groupHeld={props.groupHeld === true}
            onPassOn={() => props.onPassOn?.(slip.id)}
            onLater={props.onLater}
            onRestart={props.onRestart}
          />
        ))}
      </div>
      {canToggle ? (
        <button
          type="button"
          class="tape-toggle"
          aria-expanded={expanded ? "true" : "false"}
          onClick={() => props.onToggle?.()}
        >
          {expanded ? copy.tape.showLess : copy.tape.seeMore}
          {expanded ? (
            <svg
              class="tape-toggle-caret"
              viewBox="0 0 12 12"
              width="12"
              height="12"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M2.5 7.5 L6 4 L9.5 7.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          ) : null}
        </button>
      ) : null}
    </section>
  );
}
