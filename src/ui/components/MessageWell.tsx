import { copy } from "../copy";
import type { MeterView } from "../model/meter";
import { positionAge, type Staging } from "../model/staging";
import { ByteMeter } from "./ByteMeter";
import "./MessageWell.css";
import { airtimeLabel, wellCopy } from "./message-well-copy";

/** The display-only tag in the well (Figma 321:30). Its text is never sent. */
export interface WellStamp {
  kind: "safe" | "location";
  /** Age_Text, only once a Staged_Position exists. */
  ageText?: string;
  /** The stale variant (321:22): the Old_Chip "OLD" beside the unchanged Age_Text. */
  stale?: boolean;
  onClear?: () => void;
}

/**
 * The Stamp for a staging, or null. Meter, limit and airtime come from `wellView`
 * (the caller passes `wellView(...).meter` as `meter`); this adds the age line.
 */
export function stampOf(
  staging: Staging | null,
  now: number,
): Omit<WellStamp, "onClear"> | null {
  if (staging === null) return null;
  if (staging.type === "safe") return { kind: "safe" };
  if (staging.position === null) return { kind: "location" };
  const age = positionAge(staging.position.readAt, now);
  return {
    kind: "location",
    ageText: age.text,
    stale: staging.stale || age.stale,
  };
}

export interface MessageWellProps {
  value: string;
  onInput: (text: string) => void;
  meter: MeterView;
  /** Airtime in ms for the current frame length, or null while unknown. */
  airtimeMs: number | null;
  /** True while the power is off. */
  disabled?: boolean;
  /** A staged I'm safe or Location message. Rendered before the field. */
  stamp?: WellStamp | null;
}

const BASE = import.meta.env.BASE_URL;

function Stamp({ stamp }: { stamp: WellStamp }) {
  const safe = stamp.kind === "safe";
  const icon = safe ? "icon-check.svg" : "icon-pin.svg";
  return (
    <div
      class="stamp"
      data-kind={stamp.kind}
      data-stale={stamp.stale ? "true" : undefined}
    >
      <span
        class="stamp__icon"
        aria-hidden="true"
        style={{ "--stamp-icon": `url(${BASE}art/${icon})` }}
      />
      <span class="stamp__label">
        {safe ? copy.quick.stampSafe : copy.quick.locationKey}
      </span>
      {stamp.ageText ? <span class="stamp__age">{stamp.ageText}</span> : null}
      {stamp.stale ? <span class="stamp__old">{copy.quick.old}</span> : null}
      <button
        type="button"
        class="stamp__clear"
        aria-label={copy.quick.clearName}
        onClick={() => stamp.onClear?.()}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M4 4l8 8M12 4l-8 8"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>
  );
}

/** The recessed text field, the byte meter and the airtime line. Never limits typing. */
export function MessageWell(props: MessageWellProps) {
  return (
    <div class="message-well" data-over={props.meter.over ? "true" : "false"}>
      {props.stamp ? (
        <div class="message-well-stamp">
          <Stamp stamp={props.stamp} />
        </div>
      ) : null}
      <textarea
        class="message-well-field"
        value={props.value}
        disabled={props.disabled}
        placeholder={wellCopy.placeholder}
        aria-label={wellCopy.fieldLabel}
        spellcheck={false}
        onInput={(e) =>
          props.onInput((e.currentTarget as HTMLTextAreaElement).value)
        }
      />
      <ByteMeter view={props.meter} airtime={airtimeLabel(props.airtimeMs)} />
    </div>
  );
}
