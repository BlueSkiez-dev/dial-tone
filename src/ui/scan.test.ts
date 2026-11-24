/**
 * Source-scan enforcement for src/ui (Property 10) and the layering rules.
 * Reads files as text in Node, like src/audio/layering.test.ts.
 *
 * Feature: ui-shell, Property 10: Tokens and red
 * **Validates: Requirements 3.2, 3.3, 3.4, 2.3, 2.8, 20.1, 20.2, 20.5**
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { copy } from "./copy";

const uiDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
const srcDir = resolve(uiDir, "..");
const rootDir = resolve(srcDir, "..");
const protocolDir = join(srcDir, "protocol");
const audioDir = join(srcDir, "audio");

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'])\/\/.*$/gm, "$1");
}

function listFiles(dir: string, exts: string[]): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) found.push(full);
  }
  return found;
}

interface Source {
  /** Path relative to src/ui, forward slashes. */
  name: string;
  /** File name only. */
  base: string;
  path: string;
  code: string;
}

function load(dir: string, exts: string[], from: string): Source[] {
  return listFiles(dir, exts).map((path) => ({
    name: relative(from, path).split("\\").join("/"),
    base: path.split(/[\\/]/).pop() ?? path,
    path,
    code: stripComments(readFileSync(path, "utf8")),
  }));
}

const isTest = (s: Source) => /\.test\.ts$/.test(s.base);
const uiAll = load(uiDir, [".ts", ".tsx", ".css"], uiDir);
/** Production sources: no tests. */
const ui = uiAll.filter((s) => !isTest(s));
const uiCode = ui.filter((s) => !s.base.endsWith(".css"));
const modelCode = uiCode.filter((s) => s.name.startsWith("model/"));

function importSpecifiers(code: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      if (match[1] !== undefined) found.push(match[1]);
    }
  }
  return found;
}

/** Counts matches of a global regex. */
const count = (code: string, re: RegExp) => (code.match(re) ?? []).length;

/** Network facilities and HTML injection (ui-shell 20.5). */
const FORBIDDEN: [RegExp, string][] = [
  [/https?:\/\//, "remote URL"],
  [/@import\s+url\(\s*["']?https?/, "@import url(http"],
  [/\bfetch\s*\(/, "fetch("],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bWebSocket\b/, "WebSocket"],
  [/\bEventSource\b/, "EventSource"],
  [/\bsendBeacon\b/, "sendBeacon"],
  [/\binnerHTML\b/, "innerHTML"],
  [/\bdangerouslySetInnerHTML\b/, "dangerouslySetInnerHTML"],
];

/** Resolves a relative import to an existing .ts or .tsx file, or null. */
function resolveImport(fromPath: string, spec: string): string | null {
  const base = resolve(dirname(fromPath), spec);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
  ]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  return null;
}

/** The file and every file it reaches through relative imports. */
function importClosure(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const path = queue.pop();
    if (path === undefined || seen.has(path)) continue;
    seen.add(path);
    const code = stripComments(readFileSync(path, "utf8"));
    for (const spec of importSpecifiers(code)) {
      if (!spec.startsWith(".")) continue;
      const target = resolveImport(path, spec);
      if (target !== null) queue.push(target);
    }
  }
  return [...seen];
}

/**
 * Every string in a copy object; functions are called with 1 and 2. A function
 * that takes a word list (`copy.group.bar.checkWords`) is called with four words.
 */
function copyStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") {
    const fn = value as (n: unknown) => unknown;
    try {
      return [...copyStrings(fn(1)), ...copyStrings(fn(2))];
    } catch {
      return copyStrings(fn(["one", "two", "three", "four"]));
    }
  }
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap(copyStrings);
  }
  return [];
}

describe("src/ui source scan (Property 10)", () => {
  it("finds the expected files", () => {
    const names = ui.map((s) => s.name);
    expect(names).toContain("styles/tokens.css");
    expect(names).toContain("components/SosButton.css");
    expect(names).toContain("model/reducer.ts");
    expect(names).toContain("transport-seam.ts");
    expect(names.some((n) => n.endsWith(".test.ts"))).toBe(false);
  });

  describe("colour literals", () => {
    // Existing shadow and gradient recipes written as rgba() in component CSS.
    // The count per file is pinned so no new literal can slip in; new colours
    // go into tokens.css. Requirement 3.2 allows Token aliases, so shrinking
    // these numbers (by moving a recipe into tokens.css) is always fine.
    const RGBA_PINNED: Record<string, number> = {
      "components/GroupKeyBar.css": 1,
      "components/Sheet.css": 1,
      "components/Slip.css": 2,
      "styles/channel-switch.css": 3,
      "styles/device.css": 15,
      "styles/listen-latch.css": 5,
      "styles/transmit-key.css": 5,
    };

    it("has no hex colour except #040504 outside tokens.css", () => {
      for (const s of ui) {
        if (s.name === "styles/tokens.css") continue;
        const hexes = (s.code.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).filter(
          (h) => h.toLowerCase() !== "#040504",
        );
        expect(hexes, s.name).toEqual([]);
      }
    });

    it("has no rgb( or hsl( literal outside tokens.css", () => {
      for (const s of ui) {
        if (s.name === "styles/tokens.css") continue;
        expect(s.code, s.name).not.toMatch(/\b(rgb|hsl|hsla)\(/);
      }
    });

    it("keeps rgba( literals to the pinned per-file counts", () => {
      for (const s of ui) {
        if (s.name === "styles/tokens.css") continue;
        const n = count(s.code, /\brgba\(/g);
        expect(n, `${s.name} has ${n} rgba( literals`).toBeLessThanOrEqual(
          RGBA_PINNED[s.name] ?? 0,
        );
      }
    });
  });

  describe("red and phosphor", () => {
    const RED = /--(sos|sos-hi|sos-lo|sos-edge|print-sos|ink-on-sos)\b/;
    const RED_FILES = new Set([
      "styles/tokens.css",
      "components/SosButton.css",
      "components/SosButton.tsx",
      "components/SosSlip.css",
      "components/SosSlip.tsx",
    ]);
    // Glass only: the Status_Window readout, the Scope, the group key display
    // and check-word chips (CheckWords.css, crypto task 7.4). Sheet.css holds
    // the onboarding art, which is drawn on a glass panel (.sheet-art).
    const PHOSPHOR_FILES = new Set([
      "styles/tokens.css",
      "components/StatusWindow.css",
      "components/StatusWindow.tsx",
      "components/Scope.tsx",
      "components/scope-draw.ts",
      "styles/scope.css",
      "components/GroupKeyBar.css",
      "components/GroupKeyBar.tsx",
      "components/CheckWords.css",
      "components/Sheet.css",
    ]);

    it("references the red Tokens only in the SOS button, ring and slip files", () => {
      const users = ui.filter((s) => RED.test(s.code)).map((s) => s.name);
      expect(users.length).toBeGreaterThan(0);
      for (const name of users) {
        expect(RED_FILES.has(name), `${name} uses a red Token`).toBe(true);
      }
    });

    it("references --phosphor only inside glass files", () => {
      const users = ui
        .filter((s) => /--phosphor\b/.test(s.code))
        .map((s) => s.name);
      expect(users.length).toBeGreaterThan(0);
      for (const name of users) {
        expect(PHOSPHOR_FILES.has(name), `${name} uses --phosphor`).toBe(true);
      }
    });
  });

  describe("no network and no HTML injection", () => {
    it("has no remote URL, remote import or network API", () => {
      for (const s of ui) {
        for (const [re, label] of FORBIDDEN) {
          expect(re.test(s.code), `${s.name} contains ${label}`).toBe(false);
        }
      }
    });
  });

  describe("layering", () => {
    it("keeps src/ui/model free of DOM globals and preact", () => {
      expect(modelCode.length).toBeGreaterThan(5);
      for (const s of modelCode) {
        expect(s.code, s.name).not.toMatch(
          /\b(window|document|navigator|localStorage|HTMLElement)\b/,
        );
        for (const spec of importSpecifiers(s.code)) {
          expect(spec, `${s.name} imports ${spec}`).not.toMatch(/preact/);
        }
      }
    });

    it("imports src/protocol and src/audio only through their index", () => {
      for (const s of uiCode) {
        for (const spec of importSpecifiers(s.code)) {
          if (!spec.startsWith(".")) continue;
          const target = resolve(dirname(s.path), spec);
          for (const dir of [protocolDir, audioDir]) {
            if (
              target !== dir &&
              !target.startsWith(`${dir}\\`) &&
              !target.startsWith(`${dir}/`)
            ) {
              continue;
            }
            expect(
              target === dir || target === join(dir, "index"),
              `${s.name} imports ${spec}`,
            ).toBe(true);
          }
        }
      }
    });

    it("imports createAudioTransport only in transport-seam.ts", () => {
      for (const s of uiAll) {
        if (s.name === "transport-seam.ts") continue;
        // Tests may mention it; production files may not use it at all.
        if (isTest(s)) continue;
        expect(s.code, s.name).not.toMatch(/\bcreateAudioTransport\b/);
      }
      const seam = ui.find((s) => s.name === "transport-seam.ts");
      expect(seam?.code).toMatch(
        /import\s*\{\s*createAudioTransport\s*\}\s*from\s*["']\.\.\/audio["']/,
      );
    });

    it("has no import from src/ui in src/protocol or src/audio", () => {
      const lower = [
        ...load(protocolDir, [".ts"], srcDir),
        ...load(audioDir, [".ts"], srcDir),
      ];
      expect(lower.length).toBeGreaterThan(20);
      for (const s of lower) {
        for (const spec of importSpecifiers(s.code)) {
          if (!spec.startsWith(".")) continue;
          const target = resolve(dirname(s.path), spec);
          const inUi =
            target === uiDir ||
            target.startsWith(`${uiDir}\\`) ||
            target.startsWith(`${uiDir}/`);
          expect(inUi, `${s.name} imports ${spec}`).toBe(false);
        }
      }
    });
  });

  describe("relay files (relay spec 5.5, 7.4, 8.2)", () => {
    const relayEntry = join(protocolDir, "relay.ts");

    it("has no network facility in the relay files or what relay.ts imports", () => {
      const closure = importClosure(relayEntry);
      expect(closure).toContain(relayEntry);
      expect(closure.length).toBeGreaterThan(1);
      for (const path of closure) {
        // 8.3: the Relay imports only from src/protocol.
        expect(
          path.startsWith(`${protocolDir}\\`) ||
            path.startsWith(`${protocolDir}/`),
          `relay.ts reaches ${path}`,
        ).toBe(true);
        for (const spec of importSpecifiers(
          stripComments(readFileSync(path, "utf8")),
        )) {
          expect(spec, `${path} imports ${spec}`).toMatch(/^\./);
        }
      }
      const files = [
        ...closure,
        join(uiDir, "model", "relay-view.ts"),
        join(uiDir, "model", "receive.ts"),
        join(uiDir, "controller.ts"),
      ];
      for (const path of files) {
        expect(existsSync(path), path).toBe(true);
        const code = stripComments(readFileSync(path, "utf8"));
        const name = relative(srcDir, path).split("\\").join("/");
        for (const [re, label] of FORBIDDEN) {
          expect(re.test(code), `${name} contains ${label}`).toBe(false);
        }
      }
    });

    it("hard-codes no relay string outside copy.ts", () => {
      const relayCopy = [
        ...copyStrings(copy.relay),
        ...copyStrings(copy.slip.notices.unreadable),
        ...copyStrings(copy.slip.notices["relay-failed"]),
      ];
      expect(relayCopy).toContain("Passed on");
      const fragments: RegExp[] = [
        /pass(ed)? it on/i,
        /passed on/i,
        /end of the line/i,
        /hops? left/i,
        /\bvia \d|\bvia \$\{/,
        /can[’']t (read|be passed)/i,
        /cannot read this/i,
        /could not pass on/i,
      ];
      for (const s of uiCode) {
        if (s.name === "copy.ts") continue;
        for (const text of relayCopy) {
          expect(s.code.includes(text), `${s.name} hard-codes "${text}"`).toBe(
            false,
          );
        }
        for (const re of fragments) {
          expect(s.code, s.name).not.toMatch(re);
        }
      }
    });

    it("names no radio, walkie-talkie or internet call in relay copy", () => {
      const all = copyStrings(copy);
      const relayCopy = [
        ...copyStrings(copy.relay),
        ...copyStrings(copy.slip.notices.unreadable),
        ...copyStrings(copy.slip.notices["relay-failed"]),
        ...all.filter((t) => /pass(ed)? (it )?on|\bhops?\b|relay/i.test(t)),
      ];
      expect(relayCopy.length).toBeGreaterThan(10);
      for (const text of relayCopy) {
        expect(text).not.toMatch(/\bradio|walkie|internet[\s-]*calls?/i);
      }
    });
  });

  describe("limits come from plaintextCapacity", () => {
    it("has no 134 anywhere in src/ui sources", () => {
      for (const s of ui) {
        expect(s.code, s.name).not.toMatch(/(?<![\d.])134(?![\d.]|px)/);
      }
    });

    it("has no numeric limit of 128 or 140 in production code", () => {
      // transport-conformance.ts is test support (the shared contract suite).
      for (const s of uiCode) {
        if (s.base === "transport-conformance.ts") continue;
        expect(s.code, s.name).not.toMatch(/(?<![\d.])(128|140)(?![\d.])/);
      }
    });
  });

  describe("manifest colour and fonts", () => {
    it("pins the manifest colour constant to the --bg Token", () => {
      const config = readFileSync(join(rootDir, "vite.config.ts"), "utf8");
      const tokens = readFileSync(join(uiDir, "styles", "tokens.css"), "utf8");
      const constant = /BG_TOKEN_VALUE\s*=\s*"(#[0-9a-fA-F]{6})"/.exec(config);
      const bg = /^\s*--bg:\s*(#[0-9a-fA-F]{6})\s*;/m.exec(tokens);
      expect(constant?.[1]).toBeDefined();
      expect(constant?.[1]?.toLowerCase()).toBe(bg?.[1]?.toLowerCase());
      expect(config).toMatch(/theme_color:\s*BG_TOKEN_VALUE/);
      expect(config).toMatch(/background_color:\s*BG_TOKEN_VALUE/);
    });

    it("has every listed woff2 file and a license file per family", () => {
      const css = readFileSync(join(uiDir, "styles", "fonts.css"), "utf8");
      const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(
        (m) => m[1] ?? "",
      );
      // Barlow 600, 700; Plex Sans 400, 500, 600; Plex Mono 400, 500, 600, 700.
      expect(urls.length).toBe(9);
      for (const url of urls) {
        expect(url, url).toMatch(/\.woff2$/);
        expect(url, url).not.toMatch(/^[a-z]+:|^\/\//i);
        const file = resolve(uiDir, "styles", url);
        expect(existsSync(file), `${url} exists`).toBe(true);
      }
      for (const family of [
        "barlow-condensed",
        "ibm-plex-sans",
        "ibm-plex-mono",
      ]) {
        expect(
          existsSync(join(uiDir, "fonts", `${family}-OFL.txt`)),
          family,
        ).toBe(true);
      }
    });

    it("names no remote font in any CSS file", () => {
      for (const s of ui.filter((f) => f.base.endsWith(".css"))) {
        expect(s.code, s.name).not.toMatch(/https?:\/\/|\/\/fonts\./);
        expect(s.code, s.name).not.toMatch(/fonts\.(googleapis|gstatic)/);
      }
    });
  });
});

/**
 * Crypto spec source scans (task 7.3).
 *
 * Comment policy, per rule:
 * - Honesty strings (15.9) are checked against comment-stripped code, because the
 *   requirement is about literals. Whitespace is collapsed so JSX text split over
 *   lines still matches.
 * - Network references (19.8) and `indexedDB` (19.9) are checked against the raw
 *   file text, comments included: 19.8 says "anywhere in the file, comments
 *   included", and 19.9 says "contains the identifier". Reword a comment rather
 *   than add an exception.
 *
 * **Validates: Requirements 15.5, 15.6, 15.9, 19.8, 19.9** (crypto spec)
 */
describe("crypto source scan (crypto 15.9, 19.8, 19.9)", () => {
  const raw = (path: string) => readFileSync(path, "utf8");
  const squash = (text: string) => text.replace(/\s+/g, " ");

  /** Verbatim from Requirements 15.1, 15.3 and 15.7. */
  const HONESTY: [string, string][] = [
    [
      "15.1",
      "Anyone who hears the key screech can join this group, including from a recording. Play it only where everyone who can hear it should be in the group.",
    ],
    ["15.3", "Anyone who can open this phone can read the group key."],
    [
      "15.7",
      "Locked messages hide what you write. People nearby can still hear that a message was sent.",
    ],
  ];

  /** The Group_Key_Copy: `copy.group`, the slip marks and the KEY_OFFER reason. */
  const groupCopy = [
    ...copyStrings(copy.group),
    ...copyStrings(copy.slip.lockedLabel),
    copy.slip.lockedNoKey,
    copy.slip.lockedNoKeyShort,
    copy.slip.lockedMeta,
    copy.slip.openMark,
    copy.slip.lockedName,
    copy.relay.endKeyOffer,
  ];

  /** Requirement 15.5 words and 15.6 phrases, compared case-insensitively. */
  const BANNED = [
    "military",
    "bank-grade",
    "unbreakable",
    "unhackable",
    "100%",
    "completely secure",
    "radio",
    "walkie",
    "internet call",
    "in the background",
    "always listening",
    "keeps listening",
    "while closed",
    "while the app is closed",
    "while the screen is off",
  ];

  /**
   * Requirement 19.8. `fetch` is matched as an identifier, not as a quoted word, so
   * the Word_List entry "fetch" is data; `x["fetch"]` is still caught.
   */
  const NETWORK: [RegExp, string][] = [
    [/https?:\/\//i, "http:// or https:// text"],
    [/(?<!["'`])\bfetch\b(?!["'`])|\[\s*["'`]fetch["'`]\s*\]/, "fetch"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\bEventSource\b/, "EventSource"],
    [/\bsendBeacon\b/, "sendBeacon"],
  ];

  /** Group files that exist now; a missing one means a rename the scan must follow. */
  const FIXED_GROUP_FILES = [
    join(protocolDir, "group-cipher.ts"),
    join(protocolDir, "check-words.ts"),
    join(protocolDir, "key-offer.ts"),
    join(protocolDir, "word-list.ts"),
    join(uiDir, "key-store.ts"),
    join(uiDir, "controller.ts"),
    join(uiDir, "model", "group-model.ts"),
    join(uiDir, "model", "key-store-port.ts"),
    join(uiDir, "model", "fake-key-store.ts"),
    join(uiDir, "model", "offers.ts"),
    join(uiDir, "model", "send-sealed.ts"),
  ];
  /** Crypto components (tasks 7.4 to 7.8), picked up by name once they exist. */
  const GROUP_COMPONENT =
    /^components\/(CheckWords|ModeSwitch|GroupKeyBar|KeySheet)[\w/.-]*\.(tsx?|css)$/;

  it("keeps the 15.1, 15.3 and 15.7 strings in copy.ts", () => {
    const copySource = squash(raw(join(uiDir, "copy.ts")));
    const all = copyStrings(copy);
    for (const [req, text] of HONESTY) {
      expect(all, `copy is missing the Requirement ${req} string`).toContain(
        text,
      );
      expect(copySource.includes(text), `copy.ts literal for ${req}`).toBe(
        true,
      );
    }
  });

  it("has the 15.1, 15.3 and 15.7 strings as literals only in copy.ts", () => {
    const pieces = HONESTY.flatMap(([req, text]) => [
      [req, text],
      // Each sentence too, so a string split at a sentence is still caught.
      ...text
        .split(/(?<=\.) /)
        .filter((s) => s !== text)
        .map((s) => [req, s]),
    ]);
    expect(uiCode.length).toBeGreaterThan(40);
    for (const s of uiCode) {
      if (s.name === "copy.ts") continue;
      const code = squash(s.code);
      for (const [req, text] of pieces) {
        expect(
          code.includes(text as string),
          `${s.name} hard-codes Requirement ${req}: "${text}"`,
        ).toBe(false);
      }
    }
  });

  it("builds the group bar's accessible name only in copy.ts", () => {
    for (const s of uiCode) {
      if (s.name === "copy.ts") continue;
      const code = squash(s.code);
      expect(code, `${s.name} builds the bar name`).not.toMatch(
        /bar\.group\s*\}\s*,|["'`]Group key, /,
      );
    }
  });

  it("has none of the banned words or phrases in the group copy", () => {
    expect(groupCopy.length).toBeGreaterThan(60);
    for (const [, text] of HONESTY) expect(groupCopy).toContain(text);
    for (const text of groupCopy) {
      const lower = text.toLowerCase();
      for (const word of BANNED) {
        expect(lower.includes(word), `"${text}" contains "${word}"`).toBe(
          false,
        );
      }
    }
  });

  it("names indexedDB only in key-store.ts among non-test files under src", () => {
    const keyStore = join(uiDir, "key-store.ts");
    expect(raw(keyStore)).toMatch(/\bindexedDB\b/);
    const files = listFiles(srcDir, [".ts", ".tsx", ".js", ".mjs"]).filter(
      (p) => !/\.test\.ts$/.test(p),
    );
    expect(files.length).toBeGreaterThan(100);
    for (const path of files) {
      if (path === keyStore) continue;
      const name = relative(srcDir, path).split("\\").join("/");
      expect(raw(path), `${name} names indexedDB`).not.toMatch(/\bindexedDB\b/);
    }
  });

  it("has no network reference or URL text in the group files, comments included", () => {
    for (const path of FIXED_GROUP_FILES) {
      expect(existsSync(path), path).toBe(true);
    }
    const components = ui
      .filter((s) => GROUP_COMPONENT.test(s.name))
      .map((s) => s.path);
    // GroupKeyBar exists already; the other components join as they land.
    expect(components.some((p) => /GroupKeyBar\.tsx$/.test(p))).toBe(true);
    for (const path of [...FIXED_GROUP_FILES, ...components]) {
      const name = relative(srcDir, path).split("\\").join("/");
      const text = raw(path);
      for (const [re, label] of NETWORK) {
        expect(re.test(text), `${name} contains ${label}`).toBe(false);
      }
    }
  });
});

/**
 * Quick-actions source scans (task 11.4).
 *
 * **Validates: Requirements 11.7, 16.4, 16.5, 16.6, 16.7, 17.1, 17.2, 19.20, 21.5, 23.10**
 */
describe("quick-actions source scan (quick-actions 19.20)", () => {
  /** Non-test source under src, with the harness (test support) left out. */
  const srcFiles = load(srcDir, [".ts", ".tsx"], srcDir).filter(
    (s) => !isTest(s) && s.base !== "controller.quick.harness.ts",
  );
  const named = (re: RegExp) =>
    srcFiles.filter((s) => re.test(s.code)).map((s) => s.name);

  it("names navigator.geolocation only in position-reader.ts", () => {
    expect(srcFiles.length).toBeGreaterThan(100);
    expect(named(/\bnavigator\s*\.\s*geolocation\b/)).toEqual([
      "ui/position-reader.ts",
    ]);
  });

  it("uses watchPosition nowhere", () => {
    expect(named(/\bwatchPosition\b/)).toEqual([]);
  });

  it("has no fetch in the quick-actions files", () => {
    for (const s of srcFiles) {
      if (
        !/(quick|position-reader|geo\.ts|location\.ts|sos-|staging|near\.ts|Sos|Quick|Stamp|MessageWell)/.test(
          s.name,
        )
      ) {
        continue;
      }
      expect(s.code, s.name).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it("has no safeStamp, locationStamp or sosReach left", () => {
    expect(named(/\b(safeStamp|locationStamp|sosReach)\b/)).toEqual([]);
  });

  it("imports sealBody only in the builder, the TEXT path and the Controller wiring", () => {
    expect(named(/\bsealBody\b/).sort()).toEqual([
      "protocol/group-cipher.ts",
      "protocol/index.ts",
      "ui/controller.ts",
      "ui/model/quick-send.ts",
      "ui/model/send-sealed.ts",
    ]);
    // The builder takes it as a dependency and never imports the function itself.
    const builder = srcFiles.find((s) => s.name === "ui/model/quick-send.ts");
    expect(builder?.code).toMatch(/import\s*\{[^}]*\btype sealBody\b/);
  });

  it("keeps --sos* and --print-sos out of the SOS card, quick keys, Stamp and status files", () => {
    const red = /--(sos|sos-hi|sos-lo|sos-edge|print-sos|ink-on-sos)\b/;
    for (const name of [
      "components/SosConfirm.css",
      "components/SosConfirm.tsx",
      "components/QuickKeys.css",
      "components/QuickKeys.tsx",
      "components/MessageWell.css",
      "components/MessageWell.tsx",
      "components/StatusWindow.css",
      "components/StatusWindow.tsx",
      "components/TransmitKey.tsx",
    ]) {
      const s = ui.find((f) => f.name === name);
      expect(s, name).toBeDefined();
      expect(s?.code, name).not.toMatch(red);
    }
  });

  it("has no Date or DOM global in sos-hold.ts", () => {
    const guard = ui.find((s) => s.name === "model/sos-hold.ts");
    expect(guard?.code).toBeDefined();
    expect(guard?.code).not.toMatch(
      /\bDate\b|\b(window|document|navigator|performance|localStorage|HTMLElement|setTimeout|setInterval)\b/,
    );
  });

  it("has no literal colour in the quick components", () => {
    const names = [
      "components/QuickKeys.css",
      "components/QuickKeys.tsx",
      "components/SosButton.tsx",
      "components/SosConfirm.css",
      "components/SosConfirm.tsx",
      "components/MessageWell.css",
      "components/MessageWell.tsx",
      "components/SosSlip.tsx",
    ];
    for (const name of names) {
      const s = ui.find((f) => f.name === name);
      expect(s, name).toBeDefined();
      expect(s?.code, name).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(/,
      );
    }
  });

  it("loads only local assets in the quick components", () => {
    for (const name of [
      "components/QuickKeys.tsx",
      "components/SosButton.tsx",
      "components/SosConfirm.tsx",
      "components/MessageWell.tsx",
    ]) {
      const s = ui.find((f) => f.name === name);
      expect(s?.code, name).not.toMatch(/https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]/i);
    }
    // Every art file they name is committed, so offline mode has it.
    for (const art of ["icon-check.svg", "icon-pin.svg", "sos-ring.svg"]) {
      expect(existsSync(join(rootDir, "public", "art", art)), art).toBe(true);
    }
  });

  it("has none of the banned words in the quick copy", () => {
    const banned = [
      "military",
      "bank-grade",
      "unbreakable",
      "unhackable",
      "100%",
      "completely secure",
      "radio",
      "walkie",
      "internet call",
      "in the background",
      "always listening",
      "keeps listening",
      "while closed",
      "while the app is closed",
      "while the screen is off",
    ];
    const quick = [
      ...copyStrings(copy.quick),
      copy.slip.safeKicker,
      copy.slip.locationKicker,
      copy.status.hints["sos-confirm-open"],
      copy.status.hints["sos-confirm-closed"],
      copy.status.hints["sos-hold"],
    ];
    expect(quick.length).toBeGreaterThan(30);
    for (const text of quick) {
      for (const word of banned) {
        expect(
          text.toLowerCase().includes(word),
          `"${text}" contains "${word}"`,
        ).toBe(false);
      }
    }
  });
});
