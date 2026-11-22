// Generates src/protocol/word-list.ts from the BIP-39 English word list
// (bip-0039/english.txt in the bitcoin/bips repository). Dev tool, not part
// of the app. Run once and commit the output:
//
//   node scripts/gen-word-list.mjs <path-to-english.txt> --commit <bitcoin/bips commit>
//
// The file is checked before anything is written: 2048 lines, all distinct,
// each 3 to 8 lowercase ASCII letters, 2048 distinct first-four-letter
// prefixes, and a SHA-256 of the file bytes as read equal to the pinned
// digest (crypto spec, Requirements 2.6 and 2.14). On any failure the script
// exits with code 1 and leaves word-list.ts untouched.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PINNED_SHA256 =
  "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda";
export const WORD_COUNT = 2048;
const WORD_RE = /^[a-z]{3,8}$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "src", "protocol", "word-list.ts");

/** SHA-256 of the bytes exactly as read, lowercase hex. */
export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Checks the word rules and the pinned digest.
 * Returns { words, digest, errors }; `words` is only usable when `errors` is empty.
 */
export function checkWordFile(bytes) {
  const errors = [];
  const digest = sha256Hex(bytes);
  if (digest !== PINNED_SHA256) {
    errors.push(`SHA-256 is ${digest}, expected ${PINNED_SHA256}`);
  }

  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    errors.push("file is not valid UTF-8");
    return { words: [], digest, errors };
  }

  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  } else {
    errors.push("file does not end with a line feed");
  }
  if (lines.length !== WORD_COUNT) {
    errors.push(`file has ${lines.length} lines, expected ${WORD_COUNT}`);
  }

  const seen = new Map();
  const prefixes = new Map();
  lines.forEach((word, i) => {
    const line = i + 1;
    if (!WORD_RE.test(word)) {
      errors.push(
        `line ${line}: ${JSON.stringify(word)} is not 3 to 8 lowercase ASCII letters`,
      );
    }
    const dup = seen.get(word);
    if (dup !== undefined) {
      errors.push(`line ${line}: "${word}" repeats line ${dup}`);
    } else {
      seen.set(word, line);
    }
    // A 3-letter word is its own prefix.
    const prefix = word.slice(0, 4);
    const other = prefixes.get(prefix);
    if (other !== undefined) {
      if (dup === undefined) {
        errors.push(
          `line ${line}: "${word}" shares the prefix "${prefix}" with line ${other}`,
        );
      }
    } else {
      prefixes.set(prefix, line);
    }
  });

  return { words: lines, digest, errors };
}

/**
 * Source text of word-list.ts, laid out the way Biome formats it.
 * The header names the source without a URL: crypto Requirement 19.8 bans
 * URL text in src/protocol files, comments included. CREDITS.md, outside
 * src, holds the repository address.
 */
export function renderWordList(words, commit, digest) {
  const header = [
    "// BIP-39 English word list, in the published order.",
    `// Source: bip-0039/english.txt in the bitcoin/bips repository, commit ${commit}.`,
    `// SHA-256 of the source file: ${digest}.`,
    "// Licence and credit: see CREDITS.md.",
    "//",
    "// This file is generated, do not edit. Regenerate with scripts/gen-word-list.mjs.",
  ];
  const body = words.map((w) => `  "${w}",`);
  return `${[
    ...header,
    "",
    "export const WORD_LIST: readonly string[] = [",
    ...body,
    "];",
  ].join("\n")}\n`;
}

function parseArgs(argv) {
  let input;
  let commit;
  const errors = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--commit") {
      commit = argv[++i];
    } else if (arg.startsWith("--commit=")) {
      commit = arg.slice("--commit=".length);
    } else if (arg.startsWith("--")) {
      errors.push(`unknown option ${arg}`);
    } else if (input === undefined) {
      input = arg;
    } else {
      errors.push(`unexpected argument ${arg}`);
    }
  }
  if (input === undefined) errors.push("missing path to english.txt");
  if (commit === undefined || !COMMIT_RE.test(commit)) {
    errors.push(
      "--commit must be the full 40-character lowercase hex bitcoin/bips commit",
    );
  }
  return { input, commit, errors };
}

function fail(messages) {
  for (const m of messages) console.error(`gen-word-list: ${m}`);
  process.exit(1);
}

function main() {
  const { input, commit, errors: argErrors } = parseArgs(process.argv.slice(2));
  if (argErrors.length > 0) {
    fail([
      ...argErrors,
      "usage: node scripts/gen-word-list.mjs <path-to-english.txt> --commit <sha>",
    ]);
  }

  let bytes;
  try {
    bytes = readFileSync(resolve(input));
  } catch (e) {
    fail([`cannot read ${input}: ${e instanceof Error ? e.message : e}`]);
  }

  const { words, digest, errors } = checkWordFile(bytes);
  if (errors.length > 0) {
    const shown = errors.slice(0, 20);
    if (errors.length > shown.length) {
      shown.push(`... and ${errors.length - shown.length} more`);
    }
    fail([...shown, "word-list.ts was not written"]);
  }

  writeFileSync(outPath, renderWordList(words, commit, digest), "utf8");
  console.log(`Wrote ${words.length} words to ${outPath}`);
  console.log(`SHA-256: ${digest}`);
  console.log(`bitcoin/bips commit: ${commit}`);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
