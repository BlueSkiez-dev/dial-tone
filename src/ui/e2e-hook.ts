import type { TransportEvent } from "../audio";
import type { Clock, Controller } from "./controller";
import { carrierRearmed, type UiState } from "./model/reducer";
import {
  createFakePosition,
  type FakeScript,
  type PositionReader,
} from "./position-reader";
import type { UiTransport } from "./transport-seam";

export type TransportEventLike = TransportEvent;

/** A Position_Reader that uses the real one until a fake script is set. */
export interface ScriptedPositionReader {
  readonly reader: PositionReader;
  /** Sets the script for later reads; null goes back to the real reader. */
  setScript(script: FakeScript | null): void;
}

export function createScriptedPositionReader(
  real: PositionReader,
  clock: Clock,
): ScriptedPositionReader {
  let script: FakeScript | null = null;
  return {
    reader: {
      read: (opts) =>
        (script === null ? real : createFakePosition(script, clock)).read(opts),
    },
    setScript: (next) => {
      script = next;
    },
  };
}

const FAKE_KINDS = [
  "ok",
  "denied",
  "unavailable",
  "timeout",
  "invalid",
  "pending",
] as const;

/** Accepts only well-formed scripts, so a bad call from a test cannot throw in a read. */
function parseScript(value: unknown): FakeScript | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const kind = FAKE_KINDS.find((k) => k === v.kind);
  if (kind === undefined) return null;
  if (kind === "pending") return { kind };
  const delayMs =
    typeof v.delayMs === "number" && Number.isFinite(v.delayMs)
      ? Math.max(0, v.delayMs)
      : 0;
  if (kind !== "ok") return { kind, delayMs };
  const f = v.fix as Record<string, unknown> | undefined;
  if (
    f &&
    typeof f.lat === "number" &&
    typeof f.lon === "number" &&
    typeof f.accuracyM === "number"
  ) {
    return {
      kind,
      delayMs,
      fix: { lat: f.lat, lon: f.lon, accuracyM: f.accuracyM },
    };
  }
  return { kind, delayMs };
}

/** What Playwright can read through `window.__dialtone`. */
export interface DialtoneHook {
  getState(): UiState;
  /** True once the 2.5 s carrier quiet period has passed, so the next burst shows CARRIER. */
  carrierRearmed(): boolean;
  /** Every transport event seen since the hook was installed, oldest first. */
  readonly events: TransportEventLike[];
  /** Copies of every wire handed to `transport.send`, oldest first (no key material). */
  readonly sent: Uint8Array[];
  /**
   * Scripts the next Location reads (quick-actions 19.21). Pass null for the real reader.
   * Only present when the page built a scripted reader. It cannot send an SOS.
   */
  setFakePosition?(script: FakeScript | null): void;
}

/** The hook exists only when the URL carries `e2e=1`. */
export function isE2eEnabled(search: string): boolean {
  return new URLSearchParams(search).get("e2e") === "1";
}

/**
 * Installs `target.__dialtone` when the flag is set. Returns true if installed.
 * Without the flag it leaves `target` untouched.
 */
export function installE2eHook(
  target: object,
  search: string,
  controller: Pick<Controller, "getState" | "now">,
  transport: Pick<UiTransport, "subscribe"> &
    Partial<Pick<UiTransport, "send">>,
  position?: Pick<ScriptedPositionReader, "setScript">,
): boolean {
  if (!isE2eEnabled(search)) return false;
  const events: TransportEventLike[] = [];
  const sent: Uint8Array[] = [];
  transport.subscribe((event) => {
    events.push(event);
  });
  // Record sent wires by wrapping send; the controller looks `send` up on each call.
  const send = transport.send;
  if (typeof send === "function") {
    try {
      transport.send = (wire: Uint8Array) => {
        sent.push(wire.slice());
        return send.call(transport, wire);
      };
    } catch {
      // A frozen transport records nothing; the hook still works.
    }
  }
  const hook: DialtoneHook = {
    getState: () => controller.getState(),
    carrierRearmed: () =>
      carrierRearmed(controller.getState().carrier, controller.now()),
    events,
    sent,
    ...(position
      ? {
          setFakePosition: (script: FakeScript | null) =>
            position.setScript(script === null ? null : parseScript(script)),
        }
      : {}),
  };
  Object.defineProperty(target, "__dialtone", {
    value: hook,
    configurable: true,
  });
  return true;
}
