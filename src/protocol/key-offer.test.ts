import { describe, expect, it } from "vitest";
import { GROUP_KEY_LEN, GROUP_NAME_MAX } from "./budget";
import {
  groupNameFromText,
  groupNameText,
  keyOfferBody,
  parseKeyOffer,
  validGroupNameBytes,
} from "./key-offer";
import type { Frame, MessageType } from "./types";

const key = Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1);
const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...b: number[]) => Uint8Array.from(b);
const fail = (code: string) => ({ ok: false, error: { code } });

function frameOf(type: MessageType, body: Uint8Array): Frame {
  return {
    header: {
      version: 1,
      type,
      encrypted: false,
      hop: 0,
      ttl: 0,
      messageId: new Uint8Array(8),
      index: 0,
      total: 1,
    },
    body,
  };
}

function offerBody(name: Uint8Array): Uint8Array {
  const body = new Uint8Array(GROUP_KEY_LEN + name.length);
  body.set(key, 0);
  body.set(name, GROUP_KEY_LEN);
  return body;
}

/** A name must be refused the same way by all three entry points. */
function expectBadName(name: Uint8Array, label: string): void {
  expect(validGroupNameBytes(name), label).toBe(false);
  expect(keyOfferBody(key, name), label).toEqual(fail("BAD_NAME"));
  expect(parseKeyOffer(frameOf(4, offerBody(name))), label).toEqual(
    fail("BAD_NAME"),
  );
}

function expectGoodName(name: Uint8Array, label: string): void {
  expect(validGroupNameBytes(name), label).toBe(true);
  const built = keyOfferBody(key, name);
  expect(built.ok, label).toBe(true);
  const parsed = parseKeyOffer(frameOf(4, offerBody(name)));
  expect(parsed.ok, label).toBe(true);
  if (parsed.ok) expect(parsed.value.nameBytes, label).toEqual(name);
}

describe("UTF-8 well-formedness (Requirement 3.5)", () => {
  const ill: Array<[string, Uint8Array]> = [
    ["overlong C0 80", bytes(0xc0, 0x80)],
    ["overlong C1 BF", bytes(0xc1, 0xbf)],
    ["overlong E0 9F BF", bytes(0xe0, 0x9f, 0xbf)],
    ["overlong F0 8F BF BF", bytes(0xf0, 0x8f, 0xbf, 0xbf)],
    ["surrogate ED A0 80", bytes(0xed, 0xa0, 0x80)],
    ["surrogate ED BF BF", bytes(0xed, 0xbf, 0xbf)],
    ["above U+10FFFF F4 90 80 80", bytes(0xf4, 0x90, 0x80, 0x80)],
    ["lead F5", bytes(0xf5, 0x80, 0x80, 0x80)],
    ["lead FF", bytes(0xff)],
    ["truncated E2 82", bytes(0xe2, 0x82)],
    ["truncated F0 9F 8F", bytes(0xf0, 0x9f, 0x8f)],
    ["stray continuation 80", bytes(0x80)],
    ["continuation not 80..BF", bytes(0xc3, 0x41)],
  ];

  it.each(ill)("rejects %s alone and inside a name", (label, seq) => {
    expectBadName(seq, label);
    const wrapped = new Uint8Array([0x61, ...seq, 0x62]);
    expectBadName(wrapped, `a ${label} b`);
    expect(groupNameText(seq)).toBe("");
  });

  const well: Array<[string, Uint8Array, string]> = [
    ["2-byte é", bytes(0xc3, 0xa9), "é"],
    ["3-byte €", bytes(0xe2, 0x82, 0xac), "€"],
    ["4-byte 𐍈", bytes(0xf0, 0x90, 0x8d, 0x88), "𐍈"],
    ["lowest 3-byte E0 A0 80", bytes(0xe0, 0xa0, 0x80), "\u0800"],
    ["last before surrogates ED 9F BF", bytes(0xed, 0x9f, 0xbf), "\ud7ff"],
    ["lowest 4-byte F0 90 80 80", bytes(0xf0, 0x90, 0x80, 0x80), "𐀀"],
    ["U+10FFFF F4 8F BF BF", bytes(0xf4, 0x8f, 0xbf, 0xbf), "\u{10ffff}"],
  ];

  it.each(well)("accepts %s and decodes it for display", (label, seq, text) => {
    expectGoodName(seq, label);
    expect(groupNameText(seq)).toBe(text);
  });

  it("accepts a mixed name of 1-, 2-, 3- and 4-byte characters", () => {
    const text = "Shelter 4 – Café 🏠";
    expectGoodName(enc(text), text);
    expect(groupNameText(enc(text))).toBe(text);
  });
});

describe("Valid_Group_Name rules (Requirements 1.2, 3.5, 3.9)", () => {
  it("measures bytes: 32 ASCII letters pass, 33 fail", () => {
    expect(GROUP_NAME_MAX).toBe(32);
    expectGoodName(enc("a".repeat(32)), "32 ASCII");
    expectBadName(enc("a".repeat(33)), "33 ASCII");
  });

  it("measures bytes: 10 three-byte characters pass, 11 (33 bytes) fail", () => {
    expectGoodName(enc("€".repeat(10)), "10 x €");
    expectBadName(enc("€".repeat(11)), "11 x €");
  });

  it("rejects names of 33 to 112 bytes that frame-protocol still carries", () => {
    for (const n of [33, 64, 112]) {
      expectBadName(enc("b".repeat(n)), `${n} bytes`);
    }
  });

  it("rejects the empty name", () => {
    expectBadName(new Uint8Array(0), "empty");
  });

  it("rejects control characters anywhere", () => {
    for (const c of [
      "\u0000",
      "\u001f",
      "\t",
      "\n",
      "\u007f",
      "\u0080",
      "\u0085",
      "\u009f",
    ]) {
      const hex = c.codePointAt(0)?.toString(16);
      expectBadName(enc(`a${c}b`), `middle U+${hex}`);
      expectBadName(enc(c), `alone U+${hex}`);
    }
  });

  it("accepts characters just outside the control ranges", () => {
    expectGoodName(enc("a\u0020b"), "space in the middle");
    expectGoodName(enc("~"), "U+007E");
    expectGoodName(enc("a\u00a0b"), "U+00A0 in the middle");
  });

  it("rejects whitespace at either end and allows it in the middle", () => {
    for (const w of [" ", "\u00a0", "\u3000", "\ufeff", "\u2028"]) {
      const hex = w.codePointAt(0)?.toString(16);
      expectBadName(enc(`${w}ab`), `leading U+${hex}`);
      expectBadName(enc(`ab${w}`), `trailing U+${hex}`);
      expectGoodName(enc(`a${w}b`), `middle U+${hex}`);
    }
  });

  it("rejects a non-Uint8Array without throwing", () => {
    expect(validGroupNameBytes("abc" as unknown as Uint8Array)).toBe(false);
    expect(groupNameText(null as unknown as Uint8Array)).toBe("");
  });
});

describe("keyOfferBody (Requirements 3.1, 3.3, 3.9, 3.10)", () => {
  it("lays out the key and then the name, without aliasing or mutating", () => {
    const name = enc("Shelter 4");
    const keyCopy = key.slice();
    const nameCopy = name.slice();
    const built = keyOfferBody(key, name);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value).toEqual(offerBody(name));
    expect(built.value.buffer).not.toBe(key.buffer);
    expect(built.value.buffer).not.toBe(name.buffer);
    expect(key).toEqual(keyCopy);
    expect(name).toEqual(nameCopy);
  });

  it("returns BAD_KEY_LENGTH for 0, 15 and 17 byte keys before checking the name", () => {
    for (const len of [0, 15, 17]) {
      const k = new Uint8Array(len);
      expect(keyOfferBody(k, enc("ok")), `${len}`).toEqual(
        fail("BAD_KEY_LENGTH"),
      );
      expect(keyOfferBody(k, new Uint8Array(0)), `${len} empty`).toEqual(
        fail("BAD_KEY_LENGTH"),
      );
      expect(keyOfferBody(k, bytes(0xc0, 0x80)), `${len} ill`).toEqual(
        fail("BAD_KEY_LENGTH"),
      );
    }
    expect(keyOfferBody([1, 2] as unknown as Uint8Array, enc("ok"))).toEqual(
      fail("BAD_KEY_LENGTH"),
    );
  });
});

describe("parseKeyOffer (Requirements 3.2, 3.4, 3.5, 3.10, 3.11)", () => {
  it("returns the key and name as new arrays and leaves the frame unchanged", () => {
    const name = enc("Café 🏠");
    const body = offerBody(name);
    const bodyCopy = body.slice();
    const parsed = parseKeyOffer(frameOf(4, body));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.key).toEqual(key);
    expect(parsed.value.nameBytes).toEqual(name);
    expect(parsed.value.key.buffer).not.toBe(body.buffer);
    expect(parsed.value.nameBytes.buffer).not.toBe(body.buffer);
    expect(body).toEqual(bodyCopy);
  });

  it("returns NOT_KEY_OFFER for every other type, whatever the body", () => {
    const good = offerBody(enc("ok"));
    for (const t of [0, 1, 2, 3, 5] as const) {
      expect(parseKeyOffer(frameOf(t, good)), `type ${t}`).toEqual(
        fail("NOT_KEY_OFFER"),
      );
      expect(
        parseKeyOffer(frameOf(t, new Uint8Array(3))),
        `type ${t} short`,
      ).toEqual(fail("NOT_KEY_OFFER"));
    }
  });

  it("returns BODY_TOO_SHORT below GROUP_KEY_LEN and BAD_NAME at exactly GROUP_KEY_LEN", () => {
    expect(parseKeyOffer(frameOf(4, new Uint8Array(0)))).toEqual(
      fail("BODY_TOO_SHORT"),
    );
    expect(parseKeyOffer(frameOf(4, new Uint8Array(15)))).toEqual(
      fail("BODY_TOO_SHORT"),
    );
    expect(parseKeyOffer(frameOf(4, new Uint8Array(16)))).toEqual(
      fail("BAD_NAME"),
    );
    expect(parseKeyOffer(frameOf(4, offerBody(enc("x"))))).toMatchObject({
      ok: true,
    });
  });
});

describe("groupNameFromText (Requirements 1.2, 1.3)", () => {
  it("returns EMPTY for nothing, or nothing but whitespace", () => {
    for (const t of ["", "   ", " \t\n ", "\u00a0", "\u3000\ufeff"]) {
      expect(groupNameFromText(t), JSON.stringify(t)).toEqual(fail("EMPTY"));
    }
  });

  it("trims whitespace at the ends and keeps it in the middle", () => {
    const r = groupNameFromText("\t  Shelter 4 \u00a0\n");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.name).toBe("Shelter 4");
    expect(r.value.nameBytes).toEqual(enc("Shelter 4"));
  });

  it("returns BAD_CHAR for a control character or a lone surrogate", () => {
    for (const t of [
      "a\u0001b",
      "\u0001",
      "a\tb",
      "a\u007fb",
      "a\u0085b",
      "a\u009f",
      "a\uD800b",
      "\uDC00",
      "ab\uD83D",
    ]) {
      expect(groupNameFromText(t), JSON.stringify(t)).toEqual(fail("BAD_CHAR"));
    }
    const pair = groupNameFromText("ab\uD83C\uDFE0");
    expect(pair.ok).toBe(true);
  });

  it("orders the reasons EMPTY, BAD_CHAR, TOO_LONG", () => {
    // Too long and a bad character: BAD_CHAR wins.
    expect(groupNameFromText(`${"€".repeat(11)}\u0001`)).toEqual(
      fail("BAD_CHAR"),
    );
    expect(groupNameFromText(`${"a".repeat(40)}\uD800`)).toEqual(
      fail("BAD_CHAR"),
    );
    // Only too long.
    expect(groupNameFromText("a".repeat(33))).toEqual(fail("TOO_LONG"));
    expect(groupNameFromText("€".repeat(11))).toEqual(fail("TOO_LONG"));
  });

  it("measures bytes: 32 ASCII letters pass, 11 three-byte characters fail", () => {
    const ascii = groupNameFromText(` ${"a".repeat(32)} `);
    expect(ascii.ok && ascii.value.nameBytes.length).toBe(32);
    const ten = groupNameFromText("€".repeat(10));
    expect(ten.ok && ten.value.nameBytes.length).toBe(30);
  });

  it("measures the length after NFC, whether NFC shrinks or grows it", () => {
    // e + U+0301 is 3 bytes; NFC makes it é (2 bytes), so 16 of them fit in 32.
    const shrink = groupNameFromText("e\u0301".repeat(16));
    expect(shrink.ok).toBe(true);
    if (shrink.ok) {
      expect(shrink.value.name).toBe("é".repeat(16));
      expect(shrink.value.nameBytes.length).toBe(32);
    }
    // U+0958 is 3 bytes; NFC decomposes it to U+0915 U+093C (6 bytes).
    // Six of them are 18 bytes typed but 36 bytes after NFC.
    expect(groupNameFromText("\u0958".repeat(6))).toEqual(fail("TOO_LONG"));
    const five = groupNameFromText("\u0958".repeat(5));
    expect(five.ok && five.value.nameBytes.length).toBe(30);
  });

  it("returns bytes that are a Valid_Group_Name and decode back to the name", () => {
    for (const t of ["é", "€", "𐍈", "Shelter 4 – Café 🏠", "a b"]) {
      const r = groupNameFromText(t);
      expect(r.ok, t).toBe(true);
      if (!r.ok) continue;
      expect(validGroupNameBytes(r.value.nameBytes), t).toBe(true);
      expect(groupNameText(r.value.nameBytes), t).toBe(r.value.name);
    }
  });

  it("returns EMPTY for a non-string without throwing", () => {
    expect(groupNameFromText(undefined as unknown as string)).toEqual(
      fail("EMPTY"),
    );
  });
});
