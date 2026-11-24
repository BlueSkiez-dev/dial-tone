import { useEffect, useReducer, useRef } from "preact/hooks";
import { type PwaHooks, Screen } from "./components/Screen";
import type { Controller } from "./controller";
import type { UiTransport } from "./transport-seam";

export interface LiveAppProps {
  controller: Controller;
  transport: UiTransport;
  /** Hooks for the PWA runtime (task 5.3). */
  pwa?: PwaHooks;
}

function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** The live screen: re-renders whenever the controller notifies. */
export function LiveApp({ controller, transport, pwa }: LiveAppProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const state = controller.getState();
  const rendered = useRef(state);
  rendered.current = state;
  const newest = state.tape[state.tape.length - 1]?.id ?? null;
  const seen = useRef(newest);
  const fresh = useRef<string | null>(null);
  if (newest !== seen.current) {
    seen.current = newest;
    fresh.current = newest;
  }

  useEffect(() => {
    const off = controller.subscribe(() => bump(0));
    // A change between the first render and this subscribe (the start-up group load can
    // finish there) notified nobody: render once more so it is not lost.
    if (controller.getState() !== rendered.current) bump(0);
    return off;
  }, [controller]);
  // A hidden page or a lost focus ends an SOS hold (quick-actions 6.x, 17.1).
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") controller.sosCancel();
    };
    const onBlur = () => controller.sosCancel();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("blur", onBlur);
    };
  }, [controller]);
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  return (
    <Screen
      state={state}
      now={controller.now()}
      actions={controller}
      source={transport.analyser}
      reducedMotion={prefersReducedMotion()}
      freshId={fresh.current}
      pwa={pwa}
    />
  );
}
