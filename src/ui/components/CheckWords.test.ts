import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { CheckWords } from "./CheckWords";

const css = readFileSync("src/ui/components/CheckWords.css", "utf8");
const render = (words: readonly string[] | null) =>
  renderToString(h(CheckWords, { words }));

describe("CheckWords", () => {
  it("renders four upper-case chips in order under one accessible name (2.9, 2.10)", () => {
    const html = render(["yarrow", "lantern", "jade", "cirrus"]);
    expect(html.match(/role="img"/g)).toHaveLength(1);
    expect(html).toContain(
      'aria-label="Check words: YARROW, LANTERN, JADE, CIRRUS"',
    );
    const chips = [
      ...html.matchAll(
        /<span class="check-word" aria-hidden="true">([^<]*)<\/span>/g,
      ),
    ].map((m) => m[1]);
    expect(chips).toEqual(["YARROW", "LANTERN", "JADE", "CIRRUS"]);
    // The chips expose no names of their own.
    expect(html.match(/aria-label=/g)).toHaveLength(1);
    expect(html.match(/role=/g)).toHaveLength(1);
  });

  it("keeps a repeated word as its own chip", () => {
    const html = render(["jade", "jade", "oak", "jade"]);
    expect(html).toContain('aria-label="Check words: JADE, JADE, OAK, JADE"');
    expect(html.match(/class="check-word"/g)).toHaveLength(4);
  });

  it("renders nothing for null or fewer than four words (2.13)", () => {
    expect(render(null)).toBe("");
    for (const n of [0, 1, 2, 3]) {
      expect(render(["yarrow", "lantern", "jade"].slice(0, n))).toBe("");
    }
  });

  it("draws phosphor on glass in the Check word style, with no literal colour", () => {
    expect(css).toMatch(/\.check-word\s*{[^}]*color: var\(--phosphor\)/);
    expect(css).toMatch(/\.check-word\s*{[^}]*background: var\(--glass\)/);
    expect(css).toMatch(/\.check-word\s*{[^}]*font: var\(--type-check-word\)/);
    expect(css).toMatch(/height: 26px/);
    expect(css).toMatch(/gap: 6px/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  });
});
