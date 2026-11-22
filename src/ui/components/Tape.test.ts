import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import type { SlipRelayView } from "../model/relay-view";
import type { Slip as SlipModel } from "../model/tape";
import { Tape } from "./Tape";

const heard = (id: string, hop = 0): SlipModel => ({
  kind: "heard",
  id,
  at: 0,
  text: `msg ${id}`,
  bytes: 5,
  hop,
});

describe("Tape relay props", () => {
  it("renders no relay UI when the relay prop is omitted", () => {
    const html = renderToString(
      h(Tape, { slips: [heard("a")], expanded: false }),
    );
    expect(html).not.toContain("Pass it on");
    expect(html).not.toContain("Passed on");
  });

  it("asks the relay callback per slip and renders the action it returns", () => {
    const asked: string[] = [];
    const relay = (slip: SlipModel): SlipRelayView | undefined => {
      asked.push(slip.id);
      return slip.id === "a"
        ? { kind: "action", hop: 1, disabled: false }
        : undefined;
    };
    const html = renderToString(
      h(Tape, { slips: [heard("a"), heard("b")], expanded: false, relay }),
    );
    expect(asked.sort()).toEqual(["a", "b"]);
    expect(html.match(/Pass it on → hop 1/g)).toHaveLength(1);
  });

  it("renders a disabled action and a passed view", () => {
    const relay = (slip: SlipModel): SlipRelayView | undefined =>
      slip.id === "a"
        ? { kind: "action", hop: 1, disabled: true }
        : { kind: "passed" };
    const html = renderToString(
      h(Tape, { slips: [heard("a"), heard("b")], expanded: false, relay }),
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>/);
    expect(html).toContain("Passed on");
  });
});

describe("Tape group marks (crypto 10.8, 21.8)", () => {
  const OPEN = '<span class="slip-meta-item" data-tone="meta">Open</span>';
  const noKey: SlipModel = { kind: "locked-no-key", id: "n", at: 0, hop: 1 };
  const locked: SlipModel = {
    kind: "locked",
    id: "l",
    at: 0,
    text: "sealed hi",
    bytes: 9,
    hop: 0,
    group: "Shelter B",
  };

  it("passes groupHeld to every slip: the Open_Mark only on open Heard slips", () => {
    const slips = [heard("a"), locked, noKey];
    const held = renderToString(
      h(Tape, { slips, expanded: false, groupHeld: true }),
    );
    expect(held.split(OPEN)).toHaveLength(2);
    expect(held).toContain("Locked · Shelter B");
    expect(held).toContain('aria-label="Locked message"');
    for (const groupHeld of [false, undefined]) {
      const html = renderToString(
        h(Tape, { slips, expanded: false, groupHeld }),
      );
      expect(html).not.toContain(OPEN);
    }
  });

  it("shows the full no-key text only with the action from the relay callback", () => {
    const full = "You can still pass it on; only phones with the key";
    const act = renderToString(
      h(Tape, {
        slips: [noKey],
        expanded: false,
        relay: (): SlipRelayView => ({
          kind: "action",
          hop: 2,
          disabled: false,
        }),
      }),
    );
    expect(act).toContain(full);
    expect(act).toContain("Pass it on → hop 2");
    const none = renderToString(
      h(Tape, {
        slips: [noKey],
        expanded: false,
        relay: (): SlipRelayView => ({ kind: "none" }),
      }),
    );
    expect(none).not.toContain(full);
    expect(none).toContain(">Locked with a group key you don’t have.<");
  });
});
