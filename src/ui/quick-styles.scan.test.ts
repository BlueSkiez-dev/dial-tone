/**
 * Style scan for the quick-actions components (task 11.4): reads the CSS rules of the Stamp,
 * Old_Chip, SOS card, Finding hint and Cancel_Control and checks the Token rules and the
 * values of the design's "Resolved Figma nodes".
 *
 * **Validates: Requirements 5.12, 5.13, 8.14, 8.15, 17.6, 21.5, 23.2, 23.4, 23.5, 23.7, 23.10**
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (f: string) =>
  readFileSync(`src/ui/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const WELL = css("components/MessageWell.css");
const CARD = css("components/SosConfirm.css");
const STATUS = css("components/StatusWindow.css");
const KEYS = css("components/QuickKeys.css");
const DEVICE = css("styles/device.css");
const TOKENS = css("styles/tokens.css");

interface Rule {
  selectors: string[];
  decls: Map<string, string>;
  body: string;
}

function rules(source: string): Rule[] {
  const out: Rule[] = [];
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (m[1] ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const decls = new Map<string, string>();
    for (const d of (m[2] ?? "").split(";")) {
      const i = d.indexOf(":");
      if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
    out.push({ selectors, decls, body: m[2] ?? "" });
  }
  return out;
}

/** Rules whose selector list has an entry for which `match` is true. */
const where = (source: string, match: (sel: string) => boolean) =>
  rules(source).filter((r) => r.selectors.some(match));
/** All rules for one selector, merged in source order (later declarations win). */
const exact = (source: string, sel: string): Rule => {
  const hit = where(source, (s) => s === sel);
  expect(hit.length, `rule ${sel}`).toBeGreaterThan(0);
  const decls = new Map<string, string>();
  for (const r of hit) for (const [k, v] of r.decls) decls.set(k, v);
  return {
    selectors: [sel],
    decls,
    body: hit.map((r) => r.body).join(";"),
  };
};
const px = (v: string | undefined) => Number.parseFloat(v ?? "NaN");

const stampRules = where(WELL, (s) => /^\.(stamp|message-well-stamp)/.test(s));
const cardRules = where(CARD, () => true);
const findingRules = [
  ...where(STATUS, (s) => /finding/.test(s)),
  ...where(STATUS, (s) => /status-hint-notice|status-announce/.test(s)),
];
const quickRules = [
  ...stampRules,
  ...cardRules,
  ...findingRules,
  ...rules(KEYS),
];

describe("quick styles: Tokens", () => {
  it("finds the rules it scans", () => {
    expect(stampRules.length).toBeGreaterThan(8);
    expect(cardRules.length).toBeGreaterThan(6);
    expect(findingRules.length).toBeGreaterThanOrEqual(3);
  });

  it("uses --meter-warn only as a background, never as a color, in the Stamp rules", () => {
    let uses = 0;
    for (const r of stampRules) {
      for (const [prop, value] of r.decls) {
        if (!value.includes("--meter-warn")) continue;
        uses++;
        expect(prop, r.selectors.join(",")).toMatch(/^background(-color)?$/);
      }
    }
    expect(uses).toBeGreaterThan(0);
    // The Old_Chip is the one user, as a fill under --ink text.
    const chip = exact(WELL, ".stamp__old");
    expect(chip.decls.get("background")).toBe("var(--meter-warn)");
    expect(chip.decls.get("color")).toBe("var(--ink)");
  });

  it("keeps the Age_Text in --ink-2 in every rule that touches it, stale or not", () => {
    const age = where(WELL, (s) => s.includes("stamp__age"));
    expect(age.length).toBeGreaterThan(0);
    for (const r of age) {
      const color = r.decls.get("color");
      if (color !== undefined) expect(color).toBe("var(--ink-2)");
    }
    expect(exact(WELL, ".stamp__age").decls.get("color")).toBe("var(--ink-2)");
  });

  it("uses no --sos*, --print-sos or --phosphor Token in the Stamp, SOS card, Finding hint and Cancel rules", () => {
    for (const r of quickRules) {
      expect(r.body, r.selectors.join(",")).not.toMatch(
        /--(sos|sos-hi|sos-lo|sos-edge|print-sos|ink-on-sos|phosphor)\b/,
      );
    }
  });

  it("has no literal colour in those rules; the Stamp shadow comes from a Token", () => {
    for (const r of quickRules) {
      expect(r.body, r.selectors.join(",")).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(/,
      );
    }
    expect(exact(WELL, ".stamp").decls.get("box-shadow")).toBe(
      "var(--shadow-stamp)",
    );
    // The Figma shadow 0 1 1 rgba(0,0,0,.12) and the 1 px --plate-lo inside edge.
    const token = /--shadow-stamp:\s*([^;]*);/.exec(TOKENS)?.[1] ?? "";
    expect(token.replace(/\s+/g, "")).toBe(
      "inset0001pxvar(--plate-lo),01px1pxrgba(0,0,0,0.12)",
    );
  });

  it("styles the Stamp, SOS card and Send now key from Tokens", () => {
    expect(exact(WELL, ".stamp").decls.get("background")).toBe("var(--cap)");
    expect(exact(CARD, ".sos-card").decls.get("background")).toBe("var(--cap)");
    expect(exact(CARD, ".sos-card").decls.get("box-shadow")).toBe(
      "var(--shadow-slip)",
    );
    expect(exact(CARD, ".sos-card__send").decls.get("color")).toBe(
      "var(--ink-on-key)",
    );
    expect(exact(WELL, ".stamp__clear").decls.get("color")).toBe(
      "var(--ink-2)",
    );
  });
});

describe("quick styles: Resolved Figma node values", () => {
  it("Stamp is 28 px high with a 4 px radius, and the Old_Chip radius is 3", () => {
    const stamp = exact(WELL, ".stamp");
    expect(px(stamp.decls.get("block-size"))).toBe(28);
    expect(stamp.decls.get("border-radius")).toBe("var(--radius-4)");
    expect(exact(WELL, ".stamp__old").decls.get("border-radius")).toBe(
      "var(--radius-3)",
    );
    expect(TOKENS).toMatch(/--radius-4:\s*4px/);
    expect(TOKENS).toMatch(/--radius-3:\s*3px/);
  });

  it("Stamp icon is 16 px; label 12 px; age 10 px; chip 11 px bold uppercase", () => {
    const icon = exact(WELL, ".stamp__icon");
    expect(px(icon.decls.get("inline-size"))).toBe(16);
    expect(px(icon.decls.get("block-size"))).toBe(16);
    expect(exact(WELL, ".stamp__label").decls.get("font")).toMatch(/^600 12px/);
    expect(exact(WELL, ".stamp__age").decls.get("font")).toMatch(/^400 10px/);
    const chip = exact(WELL, ".stamp__old");
    expect(chip.decls.get("font")).toMatch(/^700 11px/);
    expect(chip.decls.get("text-transform")).toBe("uppercase");
  });

  it("SOS card is 304 px wide with padding 12, gap 10, radius 8", () => {
    const card = exact(CARD, ".sos-card");
    expect(px(card.decls.get("inline-size"))).toBe(304);
    expect(px(card.decls.get("padding"))).toBe(12);
    expect(px(card.decls.get("gap"))).toBe(10);
    expect(card.decls.get("border-radius")).toBe("var(--radius-8)");
    expect(TOKENS).toMatch(/--radius-8:\s*8px/);
  });

  it("Send now key is 280 x 48 in Barlow SemiBold 16, uppercase, tracking 1.6", () => {
    const send = exact(CARD, ".sos-card__send");
    expect(px(send.decls.get("block-size"))).toBe(48);
    // 304 - 2 x 12 padding = 280: full width of the content box, capped at 280.
    expect(px(send.decls.get("max-inline-size"))).toBe(280);
    expect(send.decls.get("inline-size")).toBe("100%");
    expect(send.decls.get("font")).toMatch(/^600 16px/);
    expect(px(send.decls.get("letter-spacing"))).toBe(1.6);
    expect(send.decls.get("text-transform")).toBe("uppercase");
  });

  it("SOS card text: notice SemiBold 12 --ink, honesty and tip Regular 12 --ink-2", () => {
    const notice = exact(CARD, ".sos-card__notice");
    expect(notice.decls.get("font")).toMatch(/^600 12px/);
    expect(notice.decls.get("color")).toBe("var(--ink)");
    const text = exact(CARD, ".sos-card__text");
    expect(text.decls.get("font")).toMatch(/^400 12px/);
    expect(text.decls.get("color")).toBe("var(--ink-2)");
  });

  it("Finding hint holds 44 px of height inside the glass, in --ink-on-glass", () => {
    const readout = exact(STATUS, '.status-readout[data-finding="true"]');
    expect(px(readout.decls.get("min-block-size"))).toBeGreaterThanOrEqual(44);
    expect(exact(STATUS, ".status-hint").decls.get("color")).toBe(
      "var(--ink-on-glass)",
    );
  });

  it("Cancel_Control: at least 44 x 44 px, 12 px SemiBold, uppercase, tracking 1.2, underlined, --ink-on-glass-strong", () => {
    const c = exact(STATUS, ".finding__cancel");
    expect(px(c.decls.get("min-inline-size"))).toBeGreaterThanOrEqual(44);
    expect(px(c.decls.get("min-block-size"))).toBeGreaterThanOrEqual(44);
    expect(c.decls.get("font")).toMatch(/^600 12px/);
    expect(px(c.decls.get("letter-spacing"))).toBe(1.2);
    expect(c.decls.get("text-transform")).toBe("uppercase");
    expect(c.decls.get("text-decoration")).toBe("underline");
    expect(c.decls.get("color")).toBe("var(--ink-on-glass-strong)");
    expect(exact(STATUS, ".finding__cancel:focus-visible").body).toMatch(
      /outline:/,
    );
  });
});

describe("quick styles: hit areas and layout", () => {
  it("the Stamp clear control is a 28 px frame with a 44 px overlay that does not grow the Stamp", () => {
    const clear = exact(WELL, ".stamp__clear");
    expect(px(clear.decls.get("inline-size"))).toBe(28);
    expect(px(clear.decls.get("block-size"))).toBe(28);
    expect(clear.decls.get("position")).toBe("relative");
    const after = exact(WELL, ".stamp__clear::after");
    const inset = px(after.decls.get("inset"));
    expect(inset).toBeLessThan(0);
    expect(28 + 2 * -inset).toBeGreaterThanOrEqual(44);
    expect(after.decls.get("position")).toBe("absolute");
    expect(exact(WELL, ".stamp__clear:focus-visible").body).toMatch(/outline/);
  });

  it("the quick keys keep a 40 px look and a 44 px hit area", () => {
    expect(px(exact(KEYS, ".quick-key").decls.get("height"))).toBe(40);
    const after = exact(KEYS, ".quick-key::after");
    expect(px(after.decls.get("min-width"))).toBeGreaterThanOrEqual(44);
    expect(px(after.decls.get("min-height"))).toBeGreaterThanOrEqual(44);
  });

  it("the SOS button is 78 px, above the 44 px minimum", () => {
    const sos = css("components/SosButton.css");
    expect(px(exact(sos, ".sos-button").decls.get("width"))).toBe(78);
    expect(px(exact(sos, ".sos-wrap").decls.get("height"))).toBe(95);
  });

  it("the Reserved_Slots have the Figma sizes: quick keys fluid x 40, SOS 78 x 95", () => {
    const keys = exact(DEVICE, ".slot-quick-keys");
    expect(keys.decls.get("width")).toBe("100%");
    expect(px(keys.decls.get("height"))).toBe(40);
    const sos = exact(DEVICE, ".slot-sos");
    expect(px(sos.decls.get("width"))).toBe(78);
    expect(px(sos.decls.get("height"))).toBe(95);
    // The two Reserved_Slot contents fill their slots exactly.
    expect(exact(KEYS, ".quick-keys").decls.get("width")).toBe("100%");
    expect(px(exact(KEYS, ".quick-keys").decls.get("height"))).toBe(40);
  });

  it("the SOS card floats above the SOS slot: absolute, anchored by the slot, never reflowing", () => {
    expect(exact(DEVICE, ".slot-sos").decls.get("position")).toBe("relative");
    const card = exact(CARD, ".sos-card");
    expect(card.decls.get("position")).toBe("absolute");
    expect(card.decls.get("inset-block-end")).toBe("100%");
    expect(card.decls.get("inset-inline-end")).toBe("0");
    expect(Number(card.decls.get("z-index"))).toBeGreaterThan(0);
  });

  it("nothing in the quick rules can overflow a 390 px page", () => {
    // The card is 304 px, capped by its container; every other width is a percentage.
    expect(exact(CARD, ".sos-card").decls.get("max-inline-size")).toBe("100%");
    expect(exact(CARD, ".sos-card").decls.get("box-sizing")).toBe("border-box");
    for (const r of quickRules) {
      for (const prop of ["width", "inline-size", "min-width"]) {
        const v = r.decls.get(prop);
        if (v?.endsWith("px")) {
          expect(px(v), `${r.selectors.join(",")} ${prop}`).toBeLessThanOrEqual(
            304,
          );
        }
      }
    }
  });

  it("drops easing under reduced motion and keeps the countdown", () => {
    expect(CARD).toMatch(/prefers-reduced-motion: reduce/);
    expect(CARD).toMatch(/steps\(5, end\)/);
  });
});
