import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plaintextCapacity as realCapacity } from "../../protocol/budget";
import * as protocol from "../../protocol/index";
import { draftView } from "./draft";
import { type GroupView, INITIAL_GROUP_VIEW, sendModeOf } from "./group-model";
import { METER_SEGMENTS, type SendMode } from "./meter";

// Passthrough mock, so meter.ts's `plaintextCapacity` call goes through a spy that
// Property 20 can observe and override (an ESM namespace cannot be spied on directly).
vi.mock("../../protocol/index", async (importOriginal) => {
  const m = await importOriginal<typeof import("../../protocol/index")>();
  return { ...m, plaintextCapacity: vi.fn(m.plaintextCapacity) };
});

describe("Property 2: Draft limit follows the protocol", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** **Validates: Requirements 4.1, 4.2, 5.3** */
  it("bytes, limit and status follow the protocol", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 200 }),
          fc.string({ unit: "binary", maxLength: 150 }),
          fc
            .array(fc.constantFrom("é", "€", "😀", "a", "漢"), {
              maxLength: 150,
            })
            .map((a) => a.join("")),
        ),
        (text) => {
          const v = draftView(text);
          const expectedLimit = protocol.plaintextCapacity({
            encrypted: false,
            multi: false,
          });
          const multi = new TextEncoder().encode(text).length > text.length;
          return (
            v.bytes === protocol.utf8ByteLength(text) &&
            v.limit === expectedLimit &&
            (v.status === "too-long") === v.bytes > v.limit &&
            (!multi || v.bytes > text.length)
          );
        },
      ),
    );
  });

  it("asks the protocol for the open single-frame capacity", () => {
    // ESM namespace spying may be unsupported; fall back to checking the value.
    let spy: ReturnType<typeof vi.spyOn> | null = null;
    try {
      spy = vi.spyOn(protocol, "plaintextCapacity");
    } catch {
      spy = null;
    }
    const v = draftView("hi");
    if (spy && spy.mock.calls.length > 0) {
      expect(spy).toHaveBeenCalledWith({ encrypted: false, multi: false });
    }
    expect(v.limit).toBe(
      protocol.plaintextCapacity({ encrypted: false, multi: false }),
    );
  });
});

/**
 * Feature: crypto, Property 20: Limit, meter and airtime follow the Send_Mode.
 *
 * `plaintextCapacity` is the passthrough spy above, so the limit must come from that
 * call: the "spied capacity" case returns arbitrary numbers, which no literal can match.
 */
describe("Property 20: Limit, meter and airtime follow the Send_Mode", () => {
  const PARAMS = { verbose: true, numRuns: 300 } as const;
  const capSpy = vi.mocked(protocol.plaintextCapacity);
  const OPEN = realCapacity({ encrypted: false, multi: false });
  const LOCKED = realCapacity({ encrypted: true, multi: false });
  const enc = new TextEncoder();
  const UNITS = ["a", "Z", " ", "é", "€", "漢", "😀"] as const;
  const modeArb = fc.constantFrom<SendMode>("open", "locked");

  /** Exactly `n` UTF-8 bytes: multi-byte characters while they fit, then ASCII padding. */
  function textOfBytes(n: number): fc.Arbitrary<string> {
    return fc
      .array(fc.constantFrom(...UNITS), { maxLength: 80 })
      .map((units) => {
        let out = "";
        let used = 0;
        for (const u of units) {
          const b = enc.encode(u).length;
          if (used + b > n) continue;
          out += u;
          used += b;
        }
        return out + "a".repeat(n - used);
      });
  }

  const textArb = fc.oneof(
    fc.string({ maxLength: 200 }),
    fc.string({ unit: "binary", maxLength: 150 }),
    fc.integer({ min: 0, max: 150 }).chain(textOfBytes),
    // Straddles both limits: LOCKED - 3 .. OPEN + 3 bytes.
    fc.integer({ min: LOCKED - 3, max: OPEN + 3 }).chain(textOfBytes),
  );

  function expectedLit(bytes: number, limit: number): number {
    return Math.min(
      METER_SEGMENTS,
      Math.ceil((bytes * METER_SEGMENTS) / limit),
    );
  }

  function expectedWire(bytes: number, mode: SendMode): number {
    return (
      bytes +
      protocol.frameOverhead(1) +
      (mode === "locked" ? protocol.TAG_LEN : 0)
    );
  }

  beforeEach(() => {
    capSpy.mockReset();
    capSpy.mockImplementation(realCapacity);
  });

  afterEach(() => {
    capSpy.mockReset();
    capSpy.mockImplementation(realCapacity);
  });

  /** **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.6, 12.7, 12.8, 12.10, 20.4** */
  it("limit, bytes, status, lit count and wire length follow the mode", () => {
    fc.assert(
      fc.property(textArb, modeArb, (text, mode) => {
        capSpy.mockClear();
        const v = draftView(text, mode);
        const limit = mode === "locked" ? LOCKED : OPEN;
        expect(capSpy).toHaveBeenCalled();
        for (const [opts] of capSpy.mock.calls) {
          expect(opts).toEqual({ encrypted: mode === "locked", multi: false });
        }
        expect(v.limit).toBe(limit);
        expect(v.meter.limit).toBe(limit);
        expect(v.text).toBe(text);
        expect(v.bytes).toBe(protocol.utf8ByteLength(text));
        expect(v.status === "too-long").toBe(v.bytes > limit);
        expect(v.meter.over).toBe(v.bytes > limit);
        expect(v.meter.lit).toBe(expectedLit(v.bytes, limit));
        expect(v.wireLength).toBe(
          v.status === "ok" ? expectedWire(v.bytes, mode) : null,
        );
      }),
      PARAMS,
    );
  });

  /** **Validates: Requirements 12.1, 12.2, 12.7, 12.8, 12.10** */
  it("the limit is whatever the spied plaintextCapacity returns", () => {
    fc.assert(
      fc.property(
        textArb,
        modeArb,
        fc.integer({ min: 1, max: 200 }),
        (text, mode, cap) => {
          capSpy.mockReset();
          capSpy.mockReturnValue(cap);
          try {
            const v = draftView(text, mode);
            expect(capSpy).toHaveBeenCalledWith({
              encrypted: mode === "locked",
              multi: false,
            });
            expect(v.limit).toBe(cap);
            expect(v.meter.limit).toBe(cap);
            expect(v.status === "too-long").toBe(v.bytes > cap);
            expect(v.meter.lit).toBe(expectedLit(v.bytes, cap));
            expect(v.wireLength).toBe(
              v.status === "ok" ? expectedWire(v.bytes, mode) : null,
            );
          } finally {
            capSpy.mockReset();
            capSpy.mockImplementation(realCapacity);
          }
        },
      ),
      PARAMS,
    );
  });

  /** **Validates: Requirements 12.5, 12.8, 12.9** */
  it("a draft between the two limits is over Locked and within Open, unchanged", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: LOCKED + 1, max: OPEN }).chain(textOfBytes),
        (text) => {
          const locked = draftView(text, "locked");
          const open = draftView(text, "open");
          expect(locked.bytes).toBeGreaterThan(LOCKED);
          expect(locked.status).toBe("too-long");
          expect(locked.meter.over).toBe(true);
          expect(locked.wireLength).toBeNull();
          expect(open.status).toBe("ok");
          expect(open.meter.over).toBe(false);
          expect(open.limit).toBe(OPEN);
          expect(locked.text).toBe(text);
          expect(open.text).toBe(text);
        },
      ),
      PARAMS,
    );
  });

  const groupViewArb: fc.Arbitrary<GroupView> = fc
    .record({
      load: fc.constantFrom<GroupView["load"]>("pending", "done"),
      group: fc.option(
        fc.record({
          name: fc.string({ minLength: 1, maxLength: 12 }),
          checkWords: fc.constant(["abandon", "ability", "able", "about"]),
          locked: fc.boolean(),
          persisted: fc.boolean(),
        }),
        { nil: null },
      ),
    })
    .map((g) => ({ ...INITIAL_GROUP_VIEW, ...g }));

  /** **Validates: Requirements 11.5, 11.7, 12.10** */
  it("the limit and airtime length derive from the GroupView through sendModeOf", () => {
    fc.assert(
      fc.property(groupViewArb, textArb, (view, text) => {
        const mode = sendModeOf(view);
        const locked = view.group?.locked === true;
        expect(mode).toBe(locked ? "locked" : "open");
        const v = draftView(text, mode);
        const limit = locked ? LOCKED : OPEN;
        expect(v.limit).toBe(limit);
        expect(v.meter.lit).toBe(expectedLit(v.bytes, limit));
        expect(v.wireLength).toBe(
          v.status === "ok" ? expectedWire(v.bytes, mode) : null,
        );
        // Flipping the Mode_Switch changes only the derived values, never the draft.
        const flipped =
          view.group === null
            ? view
            : { ...view, group: { ...view.group, locked: !locked } };
        const w = draftView(text, sendModeOf(flipped));
        expect(w.text).toBe(text);
        expect(w.bytes).toBe(v.bytes);
      }),
      PARAMS,
    );
  });

  /** **Validates: Requirements 12.3, 12.4, 12.6, 12.7, 12.8, 20.4** */
  it("pins the worked examples", () => {
    const a41 = "a".repeat(41);
    expect(draftView(a41, "locked").meter.lit).toBe(9);
    expect(draftView(a41, "open").meter.lit).toBe(8);
    expect(draftView(a41, "locked").wireLength).toBe(69);
    expect(draftView(a41, "open").wireLength).toBe(53);
    expect(draftView("é".repeat(56), "locked").status).toBe("ok");
    expect(draftView("é".repeat(57), "locked").status).toBe("too-long");
    expect(draftView("a".repeat(LOCKED), "locked").meter.lit).toBe(24);
    expect(draftView("a".repeat(LOCKED + 1), "locked").status).toBe("too-long");
  });
});
