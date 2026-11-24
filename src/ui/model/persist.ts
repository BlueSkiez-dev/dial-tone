import type { ProfileId } from "../../audio/index";
import { PROFILES } from "../../audio/index";
import { utf8ByteLength, validGroupNameBytes } from "../../protocol/index";
import {
  type NoticeKey,
  type QuickPlace,
  SLIP_TEXT_MAX,
  type Slip,
  sanitizeText,
  TAPE_MAX,
} from "./tape";

/** One constant turns tape and draft persistence off. Flags (with the Group_Hint) and channel still persist. */
export const PERSIST_ENABLED = true;
export const STORAGE_PREFIX = "dialtone.v1.";
export const DEBOUNCE_MS = 300;
export const HOP_MAX = 15;

export interface SavedFlags {
  readonly onboarded: boolean;
  readonly micWasGranted: boolean;
  readonly firstPowerShown: boolean;
  /** Group_Name of the last group the Key_Store saved or loaded. Never key bytes. */
  readonly groupHint: string | null;
}

export interface SavedState {
  readonly tape: readonly Slip[];
  readonly draft: string;
  readonly channel: ProfileId;
  readonly flags: SavedFlags;
}

/** Notice keys a stored System slip may carry (ui-shell 16.3, crypto 20.9). */
const NOTICE_KEYS: readonly NoticeKey[] = [
  "unsupported",
  "mic-again",
  "listening-open",
  "unreadable",
  "relay-failed",
  "key-offer",
  "key-offer-bad",
  "key-offer-same",
  "joined",
  "left",
  "key-not-saved",
  "key-may-be-cleared",
  "key-gone",
  "key-store-corrected",
  "location-denied",
  "location-unavailable",
  "location-timeout",
  "location-unsupported",
  "location-invalid",
];

/** Notice keys whose optional `detail` is a Group_Name. Any other key ignores a stored `detail`. */
const DETAIL_KEYS: readonly NoticeKey[] = ["joined", "left", "key-gone"];

/**
 * The shape written to storage: no relay metadata, no `near`, passedOn only when true.
 * A `sent` slip also loses `place`, so the position of this phone is never stored.
 * A heard `location` slip keeps its `place` (another person's position).
 */
export function storedSlip(slip: Slip): Slip {
  if (slip.kind === "update-ready") return slip;
  const {
    place,
    relay: _relay,
    near: _near,
    passedOn,
    ...rest
  } = slip as unknown as Record<string, unknown>;
  if (slip.kind === "sent") {
    // `relay` and `near` never exist on a sent slip; `place` is dropped.
    return rest as unknown as Slip;
  }
  const kept = slip.kind === "location" ? { ...rest, place } : rest;
  return (passedOn === true ? { ...kept, passedOn: true } : kept) as Slip;
}
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isProfileId(v: unknown): v is ProfileId {
  return typeof v === "string" && Object.hasOwn(PROFILES, v);
}

function capText(v: unknown): string {
  if (typeof v !== "string") return "";
  return sanitizeText(v);
}

function capDraft(v: unknown): string {
  if (typeof v !== "string") return "";
  return Array.from(v).slice(0, SLIP_TEXT_MAX).join("");
}

function validHop(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= HOP_MAX
    ? v
    : null;
}

function passedOnOf(v: Record<string, unknown>): { passedOn?: true } {
  return v.passedOn === true ? { passedOn: true } : {};
}

const QUICK_KINDS = ["sos", "safe", "location"] as const;
type QuickKind = (typeof QUICK_KINDS)[number];

/** Latitude -90..90, longitude -180..180, accuracy an integer 0..255. Copies only those three fields. */
function validPlace(v: unknown): QuickPlace | null {
  if (!isObject(v)) return null;
  const { lat, lon, accuracyM } = v;
  if (typeof lat !== "number" || !Number.isFinite(lat)) return null;
  if (typeof lon !== "number" || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (
    typeof accuracyM !== "number" ||
    !Number.isInteger(accuracyM) ||
    accuracyM < 0 ||
    accuracyM > 255
  )
    return null;
  return { lat, lon, accuracyM };
}

/** Only the listed fields are read; `relay` never is, and a stored `text` on `locked-no-key` is ignored. */
function validSlip(v: unknown): Slip | null {
  if (!isObject(v)) return null;
  // crypto 20.13: any array-valued field drops the slip.
  if (Object.values(v).some((f) => Array.isArray(f))) return null;
  const { id, at } = v;
  if (typeof id !== "string" || id === "") return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  switch (v.kind) {
    case "sent": {
      if (typeof v.text !== "string" || !isProfileId(v.mode)) return null;
      const air = v.airtimeMs;
      if (typeof air !== "number" || !Number.isFinite(air) || air < 0)
        return null;
      let group: string | null = null;
      if (Object.hasOwn(v, "group")) {
        group = validGroupHint(v.group);
        if (group === null) return null;
      }
      let quick: QuickKind | null = null;
      if (Object.hasOwn(v, "quick")) {
        quick = QUICK_KINDS.find((k) => k === v.quick) ?? null;
        if (quick === null) return null;
      }
      const text = capText(v.text);
      return {
        kind: "sent",
        id,
        at,
        text,
        bytes: utf8ByteLength(text),
        mode: v.mode,
        airtimeMs: air,
        ...(group !== null ? { group } : {}),
        ...(quick !== null ? { quick } : {}),
        ...(quick === "sos" && v.sosWhileLocked === true
          ? { sosWhileLocked: true as const }
          : {}),
      };
    }
    case "sos":
    case "safe":
    case "location": {
      if (typeof v.text !== "string") return null;
      const hop = validHop(v.hop);
      if (hop === null) return null;
      let group: string | null = null;
      if (Object.hasOwn(v, "group")) {
        group = validGroupHint(v.group);
        if (group === null) return null;
      }
      const text = capText(v.text);
      const base = {
        id,
        at,
        text,
        bytes: utf8ByteLength(text),
        hop,
        ...(group !== null ? { group } : {}),
        ...passedOnOf(v),
      };
      if (v.kind !== "location") return { kind: v.kind, ...base };
      const place = validPlace(v.place);
      if (place === null) return null;
      return { kind: "location", ...base, place };
    }
    case "heard": {
      if (typeof v.text !== "string") return null;
      const hop = validHop(v.hop);
      if (hop === null) return null;
      const text = capText(v.text);
      return {
        kind: "heard",
        id,
        at,
        text,
        bytes: utf8ByteLength(text),
        hop,
        ...passedOnOf(v),
      };
    }
    case "locked": {
      if (typeof v.text !== "string") return null;
      const hop = validHop(v.hop);
      if (hop === null) return null;
      const group = validGroupHint(v.group);
      if (group === null) return null;
      const text = capText(v.text);
      return {
        kind: "locked",
        id,
        at,
        text,
        bytes: utf8ByteLength(text),
        hop,
        group,
        ...passedOnOf(v),
      };
    }
    case "locked-no-key": {
      const hop = validHop(v.hop);
      if (hop === null) return null;
      return { kind: "locked-no-key", id, at, hop, ...passedOnOf(v) };
    }
    case "system": {
      const key = NOTICE_KEYS.find((k) => k === v.noticeKey);
      if (key === undefined) return null;
      let detail: string | null = null;
      if (DETAIL_KEYS.includes(key) && Object.hasOwn(v, "detail")) {
        detail = validGroupHint(v.detail);
        if (detail === null) return null;
      }
      return {
        kind: "system",
        id,
        at,
        noticeKey: key,
        ...(detail !== null ? { detail } : {}),
        ...passedOnOf(v),
      };
    }
    case "update-ready":
      return { kind: "update-ready", id, at };
    default:
      return null;
  }
}

const utf8 = new TextEncoder();

/** True when the string has a lone surrogate, which TextEncoder would hide as U+FFFD. */
function hasLoneSurrogate(v: string): boolean {
  for (const ch of v) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) return true;
  }
  return false;
}

/** A Group_Hint is kept only when it is a Valid_Group_Name string (crypto 20.10). */
export function validGroupHint(v: unknown): string | null {
  if (typeof v !== "string" || hasLoneSurrogate(v)) return null;
  return validGroupNameBytes(utf8.encode(v)) ? v : null;
}

function validFlags(v: unknown): SavedFlags {
  const o = isObject(v) ? v : {};
  return {
    onboarded: o.onboarded === true,
    micWasGranted: o.micWasGranted === true,
    firstPowerShown: o.firstPowerShown === true,
    groupHint: validGroupHint(o.groupHint),
  };
}

export function serialize(s: SavedState): string {
  return JSON.stringify({
    v: 1,
    tape: s.tape.map(storedSlip),
    draft: s.draft,
    channel: s.channel,
    flags: s.flags,
  });
}

/** Never throws. Invalid slips are dropped one by one. */
export function parseSaved(raw: string | null): SavedState | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || data.v !== 1) return null;
  const tape: Slip[] = [];
  if (Array.isArray(data.tape)) {
    for (const item of data.tape as unknown[]) {
      const slip = validSlip(item);
      if (slip !== null) tape.push(slip);
    }
  }
  return {
    tape: tape.slice(-TAPE_MAX),
    draft: capDraft(data.draft),
    channel: isProfileId(data.channel) ? data.channel : "room",
    flags: validFlags(data.flags),
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Timer {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface StoreOptions {
  readonly timer?: Timer;
  readonly enabled?: boolean;
  readonly debounceMs?: number;
}

export interface Store {
  /** Reads saved state, or null when nothing is saved or storage fails. */
  load(): SavedState | null;
  /** Debounced write of the latest state. */
  save(s: SavedState): void;
  /** Writes any pending state now. */
  flush(): void;
}

const realTimer: Timer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

function readJson(storage: StorageLike, name: string): unknown {
  const raw = storage.getItem(STORAGE_PREFIX + name);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function createStore(
  storage: StorageLike,
  opts: StoreOptions = {},
): Store {
  const timer = opts.timer ?? realTimer;
  const enabled = opts.enabled ?? PERSIST_ENABLED;
  const delay = opts.debounceMs ?? DEBOUNCE_MS;
  let broken = false;
  let pending: SavedState | null = null;
  let handle: unknown = null;

  function write(s: SavedState): void {
    if (broken) return;
    try {
      if (enabled) {
        storage.setItem(
          `${STORAGE_PREFIX}tape`,
          JSON.stringify(s.tape.map(storedSlip)),
        );
        storage.setItem(`${STORAGE_PREFIX}draft`, JSON.stringify(s.draft));
      }
      storage.setItem(`${STORAGE_PREFIX}channel`, JSON.stringify(s.channel));
      storage.setItem(`${STORAGE_PREFIX}flags`, JSON.stringify(s.flags));
    } catch {
      broken = true;
    }
  }

  function flush(): void {
    if (handle !== null) {
      timer.clear(handle);
      handle = null;
    }
    const s = pending;
    pending = null;
    if (s !== null) write(s);
  }

  return {
    load() {
      if (broken) return null;
      try {
        const raw = JSON.stringify({
          v: 1,
          tape: enabled ? readJson(storage, "tape") : undefined,
          draft: enabled ? readJson(storage, "draft") : undefined,
          channel: readJson(storage, "channel"),
          flags: readJson(storage, "flags"),
        });
        const parsed = parseSaved(raw);
        const any = ["tape", "draft", "channel", "flags"].some(
          (k) => storage.getItem(STORAGE_PREFIX + k) !== null,
        );
        return any ? parsed : null;
      } catch {
        broken = true;
        return null;
      }
    },
    save(s) {
      if (broken) return;
      pending = s;
      if (handle !== null) timer.clear(handle);
      handle = timer.set(() => {
        handle = null;
        flush();
      }, delay);
    },
    flush,
  };
}
