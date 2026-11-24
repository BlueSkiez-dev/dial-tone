/**
 * Component tests for the quick-actions UI (task 11.4): QuickKeys, SosButton, SosConfirm,
 * the MessageWell Stamp, the StatusWindow Cancel_Control, the soft TransmitKey and the quick
 * slips. Node environment, no DOM: markup through `renderToString`, handlers by calling the
 * function components and walking the vnode tree (as TransmitKey.test.ts does).
 *
 * **Validates: Requirements 5.8, 5.12, 5.13, 8.14, 8.15, 15.2, 15.4, 17.1, 17.2, 17.6, 21.5, 23.2, 23.4, 23.5, 23.7, 23.10**
 */
import { readFileSync } from "node:fs";
import { h, type VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { compassPoint } from "../../protocol/index";
import { copy } from "../copy";
import { formatCoords, formatDistance } from "../model/near";
import { initialState, reduce } from "../model/reducer";
import { CONFIRM_MS, type GuardState, IDLE_GUARD } from "../model/sos-hold";
import { STALE_MS, type Staging } from "../model/staging";
import { statusView } from "../model/status";
import type { Slip as SlipModel } from "../model/tape";
import { wellView } from "../model/well";
import { MessageWell, stampOf, type WellStamp } from "./MessageWell";
import {
  QUICK_LOCATION_DESC_ID,
  QUICK_SAFE_DESC_ID,
  QuickKeys,
} from "./QuickKeys";
import { Slip } from "./Slip";
import {
  SOS_RING_CIRCUMFERENCE,
  SOS_TIP_ID,
  SosButton,
  type SosButtonProps,
} from "./SosButton";
import { confirmRemainingMs, SOS_NOTICE_ID, SosConfirm } from "./SosConfirm";
import { HINT_ID, StatusWindow } from "./StatusWindow";
import { TransmitKey } from "./TransmitKey";

const read = (f: string) => readFileSync(`src/ui/components/${f}`, "utf8");

type AnyProps = Record<string, unknown> & { children?: unknown };
type Node = VNode<AnyProps>;

/** Depth-first search of a vnode tree. Function components without hooks are expanded. */
function findAll(node: unknown, pred: (n: Node) => boolean): Node[] {
  const out: Node[] = [];
  const visit = (x: unknown): void => {
    if (x === null || x === undefined || typeof x !== "object") return;
    if (Array.isArray(x)) {
      for (const y of x) visit(y);
      return;
    }
    const n = x as Node;
    if (n.props === undefined) return;
    if (pred(n)) out.push(n);
    if (typeof n.type === "function") {
      try {
        visit((n.type as (p: AnyProps) => unknown)(n.props));
      } catch {
        // A component that needs the Preact runtime (hooks) is skipped.
      }
    }
    visit(n.props.children);
  };
  visit(node);
  return out;
}
const byClass = (cls: string) => (n: Node) =>
  typeof n.type === "string" &&
  String(n.props.class ?? "")
    .split(" ")
    .includes(cls);
const only = (nodes: Node[]): Node => {
  expect(nodes).toHaveLength(1);
  return nodes[0] as Node;
};

const ev = (extra: Record<string, unknown> = {}) => ({
  preventDefault: vi.fn(),
  ...extra,
});

describe("QuickKeys", () => {
  const render = (p: Parameters<typeof QuickKeys>[0] = {}) =>
    renderToString(h(QuickKeys, p));

  it("names the keys from copy.quick and describes each one", () => {
    const html = render();
    expect(html).toContain(`<span>${copy.quick.safeKey}</span>`);
    expect(html).toContain(`<span>${copy.quick.locationKey}</span>`);
    expect(html).toContain(`aria-describedby="${QUICK_SAFE_DESC_ID}"`);
    expect(html).toContain(`aria-describedby="${QUICK_LOCATION_DESC_ID}"`);
    // Each description id exists once and says that Transmit sends.
    for (const [id, text] of [
      [QUICK_SAFE_DESC_ID, copy.quick.stagedSafe],
      [QUICK_LOCATION_DESC_ID, copy.quick.stagedLocation],
    ] as const) {
      expect(html.match(new RegExp(`id="${id}"`, "g"))).toHaveLength(1);
      expect(html).toContain(`>${text}<`);
      expect(text).toContain("Transmit sends it");
    }
  });

  it("sets aria-pressed on the staged key only", () => {
    const pressed = (p: "safe" | "location" | null) =>
      [...render({ pressed: p }).matchAll(/aria-pressed="(\w+)"/g)].map(
        (m) => m[1],
      );
    expect(pressed(null)).toEqual(["false", "false"]);
    expect(pressed("safe")).toEqual(["true", "false"]);
    expect(pressed("location")).toEqual(["false", "true"]);
  });

  it("sets aria-busy on Location only while reading", () => {
    expect(render({ busy: true })).toContain('aria-busy="true"');
    expect(render({ busy: false })).not.toContain('aria-busy="true"');
    // aria-busy is never on the I'm safe key.
    const safeButton = render({ busy: true }).split("<button")[1] ?? "";
    expect(safeButton).not.toContain("aria-busy");
  });

  it("disables both keys when disabled", () => {
    expect(render({ disabled: true }).match(/\sdisabled/g)).toHaveLength(2);
    expect(render({}).match(/\sdisabled/g)).toBeNull();
  });

  it("calls onSafe and onLocation from the right key", () => {
    const onSafe = vi.fn();
    const onLocation = vi.fn();
    const keys = findAll(
      QuickKeys({ onSafe, onLocation }),
      byClass("quick-key"),
    );
    expect(keys).toHaveLength(2);
    (keys[0]?.props.onClick as (() => void) | undefined)?.();
    expect(onSafe).toHaveBeenCalledTimes(1);
    expect(onLocation).not.toHaveBeenCalled();
    (keys[1]?.props.onClick as (() => void) | undefined)?.();
    expect(onLocation).toHaveBeenCalledTimes(1);
  });

  it("has no Cancel key of its own: StatusWindow carries the only Cancel", () => {
    const out = render({ busy: true });
    expect(out).not.toContain("quick-cancel");
    expect(out).not.toContain(copy.quick.cancelName);
  });

  it("keeps a 44 px hit area through the ::after overlay", () => {
    const css = read("QuickKeys.css");
    const after = /\.quick-key::after\s*{([^}]*)}/.exec(css)?.[1] ?? "";
    expect(after).toMatch(/min-width:\s*44px/);
    expect(after).toMatch(/min-height:\s*44px/);
    expect(css).toMatch(/\.quick-key\s*{[^}]*height:\s*40px/);
  });
});

describe("SosButton", () => {
  const buttonOf = (p: SosButtonProps) =>
    only(findAll(SosButton(p), byClass("sos-button")));
  const call = (n: Node, key: string, e: unknown = ev()) =>
    (n.props[key] as (e: unknown) => void)(e);

  it("has the name, a description with the hold tip and no click send", () => {
    const html = renderToString(h(SosButton, { state: "default" }));
    expect(html).toContain('aria-label="SOS, hold 2 seconds to send"');
    expect(html).toContain(`aria-describedby="${SOS_TIP_ID}"`);
    expect(html).toContain(`id="${SOS_TIP_ID}"`);
    const withHint = renderToString(
      h(SosButton, { state: "default", describedBy: HINT_ID }),
    );
    expect(withHint).toContain(`aria-describedby="${HINT_ID} ${SOS_TIP_ID}"`);
  });

  it("forwards pointer events to the Controller guard", () => {
    const onPointer = vi.fn();
    const b = buttonOf({ state: "default", onPointer });
    call(b, "onPointerDown", { button: 0 });
    call(b, "onPointerUp");
    call(b, "onPointerLeave");
    call(b, "onPointerCancel");
    call(b, "onClick");
    expect(onPointer.mock.calls.map((c) => c[0])).toEqual([
      "down",
      "up",
      "cancel",
      "cancel",
      "click",
    ]);
  });

  it("ignores a non-primary pointer button and a disabled button", () => {
    const onPointer = vi.fn();
    call(buttonOf({ state: "default", onPointer }), "onPointerDown", {
      button: 2,
    });
    call(buttonOf({ state: "disabled", onPointer }), "onPointerDown", {
      button: 0,
    });
    expect(onPointer).not.toHaveBeenCalled();
    expect(renderToString(h(SosButton, { state: "disabled" }))).toMatch(
      /<button[^>]*\sdisabled/,
    );
  });

  it("maps Space and Enter to down, repeat and up, and prevents the default", () => {
    const onKey = vi.fn();
    const b = buttonOf({ state: "default", onKey });
    for (const key of [" ", "Enter"]) {
      const down = ev({ key, repeat: false });
      const rep = ev({ key, repeat: true });
      const up = ev({ key });
      call(b, "onKeyDown", down);
      call(b, "onKeyDown", rep);
      call(b, "onKeyUp", up);
      for (const e of [down, rep, up]) {
        expect(e.preventDefault).toHaveBeenCalledTimes(1);
      }
    }
    expect(onKey.mock.calls.map((c) => c[0])).toEqual([
      "down",
      "repeat",
      "up",
      "down",
      "repeat",
      "up",
    ]);
    const other = ev({ key: "a", repeat: false });
    call(b, "onKeyDown", other);
    expect(other.preventDefault).not.toHaveBeenCalled();
    expect(onKey).toHaveBeenCalledTimes(6);
  });

  it("suppresses the context menu", () => {
    const e = ev();
    call(buttonOf({ state: "default" }), "onContextMenu", e);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("fills the ring by progress while holding, clamped, and not otherwise", () => {
    const ring = (state: SosButtonProps["state"], progress: number) => {
      const html = renderToString(h(SosButton, { state, progress }));
      return {
        fill: /data-fill="([\d.]+)"/.exec(html)?.[1],
        dash: Number(/stroke-dasharray="([\d.]+) /.exec(html)?.[1]),
      };
    };
    const half = ring("holding", 0.5);
    expect(half.fill).toBe("0.500");
    expect(half.dash).toBeCloseTo(SOS_RING_CIRCUMFERENCE / 2, 1);
    expect(ring("holding", 3).fill).toBe("1.000");
    expect(ring("holding", -1).fill).toBe("0.000");
    expect(ring("default", 0.7).fill).toBe("0.000");
  });

  it("turns off selection and touch callout", () => {
    const css = read("SosButton.css");
    expect(css).toMatch(/user-select:\s*none/);
    expect(css).toMatch(/-webkit-touch-callout:\s*none/);
  });
});

describe("SosConfirm", () => {
  const open = (by: "key" | "pointer", until = 5000): GuardState => ({
    ...IDLE_GUARD,
    confirmUntil: until,
    confirmBy: by,
  });
  const render = (sos: GuardState, now = 0) =>
    renderToString(h(SosConfirm, { sos, onSend: () => {}, now }));

  it("renders nothing while the window is closed, and Send now while open", () => {
    expect(render(IDLE_GUARD)).toBe("");
    const html = render(open("pointer"));
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(`>${copy.quick.sendNow}<`);
  });

  it("shows the notice, then sosHonesty, then sosHoldTip, after Send now", () => {
    const html = render(open("pointer"));
    const at = [
      copy.quick.sendNow,
      copy.quick.sosOpen,
      copy.quick.sosHonesty,
      copy.quick.sosHoldTip,
    ].map((t) => html.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("describes Send now by the notice, which is visible text", () => {
    const html = render(open("pointer"));
    expect(html).toContain(`aria-describedby="${SOS_NOTICE_ID}"`);
    expect(html).toMatch(
      new RegExp(`id="${SOS_NOTICE_ID}"[^>]*>${copy.quick.sosOpen}<`),
    );
  });

  it("has no live region of its own and no red Token", () => {
    const html = render(open("pointer"));
    expect(html).not.toMatch(/aria-live|role="(alert|status)"/);
    expect(read("SosConfirm.tsx") + read("SosConfirm.css")).not.toMatch(
      /--sos|--print-sos|--phosphor/,
    );
  });

  it("starts the countdown bar at the time that is left", () => {
    expect(confirmRemainingMs(5000, 0)).toBe(CONFIRM_MS);
    expect(confirmRemainingMs(5000, 2000)).toBe(3000);
    expect(confirmRemainingMs(5000, 9000)).toBe(0);
    expect(confirmRemainingMs(5000, -9000)).toBe(CONFIRM_MS);
    expect(render(open("pointer"), 2000)).toContain("--confirm-left:3000ms");
    expect(render(open("pointer"), 0)).toContain("--confirm-left:5000ms");
  });

  it("records how the window was opened, and focuses Send now only after a key open", () => {
    expect(render(open("key"))).toContain('data-confirm-by="key"');
    expect(render(open("pointer"))).toContain('data-confirm-by="pointer"');
    // The effect runs in a browser only; the source pins the condition.
    const src = read("SosConfirm.tsx");
    expect(src).toMatch(/const byKey = sos\.confirmBy === "key"/);
    expect(src).toMatch(/if \(byKey\) sendRef\.current\?\.focus\(\)/);
    // Focus goes back when the card closes, so a keyboard user is not dropped.
    expect(src).toMatch(/before\?\.isConnected\) before\.focus\(\)/);
  });
});

describe("MessageWell Stamp", () => {
  const well = (stamp: WellStamp | null) =>
    renderToString(
      h(MessageWell, {
        value: "",
        onInput: () => {},
        meter: wellView("", null, "open").meter,
        airtimeMs: null,
        stamp,
      }),
    );
  const loc = (position: boolean): Staging => ({
    type: "location",
    position: position ? { lat: 1, lon: 2, accuracyM: 5, readAt: 0 } : null,
    reading: !position,
    readId: 1,
    tappedAt: 0,
    stale: false,
  });

  it("stampOf is null without staging, and has no age for I'm safe or before a fix", () => {
    expect(stampOf(null, 0)).toBeNull();
    expect(stampOf({ type: "safe" }, 99)).toEqual({ kind: "safe" });
    expect(stampOf(loc(false), 99)).toEqual({ kind: "location" });
  });

  it("stampOf gives the age text and the stale flag at the STALE_MS edge", () => {
    expect(stampOf(loc(true), 30_000)).toEqual({
      kind: "location",
      ageText: copy.quick.ageNow,
      stale: false,
    });
    expect(stampOf(loc(true), 120_000)).toMatchObject({
      ageText: copy.quick.ageMinutes(2),
      stale: false,
    });
    expect(stampOf(loc(true), STALE_MS - 1)?.stale).toBe(false);
    expect(stampOf(loc(true), STALE_MS)?.stale).toBe(true);
    const flagged = { ...loc(true), stale: true } as Staging;
    expect(stampOf(flagged, 0)?.stale).toBe(true);
  });

  it("renders no Stamp without one, and the clear button is named", () => {
    expect(well(null)).not.toContain("stamp");
    const html = well({ kind: "safe" });
    expect(html).toContain('data-kind="safe"');
    expect(html).toContain(`>${copy.quick.stampSafe}<`);
    expect(html).toContain(`aria-label="${copy.quick.clearName}"`);
    expect(html).toMatch(/<button[^>]*class="stamp__clear"/);
    expect(html).not.toContain("stamp__age");
    expect(html).not.toContain("stamp__old");
  });

  it("the fresh Location Stamp shows the age and no Old_Chip", () => {
    const html = well({
      kind: "location",
      ageText: copy.quick.ageMinutes(2),
      stale: false,
    });
    expect(html).toContain(`>${copy.quick.locationKey}<`);
    expect(html).toContain(`>${copy.quick.ageMinutes(2)}<`);
    expect(html).not.toContain("stamp__old");
    expect(html).not.toContain(copy.quick.old);
  });

  it("a Location Stamp before a fix shows no age", () => {
    const html = well({ kind: "location" });
    expect(html).not.toContain("stamp__age");
    expect(html).not.toContain("stamp__old");
  });

  it("the stale Stamp shows the Old_Chip OLD and keeps the age text", () => {
    const html = well({
      kind: "location",
      ageText: copy.quick.ageMinutes(6),
      stale: true,
    });
    expect(html).toContain('data-stale="true"');
    expect(html).toMatch(/<span class="stamp__old">OLD<\/span>/);
    expect(html).toContain(`>${copy.quick.ageMinutes(6)}<`);
    // The age keeps the --ink-2 rule in the stale variant (no override).
    const css = read("MessageWell.css");
    expect(css).not.toMatch(/\[data-stale[^{]*stamp__age/);
    expect(/\.stamp__age\s*{([^}]*)}/.exec(css)?.[1]).toMatch(
      /color:\s*var\(--ink-2\)/,
    );
  });

  it("the clear button calls onClear", () => {
    const onClear = vi.fn();
    const clear = only(
      findAll(
        MessageWell({
          value: "",
          onInput: () => {},
          meter: wellView("", null, "open").meter,
          airtimeMs: null,
          stamp: { kind: "safe", onClear },
        }),
        byClass("stamp__clear"),
      ),
    );
    (clear.props.onClick as () => void)();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("the Stamp text is not part of the field value", () => {
    const html = well({ kind: "safe" });
    expect(html).toMatch(
      /<textarea[^>]*>\s*<\/textarea>|<textarea[^>]*><\/textarea>/,
    );
  });
});

describe("StatusWindow quick parts", () => {
  const base = statusView(initialState(null), 0);
  const render = (view: Partial<typeof base>) =>
    renderToString(
      h(StatusWindow, {
        view: { ...base, ...view },
        power: "on",
        legendOpen: false,
        onCancel: () => {},
      }),
    );
  const on = () => {
    let s = reduce(initialState(null), { type: "power-tap", now: 0 });
    s = reduce(s, { type: "self-test-done", now: 600 });
    return s;
  };

  it("shows the Cancel_Control only while cancelable, as a native button named Cancel finding position", () => {
    const html = render({ cancelable: true, hintKey: "finding" });
    expect(html).toMatch(
      /<button[^>]*class="finding__cancel"[^>]*aria-label="Cancel finding position"[^>]*>Cancel<\/button>|<button[^>]*aria-label="Cancel finding position"[^>]*class="finding__cancel"[^>]*>Cancel<\/button>/,
    );
    expect(html).toContain(copy.quick.finding);
    expect(html).toContain(`id="${HINT_ID}"`);
    expect(render({ cancelable: false })).not.toContain("finding__cancel");
  });

  it("the Cancel_Control is keyboard operable: native, in the tab order, click calls cancelLocate", () => {
    const cancelLocate = vi.fn();
    const view = { ...base, cancelable: true, hintKey: "finding" as const };
    const b = only(
      findAll(
        StatusWindow({
          view,
          power: "on",
          legendOpen: false,
          onCancel: cancelLocate,
        }),
        byClass("finding__cancel"),
      ),
    );
    expect(b.type).toBe("button");
    expect(b.props.type).toBe("button");
    // Enter and Space reach a native button as a click; nothing takes them or the Tab stop.
    for (const k of ["tabIndex", "tabindex", "onKeyDown", "onKeyUp", "role"]) {
      expect(b.props[k], k).toBeUndefined();
    }
    expect(b.props.disabled).toBeUndefined();
    (b.props.onClick as () => void)();
    expect(cancelLocate).toHaveBeenCalledTimes(1);
  });

  it("adds the SOS_Open_Notice line only while sosOpen", () => {
    const withOpen = render({ sosOpen: true, hintKey: "sos-hold" });
    expect(withOpen).toContain(copy.quick.sosOpen);
    expect(render({ sosOpen: false })).not.toContain(copy.quick.sosOpen);
  });

  it("puts the announce text in the live region, not in the visible hint", () => {
    const html = render({ announce: "sos-confirm-open" });
    const region = /<div[^>]*role="status"[^>]*>([\s\S]*)<\/div>/.exec(html);
    expect(region?.[0]).toContain('aria-live="polite"');
    expect(region?.[1]).toContain(
      `<span class="status-announce">${copy.status.hints["sos-confirm-open"]}</span>`,
    );
    expect(render({ announce: null })).not.toContain("status-announce");
  });

  it("keeps the prior hint and readout while the Confirm_Window is open", () => {
    const s = on();
    const before = statusView(s, 1000);
    const flash = { key: "sos-confirm-open", until: 6000 } as const;
    const opened = {
      ...s,
      sos: { ...IDLE_GUARD, confirmUntil: 6000, confirmBy: "pointer" as const },
      flash,
    };
    const during = statusView(opened, 1000);
    expect(during.hintKey).toBe(before.hintKey);
    expect(during.code).toBe(before.code);
    expect(during.sosOpen).toBe(false);
    expect(during.announce).toBe("sos-confirm-open");
    const html = render(during);
    expect(html).toContain(copy.status.hints[before.hintKey]);
    expect(html).not.toContain(copy.quick.sosOpen);
    // After the flash ends the announcement is gone.
    expect(statusView(opened, 6000).announce).toBeNull();
  });
});

describe("TransmitKey soft state", () => {
  const tag = (p: Parameters<typeof TransmitKey>[0]) =>
    renderToString(h(TransmitKey, p)).match(/<button[^>]*>/)?.[0] ?? "";
  const nativeDisabled = /\sdisabled(=|\s|>)/;

  it("is aria-disabled without disabled, and described by the hint id", () => {
    const t = tag({ state: "soft", airtimeMs: 1000, describedBy: HINT_ID });
    expect(t).toContain('aria-disabled="true"');
    expect(t).toContain(`aria-describedby="${HINT_ID}"`);
    expect(t).not.toMatch(nativeDisabled);
  });

  it("stays tappable so the Controller can announce why nothing is sent", () => {
    const onTap = vi.fn();
    const b = TransmitKey({
      state: "soft",
      airtimeMs: 1000,
      describedBy: HINT_ID,
      onTap,
    }) as unknown as Node;
    (b.props.onClick as () => void)();
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it("carries no aria-describedby when truly disabled, default or sending", () => {
    for (const state of ["disabled", "default", "sending"] as const) {
      const t = tag({ state, airtimeMs: 1000, describedBy: HINT_ID });
      expect(t, state).not.toContain("aria-describedby");
      expect(t, state).not.toContain("aria-disabled");
    }
    expect(
      tag({ state: "disabled", airtimeMs: null, describedBy: HINT_ID }),
    ).toMatch(nativeDisabled);
  });
});

describe("quick slips", () => {
  const sent = (extra: Partial<Extract<SlipModel, { kind: "sent" }>>) =>
    ({
      kind: "sent",
      id: "s",
      at: 0,
      text: "",
      bytes: 0,
      mode: "room",
      airtimeMs: 1000,
      ...extra,
    }) as SlipModel;
  const render = (slip: SlipModel) => renderToString(h(Slip, { slip }));
  const place = { lat: 6.4612, lon: 3.4031, accuracyM: 10 };

  it("Sent SOS, I'm safe and Location print the channel they went out on", () => {
    for (const mode of ["room", "call", "quiet"] as const) {
      const others = (["room", "call", "quiet"] as const).filter(
        (m) => m !== mode,
      );
      for (const quick of ["sos", "safe", "location"] as const) {
        const html = render(
          sent({ quick, mode, ...(quick === "location" ? { place } : {}) }),
        );
        expect(html, `${quick} ${mode}`).toContain(`>${mode}<`);
        for (const o of others) {
          expect(html, `${quick} ${mode} not ${o}`).not.toContain(`>${o}<`);
        }
      }
    }
  });

  it("Sent SOS: band, Open_Mark, sosHonesty and never sosHoldTip", () => {
    const html = render(sent({ quick: "sos", text: "need water" }));
    expect(html).toContain("*** SOS ***");
    expect(html).toContain(">Open<");
    expect(html).toContain(copy.quick.sosHonesty);
    expect(html).not.toContain(copy.quick.sosHoldTip);
    expect(html).not.toContain(copy.quick.sosOpen);
  });

  it("Sent SOS while Locked: the SOS_Open_Notice comes before sosHonesty", () => {
    const html = render(sent({ quick: "sos", sosWhileLocked: true }));
    const notice = html.indexOf(copy.quick.sosOpen);
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(html.indexOf(copy.quick.sosHonesty));
    expect(html).not.toContain(copy.quick.sosHoldTip);
  });

  it("Sent I'm safe: the kicker and no location lines", () => {
    const html = render(sent({ quick: "safe" }));
    expect(html).toContain(`>${copy.slip.safeKicker}<`);
    expect(html).not.toContain(copy.quick.locationHonesty);
  });

  it("Sent Location: the coordinates sent, the honesty line and the accuracy rule", () => {
    const html = render(sent({ quick: "location", place }));
    expect(html).toContain(`>${copy.slip.locationKicker}<`);
    expect(html).toContain(formatCoords(place.lat, place.lon));
    expect(html).toContain(copy.quick.locationHonesty);
    expect(html).not.toContain(copy.quick.inaccurate);
    const poor = render(
      sent({ quick: "location", place: { ...place, accuracyM: 255 } }),
    );
    expect(poor).toContain(copy.quick.inaccurate);
  });

  it("Sent Lock_Mark appears for a sealed quick message", () => {
    const html = render(sent({ quick: "safe", group: "Shelter B" }));
    expect(html).toContain(copy.slip.lockedLabel("Shelter B"));
  });

  const heardLoc = (
    near: Extract<SlipModel, { kind: "location" }>["near"],
    accuracyM = 5,
  ): SlipModel => ({
    kind: "location",
    id: "l",
    at: 0,
    text: "",
    bytes: 0,
    hop: 1,
    place: { lat: 6.4612, lon: 3.4031, accuracyM },
    ...(near ? { near } : {}),
  });

  it("Heard Location: coordinates, the distance line and the compass point", () => {
    const html = render(heardLoc({ kind: "away", meters: 340, bearing: 90 }));
    expect(html).toContain("6.4612, 3.4031");
    const d = formatDistance(340);
    expect(d.kind).toBe("m");
    expect(html).toContain(
      `${d.kind === "here" ? "" : d.text} ${compassPoint(90)} of you`,
    );
    expect(html).not.toContain(copy.quick.compareHint);
  });

  it("Heard Location: the compare hint without an own position, and 'At your position' when here", () => {
    expect(render(heardLoc(undefined))).toContain(copy.quick.compareHint);
    const here = render(heardLoc({ kind: "here" }));
    expect(here).toContain(copy.quick.atYourPosition);
  });

  it("Heard Location: accuracy line when the accuracy is worse than the distance or unknown", () => {
    const near = { kind: "away", meters: 100, bearing: 0 } as const;
    expect(render(heardLoc(near, 50))).not.toContain(copy.quick.inaccurate);
    expect(render(heardLoc(near, 200))).toContain(copy.quick.inaccurate);
    expect(render(heardLoc(undefined, 255))).toContain(copy.quick.inaccurate);
  });

  it("Heard SOS and I'm safe: kicker or band, and no red outside the SOS band", () => {
    const q = { id: "q", at: 0, text: "hi", bytes: 2, hop: 1 };
    const sos = render({ kind: "sos", ...q });
    expect(sos).toContain("*** SOS ***");
    expect(sos).toContain("hi");
    const safe = render({ kind: "safe", ...q });
    expect(safe).toContain(`>${copy.slip.safeKicker}<`);
    expect(safe).not.toContain("*** SOS ***");
  });

  it("Heard SOS, I'm safe and Location print no channel word in the meta line", () => {
    const q = { id: "q", at: 0, text: "hi", bytes: 2, hop: 1 };
    const slips: SlipModel[] = [
      { kind: "sos", ...q },
      { kind: "safe", ...q },
      { kind: "location", ...q, place },
    ];
    for (const slip of slips) {
      const html = render(slip);
      const metas = [
        ...html.matchAll(/<div class="slip-meta[^"]*">(.*?)<\/div>/g),
      ];
      expect(metas.length, slip.kind).toBe(1);
      const meta = metas[0]?.[1] ?? "";
      expect(meta, slip.kind).toContain(copy.slip.heard);
      expect(meta, slip.kind).not.toMatch(/room|call|quiet/i);
    }
  });
});
