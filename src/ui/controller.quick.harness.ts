/**
 * Shared harness for the quick-actions Controller tests (unit tests and the property
 * tasks 9.7 to 9.14). A manual clock, a recording fake transport, counting and
 * controllable Position_Readers, and builders for frames heard from another phone.
 */
import {
  decodeFrame,
  encodeFrame,
  encodeLocation,
  type Frame,
  importGroupKey,
  makeFrames,
  newMessageId,
  sealBody,
} from "../protocol";
import { type Clock, type Controller, createController } from "./controller";
import { createFakeTransport } from "./fake-transport";
import { createFakeKeyStore } from "./model/fake-key-store";
import type { Fix } from "./model/staging";
import {
  createFakePosition,
  type FakeScript,
  type PositionRead,
  type PositionReader,
  type ReadResult,
} from "./position-reader";

export const VIBRATE_SENT = 30;
export const VIBRATE_HEARD = [40, 60, 40];
export const VIBRATE_SOS = [200, 80, 200, 80, 400];

export type ManualClock = Clock & { advance(ms: number): void };

export function manualClock(): ManualClock {
  let t = 1000;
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

export function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

export const settle = () => new Promise<void>((r) => setTimeout(r, 25));

/** Flags with onboarding done, so no Sheet is open. */
export const SEEN_ALL = {
  "dialtone.v1.flags": JSON.stringify({
    onboarded: true,
    micWasGranted: false,
    firstPowerShown: true,
  }),
};

export const GROUP_NAME = "Ridge";
export const GROUP_RAW = new Uint8Array(16).fill(9);

/** A Position_Reader that counts `read` calls and records the options. */
export function countingReader(inner: PositionReader) {
  const opts: { timeoutMs: number }[] = [];
  const reader: PositionReader = {
    read(o) {
      opts.push(o);
      return inner.read(o);
    },
  };
  return { reader, opts, reads: () => opts.length };
}

/** A Position_Reader the test resolves by hand. It has no timer of its own. */
export function manualReader() {
  const reads: {
    resolve(r: ReadResult): void;
    cancelled: boolean;
  }[] = [];
  const reader: PositionReader = {
    read() {
      let resolve: (r: ReadResult) => void = () => {};
      const result = new Promise<ReadResult>((res) => {
        resolve = res;
      });
      const entry = { resolve, cancelled: false };
      reads.push(entry);
      const read: PositionRead = {
        result,
        cancel: () => {
          entry.cancelled = true;
          resolve({ ok: false, error: { code: "CANCELLED" } });
        },
      };
      return read;
    },
  };
  return { reader, reads };
}

/**
 * A Position_Reader the test resolves by hand, whose reads keep accepting a result
 * after `cancel()` (a misbehaving or late reader). `cancel()` only records the call.
 * Reads are kept in start order, so a test can deliver a late result for any of them.
 */
export function lateReader() {
  const reads: {
    resolve(r: ReadResult): void;
    cancelled: boolean;
  }[] = [];
  const reader: PositionReader = {
    read() {
      let resolve: (r: ReadResult) => void = () => {};
      const result = new Promise<ReadResult>((res) => {
        resolve = res;
      });
      const entry = { resolve, cancelled: false };
      reads.push(entry);
      const read: PositionRead = {
        result,
        cancel: () => {
          entry.cancelled = true;
        },
      };
      return read;
    },
  };
  return { reader, reads };
}

export interface QuickRigOptions {
  /** Scripted fake reader on the manual clock. Ignored when `reader` is given. */
  readonly script?: FakeScript;
  readonly reader?: PositionReader;
  /** Builds the reader on the rig's manual clock. Used when `reader` is absent. */
  readonly readerFactory?: (clock: ManualClock) => PositionReader;
  /** A saved group: Locked (true) or held open (false). Absent: no group. */
  readonly group?: { readonly locked: boolean };
  /** Skip the power-on. */
  readonly off?: boolean;
}

export interface QuickRig {
  readonly c: Controller;
  readonly clock: ManualClock;
  readonly fake: ReturnType<typeof createFakeTransport>;
  readonly storage: ReturnType<typeof memoryStorage>;
  readonly sends: { wire: Uint8Array; profile: string }[];
  starts(): number;
  readonly vibrations: (number | number[])[];
  /** Position reads started (counting wrapper around the reader). */
  reads(): number;
  readonly readOpts: { timeoutMs: number }[];
}

export async function quickRig(o: QuickRigOptions = {}): Promise<QuickRig> {
  const fake = createFakeTransport({ startDelayMs: 0 });
  const sends: { wire: Uint8Array; profile: string }[] = [];
  let starts = 0;
  const send = fake.send.bind(fake);
  const start = fake.start.bind(fake);
  fake.send = (wire) => {
    sends.push({ wire: wire.slice(), profile: fake.profile });
    return send(wire);
  };
  fake.start = () => {
    starts++;
    return start();
  };
  const clock = manualClock();
  const storage = memoryStorage(SEEN_ALL);
  const vibrations: (number | number[])[] = [];
  const counted = countingReader(
    o.reader ??
      o.readerFactory?.(clock) ??
      createFakePosition(o.script ?? { kind: "pending" }, clock),
  );
  const c = createController({
    transport: fake,
    storage,
    clock,
    vibrate: (p) => vibrations.push(p),
    keyStore:
      o.group === undefined
        ? null
        : createFakeKeyStore({
            record: {
              key: GROUP_RAW,
              nameBytes: new TextEncoder().encode(GROUP_NAME),
              locked: o.group.locked,
            },
          }),
    positionReader: counted.reader,
  });
  await c.groupSettled();
  if (o.off !== true) {
    await quickPowerOn({ c, clock });
    vibrations.length = 0;
  }
  return {
    c,
    clock,
    fake,
    storage,
    sends,
    starts: () => starts,
    vibrations,
    reads: counted.reads,
    readOpts: counted.opts,
  };
}

export async function quickPowerOn(h: {
  c: Controller;
  clock: ManualClock;
}): Promise<void> {
  h.c.powerTap();
  await settle();
  h.clock.advance(600);
  await settle();
}

export type OkScript = { kind: "ok"; delayMs: number; fix?: Fix };

export const FIX: Fix = { lat: 12.3456, lon: 45.6789, accuracyM: 12 };

export function decodeWire(wire: Uint8Array | undefined): Frame {
  const d = decodeFrame(wire ?? new Uint8Array());
  if (!d.ok) throw new Error("decode");
  return d.value;
}

function newId(): Uint8Array {
  const id = newMessageId();
  if (!id.ok) throw new Error("id");
  return id.value;
}

/** A plain SOS, SAFE or LOCATION frame as heard from another phone. */
export function heardQuick(
  kind: "sos" | "safe" | "location",
  note = "",
  pos: Fix = FIX,
  hop = 0,
): Frame {
  const noteBytes = new TextEncoder().encode(note);
  let body: Uint8Array = noteBytes;
  if (kind === "location") {
    const e = encodeLocation({ ...pos, note: noteBytes });
    if (!e.ok) throw new Error("location");
    body = e.value;
  }
  const type = kind === "location" ? 1 : kind === "safe" ? 2 : 3;
  const frames = makeFrames(
    { type, encrypted: false, hop, ttl: 3, messageId: newId() },
    [body],
  );
  if (!frames.ok || !frames.value[0]) throw new Error("frames");
  const wire = encodeFrame(frames.value[0]);
  if (!wire.ok) throw new Error("encode");
  return decodeWire(wire.value);
}

/** A sealed SOS, SAFE or LOCATION frame under the harness group key. */
export async function heardSealedQuick(
  kind: "sos" | "safe",
  note = "",
): Promise<Frame> {
  const key = await importGroupKey(GROUP_RAW);
  if (!key.ok) throw new Error("import");
  const type = kind === "safe" ? 2 : 3;
  const id = newId();
  const sealed = await sealBody(
    key.value,
    { messageId: id, type, index: 0, total: 1 },
    new TextEncoder().encode(note),
  );
  if (!sealed.ok) throw new Error("seal");
  const frames = makeFrames(
    { type, encrypted: true, hop: 0, ttl: 3, messageId: id },
    [sealed.value],
  );
  if (!frames.ok || !frames.value[0]) throw new Error("frames");
  const wire = encodeFrame(frames.value[0]);
  if (!wire.ok) throw new Error("encode");
  return decodeWire(wire.value);
}

export type GeoMode = "pending" | "ok" | "denied" | "unavailable" | "timeout";

/**
 * A fake `navigator.geolocation` that counts calls and captures options.
 * The caller installs it with `vi.stubGlobal("navigator", { geolocation: fake.geo })`
 * and `vi.stubGlobal("isSecureContext", true)`.
 * `pending` calls are kept; `flush()` answers them with a fix.
 */
export function fakeGeolocation(mode: GeoMode) {
  const options: unknown[] = [];
  const counts = { getCurrentPosition: 0, watchPosition: 0, clearWatch: 0 };
  const held: ((p: unknown) => void)[] = [];
  const geo = {
    getCurrentPosition(
      ok: (p: unknown) => void,
      err: (e: { code: number }) => void,
      opts?: unknown,
    ) {
      counts.getCurrentPosition++;
      options.push(opts);
      const pos = {
        coords: { latitude: FIX.lat, longitude: FIX.lon, accuracy: 12 },
      };
      if (mode === "ok") ok(pos);
      else if (mode === "denied") err({ code: 1 });
      else if (mode === "unavailable") err({ code: 2 });
      else if (mode === "timeout") err({ code: 3 });
      else held.push(() => ok(pos));
    },
    watchPosition() {
      counts.watchPosition++;
      return 0;
    },
    clearWatch() {
      counts.clearWatch++;
    },
  };
  return {
    geo,
    counts,
    options,
    flush() {
      for (const f of held.splice(0)) f(undefined);
    },
  };
}
