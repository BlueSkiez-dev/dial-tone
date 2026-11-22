/**
 * Feature: crypto, Property 17: No key outside the Key_Store.
 *
 * Random short sessions drive the real controller, the real Key_Store (over a hand-written
 * IndexedDB stub) and a fake transport, with every storage and logging surface recording.
 * The key bytes may appear only in the IndexedDB record (store `group`, key `"active"`,
 * fields `key`, `nameBytes`, `locked`). Keys are learned from the bytes the platform RNG
 * hands out (create) and from the offers the test builds (join).
 *
 * Check words are shown on the Sheets, so UiState may hold them; storage, console, cookies
 * and the tape may not. One word alone can equal app vocabulary ("room"), so the test
 * looks for a group's four words together.
 *
 * **Validates: Requirements 5.9, 14.4, 14.8, 14.16, 23.13**
 */

import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeFrame,
  type Frame,
  groupNameText,
  importGroupKey,
  keyOfferBody,
} from "../protocol";
import { type Clock, type Controller, createController } from "./controller";
import { createFakeTransport } from "./fake-transport";
import { createKeyStore } from "./key-store";
import { buildWire } from "./model/send";
import { buildSealedWire } from "./model/send-sealed";

const PARAMS = { numRuns: 100, verbose: true } as const;
const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Recording surfaces

function manualClock(start = 1000): Clock & { advance(ms: number): void } {
  let t = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    set(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clear(h) {
      timers.delete(h as number);
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, v]) => v.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
      }
      t = end;
    },
  };
}

/** Recording Storage: every write, read and removal is logged. */
function recordingStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  const writes: { key: string; value: string }[] = [];
  const removals: string[] = [];
  return {
    data,
    writes,
    removals,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.push({ key: k, value: v });
      data.set(k, v);
    },
    removeItem: (k: string) => {
      removals.push(k);
      data.delete(k);
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    clear: () => data.clear(),
    get length() {
      return data.size;
    },
  };
}

/** Cache API trap: any use is recorded and throws. */
function cacheTrap() {
  const calls: string[] = [];
  const trap = (name: string) => () => {
    calls.push(name);
    throw new Error(`Cache API touched: ${name}`);
  };
  return {
    calls,
    caches: {
      open: trap("open"),
      match: trap("match"),
      has: trap("has"),
      delete: trap("delete"),
      keys: trap("keys"),
    },
  };
}

interface IdbPut {
  readonly store: string;
  readonly key: unknown;
  readonly value: unknown;
}

/** Minimal IndexedDB factory: one database, stores by name, writes commit at `complete`. */
function idbStub() {
  const stores = new Map<string, Map<string, unknown>>();
  const puts: IdbPut[] = [];
  const deletes: { store: string; key: unknown }[] = [];
  const txStores: string[] = [];
  const control = { failWrites: false };
  let created = false;
  const later = (fn: () => void): void => {
    setTimeout(fn, 0);
  };

  const db = {
    onversionchange: null as unknown,
    close() {},
    createObjectStore(name: string) {
      stores.set(name, new Map());
      return {};
    },
    transaction(name: string, mode: string) {
      txStores.push(name);
      if (mode === "readwrite" && control.failWrites) {
        throw new Error("QuotaExceededError");
      }
      const data = stores.get(name);
      if (data === undefined) throw new Error("NotFoundError");
      const staged: (() => void)[] = [];
      const tx = {
        oncomplete: null as null | ((e: unknown) => void),
        onerror: null as unknown,
        onabort: null as unknown,
        abort() {},
        objectStore(n: string) {
          if (n !== name) throw new Error("NotFoundError");
          const request = (apply: () => unknown, stage?: () => void) => {
            const req: {
              result: unknown;
              onsuccess: null | ((e: unknown) => void);
              onerror: unknown;
            } = { result: undefined, onsuccess: null, onerror: null };
            later(() => {
              req.result = apply();
              if (stage) staged.push(stage);
              req.onsuccess?.({ target: req });
              later(() => {
                for (const s of staged) s();
                tx.oncomplete?.({ target: tx });
              });
            });
            return req;
          };
          return {
            get: (key: string) => request(() => structuredClone(data.get(key))),
            put: (value: unknown, key: string) => {
              const copy = structuredClone(value);
              return request(
                () => key,
                () => {
                  data.set(key, copy);
                  puts.push({ store: name, key, value: copy });
                },
              );
            },
            delete: (key: string) =>
              request(
                () => undefined,
                () => {
                  data.delete(key);
                  deletes.push({ store: name, key });
                },
              ),
          };
        },
      };
      return tx;
    },
  };

  const factory = {
    open(_name: string, _version: number) {
      const req: {
        result: unknown;
        transaction: null;
        onsuccess: null | ((e: unknown) => void);
        onupgradeneeded: null | ((e: unknown) => void);
        onerror: unknown;
        onblocked: unknown;
      } = {
        result: db,
        transaction: null,
        onsuccess: null,
        onupgradeneeded: null,
        onerror: null,
        onblocked: null,
      };
      later(() => {
        if (!created) {
          created = true;
          req.onupgradeneeded?.({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
  return {
    factory: factory as unknown as IDBFactory,
    stores,
    puts,
    deletes,
    txStores,
    control,
  };
}

// ---------------------------------------------------------------------------
// Encodings of a key

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** Every form of the key a leak could take. */
function encodings(key: Uint8Array): string[] {
  const hex = Buffer.from(key).toString("hex");
  const raw = String.fromCharCode(...key);
  const padded = b64(key);
  const url = padded.replace(/\+/g, "-").replace(/\//g, "_");
  const list = [...key];
  return [
    raw,
    JSON.stringify(raw).slice(1, -1),
    hex,
    hex.toUpperCase(),
    padded,
    padded.replace(/=+$/, ""),
    url,
    url.replace(/=+$/, ""),
    JSON.stringify(list),
    list.join(","),
    list.join(", "),
    list.join(" "),
    JSON.stringify(key),
  ];
}

const replacer = (_k: string, v: unknown): unknown =>
  v instanceof Uint8Array ? [...v] : v;

function show(v: unknown): string {
  if (typeof v === "string") return v;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  try {
    return JSON.stringify(v, replacer) ?? String(v);
  } catch {
    return String(v);
  }
}

// ---------------------------------------------------------------------------
// Frames

function heardFrame(text: string): Frame {
  const built = buildWire(text);
  if (!built.ok) throw new Error("build");
  const decoded = decodeFrame(built.value.wire);
  if (!decoded.ok) throw new Error("decode");
  return decoded.value;
}

function offerFrame(key: Uint8Array, name: string): Frame {
  const body = keyOfferBody(key, new TextEncoder().encode(name));
  if (!body.ok) throw new Error("offer body");
  const base = heardFrame("x");
  return { header: { ...base.header, type: 4 }, body: body.value };
}

async function sealedFrame(text: string, key: Uint8Array): Promise<Frame> {
  const k = await importGroupKey(key);
  if (!k.ok) throw new Error("import");
  const built = await buildSealedWire(text, k.value, []);
  if (!built.ok) throw new Error("seal");
  const d = decodeFrame(built.value.wire);
  if (!d.ok) throw new Error("decode");
  return d.value;
}

// ---------------------------------------------------------------------------
// Generators

type Answer = "absent" | "reject" | "granted" | "declined";

type Op =
  | { k: "create"; name: string }
  | { k: "offer"; key: number[]; name: string }
  | { k: "offer-known"; pick: number; name: string }
  | { k: "join" }
  | { k: "leave" }
  | { k: "mode"; locked: boolean }
  | { k: "reload" }
  | { k: "send"; text: string }
  | { k: "recv"; text: string; pick: number }
  | { k: "fail"; on: boolean };

const nameArb = fc.stringMatching(/^[A-Z][A-Z0-9]{2,9}$/);
const textArb = fc.stringMatching(/^[A-Z0-9]{3,12}$/);
const keyArb = fc.uniqueArray(fc.integer({ min: 0, max: 255 }), {
  minLength: 16,
  maxLength: 16,
});

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: nameArb.map((name): Op => ({ k: "create", name })) },
  {
    weight: 3,
    arbitrary: fc
      .record({ key: keyArb, name: nameArb })
      .map((r): Op => ({ k: "offer", ...r })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({ pick: fc.nat(20), name: nameArb })
      .map((r): Op => ({ k: "offer-known", ...r })),
  },
  { weight: 3, arbitrary: fc.constant<Op>({ k: "join" }) },
  { weight: 1, arbitrary: fc.constant<Op>({ k: "leave" }) },
  {
    weight: 2,
    arbitrary: fc.boolean().map((locked): Op => ({ k: "mode", locked })),
  },
  { weight: 1, arbitrary: fc.constant<Op>({ k: "reload" }) },
  { weight: 2, arbitrary: textArb.map((text): Op => ({ k: "send", text })) },
  {
    weight: 2,
    arbitrary: fc
      .record({ text: textArb, pick: fc.nat(20) })
      .map((r): Op => ({ k: "recv", ...r })),
  },
  { weight: 2, arbitrary: fc.boolean().map((on): Op => ({ k: "fail", on })) },
);

const sessionArb = fc.record({
  ops: fc.array(opArb, { minLength: 1, maxLength: 7 }),
  answers: fc.array(
    fc.constantFrom<Answer>("absent", "reject", "granted", "declined"),
    { minLength: 1, maxLength: 8 },
  ),
});

// ---------------------------------------------------------------------------

describe("Feature: crypto, Property 17: no key outside the Key_Store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it(
    "keeps key bytes and check words out of every surface but the IndexedDB record",
    async () => {
      await fc.assert(
        fc.asyncProperty(sessionArb, async ({ ops, answers }) => {
          // Surfaces: fresh per run, so spies and their call lists never pile up.
          vi.restoreAllMocks();
          vi.unstubAllGlobals();
          const local = recordingStorage({
            "dialtone.v1.flags": JSON.stringify({
              onboarded: true,
              micWasGranted: false,
              firstPowerShown: true,
            }),
          });
          const session = recordingStorage();
          const trap = cacheTrap();
          const cookies: string[] = [];
          vi.stubGlobal("localStorage", local);
          vi.stubGlobal("sessionStorage", session);
          vi.stubGlobal("caches", trap.caches);
          vi.stubGlobal("document", {
            get cookie() {
              return "";
            },
            set cookie(v: string) {
              cookies.push(v);
            },
          });
          const consoleArgs: string[] = [];
          for (const m of ["log", "info", "warn", "error", "debug"] as const) {
            vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
              consoleArgs.push(a.map(show).join(" "));
            });
          }
          const rngSpy = vi.spyOn(globalThis.crypto, "getRandomValues");

          const idb = idbStub();
          const persistLog: { answer: Answer }[] = [];
          let answerIx = 0;
          const keyStore = createKeyStore({
            idb: idb.factory,
            persist: async () => {
              const answer = answers[answerIx++ % answers.length] ?? "absent";
              persistLog.push({ answer });
              if (answer === "reject") throw new Error("persist rejected");
              if (answer === "absent") return undefined as unknown as boolean;
              return answer === "granted";
            },
          });

          // Controller -------------------------------------------------------
          const vibrations: (number | number[])[] = [];
          let clock = manualClock();
          let fake = createFakeTransport({ startDelayMs: 0 });
          let c: Controller = createController({
            transport: fake,
            storage: local,
            clock,
            vibrate: (p) => vibrations.push(p),
            keyStore,
          });
          const settle = () => new Promise<void>((r) => setTimeout(r, 6));

          async function boot(): Promise<void> {
            c.dispose();
            // Time moves on across a reload, so slip ids (notice-time-seq) never repeat.
            clock = manualClock(clock.now() + 10_000);
            fake = createFakeTransport({ startDelayMs: 0 });
            c = createController({
              transport: fake,
              storage: local,
              clock,
              vibrate: (p) => vibrations.push(p),
              keyStore,
            });
            await c.groupSettled();
            c.powerTap();
            await settle();
            clock.advance(600);
            await settle();
          }

          const knownKeys: Uint8Array[] = [];
          const wordSets: string[][] = [];
          const addWords = (w: readonly string[] | null): void => {
            if (w === null || w.length === 0) return;
            const key = w.join(" ");
            if (!wordSets.some((s) => s.join(" ") === key))
              wordSets.push([...w]);
          };
          const names = new Set<string>();
          const clearedSlips = new Set<string>();
          let modeCommits = 0;
          let otherCommits = 0;

          const collect = (): void => {
            for (const call of rngSpy.mock.calls) {
              const arg = call[0];
              if (arg instanceof Uint8Array && arg.length === 16) {
                const copy = new Uint8Array(arg);
                if (!knownKeys.some((k) => Buffer.compare(k, copy) === 0)) {
                  knownKeys.push(copy);
                }
              }
            }
            const s = c.getState();
            const g = s.group.group;
            if (g !== null) {
              names.add(g.name);
              addWords(g.checkWords);
            }
            const o = s.group.offer;
            if (o !== null) {
              names.add(o.name);
              addWords(o.checkWords);
            }
            for (const slip of s.tape) {
              if (
                slip.kind === "system" &&
                slip.noticeKey === "key-may-be-cleared"
              ) {
                clearedSlips.add(slip.id);
              }
            }
          };

          // The strings an attacker could read, other than the IDB record.
          const leakHaystacks = (): { where: string; text: string }[] => {
            const out: { where: string; text: string }[] = [];
            for (const w of local.writes) {
              out.push({ where: "localStorage key", text: w.key });
              out.push({ where: "localStorage value", text: w.value });
            }
            for (const [k, v] of local.data) {
              out.push({ where: "localStorage data", text: `${k}=${v}` });
            }
            for (const a of consoleArgs)
              out.push({ where: "console", text: a });
            for (const a of cookies) out.push({ where: "cookie", text: a });
            const s = c.getState();
            out.push({
              where: "UiState",
              text: JSON.stringify(s, replacer),
            });
            return out;
          };

          // Words may not appear in the state's own tape, draft, hint, nor outside it.
          const wordHaystacks = (): { where: string; text: string }[] => {
            const s = c.getState();
            return [
              ...leakHaystacks().filter((h) => h.where !== "UiState"),
              { where: "tape", text: JSON.stringify(s.tape, replacer) },
              { where: "draft", text: s.draft },
              { where: "hint", text: String(s.flags.groupHint) },
            ];
          };

          const audit = (): void => {
            collect();
            const hay = leakHaystacks();
            for (const key of knownKeys) {
              for (const enc of encodings(key)) {
                for (const h of hay) {
                  if (h.text.includes(enc)) {
                    throw new Error(
                      `key leaked (${enc.slice(0, 12)}…) in ${h.where}`,
                    );
                  }
                }
              }
            }
            const wh = wordHaystacks();
            // A single check word can equal app vocabulary ("room", "open"), so the
            // test looks for the four words of one group together, in any common form.
            for (const set of wordSets) {
              const forms = [
                JSON.stringify(set),
                set.join(" "),
                set.join(","),
                set.join(", "),
                set.join("-"),
                set.join(" · "),
              ];
              for (const h of wh) {
                for (const f of forms) {
                  if (h.text.toLowerCase().includes(f)) {
                    throw new Error(`check words leaked in ${h.where}`);
                  }
                }
              }
            }
            // Group-name-only: stored hint is null or a known name.
            const flags = local.data.get("dialtone.v1.flags");
            if (flags !== undefined) {
              const hint = (JSON.parse(flags) as { groupHint?: unknown })
                .groupHint;
              if (hint !== undefined && hint !== null) {
                expect(names.has(String(hint))).toBe(true);
              }
            }
            // Cache trap, cookies, sessionStorage stay untouched.
            expect(trap.calls).toEqual([]);
            expect(cookies).toEqual([]);
            expect(session.writes).toEqual([]);
            for (const w of local.writes) {
              expect(w.key.startsWith("dialtone.v1.")).toBe(true);
            }
          };

          // Session ----------------------------------------------------------
          await boot();
          audit();
          for (const op of ops) {
            const putsBefore = idb.puts.length;
            const vibBefore = vibrations.length;
            const holdBefore = c.getState().connectUntil;
            let quiet = false;
            switch (op.k) {
              case "create":
                c.createGroup(op.name, true);
                quiet = true;
                break;
              case "offer": {
                const key = new Uint8Array(op.key);
                knownKeys.push(key);
                names.add(op.name);
                fake.injectFrame(offerFrame(key, op.name), false);
                break;
              }
              case "offer-known": {
                const key = knownKeys[op.pick % Math.max(1, knownKeys.length)];
                if (key === undefined) break;
                names.add(op.name);
                fake.injectFrame(offerFrame(key, op.name), false);
                break;
              }
              case "join":
                c.joinGroup();
                break;
              case "leave":
                c.askLeave();
                c.leaveGroup();
                quiet = true;
                break;
              case "mode":
                c.setSendLocked(op.locked);
                quiet = true;
                break;
              case "reload":
                c.flush();
                collect();
                await boot();
                break;
              case "send":
                c.setDraft(op.text);
                c.transmit();
                break;
              case "recv": {
                const key = knownKeys[op.pick % Math.max(1, knownKeys.length)];
                if (key === undefined) break;
                fake.injectFrame(await sealedFrame(op.text, key), false);
                break;
              }
              case "fail":
                idb.control.failWrites = op.on;
                break;
            }
            await c.groupSettled();
            await settle();
            await c.groupSettled();
            const delta = idb.puts.length - putsBefore;
            if (op.k === "mode") modeCommits += delta;
            else otherCommits += delta;
            if (quiet && op.k !== "leave") {
              expect(vibrations.length).toBe(vibBefore);
              expect(c.getState().connectUntil).toBe(holdBefore);
            }
            c.flush();
            audit();
          }

          // askPersist runs after the save settles (the op count does not include it,
          // 14.20), so under load the last call can land after groupSettled() resolves.
          // Wait until the log stops growing and covers every committed save, bounded.
          for (let i = 0; i < 200; i++) {
            const before = persistLog.length;
            await c.groupSettled();
            await settle();
            if (persistLog.length === before && before >= otherCommits) break;
          }

          // End-of-session checks -------------------------------------------
          collect();
          // IDB: only the `group` store, key "active", exactly three fields.
          for (const n of idb.txStores) expect(n).toBe("group");
          for (const d of idb.deletes) {
            expect(d).toEqual({ store: "group", key: "active" });
          }
          for (const p of idb.puts) {
            expect(p.store).toBe("group");
            expect(p.key).toBe("active");
            const v = p.value as Record<string, unknown>;
            expect(Object.keys(v).sort()).toEqual([
              "key",
              "locked",
              "nameBytes",
            ]);
            expect(v.key).toBeInstanceOf(Uint8Array);
            const rec = v as { key: Uint8Array; nameBytes: Uint8Array };
            expect(
              knownKeys.some((k) => Buffer.compare(k, rec.key) === 0),
            ).toBe(true);
            expect(names.has(groupNameText(rec.nameBytes))).toBe(true);
          }
          // No other store was created.
          expect([...idb.stores.keys()]).toEqual(["group"]);
          expect(clearedSlips.size).toBe(
            persistLog.filter((p) => p.answer === "declined").length,
          );
          // askPersist: once per committed create or join save, never for a Mode_Switch.
          expect(persistLog.length).toBe(otherCommits);
          void modeCommits;
        }),
        PARAMS,
      );
    },
    TIMEOUT_MS,
  );
});
