import { describe, expect, it } from "vitest";
import {
  NO_OFFER,
  type OfferBytes,
  type OfferState,
  reduceOffers,
  sameGroup,
} from "./offers";

const enc = new TextEncoder();

function group(keyByte: number, name: string): OfferBytes {
  return { key: new Uint8Array(16).fill(keyByte), nameBytes: enc.encode(name) };
}

function pendingOf(o: OfferBytes): OfferState {
  return {
    pending: { key: o.key.slice(), nameBytes: o.nameBytes.slice() },
    ignoredNote: false,
  };
}

describe("sameGroup", () => {
  it("is true only when every key byte and every name byte match (7.7)", () => {
    const a = group(1, "Shelter");
    expect(sameGroup(a, group(1, "Shelter"))).toBe(true);
    const oneKeyByte = group(1, "Shelter");
    oneKeyByte.key[15] = 2;
    expect(sameGroup(a, oneKeyByte)).toBe(false);
    expect(sameGroup(a, group(1, "shelter"))).toBe(false); // no case folding
    expect(sameGroup(a, group(1, "Shelter "))).toBe(false);
  });

  it("does not normalise Unicode: NFC and NFD names differ (7.7)", () => {
    expect(sameGroup(group(1, "Caf\u00e9"), group(1, "Cafe\u0301"))).toBe(
      false,
    );
  });
});

describe("reduceOffers heard", () => {
  it("rule 1: a repeat of the Pending_Offer changes nothing and prints no slip (7.1)", () => {
    const s = pendingOf(group(1, "A"));
    const r = reduceOffers(s, {
      type: "heard",
      offer: group(1, "A"),
      active: null,
    });
    expect(r.slip).toBe("none");
    expect(r.state).toBe(s);
  });

  it("rule 2: the Active_Group's own offer prints key-offer-same and changes nothing (7.4)", () => {
    const s = pendingOf(group(1, "A"));
    const r = reduceOffers(s, {
      type: "heard",
      offer: group(2, "B"),
      active: group(2, "B"),
    });
    expect(r.slip).toBe("key-offer-same");
    expect(r.state).toBe(s);
    expect(r.state.ignoredNote).toBe(false);

    const none = reduceOffers(NO_OFFER, {
      type: "heard",
      offer: group(2, "B"),
      active: group(2, "B"),
    });
    expect(none.slip).toBe("key-offer-same");
    expect(none.state.pending).toBeNull();
  });

  it("rule 3: a different offer while one is pending keeps the first and sets the note (7.2, 7.3)", () => {
    const first = group(1, "A");
    const s = pendingOf(first);
    const r = reduceOffers(s, {
      type: "heard",
      offer: group(3, "C"),
      active: group(2, "B"),
    });
    expect(r.slip).toBe("key-offer");
    expect(r.state.ignoredNote).toBe(true);
    expect(r.state.pending).not.toBeNull();
    expect(sameGroup(r.state.pending ?? group(0, ""), first)).toBe(true);
  });

  it("rule 4: a new offer with none pending becomes the Pending_Offer (5.1)", () => {
    const offer = group(4, "D");
    const r = reduceOffers(NO_OFFER, {
      type: "heard",
      offer,
      active: group(2, "B"),
    });
    expect(r.slip).toBe("key-offer");
    expect(r.state.ignoredNote).toBe(false);
    const pending = r.state.pending;
    expect(pending).not.toBeNull();
    if (pending === null) return;
    expect(sameGroup(pending, offer)).toBe(true);
    // Stored as copies, and the input is not mutated (7.3).
    expect(pending.key).not.toBe(offer.key);
    offer.key[0] = 99;
    expect(pending.key[0]).toBe(4);
  });

  it("same key with a different name is a different Group (7.7)", () => {
    const r = reduceOffers(NO_OFFER, {
      type: "heard",
      offer: group(2, "Other"),
      active: group(2, "B"),
    });
    expect(r.slip).toBe("key-offer");
    expect(r.state.pending).not.toBeNull();
  });
});

describe("reduceOffers events", () => {
  const noted: OfferState = { ...pendingOf(group(1, "A")), ignoredNote: true };

  it("ignore clears the offer and the note, no slip", () => {
    expect(reduceOffers(noted, { type: "ignore" })).toEqual({
      state: NO_OFFER,
      slip: "none",
    });
  });

  it("join-done clears the offer and the note, no slip", () => {
    expect(reduceOffers(noted, { type: "join-done" })).toEqual({
      state: NO_OFFER,
      slip: "none",
    });
  });

  it("power-off drops the offer (5.8)", () => {
    expect(reduceOffers(noted, { type: "power-off" })).toEqual({
      state: NO_OFFER,
      slip: "none",
    });
  });

  it("sheet-closed forgets discarded offers, so a discarded Group can be offered again (7.8)", () => {
    const after = reduceOffers(NO_OFFER, { type: "sheet-closed" });
    expect(after.slip).toBe("none");
    // The full close path: ignore then sheet-closed; the discarded Group C is new again.
    const closed = reduceOffers(reduceOffers(noted, { type: "ignore" }).state, {
      type: "sheet-closed",
    });
    const again = reduceOffers(closed.state, {
      type: "heard",
      offer: group(3, "C"),
      active: null,
    });
    expect(again.slip).toBe("key-offer");
    expect(again.state.ignoredNote).toBe(false);
    expect(sameGroup(again.state.pending ?? group(0, ""), group(3, "C"))).toBe(
      true,
    );
  });

  it("sheet-closed clears only the note and keeps a pending offer", () => {
    const r = reduceOffers(noted, { type: "sheet-closed" });
    expect(r.state.ignoredNote).toBe(false);
    expect(r.state.pending).toBe(noted.pending);
  });

  it("a waiting offer survives another sheet closing (5.3)", () => {
    const waiting = pendingOf(group(1, "A"));
    expect(reduceOffers(waiting, { type: "sheet-closed" }).state).toBe(waiting);
  });
});
