import { describe, expect, it } from "vitest";
import { WORD_LIST } from "./word-list";

// SHA-256 of bip-0039/english.txt exactly as downloaded (crypto Requirement 2.14).
const PINNED_DIGEST =
  "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda";

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("WORD_LIST (crypto 2.6, 2.14)", () => {
  it("has 2048 words", () => {
    expect(WORD_LIST.length).toBe(2048);
  });

  it("has no repeated word", () => {
    expect(new Set(WORD_LIST).size).toBe(WORD_LIST.length);
  });

  it("has only words of 3 to 8 lowercase ASCII letters", () => {
    for (const word of WORD_LIST) {
      expect(word, word).toMatch(/^[a-z]{3,8}$/);
    }
  });

  it("has no two words sharing their first four letters", () => {
    // A 3-letter word is its own prefix.
    const prefixes = new Set(WORD_LIST.map((w) => w.slice(0, 4)));
    expect(prefixes.size).toBe(WORD_LIST.length);
  });

  it("matches the pinned SHA-256 of the source file", async () => {
    const text = WORD_LIST.map((w) => `${w}\n`).join("");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text),
    );
    expect(toHex(new Uint8Array(digest))).toBe(PINNED_DIGEST);
  });
});
