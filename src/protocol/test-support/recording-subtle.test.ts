import { afterEach, describe, expect, it, vi } from "vitest";
import {
  failingSubtle,
  installRecordingCrypto,
  type SubtleMethod,
} from "./recording-subtle";

const original = globalThis.crypto;

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// SHA-256("abc"), FIPS 180-2 test vector.
const ABC_SHA256 =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

async function exercise(): Promise<{
  digest: ArrayBuffer;
  plain: ArrayBuffer;
  sealed: ArrayBuffer;
}> {
  const { subtle } = globalThis.crypto;
  const raw = new Uint8Array(16).fill(7);
  const iv = new Uint8Array(12).fill(1);
  const data = new TextEncoder().encode("abc");
  const key = await subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const sealed = await subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  const plain = await subtle.decrypt({ name: "AES-GCM", iv }, key, sealed);
  const digest = await subtle.digest("SHA-256", data);
  return { digest, plain, sealed };
}

describe("installRecordingCrypto", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("records the four methods in order and forwards to the real subtle", async () => {
    const rec = installRecordingCrypto();
    expect(globalThis.crypto).not.toBe(original);
    const { digest, plain, sealed } = await exercise();
    expect(rec.calls.map((c) => c.method)).toEqual([
      "importKey",
      "encrypt",
      "decrypt",
      "digest",
    ]);
    expect(hex(digest)).toBe(ABC_SHA256);
    expect(new TextDecoder().decode(plain)).toBe("abc");
    expect(sealed.byteLength).toBe(3 + 16);
    const encryptArgs = rec.calls[1]?.args;
    const params = encryptArgs?.[0] as { iv: Uint8Array };
    expect([...params.iv]).toEqual(new Array(12).fill(1));
    rec.restore();
  });

  it("forwards getRandomValues with the right this", () => {
    const rec = installRecordingCrypto();
    const arr = new Uint8Array(32);
    expect(globalThis.crypto.getRandomValues(arr)).toBe(arr);
    expect(arr.some((b) => b !== 0)).toBe(true);
    expect(rec.calls).toEqual([]);
    rec.restore();
  });

  it("restore puts the real crypto back and stops recording", async () => {
    const rec = installRecordingCrypto();
    rec.restore();
    rec.restore();
    expect(globalThis.crypto).toBe(original);
    await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(1));
    expect(rec.calls).toEqual([]);
  });
});

describe("failingSubtle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const methods: SubtleMethod[] = ["importKey", "encrypt", "decrypt", "digest"];
  for (const method of methods) {
    it(`rejects ${method} only, and records it`, async () => {
      const rec = failingSubtle(method);
      await expect(exercise()).rejects.toMatchObject({
        name: "OperationError",
      });
      expect(rec.calls.at(-1)?.method).toBe(method);
      expect(rec.calls.map((c) => c.method)).toEqual(
        methods.slice(0, methods.indexOf(method) + 1),
      );
      rec.restore();
      expect(globalThis.crypto).toBe(original);
    });
  }
});
