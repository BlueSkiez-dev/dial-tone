import { describe, expect, it } from "vitest";
import { frameOverhead, TAG_LEN } from "../../protocol/index";
import { draftView } from "./draft";

describe("draftView", () => {
  it("treats 70 é characters (140 bytes) as too long", () => {
    const v = draftView("é".repeat(70));
    expect(v.bytes).toBe(140);
    expect(v.status).toBe("too-long");
    expect(v.wireLength).toBeNull();
    expect(v.meter.segments.every((s) => s === "over")).toBe(true);
  });

  it("accepts exactly 128 ASCII bytes", () => {
    const v = draftView("a".repeat(128));
    expect(v.limit).toBe(128);
    expect(v.status).toBe("ok");
    expect(v.wireLength).toBe(128 + frameOverhead(1));
    expect(v.meter.lit).toBe(24);
  });

  it("is empty for an empty string", () => {
    const v = draftView("");
    expect(v.status).toBe("empty");
    expect(v.wireLength).toBeNull();
  });
});

describe("draftView with a Send_Mode", () => {
  it("defaults to open", () => {
    expect(draftView("a".repeat(41))).toEqual(
      draftView("a".repeat(41), "open"),
    );
  });

  it("asks for 53 bytes Open and 69 bytes Locked for a 41-byte draft", () => {
    const text = "a".repeat(41);
    const open = draftView(text, "open");
    const locked = draftView(text, "locked");
    expect(open.limit).toBe(128);
    expect(locked.limit).toBe(112);
    expect(open.wireLength).toBe(41 + frameOverhead(1));
    expect(locked.wireLength).toBe(41 + frameOverhead(1) + TAG_LEN);
    expect(open.wireLength).toBe(53);
    expect(locked.wireLength).toBe(69);
    expect(locked.meter.lit).toBe(9);
    expect(open.meter.lit).toBe(8);
  });

  it("counts UTF-8 bytes when Locked: 56 é fit, 57 é do not", () => {
    const fits = draftView("é".repeat(56), "locked");
    expect(fits.bytes).toBe(112);
    expect(fits.status).toBe("ok");
    expect(fits.wireLength).toBe(112 + frameOverhead(1) + TAG_LEN);
    const over = draftView("é".repeat(57), "locked");
    expect(over.bytes).toBe(114);
    expect(over.status).toBe("too-long");
    expect(over.wireLength).toBeNull();
    expect(over.meter.segments.every((s) => s === "over")).toBe(true);
  });

  it("a 113-byte draft is over Locked, within Open, text unchanged", () => {
    const text = "a".repeat(113);
    const locked = draftView(text, "locked");
    const open = draftView(text, "open");
    expect(locked.status).toBe("too-long");
    expect(open.status).toBe("ok");
    expect(locked.text).toBe(text);
    expect(open.text).toBe(text);
  });
});
