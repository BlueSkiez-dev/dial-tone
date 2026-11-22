import { describe, expect, it, vi } from "vitest";
import * as protocol from "../../protocol/index";
import {
  createFakeKeyStore,
  type FakeKeyStore,
  type FakeOp,
} from "./fake-key-store";
import {
  createGroupService,
  type GroupEffects,
  type GroupView,
  JOIN_PATTERN,
  sendModeOf,
} from "./group-model";
import type { GroupRecord, Timer } from "./key-store-port";
import type { SheetId } from "./reducer";
import type { Slip } from "./tape";

// The real importGroupKey, wrapped so a test can count calls (the second Join tap).
vi.mock("../../protocol/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../protocol/index")>();
  return { ...actual, importGroupKey: vi.fn(actual.importGroupKey) };
});
const importSpy = vi.mocked(protocol.importGroupKey);

/** Number of calls of `op` the fake store has started. */
function starts(store: FakeKeyStore, op: FakeOp): number {
  return store.log.filter((e) => e.op === op && e.phase === "start").length;
}

/** Waits until the fake store has started `n` calls of `op`, so the guard's timer is set. */
async function started(store: FakeKeyStore, op: FakeOp, n = 1): Promise<void> {
  await vi.waitFor(() => {
    expect(starts(store, op)).toBe(n);
  });
}

/** Holds every pending handle; `fire` runs them all. */
function fakeTimer(): Timer & { fire(): void } {
  const handles = new Map<number, () => void>();
  let seq = 0;
  return {
    set(fn) {
      handles.set(++seq, fn);
      return seq;
    },
    clear(h) {
      handles.delete(h as number);
    },
    fire() {
      const fns = [...handles.values()];
      handles.clear();
      for (const fn of fns) fn();
    },
  };
}

interface Recorder {
  readonly effects: GroupEffects;
  readonly views: GroupView[];
  readonly slips: Slip[];
  readonly hints: (string | null)[];
  readonly sheets: SheetId[];
  /** "close" for sheetClose, "close-if:<id>" for sheetCloseIf. */
  readonly closes: string[];
  readonly patterns: (number | number[])[];
  readonly wires: Uint8Array[];
  /** What the next `send` calls return. */
  sendResult: "ok" | "busy" | "failed";
  vibrations: number;
  /**
   * Every effect call in call order: `hint:<name|null>`, `slip:<notice key or kind>`,
   * `open:<id>`, `close`, `close-if:<id>`, `vibrate`, `listen:<on>`, `send` and
   * `view:<group name|none>`.
   */
  readonly events: string[];
  last(): GroupView;
}

function recorder(): Recorder {
  const r: Recorder = {
    views: [],
    slips: [],
    hints: [],
    sheets: [],
    closes: [],
    patterns: [],
    wires: [],
    events: [],
    sendResult: "ok",
    vibrations: 0,
    last() {
      const v = r.views[r.views.length - 1];
      if (v === undefined) throw new Error("no view yet");
      return v;
    },
    effects: {
      hintSet: (name) => {
        r.events.push(`hint:${name}`);
        r.hints.push(name);
      },
      slip: (slip) => {
        r.events.push(
          `slip:${slip.kind === "system" ? slip.noticeKey : slip.kind}`,
        );
        r.slips.push(slip);
      },
      sheetOpen: (id) => {
        r.events.push(`open:${id}`);
        r.sheets.push(id);
      },
      sheetClose: () => {
        r.events.push("close");
        r.closes.push("close");
      },
      sheetCloseIf: (id) => {
        r.events.push(`close-if:${id}`);
        r.closes.push(`close-if:${id}`);
      },
      vibrate: (pattern) => {
        r.events.push("vibrate");
        r.vibrations++;
        r.patterns.push(pattern);
      },
      listen: (on) => {
        r.events.push(`listen:${on}`);
      },
      send: (wire) => {
        r.events.push("send");
        r.wires.push(wire);
        return Promise.resolve(r.sendResult);
      },
      view: (v) => {
        r.events.push(`view:${v.group?.name ?? "none"}`);
        r.views.push(v);
      },
    },
  };
  return r;
}

const enc = new TextEncoder();
function rec(name: string, fill: number, locked = true): GroupRecord {
  return {
    key: new Uint8Array(16).fill(fill),
    nameBytes: enc.encode(name),
    locked,
  };
}

function service(store: FakeKeyStore, hint: string | null = null) {
  const r = recorder();
  const timer = fakeTimer();
  const svc = createGroupService({
    store,
    timer,
    hint,
    effects: r.effects,
    now: () => 1000,
  });
  return { svc, r, timer };
}

function noticeKeys(r: Recorder): string[] {
  return r.slips.map((s) => (s.kind === "system" ? s.noticeKey : s.kind));
}

describe("group service: start", () => {
  // Requirement 14.11: no hint, no record.
  it("no record and no hint: loading, then open with no slip", async () => {
    const { svc, r } = service(createFakeKeyStore());
    const started = svc.start();
    expect(r.last().load).toBe("pending");
    await started;
    expect(r.last()).toMatchObject({ load: "done", group: null });
    expect(sendModeOf(r.last())).toBe("open");
    expect(r.slips).toEqual([]);
    expect(r.hints).toEqual([]);
  });

  // Requirement 14.7: a hint, no record.
  it("a hint and no record: clears the hint and prints key-gone with its name", async () => {
    const { svc, r } = service(createFakeKeyStore(), "North shelter");
    await svc.start();
    expect(r.hints).toEqual([null]);
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "key-gone", detail: "North shelter" },
    ]);
    expect(r.last()).toMatchObject({ load: "done", group: null });
    expect(sendModeOf(r.last())).toBe("open");
  });

  // Requirement 14.7: a failed load leaves the record it could not read in place.
  it("a hint and a failed load: key-gone, the unread record stays, no remove", async () => {
    const store = createFakeKeyStore({
      record: rec("Shelter", 7),
      load: ["fail"],
    });
    const { svc, r } = service(store, "Shelter");
    await svc.start();
    expect(r.last().group).toBeNull();
    expect(noticeKeys(r)).toEqual(["key-gone"]);
    expect(r.hints).toEqual([null]);
    expect(store.record()).toEqual(rec("Shelter", 7));
    expect(starts(store, "remove")).toBe(0);
  });

  it("a stored record becomes the group with its switch position and sets the hint", async () => {
    const store = createFakeKeyStore({ record: rec("Shelter", 7, false) });
    const { svc, r } = service(store, "Old name");
    await svc.start();
    const g = r.last().group;
    expect(g).toMatchObject({
      name: "Shelter",
      locked: false,
      persisted: true,
    });
    expect(g?.checkWords).toHaveLength(4);
    expect(sendModeOf(r.last())).toBe("open");
    expect(r.hints).toEqual(["Shelter"]);
    expect(r.slips).toEqual([]);
  });

  // Requirements 11.9, 14.7, 14.12: load timeout with a hint.
  it("a load that reaches the time limit counts as finished and failed", async () => {
    const { svc, r, timer } = service(
      createFakeKeyStore({ load: ["hang"] }),
      "Shelter",
    );
    const started = svc.start();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    timer.fire();
    await started;
    expect(r.last()).toMatchObject({ load: "done", group: null });
    expect(noticeKeys(r)).toEqual(["key-gone"]);
  });

  // Requirements 11.9, 14.11, 14.12: load timeout without a hint.
  it("a load timeout without a hint: open, no slip, the record stays in place", async () => {
    const store = createFakeKeyStore({
      record: rec("Shelter", 7),
      load: ["hang"],
    });
    const { svc, r, timer } = service(store);
    const starting = svc.start();
    await started(store, "load");
    expect(r.last().load).toBe("pending");
    timer.fire();
    await starting;
    expect(r.last()).toMatchObject({ load: "done", group: null });
    expect(sendModeOf(r.last())).toBe("open");
    expect(svc.active()).toBeNull();
    expect(r.slips).toEqual([]);
    expect(r.hints).toEqual([]);
    expect(store.record()).toEqual(rec("Shelter", 7));
  });

  // Requirements 14.2, 14.5: what one session saved, the next start loads.
  it("create then reload: a second service on the same store gets group, mode, words and hint back", async () => {
    const store = createFakeKeyStore();
    const first = service(store);
    await first.svc.start();
    await first.svc.create("Shelter", false);
    await first.svc.setMode(false);
    const shown = first.r.last().group;
    expect(shown).toMatchObject({ name: "Shelter", locked: false });
    const hint = first.r.hints[first.r.hints.length - 1] ?? null;
    expect(hint).toBe("Shelter");

    const second = service(store, hint);
    await second.svc.start();
    expect(second.r.last()).toMatchObject({
      load: "done",
      group: { name: "Shelter", locked: false, persisted: true },
    });
    expect(second.r.last().group?.checkWords).toEqual(shown?.checkWords);
    expect(sendModeOf(second.r.last())).toBe("open");
    expect(second.r.hints).toEqual(["Shelter"]);
    expect(second.r.slips).toEqual([]);
    expect(second.svc.active()?.nameBytes).toEqual(enc.encode("Shelter"));
  });
});

describe("group service: create", () => {
  // Requirements 1.4, 14.5, 14.16 (askPersist declined: one key-may-be-cleared, no vibrate).
  it("memory before disk, hint after the save, askPersist once", async () => {
    const store = createFakeKeyStore({ askPersist: ["declined"] });
    const { svc, r } = service(store);
    await svc.start();
    await svc.create("  Shelter  ", false);

    expect(r.sheets).toEqual(["key-share"]);
    const locked = r.views.find((v) => v.group !== null);
    expect(locked?.group).toMatchObject({ name: "Shelter", persisted: false });
    expect(r.last().group).toMatchObject({
      name: "Shelter",
      locked: true,
      persisted: true,
    });
    expect(r.last().create).toEqual({
      busy: false,
      confirmReplace: false,
      error: false,
    });
    expect(sendModeOf(r.last())).toBe("locked");
    expect(r.hints).toEqual(["Shelter"]);
    expect(store.record()?.nameBytes).toEqual(enc.encode("Shelter"));
    expect(
      store.log.filter((e) => e.op === "askPersist" && e.phase === "start"),
    ).toHaveLength(1);
    expect(noticeKeys(r)).toEqual(["key-may-be-cleared"]);
    expect(r.vibrations).toBe(0);
  });

  it("an invalid name creates nothing", async () => {
    const store = createFakeKeyStore();
    const { svc, r } = service(store);
    await svc.start();
    await svc.create("   ", false);
    expect(r.last().group).toBeNull();
    expect(store.log).toHaveLength(2); // the start load only
  });

  // Requirements 1.7, 14.6, 7.9: save failure after a replace.
  it("replacing asks first, then a failed save keeps the new group and deletes the old record", async () => {
    const store = createFakeKeyStore({ record: rec("Old", 1) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;

    await svc.create("New", false);
    expect(r.last().create.confirmReplace).toBe(true);
    expect(r.last().group?.name).toBe("Old");
    expect(store.log.some((e) => e.op === "save")).toBe(false);

    svc.cancelCreate();
    expect(r.last().create.confirmReplace).toBe(false);

    store.script("save", "fail");
    store.script("remove", "fail");
    await svc.create("New", false);
    await svc.create("New", true);
    expect(r.last().group).toMatchObject({
      name: "New",
      locked: true,
      persisted: false,
    });
    expect(r.hints).toEqual([null]);
    expect(noticeKeys(r)).toEqual(["key-not-saved"]);
    expect(
      store.log.filter((e) => e.phase === "start").map((e) => e.op),
    ).toEqual(["load", "save", "remove"]);
    expect(store.record()?.nameBytes).toEqual(enc.encode("Old"));
  });

  // Requirements 14.6, 14.12: a save that reaches the time limit is a failed save.
  it("a save timeout keeps the group in memory, locked; one key-not-saved, no remove, no askPersist", async () => {
    const store = createFakeKeyStore({ save: ["hang"] });
    const { svc, r, timer } = service(store);
    await svc.start();
    const creating = svc.create("Shelter", false);
    await started(store, "save");
    expect(r.last().group).toMatchObject({ name: "Shelter", persisted: false });
    timer.fire();
    await creating;

    expect(r.last().group).toMatchObject({
      name: "Shelter",
      locked: true,
      persisted: false,
    });
    expect(r.last().create.busy).toBe(false);
    expect(sendModeOf(r.last())).toBe("locked");
    expect(svc.active()?.name).toBe("Shelter");
    expect(r.hints).toEqual([null]);
    expect(noticeKeys(r)).toEqual(["key-not-saved"]);
    expect(starts(store, "remove")).toBe(0);
    expect(starts(store, "askPersist")).toBe(0);
    expect(store.record()).toBeNull();
  });
});

// Back or Escape on the Key_Create_Sheet (cancelCreate) and Stay, Escape or scrim on the
// Leave_Confirm (stayInGroup) and on the Key_Offer_Sheet (ignoreOffer).
describe("group service: Escape paths", () => {
  // Requirement 1.7: Escape on the replace notice changes nothing.
  it("cancelCreate during confirmReplace: no key, group, record and hint unchanged", async () => {
    const store = createFakeKeyStore({ record: rec("Old", 1) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;
    await svc.create("New", false);
    expect(r.last().create.confirmReplace).toBe(true);

    svc.cancelCreate();
    expect(r.last().create).toEqual({
      busy: false,
      confirmReplace: false,
      error: false,
    });
    expect(r.last().group).toMatchObject({ name: "Old", persisted: true });
    expect(svc.active()?.name).toBe("Old");
    expect(store.record()).toEqual(rec("Old", 1));
    expect(starts(store, "save")).toBe(0);
    expect(r.sheets).toEqual([]);
    expect(r.hints).toEqual([]);
    expect(r.slips).toEqual([]);

    // The next "Create key" asks again instead of replacing.
    await svc.create("New", false);
    expect(r.last().create.confirmReplace).toBe(true);
    expect(r.last().group?.name).toBe("Old");
  });

  // Requirement 1.7: Escape while the key is being made stops the create without effect.
  it("cancelCreate during key generation: the old group stays, no save, no sheet", async () => {
    const store = createFakeKeyStore({ record: rec("Old", 1) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;

    const creating = svc.create("New", true);
    expect(r.last().create.busy).toBe(true);
    svc.cancelCreate();
    expect(r.last().create.busy).toBe(false);
    await creating;

    expect(r.last().group).toMatchObject({ name: "Old", persisted: true });
    expect(r.last().create).toEqual({
      busy: false,
      confirmReplace: false,
      error: false,
    });
    expect(svc.active()?.name).toBe("Old");
    expect(store.record()).toEqual(rec("Old", 1));
    expect(starts(store, "save")).toBe(0);
    expect(r.sheets).toEqual([]);
    expect(r.hints).toEqual([]);
    expect(r.slips).toEqual([]);

    // A cancelled create leaves no busy state behind: the next create runs.
    await svc.create("New", true);
    expect(r.last().group).toMatchObject({ name: "New", persisted: true });
    expect(starts(store, "save")).toBe(1);
  });

  // Requirement 13.8 from the Leave_Confirm is covered under "leave" (askLeave, then Stay).
  // Requirements 13.6, 13.8: Stay after a failed delete.
  it("stayInGroup from failed: closes the sheet, keeps everything, never retries the delete", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["fail"],
    });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.askLeave();
    await svc.leave();
    expect(r.last().share.leave).toBe("failed");

    svc.stayInGroup();
    expect(r.last().share.leave).toBe("idle");
    expect(r.closes).toEqual(["close"]);
    expect(r.last().group).toMatchObject({ name: "Home", locked: true });
    expect(svc.active()?.name).toBe("Home");
    expect(store.record()).toEqual(rec("Home", 9));

    await svc.leave(); // no Leave_Confirm showing: nothing starts
    expect(starts(store, "remove")).toBe(1);
    expect(r.last().group?.name).toBe("Home");
    expect(r.hints).toEqual([]);
    expect(r.slips).toEqual([]);
  });

  // ignoreOffer (Requirement 6.3) is covered under "offers".
});

function offer(name: string, fill: number) {
  return { key: new Uint8Array(16).fill(fill), nameBytes: enc.encode(name) };
}

async function wordsShown(r: Recorder): Promise<readonly string[]> {
  await vi.waitFor(() => {
    expect(r.last().offer?.checkWords).toHaveLength(4);
  });
  return r.last().offer?.checkWords ?? [];
}

describe("group service: offers", () => {
  it("hearOffer: new, repeat, different and same-as-group offers", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();

    expect(svc.hearOffer(offer("Shelter", 3))).toEqual({
      slip: "key-offer",
      pending: true,
      ignoredNote: false,
      open: true,
    });
    expect(r.last().offer).toMatchObject({
      name: "Shelter",
      checkWords: null,
      replacing: "Home",
    });
    await wordsShown(r);

    expect(svc.hearOffer(offer("Shelter", 3)).slip).toBe("none");
    expect(svc.hearOffer(offer("Other", 4))).toMatchObject({
      slip: "key-offer",
      ignoredNote: true,
      open: false,
    });
    expect(r.last().offer).toMatchObject({
      name: "Shelter",
      ignoredNote: true,
    });
    expect(svc.hearOffer(offer("Home", 9)).slip).toBe("key-offer-same");
    expect(r.slips).toEqual([]); // the controller prints the offer slips
    expect(store.log.some((e) => e.op === "save")).toBe(false);
  });

  it("hearOffer: a check-word failure clears the offer and prints key-offer-bad", async () => {
    const { svc, r } = service(createFakeKeyStore());
    await svc.start();
    svc.hearOffer({
      key: new Uint8Array(16),
      nameBytes: new Uint8Array([0xff]),
    });
    await vi.waitFor(() => {
      expect(noticeKeys(r)).toEqual(["key-offer-bad"]);
    });
    expect(r.last().offer).toBeNull();
  });

  // Requirement 6.4 (second Join tap): one import, one joined slip, one vibrate, one save.
  it("join: replaces the group, prints joined, buzzes JOIN_PATTERN, saves, then hints", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9, false) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;

    svc.hearOffer(offer("Shelter", 3));
    const words = await wordsShown(r);
    importSpy.mockClear();
    const first = svc.join();
    const second = svc.join(); // a second tap while the join is in flight
    await Promise.all([first, second]);
    await svc.join(); // a third tap after it finished: no offer left

    expect(importSpy).toHaveBeenCalledTimes(1);
    expect(starts(store, "save")).toBe(1);
    expect(starts(store, "askPersist")).toBe(1);
    expect(r.vibrations).toBe(1);

    expect(r.last().offer).toBeNull();
    expect(r.last().group).toMatchObject({
      name: "Shelter",
      locked: true,
      persisted: true,
    });
    expect(r.last().group?.checkWords).toEqual(words);
    expect(sendModeOf(r.last())).toBe("locked");
    expect(r.closes).toEqual(["close"]);
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "joined", detail: "Shelter" },
    ]);
    expect(r.patterns).toEqual([JOIN_PATTERN]);
    expect(JOIN_PATTERN).toEqual([25, 50, 25, 50, 90]);
    expect(r.hints).toEqual(["Shelter"]);
    expect(store.record()).toEqual({
      key: new Uint8Array(16).fill(3),
      nameBytes: enc.encode("Shelter"),
      locked: true,
    });
  });

  // Requirements 6.4, 14.6, 7.9: join save failure still prints one joined.
  it("join: a failed save keeps the joined group, deletes the old record, one key-not-saved", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.hearOffer(offer("Shelter", 3));
    await wordsShown(r);
    store.script("save", "fail");
    await svc.join();

    expect(r.last().group).toMatchObject({ name: "Shelter", persisted: false });
    expect(r.hints).toEqual([null]);
    expect(noticeKeys(r)).toEqual(["joined", "key-not-saved"]);
    expect(
      store.log.filter((e) => e.phase === "start").map((e) => e.op),
    ).toEqual(["load", "save", "remove"]);
  });

  // Escape path, Requirement 6.3: Ignore, Escape or scrim on the Key_Offer_Sheet.
  it("ignoreOffer: clears the offer, no slip, no store call", async () => {
    const store = createFakeKeyStore();
    const { svc, r } = service(store);
    await svc.start();
    svc.hearOffer(offer("Shelter", 3));
    await wordsShown(r);
    svc.ignoreOffer();
    expect(r.last().offer).toBeNull();
    await svc.join(); // nothing left to join
    expect(r.last().group).toBeNull();
    expect(r.slips).toEqual([]);
    expect(store.log).toHaveLength(2); // the start load only
  });

  it("powerOff: drops the offer and closes its sheet; group unchanged", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    svc.hearOffer(offer("Shelter", 3));
    svc.powerOff();
    expect(r.last().offer).toBeNull();
    expect(r.closes).toEqual(["close-if:key-offer"]);
    expect(r.last().group?.name).toBe("Home");
    await new Promise((done) => setTimeout(done, 20)); // late words are not applied
    expect(r.last().offer).toBeNull();
    expect(r.slips).toEqual([]);
    expect(store.log).toHaveLength(2);
  });
});

describe("group service: mode", () => {
  it("setMode: saves the same key and name with the new position, no slip, hint unchanged", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;

    const moving = svc.setMode(false);
    expect(r.last()).toMatchObject({ switchPending: true, modeError: false });
    expect(r.last().group?.locked).toBe(true); // moves only once the write succeeded
    await moving;

    expect(r.last()).toMatchObject({ switchPending: false, modeError: false });
    expect(sendModeOf(r.last())).toBe("open");
    expect(store.record()).toEqual(rec("Home", 9, false));
    expect(r.slips).toEqual([]);
    expect(r.hints).toEqual([]);
  });

  // Requirement 14.14: mode write failure.
  it("setMode: a failed write keeps the position and shows modeError until the next activation", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      save: ["fail"],
    });
    const { svc, r } = service(store);
    await svc.start();
    await svc.setMode(false);
    expect(r.last()).toMatchObject({ switchPending: false, modeError: true });
    expect(r.last().group?.locked).toBe(true);
    expect(store.record()?.locked).toBe(true);
    expect(r.slips).toEqual([]);

    await svc.setMode(false);
    expect(r.last().modeError).toBe(false);
    expect(r.last().group?.locked).toBe(false);
  });

  // Requirements 14.14, 14.12: a mode write that reaches the time limit is a failed write.
  it("setMode: a write timeout keeps the position, shows modeError, prints no slip", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      save: ["hang"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    r.hints.length = 0;
    const moving = svc.setMode(false);
    await started(store, "save");
    expect(r.last().switchPending).toBe(true);
    timer.fire();
    await moving;

    expect(r.last()).toMatchObject({ switchPending: false, modeError: true });
    expect(r.last().group?.locked).toBe(true);
    expect(sendModeOf(r.last())).toBe("locked");
    expect(svc.active()?.locked).toBe(true);
    expect(store.record()).toEqual(rec("Home", 9));
    expect(r.slips).toEqual([]);
    expect(r.hints).toEqual([]);
  });

  it("setMode: refused while loading and while txBusy", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    const started = svc.start();
    await svc.setMode(false); // still loading
    await started;
    svc.setTxBusy(true);
    expect(r.last().txBusy).toBe(true);
    await svc.setMode(false);
    expect(r.last().group?.locked).toBe(true);
    expect(store.log.some((e) => e.op === "save")).toBe(false);
    svc.setTxBusy(false);
    expect(r.last().txBusy).toBe(false);
  });

  // Requirement 14.14 (exception) with 14.6: held in memory only.
  it("setMode: a group held in memory only moves without a write", async () => {
    const store = createFakeKeyStore({ save: ["fail"] });
    const { svc, r } = service(store);
    await svc.start();
    await svc.create("Shelter", false);
    expect(r.last().group?.persisted).toBe(false);
    const saves = store.log.filter((e) => e.op === "save").length;

    await svc.setMode(false);
    expect(r.last().group?.locked).toBe(false);
    expect(r.last().switchPending).toBe(false);
    expect(store.log.filter((e) => e.op === "save")).toHaveLength(saves);
  });
});

const ROOM = {
  power: true,
  channel: "room",
  inFlight: false,
  fault: false,
} as const;

describe("group service: key screech", () => {
  it("one send per tap, a new wire each time, no slip, idle afterwards", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();

    const playing = svc.playScreech(ROOM);
    expect(r.last().share).toMatchObject({
      screech: "playing",
      screechError: null,
    });
    await playing;
    await svc.playScreech(ROOM);

    expect(r.wires).toHaveLength(2);
    expect(r.wires[0]).toHaveLength(28 + enc.encode("Home").length);
    expect(r.wires[0]).not.toEqual(r.wires[1]);
    expect(r.last().share).toMatchObject({
      screech: "idle",
      screechError: null,
    });
    expect(r.slips).toEqual([]);
    expect(store.log).toHaveLength(2); // the start load only
  });

  it("disabled with power off, in flight, a fault, the Call channel or no group", async () => {
    const { svc, r } = service(createFakeKeyStore({ record: rec("Home", 9) }));
    await svc.playScreech(ROOM); // still loading: no group yet
    await svc.start();
    await svc.playScreech({ ...ROOM, power: false });
    await svc.playScreech({ ...ROOM, inFlight: true });
    await svc.playScreech({ ...ROOM, fault: true });
    await svc.playScreech({ ...ROOM, channel: "call" });
    expect(r.wires).toEqual([]);
    expect(r.last().share.screech).toBe("idle");
  });

  it("a send error shows its reason, keeps the group, and the next tap clears it", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    r.sendResult = "busy";
    await svc.playScreech(ROOM);
    expect(r.last().share).toMatchObject({
      screech: "error",
      screechError: "busy",
    });
    expect(r.last().group?.name).toBe("Home");
    expect(r.wires).toHaveLength(1); // no retry on its own

    r.sendResult = "ok";
    const again = svc.playScreech(ROOM);
    expect(r.last().share.screechError).toBeNull();
    await again;
    expect(r.last().share.screech).toBe("idle");
    expect(store.record()).toEqual(rec("Home", 9));
    expect(r.slips).toEqual([]);
  });
});

describe("group service: leave", () => {
  it("askLeave, then Stay: closes the sheet and changes nothing", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    svc.askLeave();
    expect(r.last().share.leave).toBe("confirm");
    svc.stayInGroup();
    expect(r.last().share.leave).toBe("idle");
    expect(r.closes).toEqual(["close"]);
    expect(r.last().group?.name).toBe("Home");
    expect(r.slips).toEqual([]);
    expect(store.log).toHaveLength(2);
  });

  it("leave: deletes first, then forgets, clears the hint, prints left and closes", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.askLeave();

    const first = svc.leave();
    expect(r.last().share.leave).toBe("deleting");
    expect(r.last().group?.name).toBe("Home"); // still shown while the delete runs
    const second = svc.leave(); // ignored (Requirement 13.10)
    await Promise.all([first, second]);

    expect(
      store.log.filter((e) => e.phase === "start").map((e) => e.op),
    ).toEqual(["load", "remove"]);
    expect(store.record()).toBeNull();
    expect(r.last()).toMatchObject({ group: null, share: { leave: "idle" } });
    expect(sendModeOf(r.last())).toBe("open");
    expect(svc.active()).toBeNull();
    expect(r.hints).toEqual([null]);
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "left", detail: "Home" },
    ]);
    expect(r.closes).toEqual(["close"]);
  });

  // Requirement 13.6: leave failure.
  it("leave: a failed delete keeps everything and offers the confirm again", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["fail"],
    });
    const { svc, r } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.askLeave();
    await svc.leave();

    expect(r.last().share.leave).toBe("failed");
    expect(r.last().group).toMatchObject({ name: "Home", locked: true });
    expect(svc.active()).not.toBeNull();
    expect(store.record()).toEqual(rec("Home", 9));
    expect(r.hints).toEqual([]);
    expect(r.slips).toEqual([]);
    expect(r.closes).toEqual([]);

    await svc.leave(); // the confirm is offered again
    expect(r.last().group).toBeNull();
  });

  // Requirements 13.6, 14.12: a delete that reaches the time limit is a failed delete.
  it("leave: a delete timeout keeps group, key, position and hint; no slip, sheet stays open", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["hang"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.askLeave();
    const leaving = svc.leave();
    await started(store, "remove");
    expect(r.last().share.leave).toBe("deleting");
    timer.fire();
    await leaving;

    expect(r.last().share.leave).toBe("failed");
    expect(r.last().group).toMatchObject({ name: "Home", locked: true });
    expect(sendModeOf(r.last())).toBe("locked");
    expect(svc.active()?.name).toBe("Home");
    expect(store.record()).toEqual(rec("Home", 9));
    expect(starts(store, "remove")).toBe(1); // no retry on its own
    expect(r.hints).toEqual([]);
    expect(r.slips).toEqual([]);
    expect(r.closes).toEqual([]);
  });
});

// Requirement 14.16. `declined` on create is covered under "create".
describe("group service: askPersist answers", () => {
  it.each(["granted", "unavailable"] as const)(
    "%s: no slip, the group is saved and hinted",
    async (answer) => {
      const store = createFakeKeyStore({ askPersist: [answer] });
      const { svc, r } = service(store);
      await svc.start();
      await svc.create("Shelter", false);
      expect(starts(store, "askPersist")).toBe(1);
      expect(r.last().group).toMatchObject({
        name: "Shelter",
        persisted: true,
      });
      expect(r.hints).toEqual(["Shelter"]);
      expect(r.slips).toEqual([]);
      expect(r.vibrations).toBe(0);
    },
  );

  it("hang: the time limit maps to unavailable, so no slip; create resolves after the timer", async () => {
    const store = createFakeKeyStore({ askPersist: ["hang"] });
    const { svc, r, timer } = service(store);
    await svc.start();
    let done = false;
    const creating = svc.create("Shelter", false).then(() => {
      done = true;
    });
    await started(store, "askPersist");
    await Promise.resolve();
    expect(done).toBe(false); // create waits for the answer
    expect(r.last().group).toMatchObject({ name: "Shelter", persisted: true });
    timer.fire();
    await creating;
    expect(r.slips).toEqual([]);
    expect(r.vibrations).toBe(0);
    expect(r.hints).toEqual(["Shelter"]);
  });

  it("declined on join: one key-may-be-cleared after joined; the only vibrate is the join's", async () => {
    const store = createFakeKeyStore({ askPersist: ["declined"] });
    const { svc, r } = service(store);
    await svc.start();
    svc.hearOffer(offer("Shelter", 3));
    await wordsShown(r);
    await svc.join();
    expect(noticeKeys(r)).toEqual(["joined", "key-may-be-cleared"]);
    expect(r.patterns).toEqual([JOIN_PATTERN]);
    expect(r.vibrations).toBe(1);
  });

  it("at most once per create or join save: a mode write and a failed save ask nothing", async () => {
    const store = createFakeKeyStore({ askPersist: ["declined", "declined"] });
    const { svc, r } = service(store);
    await svc.start();
    await svc.create("Shelter", false);
    await svc.setMode(false);
    expect(r.last().group?.locked).toBe(false);
    store.script("save", "fail");
    await svc.create("Other", true);
    expect(starts(store, "askPersist")).toBe(1);
    expect(noticeKeys(r)).toEqual(["key-may-be-cleared", "key-not-saved"]);
    expect(r.vibrations).toBe(0);
  });
});

describe("group service: active", () => {
  it("returns the CryptoKey, name and position; the view holds no key", async () => {
    const { svc, r } = service(createFakeKeyStore({ record: rec("Home", 9) }));
    expect(svc.active()).toBeNull();
    await svc.start();
    const a = svc.active();
    expect(a).toMatchObject({ name: "Home", locked: true });
    expect(a?.nameBytes).toEqual(enc.encode("Home"));
    expect(a?.key.extractable).toBe(false);
    expect(a?.key.algorithm).toMatchObject({ name: "AES-GCM", length: 128 });
    expect(JSON.stringify(r.last())).not.toContain('key":');
  });
});

/** Ids of the fake store's pending `late-*` calls of `op`, oldest first. */
function lateIds(store: FakeKeyStore, op: "load" | "save" | "remove") {
  return store
    .pendingLate()
    .filter((c) => c.op === op)
    .map((c) => c.id);
}

/** Two leaves whose deletes reach the time limit; their calls stay pending in the store. */
async function twoTimedOutLeaves(
  svc: ReturnType<typeof service>["svc"],
  store: FakeKeyStore,
  timer: ReturnType<typeof fakeTimer>,
): Promise<void> {
  for (let n = 1; n <= 2; n++) {
    svc.askLeave();
    const leaving = svc.leave();
    await started(store, "remove", n);
    timer.fire();
    await leaving;
  }
}

// Reconcile mechanics (Requirements 14.17, 14.20, 14.21). The rows of the design table
// "Examples of what a reconcile corrects" are task 4.13.
describe("group service: reconcile mechanics", () => {
  it("late results during a Mode_Switch write merge into one reconcile that starts after it", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-commit", "late-no-commit"],
      save: ["hang"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    await twoTimedOutLeaves(svc, store, timer);
    expect(r.last().share.leave).toBe("failed");
    r.hints.length = 0;

    const moving = svc.setMode(false);
    await started(store, "save");
    for (const id of lateIds(store, "remove")) store.finishLate(id);
    expect(store.record()).toBeNull(); // the first delete committed late
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(starts(store, "load")).toBe(1); // queued behind the write
    expect(r.last().group?.name).toBe("Home");

    timer.fire(); // the mode write reaches the time limit
    await moving;
    await svc.settled();

    expect(starts(store, "load")).toBe(2); // one reconcile for both late results
    const order = store.log.filter((e) => e.phase === "start").map((e) => e.op);
    expect(order).toEqual(["load", "remove", "remove", "save", "load"]);
    expect(r.last()).toMatchObject({
      group: null,
      switchPending: false,
      modeError: false,
      share: { leave: "idle" },
    });
    expect(sendModeOf(r.last())).toBe("open");
    expect(svc.active()).toBeNull();
    expect(r.hints).toEqual([null]);
    expect(r.closes).toEqual(["close-if:key-share"]);
    expect(noticeKeys(r)).toEqual(["key-store-corrected"]);
    expect(r.vibrations).toBe(0);
    expect(r.wires).toEqual([]);
  });

  it("a late result while a reconcile runs queues exactly one more; a failed reconcile load keeps everything", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-no-commit", "late-no-commit"],
      load: ["ok", "late-no-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    await twoTimedOutLeaves(svc, store, timer);
    const [first, second] = lateIds(store, "remove");
    r.hints.length = 0;

    store.finishLate(first ?? -1);
    await started(store, "load", 2); // the reconcile load is pending
    store.finishLate(second ?? -1); // arrives while it runs
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(starts(store, "load")).toBe(2);

    store.finishLate(lateIds(store, "load")[0] ?? -1); // settles in time as failed
    await svc.settled();

    expect(starts(store, "load")).toBe(3); // exactly one more
    expect(r.last().group).toMatchObject({ name: "Home", locked: true });
    expect(r.last().share.leave).toBe("failed");
    expect(r.hints).toEqual(["Home"]); // only the second, successful reconcile load
    expect(r.slips).toEqual([]); // unchanged: no slip
    expect(r.closes).toEqual([]);
  });
});

/** Lets pending microtasks run (the guard's late settle, the lane) without a timer. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** One leave whose delete reaches the time limit. Returns the id of its pending call. */
async function timedOutLeave(
  svc: ReturnType<typeof service>["svc"],
  store: FakeKeyStore,
  timer: ReturnType<typeof fakeTimer>,
): Promise<number> {
  svc.askLeave();
  const n = starts(store, "remove") + 1;
  const leaving = svc.leave();
  await started(store, "remove", n);
  timer.fire();
  await leaving;
  const ids = lateIds(store, "remove");
  return ids[ids.length - 1] ?? -1;
}

/** Finishes a pending late call and waits until the reconcile it starts has settled. */
async function finishAndReconcile(
  svc: ReturnType<typeof service>["svc"],
  store: FakeKeyStore,
  id: number,
): Promise<void> {
  const loads = starts(store, "load");
  expect(store.finishLate(id)).toBe(true);
  await started(store, "load", loads + 1);
  await svc.settled();
}

/** Start order of the fake store's calls. */
function callOrder(store: FakeKeyStore): string[] {
  return store.log.filter((e) => e.phase === "start").map((e) => e.op);
}

// One example per row of the design table "Examples of what a reconcile corrects".
describe("group service: reconcile examples", () => {
  // Row "Leave delete, committed late". Requirements 14.17, 14.18, 14.25.
  it("leave delete committed late: no group, Key_Share_Sheet closed in the same view update, one key-store-corrected", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const id = await timedOutLeave(svc, store, timer);
    expect(r.last()).toMatchObject({
      group: { name: "Home" },
      share: { leave: "failed" },
    });
    const mark = r.events.length;

    await finishAndReconcile(svc, store, id);

    expect(store.record()).toBeNull();
    expect(starts(store, "load")).toBe(2);
    // The close comes right before the first view without a group: one view update.
    expect(r.events.slice(mark)).toEqual([
      "hint:null",
      "close-if:key-share",
      "view:none",
      "slip:key-store-corrected",
    ]);
    expect(r.last()).toMatchObject({
      group: null,
      switchPending: false,
      modeError: false,
      share: { leave: "idle" },
    });
    expect(sendModeOf(r.last())).toBe("open");
    expect(svc.active()).toBeNull();
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "key-store-corrected" },
    ]);
    expect(r.vibrations).toBe(0);
  });

  // Row "Leave delete, not committed". Requirements 14.17, 14.19.
  it("leave delete not committed: the group and the Leave_Failure_Text stay, no slip", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-no-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const id = await timedOutLeave(svc, store, timer);
    r.hints.length = 0;

    await finishAndReconcile(svc, store, id);

    expect(store.record()).toEqual(rec("Home", 9));
    expect(r.last()).toMatchObject({
      group: { name: "Home", locked: true, persisted: true },
      share: { leave: "failed" },
    });
    expect(sendModeOf(r.last())).toBe("locked");
    expect(r.hints).toEqual(["Home"]);
    expect(r.slips).toEqual([]);
    expect(r.closes).toEqual([]);
  });

  // Row "Mode write to Open, committed late". Requirements 14.17, 14.18 (no vibrate).
  it("mode write to Open committed late: Held open, failure text cleared, one quiet key-store-corrected", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      save: ["late-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    r.hints.length = 0;
    const moving = svc.setMode(false);
    await started(store, "save");
    timer.fire();
    await moving;
    expect(r.last()).toMatchObject({
      group: { locked: true },
      switchPending: false,
      modeError: true,
    });

    await finishAndReconcile(svc, store, lateIds(store, "save")[0] ?? -1);

    expect(store.record()).toEqual(rec("Home", 9, false));
    expect(r.last()).toMatchObject({
      group: { name: "Home", locked: false, persisted: true },
      switchPending: false,
      modeError: false,
    });
    expect(sendModeOf(r.last())).toBe("open");
    expect(svc.active()?.locked).toBe(false);
    expect(r.hints).toEqual(["Home"]);
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "key-store-corrected" },
    ]);
    expect(r.vibrations).toBe(0);
    expect(r.closes).toEqual([]);
  });

  // Row "Create save, committed late". Requirements 14.17, 14.19, 14.24.
  it("create save committed late: persisted and hinted, same CryptoKey and words, no slip", async () => {
    const store = createFakeKeyStore({ save: ["late-commit"] });
    const { svc, r, timer } = service(store);
    await svc.start();
    const creating = svc.create("Shelter", false);
    await started(store, "save");
    timer.fire();
    await creating;
    expect(r.last().group).toMatchObject({ name: "Shelter", persisted: false });
    expect(noticeKeys(r)).toEqual(["key-not-saved"]);
    const keyBefore = svc.active()?.key;
    const wordsBefore = r.last().group?.checkWords;
    importSpy.mockClear();

    await finishAndReconcile(svc, store, lateIds(store, "save")[0] ?? -1);

    expect(store.record()?.nameBytes).toEqual(enc.encode("Shelter"));
    expect(r.last().group).toMatchObject({
      name: "Shelter",
      locked: true,
      persisted: true,
    });
    expect(r.last().group?.checkWords).toEqual(wordsBefore);
    expect(svc.active()?.key).toBe(keyBefore); // the session's group is kept
    expect(importSpy).not.toHaveBeenCalled();
    expect(r.hints).toEqual([null, "Shelter"]);
    expect(noticeKeys(r)).toEqual(["key-not-saved"]); // nothing from the reconcile
    expect(r.closes).toEqual([]);
  });

  // Row "Join save replacing A, timed out and not committed, delete of Requirement 7.9
  // failed". Requirements 14.17, 14.18, 14.24.
  it("join save replacing A not committed, follow-up delete failed: back to A, one key-store-corrected", async () => {
    const store = createFakeKeyStore({ record: rec("Home", 9) });
    const { svc, r, timer } = service(store);
    await svc.start();
    r.hints.length = 0;
    svc.hearOffer(offer("Shelter", 3));
    await wordsShown(r);
    store.script("save", "late-no-commit");
    store.script("remove", "fail");
    const joining = svc.join();
    await started(store, "save");
    timer.fire();
    await joining;
    expect(r.last().group).toMatchObject({ name: "Shelter", persisted: false });
    expect(callOrder(store)).toEqual(["load", "save", "remove"]);

    await finishAndReconcile(svc, store, lateIds(store, "save")[0] ?? -1);

    expect(store.record()).toEqual(rec("Home", 9));
    expect(r.last().group).toMatchObject({
      name: "Home",
      locked: true,
      persisted: true,
    });
    expect(svc.active()?.nameBytes).toEqual(enc.encode("Home"));
    expect(r.hints).toEqual([null, "Home"]);
    expect(noticeKeys(r)).toEqual([
      "joined",
      "key-not-saved",
      "key-store-corrected",
    ]);
    expect(r.patterns).toEqual([JOIN_PATTERN]); // the join's only
    expect(r.closes).toEqual(["close"]); // the join's close; the reconcile closes nothing
  });

  // Row "Start load, late". Requirements 14.17, 14.18 (no vibrate).
  it("start load late: the record's group appears, one quiet key-store-corrected", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      load: ["late-commit"],
    });
    const { svc, r, timer } = service(store);
    const starting = svc.start();
    await started(store, "load");
    timer.fire();
    await starting;
    expect(r.last()).toMatchObject({ load: "done", group: null });
    expect(r.slips).toEqual([]);

    await finishAndReconcile(svc, store, lateIds(store, "load")[0] ?? -1);

    expect(r.last().group).toMatchObject({
      name: "Home",
      locked: true,
      persisted: true,
    });
    expect(r.last().group?.checkWords).toHaveLength(4);
    expect(sendModeOf(r.last())).toBe("locked");
    expect(svc.active()?.name).toBe("Home");
    expect(r.hints).toEqual(["Home"]);
    expect(r.slips).toMatchObject([
      { kind: "system", noticeKey: "key-store-corrected" },
    ]);
    expect(r.vibrations).toBe(0);
  });
});

describe("group service: reconcile rules", () => {
  // Requirement 14.25: only the Key_Share_Sheet closes; a Pending_Offer stays.
  it("no group left: only sheetCloseIf(key-share); the Pending_Offer and its words stay", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const id = await timedOutLeave(svc, store, timer);
    svc.hearOffer(offer("Shelter", 3));
    const words = await wordsShown(r);
    expect(r.last().offer?.replacing).toBe("Home");

    await finishAndReconcile(svc, store, id);

    expect(r.last().group).toBeNull();
    expect(r.closes).toEqual(["close-if:key-share"]);
    expect(r.sheets).toEqual([]);
    expect(r.last().offer).toEqual({
      name: "Shelter",
      checkWords: words,
      ignoredNote: false,
      replacing: null, // follows the new group
    });
  });

  // Requirement 14.22: a reconcile load that reaches the limit, then settles late.
  it("a timed-out reconcile load keeps the shown state, prints no slip, and its late settle starts nothing", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-commit"],
      load: ["ok", "late-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const id = await timedOutLeave(svc, store, timer);
    const mark = r.events.length;

    store.finishLate(id);
    expect(store.record()).toBeNull(); // the record differs from what is shown
    await started(store, "load", 2);
    timer.fire(); // the reconcile load reaches the limit
    await svc.settled();
    expect(r.events.slice(mark)).toEqual([]); // no view, hint, sheet or slip

    store.finishLate(lateIds(store, "load")[0] ?? -1);
    await flush();
    await svc.settled();

    expect(starts(store, "load")).toBe(2); // no further reconcile
    expect(r.events.slice(mark)).toEqual([]);
    expect(r.last()).toMatchObject({
      group: { name: "Home", locked: true },
      share: { leave: "failed" },
    });
    expect(svc.active()?.name).toBe("Home");
  });

  // Requirement 14.22: a record importGroupKey rejects.
  it("a record importGroupKey rejects keeps the shown group and prints no slip", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-no-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const id = await timedOutLeave(svc, store, timer);
    store.setRecord(rec("Other", 4));
    const mark = r.events.length;
    importSpy.mockClear();
    importSpy.mockResolvedValueOnce({
      ok: false,
      error: { code: "IMPORT_FAILED" },
    });

    await finishAndReconcile(svc, store, id);

    expect(importSpy).toHaveBeenCalledTimes(1);
    expect(r.events.slice(mark)).toEqual([]);
    expect(r.last().group).toMatchObject({ name: "Home", locked: true });
    expect(svc.active()?.nameBytes).toEqual(enc.encode("Home"));
    expect(starts(store, "load")).toBe(2);
  });

  /**
   * Group Home with a timed-out leave whose delete is still pending (it will not commit).
   * The next save hangs and the follow-up delete of Requirement 7.9 fails, so a create or
   * join that replaces Home ends with the record still holding Home.
   */
  async function homeWithLateLeave() {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-no-commit", "fail"],
      save: ["hang"],
    });
    const s = service(store);
    await s.svc.start();
    const lateId = await timedOutLeave(s.svc, store, s.timer);
    return { store, ...s, lateId };
  }

  // Requirement 14.20: create. The reconcile load comes after the follow-up delete, so it
  // waited for the whole create, not only for the save ahead of it in the store lane.
  it("a late result during a create waits until its save and follow-up delete have settled", async () => {
    const { store, svc, r, timer, lateId } = await homeWithLateLeave();
    const creating = svc.create("Shelter", true);
    await started(store, "save");
    store.finishLate(lateId);
    await flush();
    expect(starts(store, "load")).toBe(1); // queued behind the create
    expect(r.last().group?.name).toBe("Shelter");

    timer.fire(); // the save reaches the limit
    await creating;
    await svc.settled();

    expect(callOrder(store)).toEqual([
      "load",
      "remove",
      "save",
      "remove",
      "load",
    ]);
    expect(r.last().group).toMatchObject({ name: "Home", persisted: true });
    expect(noticeKeys(r)).toEqual(["key-not-saved", "key-store-corrected"]);
  });

  // Requirement 14.20: join, with the same order check as the create.
  it("a late result during a join waits until its save and follow-up delete have settled", async () => {
    const { store, svc, r, timer, lateId } = await homeWithLateLeave();
    svc.hearOffer(offer("Shelter", 3));
    await wordsShown(r);
    const joining = svc.join();
    await started(store, "save");
    store.finishLate(lateId);
    await flush();
    expect(starts(store, "load")).toBe(1); // queued behind the join
    expect(r.last().group?.name).toBe("Shelter");

    timer.fire();
    await joining;
    await svc.settled();

    expect(callOrder(store)).toEqual([
      "load",
      "remove",
      "save",
      "remove",
      "load",
    ]);
    expect(r.last().group).toMatchObject({ name: "Home", persisted: true });
    expect(noticeKeys(r)).toEqual([
      "joined",
      "key-not-saved",
      "key-store-corrected",
    ]);
  });

  // Requirement 14.20: leave. (The Mode_Switch write is under "reconcile mechanics".)
  it("a late result during a leave waits until the leave has settled", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      remove: ["late-no-commit", "hang"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const first = await timedOutLeave(svc, store, timer);
    svc.askLeave();
    const leaving = svc.leave();
    await started(store, "remove", 2);
    store.finishLate(first);
    await flush();
    expect(starts(store, "load")).toBe(1); // queued behind the second delete
    expect(r.last().share.leave).toBe("deleting");

    timer.fire();
    await leaving;
    await svc.settled();

    expect(callOrder(store)).toEqual(["load", "remove", "remove", "load"]);
    expect(r.last()).toMatchObject({
      group: { name: "Home", locked: true },
      share: { leave: "failed" },
    });
    expect(r.slips).toEqual([]);
  });

  // Requirement 14.23: a Transmit in flight is neither waited for nor touched.
  it("during a Transmit in flight: runs without waiting, no send, no draft or sheet effect, the tap's read kept", async () => {
    const store = createFakeKeyStore({
      record: rec("Home", 9),
      save: ["late-commit"],
    });
    const { svc, r, timer } = service(store);
    await svc.start();
    const moving = svc.setMode(false);
    await started(store, "save");
    timer.fire();
    await moving;
    svc.setTxBusy(true);
    const atTap = svc.active();
    const mark = r.events.length;

    await finishAndReconcile(svc, store, lateIds(store, "save")[0] ?? -1);

    // Settled while txBusy is still set: the reconcile did not wait for the Transmit.
    expect(r.last()).toMatchObject({ txBusy: true, group: { locked: false } });
    // GroupEffects has no draft call; the only effects are the hint, view and slip.
    expect(r.events.slice(mark)).toEqual([
      "hint:Home",
      "view:Home",
      "slip:key-store-corrected",
    ]);
    expect(r.wires).toEqual([]);
    expect(atTap).toMatchObject({ name: "Home", locked: true }); // read at the tap
    expect(svc.active()?.key).toBe(atTap?.key);
    svc.setTxBusy(false);
  });
});
