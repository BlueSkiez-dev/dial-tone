import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Clock } from "./controller";
import {
  createFakePosition,
  createPositionReader,
  type ReadResult,
  UNKNOWN_ACCURACY_M,
} from "./position-reader";

/** Manual clock. `jump` moves `now` without firing timers, to test the exact-limit rule. */
function fakeClock(): Clock & {
  advance(ms: number): void;
  jump(ms: number): void;
} {
  let t = 1000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    set(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clear(h) {
      timers.delete(h as number);
    },
    jump(ms) {
      t += ms;
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let best: [number, { at: number; fn: () => void }] | null = null;
        for (const e of timers) {
          if (e[1].at <= end && (best === null || e[1].at < best[1].at)) {
            best = e;
          }
        }
        if (!best) break;
        timers.delete(best[0]);
        t = Math.max(t, best[1].at);
        best[1].fn();
      }
      t = end;
    },
  };
}

type Ok = (p: {
  coords: { latitude: number; longitude: number; accuracy: number };
}) => void;
type Err = (e: { code: number }) => void;

function installGeo(secure = true, present = true) {
  const getCurrentPosition = vi.fn();
  const watchPosition = vi.fn();
  vi.stubGlobal("navigator", {
    geolocation: present ? { getCurrentPosition, watchPosition } : undefined,
  });
  vi.stubGlobal("isSecureContext", secure);
  const call = () => {
    const c = getCurrentPosition.mock.calls[0] as [Ok, Err, unknown];
    return { ok: c[0], err: c[1], opts: c[2] };
  };
  return { getCurrentPosition, watchPosition, call };
}

const pos = (latitude: number, longitude: number, accuracy: number) => ({
  coords: { latitude, longitude, accuracy },
});

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createPositionReader", () => {
  it("returns the fix with accuracy rounded up", async () => {
    const g = installGeo();
    const clock = fakeClock();
    const r = createPositionReader(clock).read({ timeoutMs: 30_000 });
    g.call().ok(pos(37.5, -122.25, 12.2));
    expect(await r.result).toEqual({
      ok: true,
      value: { lat: 37.5, lon: -122.25, accuracyM: 13 },
    });
  });

  it("reports 255 when accuracy is not finite or above 255", async () => {
    for (const acc of [Number.NaN, Number.POSITIVE_INFINITY, 1000]) {
      const g = installGeo();
      const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
      g.call().ok(pos(1, 2, acc));
      const res = await r.result;
      expect(res.ok && res.value.accuracyM).toBe(UNKNOWN_ACCURACY_M);
    }
  });

  it.each([
    [1, "DENIED"],
    [2, "UNAVAILABLE"],
    [3, "TIMEOUT"],
  ])("maps error code %i to %s", async (code, expected) => {
    const g = installGeo();
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    g.call().err({ code });
    expect(await r.result).toEqual({ ok: false, error: { code: expected } });
  });

  it.each([
    [91, 0],
    [-90.5, 0],
    [0, 180.5],
    [0, -181],
    [Number.NaN, 0],
  ])("rejects out-of-range coordinates (%f, %f) as INVALID", async (la, lo) => {
    const g = installGeo();
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    g.call().ok(pos(la, lo, 5));
    expect(await r.result).toEqual({ ok: false, error: { code: "INVALID" } });
  });

  it("accepts the range limits", async () => {
    const g = installGeo();
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    g.call().ok(pos(-90, 180, 0));
    expect((await r.result).ok).toBe(true);
  });

  it("calls getCurrentPosition once with the fixed options and never watchPosition", async () => {
    const g = installGeo();
    const clock = fakeClock();
    const r = createPositionReader(clock).read({ timeoutMs: 30_000 });
    expect(g.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(g.call().opts).toEqual({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30_000,
    });
    clock.advance(30_000);
    await r.result;
    expect(g.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(g.watchPosition).not.toHaveBeenCalled();
  });

  it("own timer wins over a late callback", async () => {
    const g = installGeo();
    const clock = fakeClock();
    const r = createPositionReader(clock).read({ timeoutMs: 30_000 });
    clock.advance(30_000);
    g.call().ok(pos(1, 2, 3));
    expect(await r.result).toEqual({ ok: false, error: { code: "TIMEOUT" } });
  });

  it("accepts a fix at 29,999 ms and ignores one at exactly 30,000 ms", async () => {
    const g1 = installGeo();
    const c1 = fakeClock();
    const r1 = createPositionReader(c1).read({ timeoutMs: 30_000 });
    c1.advance(29_999);
    g1.call().ok(pos(1, 2, 3));
    expect((await r1.result).ok).toBe(true);

    const g2 = installGeo();
    const c2 = fakeClock();
    const r2 = createPositionReader(c2).read({ timeoutMs: 30_000 });
    c2.jump(30_000); // the callback runs at the limit before the timer does
    g2.call().ok(pos(1, 2, 3));
    expect(await r2.result).toEqual({ ok: false, error: { code: "TIMEOUT" } });
  });

  it("cancel() makes a later answer ignored", async () => {
    const g = installGeo();
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    r.cancel();
    g.call().ok(pos(1, 2, 3));
    expect(await r.result).toEqual({ ok: false, error: { code: "CANCELLED" } });
  });

  it("cancel() after a result changes nothing", async () => {
    const g = installGeo();
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    g.call().ok(pos(1, 2, 3));
    r.cancel();
    expect((await r.result).ok).toBe(true);
  });

  it("gives UNSUPPORTED without calling geolocation in an insecure context", async () => {
    const g = installGeo(false);
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    expect(await r.result).toEqual({
      ok: false,
      error: { code: "UNSUPPORTED" },
    });
    expect(g.getCurrentPosition).not.toHaveBeenCalled();
    expect(g.watchPosition).not.toHaveBeenCalled();
    r.cancel();
  });

  it("gives UNSUPPORTED when geolocation is missing", async () => {
    installGeo(true, false);
    const r = createPositionReader(fakeClock()).read({ timeoutMs: 30_000 });
    expect(await r.result).toEqual({
      ok: false,
      error: { code: "UNSUPPORTED" },
    });
  });
});

describe("createFakePosition", () => {
  const run = (
    script: Parameters<typeof createFakePosition>[0],
    advanceMs: number,
    timeoutMs = 30_000,
  ) => {
    const clock = fakeClock();
    const r = createFakePosition(script, clock).read({ timeoutMs });
    let out: ReadResult | undefined;
    r.result.then((x) => {
      out = x;
    });
    clock.advance(advanceMs);
    const get = async () => {
      await Promise.resolve();
      return out;
    };
    return { r, clock, get };
  };

  it("ok gives the default fix after its delay, not before", async () => {
    const h = run({ kind: "ok", delayMs: 500 }, 499);
    expect(await h.get()).toBeUndefined();
    h.clock.advance(1);
    expect(await h.get()).toEqual({
      ok: true,
      value: { lat: 37.7749, lon: -122.4194, accuracyM: 12 },
    });
  });

  it("ok gives a supplied fix", async () => {
    const fix = { lat: 1, lon: 2, accuracyM: 3 };
    const h = run({ kind: "ok", delayMs: 0, fix }, 0);
    expect(await h.get()).toEqual({ ok: true, value: fix });
  });

  it.each([
    ["denied", "DENIED"],
    ["unavailable", "UNAVAILABLE"],
    ["timeout", "TIMEOUT"],
    ["invalid", "INVALID"],
  ] as const)("%s gives %s", async (kind, code) => {
    const h = run({ kind, delayMs: 100 }, 100);
    expect(await h.get()).toEqual({ ok: false, error: { code } });
  });

  it("pending never settles until the time limit", async () => {
    const h = run({ kind: "pending" }, 29_999);
    expect(await h.get()).toBeUndefined();
    h.clock.advance(1);
    expect(await h.get()).toEqual({ ok: false, error: { code: "TIMEOUT" } });
  });

  it("pending ends with CANCELLED on cancel()", async () => {
    const h = run({ kind: "pending" }, 10);
    h.r.cancel();
    expect(await h.get()).toEqual({ ok: false, error: { code: "CANCELLED" } });
  });

  it("a delay at or beyond the time limit gives TIMEOUT", async () => {
    const h = run({ kind: "ok", delayMs: 30_000 }, 30_000);
    expect(await h.get()).toEqual({ ok: false, error: { code: "TIMEOUT" } });
  });
});
