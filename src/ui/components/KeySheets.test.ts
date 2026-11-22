import { readFileSync } from "node:fs";
import { h, type VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import { type GroupView, INITIAL_GROUP_VIEW } from "../model/group-model";
import {
  KEY_SHEET_IDS,
  KeyCreateSheetView,
  KeyJoinSheet,
  KeyOfferSheet,
  KeyOpenSheet,
  KeyShareSheet,
  KeySheet,
  type KeySheetActions,
  type KeySheetContext,
  type KeySheetId,
} from "./KeySheets";
import { pressButton, type SheetProps } from "./Sheet";

const g = copy.group;
const s = g.sheet;
const css = readFileSync("src/ui/components/KeySheets.css", "utf8");
const sheetCss = readFileSync("src/ui/components/Sheet.css", "utf8");

const WORDS = ["abandon", "ability", "able", "about"] as const;
const NAME = "Shelter B";

const view = (over: Partial<GroupView> = {}): GroupView => ({
  ...INITIAL_GROUP_VIEW,
  load: "done",
  ...over,
});
const withGroup = (over: Partial<GroupView> = {}): GroupView =>
  view({
    group: { name: NAME, checkWords: WORDS, locked: true, persisted: true },
    ...over,
  });
const share = (over: Partial<GroupView["share"]>): GroupView["share"] => ({
  ...INITIAL_GROUP_VIEW.share,
  ...over,
});
const offer = (over: Partial<NonNullable<GroupView["offer"]>> = {}) =>
  view({
    offer: {
      name: NAME,
      checkWords: WORDS,
      ignoredNote: false,
      replacing: null,
      ...over,
    },
  });

const CTX: KeySheetContext = {
  power: true,
  micLive: true,
  channel: "room",
  inFlight: false,
  fault: false,
};

function actions(): KeySheetActions & Record<string, ReturnType<typeof vi.fn>> {
  return {
    show: vi.fn(),
    close: vi.fn(),
    create: vi.fn(),
    cancelCreate: vi.fn(),
    playScreech: vi.fn(),
    askLeave: vi.fn(),
    stayInGroup: vi.fn(),
    leave: vi.fn(),
    join: vi.fn(),
    ignoreOffer: vi.fn(),
    listen: vi.fn(),
  };
}

/** The props the content passes to the Sheet shell. */
function sheet(node: unknown): SheetProps {
  if (node === null) throw new Error("no sheet");
  return (node as VNode<SheetProps>).props;
}

/** Secondary tap, Escape and scrim: the three dismiss paths of the shell. */
function dismissPaths(p: SheetProps): (() => void)[] {
  return [() => pressButton(p.secondary, p.onClose), p.onClose, p.onClose];
}

function calls(a: ReturnType<typeof actions>): string[] {
  return Object.entries(a)
    .flatMap(([k, fn]) =>
      fn.mock.calls.map((args, i) => ({
        order: fn.mock.invocationCallOrder[i] ?? 0,
        text: `${k}(${args.map(String).join(",")})`,
      })),
    )
    .sort((x, y) => x.order - y.order)
    .map((c) => c.text);
}

/** The opening tag of the button with this label. */
function buttonTag(html: string, label: string): string {
  const re = new RegExp(`<button[^>]*>${label}</button>`);
  const m = html.match(re)?.[0];
  if (!m) throw new Error(`no button ${label}`);
  return m.slice(0, m.indexOf(">") + 1);
}

const render = (id: KeySheetId, v: GroupView, ctx = CTX) =>
  renderToString(h(KeySheet, { id, view: v, ctx, actions: actions() }));

describe("key-open (Figma 270:179)", () => {
  it("shows the two texts and the two buttons", () => {
    const html = render("key-open", view());
    expect(html).toContain('data-sheet="key-open"');
    expect(html).toContain(s.title.open);
    expect(html).toContain(`<strong>${s.openText1Lead}</strong>`);
    expect(html).toContain(s.openText1Rest);
    expect(html).toContain(s.openText2);
    expect(buttonTag(html, s.createGroup)).toContain("sheet-button-primary");
    expect(buttonTag(html, s.joinGroup)).toContain("sheet-button-secondary");
  });

  it("Create group and Join a group move to their Sheets; Escape and scrim close", () => {
    const a = actions();
    const p = sheet(KeyOpenSheet({ actions: a }));
    pressButton(p.primary);
    pressButton(p.secondary, p.onClose);
    expect(calls(a)).toEqual(["show(key-create)", "show(key-join)"]);
    p.onClose();
    expect(a.close).toHaveBeenCalledWith("key-open");
    expect(p.scrimCloses).toBe(true);
  });
});

describe("key-create (Figma 270:205, Requirements 1.1, 1.3, 1.7, 15.2, 15.7)", () => {
  const create = (name: string, v = view(), a = actions()) =>
    sheet(KeyCreateSheetView({ view: v, actions: a, name, onName: vi.fn() }));
  const html = (name: string, v = view()) =>
    renderToString(
      h(KeyCreateSheetView, {
        view: v,
        actions: actions(),
        name,
        onName: vi.fn(),
      }),
    );

  it("starts with an empty field, a disabled Create key and the empty reason", () => {
    const out = render("key-create", view());
    const input = out.match(/<input[^>]*>/)?.[0] ?? "";
    expect(input).toContain('type="text"');
    expect(input).not.toMatch(/value="[^"]/);
    expect(out).not.toContain("maxlength");
    const tag = buttonTag(out, s.createKey);
    expect(tag).toContain('aria-disabled="true"');
    expect(tag).toContain(`aria-describedby="${KEY_SHEET_IDS.createReason}"`);
    expect(out).toContain(`id="${KEY_SHEET_IDS.createReason}"`);
    expect(out).toContain(g.create.reasonEmpty);
    expect(out).toContain(`aria-label="${g.create.fieldLabel}"`);
    expect(create("").initialFocus).toBe("field");
  });

  it("counts bytes: 32 ASCII letters pass, 11 three-byte characters are too long", () => {
    const ok = html("a".repeat(32));
    expect(buttonTag(ok, s.createKey)).not.toContain("aria-disabled");
    for (const r of [
      g.create.reasonEmpty,
      g.create.reasonChar,
      g.create.reasonLong,
    ]) {
      expect(ok).not.toContain(r);
    }
    const long = html("€".repeat(11));
    expect(long).toContain(g.create.reasonLong);
    expect(buttonTag(long, s.createKey)).toContain('aria-disabled="true"');
  });

  it("shows exactly one reason, in the order empty, character, too long", () => {
    const cases: [string, string][] = [
      ["   ", g.create.reasonEmpty],
      ["a\u0007b", g.create.reasonChar],
      [`${"\u0001"}${"x".repeat(40)}`, g.create.reasonChar],
      ["x".repeat(33), g.create.reasonLong],
    ];
    const all = [
      g.create.reasonEmpty,
      g.create.reasonChar,
      g.create.reasonLong,
    ];
    for (const [name, reason] of cases) {
      const out = html(name);
      expect(all.filter((r) => out.includes(r))).toEqual([reason]);
    }
  });

  it("shows the two honesty texts in order in every state", () => {
    for (const v of [
      view(),
      withGroup({
        create: { busy: false, confirmReplace: true, error: false },
      }),
      view({ create: { busy: false, confirmReplace: false, error: true } }),
    ]) {
      const out = html("Shelter B", v);
      const i1 = out.indexOf(g.create.honesty1);
      const i2 = out.indexOf(g.create.honesty2);
      expect(i1).toBeGreaterThan(-1);
      expect(i2).toBeGreaterThan(i1);
      expect(out.slice(i1 + g.create.honesty1.length, i2)).toBe("</p><p>");
    }
  });

  it("Create key passes the typed name; disabled presses do nothing", () => {
    const a = actions();
    pressButton(create("  Shelter B ", view(), a).primary);
    expect(calls(a)).toEqual(["create(  Shelter B ,false)"]);
    const b = actions();
    pressButton(create("", view(), b).primary);
    pressButton(
      create(
        "Shelter B",
        view({ create: { busy: true, confirmReplace: false, error: false } }),
        b,
      ).primary,
    );
    expect(calls(b)).toEqual([]);
  });

  it("with a group, the replace notice names it and the button confirms the replace", () => {
    const v = withGroup({
      create: { busy: false, confirmReplace: true, error: false },
    });
    const out = html("Shelter C", v);
    expect(out).toContain(g.create.replace(NAME));
    const tag = buttonTag(out, g.create.replaceButton);
    expect(tag).toContain(KEY_SHEET_IDS.createReplace);
    const a = actions();
    pressButton(create("Shelter C", v, a).primary);
    expect(calls(a)).toEqual(["create(Shelter C,true)"]);
  });

  it("Back returns to key-open; Escape and scrim close; both cancel and create nothing", () => {
    const v = withGroup({
      create: { busy: false, confirmReplace: true, error: false },
    });
    const a = actions();
    const p = create("Shelter C", v, a);
    pressButton(p.secondary, p.onClose);
    expect(calls(a)).toEqual(["cancelCreate()", "show(key-open)"]);
    const b = actions();
    const q = create("Shelter C", v, b);
    q.onClose();
    expect(calls(b)).toEqual(["cancelCreate()", "close(key-create)"]);
    expect(q.scrimCloses).toBe(true);
  });

  it("shows the create failure", () => {
    const out = html(
      "Shelter B",
      view({ create: { busy: false, confirmReplace: false, error: true } }),
    );
    expect(out).toContain(g.create.failed);
    expect(buttonTag(out, s.createKey)).toContain(KEY_SHEET_IDS.createError);
  });
});

describe("key-share (Figma 270:244, Requirements 4.2, 4.5, 4.6, 13.1, 13.2, 13.6, 13.10, 15.1, 15.3)", () => {
  const shareSheet = (v: GroupView, ctx = CTX, a = actions()) =>
    sheet(KeyShareSheet({ view: v, ctx, actions: a }));

  it("shows the name, the words as glass chips, both honesty texts before Play, and the link", () => {
    const out = render("key-share", withGroup());
    expect(out).toContain(`<p class="key-sheet-group">${NAME}</p>`);
    expect(out).toMatch(
      /<div class="key-sheet-words"><span class="check-words" role="img" aria-label="Check words: ABANDON, ABILITY, ABLE, ABOUT">/,
    );
    const play = out.indexOf(`>${s.play}</button>`);
    expect(out.indexOf(g.share.earshot)).toBeGreaterThan(-1);
    expect(out.indexOf(g.share.earshot)).toBeLessThan(play);
    expect(out.indexOf(g.share.phone)).toBeLessThan(play);
    expect(buttonTag(out, s.done)).toContain("sheet-button-secondary");
    expect(buttonTag(out, s.play)).not.toContain("aria-disabled");
    expect(buttonTag(out, s.leaveLink)).toContain("key-sheet-link");
    expect(out.toLowerCase()).not.toContain("scan");
  });

  it("disables Play key screech with its label on Call, power off, in flight and fault", () => {
    const cases: [KeySheetContext, GroupView, string][] = [
      [{ ...CTX, channel: "call" }, withGroup(), g.share.callReason],
      [{ ...CTX, power: false }, withGroup(), g.join.reasonPower],
      [{ ...CTX, inFlight: true }, withGroup(), g.mode.reasonBusy],
      [CTX, withGroup({ txBusy: true }), g.mode.reasonBusy],
      [
        CTX,
        withGroup({ share: share({ screech: "playing" }) }),
        g.mode.reasonBusy,
      ],
      [{ ...CTX, fault: true }, withGroup(), copy.status.hints.fault],
    ];
    for (const [ctx, v, reason] of cases) {
      const out = render("key-share", v, ctx);
      const tag = buttonTag(out, s.play);
      expect(tag).toContain('aria-disabled="true"');
      expect(out).toContain(reason);
      const id = out.match(
        new RegExp(`<p id="([\\w-]+)"[^>]*>${reason}</p>`),
      )?.[1];
      expect(id && tag.includes(id)).toBe(true);
      // The honesty texts stay in every state (15.1, 15.3).
      expect(out).toContain(g.share.earshot);
      expect(out).toContain(g.share.phone);
      const a = actions();
      pressButton(shareSheet(v, ctx, a).primary);
      expect(a.playScreech).not.toHaveBeenCalled();
    }
    expect(render("key-share", withGroup())).not.toContain(g.share.callReason);
  });

  it("plays once per tap and shows the send error by its key", () => {
    const a = actions();
    pressButton(shareSheet(withGroup(), CTX, a).primary);
    expect(calls(a)).toEqual(["playScreech()"]);
    for (const [key, text] of [
      ["busy", g.share.sendError.busy],
      ["failed", g.share.sendError.failed],
    ] as const) {
      const out = render(
        "key-share",
        withGroup({ share: share({ screech: "error", screechError: key }) }),
      );
      expect(out).toContain(text);
      expect(buttonTag(out, s.play)).not.toContain("aria-disabled");
      expect(buttonTag(out, s.play)).toContain(KEY_SHEET_IDS.shareError);
    }
  });

  it("Done, Escape and scrim only close; the link asks to leave", () => {
    const a = actions();
    const p = shareSheet(withGroup(), CTX, a);
    for (const path of dismissPaths(p)) path();
    expect(calls(a)).toEqual(Array(3).fill("close(key-share)"));
    const b = actions();
    const link = (
      sheet(KeyShareSheet({ view: withGroup(), ctx: CTX, actions: b }))
        .footer as unknown as VNode<{
        onClick: () => void;
      }>
    ).props;
    link.onClick();
    expect(calls(b)).toEqual(["askLeave()"]);
  });

  it("the link shows in every power state and while sending", () => {
    for (const ctx of [
      CTX,
      { ...CTX, power: false },
      { ...CTX, inFlight: true },
    ]) {
      const tag = buttonTag(render("key-share", withGroup(), ctx), s.leaveLink);
      expect(tag).not.toContain("disabled");
    }
  });

  it("the Leave_Confirm asks with the name; Stay, Escape and scrim stay in the group", () => {
    const v = withGroup({ share: share({ leave: "confirm" }) });
    const out = render("key-share", v);
    expect(out).toContain(g.leave.ask(NAME));
    expect(buttonTag(out, s.stay)).toContain("sheet-button-secondary");
    expect(buttonTag(out, s.leave)).toContain(KEY_SHEET_IDS.leaveAsk);
    expect(out).not.toContain(s.leaveLink);
    expect(out).toContain(g.share.earshot);
    const a = actions();
    const p = shareSheet(v, CTX, a);
    expect(p.initialFocus).toBe("secondary");
    for (const path of dismissPaths(p)) path();
    expect(calls(a)).toEqual(
      Array(3).fill(["stayInGroup()", "close(key-share)"]).flat(),
    );
    const b = actions();
    pressButton(shareSheet(v, CTX, b).primary);
    expect(calls(b)).toEqual(["leave()"]);
  });

  it("disables Leave group while deleting and offers it again after a failure", () => {
    const a = actions();
    const deleting = withGroup({ share: share({ leave: "deleting" }) });
    expect(buttonTag(render("key-share", deleting), s.leave)).toContain(
      'aria-disabled="true"',
    );
    pressButton(shareSheet(deleting, CTX, a).primary);
    expect(a.leave).not.toHaveBeenCalled();
    const failed = withGroup({ share: share({ leave: "failed" }) });
    const out = render("key-share", failed);
    expect(out).toContain(g.leave.failed);
    const tag = buttonTag(out, s.leave);
    expect(tag).not.toContain("aria-disabled");
    expect(tag).toContain(KEY_SHEET_IDS.leaveFailed);
  });

  it("renders nothing without a group", () => {
    expect(render("key-share", view())).toBe("");
  });
});

describe("key-join (Figma 270:269, Requirements 6.6, 6.8, 6.9)", () => {
  it("names the key screech, has no scan code, and Listen for key listens once and closes", () => {
    const out = render("key-join", view());
    expect(out).toContain(g.join.body);
    expect(g.join.body).toContain("key screech");
    expect(out.toLowerCase()).not.toContain("scan");
    expect(buttonTag(out, s.listen)).not.toContain("aria-disabled");
    const a = actions();
    pressButton(sheet(KeyJoinSheet({ ctx: CTX, actions: a })).primary);
    expect(calls(a)).toEqual(["listen()", "close(key-join)"]);
  });

  it("disables Listen for key with the power or microphone reason", () => {
    for (const [ctx, reason] of [
      [{ ...CTX, power: false }, g.join.reasonPower],
      [{ ...CTX, power: false, micLive: false }, g.join.reasonPower],
      [{ ...CTX, micLive: false }, g.join.reasonMic],
    ] as const) {
      const out = render("key-join", view(), ctx);
      const tag = buttonTag(out, s.listen);
      expect(tag).toContain('aria-disabled="true"');
      expect(tag).toContain(`aria-describedby="${KEY_SHEET_IDS.joinReason}"`);
      expect(out).toContain(
        `<p id="${KEY_SHEET_IDS.joinReason}" class="key-sheet-reason">${reason}</p>`,
      );
      const a = actions();
      pressButton(sheet(KeyJoinSheet({ ctx, actions: a })).primary);
      expect(calls(a)).toEqual([]);
    }
  });

  it("Back returns to key-open without listening; Escape closes", () => {
    const a = actions();
    const p = sheet(KeyJoinSheet({ ctx: CTX, actions: a }));
    pressButton(p.secondary, p.onClose);
    p.onClose();
    expect(calls(a)).toEqual(["show(key-open)", "close(key-join)"]);
  });
});

describe("key-offer (Figma 270:302, Requirements 5.2, 5.11, 5.12, 6.3, 7.2, 7.5)", () => {
  const offerSheet = (v: GroupView, a = actions()) =>
    sheet(KeyOfferSheet({ view: v, actions: a }));

  it("shows the title, text, words, locked line and Ignore / Join group", () => {
    const out = render("key-offer", offer());
    expect(out).toContain(g.offer.title(NAME));
    expect(out).toContain(
      `${g.offer.textLead} <strong>${g.offer.textStrong}</strong> ${g.offer.textRest}`,
    );
    expect(out).toContain(
      'aria-label="Check words: ABANDON, ABILITY, ABLE, ABOUT"',
    );
    expect(out).toContain(g.offer.locked);
    expect(buttonTag(out, s.ignore)).toContain("sheet-button-secondary");
    expect(buttonTag(out, s.join)).not.toContain("aria-disabled");
    expect(out).not.toContain(g.offer.ignored);
    expect(out).not.toContain("Joining replaces");
  });

  it("starts the focus on Ignore", () => {
    const p = offerSheet(offer());
    expect(p.initialFocus).toBe("secondary");
    expect(p.secondary?.label).toBe(s.ignore);
  });

  it("disables Join group until the words are known", () => {
    const v = offer({ checkWords: null });
    const out = render("key-offer", v);
    expect(buttonTag(out, s.join)).toContain('aria-disabled="true"');
    expect(out).not.toContain("check-words");
    const a = actions();
    pressButton(offerSheet(v, a).primary);
    expect(a.join).not.toHaveBeenCalled();
    const b = actions();
    pressButton(offerSheet(offer(), b).primary);
    expect(calls(b)).toEqual(["join()"]);
  });

  it("Ignore, Escape and scrim all ignore the offer and close", () => {
    const a = actions();
    const p = offerSheet(offer(), a);
    expect(p.scrimCloses).toBe(true);
    for (const path of dismissPaths(p)) path();
    expect(calls(a)).toEqual(
      Array(3).fill(["ignoreOffer()", "close(key-offer)"]).flat(),
    );
  });

  it("shows the replace line and the ignored-offer note", () => {
    const out = render(
      "key-offer",
      offer({ replacing: "Shelter A", ignoredNote: true }),
    );
    expect(out).toContain(g.offer.replacing("Shelter A"));
    expect(out).toContain(g.offer.ignored);
  });

  it("renders the name as text, never as HTML", () => {
    const out = render("key-offer", offer({ name: '<img src=x onerror="a">' }));
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
  });

  it("renders nothing without an offer", () => {
    expect(render("key-offer", view())).toBe("");
  });
});

describe("no key bytes and tap targets (Requirements 5.5, 5.11, 16.5)", () => {
  it("puts no key-like value in any text or attribute", () => {
    const all = [
      render("key-open", view()),
      render("key-create", withGroup()),
      render("key-share", withGroup({ share: share({ leave: "failed" }) })),
      render("key-join", view()),
      render("key-offer", offer({ replacing: NAME })),
    ].join("");
    expect(all).not.toMatch(/\b[0-9a-f]{16,}\b/i); // hex
    expect(all).not.toMatch(/[A-Za-z0-9+/]{22,}={0,2}/); // base64
    expect(all).not.toMatch(/\d+(,\s*\d+){7,}/); // decimal list
    expect(all).not.toMatch(/data-key|key=/);
  });

  it("gives the link, field and buttons at least 44 px and dims disabled buttons", () => {
    const block = (sel: string, src = css) =>
      src.match(
        new RegExp(`\\n${sel.replace(/[.[\]="]/g, "\\$&")} \\{([^}]*)\\}`),
      )?.[1] ?? "";
    expect(block(".key-sheet-link")).toMatch(/min-width: 44px/);
    expect(block(".key-sheet-link")).toMatch(/min-height: 44px/);
    expect(block(".key-sheet-field")).toMatch(/min-height: 52px/);
    expect(block(".sheet-button", sheetCss)).toMatch(/min-height: 52px/);
    expect(block('.sheet-button[aria-disabled="true"]', sheetCss)).toMatch(
      /opacity: 0\.55/,
    );
  });

  it("draws no strip behind the words (Figma 270:285) and no red, phosphor or literal colour in its CSS", () => {
    expect(css).toMatch(/\.key-sheet-words \{[^}]*justify-content: center/);
    expect(css).not.toMatch(/\.key-sheet-words \{[^}]*background/);
    expect(css).not.toMatch(/--sos|--print-sos|--phosphor|--amber/);
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
  });
});
