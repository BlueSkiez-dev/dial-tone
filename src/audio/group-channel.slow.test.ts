import { createRequire } from "node:module";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeFrame,
  encodeFrame,
  GROUP_KEY_LEN,
  importGroupKey,
  keyOfferBody,
  MESSAGE_ID_LEN,
  makeFrames,
  openBody,
  parseKeyOffer,
  plaintextCapacity,
  sealBody,
} from "../protocol";
import { CHUNK_SAMPLES, RX_SAMPLE_RATE } from "./constants";
import { createGgwaveModem, type GgwaveFactoryResult } from "./ggwave-modem";
import type { Modem } from "./modem";
import { type ChannelProfile, PROFILES, protocolFor } from "./profiles";
import { createRxPipeline, type RxEvent, type RxPipeline } from "./rx-pipeline";

// Feature: crypto, Property 25: A sealed frame survives the modem or is rejected (slow).
// Real vendored ggwave 0.4.0 and the real receive pipeline at the decode rate. Only
// `npm.cmd run test:slow` (vitest.slow.config.ts) picks up this file. Wires are built from
// src/protocol only. Never asserts that decoding succeeds.

const SLOW_TIMEOUT = 1_800_000;
const RATE = RX_SAMPLE_RATE;
const SILENCE_SECONDS = 0.6;
// verbose prints the seed and path on failure so CI failures can be replayed.
const PARAMS = { verbose: true, numRuns: 6 } as const;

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

const idArb = fc.uint8Array({
  minLength: MESSAGE_ID_LEN,
  maxLength: MESSAGE_ID_LEN,
});
const keyArb = fc.uint8Array({
  minLength: GROUP_KEY_LEN,
  maxLength: GROUP_KEY_LEN,
});

const sentArb = fc.record({
  kind: fc.constantFrom<"text" | "offer">("text", "offer"),
  text: textArb(plaintextCapacity({ encrypted: true, multi: false })),
  name: fc.constantFrom("Shelter A", "Ünï 日本", "x"),
  messageId: idArb,
  keyBytes: keyArb,
  hop: fc.integer({ min: 0, max: 14 }),
  ttl: fc.integer({ min: 1, max: 15 }),
});

describe("A sealed frame survives the modem or is rejected (slow)", () => {
  for (const profile of Object.values(PROFILES) as ChannelProfile[]) {
    /**
     * **Validates: Requirements 23.15**
     */
    it(
      `${profile.id}: a sealed or KEY_OFFER frame opens to the sent text, fails to decode, or is not heard`,
      async () => {
        let delivered = 0;
        let runs = 0;
        await fc.assert(
          fc.asyncProperty(sentArb, async (s) => {
            runs++;
            const imported = await importGroupKey(s.keyBytes);
            if (!imported.ok) throw new Error(imported.error.code);
            const key = imported.value;
            const sentText = new TextEncoder().encode(s.text);
            const nameBytes = new TextEncoder().encode(s.name);
            const base = {
              encrypted: s.kind === "text",
              hop: s.hop,
              ttl: s.ttl,
              messageId: s.messageId,
            };

            let body: Uint8Array;
            if (s.kind === "text") {
              const sealed = await sealBody(
                key,
                { messageId: s.messageId, type: 0, index: 0, total: 1 },
                sentText,
              );
              if (!sealed.ok) throw new Error(sealed.error.code);
              body = sealed.value;
            } else {
              const offer = keyOfferBody(s.keyBytes, nameBytes);
              if (!offer.ok) throw new Error(offer.error.code);
              body = offer.value;
            }
            const made = makeFrames(
              { ...base, type: s.kind === "text" ? 0 : 4 },
              [body],
            );
            if (!made.ok) throw new Error(made.error.code);
            const sentFrame = made.value[0];
            if (!sentFrame) throw new Error("no frame");
            const wire = encodeFrame(sentFrame);
            if (!wire.ok) throw new Error(wire.error.code);

            const pipeline = await createRxPipeline({ modem, profile });
            try {
              const wave = modem.modulate(
                wire.value,
                protocolFor(profile, 0),
                profile.volume,
              );
              const events = listen(pipeline, buildStream(wave));
              const got = events.filter(
                (e): e is FrameEvent => e.kind === "frame",
              );
              for (const e of got) {
                const decoded = decodeFrame(e.wire);
                // A decode error is allowed.
                if (!decoded.ok) continue;
                if (s.kind === "text") {
                  const opened = await openBody(key, decoded.value);
                  // A different wire must not authenticate. An equal one must open to the text.
                  if (sameBytes(e.wire, wire.value)) {
                    expect(opened.ok).toBe(true);
                    if (opened.ok) {
                      expect(sameBytes(opened.value, sentText)).toBe(true);
                    }
                  } else if (opened.ok) {
                    // Opening to different text fails the property.
                    expect(sameBytes(opened.value, sentText)).toBe(true);
                  }
                } else if (sameBytes(e.wire, wire.value)) {
                  const parsed = parseKeyOffer(decoded.value);
                  expect(parsed.ok).toBe(true);
                } else {
                  // A different KEY_OFFER wire must not pass the CRC check as equal content.
                  const parsed = parseKeyOffer(decoded.value);
                  if (parsed.ok) {
                    const sameOffer =
                      sameBytes(parsed.value.key, s.keyBytes) &&
                      sameBytes(parsed.value.nameBytes, nameBytes);
                    expect(sameOffer).toBe(false);
                  }
                }
              }
              if (got.length > 0) delivered++;
            } finally {
              pipeline.dispose();
            }
          }),
          PARAMS,
        );
        console.info(
          `[group-channel] ${profile.id} (${protocolFor(profile, 0)}): delivered ${delivered} of ${runs}`,
        );
      },
      SLOW_TIMEOUT,
    );
  }
});
