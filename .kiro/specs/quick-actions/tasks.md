# Implementation Plan: quick-actions

## Overview

The plan builds quick actions (SOS, I'm safe, Location) bottom-up in TypeScript. Pure protocol code comes first (Location_Codec, Geo), then the pure `src/ui/model` modules (Hold_Guard, staging reducer, formatters, well view, quick-send builder, Slip_Mapper), then the Position_Reader, state and persistence changes, the Controller, the components, the e2e suite and the cross-spec and doc amendments of Requirement 18. Each step ends wired into the previous ones.

All 23 correctness properties are required tests. No test sub-task is optional, so none carries the `*` postfix. This includes Properties 22 and 23 (the two additions beyond Requirement 19), and the SOS-never-sealed (19), 30 s read window (20) and Transmit age-gate (21) properties.

Conventions that apply to every task:

- Property tests use fast-check with `numRuns` of at least 100, print the seed on failure, and carry the comment `Feature: quick-actions, Property N: <title>`.
- Tests sit next to the code. `src/protocol` code runs in Node and never imports `src/audio` or `src/ui`. `src/ui` imports the codec and Geo through `src/protocol/index.ts` only.
- On this Windows machine run `npm.cmd` and `npx.cmd`. Do not change the execution policy. Do not start dev servers or watchers. Use `npx.cmd vitest run <file>` for single runs.
- `package.json` already has `typecheck`, `lint`, `test`, `test:props`, `test:slow` and `test:e2e`, and `vitest.slow.config.ts` includes `src/**/*.slow.test.ts`. No script needs to be added.
- No network calls, no new dependencies, no literal colours in components. `src/protocol/relay.ts` and the `frame-protocol` size table stay unchanged.

## Tasks

- [x] 1. Protocol layer: Location_Codec and Geo
  - [x] 1.1 Implement `src/protocol/location.ts` and export it
    - Add `LOCATION_FIXED_LEN`, `ACCURACY_UNKNOWN`, `LocationFix`, `DecodedLocation`, `encodeLocation` and `decodeLocation` as in the design (24-bit quantisation with `N = 2^24 - 1`, accuracy `min(255, ceil(acc))` clamped at 0, 255 for missing or non-finite)
    - Check latitude first, then longitude. Return `Result` values, never throw, return a copied Note array on decode, return `BODY_TOO_SHORT` for a non-`Uint8Array` or a body under 7 bytes
    - Export both functions and their types from `src/protocol/index.ts` and add the new names to the function list in `src/protocol/layering.test.ts`
    - _Requirements: 1.3, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12_

  - [x] 1.2 Implement `src/protocol/geo.ts` and export it
    - Add `LatLon`, `CompassPoint`, `EARTH_RADIUS_M = 6_371_008.8`, `distanceMeters` (haversine with `h` clamped to 0..1), `bearingDegrees` (wrapped into [0, 360)) and `compassPoint` (non-finite maps to N)
    - Export the three functions and their types from `src/protocol/index.ts` and add them to `layering.test.ts`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [x] 1.3 Write example tests for the codec and Geo
    - `src/protocol/location.test.ts`: poles, (0,0), `lat24 = N` decodes to exactly 90 and `lon24 = N` to exactly 180, negative accuracy clamps to 0, Note copy does not alias the input
    - `src/protocol/geo.test.ts`: cardinal bearings within 0.01 degrees, (0,0) to (0,1) is 111,195 m within 100 m, compass N for 0 and 359, NE 45, E 90, SW 225, NW 315, Paris to London about 344 km within 2 km, `a` against itself gives 0 and 0
    - _Requirements: 2.9, 3.3, 3.5, 3.6, 3.7, 19.10_

  - [x] 1.4 Write property test for location round trip and precision bound
    - Create `src/protocol/location.prop.test.ts` with generators for poles, the 180-degree meridian, 0/0 and quantisation boundaries, and Notes of mixed ASCII and multi-byte UTF-8
    - **Property 1: Location round trip and precision bound**
    - **Validates: Requirements 1.3, 2.1, 2.2, 2.3, 2.7, 19.2**

  - [x] 1.5 Write property test for canonical form and decode range
    - Add to `src/protocol/location.prop.test.ts`
    - **Property 2: Canonical form and decode range**
    - **Validates: Requirements 2.7, 2.9, 19.3**

  - [x] 1.6 Write property test for the encoded body length (codec part)
    - Add to `src/protocol/location.prop.test.ts`: the encoded Location_Body is exactly 7 plus the Note byte length
    - **Property 3: Body length and length guard (codec part)**
    - **Validates: Requirements 2.1, 19.4**

  - [x] 1.7 Write property test for out-of-range rejection
    - Add to `src/protocol/location.prop.test.ts`, including NaN and infinities and the both-bad case that returns `BAD_LATITUDE`
    - **Property 4: Out-of-range rejection**
    - **Validates: Requirements 2.4, 2.5, 2.6, 2.10, 19.5**

  - [x] 1.8 Write property test for total decoding
    - Add to `src/protocol/location.prop.test.ts`: byte arrays of length 0 to 200 and non-array inputs never throw, and anything under 7 bytes gives `BODY_TOO_SHORT`
    - **Property 5: Decode is total**
    - **Validates: Requirements 2.8, 2.10, 19.6**

  - [x] 1.9 Write property test for distance as a metric
    - Create `src/protocol/geo.prop.test.ts` with positions that include poles, the 180-degree meridian and antipodes
    - **Property 6: Distance is a metric on the sphere**
    - **Validates: Requirements 3.1, 3.3, 3.4, 19.7**

  - [x] 1.10 Write property test for the triangle inequality
    - Add to `src/protocol/geo.prop.test.ts`
    - **Property 7: Triangle inequality**
    - **Validates: Requirements 3.1, 19.8**

  - [x] 1.11 Write property test for bearing range and compass totality
    - Add to `src/protocol/geo.prop.test.ts`, with the oracle `floor(((b + 22.5) % 360) / 45)`
    - **Property 8: Bearing range and compass totality**
    - **Validates: Requirements 3.2, 3.4, 3.7, 19.9**

  - [x] 1.12 Write property test for the codec error in metres
    - Add to `src/protocol/geo.prop.test.ts`: `distanceMeters(a, decode(encode(a)))` is at most 1.4 m
    - **Property 9: Codec error in metres**
    - **Validates: Requirements 2.2, 19.9**

- [x] 2. Checkpoint - Protocol layer
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. UI model: Hold_Guard, staging, formatters and well view
  - [x] 3.1 Implement the Hold_Guard in `src/ui/model/sos-hold.ts`
    - Add `HOLD_MS`, `CONFIRM_MS`, `IDLE_GUARD`, `GuardState`, `GuardEvent`, `GuardEffect`, `stepGuard` (with `advance` first), `holdProgress` and `wakeAt`, following the transition table of the design
    - Import no DOM global, no Preact and no `Date`. Time arrives as an argument
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.15, 5.16_

  - [x] 3.2 Write unit tests for the Hold_Guard
    - `src/ui/model/sos-hold.test.ts`: hold of 1999 ms and 2000 ms, key repeat ignored, click after a fired pointer hold is suppressed, click after an early pointer release opens the window, early key release opens the window, window restart on a second tap, a hold start closes the window, `confirm` at 4999 ms and at 5000 ms, `reset`
    - _Requirements: 5.1, 5.3, 5.6, 5.8, 5.9, 5.10, 5.11, 5.15_

  - [x] 3.3 Implement the staging reducer in `src/ui/model/staging.ts`
    - Add `STALE_MS = 300_000`, `LOCATE_MS = 30_000`, `AGE_TICK_MS = 30_000`, `Fix`, `StagedPosition`, `Staging`, `StageEvent`, `StageEffect`, `reduceStaging` (never throws, returns the same object for no-ops), `sendBlock` (order: reading, no-position, stale; age of exactly `STALE_MS` is stale) and `positionAge`
    - Apply the `readId` and `tappedAt < LOCATE_MS` checks so a late fix is dropped
    - _Requirements: 7.1, 8.1, 8.5, 8.6, 8.7, 8.15, 9.6, 9.7, 20.1, 20.3, 20.4, 20.5, 20.8, 20.9, 20.10, 20.11, 20.14, 20.16, 20.17_

  - [x] 3.4 Write unit tests for the staging reducer
    - `src/ui/model/staging.test.ts`: every row of the transition table, late fix with another `readId`, fix at exactly 30,000 ms ignored, `sendBlock` order, `positionAge` text at 0, 59,999 and 60,000 ms, same-object return for no-ops
    - _Requirements: 8.6, 9.6, 9.7, 20.3, 20.4, 20.10, 20.16_

  - [x] 3.5 Implement `src/ui/model/near.ts`
    - Add `formatCoords` (`toFixed(4)`, `-0.0000` becomes `0.0000`), `nearFor` (null without an Own_Position) and `formatDistance` (here below 5 m, 10 m steps below 1 km with a switch to km at 1000, one decimal km up to 99.95 km, whole km above)
    - _Requirements: 12.3, 12.4, 12.5, 12.6, 12.7, 12.9, 12.10_

  - [x] 3.6 Write unit tests for the formatters
    - `src/ui/model/near.test.ts`: "6.4612, 3.4031", "1.2 km NE of you", "450 m SW of you", 4 m is here, 995 m rounds to 1.0 km, 99.95 km switches to whole km, the accuracy-line rule
    - _Requirements: 12.3, 12.4, 12.6, 12.7, 12.10_

  - [x] 3.7 Write property test for distance, coordinate and age formatting
    - Create `src/ui/model/near.prop.test.ts`: `formatDistance` ranges and error bounds (5 m, 50 m, 500 m), `formatCoords` shape and never `-0.0000`, `positionAge` minutes, text and `stale` for ages 0 to 600,000 ms
    - **Property 23: Distance, coordinate and age formatting**
    - **Validates: Requirements 12.3, 12.6, 12.7, 20.16, 20.17**

  - [x] 3.8 Implement `src/ui/model/well.ts`
    - Add `WellView` and `wellView(draft, staging, send)`. TEXT equals `draftView`. A staged message counts the Note (plus 7 for LOCATION) against `plaintextCapacity({ encrypted, multi: false })`, an empty staged Note is `ok`, and `wireLength` is `12 + body` plus 16 while Locked and not SOS
    - Replace direct `draftView` use in `status.ts` and `controller.ts` in a later task (5.1, 5.4)
    - _Requirements: 1.9, 14.1, 14.3, 14.7, 20.2, 20.6, 20.7_

  - [x] 3.9 Write unit tests for the well view
    - `src/ui/model/well.test.ts`: "0 / 128 B" for an empty SAFE Open, "7 / 128 B" for a LOCATION with no Note, limit 112 Locked, `too-long` over the limit, `wireLength` 12, 28, 19 and 35 for the four no-Note rows of the size table
    - _Requirements: 14.1, 14.3, 20.6, 20.7_

  - [x] 3.10 Implement `src/ui/model/quick-send.ts`
    - Add `SOS_TTL = 7`, `QuickType`, `sealedFor` (false for SOS in every mode), `QuickRequest`, `QuickDeps` (injected `sealBody`, `newMessageId`, `rng`), `noteLimit`, `bodyLimit` and `buildQuickWire` with the step order of the design: SOS guard returning `SOS_NOT_SEALABLE`, `TOO_LONG` before any protocol call, `encodeLocation` (`BAD_POSITION`), message ID, `sealBody` only for sealed SAFE or LOCATION (`SEAL_FAILED`, no plain fallback), `makeFrames` with `SOS_TTL` or `SEND_TTL`, `encodeFrame`, 140-byte check
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.9, 4.1, 4.2, 4.4, 4.5, 22.1, 22.2, 22.3, 22.5_

  - [x] 3.11 Write unit tests for the quick-send builder
    - `src/ui/model/quick-send.test.ts`: each size-table row builds the expected wire length, `TOO_LONG` leaves every injected dependency at zero calls, `SEAL_FAILED` builds nothing, `SOS_NOT_SEALABLE` for a flagged SOS and never for SAFE or LOCATION with the same flag
    - _Requirements: 1.9, 4.4, 4.5, 14.8, 22.2_

  - [x] 3.12 Write property test for the length guard (builder part)
    - Create `src/ui/model/staging.prop.test.ts` with Notes that mix multi-byte UTF-8 so character count and byte count differ, around every limit, in both modes and for every quick type, using counting fakes for `newMessageId`, `sealBody`
    - **Property 3: Body length and length guard (builder part)**
    - **Validates: Requirements 1.9, 4.4, 6.3, 14.1, 19.4, 20.7**

  - [x] 3.13 Write property test for SOS never sealed
    - Add to `src/ui/model/staging.prop.test.ts`: any mode, any key or none, any Note up to the limit, flag absent, false or true, with a counting `sealBody`
    - **Property 19: SOS is never sealed**
    - **Validates: Requirements 1.7, 22.1, 22.2, 22.3, 22.5, 19.22**

  - [x] 3.14 Write property test for the Hold_Guard against an independent oracle
    - Create `src/ui/model/sos-hold.prop.test.ts` with event gaps from 0 to 7000 ms weighted near 2000 and 5000. The oracle replays the sequence and does not call `stepGuard`
    - **Property 11: Hold_Guard fires only through the guard**
    - **Validates: Requirements 5.1, 5.3, 5.4, 5.5, 5.6, 5.9, 5.10, 5.11, 5.15, 19.12**

  - [x] 3.15 Write property test for the location read window
    - Add to `src/ui/model/staging.prop.test.ts`: arrival time 0 to 40,000 ms, optional cancel time, any permission-answer time, driven through `reduceStaging` with a fake clock
    - **Property 20: Location read window**
    - **Validates: Requirements 8.1, 8.6, 8.15, 9.3, 9.6, 9.7, 19.23**

- [x] 4. Checkpoint - Pure model
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Slip mapping, tape, persistence and receive path
  - [x] 5.1 Implement `src/ui/model/quick-slip.ts`
    - Add `MappedSlip`, `slipKindFor` (total, per the mapping table) and `quickSlipFromBody(header, body, group, atMs, relay)` for `sos`, `safe` and `location`. A LOCATION body under 7 bytes returns the `unreadable` system slip with relay meta and no coordinates. Decode the Note leniently and pass it through `sanitizeText`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.8, 10.9_

  - [x] 5.2 Extend `src/ui/model/tape.ts` and `relay-view.ts`
    - Add `QuickPlace`, `NearView`, the `sos`, `safe` and `location` slip variants and the `quick` and `place` fields of `sent`. Remove those three kinds from `GallerySlip` and move the Gallery fixtures to the live `Slip` type
    - Extend `relayView` so quick slips use the same relayable list as `heard`. A quick Sent slip is not relayable
    - _Requirements: 12.1, 12.2, 13.1, 13.2, 13.4, 13.6, 13.7, 14.4_

  - [x] 5.3 Extend `src/ui/model/persist.ts`
    - `storedSlip` strips `relay`, `near`, and `place` from a `sent` slip. `parseSaved` accepts `sos`, `safe` and `location` with the field rules of the design (text capped at 1,024, `hop` 0..15, valid group name, latitude, longitude and integer accuracy ranges, `quick` only from the three values), drops invalid slips, never throws. Add the five location notice keys to the accepted `NoticeKey` list
    - _Requirements: 16.1, 16.2, 16.3, 18.3_

  - [x] 5.4 Extend `src/ui/model/receive.ts`
    - `classifyFrame` handles single-frame types 1, 2 and 3: a plain frame becomes a `slip` action through `quickSlipFromBody` with `holdsWire: canRelay(h)`, a sealed frame becomes a `sealed` action. `ownEcho`, `hasSeen` and `markSeen` run first. `commitSealed` uses `slipKindFor(header, opened !== null)`
    - For a sealed type-3 frame defer the single cue to the commit: opened gives `VIBRATE_SOS`, not opened gives `VIBRATE_HEARD`, with no cue before `openBody` returns. Multi-frame types 1 to 3 keep the `unsupported` notice
    - _Requirements: 10.1, 10.2, 10.3, 10.6, 10.7, 11.2, 11.6, 11.9, 18.2, 18.8_

  - [x] 5.5 Write unit tests for slips, tape, persistence and receive
    - Slip_Mapper table rows, a Sent LOCATION stored without `place`, a heard LOCATION keeping it, latitude 91 dropped, `near` never stored, sealed SOS not opened gives `locked-no-key` and one `VIBRATE_HEARD`, opened sealed SOS gives one `VIBRATE_SOS`, own echo and duplicate print nothing, a sealed type-3 frame never gives two cues, invalid UTF-8 Note still prints a slip
    - Files: `quick-slip.test.ts`, `persist.test.ts` and `receive.test.ts` in `src/ui/model` (extend the existing files where present)
    - _Requirements: 10.2, 10.6, 10.7, 10.9, 11.6, 11.9, 16.1, 16.2_

  - [x] 5.6 Write property test for the slip kind mapping
    - Create `src/ui/model/quick-slip.prop.test.ts`: header types 0 to 5, both encrypted flags, both open results
    - **Property 10: Slip kind mapping**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 19.11**

  - [x] 5.7 Write property test for passing quick messages on unchanged
    - Add to `src/ui/model/quick-slip.prop.test.ts`: wires built by `buildQuickWire` for SOS, SAFE and LOCATION with `ttl` of at least 1, `relayWire` differs only in the routing byte and the CRC, and `slipKindFor` agrees for the held and patched wire
    - **Property 15: Quick messages pass on unchanged**
    - **Validates: Requirements 13.1, 13.2, 13.3, 19.16**

- [x] 6. Position_Reader
  - [x] 6.1 Implement `src/ui/position-reader.ts`
    - Add `ReadErrorCode`, `PositionRead`, `PositionReader`, `createPositionReader(clock)` (the only file that names `navigator.geolocation`) and `createFakePosition(script, clock)` with scripts `ok`, `denied`, `unavailable`, `timeout`, `invalid`, `pending`, each with a delay
    - Real reader: `UNSUPPORTED` when geolocation is missing or the context is insecure, its own timer for `timeoutMs` started in the same call, one `getCurrentPosition` call with `{ enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs }`, first of success, error, timer or `cancel()` wins, a fix at exactly `timeoutMs` loses, validate range (`INVALID`), accuracy rounded up or 255. Never call `watchPosition`
    - _Requirements: 8.1, 8.2, 8.3, 8.6, 8.8, 9.4, 9.5, 16.5_

  - [x] 6.2 Write unit tests for the Position_Reader
    - `src/ui/position-reader.test.ts` with the fake clock: options passed to `getCurrentPosition` (`timeout` 30,000), own timer wins over a late callback, a fix at 29,999 ms after a slow permission answer is accepted, a fix at 30,000 ms is ignored, `cancel`, `UNSUPPORTED`, each error mapping, no `watchPosition` call
    - _Requirements: 8.1, 8.3, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5_

- [x] 7. UI state, status window and copy
  - [x] 7.1 Update `src/ui/copy.ts`
    - Add `copy.quick` with every string of the design table (keys, SOS strings with the exact `sosOpen`, the exact `sosHonesty` ("It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services.") and the exact `sosHoldTip` ("Hold SOS for 2 s to send without this step."), the two halves of the Figma `321:35` text, with no `sosReach` key, `old` ("OLD"), `clearName`, `cancel`, `cancelName`, hints, notices for Requirement 9, age text, `sosNotSealable`, staged and cleared announcements). Rename `copy.slip.safeStamp` to `safeKicker` and `locationStamp` to `locationKicker` and update every reference including the Gallery
    - Name only Room, Call and Quiet, claim no delivery, say "emergency services" only in the negated sentence of `sosHonesty`
    - _Requirements: 9.8, 12.1, 12.2, 15.1, 15.2, 15.3, 15.5, 15.6, 15.7, 15.9, 21.8_

  - [x] 7.2 Extend `src/ui/model/reducer.ts` and `status.ts`
    - Add `staging`, `sos`, `flash` and `connectSos` to `UiState`, the events `stage`, `sos-guard` and `flash`, and the new `HintKey` values, which include `sos-confirm-open` and `sos-confirm-closed` as announce-only keys (they reach the `aria-live` region and are never the visible hint). The `slip` event sets the CONNECT hold for `safe`, `location` and `sos`. `powerReset` clears the new fields and `start-failed` resets the guard
    - `statusView`: hint precedence of the design (a live `flash` other than `sos-confirm-open` and `sos-confirm-closed` chooses the visible hint, those two never do, and an open Confirm_Window adds no hint row, so the Status_Window keeps its prior hint and Readout), plus `cancelable` and `sosOpen`, where `sosOpen` is true only for the `sos-hold` row (hold hint "Keep holding to send SOS…" followed by `copy.quick.sosOpen`). `transmitState(s, now)` uses `wellView` and `sendBlock` and returns a `soft` state (aria-disabled, focusable, `describedBy`) for `reading`, `stale` and `no-position`, and a true disabled state for too long, empty TEXT, power off, fault, sending and pending key load
    - Replace direct `draftView` use with `wellView`
    - _Requirements: 4.9, 5.5, 5.8, 5.10, 5.19, 6.3, 8.5, 8.14, 11.3, 20.7, 20.8, 20.10, 20.18, 21.2, 21.3_

  - [x] 7.3 Write unit tests for reducer, status and copy
    - Hint precedence rows (the hold hint "Keep holding to send SOS…" shows while a hold runs, a `sos-confirm-open` or `sos-confirm-closed` flash never changes the visible hint or Readout, an open Confirm_Window leaves the prior hint in place), `cancelable` only while reading, `sosOpen` true only for the hold row, Transmit `soft` versus disabled states, `describedBy` only in the soft state, `copy.quick` banned-claim scan (Requirements 15.5, 15.6, 15.7, 15.9), no remaining `safeStamp` or `locationStamp`
    - Copy test in `src/ui/copy.test.ts`: `sosOpen`, `sosHonesty` and `sosHoldTip` equal their exact strings, `sosHoldTip` is not part of `sosHonesty`, "emergency services" appears only in the negated sentence of `sosHonesty`, and `copy.quick` has no `sosReach` key
    - _Requirements: 5.8, 5.10, 8.14, 15.2, 15.5, 15.6, 15.7, 15.9, 20.18, 21.2_

- [x] 8. Checkpoint - Model, reader and state
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Controller
  - [x] 9.1 Add staging and the Location read to `src/ui/controller.ts`
    - Add `stageSafe`, `stageLocation`, `cancelLocate`, `clearStage`, the `quickEnabled` gate, `readCounter`, the current `PositionRead`, in-memory `own`, the stale timer and the Age_Text timer (no position read in either). `stageLocation` calls `reader.read({ timeoutMs: LOCATE_MS })` in the tap handler. Results dispatch `fix` or `read-failed` with the `readId`
    - On `read-failed` print the matching System notice, `DENIED` sets `errorUntil` for 3 s, `own` stays unchanged, no retry. Cancel announces "Position search cancelled", prints no slip and shows no `ERROR`
    - Inject the Position_Reader through the Controller deps (real by default, fake in tests and the dev panel)
    - _Requirements: 4.9, 4.10, 7.1, 8.1, 8.2, 8.3, 8.5, 8.7, 8.9, 8.10, 8.15, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.9, 20.1, 20.3, 20.4, 20.5, 20.10, 20.14, 20.15, 20.16, 20.17_

  - [x] 9.2 Add the quick send path to the Controller
    - `transmit` with staging: `sendBlock` gives `reading` ("Still finding your position…") or `stale` and `no-position` ("Position is old. Tap Location to refresh."), announced through a clear-and-refill `announce(key)`, nothing built, sent, queued or read. Otherwise read the Send_Mode once and call `buildQuickWire`. `TOO_LONG` prints a notice with the byte excess. Send through `sendWire` and `runSend` with a Sent slip that carries the quick fields (Kicker, bytes, channel, airtime, coordinates for LOCATION, Lock_Mark or Open_Mark, `sosHonesty` on an SOS slip without `sosHoldTip`, `locationHonesty` on a LOCATION slip). On `ok` clear draft and staging and `markSent`. Keep draft and staging on `BUSY` and on other errors with the existing flash and `ERROR` behaviour
    - `sendSos` (private `fire` handler): requires `quickEnabled`, rejects a Note over 128 bytes, cancels a read in progress, builds with no `sealRequested`, shows `ERROR` and the `sosNotSealable` notice on `SOS_NOT_SEALABLE`, never touches the Send_Mode, clears draft and staging on `ok`, gives `VIBRATE_SENT`
    - Request airtime through `syncAirtime` from `wellView(...).wireLength`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.11, 6.1, 6.5, 6.6, 6.7, 13.7, 14.2, 14.3, 14.4, 14.5, 20.6, 20.8, 20.9, 20.11, 20.13, 20.18, 21.1, 21.6, 21.7, 22.4_

  - [x] 9.3 Wire the SOS guard into the Controller
    - Add `sosPointer`, `sosKey`, `sosCancel` and `sosConfirm`. Each calls `stepGuard(state.sos, event, clock.now())`, stores the state, runs effects (`fire` runs `sendSos`, `confirm-opened` and `confirm-closed` set the announce-only flashes `sos-confirm-open` and `sos-confirm-closed`, which change the live announcement and never the visible hint, so the Status_Window keeps its prior hint during the Confirm_Window; while Locked, `confirm-opened` also announces `copy.quick.sosOpen` through the same `aria-live` region after the `sos-confirm-open` text) and resets one guard timer from `wakeAt`. `holdActive()` is true during a hold so the tick loop runs at `HOLD_TICK_MS = 100`
    - Power off and a fault reset the guard, cancel the read, clear `own`, clear timers and apply `power-off` to staging. `fire` is reachable only from the guard handlers
    - _Requirements: 5.1, 5.4, 5.5, 5.8, 5.9, 5.10, 5.14, 5.18, 5.19, 8.9, 17.5, 20.14, 21.2, 21.3_

  - [x] 9.4 Add the receive cues and distance line in the Controller `onSlip`
    - `heard`, `safe` and `location` give `VIBRATE_HEARD` once with RD and `CONNECT`. `sos` gives `VIBRATE_SOS = [200, 80, 200, 80, 400]` once, no `VIBRATE_HEARD`, hint "SOS heard", signal line pulse down. A duplicate, own echo or passed-on copy gives no second cue. The pass-on of a quick message gives no SOS cue
    - Add `near` to a `location` slip from the in-memory `own` at print time. Add `VIBRATE_SOS` beside the existing vibrate constants
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.9, 12.4, 12.5, 12.8, 12.11, 13.3_

  - [x] 9.5 Extend the e2e hook with a fake position script
    - In `src/ui/e2e-hook.ts` add a setter for the `FakePosition` script under the same gating as today. Give it no way to send an SOS. Wire the fake into the dev panel for `vite dev`
    - _Requirements: 5.18, 19.21_

  - [x] 9.6 Write unit tests for the Controller
    - Extend `src/ui/controller.test.ts`: SOS cancels a pending read and discards its result, SOS with a staged message sends only the SOS, `sealBody` failure sends nothing, `SOS_NOT_SEALABLE` shows `ERROR` and a notice, `BUSY` keeps staging, power off clears everything, no `transport.start` from any quick action, Cancel announces and prints no slip, Transmit while reading or stale announces the hint and starts no read, the Age_Text refreshes at `AGE_TICK_MS` and the stale hint is announced once, `own` unchanged after a failed read, `confirm-opened` and `confirm-closed` announce `sos-confirm-open` and `sos-confirm-closed` without changing the visible hint, and while Locked `confirm-opened` also announces `copy.quick.sosOpen`
    - _Requirements: 4.5, 4.7, 4.10, 5.8, 5.10, 6.6, 6.7, 8.15, 9.9, 20.8, 20.11, 20.17, 21.2, 22.4_

  - [x] 9.7 Write property test for SOS never sent without the guard
    - Create `src/ui/quick-controller.prop.test.ts` (Controller with fake transport, fake clock): taps, clicks, Enter and Space presses, synthetic clicks and pointer leaves send zero type 3 frames; a hold of `HOLD_MS` or longer sends exactly one; a tap then Send now under `CONFIRM_MS` sends exactly one; at 5000 ms or more sends none
    - **Property 12: SOS is never sent without the guard**
    - **Validates: Requirements 4.11, 5.7, 5.18, 6.1, 19.13**

  - [x] 9.8 Write property test for the SAFE and LOCATION wire shape
    - Add to `src/ui/quick-controller.prop.test.ts`: Locked and Open, any Note and fix, wire at most 140 bytes, `decodeFrame` type, `total` 1, hop 0, `ttl` `SEND_TTL`, encrypted flag equal to Locked at Transmit, Locked wire opens with `openBody` to the expected body, new message ID per send
    - **Property 13: SAFE and LOCATION wire shape**
    - **Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6, 4.1, 4.2, 4.3, 19.14**

  - [x] 9.9 Write property test for the SOS wire shape
    - Add to `src/ui/quick-controller.prop.test.ts`: encrypted flag clear, `ttl` `SOS_TTL`, `total` 1, hop 0, plain Note body, zero `sealBody` calls, in both modes
    - **Property 14: SOS wire shape**
    - **Validates: Requirements 1.2, 1.7, 4.2, 21.1, 22.3, 19.15**

  - [x] 9.10 Write property test for the staging model
    - Add to `src/ui/quick-controller.prop.test.ts`: any sequence of taps, fixes, Note edits, clears, mode and channel changes with no Transmit and no SOS sends nothing; followed by one valid Transmit it sends exactly one wire with the last Stage_Type, last Note and Send_Mode at that moment, then draft and staging are empty; a clear keeps the Note as the draft
    - **Property 16: Staging model**
    - **Validates: Requirements 4.3, 7.1, 8.4, 20.1, 20.3, 20.4, 20.5, 20.6, 19.17**

  - [x] 9.11 Write property test for Geolocation call discipline
    - Add to `src/ui/quick-controller.prop.test.ts`: reads started never exceed accepted Location taps, are 0 with no Location tap (including runs that power on, hear LOCATION frames, change mode and press Transmit), and `watchPosition` is never called
    - **Property 17: Geolocation call discipline**
    - **Validates: Requirements 8.1, 8.2, 8.3, 19.18**

  - [x] 9.12 Write property test for no position in storage
    - Add to `src/ui/quick-controller.prop.test.ts` using the storage recorder pattern of `relay-controller.prop.test.ts`: no written value contains the Own_Position, a Staged_Position, a distance, a direction or the coordinates of a Sent slip
    - **Property 18: No position in storage**
    - **Validates: Requirements 8.10, 12.8, 16.1, 19.19**

  - [x] 9.13 Write property test for the Transmit age gate
    - Add to `src/ui/quick-controller.prop.test.ts`: age 0 to 600,000 ms and a read-in-progress flag; one send iff age is below `STALE_MS` and no read is in progress, otherwise zero sends, staging and Note kept, no read started, matching hint; exactly `STALE_MS` is stale; a SAFE ignores both inputs
    - **Property 21: Transmit age gate**
    - **Validates: Requirements 20.9, 20.10, 20.11, 20.18, 19.24**

  - [x] 9.14 Write property test for stale and pending positions never going out
    - Add to `src/ui/quick-controller.prop.test.ts`: any sequence of Location taps, fixes, failures, Cancel activations, clock advances and Transmit activations; a LOCATION is sent only for the current staging, with no read in progress and a position younger than `STALE_MS`; activations while reading or stale are not queued and a later fix sends nothing
    - **Property 22: Stale and pending positions never go out**
    - **Validates: Requirements 8.5, 20.8, 20.9, 20.10, 20.11, 9.6, 9.7**

- [x] 10. Checkpoint - Controller
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Components and live mounting
  - [x] 11.1 Update `QuickKeys.tsx` and `SosButton.tsx`
    - `QuickKeys`: props `disabled`, `pressed`, `busy`, `onSafe`, `onLocation`, labels from `copy.quick`, `aria-pressed` on the staged key, `aria-busy` on Location while reading, `aria-describedby` descriptions, 44 px hit area through a `::after` overlay
    - `SosButton`: props `state`, `progress`, `describedBy` and the pointer and key handlers of the wiring table (`preventDefault` on keydown, keyup and repeat, `contextmenu` suppressed), name "SOS, hold 2 seconds to send", `user-select: none` and `-webkit-touch-callout: none`, nothing sent on `click`. Keep ring progress without easing under reduced motion
    - _Requirements: 5.2, 5.6, 5.7, 5.17, 5.20, 6.2, 6.4, 6.8, 6.9, 7.2, 7.3, 7.4, 7.5, 8.11, 8.12, 8.13, 17.2, 17.4_

  - [x] 11.2 Create `SosConfirm.tsx` and update `MessageWell.tsx`, `StatusWindow.tsx` and `TransmitKey.tsx`
    - Build every element to the resolved Figma nodes (Requirement 23, design "Resolved Figma nodes") and use the CSS rules of the design as the starting point. Use Tokens only, no literal colours, no `--sos*` Token and no `--phosphor` in these rules
    - `SosConfirm` (Figma `321:35`): rendered only while `sos.confirmUntil !== null`. Card 304 px wide, height hugs content (172 px with the current copy), padding 12, gap 10, fill `--cap`, radius 8, Slip shadow of `design-system.md`, absolutely positioned above the SOS slot so nothing reflows. Children in order: native "Send SOS now" button 280 x 48 px in Transmit key styling (Barlow Condensed SemiBold 16, uppercase, tracking 1.6, `--ink-on-key`, `aria-describedby` on the notice); SOS_Open_Notice (IBM Plex Sans SemiBold 12, `--ink`, `copy.quick.sosOpen`); SOS_Honesty (IBM Plex Sans Regular 12, `--ink-2`, `copy.quick.sosHonesty`); SOS_Hold_Tip (IBM Plex Sans Regular 12, `--ink-2`, `copy.quick.sosHoldTip`, after `sosHonesty`, on the card only). Focus on mount when `confirmBy === "key"`
    - `MessageWell` Stamp (Figma `321:30`, variants `321:8` I’m safe, `321:14` Location, `321:22` Location stale): non-editable tag 28 px high, hugs content, fill `--cap`, 1 px `--plate-lo` inside edge, shadow 0 1 1 rgba(0,0,0,.12), radius 4. Icon 16 px (`public/art/icon-check.svg` in `--meter-ok` for I’m safe, `public/art/icon-pin.svg` in `--ink` for Location), label Barlow Condensed SemiBold 12 `--ink` ("I’m safe." or "Location"), Age_Text IBM Plex Mono 10 `--ink-2` once a Staged_Position exists (none before the fix and none for I’m safe)
    - Stale variant (`321:22`): the same Stamp plus the Old_Chip `copy.quick.old` ("OLD"): Barlow Condensed Bold 11, uppercase, `--ink` text on a `--meter-warn` background, radius 3. `--meter-warn` is used only as the chip background, never as a text colour. The Age_Text stays `--ink-2`. The word "OLD" carries the state, not colour
    - × clear control in the Stamp: native button named "Clear staged message", 16 px glyph in `--ink-2` inside a 28 px frame, `--ink` while pressed or focused, Source_Map focus ring, 44 x 44 px hit area through a `::after` overlay (the 28 px Stamp does not grow), no red. Meter and airtime come from `wellView`
    - `StatusWindow` Finding hint (Figma `321:40`): 276 x 44 px inside the glass, "Finding your position…" in IBM Plex Mono Medium 11.5 `--ink-on-glass`, stable hint `id`. Cancel_Control (native button "Cancel", name "Cancel finding position") only while `cancelable`: Barlow Condensed SemiBold 12, uppercase, tracking 1.2, underlined, `--ink-on-glass-strong`, at least 44 x 44 px hit area, no red, no `--phosphor`. Second line with `copy.quick.sosOpen` while `sosOpen` (the hold hint only). An open Confirm_Window changes nothing in the window: it keeps the prior hint and Readout, and the SOS_Open_Notice is shown on the SOS card
    - `TransmitKey`: `soft` and `describedBy` props for `aria-disabled` without `disabled`
    - _Requirements: 5.8, 5.10, 5.12, 5.13, 8.5, 8.14, 8.15, 15.2, 15.4, 14.1, 17.6, 20.2, 20.5, 20.8, 20.10, 20.15, 20.16, 20.17, 20.18, 21.2, 21.3, 21.5, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.9, 23.10_

  - [x] 11.3 Update `Slip.tsx`, `SosSlip.tsx`, `Screen.tsx`, `Device.tsx` and `live.tsx`
    - Render live `sos`, `safe` and `location` slips and the quick Sent variants with `copy.slip.safeKicker` and `copy.slip.locationKicker`, the coordinates line, distance line or compare hint, the accuracy line, Lock_Mark or Open_Mark, `copy.quick.sosHonesty` on the Sent SOS slip (never `copy.quick.sosHoldTip`) and `locationHonesty` on the Sent LOCATION slip, and the SOS_Open_Notice on an SOS sent while Locked
    - Mount `QuickKeys` and `SosButton` in the Reserved_Slots (304 x 40 and 78 x 95, within 1 px) with Transmit still at 100% of its row. `extras` still overrides for the Gallery
    - In `LiveApp` register `visibilitychange` (hidden) and `blur` listeners that call `sosCancel`, and connect Controller members to the components
    - _Requirements: 11.1, 11.8, 12.1, 12.2, 12.3, 12.4, 12.5, 12.9, 12.10, 13.2, 13.4, 13.6, 13.7, 14.4, 15.4, 17.1, 18.1, 21.6_

  - [x] 11.4 Write component, scan and layout tests
    - Names, descriptions, `aria-pressed`, 44 px hit areas through the CSS rule scan, Reserved_Slot sizes in the Device test, Send now exists only while a window is open and takes focus after a key open, the Status_Window keeps its prior hint while the window is open, the SOS_Card shows `sosHonesty` and then `sosHoldTip` after the SOS_Open_Notice (in that order), the Sent SOS slip shows `sosHonesty` and not `sosHoldTip`, the Cancel_Control (native button, label "Cancel", name "Cancel finding position", Tab, Enter and Space) exists only while a read is in progress and calls `cancelLocate`, Stamp and clear button, Transmit `aria-disabled` without `disabled` with `aria-describedby` equal to the hint id (absent when truly disabled), the stale Stamp renders the Old_Chip "OLD" with the Age_Text still in the `--ink-2` rule, the fresh Stamp renders no chip
    - Style scan in `src/ui/quick-styles.scan.test.ts` (reads the Stamp, Old_Chip, SOS card, Finding hint and Cancel_Control CSS rules): `--meter-warn` appears only as a `background` and never as a `color` in the Stamp rules, the Age_Text rule uses `--ink-2`, and the Stamp, SOS card and Finding hint rules contain no `--sos*` Token, no `--phosphor` and no literal colour except the Figma shadow `rgba(0,0,0,.12)`. Also check the rule values of design "Resolved Figma nodes": Stamp 28 px, SOS card 304 px with padding 12 and gap 10, Send now key 280 x 48, Finding hint 276 x 44, Cancel hit area at least 44 px
    - Source scans in `src/ui/scan.test.ts`: `navigator.geolocation` only in `position-reader.ts`, `watchPosition` nowhere, no `fetch`, no `safeStamp`, `locationStamp` or `sosReach`, `sealBody` imported only by the builder and the existing TEXT path, `--sos*` and `--print-sos` only in the SOS button, ring and band files, no `Date` or DOM global in `sos-hold.ts`, no literal colours in quick components
    - _Requirements: 5.8, 5.12, 5.13, 8.14, 8.15, 11.7, 15.2, 15.4, 16.4, 16.5, 16.6, 16.7, 17.1, 17.2, 17.6, 19.20, 21.5, 23.2, 23.4, 23.5, 23.7, 23.10_

- [x] 12. Slow codec test and e2e suite
  - [x] 12.1 Write the slow round-trip test through real ggwave
    - Create `src/audio/quick-actions.slow.test.ts` (few runs): send one SOS, one SAFE and one LOCATION through the real encoder and decoder and confirm the 7 binary bytes survive and the CRC rejects corrupted frames
    - _Requirements: 1.3, 1.4, 2.2_

  - [x] 12.2 Write the Playwright suite `e2e/quick-actions.spec.ts`
    - Chromium with the fake position and fake clock against the `vite preview` build: I'm safe stage then Transmit, Location stage with a granted fix then Transmit, permission denial, 30 s timeout, Cancel of a read, a fix after a slow permission answer but before 30 s, a stale position after 5 minutes that makes Transmit refuse with the hint, a failed fix, SOS with a 2 s hold, early release sends nothing, tap then "Send SOS now", tap then a 5 s wait sends nothing, SOS in Locked mode heard as a plain SOS by a second page
    - State in a comment that the Geolocation prompt on iOS and Android and WebKit audio are manual checks on real phones
    - _Requirements: 19.21, 5.8, 5.9, 5.10, 8.6, 9.1, 9.3, 20.10, 21.1_

- [x] 13. Cross-spec and document amendments (Requirement 18)
  - [x] 13.1 Amend the `ui-shell` spec
    - In `.kiro/specs/ui-shell/requirements.md` and `design.md` change Requirements 15.1, 15.3 and 15.4 (live app mounts Quick_Keys and SOS_Button and prints Quick_Slips, still no Relayed slip), 7.5 (frames of types 1 to 3 print Quick_Slips, Locked_No_Key_Slip when not opened, RESEND_REQUEST and unknown types keep the System notice), 16.3 (stored tape accepts `sos`, `safe`, `location`), the clauses that say every message follows the Send_Mode (now TEXT, SAFE and LOCATION only, SOS always open), and the cue rule for a sealed type-3 frame (single cue after `openBody`). Add matching entries to `.kiro/specs/ui-shell/tasks.md` where it tracks the Reserved_Slots
    - _Requirements: 18.1, 18.2, 18.3, 18.6, 18.8_

  - [x] 13.2 Amend the `crypto` spec
    - In `.kiro/specs/crypto/requirements.md` and `design.md` change Requirement 10.1 so `openBody` is called for a Sealed_Frame of type LOCATION, SAFE or SOS as for TEXT (with the type-3 cue timing of Requirements 11.9 and 18.8), Requirement 10.7 and the Locked_No_Key_Slip definition to cover types 0 to 3, and every clause that says all messages follow the Send_Mode (SOS is always sent open)
    - _Requirements: 18.2, 18.4, 18.6, 18.8_

  - [x] 13.3 Amend the `relay` spec
    - In `.kiro/specs/relay/requirements.md` and `design.md` change the Heard_Slip definition to cover sealed frames of types LOCATION, SAFE and SOS and change Requirements 4.3 and 4.16 only as far as that scope requires. Leave `src/protocol/relay.ts` and the `frame-protocol` Requirement 1 and size table unchanged
    - _Requirements: 18.4, 18.7_

  - [x] 13.4 Amend `.kiro/steering/design-system.md`
    - Replace the Quick keys note with "I’m safe and Location stage a message in the well, and Transmit sends it. Location reads the position once, on its tap.", remove the wording "prefixes the message with ✓ I'm safe.", and replace the SOS note with "Hold 2 s sends SOS. A tap shows Send SOS now for 5 s. SOS is always sent open."
    - _Requirements: 18.5_

  - [x] 13.5 Amend `docs/figma-source-map.md`
    - Change the "Quick keys" row and the "New screen 14" row from deferred to build. Add the nodes as RESOLVED with the Figma values, not as proposals: Well stamp set `321:30` (variants `321:8`, `321:14`, `321:22`, 28 px, `--cap`, 1 px `--plate-lo`, shadow 0 1 1 rgba(0,0,0,.12), radius 4, icon 16 px, label Barlow Condensed SemiBold 12, Age_Text IBM Plex Mono 10 `--ink-2`, Old_Chip Barlow Condensed Bold 11 `--ink` on `--meter-warn` radius 3, × glyph 16 px `--ink-2` in a 28 px frame), SOS card `321:35` (304 px wide, 172 px high with current copy, padding 12, gap 10, `--cap`, radius 8, Send now key 280 x 48 Barlow Condensed SemiBold 16 tracking 1.6 `--ink-on-key`, notice Plex Sans SemiBold 12 `--ink`, SOS_Honesty then SOS_Hold_Tip, each Plex Sans Regular 12 `--ink-2`) and Finding hint `321:40` (276 x 44, Plex Mono Medium 11.5 `--ink-on-glass`, Cancel Barlow Condensed SemiBold 12 tracking 1.2 underlined `--ink-on-glass-strong`, 44 px hit area). Remove every "no Figma node yet" marker for these five elements
    - _Requirements: 18.5, 18.10, 23.1, 23.2, 23.3, 23.4, 23.6, 23.7, 23.8, 23.9, 23.10_

  - [x] 13.6 Amend `docs/ui-design-qa.md` and `README.md`
    - `docs/ui-design-qa.md`: record that the Figma well figures "15 / 128 B" and "~1.4 s on air" for a staged I’m safe are illustrative (15 bytes is the length of the Stamp text, which is not sent), that the app shows the real byte count (0 / 128 B for an I’m safe with no Note) and the real airtime (about 1.2 s), and that the app does not send "✓ I’m safe.". Record the five former Figma gaps as RESOLVED with their nodes and Figma values (`321:30` with `321:8`, `321:14`, `321:22`; `321:35`; `321:40`), record that the Figma text of `321:35` is canonical and is held in two strings, `copy.quick.sosHonesty` (SOS card and Sent SOS slip) and `copy.quick.sosHoldTip` (SOS card only, after `sosHonesty`), as Requirement 15.2 states, and that the stale state is the Old_Chip (`--meter-warn` fill, `--ink` text, Age_Text `--ink-2`) and not amber text. Add a Design QA checklist that compares the staged screens, the SOS_Card, the Finding_Hint with Cancel and the stale state with New screen 14 (`256:2`) and each node at 390 px, with a column for each difference and its fix or reason
    - `README.md`: add the quick actions description with the limits of Requirements 15.2 and 15.3 and the statement that SOS is always sent open
    - _Requirements: 15.2, 15.8, 18.9, 23.1, 23.11, 23.12, 23.13_

- [x] 14. Final checkpoint - Full verification
  - Run each of these from the workspace root with `npm.cmd` (do not change the execution policy) and fix any failure before finishing:
    - `npm.cmd run typecheck`
    - `npm.cmd run lint`
    - `npm.cmd test`
    - `npm.cmd run test:props`
    - `npm.cmd run test:slow`
    - `npm.cmd run test:e2e`
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- No sub-task is optional. Every test sub-task, including all 23 property tests, must be implemented.
- Property numbers map to Requirement 19 items as in the design: 1 to 9 codec and Geo, 10 and 15 slips, 11 and 12 guard, 13 and 14 wire shapes, 16 to 18 staging and privacy, 19 SOS never sealed, 20 read window, 21 age gate, 22 stale and pending gate, 23 formatting. Property 3 is split into a codec part (task 1.6) and a builder part (task 3.12).
- Requirement 19.10 (fixed Geo examples) is covered by unit tests in task 1.3, 19.20 by the scans in task 11.4 and 19.21 by task 12.2.
- Each task references the requirements it satisfies, so every requirement from 1 to 23 has at least one implementing task.
- The Figma gaps are resolved (nodes `321:30`, `321:35`, `321:40`). Tasks 11.2 and 11.4 build and scan to those nodes, and tasks 13.5 and 13.6 record them as resolved in the docs.
- The SOS copy is two strings: `copy.quick.sosHonesty` (SOS card and Sent SOS slip) and `copy.quick.sosHoldTip` (SOS card only, after `sosHonesty`). The old `sosReach` key no longer exists. Tasks 7.1, 7.3, 11.2, 11.3 and 11.4 implement and test this, and tasks 13.5 and 13.6 record it in the docs.
- Task references to the design's open items follow the current numbering of "Design notes and open items": note 4 (SOS honesty copy) and note 8 (Kicker names) are covered by tasks 7.1, 11.2 and 11.4.
- Real-phone checks of the Geolocation prompt on iOS and Android, and WebKit audio, are manual and are not tasks.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "1.4", "1.9"] },
    { "id": 2, "tasks": ["1.5", "1.10"] },
    { "id": 3, "tasks": ["1.6", "1.11"] },
    { "id": 4, "tasks": ["1.7", "1.12"] },
    { "id": 5, "tasks": ["1.8"] },
    { "id": 6, "tasks": ["2"] },
    { "id": 7, "tasks": ["3.1", "3.3", "3.5", "3.8"] },
    { "id": 8, "tasks": ["3.2", "3.4", "3.6", "3.7", "3.9", "3.10", "3.14"] },
    { "id": 9, "tasks": ["3.11", "3.12"] },
    { "id": 10, "tasks": ["3.13"] },
    { "id": 11, "tasks": ["3.15"] },
    { "id": 12, "tasks": ["4"] },
    { "id": 13, "tasks": ["5.1", "6.1", "7.1"] },
    { "id": 14, "tasks": ["5.2", "6.2"] },
    { "id": 15, "tasks": ["5.3", "5.4"] },
    { "id": 16, "tasks": ["5.5", "5.6", "7.2"] },
    { "id": 17, "tasks": ["5.7", "7.3"] },
    { "id": 18, "tasks": ["8"] },
    { "id": 19, "tasks": ["9.1"] },
    { "id": 20, "tasks": ["9.2"] },
    { "id": 21, "tasks": ["9.3"] },
    { "id": 22, "tasks": ["9.4"] },
    { "id": 23, "tasks": ["9.5", "9.6", "9.7"] },
    { "id": 24, "tasks": ["9.8"] },
    { "id": 25, "tasks": ["9.9"] },
    { "id": 26, "tasks": ["9.10"] },
    { "id": 27, "tasks": ["9.11"] },
    { "id": 28, "tasks": ["9.12"] },
    { "id": 29, "tasks": ["9.13"] },
    { "id": 30, "tasks": ["9.14"] },
    { "id": 31, "tasks": ["10"] },
    { "id": 32, "tasks": ["11.1", "11.2"] },
    { "id": 33, "tasks": ["11.3"] },
    { "id": 34, "tasks": ["11.4", "12.1"] },
    { "id": 35, "tasks": ["12.2", "13.1", "13.2", "13.3", "13.4", "13.5"] },
    { "id": 36, "tasks": ["13.6"] },
    { "id": 37, "tasks": ["14"] }
  ]
}
```
