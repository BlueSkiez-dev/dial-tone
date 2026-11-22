import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GALLERY_NAMES, galleryFixture } from "../model/gallery";
import { GalleryPart } from "./GalleryPart";
import { Screen, type ScreenActions } from "./Screen";

// The names added by the crypto spec (design.md, section 9).
const NEW_NAMES = [
  "key-open",
  "key-create",
  "key-share",
  "key-join",
  "key-offer",
  "group-bar-open",
  "group-bar-loading",
  "group-bar-locked-switch",
  "group-bar-held-open",
  "group-bar-locked",
  "mode-switch-locked",
  "mode-switch-open",
  "mode-switch-locked-disabled",
  "mode-switch-open-disabled",
  "check-words",
  "locked-slip",
  "locked-no-key-slip",
  "group-screen-07",
  "group-screen-08",
  "group-screen-09",
  "group-screen-10",
  "group-screen-11",
  "group-screen-12",
  "group-screen-13",
] as const;

/** Every action is a recorder, so a render that calls one is seen. */
const calls: string[] = [];
const actions = new Proxy({} as ScreenActions, {
  get: (_t, key) => () => {
    calls.push(String(key));
    return false;
  },
});

function render(name: (typeof GALLERY_NAMES)[number]): string {
  const { state, now, extras } = galleryFixture(name);
  if (extras.part !== null) return renderToString(h(GalleryPart, { extras }));
  return renderToString(
    h(Screen, {
      state,
      now,
      actions,
      source: null,
      reducedMotion: true,
      extras,
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("Gallery names of the crypto spec", () => {
  it("resolve to a fixture, and every name is unique", () => {
    expect(new Set(GALLERY_NAMES).size).toBe(GALLERY_NAMES.length);
    for (const name of NEW_NAMES) {
      expect(GALLERY_NAMES).toContain(name);
      expect(galleryFixture(name).state).toBeDefined();
    }
  });

  it("render with no Key_Store, localStorage, key generation or send call", () => {
    const trap = (what: string) =>
      new Proxy(
        {},
        {
          get: () => {
            throw new Error(`${what} touched`);
          },
        },
      );
    vi.stubGlobal("localStorage", trap("localStorage"));
    vi.stubGlobal("sessionStorage", trap("sessionStorage"));
    vi.stubGlobal("indexedDB", trap("indexedDB"));
    const rng = vi.spyOn(globalThis.crypto, "getRandomValues");
    for (const name of NEW_NAMES) {
      const html = render(name);
      expect(html.length).toBeGreaterThan(0);
      if (galleryFixture(name).extras.part === null) {
        expect(html).toContain("faceplate");
      }
    }
    expect(rng).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
