/**
 * Test seam for WebCrypto (crypto design, "Test seam for WebCrypto").
 *
 * Test-only. Production code reads `globalThis.crypto.subtle` on every call,
 * so stubbing the global `crypto` is seen without an injected parameter
 * (crypto Requirement 19.7). This file sits in a sub-folder because
 * `src/protocol/layering.test.ts` scans only the top level of `src/protocol`
 * and this file names `subtle`.
 */
import { vi } from "vitest";

export type SubtleMethod = "importKey" | "encrypt" | "decrypt" | "digest";

export interface SubtleCall {
  readonly method: SubtleMethod;
  readonly args: readonly unknown[];
}

export interface RecordingCrypto {
  /** Every call to the four methods, in call order. Args are the references passed in. */
  calls: SubtleCall[];
  /** Puts back the `crypto` object seen at install time. Safe to call twice. */
  restore(): void;
}

const METHODS: readonly SubtleMethod[] = [
  "importKey",
  "encrypt",
  "decrypt",
  "digest",
];

type Forward = (...args: unknown[]) => Promise<unknown>;

function install(failing: SubtleMethod | null): RecordingCrypto {
  const real = globalThis.crypto;
  const realSubtle = real.subtle;
  const calls: SubtleCall[] = [];

  const subtle: Record<SubtleMethod, Forward> = {} as Record<
    SubtleMethod,
    Forward
  >;
  for (const method of METHODS) {
    subtle[method] = (...args: unknown[]): Promise<unknown> => {
      calls.push({ method, args });
      if (method === failing) {
        // Real WebCrypto reports failure as a rejected promise, not a throw.
        return Promise.reject(
          new DOMException(`stubbed ${method} failure`, "OperationError"),
        );
      }
      const target = realSubtle[method] as unknown as Forward;
      return Reflect.apply(target, realSubtle, args) as Promise<unknown>;
    };
  }

  const wrapper = {
    // Bound so the real method keeps its `this` (an unbound call throws Illegal invocation).
    getRandomValues: real.getRandomValues.bind(real),
    subtle,
  };

  vi.stubGlobal("crypto", wrapper);

  let restored = false;
  return {
    calls,
    restore(): void {
      if (restored) return;
      restored = true;
      vi.stubGlobal("crypto", real);
    },
  };
}

/** Records `importKey`, `encrypt`, `decrypt` and `digest`, and forwards each to the real `crypto.subtle`. */
export function installRecordingCrypto(): RecordingCrypto {
  return install(null);
}

/**
 * Like `installRecordingCrypto()`, but `method` returns a rejected promise
 * (a DOMException named OperationError). The call is still recorded. The
 * other three methods forward to the real `crypto.subtle`.
 */
export function failingSubtle(method: SubtleMethod): RecordingCrypto {
  return install(method);
}
