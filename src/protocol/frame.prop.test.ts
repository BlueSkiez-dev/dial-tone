import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MESSAGE_ID_LEN, TAG_LEN } from "./budget";
import { decodeFrame, encodeFrame, frameKey, messageKey } from "./frame";
import { makeFrames } from "./segment";
import type { Frame, MessageType } from "./types";

// verbose prints the seed and path on failure so CI failures can be replayed.
const PARAMS = { verbose: true, numRuns: 300 } as const;

const KEY_OFFER = 4;
const KEY_LEN = 16;
const HEX = "0123456789abcdef";

const messageIdArb = fc.uint8Array({
  minLength: MESSAGE_ID_LEN,
  maxLength: MESSAGE_ID_LEN,
});
const nibbleArb = fc.integer({ min: 0, max: 15 });

/** Message-level fields that `makeFrames` accepts, minus the message ID. */
interface Shape {
  readonly type: MessageType;
  readonly encrypted: boolean;
  readonly hop: number;
  readonly ttl: number;
  readonly total: number;
}

/** Any type 0 to 5, total 1 to 16 (KEY_OFFER: plaintext, total 1), any hop and ttl. */
const shapeArb: fc.Arbitrary<Shape> = fc.oneof(
  fc.record({
    type: fc.constantFrom<MessageType>(0, 1, 2, 3, 5),
    encrypted: fc.boolean(),
    hop: nibbleArb,
    ttl: nibbleArb,
    total: fc.integer({ min: 1, max: 16 }),
  }),
  fc.record({
    type: fc.constant(KEY_OFFER as MessageType),
    encrypted: fc.constant(false),
    hop: nibbleArb,
    ttl: nibbleArb,
    total: fc.constant(1),
  }),
);

/**
 * Two messages. The second ID is fresh, equal to the first, or the first with
 * one byte flipped, so equal IDs and near-miss IDs both occur often.
 */
const twoMessagesArb = fc
  .record({
    a: shapeArb,
    b: shapeArb,
    idA: messageIdArb,
    idB: fc.oneof(
      {
        weight: 1,
        arbitrary: messageIdArb.map((id) => ({ kind: "fresh" as const, id })),
      },
      { weight: 1, arbitrary: fc.constant({ kind: "same" as const }) },
      {
        weight: 1,
        arbitrary: fc
          .record({
            at: fc.integer({ min: 0, max: MESSAGE_ID_LEN - 1 }),
            mask: fc.integer({ min: 1, max: 255 }),
          })
          .map((flip) => ({ kind: "flip" as const, ...flip })),
      },
    ),
  })
  .map(({ a, b, idA, idB }) => {
    let second: Uint8Array;
    if (idB.kind === "fresh") second = idB.id;
    else if (idB.kind === "same") second = idA.slice();
    else {
      second = idA.slice();
      second[idB.at] = (second[idB.at] as number) ^ idB.mask;
    }
    return [
      { shape: a, messageId: idA },
      { shape: b, messageId: second },
    ] as const;
  });

/** Independent reference: two lowercase hex digits per byte, a colon, decimal index. */
function expectedKey(messageId: Uint8Array, index: number): string {
  let hex = "";
  for (const byte of messageId) {
    hex += (HEX[byte >> 4] as string) + (HEX[byte & 15] as string);
  }
  return `${hex}:${String(index)}`;
}

function sameBytes(x: Uint8Array, y: Uint8Array): boolean {
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Frames of one message as `decodeFrame` returns them from encoded wires. */
function decodedFrames(shape: Shape, messageId: Uint8Array): Frame[] {
  const bodyLen = shape.type === KEY_OFFER ? KEY_LEN : TAG_LEN;
  const bodies = Array.from({ length: shape.total }, (_, i) =>
    new Uint8Array(bodyLen).fill(i),
  );
  const made = makeFrames({ ...shape, messageId }, bodies);
  expect(made.ok).toBe(true);
  if (!made.ok) return [];
  return made.value.map((frame) => {
    const wire = encodeFrame(frame);
    expect(wire.ok).toBe(true);
    if (!wire.ok) throw new Error("encodeFrame failed");
    const back = decodeFrame(wire.value);
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error("decodeFrame failed");
    return back.value;
  });
}

describe("Property 23: messageKey agrees with frameKey", () => {
  /**
   * Feature: crypto, Property 23: messageKey agrees with frameKey
   * **Validates: Requirements 8.9, 10.10, 22.9**
   */
  it("messageKey(id, index) equals frameKey(frame), has the hex:index form, and keys are equal iff ID and index are", () => {
    fc.assert(
      fc.property(twoMessagesArb, (messages) => {
        const frames = messages.flatMap(({ shape, messageId }) =>
          decodedFrames(shape, messageId),
        );

        for (const frame of frames) {
          const { messageId, index } = frame.header;
          const key = messageKey(messageId, index);
          expect(key).toBe(frameKey(frame));
          expect(key).toMatch(/^[0-9a-f]{16}:(0|[1-9]\d*)$/);
          expect(key).toBe(expectedKey(messageId, index));
        }

        for (const x of frames) {
          for (const y of frames) {
            const sameMessage =
              sameBytes(x.header.messageId, y.header.messageId) &&
              x.header.index === y.header.index;
            expect(frameKey(x) === frameKey(y)).toBe(sameMessage);
          }
        }
      }),
      PARAMS,
    );
  });
});
