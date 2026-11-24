import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeLocation } from "../protocol";
import {
  decodeWire,
  FIX,
  heardQuick,
  heardSealedQuick,
  manualReader,
  quickRig,
  settle,
  VIBRATE_HEARD,
  VIBRATE_SOS,
} from "./controller.quick.harness";
import { LOCATE_MS, STALE_MS } from "./model/staging";
import { statusView, transmitState } from "./model/status";
import { createPositionReader } from "./position-reader";

const OK0 = { kind: "ok", delayMs: 0 } as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("quick actions: staging and clearing", () => {
  it("stages SAFE, sends nothing, and clears back to the draft", async () => {
    const r = await quickRig();
    r.c.setDraft("on the roof");
    r.c.stageSafe();
    expect(r.c.getState().staging).toEqual({ type: "safe" });
    expect(r.c.getState().flash?.key).toBe("staged-safe");
    r.c.clearStage();
    expect(r.c.getState().staging).toBeNull();
    expect(r.c.getState().draft).toBe("on the roof");
    expect(r.sends).toHaveLength(0);
  });

  it("stages LOCATION with a fix, and SAFE replaces it", async () => {
    const r = await quickRig({ script: { ...OK0, fix: FIX } });
    r.c.stageLocation();
    await settle();
    r.clock.advance(0);
    await settle();
    const st = r.c.getState().staging;
    expect(st).toMatchObject({ type: "location", reading: false });
    expect(st?.type === "location" ? st.position : null).toMatchObject(FIX);
    r.c.stageSafe();
    expect(r.c.getState().staging).toEqual({ type: "safe" });
    expect(r.sends).toHaveLength(0);
  });

  it("does nothing while powered off", async () => {
    const r = await quickRig({ off: true });
    r.c.stageSafe();
    r.c.stageLocation();
    expect(r.c.getState().staging).toBeNull();
    expect(r.reads()).toBe(0);
  });

  it("power off clears staging and sends no transport.start for quick actions", async () => {
    const r = await quickRig({ script: { kind: "pending" } });
    const startsAfterPowerOn = r.starts();
    r.c.stageLocation();
    r.c.stageSafe();
    r.c.stageLocation();
    expect(r.starts()).toBe(startsAfterPowerOn);
    r.c.powerTap();
    await settle();
    expect(r.c.getState().staging).toBeNull();
  });
});

describe("quick actions: Location read", () => {
  it("reads once per tap, with a 30 s limit, never on power-on", async () => {
    const r = await quickRig({ script: { kind: "pending" } });
    expect(r.reads()).toBe(0);
    r.c.stageLocation();
    expect(r.reads()).toBe(1);
    expect(r.readOpts[0]).toEqual({ timeoutMs: LOCATE_MS });
    // A second tap while reading is not a new read.
    r.c.stageLocation();
    expect(r.reads()).toBe(1);
    r.c.cancelLocate();
    r.c.stageLocation();
    expect(r.reads()).toBe(2);
  });

  it("starts no read for power-on, hearing a LOCATION, mode, channel or Transmit", async () => {
    const r = await quickRig({
      script: { kind: "pending" },
      group: { locked: true },
    });
    r.fake.injectFrame(heardQuick("location", "here"), false);
    r.c.setChannel("call");
    r.c.setSendLocked(false);
    await r.c.groupSettled();
    r.c.setDraft("hello");
    r.c.transmit();
    await settle();
    expect(r.reads()).toBe(0);
  });

  it("calls getCurrentPosition once and never watchPosition", async () => {
    const getCurrentPosition = vi.fn();
    const watchPosition = vi.fn();
    vi.stubGlobal("navigator", {
      geolocation: { getCurrentPosition, watchPosition },
    });
    vi.stubGlobal("isSecureContext", true);
    const clockRig = await quickRig({ off: true });
    // A rig with the real reader on the same manual clock.
    const { createController } = await import("./controller");
    const { createFakeTransport } = await import("./fake-transport");
    const c = createController({
      transport: createFakeTransport({ startDelayMs: 0 }),
      storage: null,
      clock: clockRig.clock,
      vibrate: null,
      keyStore: null,
      positionReader: createPositionReader(clockRig.clock),
    });
    c.powerTap();
    await settle();
    clockRig.clock.advance(600);
    await settle();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    c.stageLocation();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition.mock.calls[0]?.[2]).toEqual({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: LOCATE_MS,
    });
    c.cancelLocate();
    expect(watchPosition).not.toHaveBeenCalled();
    c.dispose();
  });

  it("accepts a fix inside the 30 s window", async () => {
    const m = manualReader();
    const r = await quickRig({ reader: m.reader });
    r.c.stageLocation();
    r.clock.advance(LOCATE_MS - 1);
    m.reads[0]?.resolve({ ok: true, value: FIX });
    await settle();
    const st = r.c.getState().staging;
    expect(st?.type === "location" ? st.position : null).toMatchObject(FIX);
  });

  it("drops a fix that arrives at 30 s or later", async () => {
    const m = manualReader();
    const r = await quickRig({ reader: m.reader });
    r.c.stageLocation();
    r.clock.advance(LOCATE_MS);
    m.reads[0]?.resolve({ ok: true, value: FIX });
    await settle();
    const st = r.c.getState().staging;
    expect(st?.type === "location" ? st.position : "x").toBeNull();
  });

  it("times out at 30 s with a notice, no position and no retry", async () => {
    const r = await quickRig({ script: { kind: "pending" } });
    r.c.stageLocation();
    r.clock.advance(LOCATE_MS - 1);
    await settle();
    expect(r.c.getState().staging).toMatchObject({ reading: true });
    r.clock.advance(1);
    await settle();
    expect(r.c.getState().staging).toBeNull();
    expect(r.c.getState().tape).toMatchObject([
      { kind: "system", noticeKey: "location-timeout" },
    ]);
    expect(r.reads()).toBe(1);
  });

  it("DENIED prints a notice and shows ERROR", async () => {
    const r = await quickRig({ script: { kind: "denied", delayMs: 0 } });
    r.c.stageLocation();
    r.clock.advance(0);
    await settle();
    expect(r.c.getState().tape).toMatchObject([
      { kind: "system", noticeKey: "location-denied" },
    ]);
    expect(statusView(r.c.getState(), r.clock.now()).code).toBe("ERROR");
  });

  it("Cancel announces, prints no slip, shows no ERROR, keeps the read quiet", async () => {
    const r = await quickRig({ script: { kind: "pending" } });
    r.c.stageLocation();
    expect(statusView(r.c.getState(), r.clock.now()).cancelable).toBe(true);
    r.c.cancelLocate();
    await settle();
    const s = r.c.getState();
    expect(s.staging).toBeNull();
    expect(s.flash?.key).toBe("search-cancelled");
    expect(s.tape).toHaveLength(0);
    expect(statusView(s, r.clock.now()).code).not.toBe("ERROR");
    expect(statusView(s, r.clock.now()).cancelable).toBe(false);
  });
});

describe("quick actions: stale position and the Transmit gate", () => {
  async function withPosition(note = "") {
    const r = await quickRig({ script: { ...OK0, fix: FIX } });
    r.c.setDraft(note);
    r.c.stageLocation();
    await settle();
    r.clock.advance(0);
    await settle();
    return r;
  }

  it("Transmit while reading announces and sends and reads nothing more", async () => {
    const r = await quickRig({ script: { kind: "pending" } });
    r.c.stageLocation();
    expect(transmitState(r.c.getState(), r.clock.now())).toBe("soft");
    r.c.transmit();
    await settle();
    expect(r.c.getState().flash?.key).toBe("still-finding");
    expect(r.sends).toHaveLength(0);
    expect(r.reads()).toBe(1);
  });

  it("Transmit with no position (failed read, nothing staged) sends nothing", async () => {
    const r = await quickRig({ script: { kind: "unavailable", delayMs: 0 } });
    r.c.stageLocation();
    r.clock.advance(0);
    await settle();
    r.c.transmit();
    await settle();
    expect(r.sends).toHaveLength(0);
  });

  it("a position one ms short of STALE_MS still sends", async () => {
    const r = await withPosition();
    r.clock.advance(STALE_MS - 1);
    r.c.transmit();
    await settle();
    expect(r.sends).toHaveLength(1);
  });

  it("at STALE_MS the position is stale: Transmit sends nothing, announces once, reads nothing", async () => {
    const r = await withPosition();
    r.clock.advance(STALE_MS);
    await settle();
    const st = r.c.getState().staging;
    expect(st?.type === "location" ? st.stale : false).toBe(true);
    expect(statusView(r.c.getState(), r.clock.now()).hintKey).toBe(
      "position-old",
    );
    expect(transmitState(r.c.getState(), r.clock.now())).toBe("soft");
    r.c.transmit();
    await settle();
    expect(r.c.getState().flash?.key).toBe("position-old");
    expect(r.sends).toHaveLength(0);
    expect(r.reads()).toBe(1);
    expect(r.c.getState().staging).not.toBeNull();
  });

  it("the age timer refreshes without reading a position", async () => {
    const r = await withPosition();
    let renders = 0;
    r.c.subscribe(() => {
      renders++;
    });
    r.clock.advance(30_000);
    r.clock.advance(30_000);
    expect(renders).toBeGreaterThanOrEqual(2);
    expect(r.reads()).toBe(1);
  });

  it("a failed read keeps the earlier position", async () => {
    const m = manualReader();
    const r = await quickRig({ reader: m.reader });
    r.c.stageLocation();
    m.reads[0]?.resolve({ ok: true, value: FIX });
    await settle();
    r.c.stageLocation();
    m.reads[1]?.resolve({ ok: false, error: { code: "UNAVAILABLE" } });
    await settle();
    const st = r.c.getState().staging;
    expect(st?.type === "location" ? st.position : null).toMatchObject(FIX);
    expect(st).toMatchObject({ reading: false });
  });
});

describe("quick actions: quick send", () => {
  it("sends a staged SAFE with the Note, then clears draft and staging", async () => {
    const r = await quickRig();
    r.c.setDraft("all ok");
    r.c.stageSafe();
    r.c.transmit();
    await settle();
    expect(r.sends).toHaveLength(1);
    const f = decodeWire(r.sends[0]?.wire);
    expect(f.header).toMatchObject({
      type: 2,
      encrypted: false,
      hop: 0,
      ttl: 3,
    });
    expect(new TextDecoder().decode(f.body)).toBe("all ok");
    const s = r.c.getState();
    expect(s.draft).toBe("");
    expect(s.staging).toBeNull();
    expect(s.tape[0]).toMatchObject({
      kind: "sent",
      quick: "safe",
      text: "all ok",
      bytes: 6,
    });
    expect(r.vibrations).toContain(30);
  });

  it("sends a staged LOCATION; the Sent slip has the place, storage has none", async () => {
    const fix = { lat: 12.3456, lon: 45.6789, accuracyM: 12 };
    const r = await quickRig({ script: { ...OK0, fix } });
    r.c.setDraft("shelter B");
    r.c.stageLocation();
    await settle();
    r.clock.advance(0);
    await settle();
    r.c.transmit();
    await settle();
    expect(r.sends).toHaveLength(1);
    const f = decodeWire(r.sends[0]?.wire);
    expect(f.header).toMatchObject({ type: 1, encrypted: false, ttl: 3 });
    const loc = decodeLocation(f.body);
    if (!loc.ok) throw new Error("decode");
    expect(Math.abs(loc.value.lat - fix.lat)).toBeLessThan(1e-4);
    expect(new TextDecoder().decode(loc.value.note)).toBe("shelter B");
    const slip = r.c.getState().tape[0];
    expect(slip).toMatchObject({
      kind: "sent",
      quick: "location",
      place: fix,
    });
    expect(r.c.getState().staging).toBeNull();
    r.c.flush();
    const stored = [...r.storage.data.values()].join("\n");
    expect(stored).not.toContain("12.3456");
    expect(stored).not.toContain("45.6789");
    expect(stored).not.toContain("place");
  });

  it("seals SAFE in Locked mode", async () => {
    const r = await quickRig({ group: { locked: true } });
    r.c.stageSafe();
    r.c.transmit();
    await settle();
    expect(decodeWire(r.sends[0]?.wire).header.encrypted).toBe(true);
    expect(r.c.getState().tape[0]).toMatchObject({
      kind: "sent",
      quick: "safe",
      group: "Ridge",
    });
  });

  it("a Note over the limit prints a notice and sends nothing, keeping staging", async () => {
    const r = await quickRig();
    r.c.stageSafe();
    r.c.setDraft("a".repeat(129));
    r.c.transmit();
    await settle();
    expect(r.sends).toHaveLength(0);
    expect(r.c.getState().staging).toEqual({ type: "safe" });
  });
});

describe("quick actions: SOS only through the guard", () => {
  it("a hold of 1999 ms sends nothing, 2000 ms sends one plain SOS with TTL 7", async () => {
    const r = await quickRig();
    r.c.sosPointer("down");
    r.clock.advance(1999);
    await settle();
    expect(r.sends).toHaveLength(0);
    r.c.sosPointer("up");
    await settle();
    expect(r.sends).toHaveLength(0);

    r.c.sosPointer("cancel");
    r.c.sosPointer("down");
    r.clock.advance(2000);
    await settle();
    expect(r.sends).toHaveLength(1);
    const f = decodeWire(r.sends[0]?.wire);
    expect(f.header).toMatchObject({
      type: 3,
      encrypted: false,
      ttl: 7,
      hop: 0,
    });
    // The click after a completed pointer hold opens no window.
    r.c.sosPointer("up");
    r.c.sosPointer("click");
    await settle();
    expect(r.sends).toHaveLength(1);
    expect(r.c.getState().sos.confirmUntil).toBeNull();
  });

  it("clicks, key presses and a cancelled hold send nothing", async () => {
    const r = await quickRig();
    r.c.sosPointer("click");
    r.c.sosKey("down");
    r.c.sosKey("repeat");
    r.c.sosKey("up");
    r.c.sosPointer("down");
    r.clock.advance(500);
    r.c.sosPointer("cancel");
    r.clock.advance(10_000);
    await settle();
    expect(r.sends).toHaveLength(0);
  });

  it("tap then Send now inside the window sends one SOS", async () => {
    const r = await quickRig();
    r.c.sosPointer("click");
    expect(r.c.getState().sos.confirmUntil).not.toBeNull();
    expect(r.c.getState().flash?.key).toBe("sos-confirm-open");
    r.clock.advance(4999);
    r.c.sosConfirm();
    await settle();
    expect(r.sends).toHaveLength(1);
    expect(decodeWire(r.sends[0]?.wire).header.type).toBe(3);
  });

  it("Send now at 5000 ms finds the window closed", async () => {
    const r = await quickRig();
    r.c.sosPointer("click");
    r.clock.advance(5000);
    r.c.sosConfirm();
    await settle();
    expect(r.sends).toHaveLength(0);
    expect(r.c.getState().flash?.key).toBe("sos-confirm-closed");
  });

  it("the confirm flashes never change the visible hint", async () => {
    const r = await quickRig();
    const before = statusView(r.c.getState(), r.clock.now()).hintKey;
    r.c.sosPointer("click");
    const during = statusView(r.c.getState(), r.clock.now());
    expect(during.hintKey).toBe(before);
    expect(during.sosOpen).toBe(false);
  });

  it("an SOS in Locked mode goes out plain, with the Note", async () => {
    const r = await quickRig({ group: { locked: true } });
    r.c.setDraft("need water");
    r.c.sosPointer("click");
    r.c.sosConfirm();
    await settle();
    expect(r.sends).toHaveLength(1);
    const f = decodeWire(r.sends[0]?.wire);
    expect(f.header).toMatchObject({ type: 3, encrypted: false });
    expect(new TextDecoder().decode(f.body)).toBe("need water");
    expect(r.c.getState().draft).toBe("");
    expect(r.c.getState().tape[0]).toMatchObject({
      kind: "sent",
      quick: "sos",
    });
    expect(r.c.getState().tape[0]).not.toHaveProperty("group");
  });

  it("an SOS cancels a pending read and sends only the SOS", async () => {
    const m = manualReader();
    const r = await quickRig({ reader: m.reader });
    r.c.setDraft("help");
    r.c.stageLocation();
    r.c.sosPointer("click");
    r.c.sosConfirm();
    await settle();
    expect(m.reads[0]?.cancelled).toBe(true);
    expect(r.sends).toHaveLength(1);
    expect(decodeWire(r.sends[0]?.wire).header.type).toBe(3);
  });

  it("an SOS does nothing while powered off", async () => {
    const r = await quickRig({ off: true });
    r.c.sosPointer("click");
    r.c.sosConfirm();
    await settle();
    expect(r.sends).toHaveLength(0);
  });
});

describe("quick actions: receive cues", () => {
  it("a plain SOS gives one SOS vibration and the SOS hint", async () => {
    const r = await quickRig();
    r.fake.injectFrame(heardQuick("sos", "trapped"), false);
    await settle();
    expect(r.vibrations).toEqual([VIBRATE_SOS]);
    expect(r.c.getState().tape[0]).toMatchObject({ kind: "sos" });
    expect(statusView(r.c.getState(), r.clock.now()).hintKey).toBe("sos-heard");
  });

  it("an opened sealed SOS gives one SOS vibration", async () => {
    const r = await quickRig({ group: { locked: true } });
    r.fake.injectFrame(await heardSealedQuick("sos", "locked sos"), false);
    await settle();
    expect(r.vibrations).toEqual([VIBRATE_SOS]);
    expect(r.c.getState().tape[0]).toMatchObject({
      kind: "sos",
      group: "Ridge",
    });
  });

  it("a sealed SOS with no key gives one heard vibration and no SOS vibration", async () => {
    const r = await quickRig();
    r.fake.injectFrame(await heardSealedQuick("sos", "secret"), false);
    await settle();
    expect(r.vibrations).toEqual([VIBRATE_HEARD]);
    expect(r.c.getState().tape[0]).toMatchObject({ kind: "locked-no-key" });
  });

  it("a duplicate SOS gives no second cue", async () => {
    const r = await quickRig();
    const f = heardQuick("sos", "once");
    r.fake.injectFrame(f, false);
    r.fake.injectFrame(f, false);
    await settle();
    expect(r.vibrations).toEqual([VIBRATE_SOS]);
    expect(r.c.getState().tape).toHaveLength(1);
  });

  it("SAFE and LOCATION give one heard vibration each", async () => {
    const r = await quickRig();
    r.fake.injectFrame(heardQuick("safe", "fine"), false);
    r.fake.injectFrame(heardQuick("location", "here"), false);
    await settle();
    expect(r.vibrations).toEqual([VIBRATE_HEARD, VIBRATE_HEARD]);
  });
});

describe("quick actions: distance line", () => {
  it("shows distance and direction from the own position", async () => {
    const own = { lat: 10, lon: 10, accuracyM: 5 };
    const r = await quickRig({ script: { ...OK0, fix: own } });
    r.c.stageLocation();
    await settle();
    r.clock.advance(0);
    await settle();
    // About 1,112 m due north of the own position.
    r.fake.injectFrame(
      heardQuick("location", "", { lat: 10.01, lon: 10, accuracyM: 5 }),
      false,
    );
    await settle();
    const slip = r.c.getState().tape.find((s) => s.kind === "location");
    if (slip?.kind !== "location") throw new Error("no location slip");
    expect(slip.near?.kind).toBe("away");
    if (slip.near?.kind === "away") {
      expect(Math.abs(slip.near.meters - 1112)).toBeLessThan(10);
      expect(Math.min(slip.near.bearing, 360 - slip.near.bearing)).toBeLessThan(
        1,
      );
    }
  });

  it("has no distance line without an own position", async () => {
    const r = await quickRig();
    r.fake.injectFrame(heardQuick("location", "far"), false);
    await settle();
    const slip = r.c.getState().tape[0];
    expect(slip).toMatchObject({ kind: "location" });
    expect(slip).not.toHaveProperty("near");
  });

  it("forgets the own position at power off", async () => {
    const own = { lat: 10, lon: 10, accuracyM: 5 };
    const r = await quickRig({ script: { ...OK0, fix: own } });
    r.c.stageLocation();
    await settle();
    r.clock.advance(0);
    await settle();
    r.c.powerTap();
    await settle();
    r.c.powerTap();
    await settle();
    r.clock.advance(600);
    await settle();
    r.fake.injectFrame(heardQuick("location", "x"), false);
    await settle();
    const slip = r.c.getState().tape.find((s) => s.kind === "location");
    expect(slip).toBeDefined();
    expect(slip).not.toHaveProperty("near");
  });
});
