import { useEffect, useRef } from "preact/hooks";
import { copy } from "../copy";
import { CONFIRM_MS, type GuardState } from "../model/sos-hold";
import "./SosConfirm.css";

export interface SosConfirmProps {
  /** `state.sos`. The card exists only while `confirmUntil !== null`. */
  sos: GuardState;
  /** `Controller.sosConfirm`. */
  onSend: () => void;
  /** Clock time, to start the countdown bar at the time that is left. */
  now: number;
}

export const SOS_NOTICE_ID = "sos-open-notice";

/** Time left in the window, clamped to 0..CONFIRM_MS. */
export function confirmRemainingMs(confirmUntil: number, now: number): number {
  return Math.min(CONFIRM_MS, Math.max(0, confirmUntil - now));
}

/**
 * The SOS card (Figma 321:35): Send SOS now, the open notice, the honesty text and the
 * hold tip. It is absolutely positioned above the SOS slot, so nothing reflows. The
 * Controller closes the window at CONFIRM_MS; the bar only shows the time that is left.
 *
 * Announcing: the open and close are announced through the Status_Window live region
 * (flash keys `sos-confirm-open`, `sos-confirm-open-locked` and `sos-confirm-closed`),
 * so this card has no live region of its own and nothing is read twice.
 */
export function SosConfirm({ sos, onSend, now }: SosConfirmProps) {
  const sendRef = useRef<HTMLButtonElement>(null);
  const open = sos.confirmUntil !== null;
  const byKey = sos.confirmBy === "key";

  // Focus Send now when a key press opened the window. Put focus back on the element that
  // had it when the card goes away, so a keyboard user is not dropped on the page.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    if (byKey) sendRef.current?.focus();
    return () => {
      const active = document.activeElement;
      const lost = active === null || active === document.body;
      const inCard = sendRef.current !== null && active === sendRef.current;
      if ((lost || inCard) && before?.isConnected) before.focus();
    };
  }, [open, byKey]);

  if (sos.confirmUntil === null) return null;
  const remaining = confirmRemainingMs(sos.confirmUntil, now);
  return (
    <div class="sos-card" data-confirm-by={sos.confirmBy ?? undefined}>
      <button
        ref={sendRef}
        type="button"
        class="sos-card__send"
        aria-describedby={SOS_NOTICE_ID}
        onClick={() => onSend()}
      >
        {copy.quick.sendNow}
      </button>
      <p class="sos-card__notice" id={SOS_NOTICE_ID}>
        {copy.quick.sosOpen}
      </p>
      <p class="sos-card__text">{copy.quick.sosHonesty}</p>
      <p class="sos-card__text">{copy.quick.sosHoldTip}</p>
      <span
        class="sos-card__timer"
        aria-hidden="true"
        key={sos.confirmUntil}
        style={{ "--confirm-left": `${remaining}ms` }}
      />
    </div>
  );
}
