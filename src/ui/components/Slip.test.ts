import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { relayView } from "../model/relay-view";
import type { GallerySlip, Slip as SlipModel } from "../model/tape";
import { GhostText, ghostFrame } from "./GhostText";
import { Slip } from "./Slip";
import { PassOn, SlipButton } from "./slip-parts";
import { Tape } from "./Tape";

const read = (f: string) => readFileSync(`src/ui/components/${f}`, "utf8");

const sent = (id: string, text = "hello"): SlipModel => ({
  kind: "sent",
  id,
  at: 0,
  text,
  bytes: 5,
  mode: "room",
  airtimeMs: 1000,
});
const heard = (id: string, text = "hi"): SlipModel => ({
  kind: "heard",
  id,
  at: 0,
  text,
  bytes: 2,
  hop: 1,
});

const locked = (id: string, text = "Water at 5", hop = 1): SlipModel => ({
  kind: "locked",
  id,
  at: 0,
  text,
  bytes: 10,
  hop,
  group: "Shelter B",
});
const noKey = (id: string, hop = 1): SlipModel => ({
  kind: "locked-no-key",
  id,
  at: 0,
  hop,
});
const ACTION = { kind: "action", hop: 2, disabled: false } as const;
const FULL_NO_KEY =
  "Locked with a group key you don’t have. You can still pass it on; only phones with the key can read it.";
const SHORT_NO_KEY = ">Locked with a group key you don’t have.<";

describe("Locked slips, Lock_Mark and Open_Mark (crypto 7.8)", () => {
  it("Locked slip: the text, the hop text and the Lock_Mark with the group, no Open_Mark (10.2, 10.8)", () => {
    const html = renderToString(
      h(Slip, { slip: locked("l", "Road <9>", 2), groupHeld: true }),
    );
    expect(html).toContain('data-kind="locked"');
    expect(html).toContain("Road &lt;9>");
    expect(html).toContain("via 2 hops");
    expect(html).toContain(">Locked · Shelter B<");
    expect(html).toContain('data-bytes="10"');
    expect(html).not.toContain(">Open<");
    expect(html).not.toContain("aria-label=");
  });

  it("Locked slip: the relay line of a Heard_Slip (21.1)", () => {
    const act = renderToString(h(Slip, { slip: locked("l"), relay: ACTION }));
    expect(act).toContain("Pass it on → hop 2");
    const end = renderToString(
      h(Slip, {
        slip: locked("l"),
        relay: { kind: "reason", key: "no-hops" },
      }),
    );
    expect(end).toContain("End of the line. This message has no hops left");
    expect(end).not.toContain("<button");
    const passed = renderToString(
      h(Slip, { slip: locked("l"), relay: { kind: "passed" } }),
    );
    expect(passed).toContain("Passed on");
  });

  it("Locked no key: the name, the Locked meta, bars, no Lock_Mark group and no Open_Mark (10.3, 10.4)", () => {
    const html = renderToString(
      h(Slip, { slip: noKey("n", 3), groupHeld: true }),
    );
    expect(html).toMatch(
      /<article class="slip" data-kind="locked-no-key" aria-label="Locked message"/,
    );
    expect(html).toContain(
      '<span class="slip-meta-item" data-tone="hop">Locked<',
    );
    expect(html).toContain("via 3 hops");
    expect(html).toContain('class="slip-redacted" aria-hidden="true"');
    expect(html).not.toContain("Locked ·");
    expect(html).not.toContain(">Open<");
    expect(html).not.toContain("data-bytes");
    expect(html).not.toContain('class="slip-text"');
  });

  it("Locked no key: the full Figma text if and only if the action shows (21.8)", () => {
    const act = renderToString(h(Slip, { slip: noKey("n"), relay: ACTION }));
    expect(act).toContain(FULL_NO_KEY);
    expect(act).toContain("Pass it on → hop 2");
    const off = renderToString(
      h(Slip, {
        slip: noKey("n"),
        relay: { kind: "action", hop: 2, disabled: true },
      }),
    );
    expect(off).toContain(FULL_NO_KEY);
    const others = [
      undefined,
      { kind: "none" },
      { kind: "passed" },
      { kind: "reason", key: "no-hops" },
      { kind: "reason", key: "hop-limit" },
      { kind: "reason", key: "multi" },
    ] as const;
    for (const relay of others) {
      const html = renderToString(h(Slip, { slip: noKey("n"), relay }));
      expect(html).toContain(SHORT_NO_KEY);
      expect(html).not.toContain("You can still pass it on");
      expect(html).not.toContain("Pass it on →");
    }
    const reason = renderToString(
      h(Slip, { slip: noKey("n"), relay: { kind: "reason", key: "no-hops" } }),
    );
    expect(reason).toContain("End of the line. This message has no hops left");
  });

  it("Sent slip: the Lock_Mark only when sealed (8.13, 8.17)", () => {
    const sealed: SlipModel = {
      kind: "sent",
      id: "s",
      at: 0,
      text: "hello",
      bytes: 5,
      mode: "room",
      airtimeMs: 1000,
      group: "Shelter B",
    };
    const html = renderToString(h(Slip, { slip: sealed, groupHeld: true }));
    expect(html).toContain(">Locked · Shelter B<");
    expect(html).not.toContain(">Open<");
    const open = renderToString(h(Slip, { slip: sent("o"), groupHeld: true }));
    expect(open).not.toContain("Locked");
    expect(open).not.toContain(">Open<");
  });

  it("Heard slip: the Open_Mark if and only if a group is held (10.8, 16.8)", () => {
    const withGroup = renderToString(
      h(Slip, { slip: heard("h"), groupHeld: true }),
    );
    expect(withGroup).toContain(
      '<span class="slip-meta-item" data-tone="meta">Open</span>',
    );
    for (const groupHeld of [false, undefined]) {
      expect(
        renderToString(h(Slip, { slip: heard("h"), groupHeld })),
      ).not.toContain(">Open<");
    }
    const system = renderToString(
      h(Slip, {
        slip: { kind: "system", id: "s", at: 0, noticeKey: "joined" },
        groupHeld: true,
      }),
    );
    expect(system).not.toContain(">Open<");
  });

  it("key-offer System slip: its reason line, never an action or Passed on (relay 4.14, 4.17)", () => {
    const slip: SlipModel = {
      kind: "system",
      id: "k",
      at: 0,
      noticeKey: "key-offer",
    };
    const reason = renderToString(
      h(Slip, { slip, relay: { kind: "reason", key: "key-offer" } }),
    );
    expect(reason).toContain(
      "Group keys can’t be passed on. Join in the same room.",
    );
    for (const relay of [ACTION, { kind: "passed" } as const]) {
      const html = renderToString(h(Slip, { slip, relay }));
      expect(html).not.toContain("<button");
      expect(html).not.toContain("Passed on");
      expect(html).not.toContain("You can still pass it on");
    }
    // Other System slips keep no relay line.
    const mic = renderToString(
      h(Slip, {
        slip: { kind: "system", id: "m", at: 0, noticeKey: "mic-again" },
        relay: { kind: "reason", key: "key-offer" },
      }),
    );
    expect(mic).not.toContain("Group keys can’t be passed on");
  });

  it("uses no --phosphor and no red in the slip files (10.9)", () => {
    for (const f of ["Slip.tsx", "Slip.css", "slip-parts.tsx", "Tape.tsx"]) {
      expect(read(f)).not.toMatch(/--phosphor|--sos|--print-sos/);
    }
  });
});

describe("Slip", () => {
  it("escapes markup in text and uses no innerHTML", () => {
    const evil = "<script>alert(1)</script> & more";
    for (const slip of [sent("a", evil), heard("b", evil)]) {
      const html = renderToString(h(Slip, { slip }));
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script>");
      expect(html).toContain("&amp; more");
    }
    for (const f of ["Slip.tsx", "GhostText.tsx", "Tape.tsx", "SosSlip.tsx"]) {
      expect(read(f)).not.toMatch(/innerHTML|dangerouslySetInnerHTML/);
    }
  });

  it("renders all ten types", () => {
    const q = { at: 0, text: "t", bytes: 1, hop: 2 };
    const relayed: GallerySlip = { kind: "relayed", id: "r", at: 0, hop: 2 };
    const slips: (SlipModel | GallerySlip)[] = [
      sent("1"),
      heard("2"),
      relayed,
      { kind: "sos", id: "sos", ...q },
      { kind: "system", id: "3", at: 0, noticeKey: "unsupported" },
      { kind: "update-ready", id: "4", at: 0 },
      locked("5"),
      noKey("6"),
      {
        kind: "location",
        id: "loc",
        ...q,
        place: { lat: 1, lon: 2, accuracyM: 3 },
      },
      { kind: "safe", id: "safe", ...q },
    ];
    const kinds = slips.map((slip) => {
      const html = renderToString(h(Slip, { slip }));
      return html.match(/data-kind="([\w-]+)"/)?.[1];
    });
    expect(new Set(kinds).size).toBe(10);
  });

  it("shows Pass it on on a Heard slip only for an action view", () => {
    const slip = heard("1");
    expect(renderToString(h(Slip, { slip }))).not.toContain("Pass it on");
    expect(
      renderToString(
        h(Slip, { slip, relay: { kind: "action", hop: 2, disabled: false } }),
      ),
    ).toContain("Pass it on → hop 2");
  });

  it("shows the via text in place of Hop n", () => {
    const at = (hop: number) =>
      renderToString(h(Slip, { slip: { ...heard("v"), hop } }));
    expect(at(0)).not.toMatch(/via|Hop/i);
    expect(at(1)).toContain("via 1 hop<");
    expect(at(3)).toContain("via 3 hops");
    expect(at(3)).not.toContain("Hop 3");
  });

  it("shows Passed on and no button for a passed view", () => {
    const html = renderToString(
      h(Slip, { slip: heard("p"), relay: { kind: "passed" } }),
    );
    expect(html).toContain("Passed on");
    expect(html).not.toContain("<button");
  });

  it("shows the reason line for each reason and no button", () => {
    const lines = {
      "no-hops": "End of the line. This message has no hops left",
      "hop-limit": "End of the line. This message has gone as far",
      multi: "Long messages can’t be passed on yet.",
      "key-offer": "Group keys can’t be passed on.",
    } as const;
    for (const [key, line] of Object.entries(lines)) {
      const html = renderToString(
        h(Slip, {
          slip: heard("r"),
          relay: { kind: "reason", key: key as keyof typeof lines },
        }),
      );
      expect(html).toContain(line);
      expect(html).not.toContain("<button");
    }
  });

  it("renders the action with its hop, enabled or disabled", () => {
    const on = renderToString(
      h(Slip, {
        slip: heard("a"),
        relay: { kind: "action", hop: 2, disabled: false },
      }),
    );
    expect(on).toContain("Pass it on → hop 2");
    expect(on).not.toMatch(/<button[^>]*disabled/);
    const off = renderToString(
      h(Slip, {
        slip: heard("a"),
        relay: { kind: "action", hop: 2, disabled: true },
      }),
    );
    expect(off).toContain("Pass it on → hop 2");
    expect(off).toMatch(/<button[^>]*disabled/);
  });

  it("renders no relay part for a none view", () => {
    const html = renderToString(
      h(Slip, { slip: heard("n"), relay: { kind: "none" } }),
    );
    expect(html).not.toContain("Pass it on");
    expect(html).not.toContain("Passed on");
  });

  it("renders the unreadable System slip in both text forms", () => {
    const slip: SlipModel = {
      kind: "system",
      id: "u1",
      at: 0,
      noticeKey: "unreadable",
    };
    const act = renderToString(
      h(Slip, {
        slip,
        relay: { kind: "action", hop: 1, disabled: false },
      }),
    );
    expect(act).toContain("Can’t read this message. You can still pass it on.");
    expect(act).toContain("Pass it on → hop 1");
    const end = renderToString(
      h(Slip, { slip, relay: { kind: "reason", key: "multi" } }),
    );
    expect(end).toContain("Can’t read this message.");
    expect(end).not.toContain("You can still pass it on");
    expect(end).toContain("Long messages can’t be passed on yet.");
  });

  it("shows no button and no reason line after a reload (4.6)", () => {
    // A reloaded slip has no relay meta, no Held_Wire and no passedOn.
    const reasons = [
      "End of the line",
      "can’t be passed on",
      "after the app restarts",
      "Passed on",
    ];
    const reloadedHeard: SlipModel = heard("h");
    const reloadedNotice: SlipModel = {
      kind: "system",
      id: "u2",
      at: 0,
      noticeKey: "unreadable",
    };
    for (const slip of [reloadedHeard, reloadedNotice]) {
      const view = relayView(slip, { held: false, canSendNow: true });
      expect(view).toEqual({ kind: "none" });
      const html = renderToString(h(Slip, { slip, relay: view }));
      expect(html).not.toContain("<button");
      expect(html).not.toContain("slip-note");
      for (const r of reasons) expect(html).not.toContain(r);
    }
    const notice = renderToString(
      h(Slip, { slip: reloadedNotice, relay: { kind: "none" } }),
    );
    expect(notice).toContain(">Can’t read this message.<");
    expect(notice).not.toContain("You can still pass it on");
  });

  it("Update ready has Later and Restart now", () => {
    const html = renderToString(
      h(Slip, { slip: { kind: "update-ready", id: "u", at: 0 } }),
    );
    expect(html).toContain("Later");
    expect(html).toContain("Restart now");
  });

  it("draws the Update ready buttons filled, never as an outline alone (21.28)", () => {
    const html = renderToString(
      h(Slip, { slip: { kind: "update-ready", id: "u", at: 0 } }),
    );
    expect(html).toMatch(
      /class="slip-button slip-button-filled slip-button-later"[^>]*>Later</,
    );
    expect(html).toMatch(
      /class="slip-button slip-button-filled slip-button-restart"[^>]*>Restart now</,
    );
    // Pass it on keeps the Figma outline on white paper.
    const pass = renderToString(
      h(Slip, {
        slip: heard("p"),
        relay: { kind: "action", hop: 2, disabled: false },
      }),
    );
    expect(pass).toContain('class="slip-button"');
    expect(pass).not.toContain("slip-button-filled");
  });

  it("keeps red Tokens in the SOS slip files only", () => {
    const red = /--sos|--print-sos|--ink-on-sos/;
    expect(read("Slip.css")).not.toMatch(red);
    expect(read("Tape.css")).not.toMatch(red);
    expect(read("Slip.tsx")).not.toMatch(red);
    expect(read("SosSlip.css")).toMatch(/--print-sos/);
    const sos = renderToString(
      h(Slip, {
        slip: { kind: "sos", id: "s", at: 0, text: "help", bytes: 4, hop: 0 },
      }),
    );
    expect(sos).toContain("*** SOS ***");
  });

  it("uses no hex colour and drops printing under reduced motion", () => {
    const css = read("Slip.css") + read("Tape.css") + read("SosSlip.css");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*animation: none/);
  });
});

describe("Pass it on button (relay 4.9, 4.11)", () => {
  type ButtonVNode = {
    type: unknown;
    props: Record<string, unknown> & { onClick: () => void };
  };
  /** The rendered <button> vnode of PassOn, without a DOM. */
  const button = (hop: number, onTap?: () => void, disabled = false) => {
    const wrap = PassOn({ hop, onTap, disabled }) as unknown as {
      props: { children: { type: unknown; props: object } };
    };
    expect(wrap.props.children.type).toBe(SlipButton);
    return SlipButton(
      wrap.props.children.props as Parameters<typeof SlipButton>[0],
    ) as unknown as ButtonVNode;
  };

  it("has an accessible name that includes the next hop", () => {
    for (const hop of [1, 2, 9, 15]) {
      const html = renderToString(
        h(Slip, {
          slip: heard("a"),
          relay: { kind: "action", hop, disabled: false },
        }),
      );
      const name = html.match(/<button[^>]*aria-label="([^"]*)"/)?.[1];
      expect(name).toBe(`Pass it on, hop ${hop}`);
      // The disabled button keeps the same name (4.8).
      const off = renderToString(h(PassOn, { hop, disabled: true }));
      expect(off).toContain(`aria-label="Pass it on, hop ${hop}"`);
    }
  });

  it("uses the slip-button size class with a hit area of at least 44 by 44 px", () => {
    const html = renderToString(h(PassOn, { hop: 2 }));
    expect(html).toMatch(/<button[^>]*class="slip-button"/);
    const css = read("Slip.css");
    const rule = (sel: string) =>
      css.match(
        new RegExp(`\\n${sel.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`),
      )?.[1] ?? "";
    const px = (block: string, prop: string) =>
      Number(block.match(new RegExp(`(?:^|\\s)${prop}:\\s*([\\d.]+)px`))?.[1]);
    const base = rule(".slip-button");
    const after = rule(".slip-button::after");
    expect(after).toMatch(/position:\s*absolute/);
    expect(base).toMatch(/position:\s*relative/);
    // The overlay carries its own minimum, so the label length never matters (relay 4.9).
    expect(px(after, "min-width")).toBeGreaterThanOrEqual(44);
    expect(px(after, "min-height")).toBeGreaterThanOrEqual(44);
    // Centred on the button, not anchored to one edge.
    expect(after).toMatch(/top:\s*50%/);
    expect(after).toMatch(/left:\s*50%/);
    expect(after).toMatch(/transform:\s*translate\(-50%,\s*-50%\)/);
    expect(after).not.toMatch(/inset:/);
  });

  it("is a native button, so Enter and Space activate it through click", () => {
    const onTap = vi.fn();
    const b = button(2, onTap);
    expect(b.type).toBe("button");
    expect(b.props.type).toBe("button");
    // Nothing takes it out of the tab order or swallows Enter or Space.
    expect(b.props.tabIndex).toBeUndefined();
    expect(b.props.tabindex).toBeUndefined();
    expect(b.props.onKeyDown).toBeUndefined();
    expect(b.props.onKeyUp).toBeUndefined();
    expect(b.props.onKeyPress).toBeUndefined();
    expect(b.props.role).toBeUndefined();
    // The browser turns Enter and Space on a focused button into this click.
    b.props.onClick();
    expect(onTap).toHaveBeenCalledTimes(1);
    // A tap without a handler does not throw.
    expect(() => button(2).props.onClick()).not.toThrow();
  });

  it("renders the disabled button with the native attribute, so keys do nothing", () => {
    const b = button(3, vi.fn(), true);
    expect(b.props.disabled).toBe(true);
    expect(renderToString(h(PassOn, { hop: 3, disabled: true }))).toMatch(
      /<button[^>]*disabled[^>]*>Pass it on → hop 3</,
    );
  });

  it("renders reason, Passed on and unreadable text as text, never as HTML", async () => {
    const evil = (n: string) => `<img src=x onerror="${n}"><b>${n}</b>`;
    vi.resetModules();
    vi.doMock("../copy", async (importOriginal) => {
      const m = await importOriginal<typeof import("../copy")>();
      return {
        copy: {
          ...m.copy,
          slip: {
            ...m.copy.slip,
            notices: {
              ...m.copy.slip.notices,
              unreadable: {
                ...m.copy.slip.notices.unreadable,
                text: evil("u"),
              },
            },
          },
          relay: {
            ...m.copy.relay,
            passedOn: evil("p"),
            endNoHops: evil("r1"),
            endHopLimit: evil("r2"),
            endMulti: evil("r4"),
            endKeyOffer: evil("r5"),
            unreadable: {
              ...m.copy.relay.unreadable,
              textRelayable: evil("ur"),
            },
          },
        },
      };
    });
    try {
      const { Slip: S } = await import("./Slip");
      const unreadable: SlipModel = {
        kind: "system",
        id: "u",
        at: 0,
        noticeKey: "unreadable",
      };
      const keys = ["no-hops", "hop-limit", "multi", "key-offer"];
      const htmls = [
        renderToString(h(S, { slip: heard("x"), relay: { kind: "passed" } })),
        ...keys.map((key) =>
          renderToString(
            h(S, {
              slip: heard("x"),
              relay: { kind: "reason", key: key as "multi" },
            }),
          ),
        ),
        renderToString(
          h(S, { slip: unreadable, relay: { kind: "reason", key: "multi" } }),
        ),
        renderToString(
          h(S, {
            slip: unreadable,
            relay: { kind: "action", hop: 1, disabled: false },
          }),
        ),
      ];
      for (const html of htmls) {
        expect(html).not.toMatch(/<img|<b>/);
        expect(html).toContain("&lt;img src=x onerror=");
      }
      expect(htmls.join("")).toContain("&lt;b>r5&lt;/b>");
      expect(htmls.join("")).toContain("&lt;b>ur&lt;/b>");
    } finally {
      vi.doUnmock("../copy");
      vi.resetModules();
    }
  });
});

describe("GhostText", () => {
  it("renders final text when inactive", () => {
    expect(renderToString(h(GhostText, { text: "a<b" }))).toContain("a&lt;b");
  });

  it("resolves from static to the text", () => {
    const text = "Hello there";
    const start = ghostFrame(text, 0, 0);
    expect(start).not.toBe(text);
    expect(start[5]).toBe(" ");
    expect(ghostFrame(text, 1, 3)).toBe(text);
  });
});

describe("Tape", () => {
  it("shows the empty tape text from Figma when empty", () => {
    const html = renderToString(h(Tape, { slips: [], expanded: false }));
    expect(html).toContain(
      "No paper yet. Messages you send and hear print here, and anything you hear can be passed on to the next phone.",
    );
    expect(html).not.toContain("See more");
  });

  it("shows the latest 3 newest first with See more, and all with Show less", () => {
    const slips = [1, 2, 3, 4, 5].map((n) => sent(`s${n}`, `msg${n}`));
    const collapsed = renderToString(h(Tape, { slips, expanded: false }));
    expect(collapsed).toContain("See more");
    expect(collapsed).not.toContain("msg2");
    expect(collapsed.indexOf("msg5")).toBeLessThan(collapsed.indexOf("msg4"));
    const open = renderToString(h(Tape, { slips, expanded: true }));
    expect(open).toContain("Show less");
    expect(open).toContain("msg1");
  });

  it("shows no toggle for 3 or fewer slips", () => {
    const slips = [sent("a"), sent("b"), sent("c")];
    const html = renderToString(h(Tape, { slips, expanded: false }));
    expect(html).not.toContain("See more");
  });
});
