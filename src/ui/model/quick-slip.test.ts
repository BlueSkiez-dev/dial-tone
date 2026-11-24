import { describe, expect, it } from "vitest";
import type { MessageType } from "../../protocol/index";
import { encodeLocation } from "../../protocol/index";
import { quickSlipFromBody, slipKindFor } from "./quick-slip";
import type { RelayMeta } from "./tape";

const relay: RelayMeta = { hop: 2, ttl: 3, multi: false, keyOffer: false };
const header = (type: 1 | 2 | 3) => ({
  type: type as MessageType,
  messageId: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
  index: 0,
  hop: 2,
});
const enc = new TextEncoder();

describe("slipKindFor", () => {
  // [type, encrypted, opened, expected]
  const rows: [number, boolean, boolean, string][] = [
    [0, false, false, "heard"],
    [0, true, true, "locked"],
    [0, true, false, "locked-no-key"],
    [1, false, false, "location"],
    [1, true, true, "location"],
    [1, true, false, "locked-no-key"],
    [2, false, false, "safe"],
    [2, true, true, "safe"],
    [2, true, false, "locked-no-key"],
    [3, false, false, "sos"],
    [3, true, true, "sos"],
    [3, true, false, "locked-no-key"],
    [4, false, false, "key-offer"],
    [4, true, false, "key-offer"],
    [4, true, true, "key-offer"],
    [5, false, false, "unreadable"],
    [5, true, true, "unreadable"],
    [9, false, false, "unreadable"],
  ];
  for (const [type, encrypted, opened, want] of rows) {
    it(`type ${type} encrypted ${encrypted} opened ${opened} -> ${want}`, () => {
      expect(
        slipKindFor({ type: type as MessageType, encrypted }, opened),
      ).toBe(want);
    });
  }
});

describe("quickSlipFromBody", () => {
  it("SOS: text, bytes, hop, relay meta", () => {
    const body = enc.encode("water");
    const s = quickSlipFromBody(header(3), body, null, 10, relay);
    expect(s).toMatchObject({
      kind: "sos",
      text: "water",
      bytes: 5,
      hop: 2,
      at: 10,
      relay,
    });
    expect("group" in s).toBe(false);
  });

  it("SAFE with an empty Note and a group name", () => {
    const s = quickSlipFromBody(
      header(2),
      new Uint8Array(0),
      "Shelter 4",
      1,
      relay,
    );
    expect(s).toMatchObject({
      kind: "safe",
      text: "",
      bytes: 0,
      group: "Shelter 4",
    });
  });

  it("LOCATION: decoded place and Note", () => {
    const enc7 = encodeLocation({
      lat: 6.4612,
      lon: 3.4031,
      accuracyM: 12,
      note: enc.encode("blue gate"),
    });
    if (!enc7.ok) throw new Error("encode");
    const s = quickSlipFromBody(header(1), enc7.value, null, 1, relay);
    if (s.kind !== "location") throw new Error(`kind ${s.kind}`);
    expect(s.text).toBe("blue gate");
    expect(s.bytes).toBe(16);
    expect(s.place.lat).toBeCloseTo(6.4612, 4);
    expect(s.place.lon).toBeCloseTo(3.4031, 4);
    expect(s.place.accuracyM).toBe(12);
  });

  it("LOCATION body under 7 bytes: unreadable system slip with relay meta, no coordinates", () => {
    const s = quickSlipFromBody(header(1), new Uint8Array(6), null, 1, relay);
    expect(s).toMatchObject({ kind: "system", noticeKey: "unreadable", relay });
    expect("place" in s).toBe(false);
    expect("text" in s).toBe(false);
  });

  it("Note: control characters stripped, invalid UTF-8 still prints, length capped", () => {
    const s = quickSlipFromBody(
      header(2),
      new Uint8Array([0x61, 0x07, 0x1b, 0xff, 0x62, 0x7f]),
      null,
      1,
      relay,
    );
    if (s.kind !== "safe") throw new Error("kind");
    expect(s.text).toBe("a\uFFFDb");
    const long = quickSlipFromBody(
      header(3),
      enc.encode("x".repeat(3000)),
      null,
      1,
      relay,
    );
    if (long.kind !== "sos") throw new Error("kind");
    expect(long.text.length).toBe(1024);
  });
});
