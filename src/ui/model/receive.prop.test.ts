import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame } from "../../protocol/index";
import {
  canRelay,
  frameKey,
  hasSeen,
  importGroupKey,
  keyOfferBody,
  makeFrames,
  messageKey,
  openBody,
  sealBody,
  splitPayload,
  TAG_LEN,
} from "../../protocol/index";
import { type Clock, createController } from "../controller";
import { createFakeTransport } from "../fake-transport";
import { createFakeKeyStore } from "./fake-key-store";
import {
  CLOSED_MAX,
  classifyFrame,
  commitSealed,
  EMPTY_RECEIVE,
  PARTIAL_MAX,
  type ReceiveState,
  receiveFrame,
  SEEN_MAX,
} from "./receive";
import type { Slip } from "./tape";

const enc = new TextEncoder();

const idArb = fc.uint8Array({ minLength: 8, maxLength: 8 });
const textArb = fc.string({ minLength: 1, maxLength: 40, unit: "grapheme" });
// Printable text, so sanitizeText leaves it unchanged.
const printable = fc.stringMatching(/^[\x20-\x7e]{1,40}$/);

function single(
  id: Uint8Array,
  text: string,
  opts: { type?: number; encrypted?: boolean; hop?: number } = {},
): Frame {
  // A KEY_OFFER body starts with a 16-byte group key, so pad short text.
  const payload = opts.type === 4 ? text.padEnd(16, "k") : text;
  const bodies = splitPayload(enc.encode(payload), {
    encrypted: false,
    utf8Boundaries: true,
  });
  if (!bodies.ok) throw new Error("split failed");
  const body =
    opts.encrypted === true
      ? new Uint8Array([
          ...(bodies.value[0] as Uint8Array),
          ...new Array(16).fill(1),
        ])
      : (bodies.value[0] as Uint8Array);
  const made = makeFrames(
    {
      type: (opts.type ?? 0) as 0,
      encrypted: opts.encrypted ?? false,
      hop: opts.hop ?? 0,
      ttl: 3,
      messageId: id,
    },
    [body],
  );
  if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
  return made.value[0] as Frame;
}

function multi(id: Uint8Array, parts: string[]): Frame[] {
  const made = makeFrames(
    { type: 0, encrypted: false, hop: 1, ttl: 3, messageId: id },
    parts.map((p) => enc.encode(p)),
  );
  if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
  return made.value;
}

function feed(
  frames: readonly Frame[],
  rs: ReceiveState = EMPTY_RECEIVE,
): { rs: ReceiveState; slips: Slip[] } {
  const slips: Slip[] = [];
  let cur = rs;
  frames.forEach((frame, i) => {
    const r = receiveFrame(cur, { frame, ownEcho: false, atMs: i });
    cur = r.next;
    if (r.slip) slips.push(r.slip);
  });
  return { rs: cur, slips };
}

describe("Property 6: Receive path", () => {
  /** **Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.13** */
  it("ownEcho never yields a slip and never changes seen", () => {
    fc.assert(
      fc.property(idArb, printable, (id, text) => {
        const frame = single(id, text);
        const r = receiveFrame(EMPTY_RECEIVE, {
          frame,
          ownEcho: true,
          atMs: 1,
        });
        expect(r.slip).toBeNull();
        expect(r.next.seen).toEqual([]);
        // The same frame heard later is still new.
        const later = receiveFrame(r.next, { frame, ownEcho: false, atMs: 2 });
        expect(later.slip).not.toBeNull();
      }),
    );
  });

  it("a repeated frameKey never yields a second slip", () => {
    fc.assert(
      fc.property(
        idArb,
        printable,
        fc.integer({ min: 1, max: 4 }),
        (id, text, n) => {
          const frame = single(id, text);
          const { slips } = feed(Array.from({ length: n + 1 }, () => frame));
          expect(slips).toHaveLength(1);
        },
      ),
    );
  });

  it("a TEXT single frame yields one heard slip with the decoded text and hop", () => {
    fc.assert(
      fc.property(
        idArb,
        printable,
        fc.integer({ min: 0, max: 15 }),
        (id, text, hop) => {
          const { slips } = feed([single(id, text, { hop })]);
          expect(slips).toHaveLength(1);
          const s = slips[0] as Slip;
          expect(s.kind).toBe("heard");
          if (s.kind === "heard") {
            expect(s.text).toBe(text);
            expect(s.hop).toBe(hop);
            expect(s.bytes).toBe(enc.encode(text).length);
          }
        },
      ),
    );
  });

  it("single-frame non-TEXT frames other than KEY_OFFER, open or encrypted, yield an unreadable system slip with relay meta", () => {
    /** **Validates: Requirements 3.1, 4.1, 4.3, 4.13; crypto 10.7** */
    fc.assert(
      fc.property(
        idArb,
        printable,
        fc.constantFrom(5),
        fc.boolean(),
        fc.integer({ min: 0, max: 15 }),
        (id, text, type, encrypted, hop) => {
          const frame = single(id, text, { type, encrypted, hop });
          const r = receiveFrame(EMPTY_RECEIVE, {
            frame,
            ownEcho: false,
            atMs: 0,
          });
          const s = r.slip as Slip;
          expect(s.kind).toBe("system");
          if (s.kind === "system") {
            expect(s.noticeKey).toBe("unreadable");
            expect(s.relay).toEqual({
              hop,
              ttl: 3,
              multi: false,
              keyOffer: false,
            });
            expect(s).not.toHaveProperty("text");
          }
          expect(r.holdsWire).toBe(hop < 15);
          expect(hasSeen(r.next.seen, frameKey(frame))).toBe(true);
        },
      ),
    );
  });

  it("an encrypted TEXT single frame yields a Locked_No_Key slip, not an unreadable notice", () => {
    /** **Validates: crypto Requirements 10.3, 10.11, 21.2** */
    fc.assert(
      fc.property(
        idArb,
        printable,
        fc.integer({ min: 0, max: 15 }),
        (id, text, hop) => {
          const frame = single(id, text, { encrypted: true, hop });
          const r = receiveFrame(EMPTY_RECEIVE, {
            frame,
            ownEcho: false,
            atMs: 0,
          });
          expect(r.slip).toEqual({
            kind: "locked-no-key",
            id: frameKey(frame),
            at: 0,
            hop,
            relay: { hop, ttl: 3, multi: false, keyOffer: false },
          });
          expect(r.holdsWire).toBe(hop < 15);
          expect(hasSeen(r.next.seen, frameKey(frame))).toBe(true);
        },
      ),
    );
  });

  it("a KEY_OFFER prints nothing here and never holds a wire, even with hops left", () => {
    /** **Validates: Requirements 4.1, 4.14; crypto 21.3** */
    const id = new Uint8Array(8).fill(7);
    const frame = single(id, "k", { type: 4 });
    const r = receiveFrame(EMPTY_RECEIVE, { frame, ownEcho: false, atMs: 0 });
    expect(r.holdsWire).toBe(false);
    expect(r.slip).toBeNull();
    expect(hasSeen(r.next.seen, frameKey(frame))).toBe(true);
  });

  it("a TEXT single frame holds a wire only while it can be relayed", () => {
    /** **Validates: Requirements 4.1** */
    fc.assert(
      fc.property(
        idArb,
        printable,
        fc.integer({ min: 0, max: 15 }),
        (id, text, hop) => {
          const r = receiveFrame(EMPTY_RECEIVE, {
            frame: single(id, text, { hop }),
            ownEcho: false,
            atMs: 0,
          });
          expect(r.holdsWire).toBe(hop < 15);
          const s = r.slip as Slip;
          if (s.kind === "heard") {
            expect(s.relay).toEqual({
              hop,
              ttl: 3,
              multi: false,
              keyOffer: false,
            });
          }
        },
      ),
    );
  });

  it("an unreadable multi-frame frame still prints unsupported and holds no wire", () => {
    /** **Validates: Requirements 3.1, 4.3** */
    fc.assert(
      fc.property(idArb, printable, (id, text) => {
        const made = makeFrames(
          { type: 3, encrypted: false, hop: 0, ttl: 3, messageId: id },
          [enc.encode(text), enc.encode(text)],
        );
        if (!made.ok) throw new Error("makeFrames failed");
        const r = receiveFrame(EMPTY_RECEIVE, {
          frame: made.value[0] as Frame,
          ownEcho: false,
          atMs: 0,
        });
        const s = r.slip as Slip;
        expect(s.kind).toBe("system");
        if (s.kind === "system") expect(s.noticeKey).toBe("unsupported");
        expect(r.holdsWire).toBe(false);
      }),
    );
  });

  const multiArb = fc
    .tuple(idArb, fc.array(printable, { minLength: 2, maxLength: 6 }))
    .map(([id, parts]) => ({ id, parts, frames: multi(id, parts) }));

  it("a multi-frame message yields one slip, only after the last frame, in any order", () => {
    fc.assert(
      fc.property(
        multiArb.chain((m) =>
          fc.tuple(
            fc.constant(m),
            fc.shuffledSubarray(m.frames, {
              minLength: m.frames.length,
              maxLength: m.frames.length,
            }),
            fc.array(fc.nat({ max: m.frames.length - 1 }), { maxLength: 5 }),
          ),
        ),
        ([m, order, dupIdx]) => {
          const dups = dupIdx.map((i) => m.frames[i] as Frame);
          // Duplicates are only inserted before the final distinct frame.
          const seq = [
            ...order.slice(0, -1),
            ...dups,
            order[order.length - 1] as Frame,
          ];
          const { slips } = feed(seq);
          // dups may include the last distinct frame early, so count must still be 1 after all.
          expect(slips).toHaveLength(1);
          const s = slips[0] as Slip;
          expect(s.kind).toBe("heard");
          if (s.kind === "heard") expect(s.text).toBe(m.parts.join(""));
        },
      ),
    );
  });

  it("no slip for any proper subset of the frames", () => {
    fc.assert(
      fc.property(
        multiArb.chain((m) =>
          fc.tuple(
            fc.constant(m),
            fc.shuffledSubarray(m.frames, {
              minLength: 0,
              maxLength: m.frames.length - 1,
            }),
          ),
        ),
        ([, subset]) => {
          expect(feed(subset).slips).toHaveLength(0);
        },
      ),
    );
  });

  it("seen and partial stay within their caps and nothing throws", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(idArb, textArb, fc.boolean()), { maxLength: 40 }),
        (items) => {
          let rs = EMPTY_RECEIVE;
          for (const [id, text, asPart] of items) {
            const t = text.replace(/[^\x20-\x7e]/g, "a");
            const frames = asPart
              ? multi(id, [t, t]).slice(0, 1)
              : [single(id, t)];
            for (const frame of frames) {
              rs = receiveFrame(rs, { frame, ownEcho: false, atMs: 0 }).next;
            }
          }
          expect(rs.seen.length).toBeLessThanOrEqual(SEEN_MAX);
          expect(Object.keys(rs.partial).length).toBeLessThanOrEqual(
            PARTIAL_MAX,
          );
        },
      ),
    );
  });

  it("seen is capped at SEEN_MAX with the newest kept", () => {
    let rs = EMPTY_RECEIVE;
    let last: Frame | undefined;
    for (let i = 0; i < SEEN_MAX + 20; i++) {
      const id = new Uint8Array(8);
      new DataView(id.buffer).setUint32(0, i);
      last = single(id, "x");
      rs = receiveFrame(rs, { frame: last, ownEcho: false, atMs: i }).next;
    }
    expect(rs.seen).toHaveLength(SEEN_MAX);
    expect(rs.seen[SEEN_MAX - 1]).toBe(frameKey(last as Frame));
  });
});

describe("Property 11: Each message is shown once", () => {
  /** **Validates: Requirements 3.1, 3.2, 3.4, 3.5, 9.14** */
  const evArb = fc.record({
    idx: fc.integer({ min: 0, max: 3 }),
    hop: fc.integer({ min: 0, max: 15 }),
    ttl: fc.integer({ min: 0, max: 15 }),
    ownEcho: fc.boolean(),
  });

  function frameOf(idx: number, hop: number, ttl: number): Frame {
    const id = new Uint8Array(8).fill(idx + 1);
    const made = makeFrames(
      { type: 0, encrypted: false, hop, ttl, messageId: id },
      [enc.encode("hello")],
    );
    if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
    return made.value[0] as Frame;
  }

  it("prints at most one slip per key, ignores echoes and other hop/ttl copies, and holds every heard key", () => {
    fc.assert(
      fc.property(fc.array(evArb, { maxLength: 30 }), (events) => {
        let rs: ReceiveState = EMPTY_RECEIVE;
        const heard = new Set<string>();
        const printed = new Map<string, number>();
        events.forEach((e, i) => {
          const frame = frameOf(e.idx, e.hop, e.ttl);
          const key = frameKey(frame);
          const r = receiveFrame(rs, {
            frame,
            ownEcho: e.ownEcho,
            atMs: i,
          });
          if (e.ownEcho) {
            expect(r.slip).toBeNull();
            expect(r.next).toEqual(rs);
          } else if (heard.has(key)) {
            expect(r.slip).toBeNull();
            expect(r.next.seen).toEqual(rs.seen);
          } else {
            expect(r.slip).not.toBeNull();
            heard.add(key);
          }
          if (r.slip) printed.set(key, (printed.get(key) ?? 0) + 1);
          rs = r.next;
        });
        for (const n of printed.values()) expect(n).toBe(1);
        for (const key of heard) expect(hasSeen(rs.seen, key)).toBe(true);
        expect(rs.seen.length).toBe(heard.size);
      }),
      { verbose: true },
    );
  });
});

describe("Property 13: Held wires and unreadable notices", () => {
  /** **Validates: Requirements 4.1, 4.3, 4.13, 4.14** */
  const anyFrameArb = fc
    .record({
      type: fc.constantFrom(0, 1, 2, 3, 4, 5),
      encrypted: fc.boolean(),
      hop: fc.integer({ min: 0, max: 15 }),
      ttl: fc.integer({ min: 0, max: 15 }),
      id: idArb,
      body: fc.uint8Array({ minLength: 16, maxLength: 100 }),
    })
    .map((r) => ({ ...r, encrypted: r.type === 4 ? false : r.encrypted }));

  it("holdsWire iff canRelay accepts the header; encrypted TEXT prints Locked_No_Key, KEY_OFFER nothing, other non-TEXT a bare unreadable notice", () => {
    fc.assert(
      fc.property(anyFrameArb, (r) => {
        const made = makeFrames(
          {
            type: r.type as 0,
            encrypted: r.encrypted,
            hop: r.hop,
            ttl: r.ttl,
            messageId: r.id,
          },
          [r.body],
        );
        if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
        const frame = made.value[0] as Frame;
        const res = receiveFrame(EMPTY_RECEIVE, {
          frame,
          ownEcho: false,
          atMs: 0,
        });
        if (r.type === 4) {
          expect(res.slip).toBeNull();
          expect(res.holdsWire).toBe(false);
          return;
        }
        expect(res.slip).not.toBeNull();
        expect(res.holdsWire).toBe(canRelay(frame.header));

        const s = res.slip as Slip;
        if (r.type === 0 && !r.encrypted) {
          expect(s.kind).toBe("heard");
        } else if (r.type <= 3 && !r.encrypted) {
          // Quick frames: a quick slip, or unreadable for an undecodable LOCATION body.
          const quick = ["sos", "safe", "location", "system"];
          expect(quick).toContain(s.kind);
        } else if (r.type <= 3) {
          expect(s.kind).toBe("locked-no-key");
          expect(Object.keys(s).sort()).toEqual(
            ["at", "hop", "id", "kind", "relay"].sort(),
          );
        } else {
          expect(s.kind).toBe("system");
          if (s.kind === "system") {
            expect(s.noticeKey).toBe("unreadable");
            expect(s.relay?.keyOffer).toBe(false);
            expect(Object.keys(s).sort()).toEqual(
              ["at", "id", "kind", "noticeKey", "relay"].sort(),
            );
          }
        }
      }),
      { verbose: true },
    );
  });
});

/**
 * Feature: crypto, Property 15: An unopened body never leaks.
 * **Validates: Requirements 10.3, 10.5, 10.11, 10.13, 23.12**
 */
describe("Property 15: An unopened body never leaks", () => {
  const PARAMS = { numRuns: 100, verbose: true } as const;
  const GROUP = "Shelter B";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  type Fate = "open" | "wrong-key" | "tamper" | "no-group" | "random";
  interface Keys {
    readonly right: CryptoKey;
    readonly wrong: CryptoKey;
  }

  const keyArb = fc.uint8Array({ minLength: 16, maxLength: 16 });

  async function keysOf(raw: Uint8Array, bit: number): Promise<Keys> {
    const flipped = raw.slice();
    flipped[bit >> 3] = (flipped[bit >> 3] as number) ^ (1 << (bit & 7));
    const right = await importGroupKey(raw);
    const wrong = await importGroupKey(flipped);
    if (!right.ok || !wrong.ok) throw new Error("importGroupKey failed");
    return { right: right.value, wrong: wrong.value };
  }

  function toHex(b: Uint8Array): string {
    let s = "";
    for (const x of b) s += x.toString(16).padStart(2, "0");
    return s;
  }

  /** Raw-as-hex, hex in both cases, base64 with and without padding, base64url, a JSON number list. */
  function encodings(b: Uint8Array): string[] {
    let bin = "";
    for (const x of b) bin += String.fromCharCode(x);
    const b64 = btoa(bin);
    const bare = b64.replace(/=+$/, "");
    const h = toHex(b);
    return [
      h,
      h.toUpperCase(),
      b64,
      bare,
      bare.replace(/\+/g, "-").replace(/\//g, "_"),
      Array.from(b).join(","),
    ];
  }

  /** Byte arrays become `bytes:<hex>`, so stored bodies are searched too. */
  function serialize(v: unknown): string {
    return JSON.stringify(v, (_k, x: unknown) =>
      x instanceof Uint8Array ? `bytes:${toHex(x)}` : x,
    );
  }

  function leaks(s: string, secrets: readonly Uint8Array[]): boolean {
    return secrets.some((sec) => encodings(sec).some((e) => s.includes(e)));
  }

  /** The body, plus its ciphertext part when that is long enough to search for. */
  function secretsOf(body: Uint8Array, real: boolean): Uint8Array[] {
    const ct = body.subarray(0, body.length - TAG_LEN);
    return real && ct.length >= 8 ? [body, ct] : [body];
  }

  function holdsArray(v: unknown): boolean {
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || Array.isArray(v))
      return true;
    if (v !== null && typeof v === "object")
      return Object.values(v).some(holdsArray);
    return false;
  }

  function spyDecode() {
    return vi.spyOn(TextDecoder.prototype, "decode");
  }

  function decodedInputs(spy: ReturnType<typeof spyDecode>): Uint8Array[] {
    return spy.mock.calls.flatMap(([input]) => {
      if (input instanceof ArrayBuffer) return [new Uint8Array(input)];
      if (input !== undefined && ArrayBuffer.isView(input)) {
        return [
          new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
        ];
      }
      return [];
    });
  }

  function hasRun(hay: Uint8Array, run: Uint8Array): boolean {
    outer: for (let i = 0; i + run.length <= hay.length; i++) {
      for (let j = 0; j < run.length; j++) {
        if (hay[i + j] !== run[j]) continue outer;
      }
      return true;
    }
    return false;
  }

  /** True when a decoder input shares memory with the body or contains any 8 consecutive body bytes. */
  function touches(input: Uint8Array, body: Uint8Array): boolean {
    if (input.buffer === body.buffer) return true;
    for (let s = 0; s + 8 <= body.length; s++) {
      if (hasRun(input, body.subarray(s, s + 8))) return true;
    }
    return false;
  }

  function sealedFrames(
    id: Uint8Array,
    hop: number,
    ttl: number,
    bodies: Uint8Array[],
  ): Frame[] {
    const made = makeFrames(
      { type: 0, encrypted: true, hop, ttl, messageId: id },
      bodies,
    );
    if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
    return made.value;
  }

  async function sealChunk(
    key: CryptoKey,
    id: Uint8Array,
    index: number,
    total: number,
    text: string,
  ): Promise<Uint8Array> {
    const sealed = await sealBody(
      key,
      { messageId: id, type: 0, index, total },
      enc.encode(text),
    );
    if (!sealed.ok) throw new Error(`sealBody ${sealed.error.code}`);
    return sealed.value;
  }

  function tamper(body: Uint8Array, at: number, xor: number): Uint8Array {
    const out = body.slice();
    const i = at % out.length;
    out[i] = (out[i] as number) ^ xor;
    return out;
  }

  /** What the controller passes to commitSealed for a frame of this fate. */
  async function openAs(
    fate: Fate,
    frame: Frame,
    keys: Keys,
  ): Promise<{ opened: Uint8Array | null; group: string | null }> {
    if (fate === "no-group" || fate === "random") {
      return { opened: null, group: null };
    }
    const r = await openBody(
      fate === "wrong-key" ? keys.wrong : keys.right,
      frame,
    );
    if (fate === "open") {
      if (!r.ok) throw new Error("expected the frame to open");
      return { opened: r.value, group: GROUP };
    }
    // The premise: this frame really does not open.
    expect(r.ok).toBe(false);
    return { opened: r.ok ? r.value : null, group: GROUP };
  }

  const NO_KEY_FIELDS = ["at", "hop", "id", "kind", "relay"];

  it("a single sealed TEXT frame that does not open prints one bare Locked_No_Key slip and leaks no body byte", async () => {
    const spy = spyDecode();
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            raw: keyArb,
            bit: fc.nat({ max: 127 }),
            id: idArb,
            text: fc.stringMatching(/^[\x20-\x7e]{20,112}$/),
            hop: fc.integer({ min: 0, max: 15 }),
            ttl: fc.integer({ min: 0, max: 15 }),
            fate: fc.constantFrom<Fate>(
              "wrong-key",
              "tamper",
              "no-group",
              "random",
            ),
            tamperAt: fc.nat(),
            tamperXor: fc.integer({ min: 1, max: 255 }),
            randomBody: fc.uint8Array({ minLength: 16, maxLength: 128 }),
          }),
          async (s) => {
            const keys = await keysOf(s.raw, s.bit);
            const real = s.fate !== "random";
            let body = real
              ? await sealChunk(keys.right, s.id, 0, 1, s.text)
              : s.randomBody;
            if (s.fate === "tamper")
              body = tamper(body, s.tamperAt, s.tamperXor);
            const frame = sealedFrames(s.id, s.hop, s.ttl, [body])[0] as Frame;

            spy.mockClear();
            const c = classifyFrame(EMPTY_RECEIVE, {
              frame,
              ownEcho: false,
              atMs: 5,
            });
            expect(c.action.kind).toBe("sealed");
            const { opened, group } = await openAs(s.fate, frame, keys);
            const r = commitSealed(c.next, { frame, opened, group, atMs: 5 });

            const id = messageKey(s.id, 0);
            expect(r.slip).toEqual({
              kind: "locked-no-key",
              id,
              at: 5,
              hop: s.hop,
              relay: { hop: s.hop, ttl: s.ttl, multi: false, keyOffer: false },
            });
            expect(Object.keys(r.slip as Slip).sort()).toEqual(NO_KEY_FIELDS);
            expect(r.slip).not.toHaveProperty("text");
            expect(holdsArray(r.slip)).toBe(false);
            expect(r.holdsWire).toBe(canRelay(frame.header));

            const out = serialize({ slip: r.slip, a: c.next, b: r.next });
            expect(leaks(out, secretsOf(frame.body, real))).toBe(false);
            if (real) expect(out.includes(s.text)).toBe(false);
            for (const input of decodedInputs(spy)) {
              expect(touches(input, frame.body)).toBe(false);
            }
          },
        ),
        PARAMS,
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("a sealed multi-frame message prints one Locked_No_Key slip at its first failed commit, drops opened chunks and prints nothing after", async () => {
    const spy = spyDecode();
    const msgArb = fc.integer({ min: 2, max: 5 }).chain((total) =>
      fc.record({
        raw: keyArb,
        bit: fc.nat({ max: 127 }),
        id: idArb,
        chunks: fc.array(fc.stringMatching(/^[\x20-\x7e]{1,20}$/), {
          minLength: total,
          maxLength: total,
        }),
        fates: fc.array(
          fc.constantFrom<Fate>(
            "open",
            "open",
            "wrong-key",
            "tamper",
            "no-group",
          ),
          { minLength: total, maxLength: total },
        ),
        order: fc.shuffledSubarray(
          Array.from({ length: total }, (_, i) => i),
          { minLength: total, maxLength: total },
        ),
        dups: fc.array(fc.tuple(fc.nat({ max: total - 1 }), fc.nat()), {
          maxLength: 4,
        }),
        steps: fc.array(fc.nat(), { maxLength: 30 }),
        tamperAt: fc.nat(),
        tamperXor: fc.integer({ min: 1, max: 255 }),
      }),
    );
    try {
      await fc.assert(
        fc.asyncProperty(msgArb, async (m) => {
          const keys = await keysOf(m.raw, m.bit);
          const total = m.chunks.length;
          const bodies: Uint8Array[] = [];
          for (let i = 0; i < total; i++) {
            const b = await sealChunk(
              keys.right,
              m.id,
              i,
              total,
              m.chunks[i] as string,
            );
            bodies.push(
              m.fates[i] === "tamper" ? tamper(b, m.tamperAt, m.tamperXor) : b,
            );
          }
          const frames = sealedFrames(m.id, 1, 3, bodies);
          const secrets = frames
            .filter((_, i) => m.fates[i] !== "open")
            .flatMap((f) => secretsOf(f.body, true));

          const arrivals = [...m.order];
          for (const [idx, pos] of m.dups) {
            arrivals.splice(pos % (arrivals.length + 1), 0, idx);
          }

          spy.mockClear();
          const msgHex = toHex(m.id);
          let rs: ReceiveState = EMPTY_RECEIVE;
          const states: ReceiveState[] = [];
          const pending: Frame[] = [];
          const commits: { fate: Fate; slip: Slip | null; at: number }[] = [];
          let t = 0;
          let next = 0;
          let si = 0;
          const step = (to: ReceiveState) => {
            rs = to;
            states.push(rs);
            // Once closed, the opened chunks of this message are gone (10.13).
            if (rs.closed.includes(msgHex)) {
              expect(rs.partial[msgHex]).toBeUndefined();
            }
          };

          // Classify in arrival order; commit pending frames in an arbitrary order in between.
          while (next < arrivals.length || pending.length > 0) {
            const s = m.steps[si++];
            const classify =
              next < arrivals.length &&
              (pending.length === 0 || s === undefined || s % 2 === 0);
            if (classify) {
              const frame = frames[arrivals[next++] as number] as Frame;
              const c = classifyFrame(rs, { frame, ownEcho: false, atMs: t++ });
              expect(["sealed", "none"]).toContain(c.action.kind);
              if (c.action.kind === "sealed") pending.push(c.action.frame);
              step(c.next);
            } else {
              const k = s === undefined ? 0 : (s >> 1) % pending.length;
              const frame = pending.splice(k, 1)[0] as Frame;
              const fate = m.fates[frame.header.index] as Fate;
              const { opened, group } = await openAs(fate, frame, keys);
              const at = t++;
              const r = commitSealed(rs, { frame, opened, group, atMs: at });
              expect(r.holdsWire).toBe(false);
              commits.push({ fate, slip: r.slip, at });
              step(r.next);
            }
          }

          const printed = commits.filter((c) => c.slip !== null);
          expect(printed).toHaveLength(1);
          const firstFail = commits.findIndex((c) => c.fate !== "open");
          if (firstFail >= 0) {
            const c = commits[firstFail] as (typeof commits)[number];
            expect(c.slip).toEqual({
              kind: "locked-no-key",
              id: msgHex,
              at: c.at,
              hop: 1,
              relay: { hop: 1, ttl: 3, multi: true, keyOffer: false },
            });
            expect(Object.keys(c.slip as Slip).sort()).toEqual(NO_KEY_FIELDS);
            expect(holdsArray(c.slip)).toBe(false);
            for (const later of commits.slice(firstFail + 1)) {
              expect(later.slip).toBeNull();
            }
            expect(rs.closed).toContain(msgHex);
            expect(rs.partial[msgHex]).toBeUndefined();
          } else {
            const s = printed[0]?.slip as Slip;
            expect(s.kind).toBe("locked");
            if (s.kind === "locked") expect(s.text).toBe(m.chunks.join(""));
            // The recording decoder does see the opened plaintext, so it is live.
            expect(decodedInputs(spy).length).toBeGreaterThan(0);
          }

          const out = serialize({ slips: printed.map((c) => c.slip), states });
          expect(leaks(out, secrets)).toBe(false);
          for (const input of decodedInputs(spy)) {
            for (const sec of secrets) expect(touches(input, sec)).toBe(false);
          }
        }),
        PARAMS,
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("the closed list never exceeds CLOSED_MAX, keeps the newest IDs and holds no body", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 * CLOSED_MAX + 10 }),
        fc.uint8Array({ minLength: 16, maxLength: 40 }),
        fc.nat({ max: 1 }),
        (n, body, index) => {
          let rs: ReceiveState = EMPTY_RECEIVE;
          const ids: string[] = [];
          for (let i = 0; i < n; i++) {
            const id = new Uint8Array(8);
            new DataView(id.buffer).setUint32(4, i);
            const frame = sealedFrames(id, 0, 3, [body, body])[index] as Frame;
            const r = receiveFrame(rs, { frame, ownEcho: false, atMs: i });
            expect(r.slip?.kind).toBe("locked-no-key");
            rs = r.next;
            ids.push(toHex(id));
            expect(rs.closed.length).toBeLessThanOrEqual(CLOSED_MAX);
          }
          expect(rs.closed).toEqual(ids.slice(-CLOSED_MAX));
          expect(Object.keys(rs.partial)).toHaveLength(0);
          expect(leaks(serialize(rs), [body])).toBe(false);
        },
      ),
      PARAMS,
    );
  });
});

/**
 * Feature: crypto, Property 16: Ordered, once-only receive.
 * **Validates: Requirements 10.1, 10.2, 10.6, 10.8, 10.10, 10.12, 10.14**
 */
describe("Property 16: Ordered, once-only receive", () => {
  const PARAMS = { numRuns: 100, verbose: true } as const;
  const GROUP = "Ridge";
  const RAW = new Uint8Array(16).fill(9);
  const WRONG = new Uint8Array(16).fill(10);

  type Fate16 = "ok" | "wrong" | "reject";
  interface Chunk {
    readonly text: string;
    readonly fate: Fate16;
  }
  type Spec =
    | { readonly kind: "open"; readonly text: string }
    | { readonly kind: "offer" }
    | { readonly kind: "sealed"; readonly chunks: readonly Chunk[] };

  interface Entry {
    readonly m: number;
    readonly c: number;
    readonly frame: Frame;
    readonly key: string;
  }

  const textArb16 = fc.stringMatching(/^[!-~]{1,20}$/);
  const specArb: fc.Arbitrary<Spec> = fc.oneof(
    fc.record({ kind: fc.constant("open" as const), text: textArb16 }),
    fc.record({ kind: fc.constant("offer" as const) }),
    fc.record({
      kind: fc.constant("sealed" as const),
      chunks: fc.array(
        fc.record({
          text: textArb16,
          fate: fc.constantFrom<Fate16>("ok", "ok", "wrong", "reject"),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    }),
  );

  const scenarioArb = fc
    .array(specArb, { minLength: 1, maxLength: 5 })
    .chain((specs) => {
      const n = specs.reduce(
        (a, s) => a + (s.kind === "sealed" ? s.chunks.length : 1),
        0,
      );
      return fc.record({
        specs: fc.constant(specs),
        base: fc.shuffledSubarray(
          Array.from({ length: n }, (_, i) => i),
          { minLength: 0, maxLength: n },
        ),
        extras: fc.array(
          fc.record({
            u: fc.nat({ max: n - 1 }),
            echo: fc.boolean(),
            pos: fc.nat(),
          }),
          { maxLength: 6 },
        ),
        sched: fc.array(fc.nat(), { minLength: 20, maxLength: 20 }),
      });
    });

  const tick = () => new Promise<void>((r) => setTimeout(r, 0));
  const settle = () => new Promise<void>((r) => setTimeout(r, 25));

  function manualClock(): Clock & { advance(ms: number): void } {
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
      advance(ms) {
        const end = t + ms;
        for (;;) {
          const due = [...timers.entries()]
            .filter(([, v]) => v.at <= end)
            .sort((a, b) => a[1].at - b[1].at)[0];
          if (!due) break;
          timers.delete(due[0]);
          t = Math.max(t, due[1].at);
          due[1].fn();
        }
        t = end;
      },
    };
  }

  function hexOf(b: Uint8Array): string {
    let s = "";
    for (const x of b) s += x.toString(16).padStart(2, "0");
    return s;
  }

  async function build(specs: readonly Spec[]): Promise<Entry[]> {
    const right = await importGroupKey(RAW);
    const wrong = await importGroupKey(WRONG);
    if (!right.ok || !wrong.ok) throw new Error("importGroupKey failed");
    const out: Entry[] = [];
    for (let m = 0; m < specs.length; m++) {
      const spec = specs[m] as Spec;
      const id = new Uint8Array(8).fill(m + 1);
      let frames: Frame[];
      if (spec.kind === "open") {
        const made = makeFrames(
          { type: 0, encrypted: false, hop: 0, ttl: 3, messageId: id },
          [enc.encode(spec.text)],
        );
        if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
        frames = made.value;
      } else if (spec.kind === "offer") {
        const body = keyOfferBody(
          new Uint8Array(16).fill(50 + m),
          enc.encode(`Offer ${String.fromCharCode(65 + m)}`),
        );
        if (!body.ok) throw new Error("keyOfferBody failed");
        const made = makeFrames(
          { type: 4 as 0, encrypted: false, hop: 0, ttl: 3, messageId: id },
          [body.value],
        );
        if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
        frames = made.value;
      } else {
        const total = spec.chunks.length;
        const bodies: Uint8Array[] = [];
        for (let i = 0; i < total; i++) {
          const ch = spec.chunks[i] as Chunk;
          const sealed = await sealBody(
            ch.fate === "wrong" ? wrong.value : right.value,
            { messageId: id, type: 0, index: i, total },
            enc.encode(ch.text),
          );
          if (!sealed.ok) throw new Error(`sealBody ${sealed.error.code}`);
          bodies.push(sealed.value);
        }
        const made = makeFrames(
          { type: 0, encrypted: true, hop: 1, ttl: 3, messageId: id },
          bodies,
        );
        if (!made.ok) throw new Error(`makeFrames ${made.error.code}`);
        frames = made.value;
      }
      frames.forEach((frame, c) => {
        out.push({
          m,
          c,
          frame,
          key: messageKey(frame.header.messageId, frame.header.index),
        });
      });
    }
    return out;
  }

  it("prints slips in arrival order, once each, for any completion order of the opens", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (sc) => {
        const { specs } = sc;
        const universe = await build(specs);
        const n = universe.length;

        // Arrivals: a subset of the frames in random order, plus copies and echoes.
        const arrivals: { u: number; echo: boolean }[] = sc.base.map((u) => ({
          u,
          echo: false,
        }));
        for (const x of sc.extras) {
          arrivals.splice(x.pos % (arrivals.length + 1), 0, {
            u: x.u % n,
            echo: x.echo,
          });
        }

        // The controller, with an `open` that completes only when the test says so.
        const fates = new Map<string, Fate16>();
        for (const e of universe) {
          const spec = specs[e.m] as Spec;
          if (spec.kind === "sealed") {
            fates.set(e.key, (spec.chunks[e.c] as Chunk).fate);
          }
        }
        const opens = new Map<string, number>();
        const pending: { done(): Promise<void> }[] = [];
        const open: typeof openBody = (key, frame) => {
          const k = messageKey(frame.header.messageId, frame.header.index);
          opens.set(k, (opens.get(k) ?? 0) + 1);
          const real = openBody(key, frame);
          return new Promise((resolve, reject) => {
            pending.push({
              done: async () => {
                if (fates.get(k) === "reject") {
                  reject(new Error("open"));
                } else {
                  resolve(await real);
                }
                await tick();
              },
            });
          });
        };

        const fake = createFakeTransport({ startDelayMs: 0 });
        const clock = manualClock();
        const vibrations: (number | number[])[] = [];
        const flagsKey = "dialtone.v1.flags";
        const data = new Map<string, string>([
          [
            flagsKey,
            JSON.stringify({
              onboarded: true,
              micWasGranted: false,
              firstPowerShown: true,
            }),
          ],
        ]);
        const c = createController({
          transport: fake,
          storage: {
            getItem: (k: string) => data.get(k) ?? null,
            setItem: (k: string, v: string) => void data.set(k, v),
          },
          clock,
          vibrate: (p) => vibrations.push(p),
          keyStore: createFakeKeyStore({
            record: {
              key: RAW,
              nameBytes: enc.encode(GROUP),
              locked: true,
            },
          }),
          open,
        });
        await c.groupSettled();
        c.powerTap();
        await settle();
        clock.advance(600);
        await settle();
        vibrations.length = 0;

        let si = 0;
        const nextStep = () => sc.sched[si++ % sc.sched.length] as number;
        async function releaseOne(s: number): Promise<void> {
          if (pending.length === 0) return;
          const k = (s >> 2) % pending.length;
          const item = pending.splice(k, 1)[0] as { done(): Promise<void> };
          await item.done();
        }

        // Inject in arrival order, finishing some opens in between.
        const heardU = new Set<number>();
        const sealedFirst = new Set<string>();
        let newOpen = 0;
        let newOffer = 0;
        for (const a of arrivals) {
          const e = universe[a.u] as Entry;
          const spec = specs[e.m] as Spec;
          const fresh = !a.echo && !heardU.has(a.u);
          const vBefore = vibrations.length;
          const oBefore = opens.get(e.key) ?? 0;
          fake.injectFrame(e.frame, a.echo);
          const dv = vibrations.length - vBefore;
          const dOpen = (opens.get(e.key) ?? 0) - oBefore;
          if (!fresh) {
            // An echo or a copy: no open, no haptic, nothing printed (10.2, 10.10).
            expect(dOpen).toBe(0);
            expect(dv).toBe(0);
          } else if (spec.kind === "sealed") {
            sealedFirst.add(e.key);
            // One haptic at arrival, exactly when an open starts (10.1, 10.14).
            expect(dv).toBe(dOpen);
            if (spec.chunks.length === 1) expect(dOpen).toBe(1);
          } else {
            expect(dOpen).toBe(0);
            if (spec.kind === "offer") {
              newOffer++;
              expect(dv).toBe(1);
            } else {
              newOpen++;
              expect(dv).toBeLessThanOrEqual(1);
            }
          }
          if (!a.echo) heardU.add(a.u);
          const s = nextStep();
          if (s % 3 === 0) await releaseOne(s);
        }
        while (pending.length > 0) await releaseOne(nextStep());
        await settle();
        await c.groupSettled();

        // Each frame opened at most once, and only if it was heard (not an echo or copy).
        for (const [k, count] of opens) {
          expect(count).toBe(1);
          expect(sealedFirst.has(k)).toBe(true);
        }
        // One haptic per sealed arrival and per open or offer frame; none for a locked slip.
        expect(vibrations.length).toBe(opens.size + newOpen + newOffer);

        // The model: commits run in arrival order, so the outcome ignores completion order.
        interface Want {
          readonly rank: number;
          readonly id: string;
          readonly kind: string;
          readonly text?: string;
        }
        const wants: Want[] = [];
        const offerRank = new Map<string, number>();
        const seenU = new Set<number>();
        const closed = new Set<number>();
        const got = new Map<number, Map<number, string>>();
        arrivals.forEach((a, rank) => {
          if (a.echo || seenU.has(a.u)) return;
          seenU.add(a.u);
          const e = universe[a.u] as Entry;
          const spec = specs[e.m] as Spec;
          if (spec.kind === "open") {
            wants.push({ rank, id: e.key, kind: "heard", text: spec.text });
          } else if (spec.kind === "offer") {
            offerRank.set(e.key, rank);
          } else {
            const ch = spec.chunks[e.c] as Chunk;
            const id =
              spec.chunks.length === 1
                ? e.key
                : hexOf(e.frame.header.messageId);
            if (closed.has(e.m)) return;
            if (ch.fate !== "ok") {
              closed.add(e.m);
              wants.push({ rank, id, kind: "locked-no-key" });
              return;
            }
            const have = got.get(e.m) ?? new Map<number, string>();
            have.set(e.c, ch.text);
            got.set(e.m, have);
            if (have.size === spec.chunks.length) {
              closed.add(e.m);
              wants.push({
                rank,
                id,
                kind: "locked",
                text: spec.chunks.map((x) => x.text).join(""),
              });
            }
          }
        });

        const tape = c.getState().tape;
        const text = tape.filter((s) => s.kind !== "system");
        expect(
          text.map((s) => ({
            id: s.id,
            kind: s.kind,
            ...("text" in s ? { text: s.text } : {}),
          })),
        ).toEqual(
          wants.map((w) => ({
            id: w.id,
            kind: w.kind,
            ...(w.text === undefined ? {} : { text: w.text }),
          })),
        );
        for (const s of text) {
          if (s.kind === "locked-no-key") expect(s).not.toHaveProperty("text");
        }

        // The whole Tape, offers included, follows the arrival rank of its first copies.
        const rankOf = new Map<string, number>(offerRank);
        for (const w of wants) rankOf.set(w.id, w.rank);
        const ranks = tape.map((s) => rankOf.get(s.id) ?? -1);
        expect(ranks).not.toContain(-1);
        expect([...ranks].sort((x, y) => x - y)).toEqual(ranks);
        expect(new Set(tape.map((s) => s.id)).size).toBe(tape.length);
        c.dispose();
      }),
      PARAMS,
    );
  }, 180_000);
});
