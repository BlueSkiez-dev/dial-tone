import { describe, expect, it } from "vitest";
import { createFakeKeyStore } from "./fake-key-store";
import {
  type GroupRecord,
  guardKeyStore,
  KEY_STORE_TIME_LIMIT_MS,
  type KeyStorePort,
  type LateResult,
  type Timer,
} from "./key-store-port";

/** Same shape as the persist tests' fake Timer, but holds every pending handle. */
function fakeTimer(): Timer & {
  fire(): void;
  readonly pending: number;
  readonly delays: number[];
} {
  const fns = new Map<number, () => void>();
  const delays: number[] = [];
  let next = 0;
  return {
    set(f, ms) {
      next += 1;
      fns.set(next, f);
      delays.push(ms);
      return next;
    },
    clear(handle) {
      fns.delete(handle as number);
    },
    fire() {
      const all = [...fns.values()];
      fns.clear();
      for (const f of all) f();
    },
    get pending() {
      return fns.size;
    },
    delays,
  };
}

/** Lets every queued promise callback run. */
function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function rec(locked = true, fill = 1): GroupRecord {
  return {
    key: new Uint8Array(16).fill(fill),
    nameBytes: new TextEncoder().encode("Shelter"),
    locked,
  };
}

/** A port whose calls the test settles by hand. */
function manualPort(): KeyStorePort & {
  resolve(v: unknown): void;
  reject(e: unknown): void;
} {
  let res: (v: unknown) => void = () => {};
  let rej: (e: unknown) => void = () => {};
  const next = <T>(): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      res = resolve as (v: unknown) => void;
      rej = reject;
    });
  return {
    load: () => next(),
    save: () => next(),
    remove: () => next(),
    askPersist: () => next(),
    resolve: (v) => res(v),
    reject: (e) => rej(e),
  };
}

function lateLog(): { calls: LateResult[]; onLate: (l: LateResult) => void } {
  const calls: LateResult[] = [];
  return { calls, onLate: (l) => calls.push(l) };
}

describe("guardKeyStore time limit", () => {
  it("maps a timeout to failed, false and unavailable", async () => {
    const timer = fakeTimer();
    const store = createFakeKeyStore({
      load: ["hang"],
      save: ["hang"],
      remove: ["hang"],
      askPersist: ["hang"],
    });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    const load = g.load();
    const save = g.save(rec());
    const remove = g.remove();
    const persist = g.askPersist();
    expect(timer.delays).toEqual([
      KEY_STORE_TIME_LIMIT_MS,
      KEY_STORE_TIME_LIMIT_MS,
      KEY_STORE_TIME_LIMIT_MS,
      KEY_STORE_TIME_LIMIT_MS,
    ]);
    timer.fire();
    expect(await load).toEqual({ kind: "failed" });
    expect(await save).toBe(false);
    expect(await remove).toBe(false);
    expect(await persist).toBe("unavailable");
    expect(late.calls).toEqual([]);
  });

  it("passes a custom limit to the timer", () => {
    const timer = fakeTimer();
    const g = guardKeyStore(createFakeKeyStore(), timer, () => {}, 50);
    void g.load();
    expect(timer.delays).toEqual([50]);
  });

  it("returns the port's value when it settles in time and clears the timer", async () => {
    const timer = fakeTimer();
    const store = createFakeKeyStore({ record: rec(false) });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    expect(await g.load()).toEqual({ kind: "record", record: rec(false) });
    expect(await g.save(rec(true, 2))).toBe(true);
    expect(store.record()).toEqual(rec(true, 2));
    expect(await g.remove()).toBe(true);
    expect(await g.askPersist()).toBe("granted");
    expect(timer.pending).toBe(0);
    timer.fire();
    await flush();
    expect(late.calls).toEqual([]);
  });

  it("raises no late for a call that settled in time, even if the timer fires later", async () => {
    const timer = fakeTimer();
    const port = manualPort();
    const late = lateLog();
    const g = guardKeyStore(port, timer, late.onLate);
    const p = g.save(rec());
    port.resolve(true);
    expect(await p).toBe(true);
    timer.fire();
    await flush();
    expect(late.calls).toEqual([]);
  });

  it("passes a fail outcome through as failed and false", async () => {
    const timer = fakeTimer();
    const store = createFakeKeyStore({
      load: ["fail"],
      save: ["fail"],
      remove: ["fail"],
    });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    expect(await g.load()).toEqual({ kind: "failed" });
    expect(await g.save(rec())).toBe(false);
    expect(await g.remove()).toBe(false);
    expect(late.calls).toEqual([]);
  });
});

describe("guardKeyStore failing ports", () => {
  const throwing: KeyStorePort = {
    load: () => {
      throw new Error("load");
    },
    save: () => {
      throw new Error("save");
    },
    remove: () => {
      throw new Error("remove");
    },
    askPersist: () => {
      throw new Error("persist");
    },
  };
  const rejecting: KeyStorePort = {
    load: () => Promise.reject(new Error("load")),
    save: () => Promise.reject(new Error("save")),
    remove: () => Promise.reject(new Error("remove")),
    askPersist: () => Promise.reject(new Error("persist")),
  };

  for (const [name, port] of [
    ["a thrown", throwing],
    ["a rejecting", rejecting],
  ] as const) {
    it(`counts ${name} call as failed`, async () => {
      const timer = fakeTimer();
      const late = lateLog();
      const g = guardKeyStore(port, timer, late.onLate);
      expect(await g.load()).toEqual({ kind: "failed" });
      expect(await g.save(rec())).toBe(false);
      expect(await g.remove()).toBe(false);
      expect(await g.askPersist()).toBe("unavailable");
      expect(timer.pending).toBe(0);
      expect(late.calls).toEqual([]);
    });
  }

  it("resolves as failed when timer.set throws", async () => {
    const timer: Timer = {
      set() {
        throw new Error("no timer");
      },
      clear() {},
    };
    const store = createFakeKeyStore({ record: rec() });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    expect(await g.load()).toEqual({ kind: "failed" });
    expect(await g.save(rec())).toBe(false);
    expect(await g.remove()).toBe(false);
    expect(await g.askPersist()).toBe("unavailable");
    expect(store.record()).toEqual(rec());
    expect(late.calls).toEqual([]);
  });
});

describe("guardKeyStore late results", () => {
  for (const op of ["load", "save", "remove"] as const) {
    for (const outcome of ["late-commit", "late-no-commit"] as const) {
      it(`a timed-out ${op} (${outcome}) calls onLate once and its value is never returned`, async () => {
        const timer = fakeTimer();
        const store = createFakeKeyStore({ record: rec() });
        store.script(op, outcome);
        const late = lateLog();
        const g = guardKeyStore(store, timer, late.onLate);
        const p =
          op === "load"
            ? g.load()
            : op === "save"
              ? g.save(rec(false, 3))
              : g.remove();
        timer.fire();
        const value = await p;
        expect(value).toEqual(op === "load" ? { kind: "failed" } : false);
        expect(late.calls).toEqual([]);
        const call = store.pendingLate()[0];
        expect(call?.op).toBe(op);
        expect(store.finishLate(call?.id ?? -1)).toBe(true);
        await flush();
        expect(late.calls).toEqual([{ token: 1, op }]);
        timer.fire();
        await flush();
        expect(late.calls).toHaveLength(1);
      });
    }
  }

  it("gives each timed-out call its own token", async () => {
    const timer = fakeTimer();
    const store = createFakeKeyStore({
      load: ["ok", "late-commit"],
      save: ["late-no-commit"],
      remove: ["late-commit"],
    });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    await g.load(); // in time: token 1, no late
    const ps = [g.load(), g.save(rec()), g.remove()];
    timer.fire();
    await Promise.all(ps);
    for (const c of store.pendingLate()) store.finishLate(c.id);
    await flush();
    expect(late.calls).toEqual([
      { token: 2, op: "load" },
      { token: 3, op: "save" },
      { token: 4, op: "remove" },
    ]);
  });

  it("raises late when a timed-out call later rejects", async () => {
    const timer = fakeTimer();
    const port = manualPort();
    const late = lateLog();
    const g = guardKeyStore(port, timer, late.onLate);
    const p = g.remove();
    timer.fire();
    expect(await p).toBe(false);
    port.reject(new Error("late"));
    await flush();
    expect(late.calls).toEqual([{ token: 1, op: "remove" }]);
  });

  it("raises nothing for a late load('reconcile')", async () => {
    const timer = fakeTimer();
    const store = createFakeKeyStore({ load: ["late-commit"] });
    const late = lateLog();
    const g = guardKeyStore(store, timer, late.onLate);
    const p = g.load("reconcile");
    timer.fire();
    expect(await p).toEqual({ kind: "failed" });
    for (const c of store.pendingLate()) store.finishLate(c.id);
    await flush();
    expect(late.calls).toEqual([]);
  });

  it("raises nothing for a late askPersist", async () => {
    const timer = fakeTimer();
    const port = manualPort();
    const late = lateLog();
    const g = guardKeyStore(port, timer, late.onLate);
    const p = g.askPersist();
    timer.fire();
    expect(await p).toBe("unavailable");
    port.resolve("declined");
    await flush();
    expect(late.calls).toEqual([]);
  });

  it("swallows an onLate that throws", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => {
      unhandled.push(e);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const timer = fakeTimer();
      const store = createFakeKeyStore({ save: ["late-commit"] });
      let calls = 0;
      const g = guardKeyStore(store, timer, () => {
        calls += 1;
        throw new Error("handler");
      });
      const p = g.save(rec());
      timer.fire();
      expect(await p).toBe(false);
      for (const c of store.pendingLate()) store.finishLate(c.id);
      await flush();
      expect(calls).toBe(1);
      expect(await g.load()).toEqual({ kind: "record", record: rec() });
      await flush();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("createFakeKeyStore finishLate", () => {
  it("late-commit changes the record before the call settles", async () => {
    const store = createFakeKeyStore({
      record: rec(),
      save: ["late-commit"],
    });
    let settled: boolean | null = null;
    const p = store.save(rec(false, 9)).then((v) => {
      settled = v;
      return v;
    });
    const call = store.pendingLate()[0];
    expect(call).toEqual({ id: 1, op: "save", outcome: "late-commit" });
    expect(store.record()).toEqual(rec());
    expect(store.finishLate(1)).toBe(true);
    // Synchronously after finishLate: record written, promise callback not yet run.
    expect(store.record()).toEqual(rec(false, 9));
    expect(settled).toBeNull();
    expect(await p).toBe(true);
    expect(store.pendingLate()).toEqual([]);
  });

  it("late-commit of remove clears the record and of load returns it", async () => {
    const store = createFakeKeyStore({
      record: rec(),
      load: ["late-commit"],
      remove: ["late-commit"],
    });
    const load = store.load();
    const remove = store.remove();
    expect(store.finishLate(1)).toBe(true);
    expect(await load).toEqual({ kind: "record", record: rec() });
    expect(store.finishLate(2)).toBe(true);
    expect(store.record()).toBeNull();
    expect(await remove).toBe(true);
  });

  it("late-no-commit leaves the record unchanged and settles as failed", async () => {
    const store = createFakeKeyStore({
      record: rec(),
      load: ["late-no-commit"],
      save: ["late-no-commit"],
      remove: ["late-no-commit"],
    });
    const load = store.load();
    const save = store.save(rec(false, 7));
    const remove = store.remove();
    for (const c of store.pendingLate()) {
      expect(store.finishLate(c.id)).toBe(true);
      expect(store.record()).toEqual(rec());
    }
    expect(await load).toEqual({ kind: "failed" });
    expect(await save).toBe(false);
    expect(await remove).toBe(false);
    expect(store.record()).toEqual(rec());
  });

  it("returns false for an id that is not pending", async () => {
    const store = createFakeKeyStore({ save: ["late-commit"] });
    void store.save(rec());
    expect(store.finishLate(99)).toBe(false);
    expect(store.finishLate(1)).toBe(true);
    expect(store.finishLate(1)).toBe(false);
  });

  it("logs the start and end of every call; a hang has no end", async () => {
    const store = createFakeKeyStore({
      save: ["late-commit"],
      remove: ["hang"],
      askPersist: ["declined"],
    });
    await store.load();
    const save = store.save(rec());
    void store.remove();
    await store.askPersist();
    store.finishLate(2);
    await save;
    expect(
      store.log.map(({ id, op, phase, outcome }) => [id, op, phase, outcome]),
    ).toEqual([
      [1, "load", "start", "ok"],
      [1, "load", "end", "ok"],
      [2, "save", "start", "late-commit"],
      [3, "remove", "start", "hang"],
      [4, "askPersist", "start", "declined"],
      [4, "askPersist", "end", "declined"],
      [2, "save", "end", "late-commit"],
    ]);
    expect(store.log[2]?.record).toEqual(rec());
  });
});
