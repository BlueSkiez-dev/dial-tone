/**
 * Key_Store over a hand-written IndexedDB fake (crypto task 5.2).
 * Requirements 14.8, 14.9, 14.10, 14.13.
 *
 * The fake records every call (open, transaction mode and stores, request
 * arguments, close) and lets a test script failures. Events fire on later
 * macrotasks, request first and transaction `complete` after, as the real API
 * does. A write is staged in the transaction and committed only at `complete`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createKeyStore,
  KEY_STORE_DB_NAME,
  KEY_STORE_DB_VERSION,
  KEY_STORE_OBJECT_STORE,
  KEY_STORE_RECORD_KEY,
} from "./key-store";
import type { GroupRecord } from "./model/key-store-port";

// ---------------------------------------------------------------------------
// The fake

type Handler = ((ev: unknown) => void) | null;

/** What happens to the n-th transaction the fake hands out. */
type TxOutcome =
  | "complete" // request succeeds, then `complete`
  | "tx-error" // request succeeds, then the transaction errors and aborts
  | "abort" // request succeeds, then the transaction aborts
  | "request-error" // request errors, then the transaction errors and aborts
  | "throw" // the store method throws synchronously
  | "hold"; // request succeeds, the test decides when the transaction ends

interface FakeOptions {
  /** A database `dialtone.v1` with store `group` already exists. */
  exists?: boolean;
  /** Stored under `"active"` before the test (implies `exists`). */
  seed?: unknown;
  openThrows?: boolean;
  open?: "success" | "error" | "blocked";
  /** After an `error` or `blocked`, a success still arrives later. */
  lateSuccess?: boolean;
  createStoreThrows?: boolean;
  transactionThrows?: boolean;
  tx?: TxOutcome[];
}

interface RequestLog {
  readonly op: "get" | "put" | "delete";
  readonly key: unknown;
  readonly value?: unknown; // the reference passed to put
  succeeded: boolean;
}

interface TxLog {
  readonly storeNames: string[];
  readonly mode: string;
  readonly objectStores: string[];
  readonly requests: RequestLog[];
  abortCalls: number;
}

const later = (fn: () => void): void => {
  setTimeout(fn, 0);
};

class FakeRequest {
  result: unknown = undefined;
  error: unknown = null;
  transaction: { abort(): void } | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onblocked: Handler = null;
  onupgradeneeded: Handler = null;
}

class FakeTx {
  oncomplete: Handler = null;
  onerror: Handler = null;
  onabort: Handler = null;
  finished = false;
  private staged: RequestLog[] = [];
  readonly factory: FakeFactory;
  private readonly log: TxLog;
  private readonly outcome: TxOutcome;

  constructor(factory: FakeFactory, log: TxLog, outcome: TxOutcome) {
    this.factory = factory;
    this.log = log;
    this.outcome = outcome;
  }

  objectStore(name: string): FakeStore {
    this.log.objectStores.push(name);
    if (!this.factory.stores.has(name)) throw new Error("NotFoundError");
    return new FakeStore(this);
  }

  request(call: RequestLog, apply: () => unknown): FakeRequest {
    this.log.requests.push(call);
    if (this.outcome === "throw") throw new Error("DataError");
    const req = new FakeRequest();
    later(() => {
      if (this.finished) return;
      if (this.outcome === "request-error") {
        req.error = new Error("request failed");
        req.onerror?.({ target: req });
        this.fail(true);
        return;
      }
      req.result = apply();
      if (call.op !== "get") this.staged.push(call);
      call.succeeded = true;
      req.onsuccess?.({ target: req });
      if (this.outcome === "complete") later(() => this.commit());
      else if (this.outcome === "tx-error") later(() => this.fail(true));
      else if (this.outcome === "abort") later(() => this.fail(false));
      else this.factory.held.push(this);
    });
    return req;
  }

  /** Commits the staged writes and fires `complete`. */
  commit(): void {
    if (this.finished) return;
    this.finished = true;
    for (const w of this.staged) {
      if (w.op === "put") {
        // IndexedDB stores a structured clone taken at put time.
        this.factory.data.set(String(w.key), structuredClone(w.value));
      } else {
        this.factory.data.delete(String(w.key));
      }
    }
    this.staged = [];
    this.oncomplete?.({ target: this });
  }

  /** Drops the staged writes; fires `error` (if asked) then `abort`. */
  fail(withError: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.staged = [];
    if (withError) this.onerror?.({ target: this });
    this.onabort?.({ target: this });
  }

  abort(): void {
    this.log.abortCalls += 1;
    later(() => this.fail(false));
  }
}

class FakeStore {
  private readonly tx: FakeTx;
  constructor(tx: FakeTx) {
    this.tx = tx;
  }
  get(key: unknown): FakeRequest {
    return this.tx.request({ op: "get", key, succeeded: false }, () =>
      structuredClone(this.tx.factory.data.get(String(key))),
    );
  }
  put(value: unknown, key: unknown): FakeRequest {
    return this.tx.request(
      { op: "put", key, value, succeeded: false },
      () => key,
    );
  }
  delete(key: unknown): FakeRequest {
    return this.tx.request(
      { op: "delete", key, succeeded: false },
      () => undefined,
    );
  }
}

class FakeDb {
  closeCalls = 0;
  onversionchange: Handler = null;
  private readonly factory: FakeFactory;
  constructor(factory: FakeFactory) {
    this.factory = factory;
  }
  get closed(): boolean {
    return this.closeCalls > 0;
  }
  createObjectStore(name: string): object {
    this.factory.created.push(name);
    if (this.factory.opts.createStoreThrows) throw new Error("ConstraintError");
    this.factory.stores.add(name);
    return {};
  }
  transaction(names: string | string[], mode?: string): FakeTx {
    if (this.closed) throw new Error("InvalidStateError");
    const log: TxLog = {
      storeNames: typeof names === "string" ? [names] : [...names],
      mode: mode ?? "readonly",
      objectStores: [],
      requests: [],
      abortCalls: 0,
    };
    const index = this.factory.txs.length;
    this.factory.txs.push(log);
    if (this.factory.opts.transactionThrows) throw new Error("NotFoundError");
    const outcome = this.factory.opts.tx?.[index] ?? "complete";
    return new FakeTx(this.factory, log, outcome);
  }
  close(): void {
    this.closeCalls += 1;
  }
}

class FakeFactory {
  readonly opts: FakeOptions;
  readonly opens: { name: string; version: number | undefined }[] = [];
  readonly txs: TxLog[] = [];
  readonly connections: FakeDb[] = [];
  readonly held: FakeTx[] = [];
  readonly created: string[] = [];
  readonly stores = new Set<string>();
  readonly data = new Map<string, unknown>();
  exists: boolean;

  constructor(opts: FakeOptions = {}) {
    this.opts = opts;
    this.exists = opts.exists === true || "seed" in opts;
    if (this.exists) this.stores.add(KEY_STORE_OBJECT_STORE);
    if ("seed" in opts) this.data.set(KEY_STORE_RECORD_KEY, opts.seed);
  }

  open(name: string, version?: number): FakeRequest {
    this.opens.push({ name, version });
    if (this.opts.openThrows) throw new TypeError("open failed");
    const req = new FakeRequest();
    later(() => {
      const outcome = this.opts.open ?? "success";
      if (outcome === "error") {
        req.error = new Error("UnknownError");
        req.onerror?.({ target: req });
      } else if (outcome === "blocked") {
        req.onblocked?.({ target: req });
      } else {
        this.succeed(req);
        return;
      }
      if (this.opts.lateSuccess) later(() => this.succeed(req));
    });
    return req;
  }

  private succeed(req: FakeRequest): void {
    const db = new FakeDb(this);
    this.connections.push(db);
    req.result = db;
    if (!this.exists) {
      let aborted = false;
      req.transaction = {
        abort: () => {
          aborted = true;
        },
      };
      req.onupgradeneeded?.({ target: req, oldVersion: 0, newVersion: 1 });
      req.transaction = null;
      if (aborted) {
        // A failed upgrade rolls back and the open fails.
        this.stores.clear();
        db.close();
        req.result = undefined;
        req.error = new Error("AbortError");
        req.onerror?.({ target: req });
        return;
      }
      this.exists = true;
    }
    req.onsuccess?.({ target: req });
  }

  /** Every connection handed out has been closed. */
  allClosed(): boolean {
    return this.connections.every((c) => c.closed);
  }
}

// ---------------------------------------------------------------------------
// Helpers

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function ticks(n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) await tick();
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !cond(); i += 1) await tick();
  expect(cond()).toBe(true);
}

function storeOf(fake: FakeFactory) {
  return createKeyStore({ idb: fake as unknown as IDBFactory, persist: null });
}

const enc = new TextEncoder();

function record(seed = 1, name = "Shelter 4", locked = true): GroupRecord {
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) key[i] = (seed + i) & 0xff;
  return { key, nameBytes: enc.encode(name), locked };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// save

describe("save", () => {
  it("creates the store on first open and puts one record in one readwrite transaction", async () => {
    const fake = new FakeFactory();
    const rec = record();
    expect(await storeOf(fake).save(rec)).toBe(true);

    expect(fake.opens).toEqual([
      { name: KEY_STORE_DB_NAME, version: KEY_STORE_DB_VERSION },
    ]);
    expect(KEY_STORE_DB_NAME).toBe("dialtone.v1");
    expect(KEY_STORE_DB_VERSION).toBe(1);
    expect(fake.created).toEqual(["group"]);
    expect(fake.txs).toHaveLength(1);
    const tx = fake.txs[0];
    expect(tx?.storeNames).toEqual(["group"]);
    expect(tx?.mode).toBe("readwrite");
    expect(tx?.requests.map((r) => [r.op, r.key])).toEqual([["put", "active"]]);
    const put = tx?.requests[0]?.value as Record<string, unknown>;
    expect(Object.keys(put).sort()).toEqual(["key", "locked", "nameBytes"]);
    expect(fake.data.get("active")).toEqual({
      key: rec.key,
      nameBytes: rec.nameBytes,
      locked: true,
    });
    expect(fake.allClosed()).toBe(true);
  });

  it("replaces an existing record with one put and no delete (14.13)", async () => {
    const old = record(50, "Old group", false);
    const fake = new FakeFactory({ seed: { ...old } });
    const next = record(7, "New group", true);
    expect(await storeOf(fake).save(next)).toBe(true);

    expect(fake.created).toEqual([]); // no upgrade on an existing database
    expect(fake.txs).toHaveLength(1);
    expect(fake.txs[0]?.requests.map((r) => r.op)).toEqual(["put"]);
    expect([...fake.data.keys()]).toEqual(["active"]);
    expect(fake.data.get("active")).toEqual({
      key: next.key,
      nameBytes: next.nameBytes,
      locked: true,
    });
    expect(fake.allClosed()).toBe(true);
  });

  it("puts fresh copies: later changes to the caller's arrays change nothing", async () => {
    const fake = new FakeFactory({ exists: true });
    // Views over larger buffers, so a non-copy would carry the whole buffer.
    const keyBuf = new Uint8Array(40).fill(9);
    const nameBuf = enc.encode("xxShelter 4yy");
    const rec: GroupRecord = {
      key: keyBuf.subarray(4, 20),
      nameBytes: nameBuf.subarray(2, 11),
      locked: false,
    };
    const pending = storeOf(fake).save(rec);
    keyBuf.fill(0xee); // mutate before the put has even run
    nameBuf.fill(0x41);
    expect(await pending).toBe(true);
    keyBuf.fill(0x11);

    const put = fake.txs[0]?.requests[0]?.value as GroupRecord;
    expect(put.key).not.toBe(rec.key);
    expect(put.nameBytes).not.toBe(rec.nameBytes);
    expect(put.key.buffer.byteLength).toBe(16);
    expect(put.nameBytes.buffer.byteLength).toBe(9);
    expect([...put.key]).toEqual(new Array(16).fill(9));
    expect(new TextDecoder().decode(put.nameBytes)).toBe("Shelter 4");
    expect(put.locked).toBe(false);
    const stored = fake.data.get("active") as GroupRecord;
    expect([...stored.key]).toEqual(new Array(16).fill(9));
  });

  it("does not resolve true before the transaction completes", async () => {
    const fake = new FakeFactory({ exists: true, tx: ["hold"] });
    let settled: boolean | undefined;
    const pending = storeOf(fake)
      .save(record())
      .then((v) => {
        settled = v;
        return v;
      });
    await until(() => fake.held.length === 1);
    await ticks(10);
    expect(fake.txs[0]?.requests[0]?.succeeded).toBe(true); // put succeeded
    expect(settled).toBeUndefined(); // but no `complete` yet
    expect(fake.data.has("active")).toBe(false);

    fake.held[0]?.commit();
    expect(await pending).toBe(true);
    expect(fake.data.has("active")).toBe(true);
    expect(fake.allClosed()).toBe(true);
  });

  it("resolves false when a held put is aborted instead of committed", async () => {
    const fake = new FakeFactory({ exists: true, tx: ["hold"] });
    const pending = storeOf(fake).save(record());
    await until(() => fake.held.length === 1);
    fake.held[0]?.fail(false);
    expect(await pending).toBe(false);
    expect(fake.data.has("active")).toBe(false);
    expect(fake.allClosed()).toBe(true);
  });

  it.each(["tx-error", "abort", "request-error"] as const)(
    "resolves false on %s and keeps the old record",
    async (outcome) => {
      const old = { ...record(50, "Old group") };
      const fake = new FakeFactory({ seed: old, tx: [outcome] });
      expect(await storeOf(fake).save(record(7, "New group"))).toBe(false);
      expect(fake.data.get("active")).toBe(old);
      expect(fake.allClosed()).toBe(true);
    },
  );

  it("resolves false and aborts the transaction when put throws", async () => {
    const fake = new FakeFactory({ exists: true, tx: ["throw"] });
    expect(await storeOf(fake).save(record())).toBe(false);
    expect(fake.txs[0]?.abortCalls).toBe(1);
    expect(fake.data.has("active")).toBe(false);
    expect(fake.allClosed()).toBe(true);
  });

  it("resolves false when db.transaction throws", async () => {
    const fake = new FakeFactory({ exists: true, transactionThrows: true });
    expect(await storeOf(fake).save(record())).toBe(false);
    expect(fake.allClosed()).toBe(true);
  });

  it.each([
    ["a 15-byte key", { ...record(), key: new Uint8Array(15) }],
    ["an empty name", { ...record(), nameBytes: new Uint8Array(0) }],
    [
      "a name with a control byte",
      { ...record(), nameBytes: enc.encode("a\u0000b") },
    ],
    ["a key that is not bytes", { ...record(), key: [1, 2, 3] }],
  ])("refuses %s without opening the database", async (_label, bad) => {
    const fake = new FakeFactory({ exists: true });
    expect(await storeOf(fake).save(bad as unknown as GroupRecord)).toBe(false);
    expect(fake.opens).toEqual([]);
    expect(fake.txs).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// open failures and a missing factory (14.10)

describe("open failures resolve as failed and never throw", () => {
  const cases: [string, FakeOptions][] = [
    ["an open error", { exists: true, open: "error" }],
    ["onblocked", { exists: true, open: "blocked" }],
    ["a throwing open", { exists: true, openThrows: true }],
    ["a failed upgrade", { createStoreThrows: true }],
  ];

  it.each(cases)("%s", async (_label, opts) => {
    const fake = new FakeFactory(opts);
    const ks = storeOf(fake);
    expect(await ks.load()).toEqual({ kind: "failed" });
    expect(await ks.save(record())).toBe(false);
    expect(await ks.remove()).toBe(false);
    expect(fake.opens).toHaveLength(3);
    expect(fake.txs).toEqual([]);
    expect(fake.allClosed()).toBe(true);
  });

  it("a failed upgrade aborts the versionchange transaction and creates no store", async () => {
    const fake = new FakeFactory({ createStoreThrows: true });
    expect(await storeOf(fake).load()).toEqual({ kind: "failed" });
    expect(fake.created).toEqual(["group"]);
    expect(fake.stores.size).toBe(0);
  });

  it.each(["blocked", "error"] as const)(
    "closes a connection that succeeds late after %s",
    async (open) => {
      const fake = new FakeFactory({ exists: true, open, lateSuccess: true });
      expect(await storeOf(fake).load()).toEqual({ kind: "failed" });
      await until(() => fake.connections.length === 1);
      expect(fake.allClosed()).toBe(true);
      expect(fake.txs).toEqual([]);
    },
  );

  it("a missing factory resolves every call as failed", async () => {
    const ks = createKeyStore({ idb: null, persist: null });
    expect(await ks.load()).toEqual({ kind: "failed" });
    expect(await ks.save(record())).toBe(false);
    expect(await ks.remove()).toBe(false);
  });

  it("with no env and no global indexedDB, every call resolves as failed", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const ks = createKeyStore();
    expect(await ks.load()).toEqual({ kind: "failed" });
    expect(await ks.save(record())).toBe(false);
    expect(await ks.remove()).toBe(false);
  });

  it("a connection's versionchange closes it", async () => {
    const fake = new FakeFactory({ exists: true, tx: ["hold"] });
    const pending = storeOf(fake).load();
    await until(() => fake.held.length === 1);
    const db = fake.connections[0];
    expect(db?.closed).toBe(false);
    db?.onversionchange?.({});
    expect(db?.closed).toBe(true);
    fake.held[0]?.commit();
    expect(await pending).toEqual({ kind: "none" });
  });
});

// ---------------------------------------------------------------------------
// load (14.9)

describe("load", () => {
  it("reports none for an empty store with one readonly get", async () => {
    const fake = new FakeFactory({ exists: true });
    expect(await storeOf(fake).load()).toEqual({ kind: "none" });
    expect(fake.txs).toHaveLength(1);
    expect(fake.txs[0]?.mode).toBe("readonly");
    expect(fake.txs[0]?.storeNames).toEqual(["group"]);
    expect(fake.txs[0]?.requests.map((r) => [r.op, r.key])).toEqual([
      ["get", "active"],
    ]);
    expect(fake.allClosed()).toBe(true);
  });

  it("returns a valid record with its locked flag", async () => {
    const rec = record(3, "Shelter 4", false);
    const fake = new FakeFactory({ seed: { ...rec } });
    const got = await storeOf(fake).load();
    expect(got).toEqual({ kind: "record", record: rec });
    expect(fake.txs).toHaveLength(1);
    expect(fake.allClosed()).toBe(true);
  });

  it.each([
    ["missing", {}],
    ["not a boolean", { locked: "no" }],
  ])("loads Locked when locked is %s", async (_label, extra) => {
    const { key, nameBytes } = record();
    const fake = new FakeFactory({ seed: { key, nameBytes, ...extra } });
    const got = await storeOf(fake).load();
    expect(got.kind).toBe("record");
    if (got.kind === "record") expect(got.record.locked).toBe(true);
  });

  const corrupt: [string, unknown][] = [
    ["a 15-byte key", { ...record(), key: new Uint8Array(15) }],
    ["a missing name", { key: record().key, locked: true }],
    ["invalid name bytes", { ...record(), nameBytes: new Uint8Array([0xff]) }],
    ["a string", "garbage"],
    ["null", null],
  ];

  it.each(corrupt)("deletes %s and reports none", async (_label, seed) => {
    const fake = new FakeFactory({ seed });
    expect(await storeOf(fake).load()).toEqual({ kind: "none" });
    expect(fake.txs.map((t) => t.mode)).toEqual(["readonly", "readwrite"]);
    expect(fake.txs[1]?.requests.map((r) => [r.op, r.key])).toEqual([
      ["delete", "active"],
    ]);
    expect(fake.data.has("active")).toBe(false);
    expect(fake.allClosed()).toBe(true);
  });

  it("still reports none when deleting a corrupt record fails", async () => {
    const seed = { ...record(), key: new Uint8Array(3) };
    const fake = new FakeFactory({ seed, tx: ["complete", "tx-error"] });
    expect(await storeOf(fake).load()).toEqual({ kind: "none" });
    expect(fake.txs[1]?.requests[0]?.op).toBe("delete");
    expect(fake.data.get("active")).toBe(seed); // a failed delete changes nothing
    expect(fake.allClosed()).toBe(true);
  });

  it.each(["request-error", "tx-error", "abort", "throw"] as const)(
    "reports failed on %s",
    async (outcome) => {
      const fake = new FakeFactory({ seed: { ...record() }, tx: [outcome] });
      expect(await storeOf(fake).load()).toEqual({ kind: "failed" });
      expect(fake.txs).toHaveLength(1); // no delete after a failed read
      expect(fake.allClosed()).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------
// remove

describe("remove", () => {
  it("deletes the record in one readwrite transaction", async () => {
    const fake = new FakeFactory({ seed: { ...record() } });
    expect(await storeOf(fake).remove()).toBe(true);
    expect(fake.txs).toHaveLength(1);
    expect(fake.txs[0]?.mode).toBe("readwrite");
    expect(fake.txs[0]?.requests.map((r) => [r.op, r.key])).toEqual([
      ["delete", "active"],
    ]);
    expect(fake.data.has("active")).toBe(false);
    expect(fake.allClosed()).toBe(true);
  });

  it("succeeds when no record exists", async () => {
    const fake = new FakeFactory({ exists: true });
    expect(await storeOf(fake).remove()).toBe(true);
    expect(fake.allClosed()).toBe(true);
  });

  it.each(["request-error", "tx-error", "abort", "throw"] as const)(
    "resolves false on %s and keeps the record",
    async (outcome) => {
      const seed = { ...record() };
      const fake = new FakeFactory({ seed, tx: [outcome] });
      expect(await storeOf(fake).remove()).toBe(false);
      expect(fake.data.get("active")).toBe(seed);
      expect(fake.allClosed()).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------
// askPersist (14.8)

describe("askPersist", () => {
  const idb = new FakeFactory() as unknown as IDBFactory;

  it.each([
    ["true", () => Promise.resolve(true), "granted"],
    ["false", () => Promise.resolve(false), "declined"],
    ["a rejection", () => Promise.reject(new Error("no")), "unavailable"],
    [
      "a synchronous throw",
      () => {
        throw new Error("no");
      },
      "unavailable",
    ],
    ["a non-boolean", () => Promise.resolve("yes"), "unavailable"],
  ])("maps %s", async (_label, persist, answer) => {
    const ks = createKeyStore({
      idb,
      persist: persist as () => Promise<boolean>,
    });
    expect(await ks.askPersist()).toBe(answer);
  });

  it("maps an absent persist to unavailable", async () => {
    expect(await createKeyStore({ idb, persist: null }).askPersist()).toBe(
      "unavailable",
    );
  });

  it("defaults to navigator.storage.persist, called on the storage object", async () => {
    const storage = {
      persist(this: unknown) {
        return Promise.resolve(this === storage);
      },
    };
    vi.stubGlobal("navigator", { storage });
    expect(await createKeyStore({ idb }).askPersist()).toBe("granted");
  });

  it("defaults to unavailable when navigator.storage is absent", async () => {
    vi.stubGlobal("navigator", {});
    expect(await createKeyStore({ idb }).askPersist()).toBe("unavailable");
  });

  it("asking touches no database", async () => {
    const fake = new FakeFactory();
    const ks = createKeyStore({
      idb: fake as unknown as IDBFactory,
      persist: () => Promise.resolve(true),
    });
    await ks.askPersist();
    expect(fake.opens).toEqual([]);
  });
});
