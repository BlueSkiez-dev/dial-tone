import { describe, expect, it } from "vitest";
import { relayView } from "./relay-view";
import {
  pushSlip,
  SLIP_TEXT_MAX,
  type Slip,
  sanitizeText,
  visibleSlips,
} from "./tape";

describe("sanitizeText", () => {
  it("strips control characters", () => {
    expect(sanitizeText("a\u0000b\u001b[31mc\nd\te\u007ff\u0085g")).toBe(
      "ab[31mcdefg",
    );
  });

  it("keeps ordinary and multi-byte text", () => {
    expect(sanitizeText("héllo ✓ 😀")).toBe("héllo ✓ 😀");
  });

  it("caps at 1,024 characters", () => {
    expect(sanitizeText("a".repeat(5000))).toHaveLength(SLIP_TEXT_MAX);
    expect(Array.from(sanitizeText("😀".repeat(2000)))).toHaveLength(
      SLIP_TEXT_MAX,
    );
  });
});

describe("quick slip variants on the tape", () => {
  const place = { lat: 1, lon: 2, accuracyM: 3 };
  const slips: Slip[] = [
    { kind: "sos", id: "1", at: 1, text: "", bytes: 0, hop: 0 },
    { kind: "safe", id: "2", at: 2, text: "ok", bytes: 2, hop: 1, group: "G" },
    {
      kind: "location",
      id: "3",
      at: 3,
      text: "",
      bytes: 7,
      hop: 2,
      place,
      near: { kind: "here" },
    },
    {
      kind: "sent",
      id: "4",
      at: 4,
      text: "",
      bytes: 7,
      mode: "room",
      airtimeMs: 1800,
      quick: "location",
      place,
    },
  ];

  it("pushSlip and visibleSlips handle them like any slip", () => {
    const tape = slips.reduce<readonly Slip[]>(pushSlip, []);
    expect(visibleSlips(tape, false).slips.map((s) => s.id)).toEqual([
      "4",
      "3",
      "2",
    ]);
    expect(visibleSlips(tape, false).hidden).toBe(1);
    expect(visibleSlips(tape, true).slips).toHaveLength(4);
  });
});

describe("relayView for quick slips", () => {
  const relay = { hop: 1, ttl: 3, multi: false, keyOffer: false };
  const ctx = { held: true, canSendNow: true };
  const place = { lat: 1, lon: 2, accuracyM: 3 };
  const heardKinds: Slip[] = [
    { kind: "sos", id: "1", at: 1, text: "", bytes: 0, hop: 1, relay },
    { kind: "safe", id: "2", at: 1, text: "", bytes: 0, hop: 1, relay },
    {
      kind: "location",
      id: "3",
      at: 1,
      text: "",
      bytes: 7,
      hop: 1,
      place,
      relay,
    },
  ];

  it("a held quick slip offers Pass it on to hop N+1", () => {
    for (const s of heardKinds)
      expect(relayView(s, ctx)).toEqual({
        kind: "action",
        hop: 2,
        disabled: false,
      });
  });

  it("no hops left, passed on, and no relay meta", () => {
    for (const s of heardKinds as Extract<Slip, { relay?: unknown }>[]) {
      expect(
        relayView({ ...s, relay: { ...relay, ttl: 0 } } as Slip, ctx),
      ).toEqual({ kind: "reason", key: "no-hops" });
      expect(relayView({ ...s, passedOn: true } as Slip, ctx)).toEqual({
        kind: "passed",
      });
      const { relay: _r, ...bare } = s as Record<string, unknown>;
      expect(relayView(bare as unknown as Slip, ctx)).toEqual({ kind: "none" });
    }
  });

  it("a quick Sent slip is not relayable", () => {
    const sent: Slip = {
      kind: "sent",
      id: "s",
      at: 1,
      text: "",
      bytes: 0,
      mode: "room",
      airtimeMs: 1,
      quick: "sos",
    };
    expect(relayView(sent, ctx)).toEqual({ kind: "none" });
  });
});
