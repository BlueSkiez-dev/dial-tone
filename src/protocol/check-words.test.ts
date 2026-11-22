import { afterEach, describe, expect, it } from "vitest";
import { GROUP_KEY_LEN } from "./budget";
import { checkWords } from "./check-words";
import {
  failingSubtle,
  type RecordingCrypto,
} from "./test-support/recording-subtle";

const enc = (s: string) => new TextEncoder().encode(s);
const fail = (code: string) => ({ ok: false, error: { code } });

/** Key bytes 0x01..0x10. */
const key = Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1);
const name = enc("Shelter B");

describe("checkWords", () => {
  let stub: RecordingCrypto | null = null;
  afterEach(() => {
    stub?.restore();
    stub = null;
  });

  // Computed outside checkWords with node:crypto createHash:
  // SHA-256("dialtone check words v1" || 0x00 || key || "Shelter B")
  //   = 83695cd23fec53c4...; top 44 bits give indices 1051, 599, 420, 1022.
  it("reproduces the pinned vector (Requirement 2.3)", async () => {
    const keyBefore = key.slice();
    const nameBefore = name.slice();
    await expect(checkWords(key, name)).resolves.toEqual({
      ok: true,
      value: ["lock", "enough", "cruel", "lemon"],
    });
    expect(key).toEqual(keyBefore);
    expect(name).toEqual(nameBefore);
  });

  it("resolves to DIGEST_FAILED when digest rejects (Requirement 2.15)", async () => {
    stub = failingSubtle("digest");
    const promise = checkWords(key, name);
    await expect(promise).resolves.toEqual(fail("DIGEST_FAILED"));
    expect(stub.calls.map((c) => c.method)).toEqual(["digest"]);
  });

  it.each([0, 15, 17])(
    "returns BAD_KEY_LENGTH for a %i-byte key, even with an invalid name (Requirements 2.5, 2.11)",
    async (len) => {
      const shortOrLong = new Uint8Array(len).fill(7);
      for (const badName of [new Uint8Array(0), enc(" padded "), enc("a\nb")]) {
        await expect(checkWords(shortOrLong, badName)).resolves.toEqual(
          fail("BAD_KEY_LENGTH"),
        );
      }
      await expect(checkWords(shortOrLong, name)).resolves.toEqual(
        fail("BAD_KEY_LENGTH"),
      );
    },
  );

  it("returns BAD_NAME for a valid key with an invalid name (Requirement 2.11)", async () => {
    await expect(checkWords(key, new Uint8Array(0))).resolves.toEqual(
      fail("BAD_NAME"),
    );
  });
});
