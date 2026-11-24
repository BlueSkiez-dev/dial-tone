import { describe, expect, it } from "vitest";
import {
  CONFIRM_MS,
  type GuardEvent,
  type GuardState,
  HOLD_MS,
  IDLE_GUARD,
  stepGuard,
} from "./sos-hold";

function run(
  steps: readonly [GuardEvent, number][],
  from: GuardState = IDLE_GUARD,
) {
  let state = from;
  const log: { effects: readonly string[] }[] = [];
  for (const [e, at] of steps) {
    const r = stepGuard(state, e, at);
    state = r.state;
    log.push({ effects: r.effects });
  }
  return { state, log, last: log[log.length - 1]?.effects ?? [] };
}

const fires = (log: { effects: readonly string[] }[]) =>
  log.flatMap((l) => l.effects).filter((x) => x === "fire").length;

describe("Hold_Guard hold", () => {
  it("does not fire at 1999 ms and fires at 2000 ms", () => {
    const r = run([
      [{ type: "down", src: "pointer" }, 0],
      [{ type: "tick" }, HOLD_MS - 1],
    ]);
    expect(r.last).toEqual([]);
    const r2 = run([
      [{ type: "down", src: "pointer" }, 0],
      [{ type: "tick" }, HOLD_MS],
    ]);
    expect(r2.last).toEqual(["fire"]);
  });

  it("ignores key repeat and fires once", () => {
    const r = run([
      [{ type: "down", src: "key" }, 0],
      [{ type: "repeat" }, 100],
      [{ type: "repeat" }, 200],
      [{ type: "tick" }, HOLD_MS],
      [{ type: "tick" }, HOLD_MS + 500],
      [{ type: "up", src: "key" }, HOLD_MS + 600],
    ]);
    expect(fires(r.log)).toBe(1);
    expect(r.log[1]?.effects).toEqual([]);
    expect(r.log[2]?.effects).toEqual([]);
    expect(r.state.confirmUntil).toBeNull();
  });

  it("suppresses the click after a fired pointer hold", () => {
    const r = run([
      [{ type: "down", src: "pointer" }, 0],
      [{ type: "up", src: "pointer" }, HOLD_MS],
      [{ type: "click" }, HOLD_MS + 1],
    ]);
    expect(r.log[1]?.effects).toEqual(["fire"]);
    expect(r.last).toEqual([]);
    expect(r.state.confirmUntil).toBeNull();
    expect(r.state.suppressClick).toBe(false);
  });

  it("opens the window on a click after an early pointer release", () => {
    const r = run([
      [{ type: "down", src: "pointer" }, 0],
      [{ type: "up", src: "pointer" }, 500],
      [{ type: "click" }, 501],
    ]);
    expect(fires(r.log)).toBe(0);
    expect(r.last).toEqual(["confirm-opened"]);
    expect(r.state.confirmUntil).toBe(501 + CONFIRM_MS);
    expect(r.state.confirmBy).toBe("pointer");
  });

  it("opens the window on an early key release", () => {
    const r = run([
      [{ type: "down", src: "key" }, 0],
      [{ type: "up", src: "key" }, 500],
    ]);
    expect(r.last).toEqual(["confirm-opened"]);
    expect(r.state.hold).toBeNull();
    expect(r.state.confirmUntil).toBe(500 + CONFIRM_MS);
    expect(r.state.confirmBy).toBe("key");
  });
});

describe("Hold_Guard confirm window", () => {
  it("restarts the window on a second tap without a new open effect", () => {
    const r = run([
      [{ type: "click" }, 0],
      [{ type: "click" }, 3000],
    ]);
    expect(r.last).toEqual([]);
    expect(r.state.confirmUntil).toBe(3000 + CONFIRM_MS);
  });

  it("closes the window when a hold starts", () => {
    const r = run([
      [{ type: "click" }, 0],
      [{ type: "down", src: "pointer" }, 1000],
    ]);
    expect(r.last).toEqual(["confirm-closed", "hold-started"]);
    expect(r.state.confirmUntil).toBeNull();
    expect(r.state.hold).not.toBeNull();
  });

  it("fires on confirm at 4999 ms", () => {
    const r = run([
      [{ type: "click" }, 0],
      [{ type: "confirm" }, CONFIRM_MS - 1],
    ]);
    expect(r.last).toEqual(["fire", "confirm-closed"]);
    expect(r.state.confirmUntil).toBeNull();
  });

  it("does not fire on confirm at 5000 ms, the window has closed", () => {
    const r = run([
      [{ type: "click" }, 0],
      [{ type: "confirm" }, CONFIRM_MS],
    ]);
    expect(r.last).toEqual(["confirm-closed"]);
    expect(fires(r.log)).toBe(0);
  });

  it("ignores confirm when no window is open", () => {
    expect(run([[{ type: "confirm" }, 0]]).last).toEqual([]);
  });
});

describe("Hold_Guard reset", () => {
  it("closes an open window and returns to idle", () => {
    const r = run([
      [{ type: "click" }, 0],
      [{ type: "reset" }, 100],
    ]);
    expect(r.last).toEqual(["confirm-closed"]);
    expect(r.state).toEqual(IDLE_GUARD);
  });

  it("cancels a hold without firing", () => {
    const r = run([
      [{ type: "down", src: "key" }, 0],
      [{ type: "reset" }, 100],
      [{ type: "tick" }, HOLD_MS + 100],
    ]);
    expect(r.state).toEqual(IDLE_GUARD);
    expect(fires(r.log)).toBe(0);
  });
});
