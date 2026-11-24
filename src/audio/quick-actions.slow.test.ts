import { createRequire } from "node:module";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeFrame,
  decodeLocation,
  encodeFrame,
  encodeLocation,
  GROUP_KEY_LEN,
  importGroupKey,
  LOCATION_FIXED_LEN,
  makeFrames,
  newMessageId,
  openBody,
  plaintextCapacity,
  SEND_TTL,
  SOS_TTL,
  sealBody,
} from "../protocol";
import { CHUNK_SAMPLES, RX_SAMPLE_RATE } from "./constants";
import { createGgwaveModem, type GgwaveFactoryResult } from "./ggwave-modem";
import type { Modem } from "./modem";
import { type ChannelProfile, PROFILES, protocolFor } from "./profiles";
import { createRxPipeline, type RxEvent, type RxPipeline } from "./rx-pipeline";

// Feature: quick-actions, slow round trip (task 12.1; Requirements 1.3, 1.4, 2.2).
// Real vendored ggwave 0.4.0 and the real receive pipeline, decoding at 48 kHz.
// Only `npm.cmd run test:slow` (vitest.slow.config.ts) picks up this file.
// Does not require every run to be heard (ggwave may return nothing or wrong
// bytes), but each profile and frame kind must deliver at least one run of
// PARAMS.numRuns. A heard frame must equal the sent one or be rejected by the CRC.
// Wires are built from src/protocol only: src/audio never imports src/ui.

const SLOW_TIMEOUT = 1_800_000;
const RATE = RX_SAMPLE_RATE;
const SILENCE_SECONDS = 0.6;
// verbose prints the seed and path on failure so CI failures can be replayed.
const PARAMS = { verbose: true, numRuns: 4 } as const;
/** Position tolerance in metres (design: 24-bit quantisation, worst case at the equator). */
const MAX_ERROR_M = 1.4;
const M_PER_DEG = 111_320;

type Factory = () => Promise<GgwaveFactoryResult>;
type FrameEvent = Extract<RxEvent, { kind: "frame" }>;

let modem: Modem;

beforeAll(async () => {
  const factory = createRequire(import.meta.url)(
    "../../vendor/ggwave.js",
  ) as Factory;
  modem = await createGgwaveModem(factory, { txSampleRate: RATE });
  return () => modem.dispose();
});

function buildStream(wave: Float32Array): Float32Array {
  const silence = Math.round(SILENCE_SECONDS * RATE);
  const length = silence + wave.length + silence;
  const stream = new Float32Array(
    Math.ceil(length / CHUNK_SAMPLES) * CHUNK_SAMPLES,
  );
  stream.set(wave, silence);
  return stream;
}

function listen(pipeline: RxPipeline, stream: Float32Array): RxEvent[] {
  const events: RxEvent[] = [];
  for (let i = 0; i < stream.length; i += CHUNK_SAMPLES) {
    events.push(
      ...pipeline.push({
        startFrame: i,
        samples: stream.slice(i, i + CHUNK_SAMPLES),
      }),
    );
  }
  return events;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Frame type numbers of the wire: LOCATION 1, SAFE 2, SOS 3. */
const TYPE_NUMBER = { location: 1, safe: 2, sos: 3 } as const;

type QuickType = "sos" | "safe" | "location";

/** Note limit in bytes, as the UI computes it from protocol budget. */
function noteLimit(type: QuickType, mode: "open" | "locked"): number {
  const body = plaintextCapacity({
    encrypted: type !== "sos" && mode === "locked",
    multi: false,
  });
  return type === "location" ? body - LOCATION_FIXED_LEN : body;
}

interface Built {
  wire: Uint8Array;
  messageId: Uint8Array;
}

/** Builds the wire with protocol exports only, following the UI quick-send steps. */
async function buildWire(r: {
  type: QuickType;
  note: string;
  locked: boolean;
  key: CryptoKey;
  position: { lat: number; lon: number; accuracyM: number };
}): Promise<Built> {
  const note = new TextEncoder().encode(r.note);
  let body: Uint8Array = note;
  if (r.type === "location") {
    const loc = encodeLocation({ ...r.position, note });
    if (!loc.ok) throw new Error(loc.error.code);
    body = loc.value;
  }
  const id = newMessageId();
  if (!id.ok) throw new Error(id.error.code);
  const messageId = id.value;
  const type = TYPE_NUMBER[r.type];
  // SOS is never sealed. SAFE and LOCATION are sealed when Locked.
  const sealed = r.type !== "sos" && r.locked;
  let frameBody: Uint8Array = body;
  if (sealed) {
    const out = await sealBody(
      r.key,
      { messageId, type, index: 0, total: 1 },
      body,
    );
    if (!out.ok) throw new Error(out.error.code);
    frameBody = out.value;
  }
  const frames = makeFrames(
    {
      type,
      encrypted: sealed,
      hop: 0,
      ttl: r.type === "sos" ? SOS_TTL : SEND_TTL,
      messageId,
    },
    [frameBody],
  );
  const first = frames.ok ? frames.value[0] : undefined;
  if (!frames.ok || frames.value.length !== 1 || !first) {
    throw new Error("frames");
  }
  const wire = encodeFrame(first);
  if (!wire.ok) throw new Error(wire.error.code);
  return { wire: wire.value, messageId };
}

/** Text of at most `max` UTF-8 bytes, mixing ASCII with 2, 3 and 4 byte characters. */
function textArb(max: number): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom("a", "Z", " ", "7", "é", "日", "🙂"), {
      maxLength: max,
    })
    .map((chars) => {
      let out = "";
      let bytes = 0;
      for (const c of chars) {
        const n = new TextEncoder().encode(c).length;
        if (bytes + n > max) break;
        out += c;
        bytes += n;
      }
      return out;
    });
}

/** Where the design allows each type: SOS Open only, SAFE and LOCATION in both. */
const CASES: ReadonlyArray<{ type: QuickType; locked: boolean }> = [
  { type: "sos", locked: false },
  { type: "safe", locked: false },
  { type: "safe", locked: true },
  { type: "location", locked: false },
  { type: "location", locked: true },
];

function metresBetween(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const dLat = (a.lat - b.lat) * M_PER_DEG;
  const dLon = (a.lon - b.lon) * M_PER_DEG * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

function sentArb(type: QuickType, locked: boolean) {
  const mode = locked ? "locked" : "open";
  return fc.record({
    note: textArb(noteLimit(type, mode)),
    lat: fc.double({ min: -90, max: 90, noNaN: true }),
    lon: fc.double({ min: -180, max: 180, noNaN: true }),
    accuracyM: fc.integer({ min: 0, max: 255 }),
    keyBytes: keyArb,
  });
}

describe("Quick actions survive the modem or are rejected (slow)", () => {
  for (const profile of Object.values(PROFILES) as ChannelProfile[]) {
    for (const { type, locked } of CASES) {
      const mode = locked ? "locked" : "open";
      /**
       * **Validates: Requirements 1.3, 1.4, 2.2**
       */
      it(
        `${profile.id} ${type} ${mode}: the heard slip equals the sent one, is rejected, or is not heard`,
        async () => {
          let delivered = 0;
          let runs = 0;
          await fc.assert(
            fc.asyncProperty(sentArb(type, locked), async (s) => {
              runs++;
              const imported = await importGroupKey(s.keyBytes);
              if (!imported.ok) throw new Error(imported.error.code);
              const key = imported.value;
              const sent = await buildWire({
                type,
                note: s.note,
                locked,
                key,
                position: { lat: s.lat, lon: s.lon, accuracyM: s.accuracyM },
              });

              // CRC: a corrupted wire never decodes as a frame.
              for (const at of [0, 5, sent.wire.length - 1]) {
                const bad = Uint8Array.from(sent.wire);
                bad[at] = (bad[at] ?? 0) ^ 0x5a;
                expect(decodeFrame(bad).ok, `byte ${at} flipped`).toBe(false);
              }

              const pipeline = await createRxPipeline({ modem, profile });
              try {
                const wave = modem.modulate(
                  sent.wire,
                  protocolFor(profile, 0),
                  profile.volume,
                );
                const events = listen(pipeline, buildStream(wave));
                const got = events.filter(
                  (e): e is FrameEvent => e.kind === "frame",
                );
                for (const e of got) {
                  const decoded = decodeFrame(e.wire);
                  // A decode error is allowed (BAD_CRC and similar).
                  if (!decoded.ok) continue;
                  // Anything the CRC accepts must be the sent frame.
                  expect(sameBytes(e.wire, sent.wire)).toBe(true);
                  const frame = decoded.value;
                  expect(frame.header.type).toBe(TYPE_NUMBER[type]);
                  expect(frame.header.encrypted).toBe(locked && type !== "sos");
                  expect(
                    sameBytes(frame.header.messageId, sent.messageId),
                  ).toBe(true);

                  let body = frame.body;
                  if (frame.header.encrypted) {
                    const opened = await openBody(key, frame);
                    expect(opened.ok).toBe(true);
                    if (!opened.ok) continue;
                    body = opened.value;
                  }
                  const noteBytes = new TextEncoder().encode(s.note);
                  if (type === "location") {
                    const loc = decodeLocation(body);
                    expect(loc.ok).toBe(true);
                    if (!loc.ok) continue;
                    expect(
                      metresBetween(loc.value, { lat: s.lat, lon: s.lon }),
                    ).toBeLessThanOrEqual(MAX_ERROR_M);
                    expect(loc.value.accuracyM).toBe(s.accuracyM);
                    expect(sameBytes(loc.value.note, noteBytes)).toBe(true);
                    expect(body.length).toBe(
                      LOCATION_FIXED_LEN + noteBytes.length,
                    );
                  } else {
                    expect(sameBytes(body, noteBytes)).toBe(true);
                  }
                }
                if (got.some((e) => decodeFrame(e.wire).ok)) delivered++;
              } finally {
                pipeline.dispose();
              }
            }),
            PARAMS,
          );
          console.info(
            `[quick-actions] ${profile.id} ${type} ${mode} (${protocolFor(profile, 0)}): delivered ${delivered} of ${runs}`,
          );
          // A total failure must not pass: at least one run was heard and decoded.
          expect(delivered, `${profile.id} ${type} ${mode}`).toBeGreaterThan(0);
        },
        SLOW_TIMEOUT,
      );
    }
  }
});
