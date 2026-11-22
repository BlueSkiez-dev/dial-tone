import { readFileSync } from "node:fs";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import { type GroupView, INITIAL_GROUP_VIEW } from "../model/group-model";
import {
  GroupKeyBar,
  type GroupKeyBarProps,
  type GroupKeyBarSwitch,
  groupKeyBarProps,
} from "./GroupKeyBar";

const css = readFileSync("src/ui/components/GroupKeyBar.css", "utf8");
const render = (p: GroupKeyBarProps) => renderToString(GroupKeyBar(p));

const WORDS = ["yarrow", "lantern", "jade", "cirrus"] as const;
const SW: GroupKeyBarSwitch = { locked: true };

/** The `src` of the padlock image. */
function padlock(html: string): string | undefined {
  return /<img class="group-key-padlock" src="([^"]+)"/.exec(html)?.[1];
}

/** The opening tag of the mini key with the given label. */
function button(html: string, label: string): string | undefined {
  return new RegExp(`(<button[^>]*>)${label}</button>`).exec(html)?.[1];
}

/** Declarations of the first CSS rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m?.[1]) throw new Error(`no rule ${selector}`);
  return m[1];
}

describe("GroupKeyBar loading (Requirement 11.8)", () => {
  const html = render({ state: "loading" });

  it("is a busy group named 'Group key, loading'", () => {
    expect(html).toMatch(/^<div class="group-key-bar" data-state="loading"/);
    expect(html).toContain('role="group"');
    expect(html).toContain(`aria-label="${copy.group.bar.loading}"`);
    expect(html).toContain('aria-busy="true"');
  });

  it("draws the same open padlock asset as Open, at opacity 0.4", () => {
    const open = padlock(render({ state: "open" }));
    expect(open).toMatch(/art\/icon-padlock-open\.svg$/);
    expect(padlock(html)).toBe(open);
    expect(html).toContain('aria-hidden="true"');
    expect(
      rule('.group-key-bar[data-state="loading"] .group-key-padlock'),
    ).toMatch(/opacity:\s*0\.4;/);
  });

  it("disables 'Key' and describes it with the loading reason", () => {
    const key = button(html, copy.group.bar.key);
    expect(key).toBeDefined();
    expect(key).toMatch(/\sdisabled(\s|>|=)/);
    const id = /aria-describedby="([^"]+)"/.exec(key ?? "")?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(
      `<span id="${id}" class="group-key-reason">${copy.group.mode.reasonLoading}</span>`,
    );
    expect(rule(".group-key-button:disabled")).toMatch(/opacity:\s*0\.55;/);
  });

  it("shows two skeleton bars and no text, name, words or switch", () => {
    expect(html.match(/class="group-key-skeleton-bar"/g)).toHaveLength(2);
    for (const text of [
      copy.group.bar.openTitle,
      copy.group.bar.openStatus,
      copy.group.bar.share,
      "check-words",
      "mode-switch",
      "group-key-name",
    ]) {
      expect(html).not.toContain(text);
    }
    expect(rule(".group-key-skeleton-bar")).toMatch(
      /width: 96px;[\s\S]*height: 10px;[\s\S]*var\(--radius-2\)[\s\S]*var\(--glass-hi\)/,
    );
    expect(rule(".group-key-skeleton-bar + .group-key-skeleton-bar")).toMatch(
      /width: 140px;[\s\S]*height: 8px;/,
    );
    expect(rule(".group-key-skeleton")).toMatch(/gap: 4px;/);
  });
});

describe("GroupKeyBar open (Requirement 11.2)", () => {
  it("shows the open padlock, both texts and an enabled 'Key'", () => {
    const onKey = vi.fn();
    const html = render({ state: "open", onKey });
    expect(html).toContain(`aria-label="${copy.group.bar.group}"`);
    expect(html).not.toContain("aria-busy");
    expect(html).toContain(copy.group.bar.openTitle);
    expect(html).toContain(copy.group.bar.openStatus);
    expect(button(html, copy.group.bar.key)).not.toMatch(/disabled/);
    expect(button(html, copy.group.bar.share)).toBeUndefined();
    expect(html).not.toContain("check-words");
    expect(html).not.toContain("mode-switch");
  });
});

describe("GroupKeyBar locked with switch (Requirements 11.3, 11.10)", () => {
  const html = render({
    state: "locked",
    groupName: "Shelter Net",
    checkWords: WORDS,
    switch: SW,
  });

  it("shows the closed padlock, name, four words, Share and the switch at Locked", () => {
    expect(padlock(html)).toMatch(/art\/icon-padlock-closed\.svg$/);
    expect(html).toContain('data-switch="true"');
    expect(html).toContain('<span class="group-key-name">Shelter Net</span>');
    expect(html).toContain(`aria-label="${copy.group.bar.checkWords(WORDS)}"`);
    expect(html).not.toContain("check-word");
    expect(button(html, copy.group.bar.share)).toBeDefined();
    expect(html).toMatch(/role="switch" aria-checked="true"/);
  });

  it("prints the four words as one grey text line under the name (Figma 270:375)", () => {
    expect(copy.group.bar.wordsLine(WORDS)).toBe(
      `Locked \u00b7 ${WORDS.map((w) => w.toUpperCase()).join(" ")}`,
    );
    expect(html).toContain(`>${copy.group.bar.wordsLine(WORDS)}</span>`);
    expect(html.match(/class="group-key-words"/g)).toHaveLength(1);
    expect(rule(".group-key-words")).toMatch(
      /color: var\(--ink-on-glass\);[\s\S]*/,
    );
    const words = rule(".group-key-words");
    // Wraps at word boundaries; never clipped (Figma 318:30: 167 px wide, 15.525 line, 32 px box).
    expect(words).toMatch(/white-space: normal;/);
    expect(words).toMatch(/min-height: 32px;/);
    expect(words).toContain("font: var(--type-key-status)");
    expect(words).not.toMatch(
      /text-overflow|overflow:|white-space: nowrap|[^-]height:/,
    );
    expect(words).not.toContain("--phosphor");
  });

  it("shows no words line for fewer than four words", () => {
    const few = render({
      state: "locked",
      groupName: "Shelter Net",
      checkWords: WORDS.slice(0, 3),
      switch: SW,
    });
    expect(few).not.toContain("group-key-words");
    expect(few).not.toContain("Locked \u00b7");
  });

  it("shows neither the open texts nor 'Key'", () => {
    expect(html).not.toContain(copy.group.bar.openTitle);
    expect(html).not.toContain(copy.group.bar.openStatus);
    expect(button(html, copy.group.bar.key)).toBeUndefined();
  });

  it("keeps a 32-byte name whole in the DOM and the bar's accessible name", () => {
    const name = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
    const long = render({
      state: "locked",
      groupName: name,
      checkWords: WORDS,
      switch: SW,
    });
    expect(long).toContain(`aria-label="${copy.group.bar.groupNamed(name)}"`);
    expect(long).toContain(`>${name}</span>`);
    expect(rule(".group-key-name,\n.group-key-held-name")).toMatch(
      /overflow: hidden;[\s\S]*text-overflow: ellipsis;[\s\S]*white-space: nowrap;/,
    );
  });

  it("escapes the name", () => {
    const esc = render({
      state: "locked",
      groupName: "<b>x</b>",
      checkWords: WORDS,
      switch: SW,
    });
    expect(esc).not.toContain("<b>");
  });
});

describe("copy.group.bar.groupNamed (accessible name of Locked and Held-open)", () => {
  it("gives the same name as before, whole and untruncated", () => {
    expect(copy.group.bar.groupNamed("Shelter B")).toBe("Group key, Shelter B");
    const long = "x".repeat(32);
    expect(copy.group.bar.groupNamed(long)).toBe(`Group key, ${long}`);
    expect(copy.group.bar.groupNamed("Shelter B")).toBe(
      `${copy.group.bar.group}, Shelter B`,
    );
  });
});

describe("GroupKeyBar held open (Requirement 11.11)", () => {
  const html = render({
    state: "held-open",
    groupName: "Shelter Net",
    switch: { locked: false },
  });

  it("shows the open padlock, 'Open channel', the name, Share and the switch at Open", () => {
    expect(padlock(html)).toBe(padlock(render({ state: "open" })));
    expect(html).toContain(copy.group.bar.openTitle);
    expect(html).toContain(
      '<span class="group-key-held-name">Shelter Net</span>',
    );
    expect(html).toContain(
      `aria-label="${copy.group.bar.groupNamed("Shelter Net")}"`,
    );
    expect(button(html, copy.group.bar.share)).toBeDefined();
    expect(html).toMatch(/role="switch" aria-checked="false"/);
  });

  it("shows no check words, no status line and no 'Key'", () => {
    expect(html).not.toContain("check-words");
    expect(html).not.toContain(copy.group.bar.openStatus);
    expect(button(html, copy.group.bar.key)).toBeUndefined();
  });
});

describe("GroupKeyBar Gallery locked without switch", () => {
  it("has no switch row", () => {
    const html = render({
      state: "locked",
      groupName: "Shelter Net",
      checkWords: WORDS,
      showSwitch: false,
    });
    expect(html).toContain('data-switch="false"');
    expect(html).not.toContain("mode-switch");
    expect(html).toContain(copy.group.bar.wordsLine(WORDS));
    expect(html).not.toContain("check-word");
  });
});

describe("GroupKeyBar sizes (Requirement 11.1, design table)", () => {
  it("pins 54, 54, 118, 118 and 66.05 px, with a 66 px key row", () => {
    expect(
      rule(
        '.group-key-bar[data-state="open"],\n.group-key-bar[data-state="loading"]',
      ),
    ).toMatch(/height: 54px;/);
    expect(rule('.group-key-bar[data-switch="true"]')).toMatch(
      /height: 118px;/,
    );
    expect(
      rule('.group-key-bar[data-state="locked"][data-switch="false"]'),
    ).toMatch(/height: 66\.05px;/);
    expect(rule('.group-key-bar[data-switch="true"] .group-key-row')).toMatch(
      /height: 66px;/,
    );
    expect(rule(".group-key-bar")).toMatch(/gap: 8px;/);
    expect(rule(".group-key-row")).toMatch(/gap: 10px;/);
  });

  it("gives the mini keys a 44 x 44 minimum (Requirement 16.5)", () => {
    const r = rule(".group-key-button");
    expect(r).toMatch(/min-width: 44px;/);
    expect(r).toMatch(/min-height: 44px;/);
  });
});

describe("groupKeyBarProps", () => {
  const group = {
    name: "Shelter Net",
    checkWords: WORDS,
    locked: true,
    persisted: true,
  };
  const done: GroupView = { ...INITIAL_GROUP_VIEW, load: "done" };

  it("maps load pending to loading and no group to open", () => {
    expect(groupKeyBarProps(INITIAL_GROUP_VIEW).state).toBe("loading");
    const onKey = vi.fn();
    const open = groupKeyBarProps(done, { onKey });
    expect(open).toEqual({ state: "open", onKey });
  });

  it("maps a locked group to locked and an open one to held-open", () => {
    const onShare = vi.fn();
    const onModeChange = vi.fn();
    const locked = groupKeyBarProps(
      { ...done, group, switchPending: true, modeError: true, txBusy: true },
      { onShare, onModeChange },
    );
    expect(locked).toMatchObject({
      state: "locked",
      groupName: "Shelter Net",
      checkWords: WORDS,
      onShare,
      switch: { locked: true, pending: true, error: true, disabled: true },
    });
    if (locked.state !== "locked" || !("switch" in locked)) throw new Error();
    locked.switch.onChange?.(false);
    expect(onModeChange).toHaveBeenCalledWith(false);

    const held = groupKeyBarProps({
      ...done,
      group: { ...group, locked: false },
    });
    expect(held).toMatchObject({
      state: "held-open",
      groupName: "Shelter Net",
      switch: { locked: false, pending: false, error: false, disabled: false },
    });
    expect("checkWords" in held).toBe(false);
  });
});
