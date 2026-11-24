/**
 * Hold_Guard: the only source of the SOS `fire` effect.
 *
 * Pure state machine. No DOM global, no Preact, no clock: time arrives as the
 * `at` argument of `stepGuard` and the `now` argument of `holdProgress`.
 */

export const HOLD_MS = 2000;
export const CONFIRM_MS = 5000;

export type Source = "pointer" | "key";

export interface GuardState {
  readonly hold: null | {
    readonly src: Source;
    readonly since: number;
    readonly fired: boolean;
  };
  /** Window end, or null while closed. */
  readonly confirmUntil: number | null;
  /** Source of the tap that opened the window. Decides whether focus moves to Send now. */
  readonly confirmBy: Source | null;
  /** A click that follows a completed pointer hold must not open the window. */
  readonly suppressClick: boolean;
}

export type GuardEvent =
  | { type: "down"; src: Source }
  | { type: "up"; src: Source }
  | { type: "repeat" }
  | { type: "cancel" }
  | { type: "click" }
  | { type: "confirm" }
  | { type: "reset" }
  | { type: "tick" };

export type GuardEffect =
  | "fire"
  | "hold-started"
  | "confirm-opened"
  | "confirm-closed";

export const IDLE_GUARD: GuardState = Object.freeze({
  hold: null,
  confirmUntil: null,
  confirmBy: null,
  suppressClick: false,
});

/** Apply elapsed time: fire a completed hold, close an expired window. */
function advance(
  s: GuardState,
  at: number,
): { state: GuardState; effects: GuardEffect[] } {
  const effects: GuardEffect[] = [];
  let state = s;
  if (
    state.hold !== null &&
    !state.hold.fired &&
    at - state.hold.since >= HOLD_MS
  ) {
    state = { ...state, hold: { ...state.hold, fired: true } };
    effects.push("fire");
  }
  if (state.confirmUntil !== null && at >= state.confirmUntil) {
    state = { ...state, confirmUntil: null, confirmBy: null };
    effects.push("confirm-closed");
  }
  return { state, effects };
}

function nextWake(s: GuardState): number | null {
  if (s.hold !== null && !s.hold.fired) return s.hold.since + HOLD_MS;
  return s.confirmUntil;
}

export function stepGuard(
  s: GuardState,
  e: GuardEvent,
  at: number,
): {
  state: GuardState;
  effects: readonly GuardEffect[];
  wakeAt: number | null;
} {
  const adv = advance(s, at);
  let state = adv.state;
  const effects = adv.effects;

  switch (e.type) {
    case "down": {
      if (state.hold !== null) break;
      if (state.confirmUntil !== null) effects.push("confirm-closed");
      state = {
        hold: { src: e.src, since: at, fired: false },
        confirmUntil: null,
        confirmBy: null,
        suppressClick: false,
      };
      effects.push("hold-started");
      break;
    }
    case "up": {
      const h = state.hold;
      if (h === null || h.src !== e.src) break;
      if (h.fired) {
        state = { ...state, hold: null, suppressClick: e.src === "pointer" };
      } else if (e.src === "key") {
        // The button stops the native key click, so a short key press opens the window here.
        state = {
          ...state,
          hold: null,
          suppressClick: false,
          confirmUntil: at + CONFIRM_MS,
          confirmBy: "key",
        };
        effects.push("confirm-opened");
      } else {
        state = { ...state, hold: null, suppressClick: false };
      }
      break;
    }
    case "cancel": {
      if (state.hold === null) break;
      state = { ...state, hold: null, suppressClick: false };
      break;
    }
    case "click": {
      if (state.suppressClick) {
        state = { ...state, suppressClick: false };
        break;
      }
      if (state.hold !== null) break;
      if (state.confirmUntil === null) effects.push("confirm-opened");
      state = { ...state, confirmUntil: at + CONFIRM_MS, confirmBy: "pointer" };
      break;
    }
    case "confirm": {
      if (state.confirmUntil === null) break;
      effects.push("fire", "confirm-closed");
      state = { ...state, confirmUntil: null, confirmBy: null };
      break;
    }
    case "reset": {
      if (state.confirmUntil !== null) effects.push("confirm-closed");
      state = IDLE_GUARD;
      break;
    }
    case "repeat":
    case "tick":
      break;
  }

  return { state, effects, wakeAt: nextWake(state) };
}

/** Ring fill, 0..1. */
export function holdProgress(s: GuardState, now: number): number {
  const h = s.hold;
  if (h === null) return 0;
  if (h.fired) return 1;
  const p = (now - h.since) / HOLD_MS;
  return p <= 0 ? 0 : Math.min(p, 1);
}

/** Next instant the guard needs a `tick`, or null. */
export function wakeAt(s: GuardState): number | null {
  return nextWake(s);
}
