import { copy } from "../copy";
import "./CheckWords.css";

export interface CheckWordsProps {
  /** Lower-case words from `checkWords`; `null` until the digest finishes. */
  words: readonly string[] | null;
}

/**
 * Figma 270:413. Four check-word chips in phosphor on glass, with one accessible
 * name (Requirement 2.10). Fewer than four words, or none, renders nothing, so
 * no partial or placeholder words appear (Requirement 2.13).
 */
export function CheckWords({ words }: CheckWordsProps) {
  if (words === null || words.length < 4) return null;
  const four = words.slice(0, 4);
  return (
    <span
      class="check-words"
      role="img"
      aria-label={copy.group.bar.checkWords(four)}
    >
      {four.map((w) => (
        <span class="check-word" aria-hidden="true">
          {w.toUpperCase()}
        </span>
      ))}
    </span>
  );
}
