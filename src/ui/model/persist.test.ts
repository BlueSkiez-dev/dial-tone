import { describe, expect, it } from "vitest";
import {
  createStore,
  parseSaved,
  type SavedState,
  type StorageLike,
  serialize,
  storedSlip,
  type Timer,
} from "./persist";
import { type Slip, TAPE_MAX } from "./tape";

const flags = {
  onboarded: true,
  micWasGranted: false,
  firstPowerShown: true,
  groupHint: "Shelter 4",
};

function fakeTimer(): Timer & { fire(): void; pending: number } {
  let fn: (() => void) | null = null;
  return {
    set(f) {
      fn = f;
      return 1;
    },
    clear() {
      fn = null;
    },
    fire() {
      const f = fn;
      fn = null;
      f?.();
    },
    get pending() {
      return fn ? 1 : 0;
    },
  };
}

function memStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

describe("parseSaved", () => {
  it("drops a bad slip and keeps the others", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { kind: "heard", id: "a", at: 1, text: "hi", hop: 1 },
        { kind: "bogus", id: "b", at: 2 },
        { kind: "heard", id: "c", at: 3, text: "x", hop: 99 },
        { kind: "update-ready", id: "d", at: 4 },
      ],
      draft: "d",
      channel: "call",
      flags,
    });
    const s = parseSaved(raw);
    expect(s?.tape.map((t) => t.id)).toEqual(["a", "d"]);
    expect(s?.channel).toBe("call");
  });

  it("recomputes bytes and returns null for junk", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [{ kind: "heard", id: "a", at: 1, text: "é", hop: 0, bytes: 99 }],
    });
    const s = parseSaved(raw);
    expect(s?.tape[0]).toMatchObject({ bytes: 2 });
    expect(s?.channel).toBe("room");
    expect(parseSaved("not json")).toBeNull();
    expect(parseSaved(null)).toBeNull();
    expect(parseSaved('{"v":2}')).toBeNull();
  });

  it("accepts the unreadable and relay-failed notice keys", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { kind: "system", id: "a", at: 1, noticeKey: "unreadable" },
        { kind: "system", id: "b", at: 2, noticeKey: "relay-failed" },
        { kind: "system", id: "c", at: 3, noticeKey: "nope" },
      ],
    });
    expect(parseSaved(raw)?.tape.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("keeps passedOn only when it is true and never drops the slip", () => {
    const mk = (id: string, passedOn: unknown) => ({
      kind: "heard",
      id,
      at: 1,
      text: "hi",
      hop: 1,
      passedOn,
    });
    const raw = JSON.stringify({
      v: 1,
      tape: [
        mk("t", true),
        mk("f", false),
        mk("s", "true"),
        mk("n", 1),
        {
          kind: "system",
          id: "y",
          at: 2,
          noticeKey: "unreadable",
          passedOn: true,
        },
        {
          kind: "system",
          id: "z",
          at: 3,
          noticeKey: "unreadable",
          passedOn: 0,
        },
      ],
    });
    const tape = parseSaved(raw)?.tape ?? [];
    expect(tape.map((t) => t.id)).toEqual(["t", "f", "s", "n", "y", "z"]);
    const flagged = tape.filter((t) => "passedOn" in t).map((t) => t.id);
    expect(flagged).toEqual(["t", "y"]);
  });

  it("storedSlip drops relay metadata and a false passedOn", () => {
    const relay = { hop: 1, ttl: 2, multi: false, keyOffer: false };
    const heard = {
      kind: "heard" as const,
      id: "a",
      at: 1,
      text: "hi",
      bytes: 2,
      hop: 1,
      relay,
    };
    expect(storedSlip(heard)).toEqual({ ...heard, relay: undefined });
    expect("relay" in storedSlip(heard)).toBe(false);
    expect(storedSlip({ ...heard, passedOn: true })).toMatchObject({
      passedOn: true,
    });
    const raw = serialize({
      tape: [{ ...heard, passedOn: true }],
      draft: "",
      channel: "room",
      flags,
    });
    expect(raw).not.toContain("relay");
    expect(raw).toContain('"passedOn":true');
  });

  it("loads locked and locked-no-key slips with only the listed fields", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [
        {
          kind: "locked",
          id: "a",
          at: 1,
          text: "é",
          bytes: 99,
          hop: 2,
          group: "Shelter 4",
          passedOn: true,
          extra: "x",
        },
        {
          kind: "locked-no-key",
          id: "b",
          at: 2,
          hop: 3,
          text: "secret",
          bytes: 6,
          group: "Shelter 4",
          passedOn: "true",
        },
      ],
    });
    expect(parseSaved(raw)?.tape).toEqual([
      {
        kind: "locked",
        id: "a",
        at: 1,
        text: "é",
        bytes: 2,
        hop: 2,
        group: "Shelter 4",
        passedOn: true,
      },
      { kind: "locked-no-key", id: "b", at: 2, hop: 3 },
    ]);
  });

  it("drops locked slips with a missing or invalid group or a bad hop", () => {
    const ok = { kind: "locked", at: 1, text: "hi", hop: 0, group: "Ridge" };
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { ...ok, id: "keep" },
        { ...ok, id: "nogroup", group: undefined },
        { ...ok, id: "empty", group: "" },
        { ...ok, id: "ctrl", group: "a\u0000b" },
        { ...ok, id: "long", group: "x".repeat(33) },
        { ...ok, id: "num", group: 7 },
        { ...ok, id: "hop", hop: 16 },
        { kind: "locked-no-key", id: "nkhop", at: 1, hop: -1 },
        { kind: "locked-no-key", id: "nkkeep", at: 1, hop: 15 },
      ],
    });
    expect(parseSaved(raw)?.tape.map((t) => t.id)).toEqual(["keep", "nkkeep"]);
  });

  it("keeps a valid group on a sent slip and drops an invalid one", () => {
    const sent = {
      kind: "sent",
      at: 1,
      text: "hi",
      mode: "call",
      airtimeMs: 2000,
    };
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { ...sent, id: "open" },
        { ...sent, id: "locked", group: "Ridge ✓" },
        { ...sent, id: "bad", group: " Ridge" },
        { ...sent, id: "null", group: null },
      ],
    });
    const tape = parseSaved(raw)?.tape ?? [];
    expect(tape.map((t) => t.id)).toEqual(["open", "locked"]);
    expect("group" in (tape[0] ?? {})).toBe(false);
    expect(tape[1]).toMatchObject({ group: "Ridge ✓" });
  });

  it("drops any slip with an array-valued field", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { kind: "heard", id: "a", at: 1, text: "hi", hop: 1, extra: [1] },
        { kind: "locked-no-key", id: "b", at: 1, hop: 1, text: [104, 105] },
        { kind: "locked", id: "c", at: 1, text: "x", hop: 0, group: ["R"] },
        { kind: "system", id: "d", at: 1, noticeKey: "joined", relay: [] },
        { kind: "update-ready", id: "e", at: 1, k: [] },
        { kind: "update-ready", id: "f", at: 1 },
      ],
    });
    expect(parseSaved(raw)?.tape.map((t) => t.id)).toEqual(["f"]);
  });

  it("accepts the crypto notice keys and validates detail on joined, left and key-gone", () => {
    const keys = [
      "key-offer",
      "key-offer-bad",
      "key-offer-same",
      "joined",
      "left",
      "key-not-saved",
      "key-may-be-cleared",
      "key-gone",
      "key-store-corrected",
    ];
    const accepted = JSON.stringify({
      v: 1,
      tape: keys.map((noticeKey, i) => ({
        kind: "system",
        id: `k${i}`,
        at: i,
        noticeKey,
      })),
    });
    expect(parseSaved(accepted)?.tape.length).toBe(keys.length);

    const raw = JSON.stringify({
      v: 1,
      tape: [
        { kind: "system", id: "j", at: 1, noticeKey: "joined", detail: "R" },
        { kind: "system", id: "l", at: 2, noticeKey: "left", detail: "" },
        { kind: "system", id: "g", at: 3, noticeKey: "key-gone", detail: 4 },
        {
          kind: "system",
          id: "m",
          at: 4,
          noticeKey: "key-may-be-cleared",
          detail: "R",
        },
      ],
    });
    expect(parseSaved(raw)?.tape).toEqual([
      { kind: "system", id: "j", at: 1, noticeKey: "joined", detail: "R" },
      { kind: "system", id: "m", at: 4, noticeKey: "key-may-be-cleared" },
    ]);
  });

  it("loads key-store-corrected with no detail, ignores a stored detail and still drops unknown keys", () => {
    const raw = JSON.stringify({
      v: 1,
      tape: [
        { kind: "system", id: "a", at: 1, noticeKey: "key-store-corrected" },
        {
          kind: "system",
          id: "b",
          at: 2,
          noticeKey: "key-store-corrected",
          detail: "Ridge",
        },
        {
          kind: "system",
          id: "c",
          at: 3,
          noticeKey: "key-store-fixed",
          detail: "Ridge",
        },
      ],
    });
    const tape = parseSaved(raw)?.tape;
    expect(tape).toEqual([
      { kind: "system", id: "a", at: 1, noticeKey: "key-store-corrected" },
      { kind: "system", id: "b", at: 2, noticeKey: "key-store-corrected" },
    ]);
    expect(tape?.some((s) => "detail" in s)).toBe(false);

    const slip = {
      kind: "system" as const,
      id: "r",
      at: 5,
      noticeKey: "key-store-corrected" as const,
    };
    const round = serialize({
      tape: [slip],
      draft: "",
      channel: "room",
      flags,
    });
    expect(parseSaved(round)?.tape).toEqual([slip]);
  });

  it("storedSlip drops relay metadata from locked and locked-no-key slips", () => {
    const relay = { hop: 1, ttl: 2, multi: false, keyOffer: false };
    const locked = {
      kind: "locked" as const,
      id: "a",
      at: 1,
      text: "hi",
      bytes: 2,
      hop: 1,
      group: "Ridge",
      relay,
    };
    const noKey = {
      kind: "locked-no-key" as const,
      id: "b",
      at: 2,
      hop: 1,
      relay,
      passedOn: true as const,
    };
    expect("relay" in storedSlip(locked)).toBe(false);
    expect(storedSlip(noKey)).toEqual({
      kind: "locked-no-key",
      id: "b",
      at: 2,
      hop: 1,
      passedOn: true,
    });
    const raw = serialize({
      tape: [locked, noKey],
      draft: "",
      channel: "room",
      flags,
    });
    expect(raw).not.toContain("relay");
    expect(parseSaved(raw)?.tape).toEqual([
      storedSlip(locked),
      storedSlip(noKey),
    ]);
  });

  it("keeps a valid Group_Hint, including a 32-byte one", () => {
    const max = "é".repeat(16);
    for (const hint of ["Shelter 4", max, null]) {
      const raw = serialize({
        tape: [],
        draft: "",
        channel: "room",
        flags: { ...flags, groupHint: hint },
      });
      expect(parseSaved(raw)?.flags.groupHint).toBe(hint);
    }
  });

  it("loads an invalid Group_Hint as null without dropping the other flags", () => {
    const bad: unknown[] = [
      undefined,
      null,
      7,
      true,
      ["Shelter"],
      { n: "Shelter" },
      "",
      " Shelter",
      "Shelter\t",
      "a\u0000b",
      "a\u0085b",
      "é".repeat(17),
      "x".repeat(33),
      "x\ud800",
    ];
    for (const groupHint of bad) {
      const raw = JSON.stringify({
        v: 1,
        flags: {
          onboarded: true,
          micWasGranted: true,
          firstPowerShown: true,
          groupHint,
        },
      });
      expect(parseSaved(raw)?.flags, String(groupHint)).toEqual({
        onboarded: true,
        micWasGranted: true,
        firstPowerShown: true,
        groupHint: null,
      });
    }
  });

  it("cuts the tape to TAPE_MAX keeping the newest", () => {
    const tape = Array.from({ length: TAPE_MAX + 5 }, (_, i) => ({
      kind: "update-ready",
      id: `s${i}`,
      at: i,
    }));
    const s = parseSaved(JSON.stringify({ v: 1, tape }));
    expect(s?.tape.length).toBe(TAPE_MAX);
    expect(s?.tape[TAPE_MAX - 1]?.id).toBe(`s${TAPE_MAX + 4}`);
  });
});

describe("createStore", () => {
  const state: SavedState = {
    tape: [{ kind: "update-ready", id: "u", at: 5 }],
    draft: "hello",
    channel: "quiet",
    flags,
  };

  it("debounces writes and loads them back", () => {
    const storage = memStorage();
    const timer = fakeTimer();
    const store = createStore(storage, { timer, enabled: true });
    store.save(state);
    store.save(state);
    expect(storage.data.size).toBe(0);
    timer.fire();
    expect(createStore(storage, { enabled: true }).load()).toEqual(state);
    expect(parseSaved(serialize(state))).toEqual(state);
  });

  it("disabled: flags and channel persist, tape and draft do not", () => {
    const storage = memStorage();
    const store = createStore(storage, { timer: fakeTimer(), enabled: false });
    store.save(state);
    store.flush();
    expect([...storage.data.keys()].sort()).toEqual([
      "dialtone.v1.channel",
      "dialtone.v1.flags",
    ]);
    const loaded = store.load();
    expect(loaded?.flags).toEqual(flags);
    expect(loaded?.tape).toEqual([]);
  });

  it("disabled: the Group_Hint is still written and loads back", () => {
    const storage = memStorage();
    const store = createStore(storage, { timer: fakeTimer(), enabled: false });
    store.save({ ...state, flags: { ...flags, groupHint: "Ridge ✓" } });
    store.flush();
    const saved = JSON.parse(storage.data.get("dialtone.v1.flags") ?? "null");
    expect(saved.groupHint).toBe("Ridge ✓");
    expect(createStore(storage, { enabled: false }).load()?.flags).toEqual({
      ...flags,
      groupHint: "Ridge ✓",
    });
  });

  it("swallows storage exceptions", () => {
    const bad: StorageLike = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
    };
    const store = createStore(bad, { timer: fakeTimer(), enabled: true });
    expect(store.load()).toBeNull();
    expect(() => {
      store.save(state);
      store.flush();
    }).not.toThrow();
  });
});

describe("quick slips in storage", () => {
  const place = { lat: 6.4612, lon: 3.4031, accuracyM: 12 };
  const sentLoc: Slip = {
    kind: "sent",
    id: "s1",
    at: 1,
    text: "gate",
    bytes: 4,
    mode: "room",
    airtimeMs: 1800,
    quick: "location",
    place,
  };
  const heardLoc: Slip = {
    kind: "location",
    id: "h1",
    at: 2,
    text: "well",
    bytes: 11,
    hop: 1,
    place,
    near: { kind: "away", meters: 1200, bearing: 45 },
  };

  function roundTrip(tape: Slip[]): readonly Slip[] {
    const saved: SavedState = {
      tape,
      draft: "",
      channel: "room",
      flags,
    };
    const raw = serialize(saved);
    const parsed = parseSaved(raw);
    if (!parsed) throw new Error("parse");
    return parsed.tape;
  }

  it("a sent LOCATION is stored without place or near", () => {
    const raw = serialize({
      tape: [sentLoc],
      draft: "",
      channel: "room",
      flags,
    });
    expect(raw).not.toContain("place");
    expect(raw).not.toContain("6.4612");
    const [back] = roundTrip([sentLoc]);
    expect(back).toMatchObject({ kind: "sent", quick: "location" });
    expect(back && "place" in back).toBe(false);
  });

  it("a heard LOCATION keeps its place and drops near", () => {
    const [back] = roundTrip([heardLoc]);
    expect(back).toMatchObject({ kind: "location", place });
    expect(back && "near" in back).toBe(false);
    expect(
      serialize({ tape: [heardLoc], draft: "", channel: "room", flags }),
    ).not.toContain("near");
  });

  it("sos and safe slips round-trip", () => {
    const sos: Slip = {
      kind: "sos",
      id: "a",
      at: 1,
      text: "help",
      bytes: 4,
      hop: 3,
    };
    const safe: Slip = {
      kind: "safe",
      id: "b",
      at: 1,
      text: "",
      bytes: 0,
      hop: 0,
      group: "Shelter 4",
    };
    expect(roundTrip([sos, safe])).toEqual([sos, safe]);
  });

  it("drops a slip with an invalid quick value or an invalid place", () => {
    const wire = (tape: unknown[]) =>
      parseSaved(
        JSON.stringify({ v: 1, tape, draft: "", channel: "room", flags }),
      );
    const base = { id: "x", at: 1, text: "t", hop: 1 };
    const sent = {
      kind: "sent",
      id: "x",
      at: 1,
      text: "t",
      mode: "room",
      airtimeMs: 10,
    };
    const r = wire([
      { ...sent, quick: "panic" },
      { ...base, kind: "location", place: { ...place, lat: 91 } },
      { ...base, kind: "location", place: { ...place, lon: -181 } },
      { ...base, kind: "location", place: { ...place, accuracyM: 1.5 } },
      { ...base, kind: "location" },
      { ...base, kind: "sos", hop: 16 },
      { ...base, id: "ok", kind: "sos" },
    ]);
    expect(r?.tape.map((s) => s.id)).toEqual(["ok"]);
  });
});
