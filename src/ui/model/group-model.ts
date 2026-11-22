/**
 * Group service of the crypto spec (design: "Group model"). Pure: no DOM, no Preact,
 * no IndexedDB. It holds the Active_Group (raw key bytes and its CryptoKey) in memory,
 * publishes a GroupView without secrets, and runs every Key_Store call through one
 * promise chain (the store lane) behind `guardKeyStore`.
 *
 * This file covers the view, `start`, `create` and `cancelCreate` (task 4.5), the offers:
 * `hearOffer`, `join`, `ignoreOffer`, `powerOff` (task 4.6), and mode, share and leave:
 * `setMode`, `playScreech`, `askLeave`, `stayInGroup`, `leave`, `setTxBusy`, `active`
 * (task 4.8), and the reconcile of late store results with `settled` (task 4.12), on the
 * same internal state, `update`/`emit` path and store lane.
 *
 * Never log a key and never pass key bytes to an effect other than the Key_Store save.
 */

import type { ProfileId } from "../../audio/index";
import {
  checkWords,
  groupNameFromText,
  groupNameText,
  importGroupKey,
  type KeyRng,
  newGroupKey,
  type newMessageId,
} from "../../protocol/index";
import {
  type GroupRecord,
  type GuardedKeyStore,
  guardKeyStore,
  type KeyStorePort,
  type LateResult,
  type Timer,
} from "./key-store-port";
import type { SendMode } from "./meter";
import {
  NO_OFFER,
  type OfferBytes,
  type OfferSlip,
  type OfferState,
  reduceOffers,
  sameGroup,
} from "./offers";
import type { SheetId } from "./reducer";
import { buildKeyScreech } from "./send-sealed";
import type { NoticeKey, Slip } from "./tape";

export type { SendMode } from "./meter";

/** The only group data in `UiState`. Holds no key bytes and no CryptoKey. */
export interface GroupView {
  readonly load: "pending" | "done";
  readonly group: null | {
    readonly name: string;
    readonly checkWords: readonly string[]; // four words, lower case
    readonly locked: boolean; // Mode_Switch position
    readonly persisted: boolean; // false: held in memory only (Requirement 14.6)
  };
  readonly switchPending: boolean; // mode write in flight
  readonly modeError: boolean; // Mode_Switch_Failure_Text showing
  readonly txBusy: boolean; // build or send in flight, set by the controller
  readonly create: {
    readonly busy: boolean;
    readonly confirmReplace: boolean;
    readonly error: boolean;
  };
  readonly offer: null | {
    readonly name: string;
    readonly checkWords: readonly string[] | null; // null until the digest finishes
    readonly ignoredNote: boolean; // Requirement 7.2
    readonly replacing: string | null; // current name when it differs (Requirement 7.5)
  };
  readonly share: {
    readonly screech: "idle" | "playing" | "error";
    readonly screechError: string | null; // reason text key
    readonly leave: "idle" | "confirm" | "deleting" | "failed";
  };
}

/** The view before `start` has published anything: loading, no group. */
export const INITIAL_GROUP_VIEW: GroupView = {
  load: "pending",
  group: null,
  switchPending: false,
  modeError: false,
  txBusy: false,
  create: { busy: false, confirmReplace: false, error: false },
  offer: null,
  share: { screech: "idle", screechError: null, leave: "idle" },
};

/** The only place that turns a view into a Send_Mode (Requirement 11.7). */
export function sendModeOf(v: GroupView): SendMode {
  return v.group?.locked === true ? "locked" : "open";
}

export interface GroupEffects {
  hintSet(name: string | null): void; // writes flags.groupHint
  slip(slip: Slip): void; // prints on the Tape (ordered by the controller)
  sheetOpen(id: SheetId): void;
  sheetClose(): void;
  sheetCloseIf(id: SheetId): void; // closes only when that Sheet is the open one
  vibrate(pattern: number | number[]): void;
  listen(on: boolean): void; // UiTransport.setListening
  send(wire: Uint8Array): Promise<"ok" | "busy" | "failed">;
  view(view: GroupView): void; // publishes to the reducer
}

export interface GroupDeps {
  /** null: no persistence; the load finishes at once as none and every save fails. */
  readonly store: KeyStorePort | null;
  readonly timer: Timer;
  /** flags.groupHint at start. */
  readonly hint: string | null;
  readonly effects: GroupEffects;
  readonly rng?: KeyRng;
  readonly newId?: typeof newMessageId;
  /** Clock for slip times. Default `Date.now`. */
  readonly now?: () => number;
}

/**
 * Haptic of a join (Requirement 16.4, design parameter). Differs from the Heard pattern
 * `[40, 60, 40]` and the send pattern `30`.
 */
export const JOIN_PATTERN: readonly number[] = [25, 50, 25, 50, 90];

/**
 * What `hearOffer` decided, for the controller. Holds no key or name bytes.
 * `slip` is the System_Slip the controller prints for the frame (`key-offer` carries the
 * frame's relay meta, so the controller builds it). `open` is true when the offer became
 * the new Pending_Offer; its Key_Offer_Sheet opens once the check words are published.
 */
export interface HearOfferOutcome {
  readonly slip: OfferSlip;
  readonly pending: boolean; // a Pending_Offer exists afterwards
  readonly ignoredNote: boolean;
  readonly open: boolean;
}

/**
 * Reason text key of a failed Key_Screech (`share.screechError`, copy `share.sendError`):
 * `busy` for the transport's BUSY, `failed` for any other send error or a failed build.
 */
export type ScreechErrorKey = "busy" | "failed";

/** What the Key_Share_Sheet passes to "Play key screech" (Requirements 4.5, 4.6). */
export interface ScreechContext {
  readonly power: boolean;
  readonly channel: ProfileId;
  /** A Transmit, a pass-on or a Key_Screech is in flight. */
  readonly inFlight: boolean;
  readonly fault: boolean;
}

/**
 * What the send path reads at the tap (Requirement 11.15). The CryptoKey is not
 * extractable; the raw key bytes stay inside the service. Never copied into UiState.
 */
export interface ActiveGroupRef {
  readonly key: CryptoKey;
  readonly name: string;
  /** A copy of the Group_Name bytes. */
  readonly nameBytes: Uint8Array;
  readonly locked: boolean;
}

/** The group service of the design. The reconcile of late store results is internal. */
export interface GroupService {
  /** Load at app start. Runs once; a second call returns the same promise. */
  start(): Promise<void>;
  /**
   * "Create key". `confirmed` is the second tap of the replace notice (Requirement 1.7).
   * Resolves when the save and any follow-up delete (Requirement 7.9) have settled and
   * the `askPersist` answer of a successful save is in.
   */
  create(typedName: string, confirmed: boolean): Promise<void>;
  /** Back or Escape on the Key_Create_Sheet. Creates nothing, changes no group. */
  cancelCreate(): void;
  /**
   * A parsed KEY_OFFER the receive queue accepted. Sync: the offer rules decide at once;
   * the check words of a new Pending_Offer arrive later in the view.
   */
  hearOffer(o: OfferBytes): HearOfferOutcome;
  /**
   * "Join group". Resolves when the save and any follow-up delete (Requirement 7.9) have
   * settled and the `askPersist` answer of a successful save is in.
   */
  join(): Promise<void>;
  /** Ignore, Escape or scrim on the Key_Offer_Sheet. No slip, no store call. */
  ignoreOffer(): void;
  /** Drops the Pending_Offer and closes its Sheet. Group and store unchanged. */
  powerOff(): void;
  /**
   * Mode_Switch activation. Refused while loading, while a mode write is pending or while a
   * transmission is in flight (Requirement 11.14). Resolves when the write has settled.
   */
  setMode(locked: boolean): Promise<void>;
  /**
   * "Play key screech". Does nothing in the disabled cases of Requirements 4.5 and 4.6.
   * Resolves when `send` has returned. Prints no slip (Requirement 4.9).
   */
  playScreech(ctx: ScreechContext): Promise<void>;
  /** "Leave this group": shows the Leave_Confirm. */
  askLeave(): void;
  /** Stay, Escape or scrim while the Leave_Confirm or the Leave_Failure_Text shows. */
  stayInGroup(): void;
  /** "Leave group": delete first, forget only on success (Requirements 13.3, 13.6). */
  leave(): Promise<void>;
  /** Set by the controller while a build or send is in flight. */
  setTxBusy(busy: boolean): void;
  /** Secrets for the controller, never copied into UiState. Null with no Active_Group. */
  active(): ActiveGroupRef | null;
  /** Resolves when no operation, reconcile or queued reconcile remains. For tests. */
  settled(): Promise<void>;
}

/** The in-memory Active_Group. Key bytes and CryptoKey never leave this file through the view. */
interface ActiveGroup {
  /** Identity of this group in memory; a store result applies only to the group it was for. */
  readonly id: number;
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
  readonly name: string;
  readonly cryptoKey: CryptoKey;
  readonly words: readonly string[];
  readonly locked: boolean;
  readonly persisted: boolean;
}

interface State {
  readonly load: GroupView["load"];
  readonly group: ActiveGroup | null;
  readonly switchPending: boolean;
  readonly modeError: boolean;
  readonly txBusy: boolean;
  readonly create: GroupView["create"];
  readonly offers: OfferState;
  /** Check words of the Pending_Offer, null until computed. */
  readonly offerWords: readonly string[] | null;
  readonly share: GroupView["share"];
}

const INITIAL_STATE: State = {
  load: "pending",
  group: null,
  switchPending: false,
  modeError: false,
  txBusy: false,
  create: INITIAL_GROUP_VIEW.create,
  offers: NO_OFFER,
  offerWords: null,
  share: INITIAL_GROUP_VIEW.share,
};

/** Stands in for the Key_Store when there is none (Requirement 14.6: no IndexedDB factory). */
const NULL_PORT: KeyStorePort = {
  load: () => Promise.resolve({ kind: "none" }),
  save: () => Promise.resolve(false),
  remove: () => Promise.resolve(false),
  askPersist: () => Promise.resolve("unavailable"),
};

function viewOf(s: State): GroupView {
  const g = s.group;
  const pending = s.offers.pending;
  return {
    load: s.load,
    group:
      g === null
        ? null
        : {
            name: g.name,
            checkWords: g.words,
            locked: g.locked,
            persisted: g.persisted,
          },
    switchPending: s.switchPending,
    modeError: s.modeError,
    txBusy: s.txBusy,
    create: s.create,
    offer:
      pending === null
        ? null
        : {
            name: groupNameText(pending.nameBytes),
            checkWords: s.offerWords,
            ignoredNote: s.offers.ignoredNote,
            replacing: g !== null && !sameGroup(g, pending) ? g.name : null,
          },
    share: s.share,
  };
}

/** A hint counts only when it is a Valid_Group_Name as the create path forms it. */
function validHint(hint: string | null): hint is string {
  if (typeof hint !== "string") return false;
  const r = groupNameFromText(hint);
  return r.ok && r.value.name === hint;
}

function recordOf(g: ActiveGroup): GroupRecord {
  return {
    key: g.key.slice(),
    nameBytes: g.nameBytes.slice(),
    locked: g.locked,
  };
}

/** What the Device_Screen shows of the Active_Group, for the reconcile's comparison. */
interface Shown {
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
  readonly locked: boolean;
}

function shownOf(s: State): Shown | null {
  const g = s.group;
  return g === null
    ? null
    : { key: g.key, nameBytes: g.nameBytes, locked: g.locked };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * True when exactly one is null, or the key bytes, the name bytes or `locked` differ.
 * `locked` of a non-null value is the Send_Mode, so a Send_Mode change is covered.
 * `persisted`, the Group_Hint and the check words are not compared (Requirements 14.18, 14.19).
 */
function changed(a: Shown | null, b: Shown | null): boolean {
  if (a === null || b === null) return a !== b;
  return (
    a.locked !== b.locked ||
    !sameBytes(a.key, b.key) ||
    !sameBytes(a.nameBytes, b.nameBytes)
  );
}

export function createGroupService(deps: GroupDeps): GroupService {
  const { effects } = deps;
  const now = deps.now ?? Date.now;

  let state: State = INITIAL_STATE;
  let groupSeq = 0;
  let slipSeq = 0;

  // Reconcile of late store results (design: "Reconcile of late store results").
  let reconcile: "idle" | "queued" | "running" = "idle";
  /** A late result arrived while a reconcile ran: exactly one more after it. */
  let again = false;
  /** Create, join, leave and Mode_Switch write in progress (Requirement 14.20). */
  let opsInFlight = 0;
  /** The running reconcile, for `settled`. */
  let reconcileRun: Promise<void> | null = null;
  /** Public async operations still running, for `settled`. */
  const running = new Set<Promise<unknown>>();

  // Store lane: every record call runs after the previous one settled, in call order.
  const store: GuardedKeyStore = guardKeyStore(
    deps.store ?? NULL_PORT,
    deps.timer,
    onLate,
  );
  let lane: Promise<unknown> = Promise.resolve();
  function inLane<T>(run: (st: GuardedKeyStore) => Promise<T>): Promise<T> {
    const next = lane.then(() => run(store));
    lane = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * A record call settled after its time limit (Requirement 14.12). Its value is never
   * applied; it only queues a reconcile that re-reads the record. No state, slip or sheet
   * change here. The guard raises nothing for a reconcile's own load (Requirement 14.22).
   */
  function onLate(_late: LateResult): void {
    if (reconcile === "idle") reconcile = "queued";
    else if (reconcile === "running") again = true; // at most one more (14.21)
    // `queued`: merged into the queued reconcile.
    pumpReconcile();
  }

  /**
   * Counts one create, join, leave or Mode_Switch write as in flight. The returned function
   * ends it once (later calls do nothing); when none is left, a queued reconcile starts.
   */
  function beginOp(): () => void {
    opsInFlight++;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      opsInFlight--;
      if (opsInFlight === 0) pumpReconcile();
    };
  }

  /** Starts a queued reconcile when no operation is in flight (Requirement 14.20). */
  function pumpReconcile(): void {
    if (reconcile !== "queued" || opsInFlight !== 0) return;
    reconcile = "running";
    const run = inLane((st) => runReconcile(st)).then(
      () => undefined,
      () => undefined,
    );
    reconcileRun = run;
    void run.then(() => {
      if (reconcileRun === run) reconcileRun = null;
      if (again) {
        again = false;
        reconcile = "queued";
      } else {
        reconcile = "idle";
      }
      pumpReconcile();
    });
  }

  /**
   * One reconcile: re-read the record and make the shown group match it (Requirement 14.17).
   * Runs in the store lane, so no create, join, leave or Mode_Switch write overlaps it.
   * Never touches the draft, never calls `send` and never waits for or cancels a
   * transmission (Requirement 14.23): `txBusy` is not read here.
   */
  async function runReconcile(st: GuardedKeyStore): Promise<void> {
    const snapshot = shownOf(state);
    const loaded = await st.load("reconcile");
    // Requirement 14.22: a failed load (including the limit) keeps everything, no slip.
    if (loaded.kind === "failed") return;

    let next: ActiveGroup | null = null;
    if (loaded.kind === "record") {
      const r = loaded.record;
      const g = state.group;
      if (
        g !== null &&
        sameBytes(g.key, r.key) &&
        sameBytes(g.nameBytes, r.nameBytes)
      ) {
        // Requirement 14.24: the record holds the session's group; keep its CryptoKey.
        next = { ...g, locked: r.locked, persisted: true };
      } else {
        next = await buildGroup(r.key, r.nameBytes, r.locked, true);
        if (next === null) return; // 14.22: importGroupKey or checkWords failed
      }
    }

    if (opsInFlight !== 0 || changed(snapshot, shownOf(state))) {
      // An operation started while the record was read (its store call waits behind this
      // reconcile in the lane), or the switch moved in memory (Requirement 14.14). Applying
      // now could undo that without the comparison seeing it, so apply nothing and re-read
      // once every operation has settled.
      again = true;
      return;
    }

    const before = state.group;
    const positionChanged = (before?.locked ?? null) !== (next?.locked ?? null);
    state = {
      ...state,
      group: next,
      switchPending: false,
      modeError: positionChanged ? false : state.modeError,
      share: next === null ? { ...state.share, leave: "idle" } : state.share,
    };
    // Hint after disk (Requirement 14.5): this load succeeded.
    effects.hintSet(next === null ? null : next.name);
    // Requirement 14.25: no group left closes the Key_Share_Sheet in the same view update.
    if (next === null) effects.sheetCloseIf("key-share");
    emit();
    // Requirements 14.18, 14.19: one quiet System_Slip only when the shown group changed.
    // No vibrate and no cue: the reducer's hold rule ignores System_Slips.
    if (changed(snapshot, shownOf(state))) systemSlip("key-store-corrected");
  }

  /** Tracks a public async operation for `settled`. */
  function track<T>(p: Promise<T>): Promise<T> {
    running.add(p);
    const done = (): void => {
      running.delete(p);
    };
    p.then(done, done);
    return p;
  }

  async function settled(): Promise<void> {
    for (let i = 0; ; i++) {
      if (running.size === 0 && reconcile === "idle" && reconcileRun === null) {
        return;
      }
      if (i > 10_000) throw new Error("group service did not settle");
      const waits: Promise<unknown>[] = [...running];
      if (reconcileRun !== null) waits.push(reconcileRun);
      // A queued reconcile waits only for operations, which are in `running`.
      await Promise.all(waits.map((w) => w.then(noop, noop)));
    }
  }

  function emit(): void {
    effects.view(viewOf(state));
  }

  function update(patch: Partial<State>): void {
    state = { ...state, ...patch };
    emit();
  }

  /**
   * Id of the group whose first save (create or join) is in flight. A Mode_Switch move is
   * refused meanwhile: the save writes `locked: true`, so a move in memory (the group is
   * not persisted yet) would leave the record and the shown position apart once the save
   * succeeds on time. The reconcile cannot repair that, because an on-time save raises no
   * late result. A save that times out clears this, so the in-memory move of 14.14 works.
   */
  let firstSave: number | null = null;

  function isCurrent(id: number): boolean {
    return state.group !== null && state.group.id === id;
  }

  function systemSlip(noticeKey: NoticeKey, detail?: string): void {
    const at = now();
    const id = `${noticeKey}-${at}-${++slipSeq}`;
    effects.slip(
      detail === undefined
        ? { kind: "system", id, at, noticeKey }
        : { kind: "system", id, at, noticeKey, detail },
    );
  }

  /** importGroupKey, then checkWords. Null on any error (no partial group). */
  async function buildGroup(
    key: Uint8Array,
    nameBytes: Uint8Array,
    locked: boolean,
    persisted: boolean,
  ): Promise<ActiveGroup | null> {
    try {
      const keyBytes = key.slice();
      const name = nameBytes.slice();
      const imported = await importGroupKey(keyBytes);
      if (!imported.ok) return null;
      const words = await checkWords(keyBytes, name);
      if (!words.ok) return null;
      return {
        id: ++groupSeq,
        key: keyBytes,
        nameBytes: name,
        name: groupNameText(name),
        cryptoKey: imported.value,
        words: [...words.value],
        locked,
        persisted,
      };
    } catch {
      return null;
    }
  }

  /**
   * Save of a group that create or join just put in memory (steps 7-8 of create, 6-7 of
   * join). `settle` runs once the save and any follow-up delete have settled; its patch
   * goes out in the same view update as `persisted: true` on success.
   */
  async function persistNew(
    group: ActiveGroup,
    replaced: boolean,
    settle: () => Partial<State>,
    endOp: () => void,
  ): Promise<void> {
    firstSave = group.id;
    const saved = await inLane((st) => st.save(recordOf(group)));
    if (firstSave === group.id) firstSave = null;
    if (saved) {
      const patch = settle();
      const current = state.group;
      update(
        current !== null && current.id === group.id
          ? { ...patch, group: { ...current, persisted: true } }
          : patch,
      );
      if (isCurrent(group.id)) effects.hintSet(group.name); // hint after disk (14.5)
      endOp(); // the save has settled; askPersist does not count (14.20)
      // Requirements 14.8, 14.16: once per successful save, outside the store lane.
      const answer = await store.askPersist();
      if (answer === "declined") systemSlip("key-may-be-cleared");
      return;
    }

    // Requirement 14.6: keep the group in memory (locked, not persisted), clear the hint,
    // one key-not-saved slip. When a group was replaced, ask to delete its record
    // (Requirements 7.9, 7.10); its outcome changes nothing visible.
    let removal: Promise<boolean> | null = null;
    if (isCurrent(group.id)) {
      effects.hintSet(null);
      if (replaced) removal = inLane((st) => st.remove());
      systemSlip("key-not-saved");
    }
    if (removal !== null) await removal;
    update(settle());
    endOp(); // the save and the follow-up delete of Requirement 7.9 have settled
  }

  // --- start -------------------------------------------------------------

  let started: Promise<void> | null = null;

  async function runStart(): Promise<void> {
    update({ load: "pending" });
    const loaded = await inLane((st) => st.load());
    const group =
      loaded.kind === "record"
        ? await buildGroup(
            loaded.record.key,
            loaded.record.nameBytes,
            loaded.record.locked,
            true,
          )
        : null;
    if (group !== null) {
      // Requirement 14.2: the record is the Active_Group; hint after the load (14.5).
      state = { ...state, group, load: "done" };
      effects.hintSet(group.name);
    } else {
      // Requirements 14.7, 14.11, 11.9: none, failed, timed out or not importable.
      // A record that could not be read stays in place (no remove).
      state = { ...state, load: "done" };
      const hint = deps.hint;
      if (validHint(hint)) {
        effects.hintSet(null);
        systemSlip("key-gone", hint);
      } else if (hint !== null) {
        effects.hintSet(null); // a corrupt hint holds no usable name: clear it, print nothing
      }
    }
    emit();
  }

  // --- create ------------------------------------------------------------

  /** `preparing`: key, import and words in progress. `saving`: memory replaced, save queued. */
  let creating: "idle" | "preparing" | "saving" = "idle";
  /** Bumped by cancelCreate, so a create that is still preparing stops without effect. */
  let createRun = 0;

  async function runCreate(
    typedName: string,
    confirmed: boolean,
  ): Promise<void> {
    if (state.load !== "done" || creating !== "idle") return;
    const parsed = groupNameFromText(typedName);
    if (!parsed.ok) return; // the Key_Create_Sheet shows the reason (Requirement 1.3)
    if (state.group !== null && !confirmed) {
      // Requirement 1.7: notice first; no key, nothing changes.
      if (!state.create.confirmReplace) {
        update({ create: { ...state.create, confirmReplace: true } });
      }
      return;
    }

    creating = "preparing";
    const run = ++createRun;
    // Requirement 14.20: a reconcile waits until this create has settled.
    const endOp = beginOp();
    try {
      await createGroup(parsed.value.nameBytes, run, endOp);
    } finally {
      endOp();
    }
  }

  async function createGroup(
    nameBytes: Uint8Array,
    run: number,
    endOp: () => void,
  ): Promise<void> {
    update({ create: { ...state.create, busy: true, error: false } });

    let made: ActiveGroup | null = null;
    try {
      const key = newGroupKey(deps.rng);
      if (key.ok) {
        made = await buildGroup(key.value, nameBytes, true, false);
      }
    } catch {
      made = null;
    }
    if (run !== createRun) return; // cancelled while preparing: cancelCreate reset the view
    const group = made;
    if (group === null) {
      // Requirement 1.10: old group, record and hint unchanged; sheet keeps the name.
      creating = "idle";
      update({ create: { ...state.create, busy: false, error: true } });
      return;
    }

    // Memory before disk (Requirements 1.4, 1.9): the new group is usable at once,
    // locked, not yet persisted. The old key is dropped with the old group object.
    const replaced = state.group !== null;
    creating = "saving";
    update({
      group,
      create: { busy: true, confirmReplace: false, error: false },
    });
    effects.sheetOpen("key-share");

    await persistNew(
      group,
      replaced,
      () => {
        creating = "idle";
        return { create: { ...state.create, busy: false } };
      },
      endOp,
    );
  }

  function cancelCreate(): void {
    if (creating === "preparing") {
      createRun++;
      creating = "idle";
    }
    const busy = creating === "saving";
    const c = state.create;
    if (c.busy !== busy || c.confirmReplace || c.error) {
      update({ create: { busy, confirmReplace: false, error: false } });
    }
  }

  // --- offers ------------------------------------------------------------

  function activeRef(): { key: Uint8Array; nameBytes: Uint8Array } | null {
    const g = state.group;
    return g === null ? null : { key: g.key, nameBytes: g.nameBytes };
  }

  function hearOffer(o: OfferBytes): HearOfferOutcome {
    const before = state.offers;
    const r = reduceOffers(before, {
      type: "heard",
      offer: o,
      active: activeRef(),
    });
    const fresh =
      r.state.pending !== null && r.state.pending !== before.pending;
    if (r.state !== before) {
      update(
        fresh ? { offers: r.state, offerWords: null } : { offers: r.state },
      );
    }
    if (fresh && r.state.pending !== null) void wordsFor(r.state.pending);
    return {
      slip: r.slip,
      pending: r.state.pending !== null,
      ignoredNote: r.state.ignoredNote,
      open: fresh,
    };
  }

  /**
   * Check words of a new Pending_Offer, computed after the sync decision (Requirement 5.1).
   * Applies only while that same offer is still pending. A digest failure clears the
   * offer and prints `key-offer-bad` (design: Error handling, Requirement 2.13).
   */
  async function wordsFor(offer: OfferBytes): Promise<void> {
    let words: readonly string[] | null = null;
    try {
      const r = await checkWords(offer.key, offer.nameBytes);
      if (r.ok) words = [...r.value];
    } catch {
      words = null;
    }
    if (state.offers.pending !== offer) return; // ignored, joined or replaced meanwhile
    if (words !== null) {
      update({ offerWords: words });
      return;
    }
    update({
      offers: reduceOffers(state.offers, { type: "ignore" }).state,
      offerWords: null,
    });
    systemSlip("key-offer-bad");
  }

  function clearOffer(ev: "ignore" | "join-done" | "power-off"): void {
    update({
      offers: reduceOffers(state.offers, { type: ev }).state,
      offerWords: null,
    });
  }

  let joining = false;

  async function runJoin(): Promise<void> {
    const offer = state.offers.pending;
    const words = state.offerWords;
    if (offer === null || words === null || joining || state.load !== "done") {
      return;
    }
    joining = true; // a second activation stops at the guard above
    // Requirement 14.20: a reconcile waits until this join has settled.
    const endOp = beginOp();
    try {
      await joinOffer(offer, words, endOp);
    } finally {
      endOp();
    }
  }

  async function joinOffer(
    offer: OfferBytes,
    words: readonly string[],
    endOp: () => void,
  ): Promise<void> {
    let cryptoKey: CryptoKey | null = null;
    try {
      const imported = await importGroupKey(offer.key.slice());
      if (imported.ok) cryptoKey = imported.value;
    } catch {
      cryptoKey = null;
    }
    if (state.offers.pending !== offer) {
      // Dropped while importing (power off, Ignore, Escape): no join (Requirement 5.8).
      joining = false;
      return;
    }
    if (cryptoKey === null) {
      // Requirement 6.10: group, record, hint and Send_Mode unchanged.
      joining = false;
      clearOffer("join-done");
      effects.sheetClose();
      systemSlip("key-offer-bad");
      return;
    }

    // Memory before disk (Requirements 6.1, 7.6): locked, not yet persisted; the old key
    // is dropped with the old group object. Same render closes the sheet (16.3).
    const group: ActiveGroup = {
      id: ++groupSeq,
      key: offer.key.slice(),
      nameBytes: offer.nameBytes.slice(),
      name: groupNameText(offer.nameBytes),
      cryptoKey,
      words, // the words the Key_Offer_Sheet showed (Requirement 6.5)
      locked: true,
      persisted: false,
    };
    const replaced = state.group !== null;
    update({
      group,
      offers: reduceOffers(state.offers, { type: "join-done" }).state,
      offerWords: null,
    });
    effects.sheetClose();
    joining = false; // no offer is left, so a second tap finds nothing to join

    systemSlip("joined", group.name);
    try {
      effects.vibrate([...JOIN_PATTERN]);
    } catch {
      // Requirement 16.4: the join completes even when the haptic throws.
    }

    await persistNew(group, replaced, () => ({}), endOp);
  }

  function ignoreOffer(): void {
    const o = state.offers;
    if (o.pending === null && !o.ignoredNote) return;
    clearOffer("ignore"); // Requirement 6.3: no slip, no store call
  }

  function powerOff(): void {
    const o = state.offers;
    if (o.pending === null && !o.ignoredNote) return;
    clearOffer("power-off");
    effects.sheetCloseIf("key-offer"); // Requirement 5.8
  }

  // --- mode --------------------------------------------------------------

  async function runSetMode(locked: boolean): Promise<void> {
    const g = state.group;
    // Requirement 11.14: disabled while loading, writing or sending (the guard of the table;
    // a Key_Screech in flight counts as sending).
    if (
      g === null ||
      state.load !== "done" ||
      state.switchPending ||
      state.txBusy ||
      state.share.screech === "playing" ||
      firstSave === g.id
    ) {
      return;
    }
    if (g.locked === locked) {
      if (state.modeError) update({ modeError: false });
      return;
    }
    if (!g.persisted) {
      // Requirement 14.14: held in memory only, so the switch moves without a write.
      update({ modeError: false, group: { ...g, locked } });
      return;
    }

    // Requirement 14.15: same key and name bytes, new position; the hint is not touched.
    // Requirement 14.20: a reconcile waits until this write has settled.
    const endOp = beginOp();
    try {
      update({ modeError: false, switchPending: true });
      const record: GroupRecord = { ...recordOf(g), locked };
      const saved = await inLane((st) => st.save(record));
      const current = state.group;
      if (current === null || current.id !== g.id) {
        update({ switchPending: false }); // the group changed meanwhile: nothing to apply
        return;
      }
      // Requirement 11.13 on success; 14.14 on failure or timeout: old position, failure
      // text until the next activation, no slip.
      update(
        saved
          ? { switchPending: false, group: { ...current, locked } }
          : { switchPending: false, modeError: true },
      );
    } finally {
      endOp();
    }
  }

  // --- share -------------------------------------------------------------

  async function runPlayScreech(ctx: ScreechContext): Promise<void> {
    const g = state.group;
    // Requirements 4.5, 4.6: disabled cases call no send and change nothing.
    if (
      g === null ||
      !ctx.power ||
      ctx.inFlight ||
      ctx.fault ||
      ctx.channel === "call" ||
      state.txBusy ||
      state.share.screech === "playing"
    ) {
      return;
    }

    // Requirement 4.4: a new message ID on every tap; an earlier wire is never resent.
    const built = buildKeyScreech(g.key, g.nameBytes, deps.rng);
    if (!built.ok) {
      // Requirement 3.12: no transmission, group unchanged.
      update({ share: screechShare("error", "failed") });
      return;
    }

    // The tap clears an earlier reason (Requirement 4.8).
    update({ share: screechShare("playing", null) });
    let result: "ok" | "busy" | "failed";
    try {
      result = await effects.send(built.value); // exactly once (Requirement 4.3)
    } catch {
      result = "failed";
    }
    // Requirements 4.8, 4.9, 4.11: a reason on error, no slip, no retry.
    update({
      share:
        result === "ok"
          ? screechShare("idle", null)
          : screechShare("error", result),
    });
  }

  function screechShare(
    screech: GroupView["share"]["screech"],
    reason: ScreechErrorKey | null,
  ): GroupView["share"] {
    return { ...state.share, screech, screechError: reason };
  }

  // --- leave -------------------------------------------------------------

  function askLeave(): void {
    const leave = state.share.leave;
    if (state.group === null || leave === "confirm" || leave === "deleting") {
      return;
    }
    update({ share: { ...state.share, leave: "confirm" } });
  }

  function stayInGroup(): void {
    const leave = state.share.leave;
    if (leave !== "confirm" && leave !== "failed") return;
    // Requirement 13.8: group, record and hint unchanged, no slip.
    update({ share: { ...state.share, leave: "idle" } });
    effects.sheetClose();
  }

  async function runLeave(): Promise<void> {
    const g = state.group;
    const leave = state.share.leave;
    // Requirement 13.10: one Leave_Confirm starts at most one delete.
    if (g === null || (leave !== "confirm" && leave !== "failed")) return;

    // Requirement 14.20: a reconcile waits until this delete has settled.
    const endOp = beginOp();
    try {
      await leaveGroup(g);
    } finally {
      endOp();
    }
  }

  async function leaveGroup(g: ActiveGroup): Promise<void> {
    update({ share: { ...state.share, leave: "deleting" } });
    const removed = await inLane((st) => st.remove()); // delete before forget (13.3)

    if (!removed) {
      // Requirement 13.6: everything stays; the sheet offers the confirm again. No retry.
      update({ share: { ...state.share, leave: "failed" } });
      return;
    }
    if (!isCurrent(g.id)) {
      // Another group replaced this one while the delete ran; it is not the one left.
      update({ share: { ...state.share, leave: "idle" } });
      return;
    }

    // Requirement 13.3, in order: drop the key and CryptoKey (no group, Send_Mode Open),
    // clear the hint, print `left`, close the sheet. The view goes out once, after the
    // close, so the bar and the sheet change in the same render (Requirement 13.7).
    state = {
      ...state,
      group: null,
      switchPending: false,
      modeError: false,
      share: { ...state.share, leave: "idle" },
    };
    effects.hintSet(null);
    systemSlip("left", g.name);
    effects.sheetClose();
    emit();
  }

  // --- send path ---------------------------------------------------------

  function setTxBusy(busy: boolean): void {
    if (state.txBusy !== busy) update({ txBusy: busy });
  }

  function active(): ActiveGroupRef | null {
    const g = state.group;
    return g === null
      ? null
      : {
          key: g.cryptoKey,
          name: g.name,
          nameBytes: g.nameBytes.slice(),
          locked: g.locked,
        };
  }

  return {
    start() {
      started ??= track(runStart());
      return started;
    },
    create: (typedName, confirmed) => track(runCreate(typedName, confirmed)),
    cancelCreate,
    hearOffer,
    join: () => track(runJoin()),
    ignoreOffer,
    powerOff,
    setMode: (locked) => track(runSetMode(locked)),
    playScreech: (ctx) => track(runPlayScreech(ctx)),
    askLeave,
    stayInGroup,
    leave: () => track(runLeave()),
    setTxBusy,
    active,
    settled,
  };
}

function noop(): void {}
