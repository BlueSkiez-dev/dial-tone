import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeFrame,
  type Frame,
  importGroupKey,
  keyOfferBody,
  openBody,
} from "../protocol";
import { failingSubtle } from "../protocol/test-support/recording-subtle";
import { type Clock, createController } from "./controller";
import { createFakeTransport } from "./fake-transport";
import { createFakeKeyStore, type FakeKeyStore } from "./model/fake-key-store";
import { JOIN_PATTERN } from "./model/group-model";
import { buildWire } from "./model/send";
import { buildSealedWire } from "./model/send-sealed";
import { statusView, transmitState } from "./model/status";
import type { UiTransport } from "./transport-seam";

function manualClock(): Clock & { advance(ms: number): void } {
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

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 25));

const FLAGS_KEY = "dialtone.v1.flags";
const flags = (o: object) => JSON.stringify(o);
const ONBOARDED = {
  [FLAGS_KEY]: flags({
    onboarded: true,
    micWasGranted: false,
    firstPowerShown: false,
  }),
};
const SEEN_ALL = {
  [FLAGS_KEY]: flags({
    onboarded: true,
    micWasGranted: false,
    firstPowerShown: true,
  }),
};

function setup(
  seed: Record<string, string>,
  transport: UiTransport = createFakeTransport({ startDelayMs: 0 }),
) {
  const clock = manualClock();
  const storage = memoryStorage(seed);
  const c = createController({
    transport,
    storage,
    clock,
    vibrate: null,
    keyStore: null,
  });
  return { c, clock, storage, transport };
}

async function powerOn(h: ReturnType<typeof setup>) {
  h.c.powerTap();
  await settle();
  h.clock.advance(600);
  await settle();
}

/** Records every send and start on a fake transport, in place (keeps getters). */
function recordCalls(fake: ReturnType<typeof createFakeTransport>) {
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
  return { sends, starts: () => starts };
}

/** A TEXT frame as heard from another phone, with the given routing. */
function heardFrame(text: string, hop = 0, ttl = 3, type: 0 | 4 = 0) {
  const built = buildWire(text);
  if (!built.ok) throw new Error("build");
  const decoded = decodeFrame(built.value.wire);
  if (!decoded.ok) throw new Error("decode");
  const f = decoded.value;
  return { ...f, header: { ...f.header, hop, ttl, type } };
}

async function hearOne(frame: ReturnType<typeof heardFrame>) {
  const fake = createFakeTransport({ startDelayMs: 0 });
  const calls = recordCalls(fake);
  const h = setup(SEEN_ALL, fake);
  await powerOn(h);
  const startsBefore = calls.starts();
  fake.injectFrame(frame, false);
  return { h, fake, calls, startsBefore };
}

describe("controller pass-on", () => {
  it("sends the patched wire once, marks the slip, prints no new slip", async () => {
    const { h, calls } = await hearOne(heardFrame("relay me", 1, 3));
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    expect(h.c.holdsWire(slip.id)).toBe(true);
    expect(calls.sends).toHaveLength(0);

    h.c.passOn(slip.id);
    await settle();

    expect(calls.sends).toHaveLength(1);
    const sent = decodeFrame(calls.sends[0]?.wire ?? new Uint8Array());
    if (!sent.ok) throw new Error("decode sent");
    expect(sent.value.header.hop).toBe(2);
    expect(sent.value.header.ttl).toBe(2);
    const s = h.c.getState();
    expect(s.tape).toHaveLength(1);
    expect(s.tape[0]).toMatchObject({ kind: "heard", passedOn: true });
    expect(s.tx.phase).toBe("idle");
    // The key is recorded: the same message heard again prints nothing.
    expect(h.c.getState().tape).toHaveLength(1);

    // A second tap on a passed-on slip sends nothing.
    h.c.passOn(slip.id);
    await settle();
    expect(calls.sends).toHaveLength(1);
  });

  it("shows the sending cues while the pass-on is on air", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const calls = recordCalls(fake);
    const h = setup(SEEN_ALL, fake);
    await powerOn(h);
    fake.injectFrame(heardFrame("cue", 0, 3), false);
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    fake.holdSendsUntilReleased(true);
    h.c.passOn(slip.id);
    await settle();
    expect(calls.sends).toHaveLength(1);
    expect(h.c.getState().tx.phase).toBe("sending");
    expect(h.c.getState().tape).toHaveLength(1);
    fake.holdSendsUntilReleased(false);
    await settle();
    expect(h.c.getState().tx.phase).toBe("idle");
  });

  it("does not call start() for a pass-on", async () => {
    const { h, calls, startsBefore } = await hearOne(heardFrame("quiet", 0, 3));
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    h.c.passOn(slip.id);
    await settle();
    expect(calls.sends).toHaveLength(1);
    expect(calls.starts()).toBe(startsBefore);
  });

  it.each(["room", "call", "quiet"] as const)(
    "sends on the selected channel: %s",
    async (channel) => {
      const fake = createFakeTransport({ startDelayMs: 0 });
      const calls = recordCalls(fake);
      const h = setup(SEEN_ALL, fake);
      await powerOn(h);
      h.c.setChannel(channel);
      fake.injectFrame(heardFrame(`on ${channel}`, 0, 3), false);
      const slip = h.c.getState().tape[0];
      if (!slip) throw new Error("no slip");
      h.c.passOn(slip.id);
      await settle();
      expect(calls.sends).toHaveLength(1);
      expect(calls.sends[0]?.profile).toBe(channel);
      expect(h.c.getState().tape[0]).toMatchObject({ passedOn: true });
    },
  );

  it("on BUSY keeps the slip open and prints nothing", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const h = setup(SEEN_ALL, fake);
    await powerOn(h);
    fake.injectFrame(heardFrame("busy", 0, 3), false);
    fake.send = async () => ({ ok: false, error: { code: "BUSY" } });
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    h.c.passOn(slip.id);
    await settle();
    const s = h.c.getState();
    expect(s.tape).toHaveLength(1);
    expect(s.tape[0]).not.toHaveProperty("passedOn", true);
    expect(s.busyUntil).toBeGreaterThan(h.clock.now());
    expect(s.errorUntil).toBe(0);
    expect(h.c.holdsWire(slip.id)).toBe(true);
  });

  it("on another error prints relay-failed and keeps the action", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const h = setup(SEEN_ALL, fake);
    await powerOn(h);
    fake.injectFrame(heardFrame("fail", 0, 3), false);
    fake.send = async () => ({ ok: false, error: { code: "MODEM_FAILED" } });
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    h.c.passOn(slip.id);
    await settle();
    const s = h.c.getState();
    expect(s.tape.map((x) => x.kind)).toEqual(["heard", "system"]);
    expect(s.tape[1]).toMatchObject({ noticeKey: "relay-failed" });
    expect(s.tape[0]).not.toHaveProperty("passedOn", true);
    expect(h.c.holdsWire(slip.id)).toBe(true);
  });

  it("never sends for a KEY_OFFER, heard or tapped", async () => {
    const { h, calls } = await hearOne(
      heardFrame("sixteen-byte-key-body", 0, 3, 4),
    );
    // A KEY_OFFER prints no Unreadable_Notice (crypto 21.3): it prints the key-offer
    // System slip, which holds no wire.
    const tape = h.c.getState().tape;
    expect(tape).toMatchObject([
      {
        kind: "system",
        noticeKey: "key-offer",
        relay: { hop: 0, ttl: 3, multi: false, keyOffer: true },
      },
    ]);
    const slip = tape[0];
    if (!slip) throw new Error("no slip");
    expect(h.c.holdsWire(slip.id)).toBe(false);
    h.c.passOn(slip.id);
    await settle();
    expect(calls.sends).toHaveLength(0);
  });

  it("sends nothing when the hops are used up", async () => {
    const { h, calls } = await hearOne(heardFrame("end", 3, 0));
    const slip = h.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    h.c.passOn(slip.id);
    await settle();
    expect(calls.sends).toHaveLength(0);
  });
});

describe("controller", () => {
  it("prints the first power-on notice once", async () => {
    const h = setup(ONBOARDED);
    await powerOn(h);
    expect(h.c.getState().power).toBe("on");
    const notices = () =>
      h.c.getState().tape.filter((s) => s.kind === "system");
    expect(notices()).toHaveLength(1);
    h.c.powerTap();
    await powerOn(h);
    expect(notices()).toHaveLength(1);
  });

  it("opens the denied sheet for a first denial", async () => {
    const h = setup(
      ONBOARDED,
      createFakeTransport({ startDelayMs: 0, mic: "denied" }),
    );
    await powerOn(h);
    expect(h.c.getState().sheet).toBe("mic-denied");
  });

  it("opens the reset sheet when the microphone was granted before", async () => {
    const h = setup(
      {
        [FLAGS_KEY]: flags({
          onboarded: true,
          micWasGranted: true,
          firstPowerShown: true,
        }),
      },
      createFakeTransport({ startDelayMs: 0, mic: "denied" }),
    );
    await powerOn(h);
    expect(h.c.getState().sheet).toBe("mic-reset");
  });

  it("does not reopen the sheet on a second failure and prints one notice", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const h = setup(SEEN_ALL, fake);
    await powerOn(h);
    fake.setMic("busy");
    expect(h.c.getState().sheet).toBe("mic-error");
    h.c.sheetClose();
    fake.setMic("live");
    fake.setMic("busy");
    fake.setMic("live");
    fake.setMic("denied");
    const s = h.c.getState();
    expect(s.sheet).toBeNull();
    const again = s.tape.filter(
      (x) => x.kind === "system" && x.noticeKey === "mic-again",
    );
    expect(again).toHaveLength(1);
  });

  it("sends, clears the draft and prints no slip for its own echo", async () => {
    const h = setup(SEEN_ALL);
    await powerOn(h);
    h.c.setDraft("hello");
    h.c.transmit();
    await settle();
    const s = h.c.getState();
    expect(s.draft).toBe("");
    expect(s.tx.phase).toBe("idle");
    expect(s.tape.map((x) => x.kind)).toEqual(["sent"]);
  });

  it("prints a heard slip for a frame from another phone", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const h = setup(SEEN_ALL, fake);
    await powerOn(h);
    const built = buildWire("from afar");
    if (!built.ok) throw new Error("build");
    const decoded = decodeFrame(built.value.wire);
    if (!decoded.ok) throw new Error("decode");
    fake.injectFrame(decoded.value, true);
    expect(h.c.getState().tape).toHaveLength(0);
    fake.injectFrame(decoded.value, false);
    expect(h.c.getState().tape.map((x) => x.kind)).toEqual(["heard"]);
  });

  it("keeps the draft and shows ERROR when a send fails", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const failing: UiTransport = {
      ...fake,
      send: async () => ({ ok: false, error: { code: "MODEM_FAILED" } }),
    };
    const h = setup(SEEN_ALL, failing);
    await powerOn(h);
    h.c.setDraft("keep me");
    h.c.transmit();
    await settle();
    const s = h.c.getState();
    expect(s.draft).toBe("keep me");
    expect(statusView(s, h.clock.now()).code).toBe("ERROR");
  });

  it("flashes Transmit and keeps the draft on BUSY, with no ERROR", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const busy: UiTransport = {
      ...fake,
      send: async () => ({ ok: false, error: { code: "BUSY" } }),
    };
    const h = setup(SEEN_ALL, busy);
    await powerOn(h);
    h.c.setDraft("wait");
    h.c.transmit();
    await settle();
    const s = h.c.getState();
    expect(s.draft).toBe("wait");
    expect(s.busyUntil).toBeGreaterThan(h.clock.now());
    expect(s.errorUntil).toBe(0);
    expect(statusView(s, h.clock.now()).code).not.toBe("ERROR");
  });

  it("restores draft, channel and tape after a reload", async () => {
    const h = setup(SEEN_ALL);
    await powerOn(h);
    h.c.setChannel("call");
    h.c.setDraft("kept");
    h.c.transmit();
    await settle();
    h.c.setDraft("next");
    h.c.flush();
    const again = createController({
      transport: createFakeTransport({ startDelayMs: 0 }),
      storage: h.storage,
      clock: manualClock(),
      vibrate: null,
      keyStore: null,
    });
    const s = again.getState();
    expect(s.draft).toBe("next");
    expect(s.channel).toBe("call");
    expect(s.tape.map((x) => x.kind)).toEqual(["sent"]);
    expect(s.flags.onboarded).toBe(true);
  });

  it("asks for airtime once per distinct wire length", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    let calls = 0;
    const counting: UiTransport = {
      ...fake,
      airtimeMs: (n, a) => {
        calls++;
        return fake.airtimeMs(n, a);
      },
    };
    const h = setup(SEEN_ALL, counting);
    await powerOn(h);
    h.c.setDraft("hi");
    await settle();
    expect(calls).toBe(1);
    h.c.setDraft("ab");
    h.c.setDraft("xy");
    await settle();
    expect(calls).toBe(1);
    h.c.setDraft("abc");
    expect(calls).toBe(2);
  });
});

describe("controller group wiring (crypto task 7.9)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const NAME = "Ridge";
  const record = (locked = true) => ({
    key: new Uint8Array(16).fill(9),
    nameBytes: new TextEncoder().encode(NAME),
    locked,
  });

  async function setupGroup(store: FakeKeyStore) {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const calls = recordCalls(fake);
    const clock = manualClock();
    const vibrations: (number | number[])[] = [];
    const c = createController({
      transport: fake,
      storage: memoryStorage(SEEN_ALL),
      clock,
      vibrate: (p) => vibrations.push(p),
      keyStore: store,
    });
    const h = { c, clock, storage: memoryStorage(), transport: fake };
    return { h, c, clock, fake, calls, vibrations };
  }

  it("keeps Transmit disabled while the Key_Store load is pending", async () => {
    const g = await setupGroup(createFakeKeyStore({ load: ["hang"] }));
    await powerOn(g.h);
    g.c.setDraft("hello");
    expect(g.c.getState().group.load).toBe("pending");
    expect(transmitState(g.c.getState())).toBe("disabled");
    g.c.transmit();
    await settle();
    expect(g.calls.sends).toHaveLength(0);
    expect(g.c.getState().draft).toBe("hello");
  });

  it("seals a Locked send and prints the Sent slip with the group", async () => {
    const g = await setupGroup(createFakeKeyStore({ record: record(true) }));
    await g.c.groupSettled();
    await powerOn(g.h);
    expect(g.c.getState().group.group).toMatchObject({ name: NAME });
    g.c.setDraft("locked hello");
    g.c.transmit();
    // A second tap during the async build is ignored (crypto 8.16).
    g.c.transmit();
    await settle();
    expect(g.calls.sends).toHaveLength(1);
    const sent = decodeFrame(g.calls.sends[0]?.wire ?? new Uint8Array());
    if (!sent.ok) throw new Error("decode sent");
    expect(sent.value.header.encrypted).toBe(true);
    const s = g.c.getState();
    expect(s.draft).toBe("");
    expect(s.tape.map((x) => x.kind)).toEqual(["sent"]);
    expect(s.tape[0]).toMatchObject({ kind: "sent", group: NAME, bytes: 12 });
    expect(s.group.txBusy).toBe(false);
    // No key byte reaches the UiState.
    expect(JSON.stringify(s)).not.toMatch(/9,9,9|"0":9/);
  });

  it("sends open with a group held open, with no Lock_Mark", async () => {
    const g = await setupGroup(createFakeKeyStore({ record: record(false) }));
    await g.c.groupSettled();
    await powerOn(g.h);
    g.c.setDraft("open hello");
    g.c.transmit();
    await settle();
    const sent = decodeFrame(g.calls.sends[0]?.wire ?? new Uint8Array());
    if (!sent.ok) throw new Error("decode sent");
    expect(sent.value.header.encrypted).toBe(false);
    expect(g.c.getState().tape[0]).not.toHaveProperty("group");
  });

  it("on a failed seal prints send-failed, shows ERROR, keeps the draft and sends nothing", async () => {
    const g = await setupGroup(createFakeKeyStore({ record: record(true) }));
    await g.c.groupSettled();
    await powerOn(g.h);
    failingSubtle("encrypt");
    g.c.setDraft("secret");
    g.c.transmit();
    await settle();
    const s = g.c.getState();
    expect(g.calls.sends).toHaveLength(0);
    expect(s.draft).toBe("secret");
    expect(statusView(s, g.clock.now()).code).toBe("ERROR");
    expect(s.tape).toMatchObject([
      { kind: "system", noticeKey: "send-failed" },
    ]);
    expect(s.group.txBusy).toBe(false);
  });

  it("asks for the airtime of the Locked frame length after the view changes", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const lengths: number[] = [];
    const counting: UiTransport = {
      ...fake,
      airtimeMs: (n, a) => {
        lengths.push(n);
        return fake.airtimeMs(n, a);
      },
    };
    const store = createFakeKeyStore({ record: record(false) });
    const clock = manualClock();
    const c = createController({
      transport: counting,
      storage: memoryStorage(SEEN_ALL),
      clock,
      vibrate: null,
      keyStore: store,
    });
    await c.groupSettled();
    await powerOn({ c, clock, storage: memoryStorage(), transport: counting });
    c.setDraft("a".repeat(41));
    expect(lengths).toEqual([53]);
    c.setSendLocked(true);
    await c.groupSettled();
    expect(c.getState().group.group?.locked).toBe(true);
    expect(lengths).toEqual([53, 69]);
  });

  it("routes Escape on key-create to cancel and on key-share to Stay", async () => {
    const g = await setupGroup(createFakeKeyStore({ record: record(true) }));
    await g.c.groupSettled();
    g.c.sheetOpen("key-create");
    g.c.createGroup("Other", false);
    await g.c.groupSettled();
    expect(g.c.getState().group.create.confirmReplace).toBe(true);
    g.c.sheetClose();
    expect(g.c.getState().sheet).toBeNull();
    expect(g.c.getState().group.create.confirmReplace).toBe(false);
    expect(g.c.getState().group.group).toMatchObject({ name: NAME });

    g.c.sheetOpen("key-share");
    g.c.askLeave();
    expect(g.c.getState().group.share.leave).toBe("confirm");
    g.c.sheetCloseIf("key-open"); // not the open Sheet: nothing happens
    expect(g.c.getState().sheet).toBe("key-share");
    g.c.sheetClose();
    const s = g.c.getState();
    expect(s.sheet).toBeNull();
    expect(s.group.share.leave).toBe("idle");
    expect(s.group.group).toMatchObject({ name: NAME });
  });

  it("a reconcile that leaves no group closes the Share sheet in the same render, quietly", async () => {
    const store = createFakeKeyStore({
      record: record(true),
      remove: ["late-commit"],
    });
    const g = await setupGroup(store);
    await g.c.groupSettled();
    await powerOn(g.h);
    g.c.setDraft("kept");
    g.c.sheetOpen("key-share");
    g.c.askLeave();
    g.c.leaveGroup();
    await settle();
    g.clock.advance(2000); // the delete reaches the time limit
    await settle();
    expect(g.c.getState().group.share.leave).toBe("failed");
    expect(g.c.getState().sheet).toBe("key-share");

    const renders: { sheet: string | null; group: boolean }[] = [];
    g.c.subscribe(() => {
      const s = g.c.getState();
      renders.push({ sheet: s.sheet, group: s.group.group !== null });
    });
    const connectBefore = g.c.getState().connectUntil;
    const vibrationsBefore = g.vibrations.length;
    const late = store.pendingLate()[0];
    if (!late) throw new Error("no late call");
    store.finishLate(late.id);
    await g.c.groupSettled();
    await settle();

    const s = g.c.getState();
    expect(s.group.group).toBeNull();
    expect(s.sheet).toBeNull();
    // Never a render with the bar and the Share sheet out of step.
    expect(renders.length).toBeGreaterThan(0);
    for (const r of renders) {
      expect(r.group === (r.sheet === "key-share")).toBe(true);
    }
    expect(
      s.tape.filter(
        (x) => x.kind === "system" && x.noticeKey === "key-store-corrected",
      ),
    ).toHaveLength(1);
    expect(g.vibrations.length).toBe(vibrationsBefore);
    expect(s.connectUntil).toBe(connectBefore);
    expect(s.draft).toBe("kept");
  });

  it("plays the key screech with the sending path, no slip and the draft kept", async () => {
    const g = await setupGroup(createFakeKeyStore({ record: record(true) }));
    await g.c.groupSettled();
    await powerOn(g.h);
    g.c.setDraft("draft stays");
    g.c.playScreech();
    await g.c.groupSettled();
    await settle();
    expect(g.calls.sends).toHaveLength(1);
    const wire = decodeFrame(g.calls.sends[0]?.wire ?? new Uint8Array());
    if (!wire.ok) throw new Error("decode screech");
    expect(wire.value.header.type).toBe(4);
    const s = g.c.getState();
    expect(s.tape).toHaveLength(0);
    expect(s.draft).toBe("draft stays");
    expect(s.group.share.screech).toBe("idle");
    expect(g.vibrations).toEqual([30]);
  });
});

describe("controller receive queue and key offers (crypto task 7.10)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const NAME = "Ridge";
  const RAW = new Uint8Array(16).fill(9);
  const HEARD = [40, 60, 40];

  async function groupKey(): Promise<CryptoKey> {
    const k = await importGroupKey(RAW);
    if (!k.ok) throw new Error("import");
    return k.value;
  }

  /** A sealed TEXT frame from another phone, under the group key. */
  async function sealedFrame(text: string): Promise<Frame> {
    const built = await buildSealedWire(text, await groupKey(), []);
    if (!built.ok) throw new Error("seal");
    const d = decodeFrame(built.value.wire);
    if (!d.ok) throw new Error("decode");
    return d.value;
  }

  /** A controlled `open`: each call waits until the test releases or rejects it. */
  function deferredOpen() {
    const calls: { release(): void; reject(): void }[] = [];
    const open: typeof openBody = (key, frame) =>
      new Promise((resolve, reject) => {
        calls.push({
          release: () => void openBody(key, frame).then(resolve),
          reject: () => reject(new Error("open")),
        });
      });
    return { open, calls };
  }

  async function setupRx(open?: typeof openBody) {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const sends = recordCalls(fake);
    const clock = manualClock();
    const vibrations: (number | number[])[] = [];
    const c = createController({
      transport: fake,
      storage: memoryStorage(SEEN_ALL),
      clock,
      vibrate: (p) => vibrations.push(p),
      keyStore: createFakeKeyStore({
        record: {
          key: RAW,
          nameBytes: new TextEncoder().encode(NAME),
          locked: true,
        },
      }),
      ...(open === undefined ? {} : { open }),
    });
    await c.groupSettled();
    await powerOn({ c, clock, storage: memoryStorage(), transport: fake });
    vibrations.length = 0;
    return { c, clock, fake, sends, vibrations };
  }

  it("prints slips in arrival order when opens finish out of order", async () => {
    const d = deferredOpen();
    const g = await setupRx(d.open);
    g.fake.injectFrame(await sealedFrame("first"), false);
    g.fake.injectFrame(await sealedFrame("second"), false);
    g.fake.injectFrame(heardFrame("third, open"), false);
    expect(d.calls).toHaveLength(2); // both opens started at arrival
    expect(g.c.getState().tape).toHaveLength(0);

    d.calls[1]?.release();
    await settle();
    expect(g.c.getState().tape).toHaveLength(0); // the second waits for the first

    d.calls[0]?.release();
    await settle();
    expect(g.c.getState().tape).toMatchObject([
      { kind: "locked", text: "first", group: NAME },
      { kind: "locked", text: "second", group: NAME },
      { kind: "heard", text: "third, open" },
    ]);
  });

  it("a rejected open prints Locked_No_Key and does not block later slips", async () => {
    const d = deferredOpen();
    const g = await setupRx(d.open);
    g.fake.injectFrame(await sealedFrame("lost"), false);
    g.fake.injectFrame(await sealedFrame("kept"), false);
    d.calls[1]?.release();
    d.calls[0]?.reject();
    await settle();
    const tape = g.c.getState().tape;
    expect(tape).toMatchObject([
      { kind: "locked-no-key" },
      { kind: "locked", text: "kept" },
    ]);
    expect(tape[0]).not.toHaveProperty("text");
  });

  it("gives one haptic and the CONNECT hold at arrival, none when the slip prints", async () => {
    const d = deferredOpen();
    const g = await setupRx(d.open);
    const frame = await sealedFrame("buzz once");
    g.fake.injectFrame(frame, false);
    expect(g.vibrations).toEqual([HEARD]);
    expect(statusView(g.c.getState(), g.clock.now()).code).toBe("CONNECT");
    expect(g.c.getState().tape).toHaveLength(0);

    // A copy heard while the open is pending: no open, no haptic, no slip (10.10).
    g.fake.injectFrame(frame, false);
    expect(d.calls).toHaveLength(1);

    d.calls[0]?.release();
    await settle();
    expect(g.c.getState().tape).toMatchObject([{ kind: "locked" }]);
    expect(g.vibrations).toEqual([HEARD]);
  });

  it("a KEY_OFFER goes through hearOffer: key-offer slip, one haptic, the offer Sheet", async () => {
    const g = await setupRx();
    const body = keyOfferBody(
      new Uint8Array(16).fill(5),
      new TextEncoder().encode("Shelter"),
    );
    if (!body.ok) throw new Error("body");
    const base = heardFrame("x");
    const offer: Frame = {
      header: { ...base.header, type: 4 },
      body: body.value,
    };
    g.fake.injectFrame(offer, false);
    expect(g.vibrations).toEqual([HEARD]);
    expect(statusView(g.c.getState(), g.clock.now()).code).toBe("CONNECT");
    expect(g.c.getState().tape).toMatchObject([
      { kind: "system", noticeKey: "key-offer", relay: { keyOffer: true } },
    ]);
    await g.c.groupSettled();
    await settle();
    const s = g.c.getState();
    expect(s.group.offer).toMatchObject({ name: "Shelter" });
    expect(s.sheet).toBe("key-offer");
    // Neither the slip nor the state holds a key byte.
    expect(JSON.stringify(s)).not.toMatch(/5,5,5|"0":5/);

    // A repeat of the Pending_Offer with a new Message_Key: one more haptic, no slip.
    const again = heardFrame("y");
    g.fake.injectFrame(
      { header: { ...again.header, type: 4 }, body: body.value },
      false,
    );
    expect(g.vibrations).toEqual([HEARD, HEARD]);
    expect(g.c.getState().tape).toHaveLength(1);

    // A bad name prints key-offer-bad and keeps the Pending_Offer.
    const bad = heardFrame("z");
    const badBody = new Uint8Array(17);
    badBody[16] = 0x01; // a control character is not a Valid_Group_Name
    g.fake.injectFrame(
      { header: { ...bad.header, type: 4 }, body: badBody },
      false,
    );
    expect(
      g.c.getState().tape.map((x) => x.kind === "system" && x.noticeKey),
    ).toEqual(["key-offer", "key-offer-bad"]);
    expect(g.c.getState().group.offer).toMatchObject({ name: "Shelter" });
  });

  it("passes on a locked slip with the heard body and no cipher call", async () => {
    const g = await setupRx();
    const frame = await sealedFrame("relay locked");
    g.fake.injectFrame(frame, false);
    await settle();
    const slip = g.c.getState().tape[0];
    if (!slip) throw new Error("no slip");
    expect(slip).toMatchObject({ kind: "locked", text: "relay locked" });
    expect(g.c.holdsWire(slip.id)).toBe(true);

    const subtle = globalThis.crypto.subtle;
    const spies = [
      vi.spyOn(subtle, "encrypt"),
      vi.spyOn(subtle, "decrypt"),
      vi.spyOn(subtle, "importKey"),
    ];
    g.c.passOn(slip.id);
    await settle();
    for (const s of spies) expect(s).not.toHaveBeenCalled();

    expect(g.sends.sends).toHaveLength(1);
    const sent = decodeFrame(g.sends.sends[0]?.wire ?? new Uint8Array());
    if (!sent.ok) throw new Error("decode sent");
    expect(sent.value.header.hop).toBe(frame.header.hop + 1);
    expect(sent.value.header.encrypted).toBe(true);
    expect([...sent.value.body]).toEqual([...frame.body]);
    expect(g.c.getState().tape[0]).toMatchObject({ passedOn: true });

    // A second tap sends nothing.
    g.c.passOn(slip.id);
    await settle();
    expect(g.sends.sends).toHaveLength(1);
  });
});

describe("Listen for key (crypto 6.7 to 6.9)", () => {
  function withListenCalls() {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const calls: boolean[] = [];
    const set = fake.setListening.bind(fake);
    fake.setListening = (on) => {
      calls.push(on);
      return set(on);
    };
    return { h: setup(SEEN_ALL, fake), calls };
  }

  it("calls setListening(true) once, presses a released latch and closes the Key_Join_Sheet", async () => {
    const { h, calls } = withListenCalls();
    await powerOn(h);
    h.c.latchTap(); // release the latch
    expect(h.c.getState().latchPressed).toBe(false);
    calls.length = 0;
    h.c.sheetOpen("key-join");
    h.c.listenForKey();
    expect(calls).toEqual([true]);
    expect(h.c.getState().latchPressed).toBe(true);
    expect(h.c.getState().sheet).toBeNull();
  });

  it("calls it once also when listening is already on", async () => {
    const { h, calls } = withListenCalls();
    await powerOn(h);
    calls.length = 0;
    h.c.sheetOpen("key-join");
    h.c.listenForKey();
    expect(calls).toEqual([true]);
    expect(h.c.getState().latchPressed).toBe(true);
  });

  it("does nothing while the power is off", () => {
    const { h, calls } = withListenCalls();
    h.c.sheetOpen("key-join");
    h.c.listenForKey();
    expect(calls).toEqual([]);
    expect(h.c.getState().sheet).toBe("key-join");
  });
});

// Crypto task 7.12. Already covered above, not repeated here:
// - Transmit disabled while the load is pending (7.9, 11.6, first case)
// - Escape on key-create and key-share, Stay routing (7.9, 16.7)
// - late leave delete closes the Sheet in the same render, one slip, haptic and hold
//   unchanged, draft kept (7.9, 14.18, 14.23)
// - no slip and draft kept for a screech (7.9, 4.9)
// - pass-on of a locked slip makes no encrypt, decrypt or importKey call (7.10, 17.5)
describe("controller group examples (crypto task 7.12)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const NAME = "Ridge";
  const HEARD = [40, 60, 40];
  const record = (locked = true) => ({
    key: new Uint8Array(16).fill(9),
    nameBytes: new TextEncoder().encode(NAME),
    locked,
  });

  async function rig(store: FakeKeyStore, on = true, wait = true) {
    const fake = createFakeTransport({ startDelayMs: 0 });
    const calls = recordCalls(fake);
    const clock = manualClock();
    const vibrations: (number | number[])[] = [];
    const c = createController({
      transport: fake,
      storage: memoryStorage(SEEN_ALL),
      clock,
      vibrate: (p) => vibrations.push(p),
      keyStore: store,
    });
    if (wait) await c.groupSettled();
    const h = { c, clock, storage: memoryStorage(), transport: fake };
    if (on) await powerOn(h);
    vibrations.length = 0;
    return { c, clock, fake, calls, vibrations, h };
  }

  function offerFrame(): Frame {
    const body = keyOfferBody(
      new Uint8Array(16).fill(5),
      new TextEncoder().encode("Shelter"),
    );
    if (!body.ok) throw new Error("body");
    const base = heardFrame("x");
    return { header: { ...base.header, type: 4 }, body: body.value };
  }

  async function hearOffer(g: Awaited<ReturnType<typeof rig>>) {
    g.fake.injectFrame(offerFrame(), false);
    await g.c.groupSettled();
    await settle();
    expect(g.c.getState().sheet).toBe("key-offer");
    expect(g.c.getState().group.offer).toMatchObject({ name: "Shelter" });
  }

  it("a created group is Locked, saved, and still there after a reload (1.x, 14.25)", async () => {
    const store = createFakeKeyStore();
    const a = await rig(store, false);
    a.c.sheetOpen("key-create");
    a.c.createGroup(NAME, false);
    await a.c.groupSettled();
    await settle();
    expect(a.c.getState().group.group).toMatchObject({
      name: NAME,
      locked: true,
    });
    const saved = store.record();
    expect(saved?.locked).toBe(true);
    expect(new TextDecoder().decode(saved?.nameBytes)).toBe(NAME);

    const b = await rig(store, false);
    expect(b.c.getState().group.load).toBe("done");
    expect(b.c.getState().group.group).toMatchObject({
      name: NAME,
      locked: true,
    });
  });

  it("a second tap on Join group joins once: one joined slip, one save, one join haptic (6.4, 16.4)", async () => {
    const store = createFakeKeyStore();
    const g = await rig(store);
    await hearOffer(g);
    g.vibrations.length = 0;
    g.c.joinGroup();
    g.c.joinGroup();
    await g.c.groupSettled();
    await settle();
    g.c.joinGroup(); // a third tap after the join finds no offer
    await settle();

    const s = g.c.getState();
    expect(s.group.group).toMatchObject({ name: "Shelter" });
    expect(s.sheet).toBeNull();
    expect(
      s.tape.filter((x) => x.kind === "system" && x.noticeKey === "joined"),
    ).toHaveLength(1);
    expect(
      store.log.filter((e) => e.op === "save" && e.phase === "start"),
    ).toHaveLength(1);
    expect(g.vibrations).toEqual([[...JOIN_PATTERN]]);
  });

  it("the join haptic differs from the send and receive haptics (16.1, 16.2, 16.4)", async () => {
    const g = await rig(createFakeKeyStore({ record: record(false) }));
    g.c.setDraft("hi");
    g.c.transmit();
    await settle();
    expect(g.vibrations).toEqual([30]);
    g.vibrations.length = 0;

    g.fake.injectFrame(heardFrame("from afar"), false);
    expect(g.vibrations).toEqual([HEARD]);
    g.vibrations.length = 0;

    await hearOffer(g);
    g.vibrations.length = 0;
    g.c.joinGroup();
    await g.c.groupSettled();
    await settle();
    expect(g.vibrations).toEqual([[...JOIN_PATTERN]]);
    expect([...JOIN_PATTERN]).not.toEqual(HEARD);
    expect([...JOIN_PATTERN]).not.toEqual([30]);
  });

  it("Escape and a scrim tap both ignore the offer and close the Sheet (16.7)", async () => {
    for (const close of [
      (c: Awaited<ReturnType<typeof rig>>["c"]) => c.sheetClose(),
      (c: Awaited<ReturnType<typeof rig>>["c"]) => c.sheetCloseIf("key-offer"),
    ]) {
      const g = await rig(createFakeKeyStore());
      await hearOffer(g);
      close(g.c);
      const s = g.c.getState();
      expect(s.sheet).toBeNull();
      expect(s.group.offer).toBeNull();
      expect(s.group.group).toBeNull();
    }
  });

  it("a scrim tap on key-create cancels a pending replace, and on key-share is Stay", async () => {
    const g = await rig(createFakeKeyStore({ record: record(true) }));
    g.c.sheetOpen("key-create");
    g.c.createGroup("Other", false);
    await g.c.groupSettled();
    expect(g.c.getState().group.create.confirmReplace).toBe(true);
    g.c.sheetCloseIf("key-create");
    expect(g.c.getState().sheet).toBeNull();
    expect(g.c.getState().group.create.confirmReplace).toBe(false);

    g.c.sheetOpen("key-share");
    g.c.askLeave();
    g.c.sheetCloseIf("key-share");
    const s = g.c.getState();
    expect(s.sheet).toBeNull();
    expect(s.group.share.leave).toBe("idle");
    expect(s.group.group).toMatchObject({ name: NAME });
  });

  it("the key screech sends nothing on Call or while a send is on air (4.5, 4.6)", async () => {
    const g = await rig(createFakeKeyStore({ record: record(true) }));
    g.c.setChannel("call");
    g.c.playScreech();
    await g.c.groupSettled();
    await settle();
    expect(g.calls.sends).toHaveLength(0);
    expect(g.c.getState().group.share.screech).toBe("idle");

    g.c.setChannel("room");
    g.c.setDraft("on air");
    g.c.transmit();
    g.c.playScreech(); // the Transmit is still building or sending
    await g.c.groupSettled();
    await settle();
    expect(g.calls.sends).toHaveLength(1);
    const sent = decodeFrame(g.calls.sends[0]?.wire ?? new Uint8Array());
    if (!sent.ok) throw new Error("decode sent");
    expect(sent.value.header.type).toBe(0); // the message, not a screech
    expect(g.c.getState().group.share.screech).toBe("idle");
  });

  it("Transmit stays disabled until the Key_Store load ends, then enables (11.6)", async () => {
    const store = createFakeKeyStore({
      record: record(true),
      load: ["late-commit"],
    });
    const g = await rig(store, true, false);
    g.c.setDraft("wait");
    expect(g.c.getState().group.load).toBe("pending");
    expect(transmitState(g.c.getState())).toBe("disabled");

    const late = store.pendingLate()[0];
    if (!late) throw new Error("no late load");
    store.finishLate(late.id);
    await g.c.groupSettled();
    await settle();
    expect(g.c.getState().group.load).toBe("done");
    expect(transmitState(g.c.getState())).toBe("default");
  });

  it("a frame heard while the power is off starts no CONNECT hold (14.25)", async () => {
    const fake = createFakeTransport({ startDelayMs: 0 });
    let deliver: Parameters<UiTransport["subscribe"]>[0] | null = null;
    const subscribe = fake.subscribe.bind(fake);
    fake.subscribe = (l) => {
      deliver = l;
      return subscribe(l);
    };
    const c = createController({
      transport: fake,
      storage: memoryStorage(SEEN_ALL),
      clock: manualClock(),
      vibrate: null,
      keyStore: createFakeKeyStore({ record: record(true) }),
    });
    await c.groupSettled();
    expect(c.getState().power).toBe("off");
    const built = await buildSealedWire(
      "ghost",
      await (async () => {
        const k = await importGroupKey(new Uint8Array(16).fill(9));
        if (!k.ok) throw new Error("import");
        return k.value;
      })(),
      [],
    );
    if (!built.ok) throw new Error("seal");
    const d = decodeFrame(built.value.wire);
    if (!d.ok) throw new Error("decode");
    const before = c.getState().connectUntil;
    const send = deliver as unknown as ((e: unknown) => void) | null;
    if (!send) throw new Error("no listener");
    send({
      kind: "frame",
      wire: built.value.wire,
      frame: d.value,
      atFrame: 1,
      ownEcho: false,
    });
    expect(c.getState().connectUntil).toBe(before);
    expect(statusView(c.getState(), c.now()).code).not.toBe("CONNECT");
  });

  it("a late leave that committed changes no LED or Status_Window and keeps the draft (14.18, 14.23)", async () => {
    const store = createFakeKeyStore({
      record: record(true),
      remove: ["late-commit"],
    });
    const g = await rig(store);
    g.c.setDraft("kept");
    g.c.sheetOpen("key-share");
    g.c.askLeave();
    g.c.leaveGroup();
    await settle();
    g.clock.advance(2000);
    await settle();
    expect(g.c.getState().sheet).toBe("key-share");

    const before = statusView(g.c.getState(), g.clock.now());
    const late = store.pendingLate()[0];
    if (!late) throw new Error("no late call");
    store.finishLate(late.id);
    await g.c.groupSettled();
    await settle();

    const s = g.c.getState();
    expect(s.group.group).toBeNull(); // the bar is Open
    expect(s.sheet).toBeNull();
    expect(statusView(s, g.clock.now())).toEqual(before);
    expect(s.draft).toBe("kept");
    expect(
      s.tape.filter(
        (x) => x.kind === "system" && x.noticeKey === "key-store-corrected",
      ),
    ).toHaveLength(1);
  });
});
