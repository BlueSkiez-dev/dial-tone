import type { ComponentChildren } from "preact";
import { copy } from "../copy";
import type { Slip } from "../model/tape";
import "./SosSlip.css";
import { formatSlipTime, MetaItem, PassOn } from "./slip-parts";

export interface SosSlipProps {
  slip: Extract<Slip, { kind: "sos" }>;
  /** Hop for the "Pass it on" button. Omit to hide it. */
  passOn?: number;
  onPassOn?: () => void;
  /** True while an Active_Group exists: a plain SOS then shows the Open_Mark. */
  groupHeld?: boolean;
  /** Pass_On_Action or relay reason line, rendered after the text. */
  footer?: ComponentChildren;
}

/**
 * Body of the SOS slip: the red band, the meta line, the text. Figma 213:480.
 * The only slip file that uses the red Tokens.
 */
export function SosSlip(props: SosSlipProps) {
  const { slip } = props;
  return (
    <>
      <div class="sos-slip-band">{copy.slip.sos}</div>
      <div class="slip-meta sos-slip-meta">
        <MetaItem>{copy.slip.heard}</MetaItem>
        <MetaItem tone="hop">{copy.slip.hop(slip.hop)}</MetaItem>
        <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
        {slip.group !== undefined ? (
          <MetaItem tone="hop">{copy.slip.lockedLabel(slip.group)}</MetaItem>
        ) : props.groupHeld === true ? (
          <MetaItem>{copy.slip.openMark}</MetaItem>
        ) : null}
      </div>
      {slip.text === "" ? null : <p class="slip-text">{slip.text}</p>}
      {props.passOn === undefined ? null : (
        <PassOn hop={props.passOn} onTap={props.onPassOn} />
      )}
      {props.footer}
    </>
  );
}

export interface SosSentSlipProps {
  slip: Extract<Slip, { kind: "sent" }>;
}

/**
 * Sent SOS: the band, the Open_Mark, the honesty text (never the hold tip) and, when
 * the Send_Mode was Locked, the SOS_Open_Notice (quick-actions 15.4, 21.6).
 */
export function SosSentSlip({ slip }: SosSentSlipProps) {
  return (
    <>
      <div class="sos-slip-band">{copy.slip.sos}</div>
      <div class="slip-meta sos-slip-meta">
        <MetaItem>{copy.slip.sent}</MetaItem>
        <MetaItem>{slip.mode}</MetaItem>
        <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
        <MetaItem>{copy.slip.openMark}</MetaItem>
      </div>
      {slip.text === "" ? null : <p class="slip-text">{slip.text}</p>}
      {slip.sosWhileLocked === true ? (
        <p class="slip-note">{copy.quick.sosOpen}</p>
      ) : null}
      <p class="slip-note">{copy.quick.sosHonesty}</p>
    </>
  );
}
