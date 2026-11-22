import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Screw } from "./Chassis";
import "./Sheet.css";

export interface SheetButton {
  label: string;
  onClick?: () => void;
  /**
   * Secondary only: also close the Sheet after `onClick`. Default true
   * (requirement 12.9: the secondary button closes the Sheet).
   */
  closes?: boolean;
  /**
   * Disabled: keeps its label and its place in the focus order (`aria-disabled`, not the
   * native attribute, so the reason stays reachable) and ignores activation.
   */
  disabled?: boolean;
  /** Ids of the visible texts that explain the state, for `aria-describedby`. */
  describedBy?: string;
}

export interface SheetProps {
  /** Small caps line above the title, e.g. "Welcome · 1 / 3". */
  kicker: string;
  title: string;
  /** Body paragraphs and lists. */
  children?: ComponentChildren;
  /** The glass or icon panel between the body and the buttons (Figma 346 x 132). */
  art?: ComponentChildren;
  /** The art is an icon on the plate, with no glass panel (Install, Onboarding 3). */
  artPlain?: boolean;
  /** Light button on the left. */
  secondary?: SheetButton;
  /** Dark button on the right. */
  primary: SheetButton;
  /** Called on Escape and after the secondary button. */
  onClose: () => void;
  /** Page dots under the buttons: the lit step (1 to 3) of 3. Onboarding only (Figma 270:37). */
  step?: 1 | 2 | 3;
  /** Name for the Figma type, used by the Gallery and tests (`data-sheet`). */
  type?: string;
  /** Which button takes the focus when the Sheet opens. Default the primary button. */
  initialFocus?: "primary" | "secondary" | "field";
  /** When this value changes while open, the focus moves to `initialFocus` again. */
  focusKey?: string;
  /** A tap on the scrim calls `onClose`, the same path as Escape. Default false. */
  scrimCloses?: boolean;
  /** Controls under the button row, e.g. a link. */
  footer?: ComponentChildren;
}

/**
 * Next focus index for a Tab key press inside the trap. `current` is -1 when focus
 * is outside the Sheet's own controls. Pure, so the trap is testable without a DOM.
 */
export function nextTrapIndex(
  count: number,
  current: number,
  backwards: boolean,
): number {
  if (count <= 0) return -1;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards) return current === 0 ? count - 1 : current - 1;
  return current === count - 1 ? 0 : current + 1;
}

const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]";

/**
 * What a press of a Sheet button does. Pure, so tests can follow the path without a DOM.
 * Pass `onClose` for the secondary button: it closes after `onClick` unless `closes` is
 * false. A disabled button does nothing.
 */
export function pressButton(
  button: SheetButton | undefined,
  onClose?: () => void,
): void {
  if (!button || button.disabled) return;
  button.onClick?.();
  if (onClose && button.closes !== false) onClose();
}

const INITIAL_FOCUS = {
  primary: ".sheet-button-primary",
  secondary: ".sheet-button-secondary",
  field: "input",
} as const;

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !el.hasAttribute("disabled") && el.getAttribute("tabindex") !== "-1",
  );
}

/**
 * Sheet (Figma 270:345): a screwed sub-panel that slides up over a 45% scrim with a 3 px
 * blur. Traps focus, closes on Escape and on the secondary button. The slide is dropped
 * under reduced motion (Sheet.css).
 */
export function Sheet(props: SheetProps) {
  const {
    kicker,
    title,
    children,
    art,
    artPlain,
    secondary,
    primary,
    onClose,
    step,
    type,
    initialFocus = "primary",
    focusKey,
    scrimCloses = false,
    footer,
  } = props;
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous && typeof previous.focus === "function") previous.focus();
    };
  }, []);

  // Runs after the effect above, so `previous` is the element outside the Sheet.
  // Refocus only when the Sheet opens or `focusKey` changes.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    // Default: the primary button, as the safest start.
    const target = el.querySelector<HTMLElement>(INITIAL_FOCUS[initialFocus]);
    const items = focusables(el);
    (target ?? items[items.length - 1] ?? el).focus();
  }, [focusKey]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
      return;
    }
    if (e.key !== "Tab") return;
    const el = panel.current;
    if (!el) return;
    const items = focusables(el);
    e.preventDefault();
    const next = nextTrapIndex(
      items.length,
      items.indexOf(document.activeElement as HTMLElement),
      e.shiftKey,
    );
    (items[next] ?? el).focus();
  };

  const onSecondary = () => pressButton(secondary, onClose);
  const onPrimary = () => pressButton(primary);

  return (
    <div class="sheet-layer">
      {/* Decorative scrim; Escape on the dialog is the keyboard path. */}
      <div
        class="sheet-scrim"
        aria-hidden="true"
        onClick={scrimCloses ? () => closeRef.current() : undefined}
      />
      <div
        ref={panel}
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        data-sheet={type}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <Screw class="sheet-screw sheet-screw-left" rotate={12} />
        <Screw class="sheet-screw sheet-screw-right" rotate={41} />
        <span class="sheet-grip" aria-hidden="true" />
        <div
          class="sheet-content"
          data-art={art && !artPlain ? "glass" : art ? "plain" : undefined}
        >
          <p class="sheet-kicker">{kicker}</p>
          <h2 class="sheet-title" id="sheet-title">
            {title}
          </h2>
          {art ? (
            <div class={artPlain ? "sheet-art sheet-art-plain" : "sheet-art"}>
              {art}
            </div>
          ) : null}
          <div class="sheet-body">{children}</div>
          <div class="sheet-buttons" data-count={secondary ? 2 : 1}>
            {secondary ? (
              <button
                type="button"
                class="sheet-button sheet-button-secondary"
                aria-disabled={secondary.disabled ? "true" : undefined}
                aria-describedby={secondary.describedBy}
                onClick={onSecondary}
              >
                {secondary.label}
              </button>
            ) : null}
            <button
              type="button"
              class="sheet-button sheet-button-primary"
              aria-disabled={primary.disabled ? "true" : undefined}
              aria-describedby={primary.describedBy}
              onClick={onPrimary}
            >
              {primary.label}
            </button>
          </div>
          {footer}
          {step ? (
            <div class="sheet-dots" aria-hidden="true">
              {[1, 2, 3].map((n) => (
                <span key={n} class="sheet-dot" data-on={n === step} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
