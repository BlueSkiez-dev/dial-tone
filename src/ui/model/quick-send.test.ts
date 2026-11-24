import { beforeAll, describe, expect, it } from "vitest";
import {
  GROUP_KEY_LEN,
  importGroupKey,
  newMessageId,
  sealBody,
} from "../../protocol/index";
import {
  buildQuickWire,
  type QuickDeps,
  type QuickRequest,
  type QuickType,
} from "./quick-send";

const POS = { lat: 12.34, lon: -45.67, accuracyM: 10 };
let key: CryptoKey;

beforeAll(async () => {
  const k = await importGroupKey(
    Uint8Array.from({ length: GROUP_KEY_LEN }, (_, i) => i + 1),
  );
  if (!k.ok) throw new Error("key import failed");
  key = k.value;
});

function req(
  type: QuickType,
  mode: "open" | "locked",
  extra: Partial<QuickRequest> = {},
): QuickRequest {
  return {
    type,
    note: "",
    mode,
    ...(type === "location" ? { position: POS } : {}),
    ...(mode === "locked" ? { key } : {}),
    ...extra,
  };
}

/** Real dependencies wrapped with call counters. */
function counted() {
  const calls = { seal: 0, id: 0, rng: 0 };
  const deps: QuickDeps = {
    sealBody: (...a) => {
      calls.seal += 1;
      return sealBody(...a);
    },
    newMessageId: (rng) => {
      calls.id += 1;
      return newMessageId(rng);
    },
  };
  return { calls, deps };
}

describe("buildQuickWire size table", () => {
  const rows: [QuickType, "open" | "locked", number][] = [
    ["sos", "open", 12],
    ["sos", "locked", 12],
    ["safe", "open", 12],
    ["safe", "locked", 28],
    ["location", "open", 19],
    ["location", "locked", 35],
  ];
  for (const [type, mode, len] of rows) {
    it(`${type} ${mode} builds ${len} wire bytes`, async () => {
      const r = await buildQuickWire(req(type, mode), counted().deps);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.wire.length).toBe(len);
    });
  }
});

describe("buildQuickWire errors", () => {
  it("TOO_LONG leaves every injected dependency at zero calls", async () => {
    for (const [type, mode] of [
      ["sos", "open"],
      ["safe", "open"],
      ["safe", "locked"],
      ["location", "locked"],
    ] as const) {
      const { calls, deps } = counted();
      const r = await buildQuickWire(
        req(type, mode, { note: "x".repeat(200) }),
        deps,
      );
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("TOO_LONG");
      expect(calls).toEqual({ seal: 0, id: 0, rng: 0 });
    }
  });

  it("SEAL_FAILED builds nothing when the seal fails", async () => {
    const deps: QuickDeps = {
      sealBody: async () => ({
        ok: false,
        error: { code: "SEAL_FAILED" },
      }),
    } as unknown as QuickDeps;
    const r = await buildQuickWire(req("safe", "locked"), deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SEAL_FAILED");
    expect("value" in r).toBe(false);
  });

  it("SEAL_FAILED for a Locked SAFE with no key, without sealing", async () => {
    const { calls, deps } = counted();
    const r = await buildQuickWire(
      { type: "safe", note: "", mode: "locked" },
      deps,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SEAL_FAILED");
    expect(calls.seal).toBe(0);
  });

  it("SOS_NOT_SEALABLE for a flagged SOS, with no dependency calls", async () => {
    const { calls, deps } = counted();
    const r = await buildQuickWire(
      req("sos", "locked", { sealRequested: true }),
      deps,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SOS_NOT_SEALABLE");
    expect(calls).toEqual({ seal: 0, id: 0, rng: 0 });
  });

  it("never returns SOS_NOT_SEALABLE for SAFE or LOCATION with the same flag", async () => {
    for (const type of ["safe", "location"] as const) {
      const r = await buildQuickWire(
        req(type, "locked", { sealRequested: true }),
        counted().deps,
      );
      expect(r.ok).toBe(true);
    }
  });
});
