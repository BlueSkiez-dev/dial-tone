import { describe, expect, it } from "vitest";
import { copy } from "./copy";

const SOS_OPEN = "SOS is sent open so anyone nearby can read it.";
const SOS_HONESTY =
  "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services.";
const SOS_HOLD_TIP = "Hold SOS for 2 s to send without this step.";

/** Every string reachable inside copy.quick, with its path. */
function strings(v: unknown, path = "quick"): [string, string][] {
  if (typeof v === "string") return [[path, v]];
  if (v !== null && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => strings(x, `${path}.${k}`));
  }
  if (typeof v === "function") {
    const f = v as (n: number) => unknown;
    return strings(f(3), `${path}()`);
  }
  return [];
}

describe("copy.quick exact strings", () => {
  it("sosOpen, sosHonesty and sosHoldTip are exact", () => {
    expect(copy.quick.sosOpen).toBe(SOS_OPEN);
    expect(copy.quick.sosHonesty).toBe(SOS_HONESTY);
    expect(copy.quick.sosHoldTip).toBe(SOS_HOLD_TIP);
  });

  it("sosHoldTip is not part of sosHonesty and the reverse", () => {
    expect(copy.quick.sosHonesty).not.toContain(copy.quick.sosHoldTip);
    expect(copy.quick.sosHoldTip).not.toContain(copy.quick.sosHonesty);
  });

  it("has no sosReach key", () => {
    expect(Object.keys(copy.quick)).not.toContain("sosReach");
  });
});

describe("copy.quick banned claims", () => {
  const all = strings(copy.quick);

  it("scans a non-trivial number of strings", () => {
    expect(all.length).toBeGreaterThan(30);
  });

  it("never says always and claims no delivery", () => {
    const banned =
      /\b(always|delivered|delivery|guarantee[ds]?|will arrive|received by)\b/i;
    for (const [path, text] of all) {
      expect(banned.test(text), `${path}: ${text}`).toBe(false);
    }
  });

  it("says emergency services only in the negated sosHonesty sentence", () => {
    for (const [path, text] of all) {
      if (!/emergency services/i.test(text)) continue;
      expect(path).toBe("quick.sosHonesty");
      expect(text).toContain("It does not call emergency services.");
    }
    expect(strings(copy.quick).some(([p]) => p === "quick.sosHonesty")).toBe(
      true,
    );
  });

  it("names no untested channel", () => {
    for (const [path, text] of all) {
      expect(/\b(radio|walkie)/i.test(text), `${path}: ${text}`).toBe(false);
    }
  });

  it("notices mention 30 seconds for the timeout", () => {
    expect(copy.quick.notices.locationTimeout.text).toContain("30 seconds");
  });
});

describe("copy.slip kicker keys", () => {
  it("has safeKicker and locationKicker and no old Stamp keys", () => {
    expect(copy.slip.safeKicker).toBe("I’M SAFE");
    expect(copy.slip.locationKicker).toBe("LOCATION");
    const keys = Object.keys(copy.slip);
    expect(keys).not.toContain("safeStamp");
    expect(keys).not.toContain("locationStamp");
  });
});
