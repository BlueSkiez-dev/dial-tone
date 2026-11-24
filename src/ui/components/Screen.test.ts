import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { GALLERY_NAMES, GALLERY_NOW, galleryFixture } from "../model/gallery";
import { type GroupView, INITIAL_GROUP_VIEW } from "../model/group-model";
import type { UiState } from "../model/reducer";
import {
  keySheetActions,
  keySheetContext,
  Screen,
  type ScreenActions,
} from "./Screen";

const noop = (): void => {};
const actions: ScreenActions = {
  powerTap: noop,
  latchTap: noop,
  setChannel: noop,
  setDraft: noop,
  transmit: noop,
  tapeToggle: noop,
  legendToggle: noop,
  sheetOpen: noop,
  sheetClose: noop,
  onboardingNext: noop,
  onboardingSkip: noop,
  onboardingDone: noop,
  micRetry: noop,
  passOn: noop,
  holdsWire: () => false,
  sheetCloseIf: noop,
  createGroup: noop,
  cancelCreate: noop,
  joinGroup: noop,
  ignoreOffer: noop,
  setSendLocked: noop,
  playScreech: noop,
  askLeave: noop,
  stayInGroup: noop,
  leaveGroup: noop,
  listenForKey: noop,
  stageSafe: noop,
  stageLocation: noop,
  cancelLocate: noop,
  clearStage: noop,
  sosPointer: noop,
  sosKey: noop,
  sosCancel: noop,
  sosConfirm: noop,
};

function html(name: (typeof GALLERY_NAMES)[number]): string {
  const { state, now, extras } = galleryFixture(name);
  return renderToString(
    h(Screen, {
      state,
      now,
      actions,
      source: null,
      reducedMotion: true,
      extras,
    }),
  );
}

describe("Screen", () => {
  it("shows the Standby tag only when off, and the SOS hold readout on sos-held", () => {
    expect(html("off")).toContain("Standby");
    expect(html("ready")).not.toContain("Standby");
    expect(html("sos-held")).toContain("Keep holding to send SOS");
    expect(html("too-long")).toContain("Message is too long to send");
  });

  it("renders every gallery fixture", () => {
    // Component-only names render through GalleryPart (see gallery-render.test.ts).
    for (const name of GALLERY_NAMES) {
      if (galleryFixture(name).extras.part !== null) continue;
      expect(html(name)).toContain("faceplate");
    }
  });

  it("fills the SOS, quick keys and group key slots only for the SOS fixtures", () => {
    const empty = /data-slot="sos"[^>]*><\/div>/;
    expect(html("sos-held")).not.toMatch(empty);
    expect(html("sos-received")).not.toMatch(empty);
    expect(html("ready")).toMatch(empty);
  });

  it("maps the gallery passOn extra to the action view, and only there", () => {
    expect(html("received")).toContain("Pass it on → hop 2");
    expect(html("ready")).not.toContain("Pass it on");
  });

  it("shows no action in live mode when no wire is held", () => {
    const { state, now } = galleryFixture("received");
    const out = renderToString(
      h(Screen, {
        state,
        now,
        actions,
        source: null,
        reducedMotion: true,
      }),
    );
    expect(out).not.toContain("Pass it on →");
  });

  it("shows the action in live mode when the controller holds the wire", () => {
    const { state, now } = galleryFixture("received");
    const tape = state.tape.map((s) =>
      s.kind === "heard"
        ? {
            ...s,
            relay: { hop: 1, ttl: 3, multi: false, keyOffer: false },
          }
        : s,
    );
    const out = renderToString(
      h(Screen, {
        state: { ...state, tape },
        now,
        actions: { ...actions, holdsWire: () => true },
        source: null,
        reducedMotion: true,
      }),
    );
    expect(out).toContain("Pass it on → hop 2");
  });

  it("keeps the gallery group key slot empty unless the fixture asks for the bar", () => {
    expect(html("ready")).toMatch(/data-slot="group-key"[^>]*><\/div>/);
    expect(html("sos-held")).toContain('data-state="open"');
  });

  it("shows one Tape caption and the Quiet notice only on Quiet", () => {
    expect(html("ready").match(/>Tape</g)).toHaveLength(1);
    expect(html("quiet")).toContain("quiet-notice");
    expect(html("ready")).not.toContain("quiet-notice");
  });
});

// Live wiring of the group key (crypto task 7.11).
const DRAFT_41 = "Shelter B needs water. Send help by 5 pm."; // 41 UTF-8 bytes
const WORDS = ["abandon", "ability", "able", "about"] as const;

function withGroup(view: Partial<GroupView>): UiState {
  const { state } = galleryFixture("ready");
  return { ...state, group: { ...state.group, load: "done", ...view } };
}

function group(locked: boolean): GroupView["group"] {
  return { name: "Shelter B", checkWords: WORDS, locked, persisted: true };
}

function live(state: UiState, a: ScreenActions = actions): string {
  return renderToString(
    h(Screen, {
      state,
      now: GALLERY_NOW,
      actions: a,
      source: null,
      reducedMotion: true,
    }),
  );
}

const transmitTag = (out: string) =>
  out.match(/<button[^>]*class="transmit-key"[^>]*>/)?.[0] ?? "";

describe("Screen live group key wiring", () => {
  it("mounts the bar, the quick keys and the SOS button in every power state", () => {
    const { state } = galleryFixture("ready");
    const states: UiState[] = [
      { ...state, power: "off" },
      { ...state, power: "selftest" },
      state,
      { ...state, fault: "modem" },
      { ...state, group: INITIAL_GROUP_VIEW },
    ];
    for (const s of states) {
      const out = live(s);
      expect(out).not.toMatch(/data-slot="group-key"[^>]*><\/div>/);
      expect(out).toMatch(/class="slot slot-group-key"/);
      expect(out).toContain('class="group-key-bar"');
      expect(out).toContain(">Group key</p>");
      expect(out).not.toMatch(/data-slot="sos"[^>]*><\/div>/);
      expect(out).not.toMatch(/data-slot="quick-keys"[^>]*><\/div>/);
      expect(out).toContain('class="sos-wrap"');
      expect(out).toContain('class="quick-keys"');
      // StatusWindow carries the Cancel: QuickKeys gets no cancel key.
      expect(out).not.toContain("quick-cancel");
    }
  });

  it("shows the Loading bar and a Transmit name with neither mode while the load is pending", () => {
    const { state } = galleryFixture("ready");
    const out = live({ ...state, group: INITIAL_GROUP_VIEW });
    expect(out).toContain('data-state="loading"');
    const tag = transmitTag(out);
    expect(tag).toContain("disabled");
    expect(tag).not.toMatch(/locked|open channel/i);
  });

  it("Open: open bar, 128-byte limit, Transmit, open channel", () => {
    const out = live({ ...withGroup({}), draft: DRAFT_41 });
    expect(out).toContain('data-state="open"');
    expect(out).toContain("41 / 128 B");
    expect(transmitTag(out)).toContain('aria-label="Transmit, open channel"');
  });

  it("Locked: bar with switch, 112-byte limit, the locked Transmit name and the Open_Mark", () => {
    const s = withGroup({ group: group(true) });
    const out = live({
      ...s,
      draft: DRAFT_41,
      tape: galleryFixture("received").state.tape,
    });
    expect(out).toContain('data-state="locked"');
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-checked="true"');
    expect(out).toContain("41 / 112 B");
    expect(transmitTag(out)).toContain(
      'aria-label="Transmit, locked to Shelter B"',
    );
    // Open_Mark on the open Heard slip while a group exists (crypto 10.8).
    expect(out).toContain(">Open<");
    expect(live({ ...withGroup({}), tape: s.tape })).not.toContain(">Open<");
  });

  it("Held open: switch at Open, 128-byte limit and the open name; the draft is kept", () => {
    const draft = "é".repeat(57); // 114 bytes: over the locked limit, within the open one
    const held = live({ ...withGroup({ group: group(false) }), draft });
    expect(held).toContain('data-state="held-open"');
    expect(held).toContain('aria-checked="false"');
    expect(held).toContain("114 / 128 B");
    expect(transmitTag(held)).not.toMatch(/\sdisabled/);
    const locked = live({ ...withGroup({ group: group(true) }), draft });
    expect(locked).toContain("114 / 112 B");
    expect(transmitTag(locked)).toMatch(/\sdisabled/);
    expect(transmitTag(locked)).toContain("Transmit, locked to Shelter B");
  });

  it("keeps the Transmit name while disabled by power off or a fault", () => {
    const s = withGroup({ group: group(true) });
    for (const t of [
      transmitTag(live({ ...s, power: "off" })),
      transmitTag(live({ ...s, fault: "modem" })),
    ]) {
      expect(t).toMatch(/\sdisabled/);
      expect(t).toContain('aria-label="Transmit, locked to Shelter B"');
    }
  });

  it("mounts each of the five key Sheets", () => {
    const s = withGroup({
      group: group(true),
      offer: {
        name: "Shelter C",
        checkWords: WORDS,
        ignoredNote: false,
        replacing: "Shelter B",
      },
    });
    for (const id of [
      "key-open",
      "key-create",
      "key-share",
      "key-join",
      "key-offer",
    ] as const) {
      expect(live({ ...s, sheet: id })).toContain(`data-sheet="${id}"`);
    }
  });

  it("Key_Join_Sheet: power reason first, then the microphone reason", () => {
    const s = { ...withGroup({}), sheet: "key-join" as const };
    const off = live({ ...s, power: "off", mic: "denied" });
    expect(off).toContain(copy.group.join.reasonPower);
    expect(off).not.toContain(copy.group.join.reasonMic);
    const noMic = live({ ...s, mic: "denied" });
    expect(noMic).toContain(copy.group.join.reasonMic);
    expect(live(s)).not.toContain(copy.group.join.reasonMic);
  });

  it("routes the key Sheet taps to the controller; Listen for key calls listenForKey once", () => {
    const calls: string[] = [];
    const rec =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push([name, ...args].join(":"));
    const a = keySheetActions({
      ...actions,
      sheetOpen: rec("sheetOpen"),
      sheetCloseIf: rec("sheetCloseIf"),
      createGroup: rec("createGroup"),
      joinGroup: rec("joinGroup"),
      leaveGroup: rec("leaveGroup"),
      listenForKey: rec("listenForKey"),
    });
    a.show("key-join");
    a.close("key-offer");
    a.create("Shelter B", true);
    a.join();
    a.leave();
    a.listen();
    expect(calls).toEqual([
      "sheetOpen:key-join",
      "sheetCloseIf:key-offer",
      "createGroup:Shelter B:true",
      "joinGroup",
      "leaveGroup",
      "listenForKey",
    ]);
  });

  it("passes the sheet context from the state", () => {
    const s = withGroup({ txBusy: true });
    expect(keySheetContext({ ...s, channel: "call" })).toEqual({
      power: true,
      micLive: true,
      channel: "call",
      inFlight: true,
      fault: false,
    });
    expect(
      keySheetContext({ ...s, power: "selftest", mic: "denied" }),
    ).toMatchObject({
      power: false,
      micLive: false,
    });
  });

  it("puts no key byte in the markup: no 16-byte hex run", () => {
    const out = live({
      ...withGroup({ group: group(true) }),
      sheet: "key-share",
    });
    expect(out).not.toMatch(/[0-9a-f]{32}/i);
  });
});
