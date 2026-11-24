import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame } from "../../protocol/index";
import {
  encodeLocation,
  frameKey,
  makeFrames,
  messageKey,
} from "../../protocol/index";
import {
  type Action,
  CLOSED_MAX,
  classifyFrame,
  commitSealed,
  EMPTY_RECEIVE,
  type ReceiveState,
  receiveFrame,
} from "./receive";
import type { Slip } from "./tape";

const enc = new TextEncoder();
const TAG = new Uint8Array(16).fill(0xa5);

function idOf(n: number): Uint8Array {
  const id = new Uint8Array(8);
  new DataView(id.buffer).setUint32(4, n);
  return id;
}

function hexOf(id: Uint8Array): string {
  return Array.from(id, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sealed TEXT frames. The body is a stand-in ciphertext: the text plus a fake tag. */
function sealed(
  id: Uint8Array,
  parts: string[],
  opts: { hop?: number; ttl?: number } = {},
): Frame[] {
  const made = makeFrames(
    {
      type: 0,
      encrypted: true,
      hop: opts.hop ?? 0,
      ttl: opts.ttl ?? 3,
      messageId: id,
    },
    parts.map((p) => new Uint8Array([...enc.encode(p), ...TAG])),
  );
  if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
  return made.value;
}

function frameOf(
  id: Uint8Array,
  body: Uint8Array,
  opts: { type?: number; encrypted?: boolean } = {},
): Frame {
  const made = makeFrames(
    {
      type: (opts.type ?? 0) as 0,
      encrypted: opts.encrypted ?? false,
      hop: 1,
      ttl: 3,
      messageId: id,
    },
    [body],
  );
  if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
  return made.value[0] as Frame;
}

function classify(rs: ReceiveState, frame: Frame, ownEcho = false) {
  return classifyFrame(rs, { frame, ownEcho, atMs: 5 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("classifyFrame", () => {
  it("own echo: none, state unchanged", () => {
    const [f] = sealed(idOf(1), ["hi"]);
    const r = classify(EMPTY_RECEIVE, f as Frame, true);
    expect(r.action).toEqual({ kind: "none" });
    expect(r.next).toBe(EMPTY_RECEIVE);
  });

  it("sealed TEXT: marks seen with messageKey before any async work, and a copy is a duplicate", () => {
    const f = sealed(idOf(2), ["hi"])[0] as Frame;
    const r = classify(EMPTY_RECEIVE, f);
    expect(r.action).toEqual({ kind: "sealed", frame: f });
    expect(r.next.seen).toEqual([messageKey(f.header.messageId, 0)]);
    // A second copy heard while the first openBody is still pending.
    const again = classify(r.next, { ...f, header: { ...f.header, hop: 4 } });
    expect(again.action).toEqual({ kind: "none" });
    expect(again.next).toBe(r.next);
  });

  it("KEY_OFFER: key-offer action, marked seen; an own echo of it is none", () => {
    const f = frameOf(idOf(3), new Uint8Array(20).fill(9), { type: 4 });
    const r = classify(EMPTY_RECEIVE, f);
    expect(r.action).toEqual({ kind: "key-offer", frame: f });
    expect(r.next.seen).toEqual([frameKey(f)]);
    expect(classify(EMPTY_RECEIVE, f, true).action).toEqual({ kind: "none" });
  });

  it("encrypted non-TEXT single frame keeps the Unreadable_Notice and holds the wire", () => {
    const f = frameOf(idOf(4), new Uint8Array(20), {
      type: 5,
      encrypted: true,
    });
    const r = classify(EMPTY_RECEIVE, f);
    expect(r.action).toEqual({
      kind: "slip",
      slip: {
        kind: "system",
        id: frameKey(f),
        at: 5,
        noticeKey: "unreadable",
        relay: { hop: 1, ttl: 3, multi: false, keyOffer: false },
      },
      holdsWire: true,
    });
  });

  it("open TEXT gives the same slip as receiveFrame", () => {
    const f = frameOf(idOf(5), enc.encode("hello"));
    const r = classify(EMPTY_RECEIVE, f);
    const legacy = receiveFrame(EMPTY_RECEIVE, {
      frame: f,
      ownEcho: false,
      atMs: 5,
    });
    expect(r.action).toEqual({
      kind: "slip",
      slip: legacy.slip,
      holdsWire: legacy.holdsWire,
    });
    expect(r.next).toEqual(legacy.next);
  });
});

describe("commitSealed: single frame", () => {
  it("opened: one Locked slip with text, plaintext bytes, hop, group and relay meta", () => {
    const f = sealed(idOf(6), ["Shelter B"], { hop: 2 })[0] as Frame;
    const c = commitSealed(EMPTY_RECEIVE, {
      frame: f,
      opened: enc.encode("Shelter B\u0007"),
      group: "Harbor",
      atMs: 9,
    });
    expect(c.slip).toEqual({
      kind: "locked",
      id: frameKey(f),
      at: 9,
      text: "Shelter B",
      bytes: 10,
      hop: 2,
      group: "Harbor",
      relay: { hop: 2, ttl: 3, multi: false, keyOffer: false },
    });
    expect(c.holdsWire).toBe(true);
  });

  it("holdsWire follows canRelay: no hops left or hop 15 holds nothing", () => {
    const noTtl = sealed(idOf(7), ["a"], { ttl: 0 })[0] as Frame;
    const top = sealed(idOf(8), ["a"], { hop: 15 })[0] as Frame;
    for (const frame of [noTtl, top]) {
      for (const opened of [enc.encode("a"), null]) {
        const c = commitSealed(EMPTY_RECEIVE, {
          frame,
          opened,
          group: "G",
          atMs: 0,
        });
        expect(c.holdsWire).toBe(false);
      }
    }
  });

  it("failed open or no Active_Group: Locked_No_Key slip with no text and no TextDecoder call", () => {
    const decode = vi.spyOn(TextDecoder.prototype, "decode");
    const f = sealed(idOf(9), ["secret"], { hop: 3 })[0] as Frame;
    for (const group of ["Harbor", null]) {
      const c = commitSealed(EMPTY_RECEIVE, {
        frame: f,
        opened: null,
        group,
        atMs: 1,
      });
      expect(c.slip).toEqual({
        kind: "locked-no-key",
        id: frameKey(f),
        at: 1,
        hop: 3,
        relay: { hop: 3, ttl: 3, multi: false, keyOffer: false },
      });
      expect(c.holdsWire).toBe(true);
      expect(c.next).toBe(EMPTY_RECEIVE);
    }
    expect(decode).not.toHaveBeenCalled();
  });
});

describe("commitSealed: multi-frame", () => {
  const id = idOf(10);
  const parts = ["Water at ", "the school ", "gym"];
  const frames = sealed(id, parts);
  const msgHex = hexOf(id);

  function run(
    order: number[],
    openedFor: (i: number) => Uint8Array | null,
    rs: ReceiveState = EMPTY_RECEIVE,
  ): { rs: ReceiveState; slips: (Slip | null)[]; actions: Action[] } {
    let cur = rs;
    const slips: (Slip | null)[] = [];
    const actions: Action[] = [];
    for (const i of order) {
      const frame = frames[i] as Frame;
      const r = classify(cur, frame);
      cur = r.next;
      actions.push(r.action);
      if (r.action.kind !== "sealed") continue;
      const c = commitSealed(cur, {
        frame,
        opened: openedFor(i),
        group: "Harbor",
        atMs: i,
      });
      cur = c.next;
      expect(c.holdsWire).toBe(false);
      slips.push(c.slip);
    }
    return { rs: cur, slips, actions };
  }

  it("prints one Locked slip only after the last chunk opens, in any order", () => {
    const { rs, slips } = run([2, 0, 1], (i) => enc.encode(parts[i] as string));
    expect(slips.slice(0, 2)).toEqual([null, null]);
    expect(slips[2]).toMatchObject({
      kind: "locked",
      id: msgHex,
      text: parts.join(""),
      bytes: enc.encode(parts.join("")).length,
      group: "Harbor",
      relay: { multi: true },
    });
    expect(rs.partial).toEqual({});
    expect(rs.closed).toEqual([msgHex]);
  });

  it("partial holds opened chunks only, never a sealed body", () => {
    const { rs } = run([0], (i) => enc.encode(parts[i] as string));
    const kept = rs.partial[msgHex] ?? [];
    expect(kept).toHaveLength(1);
    expect(kept[0]?.body).toEqual(enc.encode(parts[0] as string));
  });

  it("first failure prints one Locked_No_Key slip, drops opened chunks, and later frames print nothing", () => {
    const decode = vi.spyOn(TextDecoder.prototype, "decode");
    const { rs, slips, actions } = run([0, 1, 2], (i) =>
      i === 1 ? null : enc.encode(parts[i] as string),
    );
    expect(slips).toEqual([
      null,
      {
        kind: "locked-no-key",
        id: msgHex,
        at: 1,
        hop: 0,
        relay: { hop: 0, ttl: 3, multi: true, keyOffer: false },
      },
    ]);
    // Frame 2 never reached openBody: the classifier saw the closed id.
    expect(actions[2]).toEqual({ kind: "none" });
    expect(rs.partial).toEqual({});
    expect(rs.closed).toEqual([msgHex]);
    expect(decode).not.toHaveBeenCalled();
  });

  it("a frame classified before the failure but committed after it prints nothing", () => {
    let rs = EMPTY_RECEIVE;
    const a = classify(rs, frames[0] as Frame);
    rs = a.next;
    const b = classify(rs, frames[1] as Frame);
    rs = b.next;
    expect(a.action.kind).toBe("sealed");
    expect(b.action.kind).toBe("sealed");
    const fail = commitSealed(rs, {
      frame: frames[0] as Frame,
      opened: null,
      group: null,
      atMs: 0,
    });
    expect(fail.slip?.kind).toBe("locked-no-key");
    const late = commitSealed(fail.next, {
      frame: frames[1] as Frame,
      opened: enc.encode(parts[1] as string),
      group: "Harbor",
      atMs: 1,
    });
    expect(late.slip).toBeNull();
    expect(late.next).toBe(fail.next);
  });

  it("closed is capped at CLOSED_MAX with the newest kept", () => {
    let rs = EMPTY_RECEIVE;
    let last = "";
    for (let n = 0; n < CLOSED_MAX + 5; n++) {
      const mid = idOf(1000 + n);
      const f = sealed(mid, ["a", "b"])[0] as Frame;
      rs = commitSealed(rs, {
        frame: f,
        opened: null,
        group: null,
        atMs: n,
      }).next;
      last = hexOf(mid);
    }
    expect(rs.closed).toHaveLength(CLOSED_MAX);
    expect(rs.closed[CLOSED_MAX - 1]).toBe(last);
    expect(rs.closed).not.toContain(hexOf(idOf(1000)));
  });
});

describe("receiveFrame (no key)", () => {
  it("encrypted TEXT prints Locked_No_Key, never unreadable; KEY_OFFER prints nothing", () => {
    const f = sealed(idOf(20), ["x"])[0] as Frame;
    const r = receiveFrame(EMPTY_RECEIVE, {
      frame: f,
      ownEcho: false,
      atMs: 0,
    });
    expect(r.slip?.kind).toBe("locked-no-key");
    expect(r.holdsWire).toBe(true);

    const offer = frameOf(idOf(21), new Uint8Array(20), { type: 4 });
    const o = receiveFrame(EMPTY_RECEIVE, {
      frame: offer,
      ownEcho: false,
      atMs: 0,
    });
    expect(o.slip).toBeNull();
    expect(o.holdsWire).toBe(false);
  });
});

describe("quick frames (types 1 to 3)", () => {
  const loc = encodeLocation({ lat: 6.4612, lon: 3.4031, accuracyM: 9 });
  if (!loc.ok) throw new Error("encodeLocation");
  const locBody = loc.value;

  function quick(
    n: number,
    type: 1 | 2 | 3,
    body: Uint8Array,
    encrypted = false,
  ): Frame {
    return frameOf(idOf(n), body, { type, encrypted });
  }

  it("plain SOS: sos slip, holdsWire true", () => {
    const r = classify(EMPTY_RECEIVE, quick(10, 3, enc.encode("help")));
    expect(r.action.kind).toBe("slip");
    if (r.action.kind !== "slip") return;
    expect(r.action.slip).toMatchObject({ kind: "sos", text: "help", hop: 1 });
    expect(r.action.holdsWire).toBe(true);
  });

  it("plain SAFE and LOCATION print their kinds", () => {
    const s = classify(EMPTY_RECEIVE, quick(11, 2, new Uint8Array(0)));
    expect(s.action).toMatchObject({ kind: "slip", slip: { kind: "safe" } });
    const l = classify(EMPTY_RECEIVE, quick(12, 1, locBody));
    expect(l.action).toMatchObject({
      kind: "slip",
      slip: { kind: "location" },
      holdsWire: true,
    });
  });

  it("a plain LOCATION with a short body prints the unreadable notice and keeps holdsWire", () => {
    const r = classify(EMPTY_RECEIVE, quick(13, 1, new Uint8Array(3)));
    expect(r.action).toMatchObject({
      kind: "slip",
      slip: { kind: "system", noticeKey: "unreadable" },
      holdsWire: true,
    });
  });

  it("holdsWire is false when ttl is 0", () => {
    const made = makeFrames(
      { type: 3, encrypted: false, hop: 1, ttl: 0, messageId: idOf(14) },
      [new Uint8Array(0)],
    );
    if (!made.ok) throw new Error("makeFrames");
    const r = classify(EMPTY_RECEIVE, made.value[0] as Frame);
    expect(r.action).toMatchObject({ kind: "slip", holdsWire: false });
  });

  it("dedupe and own echo print nothing", () => {
    const f = quick(15, 3, enc.encode("x"));
    const first = classify(EMPTY_RECEIVE, f);
    expect(first.action.kind).toBe("slip");
    expect(classify(first.next, f).action).toEqual({ kind: "none" });
    expect(classify(EMPTY_RECEIVE, f, true).action).toEqual({ kind: "none" });
  });

  it("sealed quick frames wait for openBody (type stays hidden)", () => {
    for (const t of [1, 2, 3] as const) {
      const f = quick(20 + t, t, new Uint8Array([...locBody, ...TAG]), true);
      const r = classify(EMPTY_RECEIVE, f);
      expect(r.action).toEqual({ kind: "sealed", frame: f });
    }
  });

  it("sealed, not opened: locked-no-key with no text or place, holdsWire true", () => {
    for (const t of [1, 2, 3] as const) {
      const f = quick(30 + t, t, new Uint8Array([...locBody, ...TAG]), true);
      const c = classify(EMPTY_RECEIVE, f);
      const r = commitSealed(c.next, {
        frame: f,
        opened: null,
        group: null,
        atMs: 5,
      });
      expect(r.slip).toMatchObject({ kind: "locked-no-key", hop: 1 });
      expect(r.slip && "text" in r.slip).toBe(false);
      expect(r.slip && "place" in r.slip).toBe(false);
      expect(r.holdsWire).toBe(true);
    }
  });

  it("sealed, opened: quick kind with the Lock_Mark group", () => {
    const sos = quick(
      40,
      3,
      new Uint8Array([...enc.encode("hi"), ...TAG]),
      true,
    );
    const a = commitSealed(EMPTY_RECEIVE, {
      frame: sos,
      opened: enc.encode("hi"),
      group: "Shelter 4",
      atMs: 5,
    });
    expect(a.slip).toMatchObject({
      kind: "sos",
      text: "hi",
      group: "Shelter 4",
    });
    expect(a.holdsWire).toBe(true);

    const l = quick(41, 1, new Uint8Array([...locBody, ...TAG]), true);
    const b = commitSealed(EMPTY_RECEIVE, {
      frame: l,
      opened: locBody,
      group: "Shelter 4",
      atMs: 5,
    });
    expect(b.slip).toMatchObject({ kind: "location", group: "Shelter 4" });

    const s = quick(42, 2, new Uint8Array(TAG), true);
    const c = commitSealed(EMPTY_RECEIVE, {
      frame: s,
      opened: new Uint8Array(0),
      group: "Shelter 4",
      atMs: 5,
    });
    expect(c.slip).toMatchObject({ kind: "safe", bytes: 0 });
  });

  it("sealed, opened LOCATION with a short plaintext: unreadable notice", () => {
    const l = quick(43, 1, new Uint8Array([...TAG, 1, 2]), true);
    const r = commitSealed(EMPTY_RECEIVE, {
      frame: l,
      opened: new Uint8Array(2),
      group: "G",
      atMs: 5,
    });
    expect(r.slip).toMatchObject({ kind: "system", noticeKey: "unreadable" });
  });

  it("receiveFrame (no key) turns a sealed SOS into locked-no-key", () => {
    const f = quick(44, 3, new Uint8Array([...enc.encode("a"), ...TAG]), true);
    const r = receiveFrame(EMPTY_RECEIVE, {
      frame: f,
      ownEcho: false,
      atMs: 1,
    });
    expect(r.slip).toMatchObject({ kind: "locked-no-key" });
  });

  it("invalid UTF-8 in a Note still prints a slip", () => {
    const r = classify(
      EMPTY_RECEIVE,
      quick(45, 2, new Uint8Array([0xff, 0xfe])),
    );
    expect(r.action).toMatchObject({ kind: "slip", slip: { kind: "safe" } });
  });
});
