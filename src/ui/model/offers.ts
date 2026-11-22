/**
 * Pure Pending_Offer rules of the crypto spec (Requirements 5 and 7).
 * No WebCrypto, no I/O. Check words are computed by the group service
 * after this reducer decides (design: "Offer rules").
 */

export interface OfferBytes {
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
}

export interface OfferState {
  readonly pending: null | OfferBytes;
  /** Key_Offer_Sheet shows the ignored-offer line (Requirement 7.2). */
  readonly ignoredNote: boolean;
}

export interface ActiveRef {
  readonly key: Uint8Array;
  readonly nameBytes: Uint8Array;
}

export type OfferSlip = "key-offer" | "key-offer-same" | "none";

export type OfferEvent =
  | { type: "heard"; offer: OfferBytes; active: ActiveRef | null }
  | { type: "ignore" }
  | { type: "join-done" }
  | { type: "power-off" }
  | { type: "sheet-closed" };

export const NO_OFFER: OfferState = { pending: null, ignoredNote: false };

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Same Group only when all key bytes and all name bytes are equal, byte for
 * byte. No normalisation, no case folding, no message IDs (Requirement 7.7).
 */
export function sameGroup(a: ActiveRef, b: ActiveRef): boolean {
  return sameBytes(a.key, b.key) && sameBytes(a.nameBytes, b.nameBytes);
}

export function reduceOffers(
  s: OfferState,
  ev: OfferEvent,
): { state: OfferState; slip: OfferSlip } {
  switch (ev.type) {
    case "heard": {
      const { offer, active } = ev;
      // 1. Repeat of the Pending_Offer: nothing changes, nothing prints (7.1).
      if (s.pending !== null && sameGroup(s.pending, offer)) {
        return { state: s, slip: "none" };
      }
      // 2. The Active_Group's own key: no offer change (7.4).
      if (active !== null && sameGroup(active, offer)) {
        return { state: s, slip: "key-offer-same" };
      }
      // 3. A different offer while one is pending: keep the first (7.2, 7.3).
      if (s.pending !== null) {
        return {
          state: { pending: s.pending, ignoredNote: true },
          slip: "key-offer",
        };
      }
      // 4. A new Pending_Offer (5.1). Copies, so later edits to the frame
      // bytes cannot change what the sheet shows.
      return {
        state: {
          pending: {
            key: offer.key.slice(),
            nameBytes: offer.nameBytes.slice(),
          },
          ignoredNote: false,
        },
        slip: "key-offer",
      };
    }
    case "ignore":
    case "join-done":
    case "power-off":
      return { state: NO_OFFER, slip: "none" };
    case "sheet-closed":
      // Clears only the note (7.8). Closing the Key_Offer_Sheet itself goes
      // through `ignore` or `join-done`, which also drop the offer.
      return {
        state: s.ignoredNote ? { pending: s.pending, ignoredNote: false } : s,
        slip: "none",
      };
  }
}
