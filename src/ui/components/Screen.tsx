import type { SpectrumSource } from "../../audio/index";
import type { Controller } from "../controller";
import type { GalleryExtras } from "../model/gallery";
import { sendModeOf } from "../model/group-model";
import type { UiState } from "../model/reducer";
import { relayView, type SlipRelayView } from "../model/relay-view";
import { formatKHz, scopeWindow } from "../model/scope-map";
import { holdProgress } from "../model/sos-hold";
import {
  listenState,
  signalDirection,
  statusView,
  transmitFlash,
  transmitState,
} from "../model/status";
import type { Slip as SlipModel } from "../model/tape";
import { wellView } from "../model/well";
import { App } from "./App";
import { ChannelModeNote, ChannelSwitch, QuietNotice } from "./ChannelSwitch";
import { channelCopy } from "./channel-copy";
import { GroupKeyBar, groupKeyBarProps } from "./GroupKeyBar";
import {
  KeySheet,
  type KeySheetActions,
  type KeySheetContext,
} from "./KeySheets";
import { ListenLatch } from "./ListenLatch";
import { MessageWell, stampOf } from "./MessageWell";
import { Notice } from "./Notice";
import { QuickKeys } from "./QuickKeys";
import { Rocker } from "./Rocker";
import { Scope } from "./Scope";
import {
  InstallSheet,
  MicrophoneSheet,
  Onboarding1,
  Onboarding2,
  Onboarding3,
} from "./SheetContent";
import { Slip } from "./Slip";
import { SosButton } from "./SosButton";
import { SosConfirm } from "./SosConfirm";
import { HINT_ID, StatusWindow } from "./StatusWindow";
import type { MicSheetReason } from "./sheet-copy";
import { Tape } from "./Tape";
import { TransmitKey, transmitName } from "./TransmitKey";

/** What the screen asks of the controller. The gallery passes no-ops. */
export type ScreenActions = Pick<
  Controller,
  | "powerTap"
  | "latchTap"
  | "setChannel"
  | "setDraft"
  | "transmit"
  | "tapeToggle"
  | "legendToggle"
  | "sheetOpen"
  | "sheetClose"
  | "onboardingNext"
  | "onboardingSkip"
  | "onboardingDone"
  | "micRetry"
  | "passOn"
  | "holdsWire"
  | "sheetCloseIf"
  | "createGroup"
  | "cancelCreate"
  | "joinGroup"
  | "ignoreOffer"
  | "setSendLocked"
  | "playScreech"
  | "askLeave"
  | "stayInGroup"
  | "leaveGroup"
  | "listenForKey"
  | "stageSafe"
  | "stageLocation"
  | "cancelLocate"
  | "clearStage"
  | "sosPointer"
  | "sosKey"
  | "sosCancel"
  | "sosConfirm"
>;

/** Hooks for the PWA runtime (task 5.3). Absent hooks leave the buttons inert or hidden. */
export interface PwaHooks {
  /** Primary button of the Install sheet when the browser gave a prompt. */
  onInstall?: () => void;
  /** "Restart now" on the Update ready slip. The runtime applies `canRestartNow`. */
  onRestart?: () => void;
  /** "Later" on the Update ready slip. */
  onLater?: () => void;
}

export interface ScreenProps {
  state: UiState;
  /** Frozen in the gallery, the controller clock in the live app. */
  now: number;
  actions: ScreenActions;
  /** `UiTransport.analyser`. Null in the gallery. */
  source: SpectrumSource | null;
  reducedMotion: boolean;
  /** Id of the slip that was just added. */
  freshId?: string | null;
  /**
   * Gallery only. The live app passes none: the group key bar is mounted in every power
   * state and the quick keys and SOS slots stay empty.
   */
  extras?: GalleryExtras;
  pwa?: PwaHooks;
}

const MIC_REASONS: readonly MicSheetReason[] = [
  "busy",
  "no_device",
  "insecure",
  "error",
  "lost",
];

function micReason(state: UiState): MicSheetReason {
  if (state.sheet === "mic-denied") return "denied";
  if (state.sheet === "mic-reset") return "reset";
  const hit = MIC_REASONS.find((r) => r === state.mic);
  return hit ?? "error";
}

/** The key Sheet taps, mapped onto the controller (crypto design "Key sheets"). */
export function keySheetActions(actions: ScreenActions): KeySheetActions {
  return {
    show: (id) => actions.sheetOpen(id),
    close: (id) => actions.sheetCloseIf(id),
    create: (typedName, confirmed) => actions.createGroup(typedName, confirmed),
    cancelCreate: () => actions.cancelCreate(),
    playScreech: () => actions.playScreech(),
    askLeave: () => actions.askLeave(),
    stayInGroup: () => actions.stayInGroup(),
    leave: () => actions.leaveGroup(),
    join: () => actions.joinGroup(),
    ignoreOffer: () => actions.ignoreOffer(),
    listen: () => actions.listenForKey(),
  };
}

/** Power, microphone, channel, send and fault facts of the key Sheets' disabled reasons. */
export function keySheetContext(state: UiState): KeySheetContext {
  return {
    power: state.power === "on",
    micLive: state.mic === "live",
    channel: state.channel,
    inFlight: state.tx.phase === "sending" || state.group.txBusy,
    fault: state.fault !== null,
  };
}

function Sheets(props: ScreenProps) {
  const { state, actions, pwa } = props;
  switch (state.sheet) {
    case "key-open":
    case "key-create":
    case "key-share":
    case "key-join":
    case "key-offer":
      return (
        <KeySheet
          id={state.sheet}
          view={state.group}
          ctx={keySheetContext(state)}
          actions={keySheetActions(actions)}
        />
      );
    case "onboarding-1":
      return (
        <Onboarding1
          onSkip={actions.onboardingSkip}
          onNext={actions.onboardingNext}
        />
      );
    case "onboarding-2":
      return (
        <Onboarding2
          onBack={() => actions.sheetOpen("onboarding-1")}
          onNext={actions.onboardingNext}
          onClose={actions.onboardingSkip}
        />
      );
    case "onboarding-3":
      return (
        <Onboarding3
          onBack={() => actions.sheetOpen("onboarding-2")}
          onDone={actions.onboardingDone}
          onClose={actions.onboardingDone}
        />
      );
    case "mic-denied":
    case "mic-reset":
    case "mic-error":
      return (
        <MicrophoneSheet
          reason={micReason(state)}
          onSendOnly={actions.sheetClose}
          onTryAgain={actions.micRetry}
        />
      );
    case "install":
      return (
        <InstallSheet onClose={actions.sheetClose} onInstall={pwa?.onInstall} />
      );
    case null:
      return null;
  }
}

function sosState(extras: GalleryExtras): "holding" | "default" {
  return extras.sosRing > 0 ? "holding" : "default";
}

/**
 * The whole screen as a pure function of state, so the live app and the state
 * gallery render through the same components.
 */
export function Screen(props: ScreenProps) {
  const { state, now, actions, extras, pwa } = props;
  // One Send_Mode per render: the bar, the meter, the airtime and the Transmit name all
  // read it here, so no render mixes the two modes (crypto Requirement 11.7).
  const mode = sendModeOf(state.group);
  const draft = wellView(state.draft, state.staging, mode);
  const airtimeMs =
    draft.wireLength === null
      ? null
      : (state.airtimeByWire[draft.wireLength] ?? null);
  const stamp = extras ? null : stampOf(state.staging, now);
  // Quick keys and SOS may act (quick-actions 4.9). The Controller checks again.
  const quickOff =
    state.power !== "on" ||
    state.fault !== null ||
    state.tx.phase === "sending" ||
    state.group.load === "pending";
  const reading =
    state.staging?.type === "location" && state.staging.reading === true;
  const sending = state.tx.phase === "sending";
  const progress =
    sending && state.tx.airtimeMs
      ? (now - state.tx.startedAt) / state.tx.airtimeMs
      : 0;
  const installNotice =
    state.install.available &&
    !state.install.dismissed &&
    !state.install.standalone;
  // Power on, no fault, nothing on air. The draft does not matter here.
  const canSendNow = state.power === "on" && state.fault === null && !sending;
  const relay = (slip: SlipModel): SlipRelayView | undefined =>
    extras
      ? extras.passOn && slip.kind === "heard"
        ? { kind: "action", hop: slip.hop + 1, disabled: false }
        : undefined
      : relayView(slip, {
          held: actions.holdsWire(slip.id),
          canSendNow,
        });
  const win = scopeWindow(state.channel);
  const bandLabel = win.bandHz
    ? `${channelCopy.positions[state.channel].name} · ${formatKHz(win.bandHz[0])}-${formatKHz(win.bandHz[1])} kHz`
    : `${channelCopy.positions[state.channel].name} band`;

  return (
    <App
      signal={signalDirection(state, now)}
      power={
        <Rocker
          on={state.power !== "off"}
          pulseAmber={state.flags.rockerHint && state.power === "off"}
          onTap={actions.powerTap}
        />
      }
      statusWindow={
        <StatusWindow
          view={
            // Gallery only (Figma State 07). Live SOS readout comes with the SOS spec.
            extras && extras.sosRing > 0
              ? {
                  ...statusView(state, now),
                  code: "ATDT",
                  hintKey: "sos-hold",
                  airtimeMs: null,
                }
              : statusView(state, now)
          }
          power={state.power}
          legendOpen={state.legendOpen}
          onLedTap={actions.legendToggle}
          onCancel={actions.cancelLocate}
        />
      }
      scope={
        <Scope
          source={props.source}
          window={scopeWindow(state.channel)}
          power={state.power}
          reducedMotion={props.reducedMotion}
          bandLabel={bandLabel}
        />
      }
      channel={
        <>
          <ChannelSwitch
            value={state.channel}
            disabled={sending}
            onChange={actions.setChannel}
          />
          <ChannelModeNote value={state.channel} />
          {state.channel === "quiet" ? <QuietNotice /> : null}
        </>
      }
      messageWell={
        <MessageWell
          value={state.draft}
          onInput={actions.setDraft}
          meter={draft.meter}
          airtimeMs={airtimeMs}
          disabled={state.power === "off"}
          stamp={stamp ? { ...stamp, onClear: actions.clearStage } : null}
        />
      }
      transmit={
        <TransmitKey
          state={transmitState(state, now)}
          airtimeMs={airtimeMs}
          progress={progress}
          flash={transmitFlash(state, now)}
          name={transmitName(state.group)}
          describedBy={HINT_ID}
          onTap={actions.transmit}
        />
      }
      groupKey={
        // Live: every power state, never an empty slot (crypto 11.1). Gallery: as the fixture asks.
        !extras || extras.showGroupKeyBar ? (
          <GroupKeyBar
            {...groupKeyBarProps(state.group, {
              onKey: () => actions.sheetOpen("key-open"),
              onShare: () => actions.sheetOpen("key-share"),
              onModeChange: (locked) => actions.setSendLocked(locked),
            })}
          />
        ) : null
      }
      quickKeys={
        extras ? (
          extras.showQuickKeys ? (
            <QuickKeys />
          ) : null
        ) : (
          // StatusWindow already carries the Cancel_Control: no onCancel here.
          <QuickKeys
            disabled={quickOff}
            pressed={state.staging?.type ?? null}
            busy={reading}
            onSafe={actions.stageSafe}
            onLocation={actions.stageLocation}
          />
        )
      }
      sos={
        extras ? (
          extras.showSosSlot ? (
            <SosButton state={sosState(extras)} progress={extras.sosRing} />
          ) : null
        ) : (
          <>
            <SosButton
              state={
                quickOff
                  ? "disabled"
                  : state.sos.hold !== null
                    ? "holding"
                    : "default"
              }
              progress={holdProgress(state.sos, now)}
              describedBy={HINT_ID}
              onPointer={actions.sosPointer}
              onKey={actions.sosKey}
            />
            <SosConfirm sos={state.sos} onSend={actions.sosConfirm} now={now} />
          </>
        )
      }
      tape={
        <>
          {/* ListenLatch carries the "Tape" caption, so the Tape adds none. */}
          <ListenLatch state={listenState(state)} onTap={actions.latchTap} />
          {extras?.demoSlips.map((slip) => (
            <Slip key={slip.id} slip={slip} />
          ))}
          <Tape
            slips={state.tape}
            expanded={state.tapeExpanded}
            onToggle={actions.tapeToggle}
            freshId={props.freshId}
            relay={relay}
            groupHeld={state.group.group !== null}
            onPassOn={actions.passOn}
            onLater={pwa?.onLater}
            onRestart={pwa?.onRestart}
          />
          {/* Figma State 16 (258:2): the Install notice sits under the Tape. */}
          {installNotice ? (
            <Notice onKey={() => actions.sheetOpen("install")} />
          ) : null}
        </>
      }
      sheets={<Sheets {...props} />}
    />
  );
}
