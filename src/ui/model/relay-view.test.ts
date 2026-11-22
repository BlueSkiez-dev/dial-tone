import { describe, expect, it } from "vitest";
import { relayView } from "./relay-view";
import type { RelayMeta, Slip } from "./tape";

const meta = (over: Partial<RelayMeta> = {}): RelayMeta => ({
  hop: 0,
  ttl: 3,
  multi: false,
  keyOffer: false,
  ...over,
});
const held = { held: true, canSendNow: true };

const locked = (extra: Partial<Slip> = {}): Slip =>
  ({
    kind: "locked",
    id: "a:0",
    at: 1,
    text: "hi",
    bytes: 2,
    hop: 0,
    group: "SHELTER",
    ...extra,
  }) as Slip;

const lockedNoKey = (extra: Partial<Slip> = {}): Slip =>
  ({ kind: "locked-no-key", id: "a:0", at: 1, hop: 0, ...extra }) as Slip;

const notice = (noticeKey: string, extra: Partial<Slip> = {}): Slip =>
  ({ kind: "system", id: "s", at: 1, noticeKey, ...extra }) as Slip;

describe("relayView for locked slips (crypto 21.1, 21.8)", () => {
  for (const make of [locked, lockedNoKey]) {
    const kind = make().kind;
    it(`${kind}: offers the action at hop + 1 when held`, () => {
      expect(relayView(make({ relay: meta({ hop: 2 }) }), held)).toEqual({
        kind: "action",
        hop: 3,
        disabled: false,
      });
    });
    it(`${kind}: ttl 0 gives the no-hops reason`, () => {
      expect(relayView(make({ relay: meta({ ttl: 0 }) }), held)).toEqual({
        kind: "reason",
        key: "no-hops",
      });
    });
    it(`${kind}: passedOn gives Passed on`, () => {
      expect(relayView(make({ relay: meta(), passedOn: true }), held)).toEqual({
        kind: "passed",
      });
      expect(relayView(make({ passedOn: true }), held)).toEqual({
        kind: "passed",
      });
    });
    it(`${kind}: no meta after a reload gives none`, () => {
      expect(relayView(make(), held)).toEqual({ kind: "none" });
    });
  }
});

describe("relayView for the key-offer System slip (crypto 5.4, 21.3, 21.7)", () => {
  it("shows the key-offer reason while the meta is in memory", () => {
    expect(
      relayView(notice("key-offer", { relay: meta({ keyOffer: true }) }), {
        held: false,
        canSendNow: true,
      }),
    ).toEqual({ kind: "reason", key: "key-offer" });
  });

  it("never shows action or passed, even with a tampered passedOn and a held wire", () => {
    for (let hop = 0; hop <= 15; hop++) {
      for (let ttl = 0; ttl <= 15; ttl++) {
        for (const keyOffer of [true, false]) {
          const slip = notice("key-offer", {
            relay: meta({ hop, ttl, keyOffer }),
            passedOn: true,
          });
          expect(relayView(slip, held)).toEqual({
            kind: "reason",
            key: "key-offer",
          });
        }
      }
    }
  });

  it("gives none after a reload, also with a tampered passedOn", () => {
    expect(relayView(notice("key-offer", { passedOn: true }), held)).toEqual({
      kind: "none",
    });
  });
});

describe("relayView for other System slips", () => {
  it("other notices show nothing whatever passedOn and meta say", () => {
    for (const key of [
      "mic-again",
      "key-offer-same",
      "key-offer-bad",
      "joined",
    ]) {
      expect(
        relayView(notice(key, { relay: meta(), passedOn: true }), held),
      ).toEqual({ kind: "none" });
    }
  });

  it("the unreadable notice keeps its decision table", () => {
    expect(relayView(notice("unreadable", { relay: meta() }), held)).toEqual({
      kind: "action",
      hop: 1,
      disabled: false,
    });
    expect(relayView(notice("unreadable", { passedOn: true }), held)).toEqual({
      kind: "passed",
    });
  });
});
