import { useState } from "preact/hooks";
import type { ProfileId } from "../../audio/index";
import { type GroupNameReason, groupNameFromText } from "../../protocol/index";
import { copy } from "../copy";
import type { GroupView } from "../model/group-model";
import { CheckWords } from "./CheckWords";
import { Sheet } from "./Sheet";
import "./KeySheets.css";

/**
 * The five Group key Sheets of the crypto spec (design "Key sheets"), on the shared
 * Sheet shell. They read only the `GroupView` (no key bytes exist in it) and the power,
 * microphone and channel context, and report taps through `KeySheetActions`. They never
 * call the group service themselves.
 *
 * Escape and the scrim take the same path as the secondary button: on the offer sheet
 * that is "Ignore", during the Leave_Confirm it is "Stay", on the create sheet it cancels
 * the create (Requirements 1.11, 6.3, 13.8, 16.7). Only "Leave group", the replace
 * button and "Join group" change the group.
 */

export type KeySheetId =
  | "key-open"
  | "key-create"
  | "key-share"
  | "key-join"
  | "key-offer";

/** Power, microphone and channel facts the disabled reasons need. */
export interface KeySheetContext {
  /** Power is on (self-test done). */
  readonly power: boolean;
  /** The microphone state is `live`. */
  readonly micLive: boolean;
  readonly channel: ProfileId;
  /** A Transmit, a pass-on or a Key_Screech is in flight. */
  readonly inFlight: boolean;
  readonly fault: boolean;
}

/**
 * Taps the Sheets report. The group actions are the service operations of the same name.
 * `close(id)` closes the Sheet only when `id` is the open one, so a close after a service
 * call that already closed it never closes a Sheet that opened meanwhile.
 */
export interface KeySheetActions {
  show(id: KeySheetId): void;
  close(id: KeySheetId): void;
  create(typedName: string, confirmed: boolean): void;
  cancelCreate(): void;
  playScreech(): void;
  askLeave(): void;
  stayInGroup(): void;
  leave(): void;
  join(): void;
  ignoreOffer(): void;
  /** "Listen for key": `UiTransport.setListening(true)`, once per tap. */
  listen(): void;
}

export interface KeySheetProps {
  readonly id: KeySheetId;
  readonly view: GroupView;
  readonly ctx: KeySheetContext;
  readonly actions: KeySheetActions;
}

const g = copy.group;
const s = g.sheet;

/** Ids of the reason and notice texts, for `aria-describedby`. One Sheet is open at a time. */
export const KEY_SHEET_IDS = {
  createReason: "key-create-reason",
  createReplace: "key-create-replace",
  createError: "key-create-error",
  shareCall: "key-share-call",
  shareReason: "key-share-reason",
  shareError: "key-share-error",
  leaveAsk: "key-leave-ask",
  leaveFailed: "key-leave-failed",
  joinReason: "key-join-reason",
} as const;
const ID = KEY_SHEET_IDS;

const NAME_REASON: Record<GroupNameReason, string> = {
  EMPTY: g.create.reasonEmpty,
  BAD_CHAR: g.create.reasonChar,
  TOO_LONG: g.create.reasonLong,
};

const ids = (...list: (string | false | null | undefined)[]) =>
  list.filter(Boolean).join(" ") || undefined;

/** Check-word chips on the glass strip of the Sheets (phosphor only inside glass). */
function WordsStrip(props: { words: readonly string[] | null }) {
  if (props.words === null || props.words.length < 4) return null;
  return (
    <div class="key-sheet-words">
      <CheckWords words={props.words} />
    </div>
  );
}

/** One plain reason line next to a control. */
function Reason(props: { id: string; text: string; strong?: boolean }) {
  return (
    <p
      id={props.id}
      class={
        props.strong ? "key-sheet-reason key-sheet-alert" : "key-sheet-reason"
      }
    >
      {props.text}
    </p>
  );
}

/** Key open (Figma 270:179). */
export function KeyOpenSheet(props: { actions: KeySheetActions }) {
  const { actions } = props;
  return (
    <Sheet
      type="key-open"
      kicker={s.kicker.open}
      title={s.title.open}
      onClose={() => actions.close("key-open")}
      scrimCloses
      secondary={{
        label: s.joinGroup,
        onClick: () => actions.show("key-join"),
        closes: false,
      }}
      primary={{
        label: s.createGroup,
        onClick: () => actions.show("key-create"),
      }}
    >
      <p>
        <strong>{s.openText1Lead}</strong> {s.openText1Rest}
      </p>
      <p>{s.openText2}</p>
    </Sheet>
  );
}

export interface KeyCreateViewProps {
  readonly view: GroupView;
  readonly actions: KeySheetActions;
  /** The typed name, as typed. */
  readonly name: string;
  readonly onName: (typed: string) => void;
}

/**
 * Key create (Figma 270:205), stateless. The byte rule of `groupNameFromText` decides the
 * button and the one reason line (Requirements 1.2, 1.3); no `maxlength`.
 */
export function KeyCreateSheetView(props: KeyCreateViewProps) {
  const { view, actions, name, onName } = props;
  const checked = groupNameFromText(name);
  const reason = checked.ok ? null : NAME_REASON[checked.error.code];
  const current = view.group?.name ?? null;
  const replacing = view.create.confirmReplace && current !== null;
  const disabled = reason !== null || view.create.busy;
  const cancel = (then: () => void) => () => {
    actions.cancelCreate();
    then();
  };
  return (
    <Sheet
      type="key-create"
      kicker={s.kicker.create}
      title={s.title.create}
      onClose={cancel(() => actions.close("key-create"))}
      scrimCloses
      initialFocus="field"
      secondary={{
        label: s.back,
        onClick: cancel(() => actions.show("key-open")),
        closes: false,
      }}
      primary={{
        label: replacing ? g.create.replaceButton : s.createKey,
        disabled,
        describedBy: ids(
          reason !== null && ID.createReason,
          replacing && ID.createReplace,
          view.create.error && ID.createError,
        ),
        onClick: () => actions.create(name, replacing),
      }}
    >
      <input
        class="key-sheet-field"
        type="text"
        value={name}
        aria-label={g.create.fieldLabel}
        aria-invalid={reason !== null ? "true" : undefined}
        aria-describedby={reason !== null ? ID.createReason : undefined}
        autocomplete="off"
        spellcheck={false}
        enterKeyHint="done"
        onInput={(e) => onName((e.currentTarget as HTMLInputElement).value)}
      />
      {reason !== null ? <Reason id={ID.createReason} text={reason} /> : null}
      <p>{g.create.honesty1}</p>
      <p>{g.create.honesty2}</p>
      {replacing && current !== null ? (
        <Reason id={ID.createReplace} text={g.create.replace(current)} strong />
      ) : null}
      {view.create.error ? (
        <Reason id={ID.createError} text={g.create.failed} strong />
      ) : null}
    </Sheet>
  );
}

/** Key create with its own typed-name state; the field starts empty on every open (1.1). */
export function KeyCreateSheet(props: {
  view: GroupView;
  actions: KeySheetActions;
}) {
  const [name, setName] = useState("");
  return <KeyCreateSheetView {...props} name={name} onName={setName} />;
}

/**
 * Key share (Figma 270:244, without the Group code card). The honesty texts show in every
 * state (Requirements 15.1, 15.3). "Leave this group" opens the Leave_Confirm in place.
 */
export function KeyShareSheet(props: {
  view: GroupView;
  ctx: KeySheetContext;
  actions: KeySheetActions;
}) {
  const { view, ctx, actions } = props;
  const group = view.group;
  if (group === null) return null;
  const leave = view.share.leave;
  const confirming = leave !== "idle";

  const call = ctx.channel === "call";
  const busy = ctx.inFlight || view.txBusy || view.share.screech === "playing";
  const other = !ctx.power
    ? g.join.reasonPower
    : ctx.fault
      ? copy.status.hints.fault
      : busy
        ? g.mode.reasonBusy
        : null;
  const screechError =
    view.share.screech === "error" && view.share.screechError !== null
      ? view.share.screechError === "busy"
        ? g.share.sendError.busy
        : g.share.sendError.failed
      : null;

  const close = () => actions.close("key-share");
  const stay = () => {
    actions.stayInGroup();
    close();
  };

  return (
    <Sheet
      type="key-share"
      kicker={s.kicker.share}
      title={s.title.share}
      onClose={confirming ? stay : close}
      scrimCloses
      initialFocus={confirming ? "secondary" : "primary"}
      focusKey={confirming ? "confirm" : "share"}
      secondary={confirming ? { label: s.stay } : { label: s.done }}
      primary={
        confirming
          ? {
              label: s.leave,
              disabled: leave === "deleting",
              describedBy: ids(
                ID.leaveAsk,
                leave === "failed" && ID.leaveFailed,
              ),
              onClick: () => actions.leave(),
            }
          : {
              label: s.play,
              disabled: call || other !== null,
              describedBy: ids(
                call && ID.shareCall,
                other !== null && ID.shareReason,
                screechError !== null && ID.shareError,
              ),
              onClick: () => actions.playScreech(),
            }
      }
      footer={
        confirming ? null : (
          <button
            type="button"
            class="key-sheet-link"
            onClick={() => actions.askLeave()}
          >
            {s.leaveLink}
          </button>
        )
      }
    >
      <p class="key-sheet-group">{group.name}</p>
      <WordsStrip words={group.checkWords} />
      <p>{g.share.earshot}</p>
      <p>{g.share.phone}</p>
      {call ? <Reason id={ID.shareCall} text={g.share.callReason} /> : null}
      {other !== null ? <Reason id={ID.shareReason} text={other} /> : null}
      {screechError !== null ? (
        <Reason id={ID.shareError} text={screechError} strong />
      ) : null}
      {confirming ? (
        <Reason id={ID.leaveAsk} text={g.leave.ask(group.name)} strong />
      ) : null}
      {leave === "failed" ? (
        <Reason id={ID.leaveFailed} text={g.leave.failed} strong />
      ) : null}
    </Sheet>
  );
}

/** Key join (Figma 270:269, without "Scan code"). */
export function KeyJoinSheet(props: {
  ctx: KeySheetContext;
  actions: KeySheetActions;
}) {
  const { ctx, actions } = props;
  // Requirements 6.8, 6.9: power first, then the microphone.
  const reason = !ctx.power
    ? g.join.reasonPower
    : !ctx.micLive
      ? g.join.reasonMic
      : null;
  return (
    <Sheet
      type="key-join"
      kicker={s.kicker.join}
      title={s.title.join}
      onClose={() => actions.close("key-join")}
      scrimCloses
      secondary={{
        label: s.back,
        onClick: () => actions.show("key-open"),
        closes: false,
      }}
      primary={{
        label: s.listen,
        disabled: reason !== null,
        describedBy: reason !== null ? ID.joinReason : undefined,
        onClick: () => {
          actions.listen();
          actions.close("key-join");
        },
      }}
    >
      <p>{g.join.body}</p>
      {reason !== null ? <Reason id={ID.joinReason} text={reason} /> : null}
    </Sheet>
  );
}

/**
 * Key offer (Figma 270:302). The focus starts on "Ignore" so a stray Enter cannot join
 * (Requirement 6.2). "Join group" is disabled until the check words are known. The name
 * is rendered as text (Requirement 5.12); no key byte reaches this component.
 */
export function KeyOfferSheet(props: {
  view: GroupView;
  actions: KeySheetActions;
}) {
  const { view, actions } = props;
  const offer = view.offer;
  if (offer === null) return null;
  const wordsKnown = offer.checkWords !== null && offer.checkWords.length >= 4;
  const o = g.offer;
  return (
    <Sheet
      type="key-offer"
      kicker={s.kicker.offer}
      title={o.title(offer.name)}
      onClose={() => {
        actions.ignoreOffer();
        actions.close("key-offer");
      }}
      scrimCloses
      initialFocus="secondary"
      secondary={{ label: s.ignore }}
      primary={{
        label: s.join,
        disabled: !wordsKnown,
        onClick: () => actions.join(),
      }}
    >
      <p>
        {o.textLead} <strong>{o.textStrong}</strong> {o.textRest}
      </p>
      <WordsStrip words={offer.checkWords} />
      <p>{o.locked}</p>
      {offer.replacing !== null ? (
        <p class="sheet-strong">{o.replacing(offer.replacing)}</p>
      ) : null}
      {offer.ignoredNote ? <p class="sheet-strong">{o.ignored}</p> : null}
    </Sheet>
  );
}

/** The Sheet for `id`, or nothing when its data is gone (no group, no offer). */
export function KeySheet(props: KeySheetProps) {
  const { id, view, ctx, actions } = props;
  switch (id) {
    case "key-open":
      return <KeyOpenSheet actions={actions} />;
    case "key-create":
      return <KeyCreateSheet view={view} actions={actions} />;
    case "key-share":
      return <KeyShareSheet view={view} ctx={ctx} actions={actions} />;
    case "key-join":
      return <KeyJoinSheet ctx={ctx} actions={actions} />;
    case "key-offer":
      return <KeyOfferSheet view={view} actions={actions} />;
  }
}
