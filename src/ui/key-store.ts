/**
 * Key_Store: the IndexedDB glue behind `KeyStorePort` (crypto design, "Key_Store").
 * This is the only non-test file under src/ that names the IndexedDB global
 * (Requirement 19.9).
 *
 * Schema: database `dialtone.v1` at version 1 (the version is the schema version),
 * object store `group` with no key path and no indexes, one record under the key
 * `"active"` holding `{ key, nameBytes, locked }` and nothing else (Requirement 14.1).
 *
 * Every call opens the database, runs its transaction, closes the connection and
 * resolves with a result value. Nothing here throws, rejects or logs (Requirement
 * 14.10). The time limit lives in `guardKeyStore`, not here.
 */

import {
  type GroupRecord,
  type KeyStorePort,
  type PersistAnswer,
  type StoreLoad,
  validateRecord,
} from "./model/key-store-port";

export const KEY_STORE_DB_NAME = "dialtone.v1";
export const KEY_STORE_DB_VERSION = 1;
export const KEY_STORE_OBJECT_STORE = "group";
export const KEY_STORE_RECORD_KEY = "active";

export interface KeyStoreEnv {
  /** Default: the global IndexedDB factory, null when absent. */
  readonly idb: IDBFactory | null;
  /** Default: `navigator.storage.persist`, bound; null means absent. */
  readonly persist?: (() => Promise<boolean>) | null;
}

const LOAD_FAILED: StoreLoad = { kind: "failed" };
const LOAD_NONE: StoreLoad = { kind: "none" };

type TxResult = { readonly ok: true; readonly value: unknown } | null;

function defaultIdb(): IDBFactory | null {
  try {
    // Reading the global can throw (a SecurityError in some private modes).
    return (globalThis as { indexedDB?: IDBFactory | null }).indexedDB ?? null;
  } catch {
    return null;
  }
}

function defaultPersist(): (() => Promise<boolean>) | null {
  try {
    const nav = (globalThis as { navigator?: { storage?: StorageManager } })
      .navigator;
    const storage = nav?.storage;
    const persist = storage?.persist;
    if (storage === undefined || typeof persist !== "function") return null;
    return () => persist.call(storage);
  } catch {
    return null;
  }
}

function closeQuietly(db: IDBDatabase | null): void {
  if (db === null) return;
  try {
    db.close();
  } catch {
    // Already closed or unusable: nothing more to release.
  }
}

/** Opens `dialtone.v1` at version 1. Resolves null on error, block or a throw. */
function openDb(idb: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (db: IDBDatabase | null): void => {
      if (done) {
        // A success after a block or an error: release the late connection.
        closeQuietly(db);
        return;
      }
      done = true;
      resolve(db);
    };
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(KEY_STORE_DB_NAME, KEY_STORE_DB_VERSION);
    } catch {
      finish(null);
      return;
    }
    try {
      req.onupgradeneeded = () => {
        // Version 1 is the first layout, so an upgrade always starts from an
        // empty database. A later layout migrates here at version 2.
        try {
          req.result.createObjectStore(KEY_STORE_OBJECT_STORE);
        } catch {
          try {
            req.transaction?.abort(); // the open then fails through onerror
          } catch {
            // Nothing to abort.
          }
        }
      };
      req.onsuccess = () => {
        let db: IDBDatabase;
        try {
          db = req.result;
        } catch {
          finish(null);
          return;
        }
        try {
          // Never hold up another tab's upgrade.
          db.onversionchange = () => closeQuietly(db);
        } catch {
          // Optional courtesy only.
        }
        finish(db);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

/**
 * Runs one transaction with one request on the `group` store. Resolves on the
 * transaction's `complete` event with the request's result, so a write is
 * committed when this resolves; null on error, abort or a throw.
 */
function runTx(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest,
): Promise<TxResult> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: TxResult): void => {
      if (done) return;
      done = true;
      resolve(r);
    };
    let tx: IDBTransaction | null = null;
    try {
      tx = db.transaction(KEY_STORE_OBJECT_STORE, mode);
      let value: unknown;
      tx.oncomplete = () => finish({ ok: true, value });
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      const req = act(tx.objectStore(KEY_STORE_OBJECT_STORE));
      req.onsuccess = () => {
        try {
          value = req.result;
        } catch {
          value = undefined;
        }
      };
    } catch {
      try {
        tx?.abort(); // a request that threw must not leave a half-done write
      } catch {
        // Already finished or never started.
      }
      finish(null);
    }
  });
}

export function createKeyStore(env?: KeyStoreEnv): KeyStorePort {
  const idb = env === undefined ? defaultIdb() : env.idb;

  /** Opens, uses and closes one connection. Any failure resolves as `failed`. */
  async function withDb<T>(
    failed: T,
    use: (db: IDBDatabase) => Promise<T>,
  ): Promise<T> {
    if (idb === null || idb === undefined) return failed;
    let db: IDBDatabase | null = null;
    try {
      db = await openDb(idb);
      if (db === null) return failed;
      return await use(db);
    } catch {
      return failed;
    } finally {
      closeQuietly(db);
    }
  }

  return {
    load() {
      return withDb(LOAD_FAILED, async (db) => {
        const read = await runTx(db, "readonly", (s) =>
          s.get(KEY_STORE_RECORD_KEY),
        );
        if (read === null) return LOAD_FAILED;
        if (read.value === undefined) return LOAD_NONE;
        const record = validateRecord(read.value);
        if (record !== null) return { kind: "record", record };
        // Corrupt (Requirement 14.9): delete it, best effort, and report none.
        await runTx(db, "readwrite", (s) => s.delete(KEY_STORE_RECORD_KEY));
        return LOAD_NONE;
      });
    },

    save(record: GroupRecord) {
      // Fresh copies of exactly the three fields: a view over a larger buffer
      // would otherwise store the whole buffer. An invalid record is not stored.
      const clean = validateRecord(record);
      if (clean === null) return Promise.resolve(false);
      const value = {
        key: clean.key,
        nameBytes: clean.nameBytes,
        locked: clean.locked,
      };
      // One put on the fixed key replaces the single record atomically (14.13).
      return withDb(false, async (db) => {
        const put = await runTx(db, "readwrite", (s) =>
          s.put(value, KEY_STORE_RECORD_KEY),
        );
        return put !== null;
      });
    },

    remove() {
      // Deleting a missing record also succeeds: no record exists afterwards.
      return withDb(false, async (db) => {
        const del = await runTx(db, "readwrite", (s) =>
          s.delete(KEY_STORE_RECORD_KEY),
        );
        return del !== null;
      });
    },

    async askPersist(): Promise<PersistAnswer> {
      try {
        const persist =
          env?.persist === undefined ? defaultPersist() : env.persist;
        if (persist === null) return "unavailable";
        const answer: unknown = await persist();
        if (answer === true) return "granted";
        if (answer === false) return "declined";
        return "unavailable";
      } catch {
        return "unavailable";
      }
    },
  };
}
