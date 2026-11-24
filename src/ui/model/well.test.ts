import { describe, expect, it } from "vitest";
import type { Staging } from "./staging";
import { wellView } from "./well";

const SAFE: Staging = { type: "safe" };
const LOCATION: Staging = {
  type: "location",
  position: null,
  reading: false,
  readId: null,
  tappedAt: null,
  stale: false,
};

describe("wellView", () => {
  it("shows 0 / 128 B for an empty SAFE Open (14.1)", () => {
    const v = wellView("", SAFE, "open");
    expect(v.mode).toBe("safe");
    expect(v.status).toBe("ok");
    expect(v.bytes).toBe(0);
    expect(v.limit).toBe(128);
  });

  it("shows 7 / 128 B for a LOCATION with no Note (14.1)", () => {
    const v = wellView("", LOCATION, "open");
    expect(v.mode).toBe("location");
    expect(v.bytes).toBe(7);
    expect(v.limit).toBe(128);
  });

  it("uses limit 112 while Locked (14.3)", () => {
    expect(wellView("", SAFE, "locked").limit).toBe(112);
    expect(wellView("", LOCATION, "locked").limit).toBe(112);
  });

  it("reports too-long over the limit and no wire length (20.6)", () => {
    const v = wellView("a".repeat(122), LOCATION, "open");
    expect(v.bytes).toBe(129);
    expect(v.status).toBe("too-long");
    expect(v.wireLength).toBeNull();
    const w = wellView("a".repeat(113), SAFE, "locked");
    expect(w.status).toBe("too-long");
    expect(w.wireLength).toBeNull();
  });

  it("is ok exactly at the limit", () => {
    expect(wellView("a".repeat(121), LOCATION, "open").status).toBe("ok");
    expect(wellView("a".repeat(112), SAFE, "locked").status).toBe("ok");
  });

  it("gives wireLength 12, 28, 19 and 35 for the no-Note rows (20.7)", () => {
    expect(wellView("", SAFE, "open").wireLength).toBe(12);
    expect(wellView("", SAFE, "locked").wireLength).toBe(28);
    expect(wellView("", LOCATION, "open").wireLength).toBe(19);
    expect(wellView("", LOCATION, "locked").wireLength).toBe(35);
  });
});
