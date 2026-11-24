# Design Document: quick-actions

## Overview

Quick actions are three one-tap emergency messages: SOS, I'm safe and Location. They use the message types that `frame-protocol` already reserves (LOCATION = 1, SAFE = 2, SOS = 3), so the header, the CRC trailer and the size table of `frame-protocol` do not change. This design defines three things that earlier specs left open: the three message bodies, the staging and send rules, and the receive side (slips and cues).

The design rests on six decisions. Rationale and alternatives follow each one.

| # | Decision | Why | Alternative rejected |
|---|---|---|---|
| 1 | **I'm safe and Location are staged in the well. Transmit sends them.** A tap changes the well and sends nothing. | A person can add a Note, see bytes and airtime, and cannot send by a stray tap. One send path (Transmit) keeps the byte guard, Send_Mode and relay recording in one place. | One-tap send. Faster, but a bump sends a position. |
| 2 | **SOS is the only one-tap-ish send, behind a guard.** A 2 s hold, or a tap then "Send SOS now" within 5 s. A `click` alone never sends. | Matches the Figma ring ("Hold 2 s"). The confirm path serves wet hands, motor limits and screen readers. | Hold only (fails assistive tech). Tap only (fails pockets). |
| 3 | **SOS always goes out open, and the send path refuses to seal it.** The encrypted flag is clear whatever the Send_Mode is. One function `sealedFor(type, mode)` returns false for SOS, and a request that asks for a sealed SOS returns `SOS_NOT_SEALABLE` (Requirement 22). | A phone that holds no group key can still read it and pass it on. The cost is privacy, so the UI says so (Requirement 21). A guard in the builder means a later change cannot hide an alarm by accident. | Seal SOS in Locked mode. Strangers in earshot could not read it. |
| 4 | **Position is 7 bytes**: latitude 3, longitude 3, accuracy 1. | 24 bits per axis give at most 0.6 m (latitude) and 1.2 m (longitude at the equator) of rounding error, finer than any phone fix. Decimal text would cost about 20 bytes, about 1 s more airtime. | 5 bytes (19 m step, coarser than a phone fix). 8 bytes (millimetres nobody measures). |
| 5 | **SOS gets TTL 7**, other quick messages keep `SEND_TTL` (3). | TTL lives in the 4-bit routing field, so it costs no byte. Pass-on is a human tap and there is no auto-relay (`relay` design), so a larger TTL only raises the ceiling on a person-driven chain. | Same TTL for all (3 pass-ons may not cross a shelter district). |
| 6 | **Geolocation is read once, on the Location tap, and held in memory only.** No `watchPosition`, no background read, no storage. The read lasts up to `LOCATE_MS` (30 s) from the tap, the user can cancel it, and a staged position goes stale after `STALE_MS` (5 min). | The tap is the consent. A position that never leaves RAM cannot leak from storage. A cold GPS fix takes 15 to 30 s, so 30 s avoids false failures, and a 5-minute limit stops an old position from going out as if it were current. | Read on power-on to be "ready" (reads a position the user did not offer). A 10 s limit (fails on a cold fix). |

### Research summary

- `getCurrentPosition` needs a secure context. Its `timeout` option does not count the time that the permission prompt is open, so a user who ignores the prompt never times out through the option alone ([MDN: getCurrentPosition](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition); [discussion of timeout and the prompt](https://stackoverflow.com/questions/50392454/geolocation-on-chrome-browser-timeouts-waiting-for-user-permission)). Requirement 8.6 therefore adds the Position_Reader's own timer, which starts at the tap and ends at `LOCATE_MS` (30 s). The reader takes any fix that arrives before a cancel or that limit, so a slow answer to the prompt does not discard a fix that comes in time.
- Native `<button>` elements fire `click` on Enter at key down and on Space at key up. The SOS button must stop both default actions, or a key hold would also open the confirm window (see "Hold_Guard").
- ggwave 0.4.0 FASTEST can return wrong bytes for some payloads (`frame-protocol` design, "Wire representation"). The 7 binary position bytes depend on the CRC trailer to reject those frames. No codec change is needed.
- Content licensing: the search results were paraphrased, not copied. Content was rephrased for compliance with licensing restrictions.

### Out of scope

Repeating SOS, any map or link, QR sharing of a position, WAV export, multi-frame quick messages, and any radio or walkie-talkie claim (`field-findings.md`).

## Architecture

```mermaid
flowchart TB
  subgraph protocol["src/protocol (pure, Node, no audio/ui imports)"]
    LOC[location.ts<br/>encodeLocation / decodeLocation]
    GEO[geo.ts<br/>distanceMeters / bearingDegrees / compassPoint]
    IDX[index.ts exports]
    REL[relay.ts unchanged]
  end
  subgraph model["src/ui/model (pure)"]
    HG[sos-hold.ts<br/>Hold_Guard]
    ST[staging.ts<br/>staging reducer]
    QS[quick-send.ts<br/>buildQuickWire / sealed / SOS_TTL]
    QL[quick-slip.ts<br/>slipKindFor + slip builders]
    NR[near.ts<br/>formatCoords / formatDistance / nearFor]
    WV[well.ts<br/>wellView]
    RX[receive.ts changed]
    RD[reducer.ts / status.ts changed]
  end
  subgraph ui["src/ui"]
    CT[controller.ts]
    PR[position-reader.ts<br/>real + FakePosition]
    CP[components<br/>QuickKeys SosButton SosConfirm MessageWell Slip]
  end
  TP[UiTransport]
  LOC --> IDX
  GEO --> IDX
  IDX --> QS
  IDX --> QL
  IDX --> NR
  HG --> CT
  ST --> CT
  QS --> CT
  QL --> RX
  RX --> CT
  NR --> CT
  WV --> RD
  PR --> CT
  CT --> TP
  CT --> CP
  REL -. unchanged .-> CT
```

Layering follows `structure.md`:

- `src/protocol/location.ts` and `geo.ts` import only sibling modules by `./name`. `layering.test.ts` already scans every protocol file for `audio`, `ui`, `window`, `document` and `TextDecoder`. The codec therefore returns Note **bytes**, never a string.
- `src/ui` imports the codec and Geo through `src/protocol/index.ts` only.
- `navigator.geolocation` appears in exactly one file, `src/ui/position-reader.ts` (Requirement 16.5).
- The Hold_Guard imports no DOM global, no Preact and no clock. Time arrives as an argument.

### Staged send flow

```mermaid
sequenceDiagram
  participant U as User
  participant C as Controller
  participant S as staging reducer
  participant P as Position_Reader
  participant T as UiTransport
  U->>C: tap Location
  C->>S: tap-location(readId)
  S-->>C: staging = location, reading, effect start-read
  C->>P: read(LOCATE_MS = 30 s from this tap)
  Note over C,P: Status window shows "Finding your position…" and Cancel
  alt user taps Cancel
    U->>C: Cancel
    C->>P: cancel()
    C->>S: read-cancelled(readId)
  else fix before Cancel and before 30 s
    P-->>C: fix (or error)
    C->>S: fix(readId, now)
    S-->>C: position attached, effect own-position
  end
  U->>C: edit Note (optional)
  U->>C: Transmit
  C->>C: checks: not reading, position younger than STALE_MS (5 min), Note within limit
  C->>T: send(wire built with Send_Mode of this moment)
  T-->>C: ok
  C->>S: sent-ok
  S-->>C: staging = null, draft cleared
```

### SOS guard

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Holding: down
  Holding --> Idle: up early (pointer), cancel
  Holding --> Confirm: up early (key)
  Holding --> Spent: held 2000 ms, emit fire
  Spent --> Idle: up, cancel
  Idle --> Confirm: click
  Confirm --> Confirm: click (restart 5000 ms)
  Confirm --> Holding: down (closes window)
  Confirm --> Idle: confirm, emit fire
  Confirm --> Idle: 5000 ms elapsed, reset
```

`Idle`, `Holding`, `Spent` and `Confirm` are views of one record, described under "Hold_Guard".

## Components and Interfaces

### File plan

| File | New or changed | Purpose |
|---|---|---|
| `src/protocol/location.ts` | new | Location_Codec |
| `src/protocol/geo.ts` | new | Geo |
| `src/protocol/index.ts` | changed | Exports `encodeLocation`, `decodeLocation`, `distanceMeters`, `bearingDegrees`, `compassPoint` and their types. `layering.test.ts` adds the five names to its function list. |
| `src/ui/model/sos-hold.ts` | new | Hold_Guard |
| `src/ui/model/staging.ts` | new | Staging reducer, `STALE_MS`, `LOCATE_MS`, `AGE_TICK_MS`, `sendBlock`, `positionAge` |
| `src/ui/model/quick-send.ts` | new | `SOS_TTL`, `sealedFor`, note limits, the wire builder with injected `sealBody` |
| `src/ui/model/quick-slip.ts` | new | Slip_Mapper `slipKindFor`, slip builders from a decoded frame |
| `src/ui/model/near.ts` | new | `formatCoords`, `formatDistance`, `nearFor` |
| `src/ui/model/well.ts` | new | `wellView`: one view of the well for TEXT and staged messages |
| `src/ui/position-reader.ts` | new | Position_Reader port, real adapter, `FakePosition` |
| `src/ui/model/receive.ts`, `tape.ts`, `persist.ts`, `reducer.ts`, `status.ts`, `relay-view.ts` | changed | See each section |
| `src/ui/controller.ts` | changed | Staging, read and guard orchestration, quick send path |
| `src/ui/copy.ts` | changed | `copy.quick`, hint keys, rename `copy.slip.safeStamp` to `safeKicker` and `locationStamp` to `locationKicker` |
| `src/ui/components/QuickKeys.tsx`, `SosButton.tsx`, `MessageWell.tsx`, `StatusWindow.tsx`, `Slip.tsx`, `SosSlip.tsx`, `TransmitKey.tsx`, `Screen.tsx`, `Device.tsx` | changed | Mount and wire the live components. `StatusWindow` gains the Cancel_Control and the hint `id`. |
| `src/ui/components/SosConfirm.tsx` | new | The SOS_Card: Send_Now_Button and notices |
| `README.md`, `.kiro/steering/design-system.md`, `docs/figma-source-map.md`, `docs/ui-design-qa.md`, sibling specs | changed | Requirements 18 and 23 |

### `src/protocol/location.ts`

```ts
export const LOCATION_FIXED_LEN = 7;
/** Accuracy byte meaning "255 m or worse, or unknown". */
export const ACCURACY_UNKNOWN = 255;

export type LocationErrorCode = "BAD_LATITUDE" | "BAD_LONGITUDE" | "BODY_TOO_SHORT";

export interface LocationFix {
  readonly lat: number;
  readonly lon: number;
  /** Metres. Missing or non-finite encodes as 255. */
  readonly accuracyM?: number;
  /** UTF-8 Note bytes. Default: empty. */
  readonly note?: Uint8Array;
}

export interface DecodedLocation {
  readonly lat: number;
  readonly lon: number;
  /** 0..255. 255 means "255 m or worse, or unknown". */
  readonly accuracyM: number;
  /** A copy. Never aliases the input. */
  readonly note: Uint8Array;
}

export function encodeLocation(x: LocationFix): Result<Uint8Array, ErrorOf<"BAD_LATITUDE" | "BAD_LONGITUDE">>;
export function decodeLocation(body: Uint8Array): Result<DecodedLocation, ErrorOf<"BODY_TOO_SHORT">>;
```

Encoding, with `N = 2^24 - 1 = 16,777,215`:

```text
validate lat: finite and -90..90        else BAD_LATITUDE   (checked first)
validate lon: finite and -180..180      else BAD_LONGITUDE
lat24 = round((lat + 90)  * N / 180)    // 0..N, high byte first
lon24 = round((lon + 180) * N / 360)
acc   = finite(accuracyM) ? min(255, max(0, ceil(accuracyM))) : 255
body  = [lat24 >> 16, lat24 >> 8, lat24, lon24 >> 16, lon24 >> 8, lon24, acc, ...note]
```

Decoding: `lat = lat24 * 180 / N - 90`, `lon = lon24 * 360 / N - 180`. The product is an exact integer below 2^53 and the division is correctly rounded, so `lat24 = N` gives exactly 90 and `lon24 = N` gives exactly 180 (Requirement 2.9). A non-`Uint8Array` argument returns `BODY_TOO_SHORT`. Neither function throws.

Error bounds. The step is `180 / N` degrees in latitude and `360 / N` in longitude, so rounding error is at most `90 / N` (5.4e-6 degrees, 0.60 m) and `180 / N` (1.07e-5 degrees, 1.19 m at the equator). The worst combined distance is about 1.33 m, under the 1.4 m bound of Requirement 19.

Negative finite accuracy: the formula in Requirement 2.3 is silent. The design clamps it to 0 so the byte cannot wrap.

### `src/protocol/geo.ts`

```ts
export interface LatLon { readonly lat: number; readonly lon: number }
export type CompassPoint = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";
export const EARTH_RADIUS_M = 6_371_008.8;

export function distanceMeters(a: LatLon, b: LatLon): number;
export function bearingDegrees(a: LatLon, b: LatLon): number; // [0, 360)
export function compassPoint(bearing: number): CompassPoint;
```

```text
distance: φ1, φ2, Δφ, Δλ in radians
  h = sin²(Δφ/2) + cos φ1 · cos φ2 · sin²(Δλ/2)
  h = min(1, max(0, h))                 // floating error at antipodes can push h past 1
  d = 2R · atan2(√h, √(1 - h))
bearing: θ = atan2(sin Δλ · cos φ2, cos φ1 · sin φ2 - sin φ1 · cos φ2 · cos Δλ)
  deg = ((θ · 180/π) % 360 + 360) % 360  // a value that rounds up to 360 wraps to 0
compassPoint: b = ((bearing % 360) + 360) % 360, non-finite → 0
  index = floor((b + 22.5) % 360 / 45)  → N NE E SE S SW W NW
```

Maximum distance is `πR`, about 20,015,087 m. At a pole `cos φ` is about 6e-17, which keeps every result finite. `atan2(0, 0)` is 0, so a position against itself gives bearing 0.

### `src/ui/model/quick-send.ts`

```ts
export const SOS_TTL = 7;                 // design parameter, next to SEND_TTL (3)
export type QuickType = "sos" | "safe" | "location";

/** The one place that decides sealing (Requirement 22.1). SOS is plain in every mode. */
export function sealedFor(type: QuickType, mode: SendMode): boolean; // type !== "sos" && mode is Locked

export interface QuickRequest {
  readonly type: QuickType;
  readonly note: string;
  readonly position?: { lat: number; lon: number; accuracyM: number };
  readonly mode: SendMode;
  /** Present in Locked mode. A Locked SAFE or LOCATION with no key returns SEAL_FAILED. */
  readonly key?: CryptoKey;
  readonly seen?: readonly string[];
  /** Asks for a sealed frame. Default: sealedFor(type, mode). Only a test or a future caller sets it. */
  readonly sealRequested?: boolean;
}
/** Injected so that a test counts calls (Requirement 22.5). The Controller passes the real functions. */
export interface QuickDeps {
  readonly sealBody: typeof sealBody;
  readonly newMessageId?: typeof newMessageId;
  readonly rng?: Rng;
}
export type QuickBuildError =
  | "SOS_NOT_SEALABLE" | "TOO_LONG" | "BAD_POSITION" | "ID_FAILED" | "SEAL_FAILED" | "FRAME_FAILED";

/** Note limit in bytes. SOS: 128 in every mode. SAFE: plaintextCapacity. LOCATION: that minus 7. */
export function noteLimit(type: QuickType, mode: SendMode): number;
/** Whole body limit L shown as "N / L B": plaintextCapacity({ encrypted: sealedFor(type, mode), multi:false }). */
export function bodyLimit(type: QuickType, mode: SendMode): number;

/** The only builder. Sealed or plain follows sealedFor. Never falls back from sealed to plain. */
export function buildQuickWire(r: QuickRequest, deps: QuickDeps): Promise<Result<BuiltWire, { code: QuickBuildError }>>;
```

Order of work, which makes the guards testable:

0. SOS guard. If `type` is `"sos"` and `sealRequested` is true, return `SOS_NOT_SEALABLE`. No other step runs, so no frame is built and `sealBody` has zero calls. The Controller never sets the flag for an SOS, so the error is reachable only through a defect or a future caller, which is the point of the guard. A SAFE or LOCATION request with the same flag never returns this error.
1. Encode the Note with `TextEncoder`. If its byte length exceeds `noteLimit(type, mode)`, return `TOO_LONG`. No protocol call has happened.
2. For LOCATION, `encodeLocation`. An error returns `BAD_POSITION`.
3. `newMessageId` (sealed path: up to `ID_ATTEMPTS` draws that skip a seen key, as `buildSealedWire` does).
4. Sealed only (`sealedFor`, or a SAFE or LOCATION with `sealRequested` true): `deps.sealBody(key, { messageId, type, index: 0, total: 1 }, body)`. A missing key or an error returns `SEAL_FAILED` and builds nothing. An SOS reaches this step never, because `sealedFor` is false for it and step 0 stops a request for sealing.
5. `makeFrames({ type: 3|2|1, encrypted, hop: 0, ttl: type === "sos" ? SOS_TTL : SEND_TTL, messageId }, [body])`, then `encodeFrame`, then a check that the wire is at most 140 bytes. For an SOS the body is the Note bytes and `encrypted` is false.

`splitPayload` is not used, because the length is already checked and a LOCATION body is binary, not UTF-8. An empty SOS or SAFE body is allowed: `encodeFrame` rejects short bodies only for KEY_OFFER and for sealed bodies under `TAG_LEN`, and a sealed empty plaintext is exactly 16 bytes.

### `src/ui/model/well.ts`

One pure view feeds the meter, the Transmit state, the status hint and the airtime request. It replaces direct use of `draftView` in `status.ts` and `controller.ts`.

```ts
export interface WellView {
  readonly mode: "text" | "safe" | "location";
  /** Body bytes: Note, plus 7 for LOCATION. */
  readonly bytes: number;
  /** TEXT: wellLimit(mode). Staged: plaintextCapacity({ encrypted, multi:false }). */
  readonly limit: number;
  readonly meter: MeterView;
  readonly status: "empty" | "ok" | "too-long";
  /** 12 + body (+16 while Locked and not SOS). null when empty (TEXT only) or too long. */
  readonly wireLength: number | null;
}
export function wellView(draft: string, staging: Staging | null, send: SendMode): WellView;
```

For TEXT it equals `draftView`. For a staged message it differs in two ways. An empty Note is `ok`, because a SAFE with no Note is valid. A LOCATION counts its fixed 7 bytes in `bytes` against the full `plaintextCapacity`, so "0 / 128 B" shows for an empty SAFE and "7 / 128 B" for a LOCATION with no Note (Requirement 14.1). `status` is `too-long` when `bytes > limit`, which is the same as the Note exceeding `noteLimit`.

### `src/ui/model/staging.ts`

```ts
export const STALE_MS = 300_000;         // Requirement 20.10: 5 minutes
export const LOCATE_MS = 30_000;         // Requirement 8.1: counted from the Location tap
export const AGE_TICK_MS = 30_000;       // Requirement 20.16: Age_Text refresh, design parameter
export interface Fix { lat: number; lon: number; accuracyM: number }
export interface StagedPosition extends Fix { readAt: number }

export type Staging =
  | { readonly type: "safe" }
  | {
      readonly type: "location";
      readonly position: StagedPosition | null;
      readonly reading: boolean;
      readonly readId: number | null;
      /** Time of the tap that started the current read. The 30 s limit counts from here. */
      readonly tappedAt: number | null;
      readonly stale: boolean;
    };

export type StageEvent =
  | { type: "tap-safe" }
  | { type: "tap-location"; readId: number; now: number }
  | { type: "fix"; readId: number; fix: Fix; now: number }
  | { type: "read-failed"; readId: number }       // browser error, own timer at LOCATE_MS
  | { type: "read-cancelled"; readId: number }    // the Cancel_Control
  | { type: "stale" }
  | { type: "clear" }
  | { type: "sent-ok" }
  | { type: "power-off" };

export type StageEffect =
  | { type: "start-read"; readId: number }
  | { type: "cancel-read" }
  | { type: "own-position"; fix: Fix; at: number }
  | { type: "say"; key: "staged-safe" | "staged-location" | "already-staged" | "already-reading" | "cleared" | "search-cancelled" | "position-old" };

export function reduceStaging(s: Staging | null, e: StageEvent): { staging: Staging | null; effects: readonly StageEffect[] };
```

The Note is the draft, so no event touches it (Requirements 20.1, 20.4, 20.5). Rules:

| State and event | Result | Effects |
|---|---|---|
| none, `tap-safe` | `safe` | `say staged-safe` |
| `safe`, `tap-safe` | unchanged | `say already-staged` |
| `location`, `tap-safe` | `safe`, position dropped | `cancel-read` if reading, `say staged-safe` |
| none or `safe`, `tap-location` | `location`, `reading`, `readId`, `tappedAt = now`, no position | `start-read`, `say staged-location` |
| `location` reading, `tap-location` | unchanged | `say already-reading` |
| `location` not reading, `tap-location` | `reading`, new `readId`, `tappedAt = now`, earlier position kept | `start-read` |
| `location` reading, `fix` with matching `readId` and `now - tappedAt < LOCATE_MS` | position = fix with `readAt = now`, `reading` false, `readId` null, `stale` false | `own-position` |
| `fix` with matching `readId` and `now - tappedAt >= LOCATE_MS` | unchanged. The reader's own timer ends the read with `read-failed` at the same instant. | none |
| `fix`, `read-failed` or `read-cancelled` with another `readId`, with `readId` null (after a cancel or an end), or with no matching state | unchanged (late result discarded) | none |
| `location` reading, `read-failed` or `read-cancelled` matching, no earlier position | none (staging cleared, draft stays) | none for `read-failed`, `say search-cancelled` for `read-cancelled` (Requirements 8.15 and 9.6) |
| same, earlier position held | `reading` false, `readId` null, position kept | none for `read-failed`, `say search-cancelled` for `read-cancelled` (Requirement 9.7) |
| `location` with position, `stale` | `stale` true | `say position-old` once (Requirement 20.17) |
| any staged, `clear` | none | `cancel-read` if reading, `say cleared` |
| any staged, `sent-ok` or `power-off` | none | `cancel-read` if reading (power-off) |

The reducer never throws and returns the same object for no-ops.

Eligibility to send, a pure function used by the Controller and tested directly:

```ts
export function sendBlock(s: Staging | null, now: number): null | "reading" | "stale" | "no-position";
// null: staging is null (TEXT), SAFE, or LOCATION with a position that is not reading and age < STALE_MS (300,000 ms)
```

Order of the checks: `reading` first, then `no-position`, then `stale`. A position is stale when `stale` is true or `now - readAt >= STALE_MS`. The second test covers a timer that has not run yet, and an age of exactly `STALE_MS` is stale.

Age line of the Stamp (Requirement 20.16), also pure:

```ts
export function positionAge(readAt: number, now: number): { minutes: number; text: string; stale: boolean };
// minutes = floor(max(0, now - readAt) / 60_000)
// text: "position from <1 min ago" while minutes is 0, else "position from N min ago"
// stale: now - readAt >= STALE_MS. The Stamp then switches to the stale variant (Figma 321:22)
// and adds the Old_Chip "OLD". The Age_Text keeps --ink-2, never amber (Requirements 20.17, 23.4, 23.5).
```

The Controller keeps one timer at `AGE_TICK_MS` while a position is staged. The timer reads no position. It dispatches a render only and announces nothing, so the screen reader hears the stale hint ("Position is old. Tap Location to refresh.") once, from the `stale` event, and not every refresh or the appearance of the Old_Chip (Requirement 20.17). The stale state is carried by the chip and its word "OLD", so it does not rely on colour.

### `src/ui/model/sos-hold.ts` (Hold_Guard)

```ts
export const HOLD_MS = 2000;
export const CONFIRM_MS = 5000;
export type Source = "pointer" | "key";

export interface GuardState {
  readonly hold: null | { readonly src: Source; readonly since: number; readonly fired: boolean };
  /** Window end, or null while closed. */
  readonly confirmUntil: number | null;
  /** Source of the tap that opened the window. Decides whether focus moves to Send now. */
  readonly confirmBy: Source | null;
  /** A click that follows a completed pointer hold must not open the window. */
  readonly suppressClick: boolean;
}

export type GuardEvent =
  | { type: "down"; src: Source }
  | { type: "up"; src: Source }
  | { type: "repeat" }                 // key auto-repeat, ignored
  | { type: "cancel" }                 // pointer leave, pointer cancel, page hidden, blur
  | { type: "click" }                  // a tap or click that is not part of a hold
  | { type: "confirm" }                // Send now activated
  | { type: "reset" }                  // power off, fault
  | { type: "tick" };

export type GuardEffect = "fire" | "hold-started" | "confirm-opened" | "confirm-closed";

export function stepGuard(s: GuardState, e: GuardEvent, at: number): { state: GuardState; effects: readonly GuardEffect[]; wakeAt: number | null };
export const IDLE_GUARD: GuardState;
export function holdProgress(s: GuardState, now: number): number; // 0..1
```

`stepGuard` first calls `advance(s, at)`, then applies the event.

`advance`: a hold that is not fired and has `at - since >= HOLD_MS` becomes fired and emits `fire`. A window with `at >= confirmUntil` closes and emits `confirm-closed`. So a `confirm` at exactly `confirmUntil` finds a closed window. Time stamps never decrease, so a late event still yields the same result as a tick that came on time.

| Event (after `advance`) | Effect on state |
|---|---|
| `down` while a hold is running | Ignored (a second pointer or key). |
| `down` otherwise | Closes an open window (`confirm-closed`), starts the hold, `suppressClick` false, emits `hold-started`. |
| `up` from the holder, hold already fired | Hold ends. `suppressClick` is true for a pointer (the browser sends a `click` next) and false for a key. |
| `up` from the holder, hold not fired | Hold ends. A key opens the window (`confirmBy: "key"`, `confirm-opened`), because the SOS button stops the native key click. A pointer only ends the hold, and the `click` that follows opens the window. |
| `up` from another source | Ignored. |
| `repeat` | Ignored. |
| `cancel` | Ends a hold, fired or not. `suppressClick` false. A window stays open. |
| `click` with `suppressClick` | Clears the flag. Nothing else. |
| `click` while a hold runs | Ignored. |
| `click` otherwise | Opens the window to `at + CONFIRM_MS` (`confirm-opened` if it was closed), or restarts it if open (Requirement 5.11). `confirmBy` is `"pointer"`. |
| `confirm` with an open window | Emits `fire`, closes the window (`confirm-closed`). |
| `confirm` otherwise | Ignored. |
| `reset` | Clears everything. Emits `confirm-closed` if a window was open. |
| `tick` | `advance` only. |

`wakeAt` is the next instant the guard needs a call: `since + HOLD_MS` for an unfired hold, else `confirmUntil`, else `null`. The Controller keeps one timer on it and sends `tick` when it fires. `fire` comes from exactly two places: an elapsed hold and an open window with `confirm`. A hold emits one `fire`, because `fired` stays true until the hold ends.

DOM wiring lives in `SosButton.tsx`, not in the guard:

| Browser event | Guard event |
|---|---|
| `pointerdown` (primary button) | `down(pointer)` |
| `pointerup` | `up(pointer)` |
| `pointerleave`, `pointercancel` | `cancel` |
| `click` | `click` |
| `keydown` Space or Enter, `repeat` false | `preventDefault()`, `down(key)` |
| `keydown`, `repeat` true | `preventDefault()`, `repeat` |
| `keyup` Space or Enter | `preventDefault()`, `up(key)` |
| `contextmenu` | `preventDefault()` |
| `document` `visibilitychange` to hidden, `window` `blur` | `cancel` (registered in `LiveApp`) |

`preventDefault()` on `keydown` stops the Enter click. `preventDefault()` on `keyup` stops the Space click. A synthetic `click` (a screen reader's activate gesture, or a script) reaches the guard as `click`, which opens the window and sends nothing.

The ring reads `holdProgress` at render. While a hold runs, the Controller ticks every `HOLD_TICK_MS = 100` (design parameter) so the ring moves in steps of 5%. Under `prefers-reduced-motion` the ring keeps these steps and drops the CSS transition.

### `src/ui/model/quick-slip.ts` (Slip_Mapper)

```ts
export type MappedSlip =
  | "heard" | "locked"                         // TEXT, plain and opened-sealed
  | "location" | "safe" | "sos"                // plain, or opened-sealed (Lock_Mark from the group name)
  | "locked-no-key"                            // sealed, not opened, types 0..3
  | "key-offer"                                // type 4
  | "unreadable";                              // type 5 and anything else

export function slipKindFor(h: { type: MessageType; encrypted: boolean }, opened: boolean): MappedSlip;
```

`opened` is meaningful only when `encrypted` is true.

| Type | Plain | Sealed and opened | Sealed, not opened |
|---|---|---|---|
| 0 TEXT | `heard` | `locked` | `locked-no-key` |
| 1 LOCATION | `location` | `location` | `locked-no-key` |
| 2 SAFE | `safe` | `safe` | `locked-no-key` |
| 3 SOS | `sos` | `sos` | `locked-no-key` |
| 4 KEY_OFFER | `key-offer` | `key-offer` | `key-offer` |
| 5 and others | `unreadable` | `unreadable` | `unreadable` |

An opened sealed quick message keeps its quick kind and carries `group` for the Lock_Mark. An opened sealed TEXT keeps the existing `locked` kind. A sealed frame that cannot be opened reveals no type (`relay` 4.13). The "cannot show this" notice of Requirement 10.3 is the existing `unreadable` notice (`relay` 4.3), which keeps the Pass_On_Action for a relayable frame.

The same module builds slips: `quickSlipFromBody(header, body, group, atMs, relay)` returns a `sos`, `safe` or `location` slip. For LOCATION it calls `decodeLocation`. A body under 7 bytes returns the `unreadable` system slip with relay meta instead, so no coordinate is printed (Requirement 10.6). The Note goes through `sanitizeText` after a lenient UTF-8 decode (Requirements 10.8 and 10.9).

Multi-frame frames of types 1 to 3 never reach the mapper. They keep the existing `unsupported` system slip.

### `src/ui/model/receive.ts` and the Controller receive path

- `classifyFrame` handles a single-frame type 1, 2 or 3. A plain frame becomes a `slip` action built by `quickSlipFromBody`, with `holdsWire: canRelay(h)`. A sealed frame becomes a `sealed` action, as sealed TEXT does today. `ownEcho`, `hasSeen` and `markSeen` run before either branch, so duplicates and own echoes are silent (Requirement 10.7).
- `commitSealed` calls `slipKindFor(header, opened !== null)` and the same builders. A sealed TEXT keeps its current result.
- The distance line is not built in the pure layer. The Controller's `onSlip` adds `near` to a `location` slip from the in-memory Own_Position at the moment of printing (Requirement 12.8).

Cues in `onSlip` (existing `VIBRATE_HEARD = [40,60,40]` and `VIBRATE_SENT = 30`):

| Slip | Haptic | Status window |
|---|---|---|
| `heard`, `safe`, `location` | `VIBRATE_HEARD` once | RD, `CONNECT`, default hint |
| `sos` | `VIBRATE_SOS = [200, 80, 200, 80, 400]` once, no `VIBRATE_HEARD` | RD, `CONNECT`, hint "SOS heard" |
| `locked`, `locked-no-key` of types 0 to 2 | none here (the arrival cue already ran) | as today |

Sealed SOS timing. `onSealed` gives its cue at arrival today (`crypto` 10.1). For a sealed frame whose header type is 3, the arrival cue is deferred to the commit: opened gives `VIBRATE_SOS`, not opened gives `VIBRATE_HEARD` (Requirements 11.2 and 11.6). The RD and `CONNECT` hold still starts at arrival. This is the amendment to `crypto` 10.1 and `ui-shell` for type 3 only that Requirement 18.8 states, with the cue rules of Requirements 11.2, 11.6 and 11.9. The phone gives no cue before `openBody` returns, then exactly one: `VIBRATE_SOS` if the frame opened, `VIBRATE_HEARD` if it did not. A sealed type-3 frame never gives two cues. This build never sends a sealed SOS (Requirement 22), so the case arises only from another build.

### `src/ui/position-reader.ts`

```ts
export type ReadErrorCode = "DENIED" | "UNAVAILABLE" | "TIMEOUT" | "UNSUPPORTED" | "INVALID" | "CANCELLED";
export interface PositionRead {
  readonly result: Promise<Result<Fix, ErrorOf<ReadErrorCode>>>;
  cancel(): void;
}
export interface PositionReader {
  read(opts: { timeoutMs: number }): PositionRead;
}
export function createPositionReader(clock: Clock): PositionReader;       // the only file naming navigator.geolocation
export function createFakePosition(script: FakeScript, clock: Clock): PositionReader;
```

Real reader, in order:

1. If `navigator.geolocation` is missing or `isSecureContext` is false, resolve `UNSUPPORTED`.
2. Start its own timer for `timeoutMs` (the Controller passes `LOCATE_MS`, 30,000 ms) in the same call, which is the tap handler. The limit therefore counts from the tap, and the time that the permission prompt is open counts against it. Call `getCurrentPosition` once with `{ enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs }`.
3. The first of success, error, timer and `cancel()` wins. A fix that arrives before `cancel()` and before the timer fires is accepted, however long the user took to answer the permission prompt. After the winner, every later callback is ignored and the timer is cleared. A fix at exactly `timeoutMs` loses to the timer, because the timer is the limit.
4. Map `PERMISSION_DENIED` to `DENIED`, `POSITION_UNAVAILABLE` to `UNAVAILABLE`, `TIMEOUT` and the own timer to `TIMEOUT`, `cancel()` to `CANCELLED`. Validate latitude and longitude as finite and in range, otherwise `INVALID`. `accuracyM` is `coords.accuracy` rounded up, or 255 if not finite.

The reader never calls `watchPosition` and never runs unless `read` is called. The reducer repeats the time check (`now - tappedAt < LOCATE_MS`), so a late fix is also dropped if a clock or a fake reader misbehaves. `FakePosition` takes a script (`ok`, `denied`, `unavailable`, `timeout`, `invalid`, `pending`, each with a delay) for `vite dev`, unit tests and Playwright. The e2e hook (`e2e-hook.ts`, same gating as today) gains a setter for the script. It gets no way to send an SOS (Requirement 5.18).

### `src/ui/controller.ts` (additions)

New members of `Controller`. None of them sends an SOS directly. The only way to an SOS send is the private `fire` handler.

```ts
stageSafe(): void;
stageLocation(): void;
cancelLocate(): void;     // the Cancel_Control
clearStage(): void;
sosPointer(ev: "down" | "up" | "cancel" | "click"): void;
sosKey(ev: "down" | "up" | "repeat"): void;
sosCancel(): void;        // page hidden, blur
sosConfirm(): void;       // Send now
```

State owned by the Controller closure: `readCounter`, the current `PositionRead`, `own: (Fix & { at }) | null`, the stale timer and the guard timer. Own_Position is not in `UiState`, so it cannot reach `savedOf`.

Behaviours:

- **Enabled gate** (Requirement 4.9): `quickEnabled = power on, fault null, not sending, not in flight, group load not pending`.
- **`stageLocation`**: if not enabled, return. `readId = ++readCounter`. Apply `tap-location` with `now = clock.now()`. For `start-read`, call `reader.read({ timeoutMs: LOCATE_MS })` in the same handler, so the reader's timer and `tappedAt` start at the tap. On settle: ignore `CANCELLED`. Otherwise dispatch `fix` (with `now = clock.now()`) or `read-failed` with that `readId`. A stale `readId` is a no-op in the reducer, which is how a result after SOS, clear, type change, cancel or power-off is discarded.
- **`cancelLocate`** (the Cancel_Control): requires a read in progress. Call `read.cancel()`, then dispatch `read-cancelled` with the `readId`. The reducer applies the staging rules of Requirements 9.6 and 9.7 and emits `say search-cancelled`, which announces "Position search cancelled". The Controller prints no slip, shows no `ERROR`, and leaves `own` unchanged.
- **On `own-position`**: set `own`, reschedule the stale timer to `readAt + STALE_MS`, which dispatches `stale`, and start the Age_Text timer at `AGE_TICK_MS`.
- **On `read-failed`**: print the System notice of Requirement 9 for the code (`TIMEOUT` says that 30 seconds passed). `DENIED` also sets `errorUntil` for 3 s. `own` stays unchanged (Requirement 9.9). No retry.
- **`transmit`**: if staging is null, today's TEXT path. If staged: `sendBlock(staging, now)` is `reading` shows and announces "Still finding your position…", `stale` or `no-position` shows and announces "Position is old. Tap Location to refresh.". The announcement goes through `announce(key)`, which clears the live region and refills it on the next animation frame, so an activation is announced even when the hint text did not change. In both cases nothing is built, sent or queued, no read starts, and a fix that arrives later sends nothing (Requirements 20.8, 20.11 and 20.18). Otherwise read `mode = sendModeOf(group)` once, then build with `buildQuickWire` (which seals or not through `sealedFor`). A `TOO_LONG` result prints a notice naming how many bytes over the limit. The send goes through the existing `sendWire` and `runSend` with a Sent slip that carries the quick fields. On `ok`: clear the draft and staging (`sent-ok`), record the Message_Key (`markSent`).
- **`fire` handler** (`sendSos`): requires `quickEnabled`. If the Note exceeds 128 bytes, print the too-long notice and send nothing. Cancel a read in progress (its result is discarded by `readId`). Build with `buildQuickWire({ type: "sos", note, mode }, deps)`, with no `sealRequested`, so the frame is plain and `deps.sealBody` is never called. If the result is `SOS_NOT_SEALABLE` (a defect, not a user path), keep the draft, show `ERROR` for 3 s and print a System notice (Requirement 22.4). Send with `sendWire`. On `ok`: Sent slip with the Open_Mark, clear draft and staging, `markSent`, haptic `VIBRATE_SENT`. SD and `ATDT` come from the existing `tx-start` and `tx-end` events. The Send_Mode is not touched (Requirement 21.7).
- **Power off**: reset the guard, cancel the read, clear `own`, clear timers, apply `power-off` to staging. `powerReset` in the reducer clears `staging`, `sos`, `flash` and `connectSos`.
- **Guard events**: `sosPointer`, `sosKey`, `sosCancel` and `sosConfirm` call `stepGuard(state.sos, event, clock.now())`, store the new state, run effects (`fire` runs `sendSos`; `confirm-opened` and `confirm-closed` set a flash announcement with the keys `sos-confirm-open` and `sos-confirm-closed`; these flashes change the live announcement only, not the visible hint, so the Status_Window keeps its prior hint during the Confirm_Window; while Locked, `confirm-opened` also announces `copy.quick.sosOpen` (the SOS_Open_Notice) through the same `aria-live` region, after the `sos-confirm-open` text, on window open, Requirement 21.2), and reset the guard timer from `wakeAt`. A fault resets the guard through `start-failed` in the reducer.
- **Ticks**: `holdActive()` also returns true while the guard holds, so the existing tick loop runs at `HOLD_TICK_MS` during a hold.
- **Airtime**: `syncAirtime` reads `wellView(...).wireLength`, so a staged message and a mode change request airtime through the existing per-channel cache (Requirements 14.2 and 20.6). The SOS frame length (12 + Note, never +16) is requested on `fire`, which is the first time the app needs it.

### `src/ui/model/reducer.ts`, `status.ts`

`UiState` gains:

```ts
readonly staging: Staging | null;
readonly sos: GuardState;
/** Transient hint or announcement. */
readonly flash: { readonly key: FlashKey; readonly until: number } | null;
/** True while the CONNECT hold belongs to a heard SOS. */
readonly connectSos: boolean;
```

Events added: `stage` (carries a `StageEvent` result), `sos-guard` (carries the next `GuardState`), `flash`. The `slip` event now sets the CONNECT hold for `safe`, `location` and `sos` as it does for `heard`, and sets `connectSos` for `sos`. `frame-heard` clears `connectSos`. `HintKey` gains `finding`, `still-finding`, `position-old`, `search-cancelled`, `sos-heard`, `staged-safe`, `staged-location`, `already-staged`, `already-reading`, `cleared`, `sos-confirm-open`, `sos-confirm-closed`.

`statusView` hint precedence. LEDs and result code stay as today. Only `hintKey` changes, and `fault`, `send-error` and `sending` are never overridden.

1. `connect` row: `sos-heard` when `connectSos`, else `connect`.
2. Idle rows, first match: guard holding gives `sos-hold`; `too-long` (for the staged or TEXT well, from `wellView`); a live `flash` key other than the announce-only keys `sos-confirm-open` and `sos-confirm-closed` (those reach the `aria-live` region and never choose the visible hint); staging `reading` gives `finding` ("Finding your position…"); staging `stale` gives `position-old`; the existing rows.

`StatusView` gains `cancelable: boolean`, true while a read is in progress, so `StatusWindow` renders the Cancel_Control beside the Finding_Hint. The control exists only while it is true and matches Figma `321:40` (Requirements 8.14 and 23.10). `StatusView` also gains `sosOpen: boolean`, true only for the `sos-hold` row, so the window prints `copy.quick.sosOpen` as a second line. An open Confirm_Window adds no hint row and no `sosOpen`: the Status_Window keeps the hint and Readout that it showed before the tap (Requirement 5.8), and the SOS card carries `sosOpen`, `sosHonesty` and `sosHoldTip` as visible text. While Locked, the hold hint "Keep holding to send SOS…" is followed by the SOS_Open_Notice (Requirement 21.3), and in Open mode the second line is shown too so the behaviour is the same in both modes. The `role="status" aria-live="polite"` region of `StatusWindow` announces each change. Flash announcements (`staged-safe`, `cleared`, `sos-confirm-open` and the rest) use this region and no other, so the same text is not announced twice (Requirement 17.5). A flash lasts `FLASH_MS = 3000` (design parameter).

`transmitState(s, now)` uses `wellView` and `sendBlock`. For a staged message with `status` `ok`, a `sendBlock` of `reading`, `stale` or `no-position` gives the `soft` state: the key keeps its label, renders disabled-looking, has `aria-disabled="true"`, no native `disabled`, stays focusable and activatable, and carries `aria-describedby` that points at the `id` of the Status_Window hint element, so the screen reader reads the reason with the key (Requirements 20.8, 20.10 and 20.18). `TransmitKey` takes `soft` and `describedBy` props for this. The activation handler of a soft key never builds or sends. The Transmit key is truly disabled for too long, empty TEXT, power off, fault, sending and pending key load. A `describedBy` is set only in the `soft` state, so a native-disabled key carries no stale reference.

### `src/ui/model/tape.ts` and `persist.ts`

```ts
export interface QuickPlace { readonly lat: number; readonly lon: number; readonly accuracyM: number }
export type NearView =
  | { readonly kind: "here" }
  | { readonly kind: "away"; readonly meters: number; readonly bearing: number };

// added to the Slip union
| { kind: "sos";      id; at; text; bytes; hop; group?: string; relay?; passedOn? }
| { kind: "safe";     id; at; text; bytes; hop; group?: string; relay?; passedOn? }
| { kind: "location"; id; at; text; bytes; hop; group?: string; place: QuickPlace; near?: NearView; relay?; passedOn? }

// sent gains
readonly quick?: "sos" | "safe" | "location";
readonly place?: QuickPlace;     // location only, memory only
```

`GallerySlip` loses `"sos" | "safe" | "location"` because they are live kinds. The gallery fixtures move to the live `Slip` type.

Persistence, which is where Requirements 16.1 and 16.2 meet:

- `storedSlip` strips `relay` as today and also `near`, and strips `place` from a `sent` slip. The position of this phone is never written. A reloaded Sent LOCATION shows the kicker, byte count, channel, airtime and the honesty line, and no coordinates.
- A heard `location` slip keeps its `place`, because it is another person's position and Requirement 16.2 lists it.
- `parseSaved` accepts `sos`, `safe`, `location`: `text` capped at 1,024 characters, `bytes` recomputed, `hop` 0..15, `group` a Valid_Group_Name when present, `passedOn` only when `true`. A `location` slip needs `lat` in -90..90, `lon` in -180..180 and `accuracyM` an integer 0..255, otherwise the slip is dropped. A `sent` slip accepts `quick` only from the three values and never reads `place`. Array-valued fields still drop the slip. Loading never throws.
- Five new notice keys (`location-denied`, `location-unavailable`, `location-timeout`, `location-unsupported`, `location-invalid`) join the accepted `NoticeKey` list.

### `src/ui/model/near.ts`

```ts
export function formatCoords(lat: number, lon: number): string;      // "6.4612, 3.4031"
export function nearFor(own: LatLon | null, place: LatLon): NearView | null; // null: no Own_Position
export function formatDistance(meters: number): { kind: "here" } | { kind: "m" | "km"; text: string };
```

- `formatCoords` uses `toFixed(4)` on each value and turns `-0.0000` into `0.0000`. The slip holds the unrounded numbers.
- `formatDistance`: below 1 km, round to the nearest 10 m and show "m". If the rounded value reaches 1000, switch to km. Rounded value 0 (under 5 m) returns `here`. From 1 km to under 99.95 km, one decimal in km. From 99.95 km, integer km.
- The slip text is `"{distance} {compassPoint} of you"`, for example "1.2 km NE of you". With no Own_Position the slip shows `copy.quick.compareHint` ("Tap Location to compare."). The app never reads a position for this.
- The accuracy line "Position may be inaccurate" shows when the accuracy byte is 255, or when `accuracyM` is larger than the rounded distance shown.

### Components

| Component | Change |
|---|---|
| `QuickKeys` | Props `disabled`, `pressed: "safe" \| "location" \| null`, `busy`, `onSafe`, `onLocation`. Labels from `copy.quick` ("I’m safe", "Location", curly apostrophe). `aria-pressed` on the staged key. `aria-busy` and a busy look on Location while reading. Each key has a description (`aria-describedby`) saying it stages the message and that Transmit sends it. The hit area is a `::after` overlay of at least 44 px, as `slip-button` does, so the Figma 40 px height holds. |
| `SosButton` | Props `state`, `progress`, `describedBy`, and the pointer and key handlers of the wiring table. Name "SOS, hold 2 seconds to send". Context menu, text selection and touch callout are off (`user-select: none`, `-webkit-touch-callout: none`). Sends nothing on `click`. |
| `SosConfirm` (new) | The SOS_Card. Rendered only while `state.sos.confirmUntil !== null`. Holds the SOS_Open_Notice, then `copy.quick.sosHonesty`, then `copy.quick.sosHoldTip` as visible text, and a native button "Send SOS now" (`aria-describedby` points at the notice, 280 x 48 px). It takes focus on mount when `confirmBy === "key"`. It uses key tokens, never `--sos*` (Requirement 17.6). Sizes in "Resolved Figma nodes" (`321:35`). |
| `MessageWell` | Optional `stamp: { kind: "safe" \| "location"; ageText?: string; stale?: boolean; onClear }`. Renders the non-editable Stamp before the textarea: check icon and "I’m safe." for SAFE, pin icon, "Location" and the Age_Text for LOCATION with a position. When `stale` is true it renders the stale variant: the same Stamp plus the Old_Chip "OLD", with the Age_Text unchanged in `--ink-2`. The Stamp holds a native clear button, name "Clear staged message". The meter and airtime come from `wellView`. Sizes in "Resolved Figma nodes" (`321:30`). |
| `StatusWindow` | The hint element gets a stable `id` that `TransmitKey` references. While `cancelable`, it renders the Cancel_Control beside the Finding_Hint (native button, label "Cancel", name "Cancel finding position", styled and sized as Requirement 23.10 states: 44 x 44 px hit area, keyboard operable, present only while `cancelable`). |
| `TransmitKey` | `soft` and `describedBy` props for `aria-disabled` without `disabled`, as described under `transmitState`. |
| `Slip`, `SosSlip` | Render live `sos`, `safe`, `location` and the quick Sent variants. Kickers come from `copy.slip.safeKicker` and `copy.slip.locationKicker` (renamed from `safeStamp` and `locationStamp`). |
| `Screen`, `Device` | Mount `QuickKeys` and `SosButton` in the two Reserved_Slots in the live app (Figma `273:188` 304 x 40, `273:208` 78 x 95). The Transmit key keeps 100% of its row. `extras` still overrides for the Gallery. |

### Resolved Figma nodes (Requirement 23)

The five former Figma gaps are RESOLVED. The designer added the Well stamp set `321:30`, the SOS card `321:35` and the Finding hint `321:40`. The sizes, fonts and Tokens below are read from those nodes and replace the sizes that this design proposed earlier. `docs/figma-source-map.md` lists the nodes, and Design QA compares the build with them at 390 px width and records each difference in `docs/ui-design-qa.md`. Every control keeps a hit area of at least 44 x 44 px in code, even where the Figma frame is smaller.

| Node | Element | Size | Fonts, Tokens and shape | Notes |
|---|---|---|---|---|
| `321:30` | Well stamp set | 28 px high, width hugs content | Fill `--cap`, 1 px inside edge `--plate-lo`, shadow 0 1 1 rgba(0,0,0,.12), radius 4. Label Barlow Condensed SemiBold 12 `--ink`. Age_Text IBM Plex Mono 10 `--ink-2`. | One component with three variants. The Stamp is display only, and its text is never sent (Requirement 1.10). |
| `321:8` | Variant Type=I’m safe | 28 px high | Check icon 16 px (`public/art/icon-check.svg`) in `--meter-ok`, label "I’m safe." | No Age_Text. |
| `321:14` | Variant Type=Location | 28 px high | Pin icon 16 px (`public/art/icon-pin.svg`) in `--ink`, label "Location", Age_Text "position from N min ago" in `--ink-2` once a Staged_Position exists. | Before the fix arrives, the Stamp shows no Age_Text. |
| `321:22` | Variant Type=Location stale | 28 px high | As `321:14`, plus the Old_Chip "OLD": Barlow Condensed Bold 11, uppercase, `--ink` text on a `--meter-warn` fill, radius 3. The Age_Text stays `--ink-2`. | Amber is the chip fill only, never a text colour. The word "OLD" means the state does not rely on colour. |
| in `321:30` | × clear control | Glyph 16 px in a 28 px frame, hit area 44 x 44 px in code | Glyph `--ink-2`, `--ink` while pressed or focused, focus ring of the Source_Map. No red. | The 44 px hit area is a `::after` overlay, so the 28 px Stamp does not grow. Name "Clear staged message". |
| `321:35` | SOS card (SosConfirm) | 304 px wide, height hugs content (172 px with the current copy) | Padding 12, gap 10, fill `--cap`, radius 8, Slip shadow of `design-system.md`. No red Token. | Children in this order: Send now key, SOS_Open_Notice, SOS_Honesty, SOS_Hold_Tip. Placed above the SOS slot and absolutely positioned, so nothing reflows. It may cover the right end of the Quick keys row for up to 5 s. |
| in `321:35` | Send SOS now key | 280 x 48 px | Transmit key styling, label Barlow Condensed SemiBold 16, uppercase, tracking 1.6, `--ink-on-key`. | Native button. `aria-describedby` points at the notice. |
| in `321:35` | SOS_Open_Notice | Fills the card width | IBM Plex Sans SemiBold 12, `--ink`. Text `copy.quick.sosOpen`. | Visible text in every Send_Mode (Requirement 21.5). |
| in `321:35` | SOS_Honesty | Fills the card width | IBM Plex Sans Regular 12, `--ink-2`. Text `copy.quick.sosHonesty`, the exact first Figma sentences of Requirement 15.2. | Also shown on the Sent SOS slip. |
| in `321:35` | SOS_Hold_Tip | Fills the card width | IBM Plex Sans Regular 12, `--ink-2`. Text `copy.quick.sosHoldTip`, "Hold SOS for 2 s to send without this step." | Shown after SOS_Honesty on the SOS card only, never on the Sent SOS slip. |
| `321:40` | Finding hint | 276 x 44 px inside the Status_Window glass | "Finding your position…" in IBM Plex Mono Medium 11.5, `--ink-on-glass`. | Shows while a Location read is in progress. The hint element keeps the stable `id` that Transmit references. |
| in `321:40` | Cancel control | Hit area 44 px high and at least 44 px wide in code | "Cancel" in Barlow Condensed SemiBold 12, uppercase, tracking 1.2, underlined, `--ink-on-glass-strong`, inside the 276 x 44 px Finding hint. No red, no `--phosphor`. | Native button, visible label "Cancel", name "Cancel finding position". Keyboard operable (Tab, Enter and Space). The underline is the second cue. Exists only while a read is in progress (Requirements 8.14 and 23.10). |

CSS rules that follow from the nodes (class names are design parameters):

```css
.stamp { block-size: 28px; background: var(--cap); border-radius: 4px;
  box-shadow: inset 0 0 0 1px var(--plate-lo), 0 1px 1px rgba(0,0,0,.12); }
.stamp__label { font: 600 12px/1 "Barlow Condensed"; color: var(--ink); }
.stamp__age   { font: 400 10px/1 "IBM Plex Mono"; color: var(--ink-2); }   /* also when stale */
.stamp__old   { font: 700 11px/1 "Barlow Condensed"; text-transform: uppercase;
  color: var(--ink); background: var(--meter-warn); border-radius: 3px; }   /* amber is a fill only */
.sos-card     { inline-size: 304px; padding: 12px; gap: 10px; background: var(--cap); border-radius: 8px; }
.sos-card__send { inline-size: 280px; block-size: 48px; color: var(--ink-on-key);
  font: 600 16px/1 "Barlow Condensed"; text-transform: uppercase; letter-spacing: 1.6px; }
.finding      { inline-size: 276px; block-size: 44px; color: var(--ink-on-glass);
  font: 500 11.5px/1 "IBM Plex Mono"; }
.finding__cancel { min-inline-size: 44px; min-block-size: 44px; color: var(--ink-on-glass-strong);
  font: 600 12px/1 "Barlow Condensed"; text-transform: uppercase; letter-spacing: 1.2px;
  text-decoration: underline; }
```

A style scan in the component tests checks that `--meter-warn` appears as a `background` and never as a `color` in the Stamp rules, and that the Stamp, SOS card and Finding hint rules use no `--sos*` Token and no `--phosphor`.

Slip contents, from Requirements 12, 13 and 14:

- Heard `sos`: red `*** SOS ***` band (`--print-sos`) with the visible word "SOS", Note, hop, time, Pass-on action or reason.
- Heard `safe`: Kicker "I’M SAFE", Note line if any, hop, time.
- Heard `location`: Kicker "LOCATION", coordinates line, Note line, distance line (or compare hint), accuracy line, hop, time.
- Sent quick slip: Kicker (or SOS band), byte count, channel, airtime. SOS shows the Open_Mark always, and the SOS_Open_Notice when sent while Locked, plus `copy.quick.sosHonesty` (never `copy.quick.sosHoldTip`). LOCATION shows the coordinates sent and `copy.quick.locationHonesty`. SAFE and LOCATION show the Lock_Mark and Group_Name when sent sealed.

### `src/ui/copy.ts`: `copy.quick`

All strings live in `copy.quick` (Requirement 15.1). Drafts for review:

| Key | Text |
|---|---|
| `safeKey`, `locationKey` | "I’m safe", "Location" |
| `sosLabel` | "Hold 2 s" (Figma `256:217`) |
| `sosName` | "SOS, hold 2 seconds to send" |
| `sosOpen` | "SOS is sent open so anyone nearby can read it." (exact) |
| `sosHonesty` | "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services." (exact, first part of the Figma `321:35` text, Requirement 15.2). Used on the SOS card and the Sent SOS slip. |
| `sosHoldTip` | "Hold SOS for 2 s to send without this step." (exact, second part of the Figma `321:35` text). Used on the SOS card only, after `sosHonesty`. Never on the Sent SOS slip. |
| `sosConfirmOpen` | "Send SOS now is available for 5 seconds" |
| `sendNow` | "Send SOS now" |
| `locationHonesty` | "A position may need a clear view of the sky and may be inaccurate." |
| `finding`, `stillFinding`, `positionOld` | "Finding your position…", "Still finding your position…", "Position is old. Tap Location to refresh." |
| `cancel`, `cancelName`, `searchCancelled` | "Cancel", "Cancel finding position", "Position search cancelled" |
| `clearName`, `old` | "Clear staged message", "OLD" (the Old_Chip text, Figma `321:22`) |
| `ageNow`, `ageMinutes(n)` | "position from <1 min ago", "position from N min ago" (the function fills N) |
| `sosNotSealable` | "Nothing was sent. An SOS is always sent open." (System notice for `SOS_NOT_SEALABLE`, Requirement 22.4) |
| `inaccurate`, `compareHint`, `atYourPosition` | "Position may be inaccurate", "Tap Location to compare.", "At your position" |
| `stagedSafe`, `stagedLocation`, `alreadyStaged`, `cleared` | "I’m safe is staged. Transmit sends it.", "Location is staged. Transmit sends it.", "Already staged.", "Staged message cleared." |
| `locationDenied` and four more | Plain sentences for Requirement 9.1 to 9.5, no code and no browser constant. The timeout sentence says that 30 seconds passed. |
| `copy.slip.safeKicker`, `copy.slip.locationKicker` | "I’M SAFE", "LOCATION". Renamed from `safeStamp` and `locationStamp`. |

The strings name only Room, Call and Quiet, claim no delivery, and say "emergency services" only in the negated sentence of `sosHonesty`.

## Data Models

| Name | Where | Fields | Lifetime |
|---|---|---|---|
| `Staging` | `UiState` | type, position, reading, readId, tappedAt, stale | Memory. Cleared by send, clear, SOS send, type change, power-off. |
| `StagedPosition` | in `Staging` | lat, lon, accuracyM, readAt | Memory only. Never saved (`savedOf` picks fields by name). |
| Own_Position | Controller closure | lat, lon, accuracyM, at | Memory only. Cleared at power-off. |
| `GuardState` | `UiState.sos` | hold, confirmUntil, confirmBy, suppressClick | Memory. Reset by power-off and fault. |
| `place` on a heard `location` slip | tape | lat, lon, accuracyM | Saved when persistence is on (another person's position). |
| `place` on a sent slip | tape | lat, lon, accuracyM | Memory only. Stripped by `storedSlip`. |
| `near` on a `location` slip | tape | `here` or meters and bearing | Memory only. Stripped by `storedSlip`. |

### Body formats

| Type | Body |
|---|---|
| SOS (3) | Note, UTF-8, 0 to 128 bytes, always plain |
| SAFE (2) | Note, UTF-8, 0 to 128 bytes plain, or sealed (Note plus 16-byte tag) |
| LOCATION (1) | `lat24` (3), `lon24` (3), `acc` (1), Note. Sealed as one body while Locked. |

### Size table

Header and CRC trailer (12 bytes in a single frame) are unchanged. Airtime is the linear estimate `bytes × 0.096 s` from the 13.4 s / 140 byte rate in `frame-protocol` design ("Size table"). The app shows the encoder's real figure from `UiTransport.airtimeMs`, so these are estimates for DT fastest.

| Field | Bytes | Reason |
|---|---|---|
| Header plus CRC trailer | 12 | `frame-protocol`. This spec adds none. |
| SOS body | 0 to 128 | Optional Note. The type says "SOS". |
| SAFE body | 0 to 128 | Optional Note. |
| LOCATION latitude | 3 | 24 bits over 180 degrees. |
| LOCATION longitude | 3 | 24 bits over 360 degrees. |
| LOCATION accuracy | 1 | 0 to 254 m, 255 means 255 m or worse or unknown. |
| LOCATION Note | 0 to 121 (105 Locked) | Capacity minus 7. |
| GCM tag (SAFE and LOCATION while Locked) | 16 | IV is derived, so 0 IV bytes. SOS never carries it. |

| Message | Open: bytes | Open: airtime | Locked: bytes | Locked: airtime |
|---|---|---|---|---|
| SOS, no Note | 12 | 1.15 s, shown "~1.2 s" | 12 | 1.15 s |
| I'm safe, no Note | 12 | 1.15 s | 28 | 2.69 s, "~2.7 s" |
| Location, no Note | 19 | 1.82 s, "~1.8 s" | 35 | 3.36 s, "~3.4 s" |
| SOS, longest Note (128) | 140 | 13.44 s, "~13.4 s" | 140 | 13.44 s |
| I'm safe, longest Note (128 Open, 112 Locked) | 140 | 13.44 s | 140 | 13.44 s |
| Location, longest Note (121 Open, 105 Locked) | 140 | 13.44 s | 140 | 13.44 s |

Capacities come from `plaintextCapacity`: 128 plain and 112 sealed. Each Note byte adds about 0.1 s. Sources: byte counts from the codec layout above, airtime from `frame-protocol/design.md` "Size table" and Figma 15-byte example (see note 1).

### TTL and relay

`SOS_TTL = 7` sits beside `SEND_TTL = 3` in `src/ui/model/quick-send.ts` and is at most `MAX_TTL` (15). A received quick frame is a Relayable_Frame under `relay` 1.6, so `src/protocol/relay.ts` and `relayView` need no new rule. `relayView` is extended only to treat `sos`, `safe` and `location` slips like `heard` (same relayable list). A quick Sent slip is not relayable.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on the prework. The checks of 1.1, 1.2, 1.4, 1.5, 1.6, 4.1 and 4.2 collapse into two wire-shape properties (SAFE and LOCATION, and SOS). 2.2, 2.3, 2.7 and 1.3 collapse into the codec round trip. 2.4 to 2.6 collapse into one error property. 3.2, 3.7 and 3.4 split into a distance property and a bearing and compass property. 5.1, 5.3, 5.4, 5.5, 5.6, 5.9, 5.10, 5.11 and 5.15 collapse into one guard property with an independent oracle. 7.1, 8.4, 20.1, 20.3, 20.4, 20.5, 20.6 and 4.3 collapse into one staging-model property. 1.9, 4.4, 6.3 and 20.7 collapse into the length guard. 22.1 to 22.3 and 22.5 are one property (SOS never sealed), separate from the SOS wire shape of 1.7 because it varies the sealing request and the key. 8.6, 8.15 and 9.3 are one property over the arrival time of a fix (the LOCATE_MS window). 20.8 to 20.11 and 20.18 split into an age gate (19.24) and a sequence gate (the earlier addition). 12.3, 12.6 and 12.7 are one formatting property. The Age_Text of 20.16 is folded into the formatting property. Requirement 19 items 19.2 to 19.19 and 19.22 to 19.24 map one to one to Properties 1 to 18 and 19 to 21. Properties 22 and 23 are the two additions beyond Requirement 19 and are required like the others. Requirement 19.10 is an example set, 19.20 a source scan and 19.21 the e2e suite, so they are listed under "Testing Strategy". All properties are required tests.

### Property 1: Location round trip and precision bound

For any latitude from -90 to 90, longitude from -180 to 180, accuracy from 0 to 1000 (or missing, or non-finite) and Note of valid UTF-8 within the Note limit, `decodeLocation(encodeLocation(x))` returns a latitude within `90 / (2^24 - 1)` degrees, a longitude within `180 / (2^24 - 1)` degrees, accuracy `min(255, ceil(accuracyM))` (255 when missing or non-finite) and the same Note bytes, and the returned Note does not alias the input.

**Validates: Requirements 1.3, 2.1, 2.2, 2.3, 2.7, 19.2**

### Property 2: Canonical form and decode range

For any byte array of 7 bytes or more, `decodeLocation` returns a latitude from -90 to 90 and a longitude from -180 to 180, and `encodeLocation` applied to the decoded fields returns a body whose first 7 bytes equal the input's first 7 bytes.

**Validates: Requirements 2.7, 2.9, 19.3**

### Property 3: Body length and length guard

For any position in range and any Note, the encoded Location_Body is exactly 7 plus the Note byte length. For any quick type, either Send_Mode and any Note (including multi-byte UTF-8, where the character count and the byte count differ), the builder returns `TOO_LONG` without calling `newMessageId`, `sealBody`, `makeFrames` or `encodeFrame` when the Note byte count exceeds `noteLimit(type, mode)`, and builds a wire of at most 140 bytes when it does not.

**Validates: Requirements 1.9, 2.1, 4.4, 6.3, 14.1, 19.4, 20.7**

### Property 4: Out-of-range rejection

For any latitude outside -90..90 or any non-finite latitude, `encodeLocation` returns `BAD_LATITUDE`. For any longitude outside -180..180 or non-finite, with a valid latitude, it returns `BAD_LONGITUDE`. When both are bad it returns `BAD_LATITUDE`. It never throws.

**Validates: Requirements 2.4, 2.5, 2.6, 2.10, 19.5**

### Property 5: Decode is total

For any byte array of length 0 to 200, and for any non-array input, `decodeLocation` returns without throwing, and returns `BODY_TOO_SHORT` for every input shorter than 7 bytes.

**Validates: Requirements 2.8, 2.10, 19.6**

### Property 6: Distance is a metric on the sphere

For any positions a and b in range, including poles, the 180-degree meridian and antipodes, `distanceMeters(a, b)` is finite, at least 0, equals `distanceMeters(b, a)` within 1e-6 m, is 0 when a equals b, and is at most half the circumference (20,015,087 m).

**Validates: Requirements 3.1, 3.3, 3.4, 19.7**

### Property 7: Triangle inequality

For any positions a, b and c in range, `distanceMeters(a, c)` is at most `distanceMeters(a, b) + distanceMeters(b, c)` plus 1e-3 m.

**Validates: Requirements 3.1, 19.8**

### Property 8: Bearing range and compass totality

For any positions a and b in range, `bearingDegrees(a, b)` is finite, at least 0 and below 360, and for any bearing from 0 up to but not including 360, `compassPoint` returns exactly one of the 8 points, with the point equal to `floor(((b + 22.5) % 360) / 45)` in the order N NE E SE S SW W NW.

**Validates: Requirements 3.2, 3.4, 3.7, 19.9**

### Property 9: Codec error in metres

For any position a in range, the haversine distance between a and the position decoded from `encodeLocation(a)` is at most 1.4 m.

**Validates: Requirements 2.2, 19.9**

### Property 10: Slip kind mapping

For any header type from 0 to 5, either value of the encrypted flag and either open result, `slipKindFor` returns exactly one kind from the closed set and never throws. It returns `sos` only for type 3, `safe` only for type 2, `location` only for type 1, `key-offer` for type 4, `unreadable` for type 5, and `locked-no-key` for every encrypted frame of type 0 to 3 that is not opened. A frame that the mapper shows as `sos`, `safe` or `location` also decodes to that type in `quickSlipFromBody`, and a LOCATION body under 7 bytes yields the `unreadable` slip with no coordinate.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 19.11**

### Property 11: Hold_Guard fires only through the guard

For any sequence of Hold_Guard events (`down`, `up`, `repeat`, `cancel`, `click`, `confirm`, `reset`, `tick`, for both sources) with non-decreasing time stamps, the guard emits `fire` if and only if some hold lasted at least `HOLD_MS` with no interrupting event, or a `confirm` event came while a window opened by a `click` or a key release was open (less than `CONFIRM_MS` after the latest opening or restart, with no close in between). It emits at most one `fire` per hold and at most one per window, and none when every hold is shorter than `HOLD_MS` and no `confirm` came inside a window. The result equals that of an independent oracle that replays the sequence.

**Validates: Requirements 5.1, 5.3, 5.4, 5.5, 5.6, 5.9, 5.10, 5.11, 5.15, 19.12**

### Property 12: SOS is never sent without the guard

For any sequence of user events on the SOS button and the Send now button, fed to the Controller with a fake transport and fake clock, the number of type 3 frames sent is 0 when every hold is shorter than `HOLD_MS` and no Send now activation falls inside a window (taps, clicks, Enter and Space presses, synthetic clicks, pointer leaves), exactly 1 for a hold of `HOLD_MS` or longer, exactly 1 for a tap followed by a Send now activation less than `CONFIRM_MS` later, and 0 for an activation `CONFIRM_MS` or more later.

**Validates: Requirements 4.11, 5.7, 5.18, 6.1, 19.13**

### Property 13: SAFE and LOCATION wire shape

For any SAFE or LOCATION message sent through the Controller with a fake transport, in Locked and in Open mode, with any Note and any fix, the wire is at most 140 bytes, decodes with `decodeFrame`, has the type of the Stage_Type, `total` 1, hop 0 and `ttl` `SEND_TTL`, has the encrypted flag set if and only if the mode was Locked at the moment of Transmit, and a Locked wire opens with `openBody` to the Note (SAFE) or to the Location_Body (LOCATION). Each send uses a new message ID.

**Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6, 4.1, 4.2, 4.3, 19.14**

### Property 14: SOS wire shape

For any SOS sent through the Controller with a fake transport, in Locked and in Open mode, with any Note up to 128 bytes, the wire has the encrypted flag clear, `ttl` `SOS_TTL`, `total` 1, hop 0, carries the Note as its plain body, and `sealBody` has zero calls.

**Validates: Requirements 1.2, 1.7, 4.2, 21.1, 22.3, 19.15**

### Property 15: Quick messages pass on unchanged

For any wire built for a SOS, SAFE or LOCATION message with `ttl` of at least 1, `relayWire` returns a wire that differs from the input only in the routing byte and the CRC, and `slipKindFor` returns the same kind for the held wire and the patched wire.

**Validates: Requirements 13.1, 13.2, 13.3, 19.16**

### Property 16: Staging model

For any sequence of taps on "I’m safe" and "Location" (with fixes delivered), edits of the Note, clears, Send_Mode changes and channel changes, with no Transmit and no SOS, the Controller makes zero calls of `UiTransport.send`. When the sequence is followed by one Transmit with the staged conditions met, it makes exactly one call, whose wire has the last Stage_Type, the last Note and the Send_Mode at that moment, and afterwards the draft and staging are empty. A clear keeps the Note as the draft.

**Validates: Requirements 4.3, 7.1, 8.4, 20.1, 20.3, 20.4, 20.5, 20.6, 19.17**

### Property 17: Geolocation call discipline

For any run of the Controller with a fake Position_Reader, including runs that power on, hear LOCATION frames, change mode and press Transmit, the number of reads started is at most the number of Location taps that were accepted, is 0 for a run with no Location tap, and `watchPosition` is never called.

**Validates: Requirements 8.1, 8.2, 8.3, 19.18**

### Property 18: No position in storage

For any run of the Controller with Quick_Actions, a storage recorder sees no written value that contains the Own_Position, a Staged_Position, a distance, a direction, or the coordinates of a Sent slip.

**Validates: Requirements 8.10, 12.8, 16.1, 19.19**

### Property 19: SOS is never sealed

For any Send_Mode (Open or Locked), any Active_Group or none (a key or no key), any Note up to the Note limit (including multi-byte UTF-8) and any value of the sealing request flag (absent, false, true), a request of type SOS to `buildQuickWire` with an injected counting `sealBody` returns either a frame with the encrypted flag clear whose body equals the Note bytes, or the error `SOS_NOT_SEALABLE` when the flag is true. It never returns a frame with the encrypted flag set, and the injected `sealBody` has zero calls. When the flag is true it returns `SOS_NOT_SEALABLE`, builds no frame and calls neither `newMessageId` nor `sealBody`. A request of type SAFE or LOCATION with the same inputs never returns `SOS_NOT_SEALABLE`.

**Validates: Requirements 1.7, 22.1, 22.2, 22.3, 22.5, 19.22**

### Property 20: Location read window

For any arrival time t from 0 to 40,000 ms after a Location tap, any cancel time (or none), and any time at which the permission prompt was answered, driven through the Position_Reader with a fake clock and the staging reducer: a fix that arrives at t before the cancel and with t below `LOCATE_MS` (30,000 ms) becomes the Staged_Position and the Own_Position, with `readAt` equal to t after the tap. A fix that arrives at t of `LOCATE_MS` or more, or after a cancel, leaves the staging and the Own_Position unchanged. A read that reaches `LOCATE_MS` with no fix ends with the timeout reason, and a read ended by Cancel applies Requirement 9.6 or 9.7 and prints no slip.

**Validates: Requirements 8.1, 8.6, 8.15, 9.3, 9.6, 9.7, 19.23**

### Property 21: Transmit age gate

For any age a of a Staged_Position from 0 to 600,000 ms and any read-in-progress flag, activating Transmit with a staged LOCATION calls `UiTransport.send` exactly once if and only if a is below `STALE_MS` (300,000 ms) and no read is in progress, and otherwise calls it zero times, keeps the staging and the Note, starts no read, and shows the matching hint (`position-old` for a stale position, `still-finding` for a read in progress). An age of exactly `STALE_MS` is stale. For a SAFE with the same inputs the age and the read flag are irrelevant.

**Validates: Requirements 20.9, 20.10, 20.11, 20.18, 19.24**

### Property 22: Stale and pending positions never go out (addition)

For any sequence of Location taps, fix deliveries, read failures, Cancel activations, clock advances and Transmit activations, a LOCATION frame is sent only when the staged position was read for the current staging, no read is in progress, and the position is younger than `STALE_MS` at the Transmit activation. An activation while a read is in progress, or with a stale position, sends nothing, is not queued, and does not start a read. No send occurs when a fix arrives later.

**Validates: Requirements 8.5, 20.8, 20.9, 20.10, 20.11, 9.6, 9.7**

### Property 23: Distance, coordinate and age formatting (addition)

For any distance from 0 to the half circumference, `formatDistance` returns `here` below 5 m, "m" in steps of 10 below 1 km, "km" with one decimal from 1 km to below 99.95 km, and whole "km" above, and the shown value differs from the true distance by at most 5 m, 50 m or 500 m in those three ranges. For any position in range, `formatCoords` returns two signed decimals with 4 decimals, separated by a comma and a space, and never `-0.0000`. For any age from 0 to 600,000 ms, `positionAge` returns `N = floor(age / 60,000)`, the text "position from <1 min ago" when N is 0 and "position from N min ago" otherwise, and `stale` exactly when the age is at least `STALE_MS`.

**Validates: Requirements 12.3, 12.6, 12.7, 20.16, 20.17**

## Error Handling

| Condition | Where | Result |
|---|---|---|
| Note over the limit | `buildQuickWire` | `TOO_LONG`. No protocol call. Notice names how many bytes over. Draft and staging kept. |
| Request to seal an SOS | `buildQuickWire` | `SOS_NOT_SEALABLE`. No frame, no `sealBody`, no send. `ERROR` 3 s and the `sosNotSealable` notice. Draft kept. |
| Invalid fix | `PositionReader`, `encodeLocation` | `INVALID` or `BAD_POSITION`. Notice: position was not valid. |
| `sealBody` fails while Locked | sealed builder | `SEAL_FAILED`. No open fallback. `ERROR` and `send-failed` notice. Draft and staging kept. |
| `send` returns `BUSY` | `sendWire` | Existing flash. Draft and staging kept. |
| `send` fails otherwise | `sendWire` | `ERROR` 3 s, notice. Draft and staging kept. |
| Permission denied | reader | `ERROR` 3 s and notice. Staging cleared if no earlier position. |
| Unavailable, timeout (30 s from the tap), unsupported | reader | Notice. Staging cleared if no earlier position, else kept with the earlier position. No retry. |
| Cancel of a read | Cancel_Control, controller | Read cancelled, "Position search cancelled" announced, no slip, no `ERROR`. Same staging rule as a failed read. |
| Late read result (after SOS, clear, type change, power-off, cancel, 30 s limit) | reader, `reduceStaging` | Dropped by the reader's winner rule and by `readId` and `tappedAt`. |
| Transmit while reading or with a position of 5 minutes or more | controller | `aria-disabled` key, hint only (`still-finding` or `position-old`), announced. Nothing built, sent or queued. |
| Power off during hold, window or read | controller, reducer | Guard reset, read cancelled, staging cleared, `own` cleared. |
| LOCATION body under 7 bytes (heard) | receive | `unreadable` notice with pass-on if relayable. No coordinates. |
| Frame with invalid UTF-8 Note | receive | Lenient decode. A slip still prints. |
| Stored slip with bad coordinates or accuracy | `parseSaved` | Slip dropped. Loading continues. |

No function in `src/protocol` throws on data errors. They return `Result`.

## Testing Strategy

Property-based testing applies. The codec, Geo, Slip_Mapper, Hold_Guard, staging reducer, wire builders and formatters are pure functions with large input spaces. The Controller properties use a fake transport, a fake clock and a fake Position_Reader, so they are fast and deterministic. UI rendering, CSS, tokens and Figma fidelity use example, snapshot and scan tests, not properties.

### Property tests

- Library: fast-check with Vitest. Every property runs at least 100 iterations (`numRuns: 100` or more). Each test prints the seed on failure.
- Each correctness property is implemented by one property-based test. Each test carries the comment `Feature: quick-actions, Property N: <title>`.
- Files, matching Requirement 19.1:

| File | Properties |
|---|---|
| `src/protocol/location.prop.test.ts` | 1, 2, 3 (length part), 4, 5 |
| `src/protocol/geo.prop.test.ts` | 6, 7, 8, 9 |
| `src/ui/model/quick-slip.prop.test.ts` | 10, 15 |
| `src/ui/model/sos-hold.prop.test.ts` | 11, 12 |
| `src/ui/model/staging.prop.test.ts` | 3 (guard part), 13, 14, 16, 17, 18, 19, 20, 21, 22 |
| `src/ui/model/near.prop.test.ts` | 23 (the formatting and Age_Text properties are an addition to Requirement 19.1's list) |

All 23 properties are required. None is optional.

- Generators: fixes include poles, the 180-degree meridian, 0/0 and values on quantisation boundaries. Notes mix ASCII and multi-byte UTF-8 so that character count and byte count differ, and sit around each limit. Guard sequences draw events and gaps from 0 to 7000 ms with extra weight near 2000 and 5000. The guard oracle recomputes the result from the sequence and does not call `stepGuard`.
- Fast and slow: all of the above run in Node with `environment: node` and use no ggwave WASM. A single slow test (`*.slow.test.ts`, few runs) sends one SOS, one SAFE and one LOCATION through the real encoder and decoder to confirm the 7 binary bytes survive, with the CRC rejecting corrupted frames.

### Unit and example tests

- Geo fixed examples (Requirement 3.5, 3.6, 19.10): cardinal bearings, (0,0) to (0,1) = 111,195 m within 100 m, compass N for 0 and 359, NE 45, E 90, SW 225, NW 315, Paris to London about 344 km within 2 km.
- Codec fixed examples: poles, (0,0), `lat24 = N` decodes to exactly 90.
- Hold_Guard examples: hold of 1999 ms and 2000 ms, key repeat, click after a fired pointer hold (suppressed), click after an early pointer release (opens the window), window restart, `confirm` at 4999 ms and at 5000 ms.
- `position-reader.test.ts` with the fake clock: options passed to `getCurrentPosition` (`timeout` 30,000), own 30 s timer wins over a late callback, a fix at 29,999 ms after a slow permission answer is accepted, a fix at 30,000 ms is ignored, `cancel`, `UNSUPPORTED`, each error mapping.
- Controller examples: SOS cancels a pending read and discards its result, SOS with a staged message sends only the SOS, `sealBody` failure sends nothing, `SOS_NOT_SEALABLE` shows `ERROR` and a notice, `BUSY` keeps staging, power-off clears everything, no `transport.start` from any quick action, Cancel announces "Position search cancelled" and prints no slip, Transmit activation while reading or stale announces the hint, the Age_Text refreshes at `AGE_TICK_MS` and the stale hint is announced once.
- Component examples for Transmit: `aria-disabled="true"` without `disabled`, focusable, `aria-describedby` equal to the id of the hint element, absent when truly disabled.
- Receive examples: sealed SOS not opened gives `locked-no-key` and one `VIBRATE_HEARD`; opened sealed SOS gives one `VIBRATE_SOS`; own echo and duplicate print nothing; Locked mode with no key.
- Persist examples: a Sent LOCATION is stored without `place`; a heard LOCATION keeps it; a slip with latitude 91 is dropped; `near` is never stored.
- Copy test: `copy.quick` holds none of the banned claims (Requirements 15.5, 15.6, 15.7, 15.9), `sosOpen`, `sosHonesty` and `sosHoldTip` equal their exact strings, `sosHoldTip` is not part of `sosHonesty`, and `copy.quick` has no `sosReach` key. A component test checks that the SOS card shows `sosHonesty` then `sosHoldTip` and the Sent SOS slip shows `sosHonesty` and not `sosHoldTip`.
- Source scans (extend the `ui-shell` scan): `navigator.geolocation` only in `position-reader.ts`; `watchPosition` nowhere; no `fetch`; no remaining `safeStamp` or `locationStamp` (renamed to `safeKicker` and `locationKicker`); `sealBody` is imported only by the builder and the existing TEXT path, never by the SOS handler; `--sos*` and `--print-sos` only in the SOS button, ring and band files; the Hold_Guard has no `Date` and no DOM global; `layering.test.ts` for `location.ts` and `geo.ts`.
- Component tests: names, descriptions, `aria-pressed`, 44 px hit areas through the CSS rule scan, Reserved_Slot sizes in the Device test, Send now exists only with an open window and takes focus after a key open, Stamp and its clear button.

### E2E (Playwright, Chromium)

Cases of Requirement 19.21, with the fake clock and the fake position script (`vite preview` build): I'm safe stage then Transmit; Location stage with a granted fix (Playwright `setGeolocation` and permission) then Transmit; permission denial; 30 s timeout; Cancel of a read; a fix that arrives after a slow permission answer but before 30 s and is accepted; a stale position after 5 minutes that makes Transmit refuse with the hint; a failed fix; SOS with a 2 s hold; early release that sends nothing; tap then "Send SOS now"; tap then a 5 s wait that sends nothing; SOS in Locked mode heard as a plain SOS by a second page. The Geolocation prompt on iOS and Android is a manual check on real phones and is stated as such. WebKit audio is also manual (`tech.md`).

### Design QA

Compare the built screens with Figma New screen 14 (`256:2`) and the slips `213:480`, `270:569`, `270:589` through the Design QA task, using `docs/ui-design-qa.md`. The open notes below are the items to settle there.

## Design notes and open items

1. **Well readout versus Figma "15 / 128 B", "~1.4 s on air" (decided).** The Figma well for a staged I'm safe shows "✓ I’m safe." with 15 bytes. That is the byte length of the Stamp text, which the app does not send, because the type already says SAFE (Requirement 1.10). The app shows the real byte count (0 / 128 B for a SAFE with no Note, 7 / 128 B for a LOCATION with no Note) and the real airtime of the frame (`12 + body`, plus 16 Locked). The Figma figures are illustrative. `docs/ui-design-qa.md` records this (Requirements 18.9 and 23.11), so Design QA does not report it as a defect.
2. **Figma gaps (RESOLVED).** The designer added the Well stamp set `321:30` (variants `321:8`, `321:14`, `321:22`), the SOS card `321:35` and the Finding hint `321:40`. "Resolved Figma nodes" under Components records their exact sizes, fonts and Tokens (Requirement 23). Design QA compares the build with these nodes and records differences in `docs/ui-design-qa.md`.
3. **Stale state (decided).** A stale position shows the Old_Chip ("OLD", `--ink` on `--meter-warn`, radius 3) and keeps the Age_Text in `--ink-2`. Amber is a fill only and never a text colour on paper or in the well (Requirements 20.17, 23.4, 23.5).
4. **SOS honesty copy (decided).** The Figma text of `321:35` is canonical and is held in two strings (Requirement 15.2). `copy.quick.sosHonesty` states what an SOS can and cannot do and shows on the SOS card and on the Sent SOS slip (Requirement 15.4). `copy.quick.sosHoldTip` ("Hold SOS for 2 s to send without this step.") shows on the SOS card only, after `sosHonesty`, and never on the Sent slip.
5. **"Disabled" Transmit versus a Transmit that can be activated.** Requirement 20.10 says the key is `aria-disabled` while a position is stale or a read is in progress, and 20.11 says an activation then shows a hint. The design uses `aria-disabled` (focusable, activatable, styled as disabled, `aria-describedby` the hint) for `reading`, `stale` and `no-position`, and true `disabled` for all other cases.
6. **Sealed SOS cue timing.** Requirement 11.2 gives one `VIBRATE_SOS` and not `VIBRATE_HEARD` for a printed SOS slip, while `crypto` 10.1 vibrates at frame arrival, before the open finishes. For a sealed frame with header type 3 only, the design defers the one cue to the commit, as Requirements 11.9 and 18.8 state. This build never sends a sealed SOS (Requirement 22), so the case arises only from another build.
7. **Key activation and `click`.** Native buttons fire `click` on Enter at key down and on Space at key up. The design stops both and treats an early key release as a tap that opens the window. A pointer short press opens it through the `click` that follows. A `click` that follows a completed pointer hold is suppressed, so a successful hold does not also open the window.
8. **Kicker names.** Requirement 12 names `copy.slip.safeKicker` and `copy.slip.locationKicker`. The code has `safeStamp` and `locationStamp` today (`copy.ts` lines 46 and 47). The design renames them and updates `Slip.tsx`, the Gallery and every reference, and a source scan fails if the old names remain. "Stamp" then means only the well mark.
9. **Not-yet-requirement behaviour.** Negative finite accuracy clamps to 0. A sealed multi-frame frame of types 1 to 3 keeps the existing `unsupported` notice. Properties 22 and 23 go beyond Requirement 19 and are required tests all the same.
10. **Cross-spec amendments to carry out with this design** (Requirement 18): `ui-shell` 7.5, 15.1, 15.3, 15.4, 16.3; `crypto` 10.1 (type 3 timing, Requirements 11.9 and 18.8), 10.7 and its Locked_No_Key_Slip definition; `relay` Heard_Slip definition and 4.3, 4.16; `design-system.md` Quick keys and SOS notes; `docs/figma-source-map.md` rows "Quick keys" and "New screen 14" from deferred to build; every clause that says all messages follow the Send_Mode. `src/protocol/relay.ts` and the `frame-protocol` size table stay unchanged.
