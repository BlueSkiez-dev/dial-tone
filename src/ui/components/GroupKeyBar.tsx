import { copy } from "../copy";
import type { GroupView } from "../model/group-model";
import { ModeSwitch, type ModeSwitchProps } from "./ModeSwitch";
import "./GroupKeyBar.css";

/** The Mode_Switch inside the bar. The bar supplies the id. */
export type GroupKeyBarSwitch = Omit<ModeSwitchProps, "id">;

interface GroupProps {
  /** Full Group_Name. Shown on one line with an ellipsis; the accessible name keeps all of it. */
  readonly groupName: string;
  readonly onShare?: () => void;
}

export type GroupKeyBarProps = { readonly id?: string } & (
  | { readonly state: "loading" }
  | { readonly state: "open"; readonly onKey?: () => void }
  | (GroupProps & {
      readonly state: "locked";
      /** Four lower-case check words, in `checkWords` order. */
      readonly checkWords: readonly string[];
      readonly showSwitch?: true;
      readonly switch: GroupKeyBarSwitch;
    })
  | (GroupProps & {
      /** Gallery only (Figma 270:375): the Locked layout without the switch row. */
      readonly state: "locked";
      readonly checkWords: readonly string[];
      readonly showSwitch: false;
    })
  | (GroupProps & {
      readonly state: "held-open";
      readonly switch: GroupKeyBarSwitch;
    })
);

export interface GroupKeyBarActions {
  readonly onKey?: () => void;
  readonly onShare?: () => void;
  /** Mode_Switch activation with the new position. The parent asks the group service. */
  readonly onModeChange?: (locked: boolean) => void;
}

/**
 * Maps the GroupView to the bar state (design "GroupKeyBar"): load pending gives `loading`,
 * no group `open`, a group at Locked `locked` with the switch, at Open `held-open`.
 * The view holds no key bytes, so neither do the props.
 */
export function groupKeyBarProps(
  view: GroupView,
  actions: GroupKeyBarActions = {},
): GroupKeyBarProps {
  if (view.load === "pending") return { state: "loading" };
  const g = view.group;
  if (g === null) return { state: "open", onKey: actions.onKey };
  const sw: GroupKeyBarSwitch = {
    locked: g.locked,
    disabled: view.txBusy,
    reason: "busy",
    pending: view.switchPending,
    error: view.modeError,
    onChange: actions.onModeChange,
  };
  return g.locked
    ? {
        state: "locked",
        groupName: g.name,
        checkWords: g.checkWords,
        switch: sw,
        onShare: actions.onShare,
      }
    : {
        state: "held-open",
        groupName: g.name,
        switch: sw,
        onShare: actions.onShare,
      };
}

const BASE = import.meta.env.BASE_URL;
const PADLOCK_OPEN = `${BASE}art/icon-padlock-open.svg`;
const PADLOCK_CLOSED = `${BASE}art/icon-padlock-closed.svg`;

function Padlock({ src }: { src: string }) {
  return <img class="group-key-padlock" src={src} alt="" aria-hidden="true" />;
}

/**
 * Group key bar (Figma 270:376 and 318:60, 318:21, 318:39). Data props only: it never calls
 * the group service and never sees key bytes. Every action is a callback.
 */
export function GroupKeyBar(props: GroupKeyBarProps) {
  const id = props.id ?? "group-key-bar";

  if (props.state === "loading") {
    const reasonId = `${id}-reason`;
    return (
      // biome-ignore lint/a11y/useSemanticElements: a labelled glass display and keys, not a form fieldset
      <div
        class="group-key-bar"
        data-state="loading"
        role="group"
        aria-label={copy.group.bar.loading}
        aria-busy="true"
      >
        <div class="group-key-row">
          <div class="group-key-display">
            <Padlock src={PADLOCK_OPEN} />
            <span class="group-key-skeleton" aria-hidden="true">
              <span class="group-key-skeleton-bar" />
              <span class="group-key-skeleton-bar" />
            </span>
          </div>
          <button
            type="button"
            class="group-key-button"
            disabled
            aria-describedby={reasonId}
          >
            {copy.group.bar.key}
          </button>
        </div>
        <span id={reasonId} class="group-key-reason">
          {copy.group.mode.reasonLoading}
        </span>
      </div>
    );
  }

  if (props.state === "open") {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a labelled glass display and keys, not a form fieldset
      <div
        class="group-key-bar"
        data-state="open"
        role="group"
        aria-label={copy.group.bar.group}
      >
        <div class="group-key-row">
          <div class="group-key-display">
            <Padlock src={PADLOCK_OPEN} />
            <span class="group-key-text">
              <span class="group-key-title">{copy.group.bar.openTitle}</span>
              <span class="group-key-status">{copy.group.bar.openStatus}</span>
            </span>
          </div>
          <button type="button" class="group-key-button" onClick={props.onKey}>
            {copy.group.bar.key}
          </button>
        </div>
      </div>
    );
  }

  const withSwitch = !("showSwitch" in props && props.showSwitch === false);
  const sw = "switch" in props ? props.switch : null;
  const locked = props.state === "locked";

  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled glass display and keys, not a form fieldset
    <div
      class="group-key-bar"
      data-state={props.state}
      data-switch={withSwitch ? "true" : "false"}
      role="group"
      aria-label={copy.group.bar.groupNamed(props.groupName)}
    >
      <div class="group-key-row">
        <div class="group-key-display">
          <Padlock src={locked ? PADLOCK_CLOSED : PADLOCK_OPEN} />
          {props.state === "locked" ? (
            <span class="group-key-text">
              <span class="group-key-name">{props.groupName}</span>
              {props.checkWords.length >= 4 ? (
                // One text line (Figma 270:375, 318:21). role="img" keeps the Requirement 2.10 name.
                <span
                  class="group-key-words"
                  role="img"
                  aria-label={copy.group.bar.checkWords(props.checkWords)}
                >
                  {copy.group.bar.wordsLine(props.checkWords)}
                </span>
              ) : null}
            </span>
          ) : (
            <span class="group-key-text">
              <span class="group-key-title">{copy.group.bar.openTitle}</span>
              <span class="group-key-held-name">{props.groupName}</span>
            </span>
          )}
        </div>
        <button type="button" class="group-key-button" onClick={props.onShare}>
          {copy.group.bar.share}
        </button>
      </div>
      {withSwitch && sw !== null ? (
        <ModeSwitch {...sw} id={`${id}-mode`} />
      ) : null}
    </div>
  );
}
