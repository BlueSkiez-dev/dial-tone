import { describe, expect, it } from "vitest";
import {
  CONNECT_HOLD_MS,
  initialState,
  reduce,
  type UiEvent,
  type UiState,
} from "./reducer";
import { signalDirection, statusView } from "./status";

function run(s: UiState, events: readonly UiEvent[]): UiState {
  return events.reduce(reduce, s);
}

const off = (): UiState =>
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
  });

const ready = (): UiState =>
  run(off(), [
    { type: "power-tap", now: 0 },
    { type: "started", now: 0, mic: "live" },
    { type: "self-test-done", now: 600 },
  ]);

describe("statusView during the frame-heard hold (crypto Requirements 16.1, 16.2)", () => {
  it("lights MR and RD and reads CONNECT until the hold ends", () => {
    const s = reduce(ready(), { type: "frame-heard", now: 1000 });
    const during = statusView(s, 1000 + CONNECT_HOLD_MS - 1);
    expect(during.code).toBe("CONNECT");
    expect(during.hintKey).toBe("connect");
    expect(during.leds).toMatchObject({ MR: true, RD: true, SD: false });
    expect(signalDirection(s, 1000 + CONNECT_HOLD_MS - 1)).toBe("down");
    const after = statusView(s, 1000 + CONNECT_HOLD_MS);
    expect(after.code).toBe("OK");
    expect(after.leds.RD).toBe(false);
    expect(signalDirection(s, 1000 + CONNECT_HOLD_MS)).toBe("idle");
  });

  it("sending wins over the hold", () => {
    const s = run(ready(), [
      { type: "frame-heard", now: 1000 },
      { type: "tx-start", now: 1100, airtimeMs: 2000 },
    ]);
    expect(statusView(s, 1200).code).toBe("ATDT");
    expect(statusView(s, 1200).leds.RD).toBe(false);
    expect(signalDirection(s, 1200)).toBe("up");
  });

  it("with power off, frame-heard changes nothing on the screen", () => {
    const s = off();
    const next = reduce(s, { type: "frame-heard", now: 1000 });
    expect(next).toBe(s);
    expect(statusView(next, 1001)).toEqual(statusView(s, 1001));
    expect(statusView(next, 1001).code).toBe("— — —");
    expect(signalDirection(next, 1001)).toBe("idle");
  });
});
