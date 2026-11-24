import { describe, expect, it } from "vitest";
import { decodeLocation, encodeLocation } from "./location";

const N = 16_777_215;

function enc(lat: number, lon: number, accuracyM?: number, note?: Uint8Array) {
  const r = encodeLocation({ lat, lon, accuracyM, note });
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

function dec(body: Uint8Array) {
  const r = decodeLocation(body);
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

describe("location codec", () => {
  it("round-trips the poles exactly", () => {
    const north = dec(enc(90, 0));
    const south = dec(enc(-90, 0));
    expect(north.lat).toBe(90);
    expect(south.lat).toBe(-90);
  });

  it("round-trips the 180-degree meridian exactly", () => {
    expect(dec(enc(0, 180)).lon).toBe(180);
    expect(dec(enc(0, -180)).lon).toBe(-180);
  });

  it("round-trips (0,0) within one quantisation step", () => {
    const d = dec(enc(0, 0));
    expect(Math.abs(d.lat)).toBeLessThanOrEqual(180 / N);
    expect(Math.abs(d.lon)).toBeLessThanOrEqual(360 / N);
  });

  it("decodes lat24 = N to exactly 90 and lon24 = N to exactly 180", () => {
    const body = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0]);
    const d = dec(body);
    expect(d.lat).toBe(90);
    expect(d.lon).toBe(180);
  });

  it("decodes zero fields to -90 and -180", () => {
    const d = dec(new Uint8Array(7));
    expect(d.lat).toBe(-90);
    expect(d.lon).toBe(-180);
  });

  it("clamps negative accuracy to 0 and rounds up otherwise", () => {
    expect(dec(enc(1, 1, -5)).accuracyM).toBe(0);
    expect(dec(enc(1, 1, 12.2)).accuracyM).toBe(13);
    expect(dec(enc(1, 1, 1000)).accuracyM).toBe(255);
    expect(dec(enc(1, 1)).accuracyM).toBe(255);
  });

  it("encodes the body as 7 bytes plus the Note", () => {
    const note = new TextEncoder().encode("hé");
    expect(enc(1, 2, 3, note).length).toBe(7 + note.length);
  });

  it("returns a Note copy that does not alias the input", () => {
    const body = enc(5, 5, 5, new TextEncoder().encode("abc"));
    const d = dec(body);
    expect(d.note.buffer).not.toBe(body.buffer);
    body[7] = 0x7a;
    expect(new TextDecoder().decode(d.note)).toBe("abc");
  });

  it("rejects bad latitude before bad longitude", () => {
    const r = encodeLocation({ lat: 91, lon: 181 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_LATITUDE");
    const r2 = encodeLocation({ lat: 0, lon: 181 });
    if (!r2.ok) expect(r2.error.code).toBe("BAD_LONGITUDE");
  });

  it("returns BODY_TOO_SHORT under 7 bytes", () => {
    const r = decodeLocation(new Uint8Array(6));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BODY_TOO_SHORT");
  });
});
