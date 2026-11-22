import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import { ModeSwitch, type ModeSwitchProps } from "./ModeSwitch";

const css = readFileSync("src/ui/components/ModeSwitch.css", "utf8");
const m = copy.group.mode;

const render = (p: ModeSwitchProps) => renderToString(h(ModeSwitch, p));

/** The opening tag of the switch button. */
function buttonTag(html: string): string {
  const tag = html.match(/<button[^>]*>/)?.[0];
  if (!tag) throw new Error("no button");
  return tag;
}

interface ButtonVNode {
  type: string;
  props: Record<string, unknown> & { onClick: () => void };
}

/** The `<button>` vnode inside the row, for calling its handlers directly. */
function button(p: ModeSwitchProps): ButtonVNode {
  const row = ModeSwitch(p) as unknown as {
    props: { children: unknown[] };
  };
  const b = row.props.children[0] as ButtonVNode;
  expect(b.type).toBe("button");
  return b;
}

/** Body of the rule whose selector is exactly `sel`. */
function rule(sel: string): string {
  const esc = sel.replace(/[.:[\]="()-]/g, "\\$&");
  return css.match(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`))?.[1] ?? "";
}

const px = (block: string, prop: string) =>
  Number(block.match(new RegExp(`(?:^|\\s)${prop}:\\s*([\\d.]+)px`))?.[1]);

describe("ModeSwitch role and name (11.12, 16.5)", () => {
  it("is one native switch button with aria-checked and the visible label in its name", () => {
    for (const [locked, label] of [
      [true, "Locked"],
      [false, "Open"],
    ] as const) {
      const html = render({ locked });
      expect(html.match(/<button/g)).toHaveLength(1);
      const tag = buttonTag(html);
      expect(tag).toContain('type="button"');
      expect(tag).toContain('role="switch"');
      expect(tag).toContain(`aria-checked="${locked}"`);
      expect(tag).toContain(`aria-label="Send mode, ${label}"`);
      expect(html).toContain(`>${label}</span>`);
      expect(label).toBe(locked ? m.locked : m.open);
    }
  });

  it("has no description and no aria-disabled while enabled", () => {
    const html = render({ locked: true });
    expect(html).not.toContain("aria-describedby");
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toContain(m.failure);
  });
});

describe("ModeSwitch activation (11.12, 16.5)", () => {
  it("Enter and Space: a native button with no key handler, so the browser turns them into click", () => {
    const onChange = vi.fn();
    const b = button({ locked: true, onChange });
    expect(b.props.type).toBe("button");
    expect(b.props.tabIndex).toBeUndefined();
    expect(b.props.tabindex).toBeUndefined();
    expect(b.props.onKeyDown).toBeUndefined();
    expect(b.props.onKeyUp).toBeUndefined();
    expect(b.props.onKeyPress).toBeUndefined();
    b.props.onClick();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(false);
    const onOpen = vi.fn();
    button({ locked: false, onChange: onOpen }).props.onClick();
    expect(onOpen).toHaveBeenCalledWith(true);
    expect(() => button({ locked: false }).props.onClick()).not.toThrow();
  });

  it("while disabled or pending: stays focusable, keeps label and position, ignores activation", () => {
    for (const p of [
      { disabled: true, reason: "loading" },
      { disabled: true, reason: "busy" },
      { pending: true },
    ] as const) {
      const onChange = vi.fn();
      const b = button({ locked: true, onChange, ...p });
      expect(b.props.disabled).toBeUndefined();
      b.props.onClick();
      expect(onChange).not.toHaveBeenCalled();
      const html = render({ locked: true, ...p });
      const tag = buttonTag(html);
      expect(tag).toContain('aria-disabled="true"');
      expect(tag).toContain('aria-checked="true"');
      expect(tag).toContain('aria-label="Send mode, Locked"');
      expect(html).toContain('data-locked="true"');
    }
  });
});

describe("ModeSwitch descriptions (11.14, 14.14)", () => {
  it("exposes the disabled reason as the accessible description", () => {
    const cases = [
      [{ disabled: true, reason: "loading" }, m.reasonLoading],
      [{ disabled: true, reason: "busy" }, m.reasonBusy],
      [{ disabled: true }, m.reasonBusy],
      [{ pending: true }, m.reasonSaving],
      [{ pending: true, disabled: true, reason: "busy" }, m.reasonSaving],
    ] as const;
    for (const [p, text] of cases) {
      const html = render({ locked: false, ...p });
      expect(buttonTag(html)).toContain(
        'aria-describedby="mode-switch-reason"',
      );
      expect(html).toContain(`<span id="mode-switch-reason"`);
      expect(html).toContain(text);
    }
  });

  it("puts the failure text outside the button and links it", () => {
    const html = render({ locked: true, error: true });
    expect(buttonTag(html)).toContain('aria-describedby="mode-switch-failure"');
    const inside = html.slice(
      html.indexOf("<button"),
      html.indexOf("</button>"),
    );
    expect(inside).not.toContain(m.failure);
    const after = html.slice(html.indexOf("</button>"));
    expect(after).toMatch(
      new RegExp(`<p id="mode-switch-failure"[^>]*>${m.failure}</p>`),
    );
  });

  it("links both when the failure text shows while disabled", () => {
    const html = render({ locked: true, error: true, disabled: true });
    expect(buttonTag(html)).toContain(
      'aria-describedby="mode-switch-reason mode-switch-failure"',
    );
  });

  it("uses the id prefix for unique ids", () => {
    const html = render({ locked: true, error: true, id: "g1" });
    expect(html).toContain('aria-describedby="g1-failure"');
    expect(html).toContain('id="g1-failure"');
  });
});

describe("ModeSwitch CSS (Figma 318:18)", () => {
  it("makes the whole 44 px row the tap target", () => {
    expect(px(rule(".mode-switch"), "height")).toBe(44);
    const b = rule(".mode-switch-button");
    expect(px(b, "height")).toBe(44);
    expect(b).toMatch(/width: 100%/);
    expect(b).toMatch(/justify-content: space-between/);
    expect(b).toMatch(/padding: 0 4px/);
  });

  it("draws the 56 x 28 track and 24 px thumb from the shared switch tokens", () => {
    const track = rule(".mode-switch-track");
    expect(px(track, "width")).toBe(56);
    expect(px(track, "height")).toBe(28);
    expect(track).toMatch(/border-radius: var\(--radius-14\)/);
    expect(track).toMatch(/background: var\(--switch-track-fill\)/);
    expect(track).toMatch(/drop-shadow\(var\(--shadow-raised-3\)\)/);
    expect(rule(".mode-switch-track::after")).toMatch(
      /box-shadow: var\(--switch-track-inset\)/,
    );
    const thumb = rule(".mode-switch-thumb");
    expect(px(thumb, "width")).toBe(24);
    expect(px(thumb, "height")).toBe(24);
    expect(px(thumb, "left")).toBe(2);
    expect(thumb).toMatch(/background: var\(--switch-thumb-fill\)/);
    expect(thumb).toMatch(/box-shadow: var\(--switch-thumb-shadow-mode\)/);
    // Locked: left 30 = 2 + 28.
    expect(rule('.mode-switch[data-locked="true"] .mode-switch-thumb')).toMatch(
      /transform: translateX\(28px\)/,
    );
  });

  it("dims the disabled button to 0.55 and labels in Barlow Condensed Bold 14", () => {
    expect(rule('.mode-switch-button[aria-disabled="true"]')).toMatch(
      /opacity: 0\.55/,
    );
    const label = rule(".mode-switch-label");
    expect(label).toMatch(/font: 700 14px \/ normal var\(--font-silk\)/);
    expect(label).toMatch(/letter-spacing: 1\.96px/);
    expect(label).toMatch(/text-transform: uppercase/);
    expect(label).toMatch(/color: var\(--ink\)/);
  });

  it("springs the thumb and jumps under reduced motion", () => {
    expect(rule(".mode-switch-thumb")).toMatch(
      /transition: transform 340ms cubic-bezier\(0\.34, 1\.56, 0\.64, 1\)/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\s*{\s*\.mode-switch-thumb\s*{\s*transition: none/,
    );
  });

  it("hard-codes no colour and no red or phosphor token", () => {
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
    expect(css).not.toMatch(/--sos|--print-sos|--phosphor/);
  });
});
