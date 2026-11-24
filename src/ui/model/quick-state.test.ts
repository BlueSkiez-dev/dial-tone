import { describe, expect, it } from "vitest";
import { INITIAL_GROUP_VIEW } from "./group-model";
import {
  CONNECT_HOLD_MS,
  FLASH_MS,
  initialState,
  reduce,
  type UiEvent,
  type UiState,
} from "./reducer";
import { HOLD_MS, IDLE_GUARD, stepGuard } from "./sos-hold";
import { STALE_MS, type Staging } from "./staging";
import { statusView, transmitState } from "./status";
import type { Slip } from "./tape";

const run = (s: UiState, events: readonly UiEvent[]): UiState =>
  events.reduce(reduce, s);

const ready = (): UiState =>
  run(
    initialState({
      tape: [],
      draft: "",
      channel: "room",
      flags: {
        onboarded: true,
        micWasGranted: true,
        firstPowerShown: true,
        groupHint: null,
      },
    }),
    [
      { type: "power-tap", now: 0 },
      { type: "started", now: 0, mic: "live" },
      { type: "self-test-done", now: 600 },
      { type: "group-view", view: { ...INITIAL_GROUP_VIEW, load: "done" } },
    ],
  );

const reading: Staging = {
  type: "location",
  position: null,
  reading: true,
  readId: 1,
  tappedAt: 0,
  stale: false,
};
const located = (readAt: number, stale = false): Staging => ({
  type: "location",
  position: { lat: 1, lon: 2, accuracyM: 5, readAt },
  reading: false,
  readId: null,
  tappedAt: null,
  stale,
});
const holding = stepGuard(
  IDLE_GUARD,
  { type: "down", src: "pointer" },
  0,
).state;
const openWindow = stepGuard(IDLE_GUARD, { type: "click" }, 0).state;

const slipOf = (kind: "safe" | "location" | "sos" | "heard"): Slip => {
  const base = { id: `x-${kind}`, at: 1, text: "t", bytes: 1, hop: 0 };
  if (kind === "location") {
    return {
      ...base,
      kind,
      place: { lat: 1, lon: 2, accuracyM: 3 },
    };
  }
  return { ...base, kind };
};

describe("reducer: stage, sos-guard, flash", () => {
  it("stage sets and clears staging, same object is a no-op", () => {
    const s = ready();
    const staged = reduce(s, { type: "stage", staging: { type: "safe" } });
    expect(staged.staging).toEqual({ type: "safe" });
    expect(reduce(staged, { type: "stage", staging: staged.staging })).toBe(
      staged,
    );
    expect(reduce(staged, { type: "stage", staging: null }).staging).toBeNull();
  });

  it("sos-guard stores the guard state, same object is a no-op", () => {
    const s = reduce(ready(), { type: "sos-guard", state: holding });
    expect(s.sos).toBe(holding);
    expect(reduce(s, { type: "sos-guard", state: holding })).toBe(s);
  });

  it("flash sets key and expires FLASH_MS later", () => {
    const s = reduce(ready(), { type: "flash", key: "cleared", now: 1000 });
    expect(s.flash).toEqual({ key: "cleared", until: 1000 + FLASH_MS });
    expect(FLASH_MS).toBe(3000);
  });

  it("power-off and power-on reset clear staging, guard, flash and connectSos", () => {
    let s = run(ready(), [
      { type: "stage", staging: { type: "safe" } },
      { type: "sos-guard", state: holding },
      { type: "flash", key: "cleared", now: 10 },
      { type: "slip", slip: slipOf("sos"), now: 10 },
    ]);
    expect(s.connectSos).toBe(true);
    s = reduce(s, { type: "power-tap", now: 20 });
    expect(s.power).toBe("off");
    expect(s.staging).toBeNull();
    expect(s.sos).toBe(IDLE_GUARD);
    expect(s.flash).toBeNull();
    expect(s.connectSos).toBe(false);
  });

  it("start-failed resets the guard", () => {
    const s = run(ready(), [
      { type: "sos-guard", state: holding },
      { type: "start-failed", code: "MODEM_LOAD_FAILED" },
    ]);
    expect(s.sos).toBe(IDLE_GUARD);
    expect(s.fault).toBe("modem");
  });
});

describe("reducer: CONNECT hold for quick slips", () => {
  it.each(["safe", "location", "sos", "heard"] as const)(
    "%s starts the hold, connectSos only for sos",
    (kind) => {
      const s = reduce(ready(), {
        type: "slip",
        slip: slipOf(kind),
        now: 1000,
      });
      expect(s.connectUntil).toBe(1000 + CONNECT_HOLD_MS);
      expect(s.connectSos).toBe(kind === "sos");
      const v = statusView(s, 1001);
      expect(v.code).toBe("CONNECT");
      expect(v.hintKey).toBe(kind === "sos" ? "sos-heard" : "connect");
    },
  );

  it("a later non-SOS slip or frame-heard clears connectSos", () => {
    const sos = reduce(ready(), { type: "slip", slip: slipOf("sos"), now: 1 });
    expect(
      reduce(sos, { type: "slip", slip: slipOf("safe"), now: 2 }).connectSos,
    ).toBe(false);
    expect(reduce(sos, { type: "frame-heard", now: 2 }).connectSos).toBe(false);
  });
});

describe("statusView hint priority", () => {
  const long = "a".repeat(200);

  it("SOS hold beats too-long, flash, finding and position-old", () => {
    const s = {
      ...ready(),
      draft: long,
      sos: holding,
      flash: { key: "cleared" as const, until: 9999 },
      staging: reading,
    };
    const v = statusView(s, 10);
    expect(v.hintKey).toBe("sos-hold");
    expect(v.sosOpen).toBe(true);
  });

  it("too-long beats flash and finding", () => {
    const s = {
      ...ready(),
      draft: long,
      flash: { key: "cleared" as const, until: 9999 },
      staging: reading,
    };
    expect(statusView(s, 10).hintKey).toBe("too-long");
  });

  it("flash beats finding, finding beats position-old, then fallback", () => {
    const base = ready();
    const flash = { key: "cleared" as const, until: 5000 };
    expect(statusView({ ...base, flash, staging: reading }, 10).hintKey).toBe(
      "cleared",
    );
    // flash expired
    expect(statusView({ ...base, flash, staging: reading }, 5000).hintKey).toBe(
      "finding",
    );
    expect(statusView({ ...base, staging: located(0, true) }, 10).hintKey).toBe(
      "position-old",
    );
    expect(statusView({ ...base, staging: located(0) }, STALE_MS).hintKey).toBe(
      "position-old",
    );
    expect(statusView({ ...base, staging: located(0) }, 10).hintKey).toBe(
      "listening",
    );
  });

  it("sos-confirm flashes never become the visible hint", () => {
    for (const key of [
      "sos-confirm-open",
      "sos-confirm-open-locked",
      "sos-confirm-closed",
    ] as const) {
      const base = ready();
      const s = { ...base, flash: { key, until: 9999 } };
      // Same visible hint and readout. Only the hidden announcement differs.
      expect({ ...statusView(s, 10), announce: null }).toEqual(
        statusView(base, 10),
      );
      expect(statusView(s, 10).announce).toBe(key);
    }
  });

  it("an open Confirm_Window keeps the prior hint and readout", () => {
    const base = ready();
    const s = { ...base, sos: openWindow };
    expect(statusView(s, 10)).toEqual(statusView(base, 10));
    expect(statusView(s, 10).sosOpen).toBe(false);
  });

  it("cancelable only while reading", () => {
    const base = ready();
    expect(statusView({ ...base, staging: reading }, 10).cancelable).toBe(true);
    expect(statusView({ ...base, staging: located(0) }, 10).cancelable).toBe(
      false,
    );
    expect(
      statusView({ ...base, staging: { type: "safe" } }, 10).cancelable,
    ).toBe(false);
    expect(statusView(base, 10).cancelable).toBe(false);
  });

  it("sosOpen is false on every row except sos-hold", () => {
    const base = ready();
    expect(statusView(base, 10).sosOpen).toBe(false);
    expect(statusView({ ...base, staging: reading }, 10).sosOpen).toBe(false);
    expect(statusView({ ...base, sos: holding }, 10).sosOpen).toBe(true);
    expect(HOLD_MS).toBe(2000);
  });
});

describe("transmitState soft versus disabled", () => {
  const withText = (extra: Partial<UiState>): UiState => ({
    ...ready(),
    draft: "hello",
    ...extra,
  });

  it("is default for text and for a safe stage", () => {
    expect(transmitState(withText({}), 0)).toBe("default");
    expect(transmitState(withText({ staging: { type: "safe" } }), 0)).toBe(
      "default",
    );
  });

  it("is soft while reading, with no position, and when stale", () => {
    expect(transmitState(withText({ staging: reading }), 0)).toBe("soft");
    const none: Staging = { ...reading, reading: false, readId: null };
    expect(transmitState(withText({ staging: none }), 0)).toBe("soft");
    expect(transmitState(withText({ staging: located(0) }), STALE_MS)).toBe(
      "soft",
    );
    expect(transmitState(withText({ staging: located(0, true) }), 1)).toBe(
      "soft",
    );
  });

  it("is default for a fresh position", () => {
    expect(transmitState(withText({ staging: located(0) }), STALE_MS - 1)).toBe(
      "default",
    );
  });

  it("is truly disabled for too long, empty text, power off, fault, sending and pending key load", () => {
    expect(transmitState(withText({ draft: "a".repeat(300) }), 0)).toBe(
      "disabled",
    );
    expect(transmitState(withText({ draft: "" }), 0)).toBe("disabled");
    expect(transmitState(withText({ power: "off" }), 0)).toBe("disabled");
    expect(transmitState(withText({ fault: "modem" }), 0)).toBe("disabled");
    expect(
      transmitState(
        withText({ tx: { phase: "sending", startedAt: 0, airtimeMs: 1 } }),
        0,
      ),
    ).toBe("sending");
    expect(transmitState(withText({ group: INITIAL_GROUP_VIEW }), 0)).toBe(
      "disabled",
    );
  });
});
