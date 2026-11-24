import { describe, expect, it } from "vitest";
import {
  type Fix,
  LOCATE_MS,
  positionAge,
  reduceStaging,
  STALE_MS,
  type Staging,
  sendBlock,
} from "./staging";

const FIX: Fix = { lat: 6.4612, lon: 3.4031, accuracyM: 12 };

const SAFE: Staging = { type: "safe" };
const reading = (readId = 1, tappedAt = 1000): Staging => ({
  type: "location",
  position: null,
  reading: true,
  readId,
  tappedAt,
  stale: false,
});
const held = (readAt = 5000, stale = false): Staging => ({
  type: "location",
  position: { ...FIX, readAt },
  reading: false,
  readId: null,
  tappedAt: null,
  stale,
});

describe("reduceStaging transitions", () => {
  it("tap-safe from null stages SAFE and says staged-safe", () => {
    const r = reduceStaging(null, { type: "tap-safe" });
    expect(r.staging).toEqual(SAFE);
    expect(r.effects).toEqual([{ type: "say", key: "staged-safe" }]);
  });

  it("tap-safe on SAFE is a no-op with already-staged", () => {
    const r = reduceStaging(SAFE, { type: "tap-safe" });
    expect(r.staging).toBe(SAFE);
    expect(r.effects).toEqual([{ type: "say", key: "already-staged" }]);
  });

  it("tap-safe over a reading location cancels the read", () => {
    const r = reduceStaging(reading(), { type: "tap-safe" });
    expect(r.staging).toEqual(SAFE);
    expect(r.effects).toEqual([
      { type: "cancel-read" },
      { type: "say", key: "staged-safe" },
    ]);
  });

  it("tap-safe over an idle location does not cancel", () => {
    const r = reduceStaging(held(), { type: "tap-safe" });
    expect(r.staging).toEqual(SAFE);
    expect(r.effects).toEqual([{ type: "say", key: "staged-safe" }]);
  });

  it("tap-location from null and from SAFE starts a read", () => {
    for (const from of [null, SAFE]) {
      const r = reduceStaging(from, {
        type: "tap-location",
        readId: 4,
        now: 700,
      });
      expect(r.staging).toEqual(reading(4, 700));
      expect(r.effects).toEqual([
        { type: "start-read", readId: 4 },
        { type: "say", key: "staged-location" },
      ]);
    }
  });

  it("tap-location while reading says already-reading", () => {
    const s = reading();
    const r = reduceStaging(s, { type: "tap-location", readId: 2, now: 2000 });
    expect(r.staging).toBe(s);
    expect(r.effects).toEqual([{ type: "say", key: "already-reading" }]);
  });

  it("tap-location with a held position refreshes and keeps the position", () => {
    const s = held(5000);
    const r = reduceStaging(s, { type: "tap-location", readId: 2, now: 9000 });
    expect(r.staging).toEqual({
      ...s,
      reading: true,
      readId: 2,
      tappedAt: 9000,
    });
    expect(r.effects).toEqual([{ type: "start-read", readId: 2 }]);
  });

  it("fix with the matching readId stores the position and sets own", () => {
    const r = reduceStaging(reading(1, 1000), {
      type: "fix",
      readId: 1,
      fix: FIX,
      now: 3000,
    });
    expect(r.staging).toEqual({
      type: "location",
      position: { ...FIX, readAt: 3000 },
      reading: false,
      readId: null,
      tappedAt: null,
      stale: false,
    });
    expect(r.effects).toEqual([{ type: "own-position", fix: FIX, at: 3000 }]);
  });

  it("fix resets stale when refreshing an old position", () => {
    const s: Staging = {
      ...(held(0, true) as object),
      reading: true,
      readId: 3,
      tappedAt: 400_000,
    } as Staging;
    const r = reduceStaging(s, {
      type: "fix",
      readId: 3,
      fix: FIX,
      now: 401_000,
    });
    expect((r.staging as { stale: boolean }).stale).toBe(false);
  });

  it("late fix with another readId is discarded", () => {
    const s = reading(2, 1000);
    const r = reduceStaging(s, { type: "fix", readId: 1, fix: FIX, now: 2000 });
    expect(r.staging).toBe(s);
    expect(r.effects).toEqual([]);
  });

  it("fix after the read ended (readId null) or with no staging is discarded", () => {
    const h = held();
    expect(
      reduceStaging(h, { type: "fix", readId: 1, fix: FIX, now: 6000 }).staging,
    ).toBe(h);
    expect(
      reduceStaging(null, { type: "fix", readId: 1, fix: FIX, now: 1 }).staging,
    ).toBeNull();
    expect(
      reduceStaging(SAFE, { type: "fix", readId: 1, fix: FIX, now: 1 }).staging,
    ).toBe(SAFE);
  });

  it("fix at exactly LOCATE_MS after the tap is ignored; one ms earlier is accepted", () => {
    const s = reading(1, 1000);
    const late = reduceStaging(s, {
      type: "fix",
      readId: 1,
      fix: FIX,
      now: 1000 + LOCATE_MS,
    });
    expect(late.staging).toBe(s);
    expect(late.effects).toEqual([]);
    const ok = reduceStaging(s, {
      type: "fix",
      readId: 1,
      fix: FIX,
      now: 1000 + LOCATE_MS - 1,
    });
    expect((ok.staging as { reading: boolean }).reading).toBe(false);
  });

  it("read-failed with no earlier position clears staging silently", () => {
    const r = reduceStaging(reading(1), { type: "read-failed", readId: 1 });
    expect(r.staging).toBeNull();
    expect(r.effects).toEqual([]);
  });

  it("read-cancelled with no earlier position clears staging and says search-cancelled", () => {
    const r = reduceStaging(reading(1), { type: "read-cancelled", readId: 1 });
    expect(r.staging).toBeNull();
    expect(r.effects).toEqual([{ type: "say", key: "search-cancelled" }]);
  });

  it("read-failed and read-cancelled with an earlier position keep it", () => {
    const base = held(5000);
    const s = {
      ...(base as object),
      reading: true,
      readId: 2,
      tappedAt: 9000,
    } as Staging;
    const failed = reduceStaging(s, { type: "read-failed", readId: 2 });
    expect(failed.staging).toEqual(base);
    expect(failed.effects).toEqual([]);
    const cancelled = reduceStaging(s, { type: "read-cancelled", readId: 2 });
    expect(cancelled.staging).toEqual(base);
    expect(cancelled.effects).toEqual([
      { type: "say", key: "search-cancelled" },
    ]);
  });

  it("read-failed or read-cancelled with another readId, or not reading, is a no-op", () => {
    const s = reading(2);
    for (const type of ["read-failed", "read-cancelled"] as const) {
      expect(reduceStaging(s, { type, readId: 1 }).staging).toBe(s);
      expect(reduceStaging(held(), { type, readId: 1 }).staging).toEqual(
        held(),
      );
      expect(reduceStaging(null, { type, readId: 1 }).staging).toBeNull();
    }
  });

  it("stale marks a held position and says position-old once", () => {
    const first = reduceStaging(held(), { type: "stale" });
    expect(first.staging).toEqual(held(5000, true));
    expect(first.effects).toEqual([{ type: "say", key: "position-old" }]);
    const again = reduceStaging(first.staging, { type: "stale" });
    expect(again.staging).toBe(first.staging);
    expect(again.effects).toEqual([]);
  });

  it("stale is a no-op without a position, for SAFE and for null", () => {
    const r = reading();
    expect(reduceStaging(r, { type: "stale" }).staging).toBe(r);
    expect(reduceStaging(SAFE, { type: "stale" }).staging).toBe(SAFE);
    expect(reduceStaging(null, { type: "stale" }).staging).toBeNull();
  });

  it("clear says cleared, and cancels a running read", () => {
    expect(reduceStaging(SAFE, { type: "clear" })).toEqual({
      staging: null,
      effects: [{ type: "say", key: "cleared" }],
    });
    expect(reduceStaging(reading(), { type: "clear" }).effects).toEqual([
      { type: "cancel-read" },
      { type: "say", key: "cleared" },
    ]);
  });

  it("sent-ok and power-off end staging, cancelling only a running read", () => {
    for (const type of ["sent-ok", "power-off"] as const) {
      expect(reduceStaging(SAFE, { type })).toEqual({
        staging: null,
        effects: [],
      });
      expect(reduceStaging(held(), { type })).toEqual({
        staging: null,
        effects: [],
      });
      expect(reduceStaging(reading(), { type })).toEqual({
        staging: null,
        effects: [{ type: "cancel-read" }],
      });
    }
  });

  it("returns the same object for no-ops on null", () => {
    for (const type of ["clear", "sent-ok", "power-off", "stale"] as const) {
      expect(reduceStaging(null, { type }).staging).toBeNull();
    }
  });

  it("returns the same object for unmatched no-ops", () => {
    const s = reading(5, 100);
    expect(reduceStaging(s, { type: "read-failed", readId: 6 }).staging).toBe(
      s,
    );
    expect(
      reduceStaging(s, { type: "fix", readId: 6, fix: FIX, now: 200 }).staging,
    ).toBe(s);
  });
});

describe("sendBlock", () => {
  it("allows null staging and SAFE", () => {
    expect(sendBlock(null, 0)).toBeNull();
    expect(sendBlock(SAFE, 10 ** 9)).toBeNull();
  });

  it("reports reading first, even with a stale held position", () => {
    const s = {
      ...(held(0, true) as object),
      reading: true,
      readId: 1,
      tappedAt: 1,
    } as Staging;
    expect(sendBlock(s, 10 ** 9)).toBe("reading");
  });

  it("reports no-position before stale", () => {
    const s: Staging = {
      ...(held() as object),
      position: null,
      stale: true,
    } as Staging;
    expect(sendBlock(s, 10 ** 9)).toBe("no-position");
  });

  it("reports stale at exactly STALE_MS and not one ms before", () => {
    expect(sendBlock(held(1000), 1000 + STALE_MS - 1)).toBeNull();
    expect(sendBlock(held(1000), 1000 + STALE_MS)).toBe("stale");
  });

  it("reports stale when the stale flag is set", () => {
    expect(sendBlock(held(1000, true), 1001)).toBe("stale");
  });
});

describe("positionAge", () => {
  it("says <1 min at 0 and 59,999 ms", () => {
    expect(positionAge(1000, 1000).text).toBe("position from <1 min ago");
    expect(positionAge(1000, 1000 + 59_999)).toMatchObject({
      minutes: 0,
      text: "position from <1 min ago",
    });
  });

  it("says 1 min at 60,000 ms", () => {
    expect(positionAge(1000, 61_000)).toMatchObject({
      minutes: 1,
      text: "position from 1 min ago",
    });
  });

  it("flags stale at exactly STALE_MS", () => {
    expect(positionAge(0, STALE_MS - 1).stale).toBe(false);
    expect(positionAge(0, STALE_MS)).toMatchObject({ stale: true, minutes: 5 });
  });
});
