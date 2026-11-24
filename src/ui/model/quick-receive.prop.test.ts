import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeFrame,
  encodeFrame,
  GROUP_KEY_LEN,
  importGroupKey,
  makeFrames,
  openBody,
  patchRouting,
  relayWire,
  sealBody,
} from "../../protocol/index";
import { buildQuickWire, type QuickType, SOS_TTL } from "./quick-send";
import { slipKindFor } from "./quick-slip";
import {
  classifyFrame,
  commitSealed,
  EMPTY_RECEIVE,
  receiveFrame,
} from "./receive";

// Feature: quick-actions, Property 15: Quick messages pass on unchanged
// Receive side: a heard open or opened quick frame that holdsWire is re-broadcast
// with the original bytes, only the routing byte and the CRC changing.

const POS = { lat: 12.34, lon: -45.67, accuracyM: 10 };
const TYPE_NUM = { location: 1, safe: 2, sos: 3 } as const;
let key: CryptoKey;

beforeAll(async () => {
  const k = await importGroupKey(
    Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1),
  );
  if (!k.ok) throw new Error("key import failed");
  key = k.value;
});

/** A wire for a quick type, plain or sealed. SOS is built sealed by hand (the builder refuses). */
async function wireFor(
  type: QuickType,
  sealed: boolean,
  note: string,
): Promise<Uint8Array> {
  const deps = { sealBody };
  if (type === "sos" && sealed) {
    const built = await buildQuickWire({ type, note, mode: "open" }, deps);
    if (!built.ok) throw new Error("build failed");
    const f = decodeFrame(built.value.wire);
    if (!f.ok) throw new Error("decode failed");
    const h = f.value.header;
    const out = await sealBody(
      key,
      { messageId: h.messageId, type: 3, index: 0, total: 1 },
      f.value.body,
    );
    if (!out.ok) throw new Error("seal failed");
    const fr = makeFrames(
      { type: 3, encrypted: true, hop: 0, ttl: h.ttl, messageId: h.messageId },
      [out.value],
    );
    if (!fr.ok || !fr.value[0]) throw new Error("frames failed");
    const w = encodeFrame(fr.value[0]);
    if (!w.ok) throw new Error("encode failed");
    return w.value;
  }
  const built = await buildQuickWire(
    {
      type,
      note,
      mode: sealed ? "locked" : "open",
      ...(type === "location" ? { position: POS } : {}),
      ...(sealed ? { key } : {}),
    },
    deps,
  );
  if (!built.ok) throw new Error(`build failed: ${built.error.code}`);
  return built.value.wire;
}

const typeArb = fc.constantFrom<QuickType>("sos", "safe", "location");
const noteArb = fc.string({ maxLength: 30 });

function patched(wire: Uint8Array, hop: number, ttl: number): Uint8Array {
  const r = patchRouting(wire, hop, ttl);
  if (!r.ok) throw new Error("patch failed");
  return r.value;
}

function onlyRoutingAndCrcDiffer(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (i === 1 || i >= a.length - 2) continue;
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe("Property 15: Quick messages pass on unchanged", () => {
  it("a heard quick frame that holdsWire is re-broadcast with only routing and CRC changed; duplicates give nothing", async () => {
    /**
     * **Validates: Requirements 13.1, 13.2, 13.3, 19.16**
     */
    await fc.assert(
      fc.asyncProperty(
        typeArb,
        fc.boolean(),
        noteArb,
        fc.integer({ min: 0, max: 15 }),
        fc.integer({ min: 0, max: 15 }),
        async (type, sealedWanted, note, hop, ttl) => {
          const sealed = sealedWanted;
          const original = await wireFor(type, sealed, note);
          const wire = patched(original, hop, ttl);
          const dec = decodeFrame(wire);
          if (!dec.ok) throw new Error("decode failed");
          const frame = dec.value;
          const ev = { frame, ownEcho: false, atMs: 1 };

          // Receive: open frames print at once, sealed frames open then commit.
          const first = classifyFrame(EMPTY_RECEIVE, ev);
          let slipKind: string | null;
          let holds: boolean;
          let afterSeen = first.next;
          if (!sealed) {
            expect(first.action.kind).toBe("slip");
            if (first.action.kind !== "slip") return;
            slipKind = first.action.slip.kind;
            holds = first.action.holdsWire;
          } else {
            expect(first.action.kind).toBe("sealed");
            const opened = await openBody(key, frame);
            expect(opened.ok).toBe(true);
            if (!opened.ok) return;
            const c = commitSealed(first.next, {
              frame,
              opened: opened.value,
              group: "g",
              atMs: 1,
            });
            slipKind = c.slip?.kind ?? null;
            holds = c.holdsWire;
            afterSeen = c.next;
          }
          expect(slipKind).toBe(
            slipKindFor({ type: TYPE_NUM[type], encrypted: sealed }, sealed),
          );
          expect(holds).toBe(ttl >= 1 && hop < 15);

          const relayed = relayWire(wire);
          if (!holds) {
            // TTL or hop limit ends propagation: nothing to re-broadcast.
            expect(relayed.ok).toBe(false);
          } else {
            expect(relayed.ok).toBe(true);
            if (!relayed.ok) return;
            const out = relayed.value;
            // Original bytes, no re-encryption: only routing byte and CRC differ.
            expect(onlyRoutingAndCrcDiffer(wire, out)).toBe(true);
            const back = decodeFrame(out);
            expect(back.ok).toBe(true);
            if (!back.ok) return;
            expect(back.value.header.hop).toBe(hop + 1);
            expect(back.value.header.ttl).toBe(ttl - 1);
            expect(back.value.header.type).toBe(frame.header.type);
            expect(back.value.header.encrypted).toBe(sealed);
            expect([...back.value.header.messageId]).toEqual([
              ...frame.header.messageId,
            ]);
            expect([...back.value.body]).toEqual([...frame.body]);
            expect(slipKindFor(back.value.header, sealed)).toBe(slipKind);
          }

          // A second copy of the same message is a duplicate: nothing is printed or held.
          const again = classifyFrame(afterSeen, ev);
          expect(again.action.kind).toBe("none");
          const dup = receiveFrame(afterSeen, ev);
          expect(dup.slip).toBeNull();
          expect(dup.holdsWire).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  }, 60000);

  it("an SOS built by the quick path survives exactly SOS_TTL pass-ons, then relay refuses", async () => {
    /**
     * **Validates: Requirements 13.1, 13.2, 13.3, 19.16**
     */
    await fc.assert(
      fc.asyncProperty(typeArb, noteArb, async (type, note) => {
        let wire = await wireFor(type, false, note);
        const start = decodeFrame(wire);
        if (!start.ok) throw new Error("decode failed");
        const ttl0 = start.value.header.ttl;
        if (type === "sos") expect(ttl0).toBe(SOS_TTL);
        expect(ttl0).toBeGreaterThanOrEqual(1);
        let hops = 0;
        for (;;) {
          const r = relayWire(wire);
          if (!r.ok) {
            expect(["NO_HOPS_LEFT", "HOP_LIMIT"]).toContain(r.error.code);
            break;
          }
          expect(onlyRoutingAndCrcDiffer(wire, r.value)).toBe(true);
          wire = r.value;
          hops++;
          expect(hops).toBeLessThanOrEqual(15);
        }
        expect(hops).toBe(Math.min(ttl0, 15));
        const end = decodeFrame(wire);
        expect(end.ok && end.value.header.ttl).toBe(ttl0 - hops);
      }),
      { numRuns: 100 },
    );
  });
});
