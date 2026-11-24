import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { utf8ByteLength } from "../protocol";
import { decodeWire, quickRig, settle } from "./controller.quick.harness";
import { SOS_TTL } from "./model/quick-send";

// Feature: quick-actions, Property 14: SOS wire shape
// **Validates: Requirements 1.2, 1.7, 4.2, 21.1, 22.3, 19.15**
//
// The real Controller runs on a fake transport and a manual clock. The SOS goes
// through the guard (pointer hold of 2000 ms) in Open and Locked modes. The frame
// is plain whatever the mode, so the sealed-body path is never reached.

const PLAIN_LIMIT = 128; // plaintextCapacity({ encrypted: false, multi: false })
const HEADER_AND_CRC = 12;

/** Mixed UTF-8 Notes (1, 2, 3 and 4 byte characters), at most 128 bytes. */
const noteArb = fc
  .array(fc.constantFrom("a", "Z", " ", "7", "é", "ñ", "€", "語", "😀"), {
    maxLength: 140,
  })
  .map((xs) => {
    let out = "";
    for (const ch of xs) {
      if (utf8ByteLength(out + ch) > PLAIN_LIMIT) break;
      out += ch;
    }
    return out;
  });

describe("Property 14: SOS wire shape", () => {
  it("an SOS fired by a 2000 ms hold is plain, TTL 7, hop 0, one frame, carrying the Note", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<"open" | "locked">("open", "locked"),
        noteArb,
        fc.boolean(),
        async (mode, note, staged) => {
          const r = await quickRig(
            mode === "locked" ? { group: { locked: true } } : {},
          );
          try {
            r.c.setDraft(note);
            if (staged) r.c.stageSafe();
            r.c.sosPointer("down");
            r.clock.advance(2000);
            await settle();

            expect(r.sends).toHaveLength(1);
            const wire = r.sends[0]?.wire ?? new Uint8Array();
            const noteBytes = new TextEncoder().encode(note);
            expect(wire.length).toBeLessThanOrEqual(140);
            expect(wire.length).toBe(HEADER_AND_CRC + noteBytes.length);

            const f = decodeWire(wire);
            expect(f.header.type).toBe(3);
            expect(f.header.encrypted).toBe(false);
            expect(f.header.ttl).toBe(SOS_TTL);
            expect(f.header.hop).toBe(0);
            expect(f.header.total).toBe(1);
            expect(Array.from(f.body)).toEqual(Array.from(noteBytes));

            // Sent slip: an SOS, with no group and no place.
            const slip = r.c.getState().tape[0];
            expect(slip).toMatchObject({ kind: "sent", quick: "sos" });
            expect(slip).not.toHaveProperty("group");
            expect(slip).not.toHaveProperty("place");

            // The send succeeded, so the draft and staging are consumed (design: fire handler).
            expect(r.c.getState().draft).toBe("");
            expect(r.c.getState().staging).toBeNull();
          } finally {
            r.c.dispose();
          }
        },
      ),
      { numRuns: 50 },
    );
    // Each run powers a Controller on and waits on the harness's real 25 ms settle
    // three times, so 50 runs take a few seconds. 120 s leaves room on a slow CI machine.
  }, 120_000);
});
