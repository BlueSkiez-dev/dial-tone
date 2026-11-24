import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  decodeLocation,
  distanceMeters,
  GGWAVE_MAX_PAYLOAD,
  importGroupKey,
  openBody,
} from "../protocol";
import {
  decodeWire,
  GROUP_NAME,
  GROUP_RAW,
  quickRig,
  settle,
} from "./controller.quick.harness";
import { noteLimit } from "./model/quick-send";
import { SEND_TTL } from "./model/send";

// Feature: quick-actions, Property 13: SAFE and LOCATION wire shape
// **Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6, 4.1, 4.2, 4.3, 19.14**
//
// The real Controller, real sealBody/openBody (WebCrypto), fake transport and
// manual clock. Each run builds a rig, stages, transmits and inspects the one
// wire the transport received. Sealing is real, so a run costs a few settle()
// waits (25 ms each) plus AES-GCM. numRuns is 60 per property, about 10 s in
// total; the 120 s timeout leaves room for a slow CI machine.

const TIMEOUT = 120_000;
const NUM_RUNS = 60;
const PARAMS = { verbose: true, numRuns: NUM_RUNS } as const;

const CHARS = ["a", "Z", " ", "é", "ñ", "日", "本", "€", "😀", "🆘"] as const;
const enc = new TextEncoder();

/** A Note of mixed 1 to 4 byte characters, cut to at most `limit` bytes. */
const noteArb = (limit: number) =>
  fc
    .tuple(
      fc.array(fc.constantFrom(...CHARS), { maxLength: 140 }),
      fc.integer({ min: 0, max: 3 }),
    )
    .map(([chars, slack]) => {
      // Fill up to the limit, then leave `slack` bytes free so the edge cases
      // (exactly at the limit, 1 to 3 under) are all common.
      const out: string[] = [];
      let bytes = 0;
      for (const ch of chars) {
        const n = enc.encode(ch).length;
        if (bytes + n > limit - (chars.length > 100 ? slack : 0)) break;
        out.push(ch);
        bytes += n;
      }
      return out.join("");
    });

const latArb = fc.oneof(
  fc.constantFrom(-90, 90, 0),
  fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
);
const lonArb = fc.oneof(
  fc.constantFrom(-180, 180, 0),
  fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
);
const fixArb = fc.record({
  lat: latArb,
  lon: lonArb,
  accuracyM: fc.integer({ min: 0, max: 400 }),
});

const lockedArb = fc.boolean();

describe("Property 13: SAFE and LOCATION wire shape", () => {
  it(
    "SAFE: type, flag, body, ttl, size and slip",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          lockedArb.chain((locked) =>
            noteArb(noteLimit("safe", locked ? "locked" : "open")).map(
              (note) => ({ locked, note }),
            ),
          ),
          async ({ locked, note }) => {
            const r = await quickRig(locked ? { group: { locked } } : {});
            r.c.setDraft(note);
            r.c.stageSafe();
            r.c.transmit();
            await settle();

            expect(r.sends).toHaveLength(1);
            const wire = r.sends[0]?.wire;
            expect(wire?.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);
            const f = decodeWire(wire);
            expect(f.header).toMatchObject({
              type: 2,
              encrypted: locked,
              hop: 0,
              ttl: SEND_TTL,
              total: 1,
              index: 0,
            });
            const noteBytes = enc.encode(note);
            if (locked) {
              const key = await importGroupKey(GROUP_RAW);
              if (!key.ok) throw new Error("import");
              const opened = await openBody(key.value, f);
              expect(opened.ok).toBe(true);
              if (opened.ok) expect(opened.value).toEqual(noteBytes);
            } else {
              expect(f.body).toEqual(noteBytes);
            }
            const slip = r.c.getState().tape[0];
            expect(slip).toMatchObject({
              kind: "sent",
              quick: "safe",
              text: note,
              bytes: noteBytes.length,
            });
            expect(slip?.kind === "sent" ? slip.group : "x").toBe(
              locked ? GROUP_NAME : undefined,
            );
          },
        ),
        PARAMS,
      );
    },
    TIMEOUT,
  );

  it(
    "LOCATION: type, flag, 7+Note body, position within codec error, ttl, size and slip",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          lockedArb.chain((locked) =>
            fc
              .tuple(
                noteArb(noteLimit("location", locked ? "locked" : "open")),
                fixArb,
              )
              .map(([note, fix]) => ({ locked, note, fix })),
          ),
          async ({ locked, note, fix }) => {
            const r = await quickRig({
              script: { kind: "ok", delayMs: 0, fix },
              ...(locked ? { group: { locked } } : {}),
            });
            r.c.setDraft(note);
            r.c.stageLocation();
            await settle();
            r.clock.advance(0);
            await settle();
            r.c.transmit();
            await settle();

            expect(r.sends).toHaveLength(1);
            const wire = r.sends[0]?.wire;
            expect(wire?.length).toBeLessThanOrEqual(GGWAVE_MAX_PAYLOAD);
            const f = decodeWire(wire);
            expect(f.header).toMatchObject({
              type: 1,
              encrypted: locked,
              hop: 0,
              ttl: SEND_TTL,
              total: 1,
              index: 0,
            });
            const noteBytes = enc.encode(note);
            let body = f.body;
            if (locked) {
              const key = await importGroupKey(GROUP_RAW);
              if (!key.ok) throw new Error("import");
              const opened = await openBody(key.value, f);
              expect(opened.ok).toBe(true);
              if (!opened.ok) return;
              body = opened.value;
            }
            expect(body.length).toBe(7 + noteBytes.length);
            const loc = decodeLocation(body);
            expect(loc.ok).toBe(true);
            if (!loc.ok) return;
            expect(loc.value.note).toEqual(noteBytes);
            expect(distanceMeters(fix, loc.value)).toBeLessThanOrEqual(1.4);

            const slip = r.c.getState().tape[0];
            expect(slip).toMatchObject({
              kind: "sent",
              quick: "location",
              text: note,
              bytes: 7 + noteBytes.length,
              place: fix,
            });
            expect(slip?.kind === "sent" ? slip.group : "x").toBe(
              locked ? GROUP_NAME : undefined,
            );
          },
        ),
        PARAMS,
      );
    },
    TIMEOUT,
  );
});
