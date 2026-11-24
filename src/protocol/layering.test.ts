import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as protocol from "./index";

const dir = fileURLToPath(new URL(".", import.meta.url));

/** The only files that may use `subtle` (crypto Requirements 19.3, 22.6). */
const SUBTLE_FILES = new Set(["group-cipher.ts", "check-words.ts"]);

/**
 * Strips comments from TypeScript source. With `blankStrings`, it also empties
 * the contents of '...', "..." and template literal text, keeping the quotes
 * and every `${...}` expression (scanned as code). Regex literal bodies are
 * kept as code. Throws on an unterminated comment, string or template, so a
 * misread can only fail the test, never hide code after the misread.
 */
function scan(code: string, blankStrings: boolean): string {
  let out = "";
  let i = 0;
  // One entry per open `${`: the brace depth inside that expression.
  const templates: number[] = [];
  let lastSignificant = "";

  const fail = (what: string): never => {
    throw new Error(`unterminated ${what} at offset ${i}`);
  };

  const readQuoted = (quote: string): void => {
    out += quote;
    i++;
    while (true) {
      const c = code[i];
      if (c === undefined || c === "\n") fail(`${quote} string`);
      if (c === "\\") {
        if (!blankStrings) out += code.slice(i, i + 2);
        i += 2;
        continue;
      }
      i++;
      if (c === quote) break;
      if (!blankStrings) out += c;
    }
    out += quote;
  };

  /** Reads template text from after "`" or "}" up to "`" or "${". */
  const readTemplateText = (): void => {
    while (true) {
      const c = code[i];
      if (c === undefined) fail("template literal");
      if (c === "\\") {
        if (!blankStrings) out += code.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === "`") {
        out += "`";
        i++;
        return;
      }
      if (c === "$" && code[i + 1] === "{") {
        out += "${";
        i += 2;
        templates.push(0);
        return;
      }
      if (!blankStrings) out += c;
      i++;
    }
  };

  const readRegex = (): void => {
    let inClass = false;
    out += "/";
    i++;
    while (true) {
      const c = code[i];
      if (c === undefined || c === "\n") fail("regex literal");
      if (c === "\\") {
        out += code.slice(i, i + 2);
        i += 2;
        continue;
      }
      out += c;
      i++;
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) return;
    }
  };

  while (i < code.length) {
    const c = code[i] as string;
    const next = code[i + 1];
    if (c === "/" && next === "/") {
      while (i < code.length && code[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      if (end < 0) fail("block comment");
      out += " ";
      i = end + 2;
      continue;
    }
    if (
      c === "/" &&
      (lastSignificant === "" ||
        /[(,=:[!&|?{};+\-*%<>~^]/.test(lastSignificant))
    ) {
      readRegex();
      lastSignificant = "/";
      continue;
    }
    if (c === '"' || c === "'") {
      readQuoted(c);
      lastSignificant = c;
      continue;
    }
    if (c === "`") {
      out += "`";
      i++;
      readTemplateText();
      lastSignificant = "`";
      continue;
    }
    const depth =
      templates.length > 0 ? templates[templates.length - 1] : undefined;
    if (depth !== undefined && c === "{")
      templates[templates.length - 1] = depth + 1;
    if (depth !== undefined && c === "}") {
      if (depth === 0) {
        templates.pop();
        out += "}";
        i++;
        readTemplateText();
        lastSignificant = "`";
        continue;
      }
      templates[templates.length - 1] = depth - 1;
    }
    out += c;
    i++;
    if (!/\s/.test(c)) lastSignificant = c;
  }
  if (templates.length > 0) fail("template expression");
  return out;
}

const sources = readdirSync(dir)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .map((name) => {
    const raw = readFileSync(join(dir, name), "utf8");
    // `code`: comments stripped, strings kept (for import specifiers).
    // `bare`: comments and string contents stripped (for identifier checks).
    return { name, code: scan(raw, false), bare: scan(raw, true) };
  });

function importSpecifiers(code: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      if (match[1] !== undefined) found.push(match[1]);
    }
  }
  return found;
}

/** Shared list for every scanned file, the two SUBTLE_FILES included. */
const FORBIDDEN = [
  /\bfetch\b/,
  /\bwindow\b/,
  /\bdocument\b/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bprocess\b/,
  /\bBuffer\b/,
  /\bTextDecoder\b/,
];

/** `x["name"]` would hide a member from the identifier checks once strings are blanked. */
const STRING_KEYED_ACCESS = /[\w$)\]]\s*\[\s*(""|''|``)/;

describe("source scanner", () => {
  it("empties string contents and comments but keeps code", () => {
    const src = [
      'const a = "fetch \\" process"; // window',
      "const b = 'it\\'s' + document;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text for the scanner
      "/* Buffer */ const c = `x ${fetch(`${'y'}`)} z`;",
      "const d = /[\"'`]/.test(s) ? process : 0;",
    ].join("\n");
    const bare = scan(src, true);
    expect(bare).not.toMatch(/window|Buffer|\bz\b|\by\b/);
    expect(bare).toContain('const a = "";');
    expect(bare).toContain("'' + document;");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: expected scanner output
    expect(bare).toContain("`${fetch(`${''}`)}`");
    expect(bare).toContain("? process : 0;");
    expect(scan(src, false)).toContain('"fetch \\" process"');
  });

  it("throws on an unterminated literal instead of hiding the rest", () => {
    expect(() => scan('const a = "open\nfetch();', true)).toThrow();
    expect(() => scan("const a = `open ${b", true)).toThrow();
    expect(() => scan("/* open\nfetch();", true)).toThrow();
  });
});

describe("src/protocol layering and purity", () => {
  it("scans the non-test source files", () => {
    const names = sources.map((s) => s.name);
    expect(names).toContain("index.ts");
    expect(names).toContain("frame.ts");
    expect(names).toContain("segment.ts");
    expect(names).toContain("crc16.ts");
  });

  it("imports only sibling modules", () => {
    for (const { name, code } of sources) {
      for (const spec of importSpecifiers(code)) {
        expect(spec, `${name} imports ${spec}`).toMatch(/^\.\/[\w-]+$/);
        expect(spec).not.toMatch(/audio|ui|vendor|ggwave|node:/);
      }
    }
  });

  it("uses no forbidden runtime facility", () => {
    for (const { name, bare } of sources) {
      for (const pattern of FORBIDDEN) {
        expect(bare, `${name} matches ${pattern}`).not.toMatch(pattern);
      }
      expect(bare, `${name} uses a string-keyed member`).not.toMatch(
        STRING_KEYED_ACCESS,
      );
    }
  });

  it("allows subtle only in group-cipher.ts and check-words.ts", () => {
    for (const file of SUBTLE_FILES) {
      expect(
        sources.some((s) => s.name === file),
        `${file} is scanned`,
      ).toBe(true);
    }
    for (const { name, bare } of sources) {
      if (!SUBTLE_FILES.has(name)) {
        expect(bare, `${name} uses subtle`).not.toMatch(/\bsubtle\b/);
      }
    }
  });

  it("calls only getRandomValues on crypto, plus subtle in the two files", () => {
    for (const { name, bare } of sources) {
      const allowed = SUBTLE_FILES.has(name)
        ? ["getRandomValues", "subtle"]
        : ["getRandomValues"];
      for (const match of bare.matchAll(/\bcrypto\s*\.\s*(\w+)/g)) {
        expect(allowed, `${name} uses crypto.${match[1]}`).toContain(match[1]);
      }
    }
  });
});

describe("Protocol_Index", () => {
  it("exports every function named in clause 14.5 and crypto 19.5", () => {
    const functions = [
      "encodeFrame",
      "decodeFrame",
      "patchRouting",
      "frameKey",
      "splitPayload",
      "makeFrames",
      "reassemble",
      "aadFor",
      "ivFor",
      "newMessageId",
      "headerLength",
      "wireBodyCapacity",
      "plaintextCapacity",
      "utf8ByteLength",
      "frameOverhead",
      "canRelay",
      "relayWire",
      "newGroupKey",
      "importGroupKey",
      "sealBody",
      "openBody",
      "checkWords",
      "keyOfferBody",
      "parseKeyOffer",
      "encodeLocation",
      "decodeLocation",
      "distanceMeters",
      "bearingDegrees",
      "compassPoint",
    ];
    const api: Record<string, unknown> = { ...protocol };
    for (const name of functions) {
      expect(typeof api[name], name).toBe("function");
    }
    expect(typeof api.CRC_LEN).toBe("number");
  });

  it("does not export crc16 from the index", () => {
    const api: Record<string, unknown> = { ...protocol };
    expect("crc16" in api).toBe(false);
  });

  it("exports the budget constants with the clause 5.1 values", () => {
    expect({
      GGWAVE_MAX_PAYLOAD: protocol.GGWAVE_MAX_PAYLOAD,
      VERSION: protocol.VERSION,
      MESSAGE_ID_LEN: protocol.MESSAGE_ID_LEN,
      TAG_LEN: protocol.TAG_LEN,
      IV_LEN: protocol.IV_LEN,
      HEADER_LEN_SINGLE: protocol.HEADER_LEN_SINGLE,
      HEADER_LEN_MULTI: protocol.HEADER_LEN_MULTI,
      CRC_LEN: protocol.CRC_LEN,
      MAX_FRAMES: protocol.MAX_FRAMES,
      MAX_HOP: protocol.MAX_HOP,
      MAX_TTL: protocol.MAX_TTL,
      SEND_TTL: protocol.SEND_TTL,
      SOS_TTL: protocol.SOS_TTL,
    }).toEqual({
      GGWAVE_MAX_PAYLOAD: 140,
      VERSION: 1,
      MESSAGE_ID_LEN: 8,
      TAG_LEN: 16,
      IV_LEN: 12,
      HEADER_LEN_SINGLE: 10,
      HEADER_LEN_MULTI: 11,
      CRC_LEN: 2,
      MAX_FRAMES: 16,
      MAX_HOP: 15,
      MAX_TTL: 15,
      SEND_TTL: 3,
      SOS_TTL: 7,
    });
  });

  it("exports the crypto budget constants (crypto 22.5, 19.5)", () => {
    const api: Record<string, unknown> = { ...protocol };
    expect("GROUP_KEY_LEN" in api).toBe(true);
    expect("GROUP_NAME_MAX" in api).toBe(true);
    expect({
      GROUP_KEY_LEN: protocol.GROUP_KEY_LEN,
      GROUP_NAME_MAX: protocol.GROUP_NAME_MAX,
    }).toEqual({
      GROUP_KEY_LEN: 16,
      GROUP_NAME_MAX: 32,
    });
  });
});
