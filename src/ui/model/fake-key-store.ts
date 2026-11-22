/**
 * FakeKeyStore: an in-memory KeyStorePort with scripted outcomes (crypto design, "Seams").
 * Test support only. App code must not import this file; `src/ui/key-store.ts` is the real port.
 */

import type {
  GroupRecord,
  KeyStorePort,
  PersistAnswer,
  StoreLoad,
} from "./key-store-port";

/**
 * Outcome of one record call.
 * - `ok`: applies at once and resolves with the success value.
 * - `fail`: changes nothing and resolves with the failure value (`failed` or `false`).
 * - `hang`: never settles.
 * - `late-commit`: pending until `finishLate(id)`, which applies the write or delete, then
 *   resolves with the success value.
 * - `late-no-commit`: pending until `finishLate(id)`, which changes nothing and resolves
 *   with the failure value.
 */
export type FakeOutcome =
  | "ok"
  | "fail"
  | "hang"
  | "late-commit"
  | "late-no-commit";

/** `hang` never settles; the others are the answer `askPersist` resolves with. */
export type FakePersistOutcome = PersistAnswer | "hang";

export type FakeRecordOp = "load" | "save" | "remove";
export type FakeOp = FakeRecordOp | "askPersist";

export interface FakeKeyStoreOptions {
  /** Record held at the start. Default none. */
  readonly record?: GroupRecord | null;
  /** Outcomes per op, used in order. When a script runs out, calls are `ok`. */
  readonly load?: readonly FakeOutcome[];
  readonly save?: readonly FakeOutcome[];
  readonly remove?: readonly FakeOutcome[];
  /** Answers in order. When the script runs out, the answer is `granted`. */
  readonly askPersist?: readonly FakePersistOutcome[];
}

export interface FakeLogEntry {
  /** Call id; `finishLate` takes it. */
  readonly id: number;
  readonly op: FakeOp;
  readonly phase: "start" | "end";
  readonly outcome: FakeOutcome | FakePersistOutcome;
  /** For a `save` start: a copy of the record it was asked to write. */
  readonly record?: GroupRecord;
}

export interface LateCall {
  readonly id: number;
  readonly op: FakeRecordOp;
  readonly outcome: "late-commit" | "late-no-commit";
}

export interface FakeKeyStoreControls {
  /** A copy of the record held now, or null. */
  record(): GroupRecord | null;
  /** Replaces the held record without a call or a log entry. */
  setRecord(record: GroupRecord | null): void;
  /** Appends outcomes to the script of one op. */
  script(op: FakeRecordOp, ...outcomes: FakeOutcome[]): void;
  scriptPersist(...answers: FakePersistOutcome[]): void;
  /** `late-*` calls that have not been finished, oldest first. */
  pendingLate(): readonly LateCall[];
  /** Finishes one pending `late-*` call. False when `id` is not pending. */
  finishLate(id: number): boolean;
  /** Start and end of every call, in order. A `hang` call has no end. */
  readonly log: readonly FakeLogEntry[];
}

export type FakeKeyStore = KeyStorePort & FakeKeyStoreControls;

function copyRecord(r: GroupRecord): GroupRecord {
  return {
    key: new Uint8Array(r.key),
    nameBytes: new Uint8Array(r.nameBytes),
    locked: r.locked,
  };
}

interface Pending extends LateCall {
  readonly commit: () => void;
  readonly succeed: () => void;
  readonly fail: () => void;
}

export function createFakeKeyStore(
  opts: FakeKeyStoreOptions = {},
): FakeKeyStore {
  let held: GroupRecord | null = opts.record ? copyRecord(opts.record) : null;
  const scripts: Record<FakeRecordOp, FakeOutcome[]> = {
    load: [...(opts.load ?? [])],
    save: [...(opts.save ?? [])],
    remove: [...(opts.remove ?? [])],
  };
  const persistScript: FakePersistOutcome[] = [...(opts.askPersist ?? [])];
  const log: FakeLogEntry[] = [];
  const pending: Pending[] = [];
  let seq = 0;

  function loadValue(): StoreLoad {
    return held === null
      ? { kind: "none" }
      : { kind: "record", record: copyRecord(held) };
  }

  /**
   * Runs one record call. `apply` makes the change of a success and returns its value;
   * `failure` is the value of a failed call.
   */
  function call<T>(
    op: FakeRecordOp,
    apply: () => T,
    failure: T,
    record?: GroupRecord,
  ): Promise<T> {
    const id = ++seq;
    const outcome = scripts[op].shift() ?? "ok";
    log.push(
      record === undefined
        ? { id, op, phase: "start", outcome }
        : { id, op, phase: "start", outcome, record: copyRecord(record) },
    );
    const end = (): void => {
      log.push({ id, op, phase: "end", outcome });
    };
    return new Promise<T>((resolve) => {
      switch (outcome) {
        case "ok": {
          const value = apply();
          end();
          resolve(value);
          return;
        }
        case "fail":
          end();
          resolve(failure);
          return;
        case "hang":
          return;
        case "late-commit":
        case "late-no-commit": {
          let value = failure;
          pending.push({
            id,
            op,
            outcome,
            commit: () => {
              value = apply();
            },
            succeed: () => {
              end();
              resolve(value);
            },
            fail: () => {
              end();
              resolve(failure);
            },
          });
          return;
        }
      }
    });
  }

  return {
    load() {
      return call<StoreLoad>("load", loadValue, { kind: "failed" });
    },
    save(record) {
      const toWrite = copyRecord(record);
      return call(
        "save",
        () => {
          held = copyRecord(toWrite);
          return true;
        },
        false,
        toWrite,
      );
    },
    remove() {
      return call(
        "remove",
        () => {
          held = null;
          return true;
        },
        false,
      );
    },
    askPersist() {
      const id = ++seq;
      const outcome = persistScript.shift() ?? "granted";
      log.push({ id, op: "askPersist", phase: "start", outcome });
      if (outcome === "hang") {
        return new Promise<PersistAnswer>(() => {});
      }
      log.push({ id, op: "askPersist", phase: "end", outcome });
      return Promise.resolve(outcome);
    },
    record() {
      return held === null ? null : copyRecord(held);
    },
    setRecord(record) {
      held = record === null ? null : copyRecord(record);
    },
    script(op, ...outcomes) {
      scripts[op].push(...outcomes);
    },
    scriptPersist(...answers) {
      persistScript.push(...answers);
    },
    pendingLate() {
      return pending.map(({ id, op, outcome }) => ({ id, op, outcome }));
    },
    finishLate(id) {
      const i = pending.findIndex((p) => p.id === id);
      const p = pending[i];
      if (p === undefined) return false;
      pending.splice(i, 1);
      if (p.outcome === "late-commit") {
        // The record changes first, then the call settles.
        p.commit();
        p.succeed();
      } else {
        p.fail();
      }
      return true;
    },
    log,
  };
}
