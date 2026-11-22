import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUP_KEY_LEN, MESSAGE_ID_LEN, TAG_LEN } from "./budget";
import {
  importGroupKey,
  type KeyRng,
  newGroupKey,
  openBody,
  sealBody,
} from "./group-cipher";
import {
  failingSubtle,
  installRecordingCrypto,
  type RecordingCrypto,
} from "./test-support/recording-subtle";
import type { FrameHeader } from "./types";

// Unit tests for tasks 3.10 (smoke) and 3.11. Tasks 3.12 to 3.20 extend this file.

function header(over: Partial<FrameHeader> = {}): FrameHeader {
  return {
    version: 1,
    type: 0,
    encrypted: true,
    hop: 0,
    ttl: 7,
    messageId: new Uint8Array(MESSAGE_ID_LEN).fill(3),
    index: 0,
    total: 1,
    ...over,
  };
}

/** A fixed raw key whose bytes are `fill`, imported for real. */
async function keyOf(fill: number): Promise<CryptoKey> {
  const key = await importGroupKey(new Uint8Array(GROUP_KEY_LEN).fill(fill));
  if (!key.ok) throw new Error(`import failed: ${key.error.code}`);
  return key.value;
}

let seam: RecordingCrypto | null = null;

afterEach(() => {
  seam?.restore();
  seam = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("group-cipher smoke", () => {
  it("seals and opens a TEXT body with a new key", async () => {
    const raw = newGroupKey();
    expect(raw.ok).toBe(true);
    if (!raw.ok) return;
    const key = await importGroupKey(raw.value);
    expect(key.ok).toBe(true);
    if (!key.ok) return;

    const plaintext = new TextEncoder().encode("hello shelter 2");
    const h = header();
    const sealed = await sealBody(key.value, h, plaintext);
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    expect(sealed.value.length).toBe(plaintext.length + TAG_LEN);

    const opened = await openBody(key.value, { header: h, body: sealed.value });
    expect(opened).toEqual({ ok: true, value: plaintext });
  });
});

describe("newGroupKey (Requirements 1.5, 1.6)", () => {
  it("asks the injected RNG for GROUP_KEY_LEN bytes and returns them", () => {
    const out = Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1);
    const asked: number[] = [];
    const rng: KeyRng = (n) => {
      asked.push(n);
      return out;
    };

    const result = newGroupKey(rng);

    expect(asked).toEqual([GROUP_KEY_LEN]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeInstanceOf(Uint8Array);
    expect(Array.from(result.value)).toEqual(Array.from(out));
  });

  it("returns an array that shares no memory with the RNG output", () => {
    const out = new Uint8Array(GROUP_KEY_LEN).fill(0x5a);
    const result = newGroupKey(() => out);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value).not.toBe(out);
    expect(result.value.buffer).not.toBe(out.buffer);
    out.fill(0);
    expect(Array.from(result.value)).toEqual(
      new Array<number>(GROUP_KEY_LEN).fill(0x5a),
    );
    result.value.fill(1);
    expect(Array.from(out)).toEqual(new Array<number>(GROUP_KEY_LEN).fill(0));
  });

  it("uses globalThis.crypto.getRandomValues when no RNG is injected", () => {
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues");
    const result = newGroupKey();
    expect(spy).toHaveBeenCalledTimes(1);
    const filled = spy.mock.calls[0]?.[0];
    expect(filled).toBeInstanceOf(Uint8Array);
    expect((filled as Uint8Array).length).toBe(GROUP_KEY_LEN);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.length).toBe(GROUP_KEY_LEN);
    expect(result.value.buffer).not.toBe((filled as Uint8Array).buffer);
  });

  it.each([
    ["short (15 bytes)", () => new Uint8Array(GROUP_KEY_LEN - 1)],
    ["empty", () => new Uint8Array(0)],
    ["long (17 bytes)", () => new Uint8Array(GROUP_KEY_LEN + 1)],
    ["a plain array", () => new Array<number>(GROUP_KEY_LEN).fill(7)],
    ["a Uint16Array", () => new Uint16Array(GROUP_KEY_LEN)],
    ["an ArrayBuffer", () => new ArrayBuffer(GROUP_KEY_LEN)],
    ["a string", () => "x".repeat(GROUP_KEY_LEN)],
    ["undefined", () => undefined],
    ["null", () => null],
  ])("returns BAD_RNG with no fallback when the RNG returns %s", (_, make) => {
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues");
    const rng = make as unknown as KeyRng;

    expect(newGroupKey(rng)).toEqual({
      ok: false,
      error: { code: "BAD_RNG" },
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("importGroupKey (Requirement 8.1)", () => {
  it("imports AES-GCM, 128 bits, not extractable, encrypt and decrypt only", async () => {
    const result = await importGroupKey(new Uint8Array(GROUP_KEY_LEN).fill(9));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const key = result.value;

    expect(key.type).toBe("secret");
    expect(key.algorithm).toEqual({ name: "AES-GCM", length: 128 });
    expect(key.extractable).toBe(false);
    expect([...key.usages].sort()).toEqual(["decrypt", "encrypt"]);
  });

  it("does not keep a reference to the raw bytes it was given", async () => {
    const raw = new Uint8Array(GROUP_KEY_LEN).fill(0x11);
    const key = await importGroupKey(raw);
    expect(key.ok).toBe(true);
    if (!key.ok) return;
    expect(Array.from(raw)).toEqual(
      new Array<number>(GROUP_KEY_LEN).fill(0x11),
    );

    const h = header();
    const pt = new Uint8Array([1, 2, 3]);
    const sealed = await sealBody(key.value, h, pt);
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    raw.fill(0);
    const opened = await openBody(key.value, { header: h, body: sealed.value });
    expect(opened).toEqual({ ok: true, value: pt });
  });

  it.each([0, 1, GROUP_KEY_LEN - 1, GROUP_KEY_LEN + 1, 32])(
    "returns BAD_KEY_LENGTH for %i bytes without calling crypto.subtle",
    async (len) => {
      seam = installRecordingCrypto();
      const result = await importGroupKey(new Uint8Array(len));
      expect(result).toEqual({ ok: false, error: { code: "BAD_KEY_LENGTH" } });
      expect(seam.calls).toEqual([]);
    },
  );

  it("returns BAD_KEY_LENGTH for a value that is not a Uint8Array", async () => {
    seam = installRecordingCrypto();
    const notBytes = [
      new Array<number>(GROUP_KEY_LEN).fill(1),
      new ArrayBuffer(GROUP_KEY_LEN),
      new Uint16Array(GROUP_KEY_LEN),
      undefined,
    ];
    for (const raw of notBytes) {
      const result = await importGroupKey(raw as unknown as Uint8Array);
      expect(result).toEqual({ ok: false, error: { code: "BAD_KEY_LENGTH" } });
    }
    expect(seam.calls).toEqual([]);
  });

  it("returns IMPORT_FAILED, without rejecting, when importKey rejects", async () => {
    seam = failingSubtle("importKey");
    const promise = importGroupKey(new Uint8Array(GROUP_KEY_LEN).fill(2));
    await expect(promise).resolves.toEqual({
      ok: false,
      error: { code: "IMPORT_FAILED" },
    });
    expect(seam.calls.map((c) => c.method)).toEqual(["importKey"]);
    const [format, , algorithm, extractable, usages] =
      seam.calls[0]?.args ?? [];
    expect(format).toBe("raw");
    expect(algorithm).toEqual({ name: "AES-GCM", length: 128 });
    expect(extractable).toBe(false);
    expect(usages).toEqual(["encrypt", "decrypt"]);
  });
});

describe("sealBody and openBody (Requirements 8.5, 9.10, 17.4)", () => {
  it("opens a body of exactly TAG_LEN bytes to an empty array", async () => {
    const key = await keyOf(4);
    const h = header();
    const sealed = await sealBody(key, h, new Uint8Array(0));
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    expect(sealed.value.length).toBe(TAG_LEN);

    const opened = await openBody(key, { header: h, body: sealed.value });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value).toBeInstanceOf(Uint8Array);
    expect(opened.value.length).toBe(0);
    expect(opened.value.buffer).not.toBe(sealed.value.buffer);
  });

  it("returns KEY_OFFER_ENCRYPTED for type 4 without calling crypto.subtle", async () => {
    const key = await keyOf(5);
    seam = installRecordingCrypto();
    const result = await sealBody(
      key,
      header({ type: 4 }),
      new Uint8Array([1, 2, 3]),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "KEY_OFFER_ENCRYPTED" },
    });
    expect(seam.calls).toEqual([]);
  });

  it("uses only the key passed to each call", async () => {
    const keyA = await keyOf(0xa1);
    const keyB = await keyOf(0xb2);
    const h = header();
    const pt = new TextEncoder().encode("water at shelter 3");

    seam = installRecordingCrypto();
    const sealedA = await sealBody(keyA, h, pt);
    const sealedB = await sealBody(keyB, h, pt);
    expect(sealedA.ok && sealedB.ok).toBe(true);
    if (!sealedA.ok || !sealedB.ok) return;
    expect(Array.from(sealedB.value)).not.toEqual(Array.from(sealedA.value));

    const openedBA = await openBody(keyB, { header: h, body: sealedA.value });
    const openedAB = await openBody(keyA, { header: h, body: sealedB.value });
    const openedAA = await openBody(keyA, { header: h, body: sealedA.value });
    const openedBB = await openBody(keyB, { header: h, body: sealedB.value });

    expect(openedBA).toEqual({ ok: false, error: { code: "OPEN_FAILED" } });
    expect(openedAB).toEqual({ ok: false, error: { code: "OPEN_FAILED" } });
    expect(openedAA).toEqual({ ok: true, value: pt });
    expect(openedBB).toEqual({ ok: true, value: pt });

    expect(seam.calls.map((c) => c.method)).toEqual([
      "encrypt",
      "encrypt",
      "decrypt",
      "decrypt",
      "decrypt",
      "decrypt",
    ]);
    // Identity, not toEqual: two CryptoKeys have no own enumerable fields and would compare equal.
    const expectedKeys = [keyA, keyB, keyB, keyA, keyA, keyB];
    seam.calls.forEach((call, i) => {
      expect(call.args[1]).toBe(expectedKeys[i]);
    });
  });
});
