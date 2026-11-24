/**
 * Controller: the only stateful glue between components, model and transport.
 * It holds the UiState in a tiny store, runs the effects that events imply and
 * owns the timers. Decisions live in src/ui/model.
 */

import type { ProfileId, TransportEvent } from "../audio";
import {
  decodeFrame,
  type Frame,
  frameKey,
  markSeen,
  messageKey,
  openBody,
  parseKeyOffer,
  relayWire,
  sealBody,
  utf8ByteLength,
} from "../protocol/index";

import {
  createGroupService,
  type GroupEffects,
  type GroupService,
  sendModeOf,
} from "./model/group-model";
import type { KeyStorePort } from "./model/key-store-port";
import { nearFor } from "./model/near";
import {
  createStore,
  type SavedState,
  type StorageLike,
  type Store,
} from "./model/persist";
import {
  buildQuickWire,
  noteLimit,
  type QuickBuildError,
  type QuickType,
} from "./model/quick-send";
import { classifyFrame, commitSealed, EMPTY_RECEIVE } from "./model/receive";
import {
  type FlashKey,
  initialState,
  reduce,
  SELF_TEST_MS,
  type SheetId,
  type UiEvent,
  type UiState,
} from "./model/reducer";
import { type BuiltWire, buildWire } from "./model/send";
import { buildSealedWire, type SealedBuildError } from "./model/send-sealed";
import {
  type GuardEffect,
  type GuardEvent,
  IDLE_GUARD,
  stepGuard,
  wakeAt,
} from "./model/sos-hold";
import {
  AGE_TICK_MS,
  type Fix,
  LOCATE_MS,
  reduceStaging,
  STALE_MS,
  type StageEffect,
  type StageEvent,
  sendBlock,
} from "./model/staging";
import { transmitState } from "./model/status";
import type { NoticeKey, QuickPlace, Slip } from "./model/tape";
import { wellView } from "./model/well";
import {
  createPositionReader,
  type PositionRead,
  type PositionReader,
  type ReadErrorCode,
} from "./position-reader";
import type { UiTransport } from "./transport-seam";

/** Design parameter: how often `now` advances while a hold or a send is running. */
export const TICK_MS = 250;
/** How often `now` advances while the SOS ring fills. */
export const HOLD_TICK_MS = 100;

export interface Clock {
  now(): number;
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface ControllerDeps {
  readonly transport: UiTransport;
  /** null: no persistence. */
  readonly storage?: StorageLike | null;
  readonly clock?: Clock;
  /** Haptic cue. Defaults to navigator.vibrate where it exists. */
  readonly vibrate?: ((pattern: number | number[]) => void) | null;
  /**
   * Key_Store of the group key: `createKeyStore()` in the live app. null or absent: no
   * persistence, the start-up load finishes at once with no group.
   */
  readonly keyStore?: KeyStorePort | null;
  /**
   * Opens a Sealed_Frame body. Defaults to `openBody`. Tests inject one to control the
   * order in which opens complete (crypto design, Property 16).
   */
  readonly open?: typeof openBody;
  /**
   * Position_Reader for the Location quick action. Defaults to the real one; tests and
   * the dev panel inject a fake. Read only from a Location tap, never on power-on.
   */
  readonly positionReader?: PositionReader;
}

export interface Controller {
  getState(): UiState;
  /** Current time from the injected clock. Components read it on each render. */
  now(): number;
  subscribe(listener: () => void): () => void;
  powerTap(): void;
  latchTap(): void;
  setChannel(channel: ProfileId): void;
  setDraft(text: string): void;
  transmit(): void;
  /** "I'm safe" quick key: stages the message in the well. Sends nothing. */
  stageSafe(): void;
  /** "Location" quick key: stages a LOCATION and starts one position read. */
  stageLocation(): void;
  /** Cancel_Control: cancels the read in progress. */
  cancelLocate(): void;
  /** Clear_Control: drops the staged message and keeps the Note as the draft. */
  clearStage(): void;
  /**
   * SOS button events. None of them sends directly: only the Hold_Guard's `fire` effect
   * reaches the private SOS send, after a 2 s hold or a Send now inside the window.
   */
  sosPointer(ev: "down" | "up" | "cancel" | "click"): void;
  sosKey(ev: "down" | "up" | "repeat"): void;
  /** Page hidden or blur: ends a hold. */
  sosCancel(): void;
  /** "Send now" on the SOS card. */
  sosConfirm(): void;
  tapeToggle(): void;
  legendToggle(): void;
  sheetOpen(sheet: SheetId): void;
  /**
   * Closes the open Sheet. A key Sheet routes first: `key-offer` ignores the offer,
   * `key-create` cancels the create, `key-share` takes "Stay" while a leave confirm or
   * failure shows (crypto Requirements 1.11, 16.7).
   */
  sheetClose(): void;
  /** `sheetClose()` only when `sheet` is the open Sheet, so a late close never hits another. */
  sheetCloseIf(sheet: SheetId): void;
  /** "Create key"; `confirmed` is the second tap of the replace notice. */
  createGroup(typedName: string, confirmed: boolean): void;
  /** Back on the Key_Create_Sheet. */
  cancelCreate(): void;
  /** "Join group" on the Key_Offer_Sheet. */
  joinGroup(): void;
  /** "Ignore" on the Key_Offer_Sheet. */
  ignoreOffer(): void;
  /** Mode_Switch activation: true is Locked. */
  setSendLocked(locked: boolean): void;
  /** "Play key screech" on the Key_Share_Sheet. */
  playScreech(): void;
  /** "Leave this group": shows the Leave_Confirm. */
  askLeave(): void;
  /** "Stay" on the Leave_Confirm. */
  stayInGroup(): void;
  /** "Leave group" on the Leave_Confirm. */
  leaveGroup(): void;
  /**
   * "Listen for key" on the Key_Join_Sheet: while the power is on and the microphone is
   * `live`, presses the Listen latch, calls `setListening(true)` exactly once (also when
   * listening is already on) and closes the Key_Join_Sheet (crypto Requirement 6.7).
   * Does nothing otherwise; the Sheet shows the power or microphone reason (6.8, 6.9).
   */
  listenForKey(): void;
  /** Resolves when the group service has no operation or reconcile left. For tests. */
  groupSettled(): Promise<void>;
  onboardingNext(): void;
  onboardingSkip(): void;
  onboardingDone(): void;
  /** Primary button of the Microphone sheet. Call it from the tap. */
  micRetry(): void;
  installAvailable(available: boolean): void;
  /** A new version is waiting: prints the Update ready slip. */
  updateReady(): void;
  /** "Later" on the Update ready slip. */
  updateLater(): void;
  /** Tap on "Pass it on": sends the patched Held_Wire of the slip once. */
  passOn(slipId: string): void;
  /** True while the Held_Wire of this slip is in memory. */
  holdsWire(slipId: string): boolean;
  /** Writes pending state now (page hide). */
  flush(): void;
  dispose(): void;
}

/** relayWire refusals: the rule says no, so nothing is sent or printed. */
const REFUSALS: ReadonlySet<string> = new Set([
  "MULTI_FRAME",
  "NOT_RELAYED_TYPE",
  "NO_HOPS_LEFT",
  "HOP_LIMIT",
]);

const VIBRATE_SENT = 30;
const VIBRATE_HEARD = [40, 60, 40];
const VIBRATE_SOS = [200, 80, 200, 80, 400];

function hex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function savedOf(s: UiState): SavedState {
  return {
    tape: s.tape,
    draft: s.draft,
    channel: s.channel,
    flags: {
      onboarded: s.flags.onboarded,
      micWasGranted: s.flags.micWasGranted,
      firstPowerShown: s.flags.firstPowerShown,
      groupHint: s.flags.groupHint,
    },
  };
}

function defaultVibrate(): ((p: number | number[]) => void) | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & {
    vibrate?: (p: number | number[]) => boolean;
  };
  const fn = nav.vibrate;
  return typeof fn === "function"
    ? (p) => void (fn as (p: number | number[]) => boolean).call(nav, p)
    : null;
}

export function createController(deps: ControllerDeps): Controller {
  const { transport } = deps;
  const clock = deps.clock ?? realClock;
  const vibrate = deps.vibrate === undefined ? defaultVibrate() : deps.vibrate;
  const store: Store | null = deps.storage
    ? createStore(deps.storage, {
        timer: {
          set: (fn, ms) => clock.set(fn, ms),
          clear: (h) => clock.clear(h),
        },
      })
    : null;

  let state = initialState(store?.load() ?? null);
  let receive = EMPTY_RECEIVE;
  /** Held_Wires of heard slips. Memory only, never in UiState or storage. */
  const held = new Map<string, Uint8Array>();
  const listeners = new Set<() => void>();
  let powerGen = 0;
  let selfTestTimer: unknown = null;
  let tickTimer: unknown = null;
  let sendInFlight = false;
  let lastSaved = savedOf(state);
  /** `${channel}:${wireLength}` keys already asked for on the current channel. */
  const airtimeAsked = new Set<string>();

  const cue = (pattern: number | number[]): void => {
    try {
      vibrate?.(pattern);
    } catch {
      // A failing haptic never blocks the screen.
    }
  };

  const holdActive = (): boolean => {
    const t = clock.now();
    return (
      state.tx.phase === "sending" ||
      t < state.connectUntil ||
      t < state.carrier.shownUntil ||
      t < state.errorUntil ||
      t < state.busyUntil ||
      state.sos.hold !== null
    );
  };

  function scheduleTick(): void {
    if (tickTimer !== null || !holdActive()) return;
    tickTimer = clock.set(
      () => {
        tickTimer = null;
        notify();
        scheduleTick();
      },
      state.sos.hold !== null ? HOLD_TICK_MS : TICK_MS,
    );
  }

  function notify(): void {
    for (const l of [...listeners]) l();
  }

  function persist(): void {
    if (store === null) return;
    const next = savedOf(state);
    if (
      next.tape === lastSaved.tape &&
      next.draft === lastSaved.draft &&
      next.channel === lastSaved.channel &&
      next.flags.onboarded === lastSaved.flags.onboarded &&
      next.flags.micWasGranted === lastSaved.flags.micWasGranted &&
      next.flags.firstPowerShown === lastSaved.flags.firstPowerShown &&
      next.flags.groupHint === lastSaved.flags.groupHint
    ) {
      return;
    }
    lastSaved = next;
    store.save(next);
  }

  /** Drops every Held_Wire whose slip is no longer on the tape (50-slip cap). */
  function pruneHeld(): void {
    if (held.size === 0) return;
    const ids = new Set<string>();
    for (const s of state.tape) ids.add(s.id);
    for (const id of [...held.keys()]) {
      if (!ids.has(id)) held.delete(id);
    }
  }

  /**
   * offerSheetSync (crypto design, Requirement 5.3): a Pending_Offer with its check words
   * opens the Key_Offer_Sheet as soon as no other Sheet is open. Applied inside every
   * state change, so a waiting offer opens in the render that closes the other Sheet.
   */
  function withOfferSheet(s: UiState): UiState {
    const offer = s.group.offer;
    if (offer === null || offer.checkWords === null || s.sheet !== null) {
      return s;
    }
    return reduce(s, { type: "sheet-open", sheet: "key-offer" });
  }

  /** Applies one event. False when nothing changed. */
  function apply(e: UiEvent): boolean {
    const next = reduce(state, e);
    if (next === state) return false;
    state =
      next.sheet !== state.sheet || next.group !== state.group
        ? withOfferSheet(next)
        : next;
    pruneHeld();
    persist();
    return true;
  }

  function dispatch(e: UiEvent): void {
    if (!apply(e)) return;
    notify();
    scheduleTick();
  }

  let notifyQueued = false;
  /**
   * Group service effects arrive as short synchronous runs (hint, sheet, view, slip).
   * Their state applies at once; listeners hear once, after the run, so the Group_Key_Bar,
   * a Sheet it closes and the Send_Mode values change in the same render
   * (crypto Requirements 11.7, 14.25).
   */
  function dispatchGroup(e: UiEvent): void {
    if (!apply(e)) return;
    scheduleTick();
    if (notifyQueued) return;
    notifyQueued = true;
    queueMicrotask(() => {
      notifyQueued = false;
      notify();
    });
  }

  /**
   * One airtime request per distinct wire length per channel, the first time only. The
   * length follows the Send_Mode (crypto Requirement 20.4), so a mode change asks once.
   */
  function syncAirtime(send: (e: UiEvent) => void = dispatch): void {
    if (state.power !== "on") return;
    const len = wellView(
      state.draft,
      state.staging,
      sendModeOf(state.group),
    ).wireLength;
    if (len === null) return;
    if (state.airtimeByWire[len] !== undefined) return;
    const key = `${state.channel}:${len}`;
    if (airtimeAsked.has(key)) return;
    airtimeAsked.add(key);
    const hit = transport.airtimeMs(len);
    if (hit !== null) {
      send({
        type: "airtime",
        wireLength: len,
        ms: hit,
        channel: state.channel,
      });
    }
  }

  /**
   * A `locked` or `locked-no-key` slip gets no haptic here: its frame got the one cue at
   * arrival (crypto design, "The frame-heard hold").
   */
  function onSlip(slip: Slip, cued: CueMode = "slip"): void {
    let shown = slip;
    if (slip.kind === "location") {
      // Own_Position is read from memory only and never stored (quick-actions 12.8).
      const near = own === null ? null : nearFor(own, slip.place);
      shown = near === null ? slip : { ...slip, near };
    }
    dispatch({ type: "slip", slip: shown, now: clock.now() });
    // One cue per message: a sealed frame already cued at arrival (cued "arrival").
    if (cued === "arrival") return;
    if (slip.kind === "sos") cue(VIBRATE_SOS);
    else if (
      slip.kind === "heard" ||
      slip.kind === "safe" ||
      slip.kind === "location" ||
      cued === "sealed-sos"
    ) {
      cue(VIBRATE_HEARD);
    }
  }

  /**
   * Who gives the receive cue. "slip": onSlip. "arrival": already given when the sealed
   * frame arrived. "sealed-sos": a sealed type-3 frame, cued once at the commit.
   */
  type CueMode = "slip" | "arrival" | "sealed-sos";

  /** What a receive job prints, read when its turn comes. */
  type Print = () => { slip: Slip | null; holdsWire: boolean };

  /** One received frame. Its work started at arrival; it prints after every earlier job. */
  interface Job {
    settled: boolean;
    readonly print: Print;
    /** The heard wire, kept as Held_Wire when the printed slip can be passed on. */
    readonly wire: Uint8Array | null;
    readonly cued: CueMode;
  }

  /** Receive jobs in arrival order, oldest first. */
  const jobs: Job[] = [];
  let disposed = false;

  /** Prints every settled job at the head of the queue, in arrival order. */
  function drain(): void {
    for (;;) {
      const job = jobs[0];
      if (job === undefined || !job.settled) return;
      jobs.shift();
      let out: ReturnType<Print>;
      try {
        out = job.print();
      } catch {
        continue; // a failed job prints nothing and never blocks later ones
      }
      if (out.slip === null) {
        if (job.cued === "sealed-sos") cue(VIBRATE_HEARD);
        continue;
      }
      // Kept before the dispatch so the first render already finds the wire.
      // Hearing a frame never sends anything.
      if (out.holdsWire && job.wire !== null) held.set(out.slip.id, job.wire);
      onSlip(out.slip, job.cued);
    }
  }

  /**
   * Adds a job (crypto design, "Controller frame branch"). `work` is already running;
   * null means the job is ready now. A job whose queue is empty prints at once, so an
   * open Heard slip still prints in the same call as its frame. A rejected `work` settles
   * the job like a finished one.
   */
  function enqueue(
    work: Promise<unknown> | null,
    print: Print,
    wire: Uint8Array | null,
    cued: CueMode = "slip",
  ): void {
    if (disposed) return;
    const job: Job = { settled: work === null, print, wire, cued };
    jobs.push(job);
    if (work !== null) {
      const done = (): void => {
        job.settled = true;
        if (!disposed) drain();
      };
      work.then(done, done);
    }
    drain();
  }

  function enqueueNotice(slip: Slip): void {
    enqueue(null, () => ({ slip, holdsWire: false }), null);
  }

  const open = deps.open ?? openBody;

  /**
   * A sealed TEXT frame: the receive cues at arrival, then the open with the key of the
   * Active_Group held now (crypto Requirements 10.1, 10.14). The commit runs in arrival
   * order, so `receive` is threaded through the commits one at a time.
   */
  function onSealed(frame: Frame, wire: Uint8Array): void {
    dispatch({ type: "frame-heard", now: clock.now() });
    // A sealed SOS defers its one cue to the commit: opened gives VIBRATE_SOS, not
    // opened gives VIBRATE_HEARD (quick-actions 11.2, 11.6).
    const sealedSos = frame.header.type === 3;
    if (!sealedSos) cue(VIBRATE_HEARD);
    const g = groups.active();
    let opened: Uint8Array | null = null;
    const work =
      g === null
        ? null // no Active_Group: no open (crypto 10.11)
        : (async () => {
            const r = await open(g.key, frame);
            opened = r.ok ? r.value : null;
          })();
    enqueue(
      work,
      () => {
        const c = commitSealed(receive, {
          frame,
          opened,
          group: g?.name ?? null,
          atMs: clock.now(),
        });
        receive = c.next;
        return { slip: c.slip, holdsWire: c.holdsWire };
      },
      wire,
      sealedSos ? "sealed-sos" : "arrival",
    );
  }

  /**
   * A KEY_OFFER that `classifyFrame` passed (not an echo, a new Message_Key): one haptic
   * and the RD and CONNECT hold at arrival, whatever the offer rules decide (crypto 16.1,
   * 16.2). Its System slips carry no key byte and never hold a wire (crypto 5.4, 5.6).
   */
  function onKeyOffer(frame: Frame): void {
    cue(VIBRATE_HEARD);
    dispatch({ type: "frame-heard", now: clock.now() });
    const h = frame.header;
    const id = messageKey(h.messageId, h.index);
    const at = clock.now();
    const parsed = parseKeyOffer(frame);
    if (!parsed.ok) {
      // No offer change, no Sheet (crypto 5.6).
      enqueueNotice({ kind: "system", id, at, noticeKey: "key-offer-bad" });
      return;
    }
    const outcome = groups.hearOffer(parsed.value);
    if (outcome.slip === "key-offer") {
      enqueueNotice({
        kind: "system",
        id,
        at,
        noticeKey: "key-offer",
        // relayView gives the `key-offer` reason and never an action (relay 4.14).
        relay: { hop: h.hop, ttl: h.ttl, multi: false, keyOffer: true },
      });
    } else if (outcome.slip === "key-offer-same") {
      const name = groups.active()?.name;
      enqueueNotice(
        name === undefined
          ? { kind: "system", id, at, noticeKey: "key-offer-same" }
          : {
              kind: "system",
              id,
              at,
              noticeKey: "key-offer-same",
              detail: name,
            },
      );
    }
  }

  function onTransportEvent(ev: TransportEvent): void {
    switch (ev.kind) {
      case "mic":
        dispatch({
          type: "mic",
          mic: ev.state,
          now: clock.now(),
          ...(ev.processingDisabled === undefined
            ? {}
            : { processingDisabled: ev.processingDisabled }),
        });
        return;
      case "tx":
        if (ev.phase === "start") {
          dispatch({
            type: "tx-start",
            now: clock.now(),
            airtimeMs: ev.airtimeMs,
          });
        }
        // The end is handled when send() resolves, because that carries the result.
        return;
      case "airtime":
        dispatch({
          type: "airtime",
          wireLength: ev.byteLength,
          ms: ev.ms,
          channel: ev.profile,
        });
        return;
      case "carrier":
        dispatch({ type: "carrier", active: ev.active, now: clock.now() });
        return;
      case "frame": {
        // Sync: echo, dedupe and markSeen happen before any open starts (crypto 10.10).
        const r = classifyFrame(receive, {
          frame: ev.frame,
          ownEcho: ev.ownEcho,
          atMs: clock.now(),
        });
        receive = r.next;
        const a = r.action;
        switch (a.kind) {
          case "slip":
            enqueue(
              null,
              () => ({ slip: a.slip, holdsWire: a.holdsWire }),
              ev.wire,
            );
            return;
          case "key-offer":
            onKeyOffer(a.frame);
            return;
          case "sealed":
            onSealed(a.frame, ev.wire);
            return;
          default:
            return;
        }
      }
      case "foreground":
        dispatch({ type: "foreground", visible: ev.visible });
        return;
      default:
        return;
    }
  }

  const unsubscribe = transport.subscribe(onTransportEvent);

  function clearSelfTest(): void {
    if (selfTestTimer !== null) {
      clock.clear(selfTestTimer);
      selfTestTimer = null;
    }
  }

  function powerOn(): void {
    const gen = ++powerGen;
    dispatch({ type: "power-tap", now: clock.now() });
    airtimeAsked.clear();
    // start() is called synchronously inside the tap: the browser gesture.
    const started = transport.start();
    clearSelfTest();
    selfTestTimer = clock.set(() => {
      selfTestTimer = null;
      if (gen !== powerGen) return;
      dispatch({ type: "self-test-done", now: clock.now() });
      syncAirtime();
    }, SELF_TEST_MS);
    void started.then(
      (r) => {
        if (gen !== powerGen) {
          if (r.ok) void transport.stop();
          return;
        }
        if (r.ok) {
          dispatch({
            type: "started",
            now: clock.now(),
            mic: r.value.mic,
          });
          // The persisted channel applies to the fresh transport.
          if (state.channel !== transport.profile) {
            transport.setProfile(state.channel);
          }
        } else {
          dispatch({ type: "start-failed", code: r.error.code });
          resetQuick();
        }
      },
      () => {
        if (gen === powerGen) {
          dispatch({ type: "start-failed", code: "SEND_UNAVAILABLE" });
          resetQuick();
        }
      },
    );
  }

  function powerOff(): void {
    powerGen++;
    clearSelfTest();
    setInFlight(false);
    // crypto Requirement 5.8: the Pending_Offer goes, its Sheet closes; the group stays.
    groups.powerOff();
    resetQuick();
    dispatch({ type: "power-tap", now: clock.now() });
    void transport.stop();
  }

  /**
   * A Transmit (build and send), a pass-on or a Key_Screech is in flight. The group
   * service hears it as `txBusy`, which holds the Mode_Switch (crypto Requirement 11.14).
   */
  function setInFlight(busy: boolean): void {
    sendInFlight = busy;
    groups.setTxBusy(busy);
  }

  /**
   * Shared send path for a new message, a relay pass-on and a Key_Screech. `onOk`
   * builds the slip printed on success (null prints none). `keepDraft` leaves the draft
   * as it was (Key_Screech, crypto Requirement 4.12). Resolves to the outcome so
   * callers can add their own follow-up.
   */
  async function sendWire(
    wire: Uint8Array,
    onOk: (
      airtimeMs: number,
      now: number,
    ) => Extract<Parameters<typeof dispatch>[0], { type: "tx-end" }>["slip"],
    keepDraft = false,
  ): Promise<"ok" | "busy" | "failed"> {
    // A Transmit holds the flag from the tap through its build; only an owner clears it.
    const owner = !sendInFlight;
    const gen = powerGen;
    if (owner) setInFlight(true);
    const end = keepDraft ? { keepDraft: true } : {};
    try {
      const r = await transport.send(wire);
      if (r.ok) {
        if (state.tx.phase !== "sending") {
          dispatch({
            type: "tx-start",
            now: clock.now(),
            airtimeMs: r.value.airtimeMs,
          });
        }
        const now = clock.now();
        dispatch({
          type: "tx-end",
          now,
          ok: true,
          slip: onOk(r.value.airtimeMs, now),
          ...end,
        });
        cue(VIBRATE_SENT);
        syncAirtime();
        return "ok";
      }
      if (r.error.code === "BUSY") {
        dispatch({ type: "send-busy", now: clock.now() });
        return "busy";
      }
      dispatch({ type: "tx-end", now: clock.now(), ok: false, slip: null });
      return "failed";
    } catch {
      dispatch({ type: "tx-end", now: clock.now(), ok: false, slip: null });
      return "failed";
    } finally {
      // A power-off already cleared the flag; a later power-on may own it now.
      if (owner && gen === powerGen) setInFlight(false);
    }
  }

  /** Records a frame this phone sent, so its echo or a passed-on copy is a duplicate. */
  function markSent(wire: Uint8Array): void {
    const sent = decodeFrame(wire);
    if (sent.ok) {
      receive = {
        ...receive,
        seen: markSeen(receive.seen, frameKey(sent.value)),
      };
    }
  }

  /**
   * The group service's send for a Key_Screech: the sending cues of a Transmit, no slip
   * and the draft kept (crypto Requirements 4.7, 4.9, 4.12). The screech's own key is
   * marked seen as a precaution.
   */
  async function sendScreech(
    wire: Uint8Array,
  ): Promise<"ok" | "busy" | "failed"> {
    if (state.power !== "on" || state.fault !== null) return "failed";
    if (sendInFlight || state.tx.phase === "sending") return "busy";
    const outcome = await sendWire(wire, () => null, true);
    if (outcome === "ok") markSent(wire);
    return outcome;
  }

  function printRelayFailed(slipId: string): void {
    const at = clock.now();
    dispatch({
      type: "slip",
      slip: {
        kind: "system",
        id: `relay-failed:${slipId}:${at}`,
        at,
        noticeKey: "relay-failed",
      },
      now: at,
    });
  }

  /**
   * Sends a built draft. `group` is the Group_Name it was sealed under, read at the tap,
   * so the Lock_Mark names it even when a leave finished meanwhile (crypto 8.13, 13.9).
   */
  async function runSend(
    built: BuiltWire,
    text: string,
    mode: ProfileId,
    group: string | null,
    extra: {
      readonly quick?: QuickType;
      readonly place?: QuickPlace;
      readonly sosWhileLocked?: true;
    } = {},
  ): Promise<"ok" | "busy" | "failed"> {
    const outcome = await sendWire(built.wire, (airtimeMs, now) => ({
      kind: "sent",
      id: hex(built.messageId),
      at: now,
      text,
      bytes: built.bytes,
      mode,
      airtimeMs,
      ...(group === null ? {} : { group }),
      ...(extra.quick === undefined ? {} : { quick: extra.quick }),
      ...(extra.place === undefined ? {} : { place: extra.place }),
      ...(extra.sosWhileLocked === true
        ? { sosWhileLocked: true as const }
        : {}),
    }));
    // Record the sent frame's Message_Key so a passed-on copy of this message,
    // whose bytes differ from the direct echo, is ignored as a duplicate (3.12).
    if (outcome === "ok") markSent(built.wire);
    return outcome;
  }

  let noticeSeq = 0;

  // ---- Quick actions: staging and the Location read (quick-actions 9.1) ----
  const reader: PositionReader =
    deps.positionReader ?? createPositionReader(clock);
  let readCounter = 0;
  let currentRead: PositionRead | null = null;
  /** Own_Position. Memory only: never in UiState, never saved. */
  let own: (Fix & { at: number }) | null = null;
  let staleTimer: unknown = null;
  /** `readAt` the stale timer was set for. */
  let staleFor: number | null = null;
  let ageTimer: unknown = null;

  /** Transmit, quick keys and SOS may act (quick-actions 4.9). */
  const quickEnabled = (): boolean =>
    state.power === "on" &&
    state.fault === null &&
    state.tx.phase !== "sending" &&
    !sendInFlight &&
    state.group.load !== "pending";

  const READ_NOTICE: Readonly<Record<ReadErrorCode, NoticeKey | null>> = {
    DENIED: "location-denied",
    UNAVAILABLE: "location-unavailable",
    TIMEOUT: "location-timeout",
    UNSUPPORTED: "location-unsupported",
    INVALID: "location-invalid",
    CANCELLED: null,
  };

  function cancelCurrentRead(): void {
    const r = currentRead;
    currentRead = null;
    r?.cancel();
  }

  function clearQuickTimers(): void {
    if (staleTimer !== null) clock.clear(staleTimer);
    if (ageTimer !== null) clock.clear(ageTimer);
    staleTimer = null;
    ageTimer = null;
    staleFor = null;
  }

  /** Keeps the stale and Age_Text timers in line with the staged position. No reads. */
  function syncQuickTimers(): void {
    const st = state.staging;
    const pos = st !== null && st.type === "location" ? st.position : null;
    if (st === null || st.type !== "location" || pos === null) {
      clearQuickTimers();
      return;
    }
    if (st.stale) {
      if (staleTimer !== null) clock.clear(staleTimer);
      staleTimer = null;
      staleFor = null;
    } else if (staleFor !== pos.readAt) {
      if (staleTimer !== null) clock.clear(staleTimer);
      staleFor = pos.readAt;
      staleTimer = clock.set(
        () => {
          staleTimer = null;
          if (!disposed) stage({ type: "stale" });
        },
        Math.max(0, pos.readAt + STALE_MS - clock.now()),
      );
    }
    if (ageTimer === null) {
      ageTimer = clock.set(() => {
        ageTimer = null;
        if (disposed) return;
        notify();
        syncQuickTimers();
      }, AGE_TICK_MS);
    }
  }

  function startRead(readId: number): void {
    const read = reader.read({ timeoutMs: LOCATE_MS });
    currentRead = read;
    void read.result.then(
      (res) => {
        if (disposed) return;
        if (currentRead === read) currentRead = null;
        if (res.ok) {
          stage({ type: "fix", readId, fix: res.value, now: clock.now() });
          return;
        }
        if (res.error.code === "CANCELLED") return;
        const st = state.staging;
        const current =
          st !== null &&
          st.type === "location" &&
          st.reading &&
          st.readId === readId;
        if (!current) return; // cleared, replaced or cancelled meanwhile
        stage({ type: "read-failed", readId });
        printReadNotice(res.error.code);
      },
      () => {
        // A reader that rejects counts as an unavailable position.
        if (disposed) return;
        if (currentRead === read) currentRead = null;
        stage({ type: "read-failed", readId });
      },
    );
  }

  function printReadNotice(code: ReadErrorCode): void {
    const noticeKey = READ_NOTICE[code];
    if (noticeKey === null) return;
    const at = clock.now();
    const slip: Slip = {
      kind: "system",
      id: `location-${code}-${at}-${++noticeSeq}`,
      at,
      noticeKey,
    };
    // DENIED also shows ERROR for 3 s; tx-end with ok false sets it and prints the slip.
    if (code === "DENIED") {
      dispatch({ type: "tx-end", now: at, ok: false, slip });
    } else {
      dispatch({ type: "slip", slip, now: at });
    }
  }

  function runStageEffect(fx: StageEffect): void {
    switch (fx.type) {
      case "start-read":
        startRead(fx.readId);
        return;
      case "cancel-read":
        cancelCurrentRead();
        return;
      case "own-position":
        own = { ...fx.fix, at: fx.at };
        return;
      case "say":
        dispatch({ type: "flash", key: fx.key, now: clock.now() });
        return;
    }
  }

  /** Applies one staging event: state first, then its effects, then the timers. */
  function stage(e: StageEvent): void {
    const r = reduceStaging(state.staging, e);
    dispatch({ type: "stage", staging: r.staging });
    for (const fx of r.effects) runStageEffect(fx);
    syncQuickTimers();
  }

  /** Power off, fault or dispose: no read, no position, no timers, no staging. */
  function resetQuick(): void {
    clearGuardTimer();
    dispatch({ type: "sos-guard", state: IDLE_GUARD });
    cancelCurrentRead();
    stage({ type: "power-off" });
    own = null;
    clearQuickTimers();
  }

  /**
   * A draft that could not be built: ERROR on the Status_Window, draft kept, no Sent
   * slip. A sealed build that failed past the length checks also prints `send-failed`
   * (crypto 8.14, 20.12; ui-shell 6.10). Nothing open is ever sent in its place.
   */
  function onBuildError(code: SealedBuildError, sealed: boolean): void {
    const at = clock.now();
    const notice = sealed && code !== "EMPTY" && code !== "TOO_LONG";
    dispatch({
      type: "tx-end",
      now: at,
      ok: false,
      slip: notice
        ? {
            kind: "system",
            id: `send-failed-${at}-${++noticeSeq}`,
            at,
            noticeKey: "send-failed",
          }
        : null,
    });
  }

  type Built =
    | { ok: true; value: BuiltWire }
    | { ok: false; error: { code: SealedBuildError } };

  async function buildSealed(
    text: string,
    key: CryptoKey | null,
  ): Promise<Built> {
    if (key === null) return { ok: false, error: { code: "SEAL_FAILED" } };
    try {
      return await buildSealedWire(text, key, receive.seen);
    } catch {
      return { ok: false, error: { code: "SEAL_FAILED" } };
    }
  }

  // ---- Quick actions: the send path (quick-actions 9.2) ----

  const announce = (key: FlashKey): void =>
    dispatch({ type: "flash", key, now: clock.now() });

  /** A quick send that could not be built: ERROR and a notice. Draft and staging kept. */
  function onQuickError(code: QuickBuildError, excess: number): void {
    const at = clock.now();
    const make = (noticeKey: NoticeKey, detail?: string): Slip => ({
      kind: "system",
      id: `${noticeKey}-${at}-${++noticeSeq}`,
      at,
      noticeKey,
      ...(detail === undefined ? {} : { detail }),
    });
    let slip: Slip;
    switch (code) {
      case "TOO_LONG":
        slip = make("quick-too-long", String(Math.max(1, excess)));
        break;
      case "BAD_POSITION":
        slip = make("location-invalid");
        break;
      case "SOS_NOT_SEALABLE":
        slip = make("sos-not-sealable");
        break;
      default:
        slip = make("send-failed");
    }
    dispatch({ type: "tx-end", now: at, ok: false, slip });
  }

  /**
   * Builds and sends a quick message: the staged SAFE or LOCATION (`sos` false) or an
   * SOS (`sos` true). The caller has checked `quickEnabled` and the age gate.
   */
  function startQuick(type: QuickType): void {
    const mode = sendModeOf(state.group);
    const group = type !== "sos" && mode === "locked" ? groups.active() : null;
    const note = state.draft;
    const st = state.staging;
    const pos =
      type === "location" && st !== null && st.type === "location"
        ? st.position
        : null;
    const position =
      pos === null
        ? undefined
        : { lat: pos.lat, lon: pos.lon, accuracyM: pos.accuracyM };
    const gen = powerGen;
    setInFlight(true);
    void (async () => {
      let built: Awaited<ReturnType<typeof buildQuickWire>>;
      try {
        built = await buildQuickWire(
          {
            type,
            note,
            mode,
            seen: receive.seen,
            ...(position === undefined ? {} : { position }),
            ...(group === null ? {} : { key: group.key }),
          },
          { sealBody },
        );
      } catch {
        built = { ok: false, error: { code: "SEAL_FAILED" } };
      }
      if (gen !== powerGen) return; // powered off during the build: nothing is sent
      if (!built.ok) {
        onQuickError(
          built.error.code,
          utf8ByteLength(note) - noteLimit(type, mode),
        );
        return;
      }
      if (type !== "sos") {
        // The build may have awaited a seal: the staged message must still be sendable.
        const cur = state.staging;
        if (cur === null || cur.type !== type) return;
        const block = sendBlock(cur, clock.now());
        if (block !== null) {
          announce(block === "reading" ? "still-finding" : "position-old");
          return;
        }
      }
      dispatch({ type: "transmit", now: clock.now() });
      const outcome = await runSend(
        built.value,
        note,
        state.channel,
        group?.name ?? null,
        {
          quick: type,
          ...(type === "sos" && mode === "locked"
            ? { sosWhileLocked: true as const }
            : {}),
          ...(position === undefined ? {} : { place: position }),
        },
      );
      if (outcome === "ok") stage({ type: "sent-ok" });
    })()
      .catch(() => {
        if (gen === powerGen) {
          dispatch({ type: "tx-end", now: clock.now(), ok: false, slip: null });
        }
      })
      .finally(() => {
        if (gen === powerGen) setInFlight(false);
      });
  }

  /**
   * The SOS `fire` handler. Its only caller is `runGuardEffect` for the guard's `fire`
   * effect, so an SOS never goes out without the 2 s hold or the Send now confirm.
   */
  function sendSos(): void {
    if (!quickEnabled()) return;
    const over =
      utf8ByteLength(state.draft) - noteLimit("sos", sendModeOf(state.group));
    if (over > 0) {
      onQuickError("TOO_LONG", over);
      return;
    }
    // A read in progress ends; its result is dropped by readId.
    const st = state.staging;
    if (st !== null && st.type === "location" && st.reading) {
      cancelCurrentRead();
      if (st.readId !== null) {
        stage({ type: "read-cancelled", readId: st.readId });
      }
    }
    startQuick("sos");
  }

  let guardTimer: unknown = null;

  function clearGuardTimer(): void {
    if (guardTimer !== null) clock.clear(guardTimer);
    guardTimer = null;
  }

  function runGuardEffect(fx: GuardEffect): void {
    switch (fx) {
      case "fire":
        sendSos();
        return;
      case "confirm-opened":
        announce(
          sendModeOf(state.group) === "locked"
            ? "sos-confirm-open-locked"
            : "sos-confirm-open",
        );
        return;
      case "confirm-closed":
        announce("sos-confirm-closed");
        return;
      case "hold-started":
        return; // the ring and the sos-hold hint come from state.sos
    }
  }

  /**
   * Applies one Hold_Guard step: state first, then effects, then the one guard timer,
   * set from `wakeAt` so a hold fires at HOLD_MS and the window closes at CONFIRM_MS.
   */
  function guardStep(e: GuardEvent): void {
    if (disposed) return;
    // Only events that start or confirm an SOS need the enabled gate. up, repeat,
    // cancel and tick must still reach the guard to end a hold or a window.
    if (
      (e.type === "down" || e.type === "click" || e.type === "confirm") &&
      !quickEnabled()
    ) {
      return;
    }
    const r = stepGuard(state.sos, e, clock.now());
    dispatch({ type: "sos-guard", state: r.state });
    for (const fx of r.effects) runGuardEffect(fx);
    clearGuardTimer();
    const wake = wakeAt(state.sos);
    if (wake !== null) {
      guardTimer = clock.set(
        () => {
          guardTimer = null;
          guardStep({ type: "tick" });
        },
        Math.max(0, wake - clock.now()),
      );
    }
  }

  /** Closes the open Sheet with no routing; the waiting offer opens through `apply`. */
  function closeSheetNow(): void {
    dispatch({ type: "sheet-close" });
  }

  /** Close routing of the key Sheets (crypto design "Sheets"; Requirements 1.11, 16.7). */
  function routeClose(sheet: SheetId): void {
    switch (sheet) {
      case "key-offer":
        groups.ignoreOffer();
        break;
      case "key-create":
        groups.cancelCreate();
        break;
      case "key-share": {
        const leave = state.group.share.leave;
        // "Stay" closes the Sheet itself through the sheetClose effect.
        if (leave === "confirm" || leave === "failed") groups.stayInGroup();
        break;
      }
      default:
        break;
    }
    if (state.sheet === sheet) closeSheetNow();
  }

  const groupEffects: GroupEffects = {
    hintSet: (name) => dispatchGroup({ type: "group-hint", name }),
    // Every group slip is quiet: no cue(). System slips set no CONNECT hold, so
    // `key-store-corrected` changes no LED and no Status_Window (crypto 14.18).
    slip: (slip) => dispatchGroup({ type: "slip", slip, now: clock.now() }),
    sheetOpen: (sheet) => dispatchGroup({ type: "sheet-open", sheet }),
    sheetClose: () => dispatchGroup({ type: "sheet-close" }),
    sheetCloseIf: (sheet) => {
      if (state.sheet === sheet) dispatchGroup({ type: "sheet-close" });
    },
    vibrate: (pattern) => cue(pattern),
    listen: (on) => transport.setListening(on),
    send: (wire) => sendScreech(wire),
    view: (view) => {
      dispatchGroup({ type: "group-view", view });
      syncAirtime(dispatchGroup);
    },
  };

  const groups: GroupService = createGroupService({
    store: deps.keyStore ?? null,
    timer: {
      set: (fn, ms) => clock.set(fn, ms),
      clear: (h) => clock.clear(h),
    },
    hint: state.flags.groupHint,
    effects: groupEffects,
    now: () => clock.now(),
  });
  void groups.start();

  return {
    getState: () => state,
    now: () => clock.now(),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    powerTap() {
      if (state.power === "off") powerOn();
      else if (state.power === "on") powerOff();
    },

    latchTap() {
      const before = state.latchPressed;
      dispatch({ type: "latch-tap" });
      if (state.latchPressed !== before) {
        transport.setListening(state.latchPressed);
      }
    },

    setChannel(channel) {
      const before = state.channel;
      dispatch({ type: "channel", channel });
      if (state.channel === before) return;
      airtimeAsked.clear();
      if (state.power !== "off") transport.setProfile(state.channel);
      syncAirtime();
    },

    setDraft(text) {
      dispatch({ type: "draft", text });
      syncAirtime();
    },

    transmit() {
      // transmitState is disabled while the Key_Store load is pending (crypto 11.6).
      if (sendInFlight) return;
      const ts = transmitState(state, clock.now());
      if (ts === "soft") {
        // A reading, old or missing position: say why, send and read nothing.
        const block = sendBlock(state.staging, clock.now());
        if (block !== null) {
          announce(block === "reading" ? "still-finding" : "position-old");
        }
        return;
      }
      if (ts !== "default") return;
      if (state.staging !== null) {
        startQuick(state.staging.type);
        return;
      }
      // Read once, at the tap: length check, sealing and Sent slip (crypto 11.15).
      const mode = sendModeOf(state.group);
      const group = mode === "locked" ? groups.active() : null;
      const text = state.draft;
      const gen = powerGen;
      // Also blocks a second tap during the async build (crypto 8.16).
      setInFlight(true);
      void (async () => {
        const built: Built =
          mode === "locked"
            ? await buildSealed(text, group?.key ?? null)
            : buildWire(text);
        if (gen !== powerGen) return; // powered off during the build: nothing is sent
        if (!built.ok) {
          // Keeps the draft, no Sent slip, never an open fallback (crypto 8.14).
          onBuildError(built.error.code, mode === "locked");
          return;
        }
        dispatch({ type: "transmit", now: clock.now() });
        await runSend(built.value, text, state.channel, group?.name ?? null);
      })()
        .catch(() => {
          if (gen === powerGen) {
            dispatch({
              type: "tx-end",
              now: clock.now(),
              ok: false,
              slip: null,
            });
          }
        })
        .finally(() => {
          if (gen === powerGen) setInFlight(false);
        });
    },

    holdsWire: (slipId) => held.has(slipId),

    // ---- Quick actions: staging and the Location read ----
    stageSafe() {
      if (!quickEnabled()) return;
      stage({ type: "tap-safe" });
    },

    stageLocation() {
      if (!quickEnabled()) return;
      // The read starts inside this handler (a start-read effect), once per accepted tap.
      stage({ type: "tap-location", readId: ++readCounter, now: clock.now() });
    },

    cancelLocate() {
      const st = state.staging;
      if (st === null || st.type !== "location" || !st.reading) return;
      if (st.readId === null) return;
      cancelCurrentRead();
      stage({ type: "read-cancelled", readId: st.readId });
    },

    clearStage() {
      if (state.staging === null) return;
      stage({ type: "clear" });
    },

    sosPointer(ev) {
      switch (ev) {
        case "down":
          guardStep({ type: "down", src: "pointer" });
          return;
        case "up":
          guardStep({ type: "up", src: "pointer" });
          return;
        case "cancel":
          guardStep({ type: "cancel" });
          return;
        case "click":
          guardStep({ type: "click" });
          return;
      }
    },

    sosKey(ev) {
      switch (ev) {
        case "down":
          guardStep({ type: "down", src: "key" });
          return;
        case "up":
          guardStep({ type: "up", src: "key" });
          return;
        case "repeat":
          guardStep({ type: "repeat" });
          return;
      }
    },

    sosCancel() {
      guardStep({ type: "cancel" });
    },

    sosConfirm() {
      guardStep({ type: "confirm" });
    },

    passOn(slipId) {
      // The draft plays no part: only power, fault and an in-flight send gate it.
      if (
        sendInFlight ||
        state.power !== "on" ||
        state.fault !== null ||
        state.tx.phase === "sending"
      )
        return;
      const slip = state.tape.find((s) => s.id === slipId);
      if (slip === undefined) return;
      if ("passedOn" in slip && slip.passedOn === true) return;
      // No cipher call: relayWire patches routing and the CRC of the heard wire, so a
      // sealed body goes out byte for byte as it was heard (crypto 17.5).
      const wire = held.get(slipId);
      if (wire === undefined) return;
      const patched = relayWire(wire);
      if (!patched.ok) {
        // A refusal sends nothing and prints nothing. A decode error prints a notice.
        if (!REFUSALS.has(patched.error.code)) printRelayFailed(slipId);
        return;
      }
      void sendWire(patched.value, () => null).then((outcome) => {
        if (outcome === "ok") {
          receive = { ...receive, seen: markSeen(receive.seen, slipId) };
          dispatch({ type: "passed-on", id: slipId });
        } else if (outcome === "failed") {
          printRelayFailed(slipId);
        }
        // "busy": send-busy was dispatched, nothing else changes.
      });
    },

    tapeToggle: () => dispatch({ type: "tape-toggle" }),
    legendToggle: () => dispatch({ type: "legend-toggle" }),
    sheetOpen: (sheet) => dispatch({ type: "sheet-open", sheet }),
    sheetClose() {
      if (state.sheet !== null) routeClose(state.sheet);
    },
    sheetCloseIf(sheet) {
      if (state.sheet === sheet) routeClose(sheet);
    },

    createGroup: (typedName, confirmed) =>
      void groups.create(typedName, confirmed),
    cancelCreate: () => groups.cancelCreate(),
    joinGroup: () => void groups.join(),
    ignoreOffer: () => groups.ignoreOffer(),
    setSendLocked: (locked) => void groups.setMode(locked),
    playScreech() {
      void groups.playScreech({
        power: state.power === "on",
        channel: state.channel,
        inFlight: sendInFlight || state.tx.phase === "sending",
        fault: state.fault !== null,
      });
    },
    askLeave: () => groups.askLeave(),
    stayInGroup: () => groups.stayInGroup(),
    leaveGroup: () => void groups.leave(),
    listenForKey() {
      if (state.power !== "on" || state.mic !== "live") return;
      // latch-tap toggles, so only a released latch is pressed; the transport call below
      // is the single setListening of this tap.
      if (!state.latchPressed) dispatch({ type: "latch-tap" });
      transport.setListening(true);
      if (state.sheet === "key-join") closeSheetNow();
    },
    groupSettled: () => groups.settled(),

    onboardingNext: () => dispatch({ type: "onboarding-next" }),
    onboardingSkip: () => dispatch({ type: "onboarding-skip" }),
    onboardingDone: () => dispatch({ type: "onboarding-done" }),

    micRetry() {
      dispatch({ type: "sheet-close" });
      void transport.restartMic();
    },

    installAvailable: (available) =>
      dispatch({ type: "install-available", available }),
    updateReady: () => dispatch({ type: "update-ready", now: clock.now() }),
    updateLater: () => dispatch({ type: "update-dismiss" }),

    flush() {
      store?.flush();
    },

    dispose() {
      powerGen++;
      disposed = true;
      jobs.length = 0;
      clearSelfTest();
      cancelCurrentRead();
      clearQuickTimers();
      clearGuardTimer();
      if (tickTimer !== null) clock.clear(tickTimer);
      tickTimer = null;
      store?.flush();
      unsubscribe();
      held.clear();
      listeners.clear();
    },
  };
}
