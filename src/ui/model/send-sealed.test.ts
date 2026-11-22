import { describe, expect, it } from "vitest";
import {
  decodeFrame,
  frameOverhead,
  GROUP_KEY_LEN,
  GROUP_NAME_MAX,
  importGroupKey,
  messageKey,
  openBody,
  sealBody,
  TAG_LEN,
} from "../../protocol/index";
import { wellLimit } from "./meter";
import { SEND_TTL } from "./send";
import { buildKeyScreech, buildSealedWire, ID_ATTEMPTS } from "./send-sealed";

const KEY = Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1);
const enc = (s: string) => new TextEncoder().encode(s);

/** Deterministic RNG that returns n bytes all equal to the call count. */
function countingRng(): (n: number) => Uint8Array {
  let calls = 0;
  return (n) => {
    calls += 1;
    return new Uint8Array(n).fill(calls);
  };
}

describe("buildKeyScreech", () => {
  it("builds one KEY_OFFER frame: type 4, open, 1 of 1, hop 0, TTL 0", () => {
    const name = enc("Shelter 4");
    const r = buildKeyScreech(KEY, name);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const f = decodeFrame(r.value);
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    expect(f.value.header).toMatchObject({
      type: 4,
      encrypted: false,
      hop: 0,
      ttl: 0,
      index: 0,
      total: 1,
    });
    expect([...f.value.body]).toEqual([...KEY, ...name]);
  });

  it("keeps the wire at most 60 bytes for the longest valid name", () => {
    const r = buildKeyScreech(KEY, enc("n".repeat(GROUP_NAME_MAX)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.length).toBe(60);
  });

  it("draws a new message ID on each call", () => {
    const rng = countingRng();
    const a = buildKeyScreech(KEY, enc("Base"), rng);
    const b = buildKeyScreech(KEY, enc("Base"), rng);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const fa = decodeFrame(a.value);
    const fb = decodeFrame(b.value);
    if (!fa.ok || !fb.ok) throw new Error("decode failed");
    expect([...fa.value.header.messageId]).toEqual(Array(8).fill(1));
    expect([...fb.value.header.messageId]).toEqual(Array(8).fill(2));
  });

  it("passes BAD_NAME through and draws no ID", () => {
    let called = false;
    const r = buildKeyScreech(KEY, enc(" padded "), (n) => {
      called = true;
      return new Uint8Array(n);
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_NAME");
    expect(called).toBe(false);
  });

  it("passes BAD_KEY_LENGTH through for a 15-byte key", () => {
    const r = buildKeyScreech(KEY.slice(0, 15), enc("Base"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_KEY_LENGTH");
  });

  it("returns ID_FAILED when the RNG gives the wrong length", () => {
    const r = buildKeyScreech(KEY, enc("Base"), (n) => new Uint8Array(n - 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("ID_FAILED");
  });
});

async function groupKey(): Promise<CryptoKey> {
  const k = await importGroupKey(KEY);
  if (!k.ok) throw new Error("import failed");
  return k.value;
}

/** Wraps the real sealBody and counts calls. */
function countingSeal(): { seal: typeof sealBody; calls: () => number } {
  let calls = 0;
  return {
    seal: (...args) => {
      calls += 1;
      return sealBody(...args);
    },
    calls: () => calls,
  };
}

/** RNG that always returns the same ID, counting calls. */
function fixedRng(byte: number): {
  rng: (n: number) => Uint8Array;
  calls: () => number;
} {
  let calls = 0;
  return {
    rng: (n) => {
      calls += 1;
      return new Uint8Array(n).fill(byte);
    },
    calls: () => calls,
  };
}

describe("buildSealedWire", () => {
  const limit = wellLimit("locked");

  it.each([
    ["ascii", "Shelter 4 needs water"],
    ["two-byte at the limit", "é".repeat(limit / 2)],
    ["one byte", "a"],
  ])("builds an N + 12 + 16 byte sealed TEXT wire (%s)", async (_, text) => {
    const key = await groupKey();
    const n = enc(text).length;
    const r = await buildSealedWire(text, key, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.bytes).toBe(n);
    expect(r.value.wire.length).toBe(n + frameOverhead(1) + TAG_LEN);
    expect(r.value.wire.length).toBe(n + 12 + 16);
    expect(r.value.wire.length).toBeLessThanOrEqual(140);

    const f = decodeFrame(r.value.wire);
    if (!f.ok) throw new Error("decode failed");
    expect(f.value.header).toMatchObject({
      type: 0,
      encrypted: true,
      hop: 0,
      ttl: SEND_TTL,
      index: 0,
      total: 1,
    });
    expect([...f.value.header.messageId]).toEqual([...r.value.messageId]);
    const opened = await openBody(key, f.value);
    if (!opened.ok) throw new Error("open failed");
    expect(new TextDecoder().decode(opened.value)).toBe(text);
  });

  it.each([
    ["EMPTY", ""],
    ["TOO_LONG", "a".repeat(limit + 1)],
    // 38 three-byte chars: 114 bytes, under 112 characters.
    ["TOO_LONG", "€".repeat(38)],
  ])("returns %s before drawing an ID or sealing", async (code, text) => {
    const key = await groupKey();
    const ids = fixedRng(1);
    const s = countingSeal();
    const r = await buildSealedWire(text, key, [], {
      rng: ids.rng,
      seal: s.seal,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
    expect(ids.calls()).toBe(0);
    expect(s.calls()).toBe(0);
  });

  it("draws another ID when the first is already seen", async () => {
    const key = await groupKey();
    let calls = 0;
    const rng = (n: number) => {
      calls += 1;
      return new Uint8Array(n).fill(calls);
    };
    const seen = [messageKey(new Uint8Array(8).fill(1), 0)];
    const r = await buildSealedWire("hi", key, seen, { rng });
    expect(r.ok).toBe(true);
    if (r.ok) expect([...r.value.messageId]).toEqual(Array(8).fill(2));
    expect(calls).toBe(2);
  });

  it("returns ID_FAILED after three collisions without sealing", async () => {
    const key = await groupKey();
    const ids = fixedRng(7);
    const s = countingSeal();
    const seen = [messageKey(new Uint8Array(8).fill(7), 0)];
    const r = await buildSealedWire("hi", key, seen, {
      rng: ids.rng,
      seal: s.seal,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("ID_FAILED");
    expect(ids.calls()).toBe(ID_ATTEMPTS);
    expect(ID_ATTEMPTS).toBe(3);
    expect(s.calls()).toBe(0);
  });

  it("returns ID_FAILED when newMessageId fails", async () => {
    const key = await groupKey();
    const s = countingSeal();
    const r = await buildSealedWire("hi", key, [], {
      rng: (n) => new Uint8Array(n - 1),
      seal: s.seal,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("ID_FAILED");
    expect(s.calls()).toBe(0);
  });

  it("passes SEAL_FAILED through with no open wire", async () => {
    // A key without the encrypt usage makes WebCrypto reject the seal.
    const decryptOnly = await crypto.subtle.importKey(
      "raw",
      KEY,
      "AES-GCM",
      false,
      ["decrypt"],
    );
    const s = countingSeal();
    const r = await buildSealedWire("meet at the school", decryptOnly, [], {
      seal: s.seal,
    });
    expect(s.calls()).toBe(1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SEAL_FAILED");
    expect("value" in r).toBe(false);
  });

  it("takes a new message ID on every build of the same draft", async () => {
    const key = await groupKey();
    const a = await buildSealedWire("same", key, []);
    const b = await buildSealedWire("same", key, []);
    if (!a.ok || !b.ok) throw new Error("build failed");
    expect([...a.value.messageId]).not.toEqual([...b.value.messageId]);
  });
});
