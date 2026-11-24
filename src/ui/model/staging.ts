/**
 * Staging reducer for the I'm safe and Location quick actions.
 * Pure: time and read ids arrive as arguments. No DOM, no Preact, no clock.
 * The Note is the draft, so no event here touches it.
 */

/** A staged position older than this (ms) is stale. Exactly this age is stale. */
export const STALE_MS = 300_000;
/** A Location read lasts at most this long (ms), counted from the tap. */
export const LOCATE_MS = 30_000;
/** Refresh interval (ms) for the Age_Text. */
export const AGE_TICK_MS = 30_000;

export interface Fix {
  lat: number;
  lon: number;
  accuracyM: number;
}

export interface StagedPosition extends Fix {
  readAt: number;
}

export type Staging =
  | { readonly type: "safe" }
  | {
      readonly type: "location";
      readonly position: StagedPosition | null;
      readonly reading: boolean;
      readonly readId: number | null;
      /** Time of the tap that started the current read. The limit counts from here. */
      readonly tappedAt: number | null;
      readonly stale: boolean;
    };

export type StageEvent =
  | { type: "tap-safe" }
  | { type: "tap-location"; readId: number; now: number }
  | { type: "fix"; readId: number; fix: Fix; now: number }
  | { type: "read-failed"; readId: number }
  | { type: "read-cancelled"; readId: number }
  | { type: "stale" }
  | { type: "clear" }
  | { type: "sent-ok" }
  | { type: "power-off" };

export type StageEffect =
  | { type: "start-read"; readId: number }
  | { type: "cancel-read" }
  | { type: "own-position"; fix: Fix; at: number }
  | {
      type: "say";
      key:
        | "staged-safe"
        | "staged-location"
        | "already-staged"
        | "already-reading"
        | "cleared"
        | "search-cancelled"
        | "position-old";
    };

export interface StageResult {
  staging: Staging | null;
  effects: readonly StageEffect[];
}

const NO_EFFECTS: readonly StageEffect[] = Object.freeze([]);

function same(s: Staging | null): StageResult {
  return { staging: s, effects: NO_EFFECTS };
}

function isReading(s: Staging | null): boolean {
  return s !== null && s.type === "location" && s.reading;
}

function endStaging(s: Staging | null, say?: StageEffect): StageResult {
  if (s === null) return same(s);
  const effects: StageEffect[] = [];
  if (isReading(s)) effects.push({ type: "cancel-read" });
  if (say) effects.push(say);
  return { staging: null, effects };
}

export function reduceStaging(s: Staging | null, e: StageEvent): StageResult {
  try {
    switch (e.type) {
      case "tap-safe": {
        if (s === null) {
          return {
            staging: { type: "safe" },
            effects: [{ type: "say", key: "staged-safe" }],
          };
        }
        if (s.type === "safe") {
          return {
            staging: s,
            effects: [{ type: "say", key: "already-staged" }],
          };
        }
        const effects: StageEffect[] = [];
        if (s.reading) effects.push({ type: "cancel-read" });
        effects.push({ type: "say", key: "staged-safe" });
        return { staging: { type: "safe" }, effects };
      }

      case "tap-location": {
        if (s === null || s.type === "safe") {
          return {
            staging: {
              type: "location",
              position: null,
              reading: true,
              readId: e.readId,
              tappedAt: e.now,
              stale: false,
            },
            effects: [
              { type: "start-read", readId: e.readId },
              { type: "say", key: "staged-location" },
            ],
          };
        }
        if (s.reading) {
          return {
            staging: s,
            effects: [{ type: "say", key: "already-reading" }],
          };
        }
        return {
          staging: { ...s, reading: true, readId: e.readId, tappedAt: e.now },
          effects: [{ type: "start-read", readId: e.readId }],
        };
      }

      case "fix": {
        if (s === null || s.type !== "location" || !s.reading) return same(s);
        if (s.readId === null || s.readId !== e.readId || s.tappedAt === null)
          return same(s);
        if (!(e.now - s.tappedAt < LOCATE_MS)) return same(s);
        const fix: Fix = {
          lat: e.fix.lat,
          lon: e.fix.lon,
          accuracyM: e.fix.accuracyM,
        };
        return {
          staging: {
            type: "location",
            position: { ...fix, readAt: e.now },
            reading: false,
            readId: null,
            tappedAt: null,
            stale: false,
          },
          effects: [{ type: "own-position", fix, at: e.now }],
        };
      }

      case "read-failed":
      case "read-cancelled": {
        if (s === null || s.type !== "location" || !s.reading) return same(s);
        if (s.readId === null || s.readId !== e.readId) return same(s);
        const say: StageEffect[] =
          e.type === "read-cancelled"
            ? [{ type: "say", key: "search-cancelled" }]
            : [];
        if (s.position === null) return { staging: null, effects: say };
        return {
          staging: { ...s, reading: false, readId: null, tappedAt: null },
          effects: say,
        };
      }

      case "stale": {
        if (
          s === null ||
          s.type !== "location" ||
          s.position === null ||
          s.stale
        )
          return same(s);
        return {
          staging: { ...s, stale: true },
          effects: [{ type: "say", key: "position-old" }],
        };
      }

      case "clear":
        return endStaging(s, { type: "say", key: "cleared" });

      case "sent-ok":
      case "power-off":
        return endStaging(s);

      default:
        return same(s);
    }
  } catch {
    return same(s);
  }
}

/**
 * Why Transmit must not send the staged message, or null when it may.
 * Order: reading, no-position, stale. An age of exactly STALE_MS is stale.
 */
export function sendBlock(
  s: Staging | null,
  now: number,
): null | "reading" | "stale" | "no-position" {
  if (s === null || s.type === "safe") return null;
  if (s.reading) return "reading";
  if (s.position === null) return "no-position";
  if (s.stale || now - s.position.readAt >= STALE_MS) return "stale";
  return null;
}

/** Age line of the Stamp. */
export function positionAge(
  readAt: number,
  now: number,
): { minutes: number; text: string; stale: boolean } {
  const minutes = Math.floor(Math.max(0, now - readAt) / 60_000);
  return {
    minutes,
    text:
      minutes === 0
        ? "position from <1 min ago"
        : `position from ${minutes} min ago`,
    stale: now - readAt >= STALE_MS,
  };
}
