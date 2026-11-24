/**
 * Position_Reader: the one place that reads the phone's position.
 * This is the only file that names `navigator.geolocation` (quick-actions 16.5).
 * It reads once per `read()` call, never watches, and never runs on its own.
 */
import type { Result } from "../protocol";
import type { Clock } from "./controller";
import type { Fix } from "./model/staging";

export type ReadErrorCode =
  | "DENIED"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "UNSUPPORTED"
  | "INVALID"
  | "CANCELLED";

export type ReadError = { readonly code: ReadErrorCode };
export type ReadResult = Result<Fix, ReadError>;

export interface PositionRead {
  readonly result: Promise<ReadResult>;
  cancel(): void;
}

export interface PositionReader {
  read(opts: { timeoutMs: number }): PositionRead;
}

/** Accuracy reported when the browser gives no finite value (fits one byte). */
export const UNKNOWN_ACCURACY_M = 255;

const fail = (code: ReadErrorCode): ReadResult => ({
  ok: false,
  error: { code },
});

/** Validates range and rounds accuracy up. Returns INVALID for bad coordinates. */
function toFix(lat: number, lon: number, accuracy: number): ReadResult {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return fail("INVALID");
  }
  const accuracyM = Number.isFinite(accuracy)
    ? Math.min(UNKNOWN_ACCURACY_M, Math.max(0, Math.ceil(accuracy)))
    : UNKNOWN_ACCURACY_M;
  return { ok: true, value: { lat, lon, accuracyM } };
}

/**
 * A read that settles once. The first of finish() or cancel() wins.
 * `start` runs inside the Promise executor, so it is synchronous with read().
 */
function makeRead(
  clock: Clock,
  timeoutMs: number,
  start: (finish: (r: ReadResult) => void) => void,
): PositionRead {
  let settle: (r: ReadResult) => void = () => {};
  let done = false;
  let timer: unknown = null;
  const result = new Promise<ReadResult>((resolve) => {
    const t0 = clock.now();
    settle = (r) => {
      if (done) return;
      done = true;
      if (timer !== null) clock.clear(timer);
      timer = null;
      resolve(r);
    };
    // The limit counts from this call, which is the tap handler.
    timer = clock.set(() => {
      timer = null;
      settle(fail("TIMEOUT"));
    }, timeoutMs);
    start((r) => {
      // A result at exactly timeoutMs loses: the timer is the limit.
      if (clock.now() - t0 >= timeoutMs) settle(fail("TIMEOUT"));
      else settle(r);
    });
  });
  return { result, cancel: () => settle(fail("CANCELLED")) };
}

export function createPositionReader(clock: Clock): PositionReader {
  return {
    read({ timeoutMs }) {
      const geo =
        typeof navigator === "undefined" ? undefined : navigator.geolocation;
      const secure =
        typeof isSecureContext === "undefined" ? false : isSecureContext;
      if (!geo || !secure) {
        return {
          result: Promise.resolve(fail("UNSUPPORTED")),
          cancel: () => {},
        };
      }
      return makeRead(clock, timeoutMs, (finish) => {
        geo.getCurrentPosition(
          (p) =>
            finish(
              toFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
            ),
          (e) => {
            // PERMISSION_DENIED = 1, POSITION_UNAVAILABLE = 2, TIMEOUT = 3
            finish(
              fail(
                e.code === 1
                  ? "DENIED"
                  : e.code === 3
                    ? "TIMEOUT"
                    : "UNAVAILABLE",
              ),
            );
          },
          { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
        );
      });
    },
  };
}

export type FakeScript =
  | { kind: "ok"; delayMs: number; fix?: Fix }
  | { kind: "denied" | "unavailable" | "timeout" | "invalid"; delayMs: number }
  | { kind: "pending" };

const DEFAULT_FAKE_FIX: Fix = { lat: 37.7749, lon: -122.4194, accuracyM: 12 };

/** Scripted reader for `vite dev`, unit tests and Playwright. */
export function createFakePosition(
  script: FakeScript,
  clock: Clock,
): PositionReader {
  return {
    read({ timeoutMs }) {
      return makeRead(clock, timeoutMs, (finish) => {
        if (script.kind === "pending") return;
        const out: ReadResult =
          script.kind === "ok"
            ? { ok: true, value: script.fix ?? DEFAULT_FAKE_FIX }
            : script.kind === "invalid"
              ? toFix(Number.NaN, 0, 0)
              : fail(
                  script.kind === "denied"
                    ? "DENIED"
                    : script.kind === "unavailable"
                      ? "UNAVAILABLE"
                      : "TIMEOUT",
                );
        clock.set(() => finish(out), script.delayMs);
      });
    },
  };
}
