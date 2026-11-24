import { GROUP_NAME, inGroup, NO_GROUP, OFFER_VIEW } from "./gallery-groups";
import { type GroupView, INITIAL_GROUP_VIEW } from "./group-model";
import { wellLimit } from "./meter";
import { initialState, type UiState } from "./reducer";
import type { SlipRelayView } from "./relay-view";
import type { GallerySlip, Slip } from "./tape";

export type GalleryName =
  | "off"
  | "selftest"
  | "ready"
  | "sending"
  | "hearing"
  | "received"
  | "sos-held"
  | "sos-received"
  | "call"
  | "quiet"
  | "too-long"
  | "mic-off"
  | "not-listening"
  | "tape-expanded"
  | "legend"
  | "beige"
  | "onboarding-1"
  | "onboarding-2"
  | "onboarding-3"
  | "first-power"
  | "mic-denied"
  | "mic-reset"
  | "install-sheet"
  | "install-notice"
  | "update-ready"
  | "key-open"
  | "key-create"
  | "key-share"
  | "key-join"
  | "key-offer"
  | "group-bar-open"
  | "group-bar-loading"
  | "group-bar-locked-switch"
  | "group-bar-held-open"
  | "group-bar-locked"
  | "mode-switch-locked"
  | "mode-switch-open"
  | "mode-switch-locked-disabled"
  | "mode-switch-open-disabled"
  | "check-words"
  | "locked-slip"
  | "locked-no-key-slip"
  | "group-screen-07"
  | "group-screen-08"
  | "group-screen-09"
  | "group-screen-10"
  | "group-screen-11"
  | "group-screen-12"
  | "group-screen-13";

/** A component shown alone instead of the whole device (Figma component frames). */
export type GalleryPart =
  | { readonly kind: "bar"; readonly showSwitch: boolean }
  | { readonly kind: "mode-switch" }
  | { readonly kind: "check-words" }
  | {
      readonly kind: "slip";
      readonly slip: Slip;
      readonly relay?: SlipRelayView;
    };

/** Component-only props the live app does not have yet. */
export interface GalleryExtras {
  /** SOS hold progress, 0 to 1. */
  readonly sosRing: number;
  /** State 06: the Heard slip shows "Pass it on → hop N". */
  readonly passOn: boolean;
  readonly showSosSlot: boolean;
  readonly showQuickKeys: boolean;
  readonly showGroupKeyBar: boolean;
  /** Gallery-only slips printed above the tape (newest first). */
  readonly demoSlips: readonly (Slip | GallerySlip)[];
  /** The group the Gallery name shows. Always `load: "done"` except the Loading bar. */
  readonly group: GroupView;
  /** Set: render only this component, not the device. */
  readonly part: GalleryPart | null;
}

export interface GalleryFixture {
  readonly state: UiState;
  readonly now: number;
  readonly extras: GalleryExtras;
}

/** Frozen clock for every fixture. */
export const GALLERY_NOW = 1_000_000;

export const GALLERY_NAMES: readonly GalleryName[] = [
  "off",
  "selftest",
  "ready",
  "sending",
  "hearing",
  "received",
  "sos-held",
  "sos-received",
  "call",
  "quiet",
  "too-long",
  "mic-off",
  "not-listening",
  "tape-expanded",
  "legend",
  "beige",
  "onboarding-1",
  "onboarding-2",
  "onboarding-3",
  "first-power",
  "mic-denied",
  "mic-reset",
  "install-sheet",
  "install-notice",
  "update-ready",
  "key-open",
  "key-create",
  "key-share",
  "key-join",
  "key-offer",
  "group-bar-open",
  "group-bar-loading",
  "group-bar-locked-switch",
  "group-bar-held-open",
  "group-bar-locked",
  "mode-switch-locked",
  "mode-switch-open",
  "mode-switch-locked-disabled",
  "mode-switch-open-disabled",
  "check-words",
  "locked-slip",
  "locked-no-key-slip",
  "group-screen-07",
  "group-screen-08",
  "group-screen-09",
  "group-screen-10",
  "group-screen-11",
  "group-screen-12",
  "group-screen-13",
];

export const SOS_GALLERY_ONLY: readonly GalleryName[] = [
  "sos-held",
  "sos-received",
];

export function isGalleryName(s: string): s is GalleryName {
  return (GALLERY_NAMES as readonly string[]).includes(s);
}

const NO_EXTRAS: GalleryExtras = {
  sosRing: 0,
  passOn: false,
  showSosSlot: false,
  showQuickKeys: false,
  showGroupKeyBar: false,
  demoSlips: [],
  group: NO_GROUP,
  part: null,
};

/** 41 UTF-8 bytes, 8 lit meter segments at the 128-byte limit. */
const DEMO_DRAFT = "Shelter B needs water. Send help by 5 pm.";

const T = GALLERY_NOW;

const SENT: Slip = {
  kind: "sent",
  id: "demo-sent",
  at: T - 60_000,
  text: "Shelter B needs water.",
  bytes: 22,
  mode: "room",
  airtimeMs: 2200,
};
const HEARD: Slip = {
  kind: "heard",
  id: "demo-heard",
  at: T - 1000,
  text: "Road 9 is closed. Use the bridge.",
  bytes: 33,
  hop: 1,
};

/** What the first power-on prints (reducer `power-tap`), shown by first-power and beige. */
const FIRST_POWER_SLIP: Slip = {
  kind: "system",
  id: "demo-first-power",
  at: T,
  noticeKey: "listening-open",
};

function base(): UiState {
  const s = initialState(null);
  return {
    ...s,
    power: "on",
    mic: "live",
    sheet: null,
    flags: { ...s.flags, onboarded: true, firstPowerShown: true },
    // A still picture: the Key_Store load has finished with no group.
    group: { ...s.group, load: "done" },
  };
}

/** `extras.group` and `state.group` are the same view, so every component reads one truth. */
function fixture(
  state: UiState,
  extras: Partial<GalleryExtras> = {},
): GalleryFixture {
  const group = extras.group ?? state.group;
  return {
    state: { ...state, group },
    now: T,
    extras: { ...NO_EXTRAS, ...extras, group },
  };
}

function sheet(
  on: UiState,
  id: UiState["sheet"],
  group: GroupView = NO_GROUP,
): GalleryFixture {
  return fixture({ ...on, sheet: id }, { group });
}

function part(on: UiState, p: GalleryPart, group: GroupView): GalleryFixture {
  return fixture(on, { group, part: p });
}

const LOCKED_SLIP: Slip = {
  kind: "locked",
  id: "demo-locked",
  at: T - 1000,
  text: "Shelter B needs water.",
  bytes: 22,
  hop: 1,
  group: GROUP_NAME,
};
const LOCKED_NO_KEY_SLIP: Slip = {
  kind: "locked-no-key",
  id: "demo-locked-no-key",
  at: T - 1000,
  hop: 1,
  relay: { hop: 1, ttl: 3, multi: false, keyOffer: false },
};

const SENT_SEALED: Slip = {
  ...SENT,
  id: "demo-sent-sealed",
  group: GROUP_NAME,
};

const SOS_SLOTS = {
  showSosSlot: true,
  showQuickKeys: true,
  showGroupKeyBar: true,
} as const;

function build(name: GalleryName): GalleryFixture {
  const on = base();
  const off: UiState = {
    ...on,
    power: "off",
    mic: "idle",
    flags: { ...on.flags, firstPowerShown: false },
  };
  switch (name) {
    case "off":
      return fixture(off);
    case "selftest":
      return fixture({ ...off, power: "selftest" });
    case "ready":
      return fixture({ ...on, draft: DEMO_DRAFT });
    case "sending":
      return fixture({
        ...on,
        draft: DEMO_DRAFT,
        tx: { phase: "sending", startedAt: T - 500, airtimeMs: 4300 },
      });
    case "hearing":
      return fixture({
        ...on,
        carrier: { active: true, shownUntil: T + 1500, lastOffAt: null },
      });
    case "received":
      return fixture(
        { ...on, connectUntil: T + 3000, tape: [SENT, HEARD] },
        { passOn: true },
      );
    case "sos-held":
      return fixture(on, { sosRing: 0.6, ...SOS_SLOTS });
    case "sos-received":
      return fixture(
        { ...on, channel: "call" },
        {
          ...SOS_SLOTS,
          demoSlips: [
            {
              kind: "sos",
              id: "demo-sos",
              at: T - 2000,
              text: "",
              bytes: 0,
              hop: 0,
            },
          ],
        },
      );
    case "call":
      return fixture({ ...on, channel: "call" });
    case "quiet":
      return fixture({ ...on, channel: "quiet" });
    case "too-long":
      return fixture({ ...on, draft: "a".repeat(wellLimit() + 12) });
    case "mic-off":
      return fixture({ ...on, mic: "denied" });
    case "not-listening":
      return fixture({ ...on, latchPressed: false });
    case "tape-expanded":
      return fixture({
        ...on,
        tapeExpanded: true,
        tape: [1, 2, 3, 4, 5].map(
          (i): Slip => ({
            kind: "heard",
            id: `demo-${i}`,
            at: T - (6 - i) * 60_000,
            text: `Message ${i}`,
            bytes: 9,
            hop: 0,
          }),
        ),
      });
    case "legend":
      return fixture({ ...on, legendOpen: true });
    case "beige":
      // Same screen as first-power, in Beige: the e2e beige test compares the two.
      return fixture({ ...on, theme: "beige", tape: [FIRST_POWER_SLIP] });
    case "onboarding-1":
    case "onboarding-2":
    case "onboarding-3":
      return fixture({
        ...off,
        sheet: name,
        flags: { ...off.flags, onboarded: false },
      });
    case "first-power":
      // Figma New 04 (246:2): the "Listening while open" system slip is on the Tape.
      return fixture({ ...on, tape: [FIRST_POWER_SLIP] });
    case "mic-denied":
      return fixture({ ...on, mic: "denied", sheet: "mic-denied" });
    case "mic-reset":
      return fixture({ ...on, mic: "lost", sheet: "mic-reset" });
    case "install-sheet":
      return fixture({
        ...on,
        install: { available: true, dismissed: false, standalone: false },
        sheet: "install",
      });
    case "install-notice":
      return fixture({
        ...on,
        install: { available: true, dismissed: false, standalone: false },
      });
    case "update-ready":
      return fixture({
        ...on,
        update: { ready: true },
        tape: [{ kind: "update-ready", id: "demo-update", at: T }],
      });
    case "key-open":
    case "key-create":
    case "key-join":
      return sheet(on, name);
    case "key-share":
      return sheet(on, name, inGroup(true));
    case "key-offer":
      return sheet(on, name, OFFER_VIEW);
    case "group-bar-open":
      return part(on, { kind: "bar", showSwitch: true }, NO_GROUP);
    case "group-bar-loading":
      return part(on, { kind: "bar", showSwitch: true }, INITIAL_GROUP_VIEW);
    case "group-bar-locked-switch":
      return part(on, { kind: "bar", showSwitch: true }, inGroup(true));
    case "group-bar-held-open":
      return part(on, { kind: "bar", showSwitch: true }, inGroup(false));
    case "group-bar-locked":
      return part(on, { kind: "bar", showSwitch: false }, inGroup(true));
    case "mode-switch-locked":
      return part(on, { kind: "mode-switch" }, inGroup(true));
    case "mode-switch-open":
      return part(on, { kind: "mode-switch" }, inGroup(false));
    case "mode-switch-locked-disabled":
      return part(
        on,
        { kind: "mode-switch" },
        {
          ...inGroup(true),
          txBusy: true,
        },
      );
    case "mode-switch-open-disabled":
      return part(
        on,
        { kind: "mode-switch" },
        {
          ...inGroup(false),
          txBusy: true,
        },
      );
    case "check-words":
      return part(on, { kind: "check-words" }, inGroup(true));
    case "locked-slip":
      return part(on, { kind: "slip", slip: LOCKED_SLIP }, inGroup(true));
    case "locked-no-key-slip":
      return part(
        on,
        {
          kind: "slip",
          slip: LOCKED_NO_KEY_SLIP,
          relay: { kind: "action", hop: 2, disabled: false },
        },
        NO_GROUP,
      );
    // New screens 07 to 11 (249:2 to 253:2): the sheet docks over the device.
    case "group-screen-07":
      return sheet(on, "key-open");
    case "group-screen-08":
      return sheet(on, "key-create");
    case "group-screen-09":
      return sheet(on, "key-share", inGroup(true));
    case "group-screen-10":
      return sheet(on, "key-join");
    case "group-screen-11":
      return sheet(on, "key-offer", OFFER_VIEW);
    // New screen 12 (254:2): Locked bar, a Locked slip and a sealed Sent slip.
    case "group-screen-12":
      return fixture(
        // Oldest first: the Tape prints newest first, so the Locked Heard slip is on top as in Figma.
        { ...on, tape: [SENT_SEALED, LOCKED_SLIP] },
        { group: inGroup(true), showGroupKeyBar: true },
      );
    // New screen 13 (255:2): no group, so the slip holds no text.
    case "group-screen-13":
      return fixture(
        { ...on, tape: [LOCKED_NO_KEY_SLIP] },
        { group: NO_GROUP, showGroupKeyBar: true },
      );
  }
}

/** A fresh, complete fixture. Pure: reads no storage and no clock. */
export function galleryFixture(name: GalleryName): GalleryFixture {
  return build(name);
}
