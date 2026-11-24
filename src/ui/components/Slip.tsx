import type { ComponentChildren } from "preact";
import { compassPoint } from "../../protocol/index";
import { copy } from "../copy";
import {
  formatCoords,
  formatDistance,
  type NearView,
  showsAccuracyLine,
} from "../model/near";
import type { SlipRelayView } from "../model/relay-view";
import type { GallerySlip, Slip as SlipModel } from "../model/tape";
import { GhostText } from "./GhostText";
import "./Slip.css";
import { SosSentSlip, SosSlip } from "./SosSlip";
import { formatSlipTime, MetaItem, PassOn, SlipButton } from "./slip-parts";

/** Optional gallery-only detail for the component-only slip types. */
export interface SlipExtra {
  /** Relayed: how many times it was passed on. */
  passedOn?: number;
  /** Location: the coordinates line. */
  coords?: string;
  /** Location: the bearing line. */
  bearing?: string;
}

export interface SlipProps {
  slip: SlipModel | GallerySlip;
  /** Hop shown on the "Pass it on → hop N" button. The button renders only when this is given. */
  passOn?: number;
  /**
   * Pass it on state of a Heard_Slip (`heard`, `locked`, `locked-no-key`, the unreadable
   * System slip) or the reason line of the `key-offer` System slip.
   */
  relay?: SlipRelayView;
  /**
   * True while an Active_Group exists, read at render. An open Heard slip then shows the
   * Open_Mark (crypto 10.8).
   */
  groupHeld?: boolean;
  onPassOn?: () => void;
  /** Update ready buttons. */
  onLater?: () => void;
  onRestart?: () => void;
  /** True for a slip that was just added: print line by line, and resolve Heard text out of static. */
  fresh?: boolean;
  extra?: SlipExtra;
}

type NoticeEntry = {
  readonly title: string;
  readonly text: string | ((name: string) => string);
};

/**
 * Text of a System notice slip: its title and body, by key. Group notices that
 * name a group take the slip's `detail`; without one they say "this group".
 */
export function noticeCopy(
  key: string,
  detail?: string,
): { title: string; text: string } {
  const table: Record<string, NoticeEntry> = {
    ...copy.slip.notices,
    ...copy.group.notices,
    "location-denied": copy.quick.notices.locationDenied,
    "location-unavailable": copy.quick.notices.locationUnavailable,
    "location-timeout": copy.quick.notices.locationTimeout,
    "location-unsupported": copy.quick.notices.locationUnsupported,
    "location-invalid": copy.quick.notices.locationInvalid,
  };
  const n = table[key] ?? copy.slip.notices.unsupported;
  const text =
    typeof n.text === "function"
      ? n.text(detail ?? copy.group.noticeNoName)
      : n.text;
  return { title: n.title, text };
}

function Meta(props: { children: ComponentChildren }) {
  return <div class="slip-meta">{props.children}</div>;
}

function Text(props: { children: ComponentChildren }) {
  return <p class="slip-text">{props.children}</p>;
}

/** The hop text of relay Requirement 5 ("via N hops"), nothing at hop 0. */
function HopText(props: { hop: number }) {
  return props.hop > 0 ? (
    <MetaItem tone="hop">{copy.relay.via(props.hop)}</MetaItem>
  ) : null;
}

function Redacted() {
  return (
    <div class="slip-redacted" aria-hidden="true">
      <span class="slip-redacted-bar" data-bar="1" />
      <span class="slip-redacted-bar" data-bar="2" />
    </div>
  );
}

function Stamp(props: { label: string }) {
  return (
    <div class="slip-stamp">
      <span>{props.label}</span>
    </div>
  );
}

const REASON_TEXT = {
  "no-hops": copy.relay.endNoHops,
  "hop-limit": copy.relay.endHopLimit,
  multi: copy.relay.endMulti,
  "key-offer": copy.relay.endKeyOffer,
} as const;

/** The action, the reason line, "Passed on" or nothing. Always text. */
function RelayPart(props: { view?: SlipRelayView; onPassOn?: () => void }) {
  const v = props.view;
  if (!v || v.kind === "none") return null;
  if (v.kind === "action")
    return <PassOn hop={v.hop} disabled={v.disabled} onTap={props.onPassOn} />;
  if (v.kind === "reason") return <p class="slip-note">{REASON_TEXT[v.key]}</p>;
  return <p class="slip-note">{copy.relay.passedOn}</p>;
}

/** Lock_Mark when the quick message was sealed under a group, else the Open_Mark while a group exists. */
function QuickMark(props: { group?: string; groupHeld?: boolean }) {
  if (props.group !== undefined) {
    return <MetaItem tone="hop">{copy.slip.lockedLabel(props.group)}</MetaItem>;
  }
  return props.groupHeld === true ? (
    <MetaItem>{copy.slip.openMark}</MetaItem>
  ) : null;
}

/** The distance line, or the compare hint, or "At your position". Plain text (12.9). */
function NearLine(props: { near?: NearView }) {
  const near = props.near;
  if (near === undefined) {
    return <p class="slip-note">{copy.quick.compareHint}</p>;
  }
  if (near.kind === "here") {
    return <p class="slip-note">{copy.quick.atYourPosition}</p>;
  }
  const d = formatDistance(near.meters);
  if (d.kind === "here") {
    return <p class="slip-note">{copy.quick.atYourPosition}</p>;
  }
  return (
    <p class="slip-note">{`${d.text} ${compassPoint(near.bearing)} of you`}</p>
  );
}

function AccuracyLine(props: { accuracyM: number; near?: NearView }) {
  return showsAccuracyLine(props.accuracyM, props.near ?? null) ? (
    <p class="slip-note">{copy.quick.inaccurate}</p>
  ) : null;
}

function body(props: SlipProps): ComponentChildren {
  const { slip, extra } = props;
  const pass =
    props.passOn === undefined ? null : (
      <PassOn hop={props.passOn} onTap={props.onPassOn} />
    );
  switch (slip.kind) {
    case "sent":
      if (slip.quick === "sos") return <SosSentSlip slip={slip} />;
      if (slip.quick !== undefined) {
        const place = slip.place;
        return (
          <>
            <Meta>
              <MetaItem>{copy.slip.sent}</MetaItem>
              <MetaItem>{slip.mode}</MetaItem>
              <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
              <QuickMark group={slip.group} />
            </Meta>
            <Stamp
              label={
                slip.quick === "safe"
                  ? copy.slip.safeKicker
                  : copy.slip.locationKicker
              }
            />
            {place === undefined ? null : (
              <p class="slip-coords">{formatCoords(place.lat, place.lon)}</p>
            )}
            {slip.text === "" ? null : <Text>{slip.text}</Text>}
            {slip.quick === "location" ? (
              <>
                {place === undefined ? null : (
                  <AccuracyLine accuracyM={place.accuracyM} />
                )}
                <p class="slip-note">{copy.quick.locationHonesty}</p>
              </>
            ) : null}
          </>
        );
      }
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.sent}</MetaItem>
            <MetaItem>{slip.mode}</MetaItem>
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            {slip.group === undefined ? null : (
              <MetaItem tone="hop">
                {copy.slip.lockedLabel(slip.group)}
              </MetaItem>
            )}
          </Meta>
          <Text>{slip.text}</Text>
        </>
      );
    case "heard":
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.heard}</MetaItem>
            <HopText hop={slip.hop} />
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            {props.groupHeld === true ? (
              <MetaItem>{copy.slip.openMark}</MetaItem>
            ) : null}
          </Meta>
          <Text>
            <GhostText text={slip.text} active={props.fresh === true} />
          </Text>
          <RelayPart view={props.relay} onPassOn={props.onPassOn} />
        </>
      );
    case "locked":
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.heard}</MetaItem>
            <HopText hop={slip.hop} />
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            <MetaItem tone="hop">{copy.slip.lockedLabel(slip.group)}</MetaItem>
          </Meta>
          <Text>
            <GhostText text={slip.text} active={props.fresh === true} />
          </Text>
          <RelayPart view={props.relay} onPassOn={props.onPassOn} />
        </>
      );
    case "locked-no-key":
      // Holds no text: the slip shows only fixed copy, never a body byte (crypto 10.4, 10.5).
      return (
        <>
          <Meta>
            <MetaItem tone="hop">{copy.slip.lockedMeta}</MetaItem>
            <HopText hop={slip.hop} />
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
          </Meta>
          <Redacted />
          <p class="slip-note">
            {props.relay?.kind === "action"
              ? copy.slip.lockedNoKey
              : copy.slip.lockedNoKeyShort}
          </p>
          <RelayPart view={props.relay} onPassOn={props.onPassOn} />
        </>
      );
    case "system": {
      const n = noticeCopy(slip.noticeKey, slip.detail);
      const unreadable = slip.noticeKey === "unreadable";
      // The key-offer slip is the only other System slip with a relay line, and only its
      // reason: never an action or "Passed on" (relay 4.14, 4.17).
      const relayLine =
        unreadable ||
        (slip.noticeKey === "key-offer" && props.relay?.kind === "reason");
      const text =
        unreadable && props.relay?.kind === "action"
          ? copy.relay.unreadable.textRelayable
          : n.text;
      return (
        <>
          <Meta>
            <MetaItem tone="ink">{copy.slip.systemTitle(n.title)}</MetaItem>
            <MetaItem tone="ink">{formatSlipTime(slip.at)}</MetaItem>
          </Meta>
          <Text>{text}</Text>
          {relayLine ? (
            <RelayPart view={props.relay} onPassOn={props.onPassOn} />
          ) : null}
        </>
      );
    }
    case "update-ready":
      return (
        <>
          <Meta>
            <MetaItem tone="ink">{copy.slip.updateTitle}</MetaItem>
            <MetaItem tone="ink">{formatSlipTime(slip.at)}</MetaItem>
          </Meta>
          <Text>{copy.slip.updateText}</Text>
          <div class="slip-actions">
            <SlipButton
              label={copy.slip.later}
              onTap={props.onLater}
              look="later"
            />
            <SlipButton
              label={copy.slip.restartNow}
              onTap={props.onRestart}
              look="restart"
            />
          </div>
        </>
      );
    case "relayed":
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.heard}</MetaItem>
            <MetaItem tone="hop">{copy.slip.hop(slip.hop ?? 1)}</MetaItem>
            <MetaItem>{slip.mode ?? "room"}</MetaItem>
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            <span class="slip-meta-break" />
            <MetaItem>{copy.slip.passedOn(extra?.passedOn ?? 1)}</MetaItem>
          </Meta>
          <Text>{slip.text ?? ""}</Text>
          {pass}
        </>
      );
    case "sos":
      return (
        <SosSlip
          slip={slip}
          passOn={props.passOn}
          onPassOn={props.onPassOn}
          groupHeld={props.groupHeld}
          footer={<RelayPart view={props.relay} onPassOn={props.onPassOn} />}
        />
      );
    case "location":
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.heard}</MetaItem>
            <MetaItem tone="hop">{copy.slip.hop(slip.hop)}</MetaItem>
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            <QuickMark group={slip.group} groupHeld={props.groupHeld} />
          </Meta>
          <Stamp label={copy.slip.locationKicker} />
          <p class="slip-coords">
            {extra?.coords ?? formatCoords(slip.place.lat, slip.place.lon)}
          </p>
          {slip.text === "" ? null : <Text>{slip.text}</Text>}
          {extra?.bearing === undefined ? (
            <NearLine near={slip.near} />
          ) : (
            <div class="slip-bearing">
              <span class="slip-bearing-arrow" aria-hidden="true">
                ↗
              </span>
              <span>{extra.bearing}</span>
            </div>
          )}
          <AccuracyLine accuracyM={slip.place.accuracyM} near={slip.near} />
          {pass}
          <RelayPart view={props.relay} onPassOn={props.onPassOn} />
        </>
      );
    case "safe":
      return (
        <>
          <Meta>
            <MetaItem>{copy.slip.heard}</MetaItem>
            <HopText hop={slip.hop} />
            <MetaItem>{formatSlipTime(slip.at)}</MetaItem>
            <QuickMark group={slip.group} groupHeld={props.groupHeld} />
          </Meta>
          <Stamp label={copy.slip.safeKicker} />
          {slip.text === "" ? null : <Text>{slip.text}</Text>}
          {pass}
          <RelayPart view={props.relay} onPassOn={props.onPassOn} />
        </>
      );
  }
}

/**
 * One thermal slip. All ten Figma types, node 213:481. Text is always rendered as text.
 * The red SOS band lives in SosSlip.tsx only. The Lock_Mark and the Open_Mark are meta-line
 * text in `--print-meta`, never colour alone (crypto 10.9, 16.8).
 */
export function Slip(props: SlipProps) {
  const { slip } = props;
  return (
    <article
      class="slip"
      data-kind={slip.kind}
      aria-label={
        slip.kind === "locked-no-key" ? copy.slip.lockedName : undefined
      }
      data-printing={props.fresh === true ? "true" : undefined}
      data-bytes={
        slip.kind === "sent" || slip.kind === "heard" || slip.kind === "locked"
          ? slip.bytes
          : undefined
      }
      data-airtime-ms={slip.kind === "sent" ? slip.airtimeMs : undefined}
    >
      <div class="slip-paper">{body(props)}</div>
    </article>
  );
}
