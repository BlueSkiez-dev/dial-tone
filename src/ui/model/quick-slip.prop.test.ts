import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { MessageType } from "../../protocol/index";
import { type MappedSlip, quickSlipFromBody, slipKindFor } from "./quick-slip";

// Feature: quick-actions, Property 10: Slip kind mapping
// (the design numbers this property 10; the task request called it 12)

const KINDS: readonly MappedSlip[] = [
  "heard",
  "locked",
  "location",
  "safe",
  "sos",
  "locked-no-key",
  "key-offer",
  "unreadable",
];

/** Independent oracle: the design's mapping table, as [plain, opened, not opened]. */
const TABLE: Record<number, readonly [MappedSlip, MappedSlip, MappedSlip]> = {
  0: ["heard", "locked", "locked-no-key"],
  1: ["location", "location", "locked-no-key"],
  2: ["safe", "safe", "locked-no-key"],
  3: ["sos", "sos", "locked-no-key"],
  4: ["key-offer", "key-offer", "key-offer"],
  5: ["unreadable", "unreadable", "unreadable"],
};

function oracle(type: MessageType, encrypted: boolean, opened: boolean) {
  const row = TABLE[type];
  if (!row) throw new Error("bad type");
  return !encrypted ? row[0] : opened ? row[1] : row[2];
}

const typeArb = fc.constantFrom<MessageType>(0, 1, 2, 3, 4, 5);
const RELAY = { hop: 0, ttl: 3, multi: false, keyOffer: false } as const;

describe("Property 10: Slip kind mapping", () => {
  it("is total, in the closed set, and equals the table oracle", () => {
    /**
     * **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 19.11**
     */
    fc.assert(
      fc.property(
        typeArb,
        fc.boolean(),
        fc.boolean(),
        (type, encrypted, opened) => {
          const kind = slipKindFor({ type, encrypted }, opened);
          expect(KINDS).toContain(kind);
          expect(kind).toBe(oracle(type, encrypted, opened));
          if (kind === "sos") expect(type).toBe(3);
          if (kind === "safe") expect(type).toBe(2);
          if (kind === "location") expect(type).toBe(1);
          if (type <= 3 && encrypted && !opened)
            expect(kind).toBe("locked-no-key");
        },
      ),
      { numRuns: 200 },
    );
  });

  it("quickSlipFromBody agrees with the mapped quick kind; short LOCATION is unreadable", () => {
    /**
     * **Validates: Requirements 10.1, 10.2, 10.3, 10.6**
     */
    fc.assert(
      fc.property(
        fc.constantFrom<MessageType>(2, 3),
        fc.uint8Array({ maxLength: 40 }),
        (type, body) => {
          const header = {
            type,
            messageId: new Uint8Array(8),
            index: 0,
            hop: 0,
          };
          const slip = quickSlipFromBody(header, body, null, 0, RELAY);
          expect(slip.kind).toBe(
            slipKindFor({ type, encrypted: false }, false),
          );
        },
      ),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 6 }), (body) => {
        const header = {
          type: 1 as const,
          messageId: new Uint8Array(8),
          index: 0,
          hop: 0,
        };
        const slip = quickSlipFromBody(header, body, null, 0, RELAY);
        expect(slip.kind).toBe("system");
        expect("place" in slip).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});
