/**
 * Key_Store port, its time limit and record validation (crypto design, "Ports").
 * Pure: no DOM, no IndexedDB, no Preact. `src/ui/key-store.ts` implements the port.
 */

import { GROUP_KEY_LEN, validGroupNameBytes } from "../../protocol/index";
import type { Timer } from "./persist";

export type { Timer } from "./persist";

/** What the Key_Store holds. No CryptoKey, no check words (Requirement 14.1). */
export interface GroupRecord {
  readonly key: Uint8Array; // GROUP_KEY_LEN bytes
  readonly nameBytes: Uint8Array; // Valid_Group_Name
  readonly locked: boolean; // Mode_Switch position
}

export type StoreLoad =
  | { readonly kind: "record"; readonly record: GroupRecord }
  | { readonly kind: "none" } // nothing stored, or a corrupt record that was removed
  | { readonly kind: "failed" }; // open failed, request failed, or time limit

export type PersistAnswer = "granted" | "declined" | "unavailable";

export interface KeyStorePort {
  load(): Promise<StoreLoad>;
  /** Replaces the single record in one transaction. true = stored. */
  save(record: GroupRecord): Promise<boolean>;
  /** true = no record exists afterwards. */
  remove(): Promise<boolean>;
  /** navigator.storage.persist(), once per successful create or join save. Never rejects. */
  askPersist(): Promise<PersistAnswer>;
}

/** A record call that settled after its time limit. */
export interface LateResult {
  readonly token: number; // per-call token from the guard
  readonly op: "load" | "save" | "remove"; // a Mode_Switch write is a "save"
}

/** The guarded port. `load` takes its origin so a reconcile's own late load starts nothing. */
export interface GuardedKeyStore {
  load(origin?: "normal" | "reconcile"): Promise<StoreLoad>;
  save(record: GroupRecord): Promise<boolean>;
  remove(): Promise<boolean>;
  askPersist(): Promise<PersistAnswer>;
}

/** Key_Store_Time_Limit (Requirement 14.12). */
export const KEY_STORE_TIME_LIMIT_MS = 2000;

const LOAD_FAILED: StoreLoad = { kind: "failed" };
const LOAD_NONE: StoreLoad = { kind: "none" };

/** Pure. Null for any record that fails Requirement 14.9; `locked` missing or not boolean loads as true. */
export function validateRecord(raw: unknown): GroupRecord | null {
  try {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return null;
    }
    const r = raw as { key?: unknown; nameBytes?: unknown; locked?: unknown };
    const key = r.key;
    const nameBytes = r.nameBytes;
    if (!(key instanceof Uint8Array) || key.length !== GROUP_KEY_LEN) {
      return null;
    }
    if (!(nameBytes instanceof Uint8Array) || !validGroupNameBytes(nameBytes)) {
      return null;
    }
    const locked = typeof r.locked === "boolean" ? r.locked : true;
    // Fresh copies: the result holds exactly key, nameBytes and locked.
    return {
      key: new Uint8Array(key),
      nameBytes: new Uint8Array(nameBytes),
      locked,
    };
  } catch {
    return null;
  }
}

/** Maps whatever a port's load resolved to onto a StoreLoad; anything malformed is failed. */
function normalizeLoad(v: unknown): StoreLoad {
  if (typeof v !== "object" || v === null) return LOAD_FAILED;
  const kind = (v as { kind?: unknown }).kind;
  if (kind === "none") return LOAD_NONE;
  if (kind === "record") {
    const record = validateRecord((v as { record?: unknown }).record);
    return record === null ? LOAD_FAILED : { kind: "record", record };
  }
  return LOAD_FAILED;
}

function normalizeBool(v: unknown): boolean {
  return v === true;
}

function normalizePersist(v: unknown): PersistAnswer {
  return v === "granted" || v === "declined" ? v : "unavailable";
}

/**
 * Applies the time limit. A record call that settles after it calls `onLate` once;
 * its value is never applied. Never throws and never rejects.
 */
export function guardKeyStore(
  port: KeyStorePort,
  timer: Timer,
  onLate: (late: LateResult) => void,
  limitMs: number = KEY_STORE_TIME_LIMIT_MS,
): GuardedKeyStore {
  let seq = 0;

  function reportLate(late: LateResult): void {
    try {
      onLate(late);
    } catch {
      // The guard never throws; a failing handler changes nothing here.
    }
  }

  /**
   * Races one port call against the timer. `late` is the event raised when the call
   * settles after a timeout, or null when a late settle raises nothing.
   */
  function race<T>(
    start: () => Promise<unknown>,
    normalize: (v: unknown) => T,
    failed: T,
    late: LateResult["op"] | null,
  ): Promise<T> {
    const token = ++seq;
    let state: "pending" | "done" | "timed-out" = "pending";
    return new Promise<T>((resolve) => {
      let handle: unknown = null;
      const settle = (value: T): void => {
        if (state === "pending") {
          state = "done";
          if (handle !== null) timer.clear(handle);
          resolve(value);
          return;
        }
        if (state === "timed-out") {
          state = "done"; // exactly once per call
          if (late !== null) reportLate({ token, op: late });
        }
      };
      try {
        handle = timer.set(() => {
          if (state !== "pending") return;
          state = "timed-out";
          resolve(failed);
        }, limitMs);
      } catch {
        // No limit can be applied: fail now and leave the port alone.
        state = "done";
        resolve(failed);
        return;
      }
      let call: Promise<unknown>;
      try {
        call = Promise.resolve(start());
      } catch {
        settle(failed);
        return;
      }
      call.then(
        (v) => settle(normalize(v)),
        () => settle(failed),
      );
    });
  }

  return {
    load(origin = "normal") {
      return race(
        () => port.load(),
        normalizeLoad,
        LOAD_FAILED,
        origin === "reconcile" ? null : "load",
      );
    },
    save(record) {
      return race(() => port.save(record), normalizeBool, false, "save");
    },
    remove() {
      return race(() => port.remove(), normalizeBool, false, "remove");
    },
    askPersist() {
      return race(
        () => port.askPersist(),
        normalizePersist,
        "unavailable" as PersistAnswer,
        null,
      );
    },
  };
}
