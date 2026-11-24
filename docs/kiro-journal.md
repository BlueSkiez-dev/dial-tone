# Kiro journal


## 2026-11-18 - ui-shell 1.1
Installed exact-pinned deps: preact 11.2.0, vite 8.3.8, @preact/preset-vite 2.10.6, vite-plugin-pwa 2.0.0 (peer allows Vite 3-8), workbox-window 7.4.1, preact-render-to-string 6.8.3, fontsource packages 5.3.0. npm ci succeeded. No tests run. npm audit reports 4 moderate issues, left unfixed.

## 2026-11-18 - ui-shell 1.5
design-system.md: State 11 note now says 128, Meter limit open issue rewritten (limit from plaintextCapacity), message well row states lit rule ceil(bytes*24/limit) with positional colours. No tests run. No remaining 134 byte-limit references outside the spec files that mention it.

## 2026-11-18 - ui-shell 1.2
Added index.html, vite.config.ts (base /dial-tone/ on build, PWA prompt mode), tsconfig/biome/package scripts, README credits. typecheck and build pass; sw.js and manifest emitted. Lint failed on meter test formatting from 2.1. Icon files are placeholders until 1.4; worker/worklet/ggwave precache to verify later.

## 2026-11-18 - ui-shell 2.1
Added src/ui/model/meter.ts with meter.test.ts (6 tests) and meter.prop.test.ts (4 properties). 10 tests pass. Uses integer ceil for the 24-segment meter; limit from plaintextCapacity. Lint formatting on the two test files still to fix.

## 2026-11-18 - ui-shell 1.3
Fonts copied (9 Latin woff2 + 3 OFL licenses) via scripts/copy-fonts.mjs; added fonts.css, tokens.css (Ghost default, Beige override), base.css. Biome clean, 6 warnings (!important in reduced-motion). Radii/shadow/type token names are our choice, not Figma's.

## 2026-11-18 - ui-shell 1.4
Wrote docs/figma-source-map.md and exported assets to public/art (SVGs, grain tiles, 4 app icons). Reserved slot heights from Figma: key bar 76, quick keys 40, SOS 95. No tests run. paper-grain.png as Slip tile is a guess to verify.

## 2026-11-18 - ui-shell 2.2
Added draft.ts with 5 tests (unit + Property 2); all pass, Biome clean. The plaintextCapacity spy check may not fire under ESM, so that assertion is weak.

## 2026-11-18 - ui-shell 2.3
Added send.ts (buildWire, SEND_TTL=3) with 7 tests (Property 3); pass, Biome clean. vi.spyOn fails on re-exported ESM bindings, so tests use vi.mock wrappers. Over-128-byte text rejected before any protocol call.

## 2026-11-18 - ui-shell 2.4
Added tape.ts and receive.ts with 14 tests (Properties 6 and 7); pass, Biome clean. Caps: tape 50, slip text 1024, seen 256, partials 8.

## 2026-11-18 - ui-shell 2.6
Added scope-map.ts with 8 tests (Property 9); pass, Biome clean. Call window 0-4 kHz is unconfirmed against Figma State 09.

## 2026-11-18 - ui-shell 2.7
Added persist.ts with 10 tests (Property 8); pass. parseSaved never throws, drops bad slips; PERSIST_ENABLED=false keeps tape and draft off disk.

## 2026-11-18 - ui-shell 2.8
Added update-guard.ts canRestartNow with 5 tests (Property 13); pass. Type import of UiState resolves once reducer.ts exists.

## 2026-11-18 - ui-shell 3.1
Folded four ui-shell amendments (analyser, airtime event, setListening, start() result with SEND_UNAVAILABLE) into audio-transport requirements, design and tasks. Spec format validation clean. No code tests.

## 2026-11-18 - ui-shell 2.5
Added reducer.ts and status.ts; 86 tests in src/ui/model plus layering test pass, tsc clean. Added errorUntil to UiState and exported MicState from audio index. Gap: no hint state for requirement 11.5 (mic processing not disabled).

## 2026-11-18 - ui-shell 3.2
Implemented browser glue in src/audio (worklet, decode worker, mic, player, transport) plus four amendments. Build, typecheck, Biome pass; vitest 407/408. Failure: src/offline.test.ts flags URLs in font OFL license .txt files. Vendor ggwave URL via new URL(import.meta.url) to satisfy layering test.

## 2026-11-18 - ui-shell 2.9
Added gallery.ts with 25 fixtures and 9 tests; pass, Biome clean. State 11 draft is wellLimit()+12 bytes; State 03 draft 41 bytes (8 segments).

## 2026-11-18 - ui-shell 3.3
Added src/audio/transport.test.ts (fake worker, context, mic; Property 8, amendments) and fixed src/offline.test.ts to skip license .txt files. 26 tests pass. Fixed the failure 3.2 found.

## 2026-11-18 - ui-shell 4.1
Built Device, CircuitBoard, App, device.css, copy.ts and three empty reserved slots (76, 40, 95 px). 444 tests, tsc and build pass. Visual match to Figma not checked. Group key bar placed after Channel per Figma, not under status window as design.md says.

## 2026-11-18 - ui-shell 3.4
Added UiTransport seam, FakeTransport, shared conformance checks (Property 12). Fake runs 7 tests; real-transport run lives in src/ui because the audio layering test forbids src/ui imports. Fakes moved to src/audio/testing/transport-fakes.ts. 454 tests, tsc, Biome pass.

## 2026-11-18 - ui-shell 4.2-4.6 batch
Built Rocker/Led/StatusWindow, Scope (17 tests), ChannelSwitch+QuietNotice (10), MessageWell+ByteMeter (8), TransmitKey+ListenLatch (11). Each passes its own tests. Not yet wired into Device; Call window 0-4 kHz and Quiet band label 15-19.4 kHz (Figma says 19.5) noted. ListenLatch carries its own Tape caption, avoid duplicating.

## 2026-11-18 - ui-shell 4.7
Built Slip (10 types), GhostText, SosSlip, Tape; 188 tests in src/ui pass, tsc clean. Slip text escaped, no innerHTML. Only compared against Figma component 213:481; Relayed and I'm safe meta layouts approximate.

## 2026-11-18 - ui-shell 4.9
Built SosButton, QuickKeys, GroupKeyBar with tests; tsc and Biome pass. Figma MCP was not consulted, so sizes come from the source map. Added icon-padlock-closed.svg.

## 2026-11-18 - ui-shell 4.8
Built Sheet, SheetContent (onboarding 1-3, microphone, install), Notice, AppIcon. 196 UI tests pass, tsc clean. Renamed wrapper class sheet-host to sheet-layer to avoid collision with App. Layout not re-checked against Figma 270:345, 270:401, 270:433.

## 2026-11-19 - ui-shell 5.1
Added controller.ts and tests (manual clock, FakeTransport). Model gained micProcessingWarn (11.5), micSheet rules, listening-open notice key. tsc clean. One timeout in segment-roundtrip.prop.test under full-suite load; passes on rerun.

## 2026-11-19 - ui-shell 5.2
Added main.tsx transport choice (fake in dev, real on ?transport=real), ?state= gallery route, Screen, LiveApp, dev panel. 554 tests passed before Screen.test.ts added; build and tsc pass. Gallery non-interactive; not opened in a browser yet. Dev panel absent from dist.

## 2026-11-19 - ui-shell 5.3
Added pwa.ts (prompt-mode registration, install capture, restart gated by canRestartNow); 561 tests, tsc, build pass. Precache includes decode-worker, capture-worklet, ggwave (37 entries), not tested offline yet. Gaps: no blocked-restart line, Install Not now not persisted, no iOS install trigger, stale update slip persists across reload.

## 2026-11-19 - ui-shell 5.4
Added src/ui/scan.test.ts (16 tests): colours, red/phosphor scoping, no network, layering, no 134/128/140 literals. Caught a real violation: transmit-key.css used --phosphor outside glass; changed to --green. Suite 577 pass. About 37 rgba() literals remain, pinned per file rather than tokenised.

## 2026-11-19 - ui-shell 5.5
Checkpoint: typecheck, lint (0 errors, 7 !important warnings in base.css), test (83 files, 577 pass), build (37 precache entries, 1059 KiB) all pass. No changes.

## 2026-11-19 - ui-shell 6.1
Added @playwright/test 1.65.1, Chromium, playwright.config.ts (dev and preview projects, fake mic flags), e2e-hook.ts (window.__dialtone only with ?e2e=1). 580 unit tests pass; hook spec passes in dev. Preview project and real fake-mic audio untried.

## 2026-11-19 - ui-shell 6.2
Added e2e/gallery.spec.ts (25 states) and reachability.spec.ts (States 01-06, 09-15, 16), helpers, and a Hold sends input in the dev panel. Reachability passes (3 tests); gallery passed earlier but not rerun after final edits. e2e files not yet linted.

## 2026-11-19 - ui-shell 6.3
Added e2e/fake-mic.spec.ts: fake mic WAV decodes to Heard slip with matching wire bytes on Chromium. Caught a real bug: vite preview used base / not /dial-tone/, so built app rendered empty; fixed in vite.config.ts. Worklet-to-worker MessagePort path works.

## 2026-11-19 - ui-shell 6.4
Added e2e/mic-denied.spec.ts (2 tests pass on preview): denied mic shows No mic and Microphone sheet, sending still works, Try again re-asks. Denial is simulated via getUserMedia NotAllowedError; real Chromium and iOS denial not verified. Playwright reused a preview server on 4173 that may have been stale.

## 2026-11-19 - ui-shell 6.5
Added e2e/offline.spec.ts: offline reload, power on, fake-mic fixture decodes, send works, no failed requests. Passes on a fresh preview server (29 s). dist/sw.js precaches decode worker, worklet, ggwave, 9 fonts. Chromium only; iOS offline unverified.

## 2026-11-19 - ui-shell 7.2
Added ?cpu=1 probe (cpu-probe.ts, worker report on BroadcastChannel, overlay) and docs/audio-transport-cpu.md with empty results tables. 587 tests, tsc, build pass. No measurements taken; audio-transport 13.2 stays open.

## 2026-11-19 - ui-shell 7.3
Added .github/workflows/pages.yml with SHA-pinned actions, Node from .nvmrc, typecheck/lint/test/build then Pages deploy. Not run. Built dist uses /dial-tone/ base in html and manifest; precache URL prefixes not traced.

## 2026-11-19 - ui-shell 7.1
Compared all 25 gallery states with Figma; wrote docs/ui-design-qa.md. Fixed Call scope window (0-8 kHz per State 09), scope axis, hints, sheet type sizes, slip spacing, tape slit. 587 tests, gallery+reachability e2e (33) pass; one Escape-sheet flake. Open design decisions listed: AA LED, too-long readout, empty tape text, sheet artwork, system slip paper.

## 2026-11-19 - ui-shell 8.1
Full run green: typecheck, lint (7 warnings), test 589, props 162, slow 60, e2e 38/38 twice. Fixed a real bug: restartMic and send did not wait for a pending start(), so Try again could be dropped on a slow phone (mic-denied e2e failed 3/3 under load, 8/8 after). Also fixed offline e2e false failure. Unverified: real phones, iOS, CPU measurement.

## 2026-11-19 - ui-shell 7.1 (design decisions pass)
Applied 8 Figma decisions: AA lit whenever listening (req 8.3 updated), too-long and mic-off hints, Figma empty-tape sentence, SOS-held gallery readout, STANDBY tag, Show less caret, CSS striped system paper with first-power slip, onboarding art and page dots. 593 tests, 162 props, e2e 38/38 clean. Finding: Figma has no stripe layer, so stripe is our addition; ink on system paper is about 4.0:1, below AA 4.5.

## 2026-11-19 - ui-shell 9.1
Collapsed empty Reserved_Slots to 0x0 (no display:none, margins replace flex gap) and made Transmit fill its row (Device.tsx, device.css, transmit-key.css). Added e2e/slots.spec.ts and a Device unit test. Typecheck, vitest (240 tests) and Playwright dev project pass. Finding: gap on the faceplate flex added 20 px even for empty slots, so spacing moved to margins. reachability self-test timing assertion flaked once (605 ms vs 600), passed on rerun.


## 2026-11-19 - ui-shell 9.2
Added Chassis.tsx/css (corner screws, POWER label, side rail, bottom grille, channel grille ticks) and shared 13 px Sheet screws. Typecheck, 602 vitest tests and 44 e2e pass. Findings: 270:136 is a kicker container, real screws are 270:3 and 270:6. Grille ticks, rail and bottom grille are not Figma nodes (raster board 182:5), values came from the prototype.


## 2026-11-19 - ui-shell 9.3
Scope band lines now amber (--scope-band #6a4c0e, read from the State 09 Spectrogram PNG; caption gets --scope-band-caption). Warm-up is a pure warmUpFrame drawing one widening line; random stripe fill removed. tsc, 251 ui unit tests, biome and chassis e2e pass. Finding: Figma bakes band lines into a PNG, so the amber value was sampled, not a variable.


## 2026-11-19 - ui-shell 9.4
Removed the system paper stripe and --paper-system-stripe token. Added --print-system #121314 for system slips and contrast.test.ts. tsc and 256 ui unit tests pass; Playwright not run. Finding: old ink #1d1e21 on #7c7d7f measured 4.05:1; new ink gives 4.52:1 (Figma's own ink fails 4.5).


## 2026-11-19 - ui-shell 9.5
Design QA of the main screen (off, on, draft) at 390x844 against Figma 271:2, 182:2 and 273:2; results in docs/ui-design-qa.md. No UI fixes needed. typecheck, 610 unit tests, 45 e2e pass. Findings: prototype values listed with receiving tokens; open items are grille ticks, circuit board extent, scope gutter, scope while off, well count placement. System ink measures 4.51:1.


## 2026-11-19 - ui-shell 8.1 (re-run)
Re-ran the final checkpoint after task 9. typecheck, lint (exit 0, 7 warnings not from task 9), 610 unit, 163 property, 60 slow (250 s) and 45 e2e tests all pass. No code changes. Reachability timing flake did not recur.


## 2026-11-19 - ui-shell 9.6
Applied visual decisions: title two-line deboss via tokens, grille ticks kept, scope band lines drawn while off, byte count moved into the MESSAGE caption row per Figma. typecheck, lint (7 old warnings), 612 unit and 47 e2e tests pass. Finding: Figma has no message-well divider, so the earlier QA claim was wrong and was corrected.


## 2026-11-19 - ui-shell 9.7
Fixed Transmit touching the message well after slot collapse: well-to-Transmit gap 0 to 8 px, Transmit-to-Tape 44 to 20 px (derived from State 03 273:2). Spacing now sits on the visible neighbours. e2e gap checks added. typecheck, 613 unit, 47 e2e pass; first e2e run had two timing flakes (reachability, fake-mic) that passed alone.


## 2026-11-20 - ui-shell 9.8
Caption-to-well gap 0 to 8 px (Figma 273:150/273:155). Playwright webServer uses npm.cmd on Windows. Removed e2e timers (page.clock, carrierRearmed hook, hold-sends control), workers set to 1. Two full runs pass: typecheck, 613 unit, 48 e2e. Finding: fake-mic failed because parallel Chromium decoders overran the worker (up to 356 dropped chunks).


## 2026-11-20 - ui-shell 9.9
Title fill now --ink-2 (5.40:1 on plate, was 1.43:1). Update ready buttons filled and raised (labels 12-13:1, edges 3.4:1). Side rail moved above the blurred shell so it shows. Band line kept at #6a4c0e 1 px, which matches Figma exactly. typecheck, 630 unit, 48 e2e pass. Finding: Figma get_screenshot caps at 1x natural size.


## 2026-11-20 - ui-shell 9.10
Scope band lines now --amber at 60% (color-mix), 1.5 px, approved exception pending a Figma update. Drawn as a filled 1.5 px box, not border-top. typecheck, 630 unit, 49 e2e pass. Finding: Chromium rounds border widths down to whole device pixels, so a 1.5 px border rendered as 1 px at scale 1.


## 2026-11-20 - ui-shell 9.11
Confirmed in Figma: 68 band-line rectangles in 34 frames, 290 x 1.5 px, fill opacity 0.6, bound to light/led-amber (#ffb21a = --amber). Band lines no longer an exception; comments and docs updated, height + background drawing recorded as user-approved. typecheck, 630 unit tests and band-line e2e (off and on) pass. No token change.


## 2026-11-20 - ui-shell 10.1
Device and faceplate now fluid: device fills page minus 10 px gutters up to 430 px, faceplate fills device; parts stretch, Transmit takes the row minus SOS. Scope buffer follows rendered size x dpr (canvasBuffer). New e2e/fluid.spec.ts at 360/375/390/430. typecheck, 634 unit, 54 e2e pass. Measured well width 274/289/304/344 px; at 390 device 370, faceplate 340.


## 2026-11-20 - ui-shell 8.1 (re-run after 9.9 to 10.1)
Final checkpoint re-run. typecheck pass, lint exit 0 (7 old warnings), 634 unit (87 files), 164 property (36 files), 60 slow (505 s) and 54 e2e (workers 1, Playwright started its own servers) all pass. No code changes. No 134 in src/ui or design-system.md, State 03 has 8 lit segments, scan test 16/16. Audio-transport 14.1 already ticked, 13.2 left open.

## 2026-11-20 - relay 1.1
Created src/protocol/relay.ts: SEEN_MAX 256, checkRelay (MULTI_FRAME, NOT_RELAYED_TYPE, NO_HOPS_LEFT, HOP_LIMIT), canRelay, relayWire (decodeFrame then patchRouting, body-blind), hasSeen/markSeen. tsc and Biome pass. No tests run yet (property tests are tasks 1.3+). Finding: patchRouting failure after a valid decode maps to BAD_ROUTING to keep the error union small.

## 2026-11-20 - relay 1.2
Exported canRelay, checkRelay, relayWire, hasSeen, markSeen, SEEN_MAX and relay types from src/protocol/index.ts; added canRelay and relayWire to layering.test.ts. layering.test.ts 7/7 pass, Biome clean. Full suite not run yet.

## 2026-11-20 - relay 2.1
src/ui/model/tape.ts: added memory-only RelayMeta (hop, ttl, multi, keyOffer), optional relay and passedOn on heard and system slips, notice keys unreadable and relay-failed. Biome clean, no tsc errors in tape.ts. Tests not run.

## 2026-11-20 - relay 2.6
src/ui/model/send.ts: SEND_TTL comment now states a message sent with TTL 3 can be passed on three times. Comment only, value stays 3. No tests run.

## 2026-11-20 - relay 5.1
src/ui/copy.ts: added copy.relay strings (via, passedOn, passOnLabel, end reasons, unreadable, failed) and two slip notices. KEY_OFFER reason is Group keys can't be passed on. Join in the same room. Biome clean; tsc run returned no output, so typecheck unconfirmed.

## 2026-11-20 - relay 1.3
Added src/protocol/relay.prop.test.ts with three properties (predicate and refusal code against a reference model, reason order over 16 combinations, relayWire on real encoded wires), 300 runs each, verbose seeds. All pass. Biome clean (the command hung once until timeout, cause not investigated).

## 2026-11-20 - relay 2.2
src/ui/model/receive.ts: receiveFrame returns holdsWire; single-frame unreadable frames print an unreadable system slip; heard slips carry relay metadata; seen keys use the capped relay state. tsc and Biome clean. Tests not run; old unsupported assertions fail until 6.3. Choice: multi-frame slip uses min ttl.

## 2026-11-20 - relay 2.3
Created src/ui/model/relay-view.ts: pure relayView decision table (passed, restart, multi, key-offer, no-hops, hop-limit, action). No tsc errors in the file. Tests come in 6.9 and 6.10.

## 2026-11-20 - relay 2.4
src/ui/model/reducer.ts: added passed-on event setting passedOn on the matching heard or system slip; unknown id returns the same state. No tsc errors in the file. Reducer tests are task 6.5.

## 2026-11-20 - relay 2.5
src/ui/model/persist.ts: storedSlip strips relay metadata and keeps passedOn only when true; validSlip reads passedOn and accepts the new notice keys. Biome and tsc clean for the file. Persist tests not run (6.4, 6.14).

## 2026-11-20 - relay 6.4
Updated persist.test.ts and persist.prop.test.ts: new notice keys, passedOn kept only when true, storedSlip strips relay, round-trip expects storedSlip output. 13 tests passed; Biome reformatted one file after the run and vitest was not re-run.

## 2026-11-20 - relay 4.1
slip-parts.tsx: SlipButton takes disabled and ariaLabel; PassOn gets disabled and aria-label Pass it on, hop N. tsc clean for the file. 44 px target already comes from Slip.css. No disabled style added yet.

## 2026-11-20 - relay 3.1
controller.ts: runSend now wraps shared sendWire(wire, onOk) returning ok, busy or failed. tsc clean, 10 existing controller tests pass. Lint and full suite not run.

## 2026-11-20 - relay 6.3
Updated receive.prop.test.ts for unreadable slips, holdsWire, KEY_OFFER never held (16-byte body needed), hop 15 not held, multi-frame still unsupported. 11/11 pass, Biome clean. No bug found in receive.ts.

## 2026-11-20 - relay 1.4
Added Property 2 (Patched_Wire shape) to relay.prop.test.ts: same length at most 140, only byte 1 and CRC differ, hop+1, ttl-1, id/type/flag/index/total/body unchanged. 4/4 tests pass, Biome clean. Foreground shell returned no output; ran via background logs.

## 2026-11-20 - relay 6.9
Added relay-view.prop.test.ts (Property 14): relayView matches an independent oracle, other slips give none, action only with ttl>=1, hop<15, not multi, not KEY_OFFER, wire held. 3/3 pass; Biome reformatted after run, vitest not re-run. Rendered-text half of 4.16 waits for Slip.tsx (4.2).

## 2026-11-20 - relay 6.5
reducer.test.ts: three passed-on tests (heard slip, unreadable system slip, unknown id returns same state). 20/20 pass, Biome clean.

## 2026-11-20 - relay 1.5
Added Property 3 to relay.prop.test.ts: frameKey, aadFor and ivFor are equal for held and relayed wires, 300 runs, any non-KEY_OFFER type and encrypted flag. 5/5 tests pass, Biome clean.

## 2026-11-20 - relay 3.2
controller.ts: memory-only held Map keyed by slip id, filled when receiveFrame says holdsWire, pruned in dispatch when slips leave the tape, cleared on dispose. Not in UiState or saved state. tsc clean, 10 controller tests pass.

## 2026-11-20 - relay 4.2
Slip.tsx: new RelayPart renders Pass it on button, end-of-line reason, or Passed on from relayView; heard meta shows via N hop(s) instead of Hop n; unreadable slip text depends on action. tsc and Biome clean. Slip tests pending (6.1).

## 2026-11-20 - relay 6.7
Added Property 11 to receive.prop.test.ts: sequences of up to 30 TEXT events over 4 ids with random hop, ttl and echo; one slip per key, echoes and repeats change nothing. receive.prop.test.ts 12/12 pass, Biome clean.

## 2026-11-20 - relay 6.14
Added Property 18 to persist.prop.test.ts: passedOn true survives save and load, relay never persisted, bad values load as absent. 6/6 pass. Finding: design says a loaded passedOn slip is always kind passed, but relayView returns none for non-relayable system slips; test narrowed, design wording needs a fix.

## 2026-11-20 - relay 6.10
Added Property 15 to relay-view.prop.test.ts: via text is none at hop 0, via 1 hop at 1, via n hops above; passed-on keeps hop and via text. 500 runs each, 5/5 tests pass after Biome, vitest re-run.

## 2026-11-20 - relay 4.3
Tape.tsx: passOn prop replaced by relay(slip) view lookup and onPassOn(id), forwarded to every Slip. Not typechecked here; Screen.tsx still uses the old prop until 4.4.

## 2026-11-20 - relay 3.3
controller.ts: added passOn(slipId) and holdsWire(slipId). One send per tap, no send on hearing, refusals send nothing, decode error prints relay-failed, success marks seen then dispatches passed-on, BUSY keeps state. 10 controller tests pass. tsc has one expected error in Screen.tsx (4.4).

## 2026-11-20 - relay 6.1
Slip.test.ts: new cases for via hop text, passed, each reason, action (enabled and disabled), none, unreadable slip text; two old passOn tests moved to relay views. 18/18 pass after Biome and re-run. No bug in Slip.tsx.

## 2026-11-20 - relay 6.8
Added Property 13 to receive.prop.test.ts: holdsWire equals canRelay for any single frame, never for KEY_OFFER; unreadable slips carry no text or type name. 13/13 pass, Biome made no changes.

## 2026-11-20 - relay 1.6
Added Property 4 (body-blind) to relay.prop.test.ts: any body or encrypted flag is accepted unchanged; metamorphic pairs with different bodies, ids and flags give the same decision. 8/8 tests pass after Biome and re-run.

## 2026-11-20 - relay 1.7
Added Property 5 to relay.prop.test.ts: KEY_OFFER is never relayable for hop and ttl 0..15, any id and body; relayWire gives NOT_RELAYED_TYPE and no bytes; decision independent of body. 11/11 tests pass.

## 2026-11-20 - relay 4.4
Screen.tsx: ScreenActions gets passOn and holdsWire; Tape gets relayView per slip and onPassOn; canSendNow ignores the draft; gallery Heard slips show an action view; main.tsx gallery stubs added. Biome clean. One tsc error left in Screen.test.ts mock (task 6.2).

## 2026-11-20 - relay 6.11
Added src/ui/relay-controller.prop.test.ts (Property 16): hearing frames never calls send; a tap sends exactly once with bytes equal to relayWire; KEY_OFFER taps never send. 3/3 pass, about 0.2 s per run, 25 runs each.

## 2026-11-20 - relay 3.3 fix and 6.6
Bug caught by the 6.6 tests: passOn used transmitState, which needs a non-empty draft, so tapping Pass it on with an empty well sent nothing (8 of 11 new controller tests failed). Guard now checks only power, fault and sending. controller.test.ts and relay-controller.prop.test.ts pass 23/23.

## 2026-11-20 - relay 1.8
Added Property 6 to relay.prop.test.ts: relayWire twice on one wire gives equal bytes, input unchanged, output a new buffer. 300 runs, 12/12 tests pass.

## 2026-11-20 - relay 6.2
Screen.test.ts: mock actions gain passOn and holdsWire; three new cases (gallery action, live no-wire, live with wire). New Tape.test.ts covers relay view lookup, disabled and passed. 10 tests pass, typecheck exits 0. Finding: a live heard slip without relay metadata shows the restart reason, as designed.

## 2026-11-20 - relay 6.12
Added Property 17 to relay-controller.prop.test.ts: after 51 to 70 relayable frames the tape holds at most 50 slips and holdsWire is true exactly for slips still on the tape. 4/4 tests pass.

## 2026-11-20 - relay 6.13
Added Property 19 to relay-controller.prop.test.ts: hearing and passing on writes only the four existing storage keys, no wire bytes (array, hex or base64), no relay, wire or seen field on slips, passedOn only true, no localStorage/indexedDB/caches calls. 5/5 pass. First run failed on afterEach while a parallel task edited the file; second run passed.

## 2026-11-20 - relay 1.9
Added Property 7 to relay.prop.test.ts: chains of passes from hop 0 and ttl t keep hop non-decreasing and hop+ttl equal to t, end within t passes, then are refused. 13/13 tests pass, Biome clean.

## 2026-11-20 - relay 1.10
Added Property 8 to relay.prop.test.ts: flipping one byte or two adjacent bytes of any valid wire makes relayWire return BAD_CRC with no bytes. Limited to two adjacent bytes because CRC-16 catches bursts up to 16 bits; wider flips could pass the CRC about 1 in 65536 and flake. 14/14 tests pass.

## 2026-11-20 - relay 1.11
Added Property 9 to relay.prop.test.ts: relayWire and decodeFrame plus canRelay never throw on random bytes of length 0..200, or on valid frames truncated or extended (added because random bytes rarely pass the CRC). 17/17 tests pass, Biome clean.

## 2026-11-20 - relay 1.12
Added Property 10 to relay.prop.test.ts: markSeen never exceeds SEEN_MAX 256, holds no duplicates, matches an oldest-first model over up to 768 keys; 257 distinct inserts drop the first key, which is accepted as new again. 19/19 tests pass (100 and 50 runs for the long lists).

## 2026-11-20 - relay 1.13
Added Property 12 to relay.prop.test.ts: 2 to 6 simulated phones, random delivery order; each phone passes a message at most once, the sender never passes its own, simulation ends within n squared steps. 20/20 tests pass, Biome clean.

## 2026-11-20 - relay 7.1 checkpoint
All six commands pass: typecheck clean; lint 0 errors, 7 existing CSS warnings; test 699/699 (91 files); test:props 201/201; test:slow 60/60 (about 420 s); test:e2e 54/54. First e2e run crashed natively (0xC0000409) and passed on rerun. Optional source scan (1.14), slow modem test (6.17) and relay e2e (6.18) do not exist, so those paths are untested.

## 2026-11-20 - relay 4.5
Pass it on disabled state now shares the Transmit disabled rule: .slip-button:disabled added to the selector lists in transmit-key.css (cursor default, opacity 0.4), imported from slip-parts.tsx. New case in TransmitKey.test.ts. 46 tests pass, typecheck clean. Note: opacity dims the whole outline button, border included, because the label has no inner span.

## 2026-11-20 - relay 1.14
Added src/protocol/relay.test.ts: SEND_TTL 3 gives exactly 3 passes then NO_HOPS_LEFT, hop 15 refused, KEY_OFFER refused, index exports, and the source scan (no body, encrypted, slice, encode calls; .type only in the KEY_OFFER check). 15/15 pass, scan found no violation.

## 2026-11-20 - relay 6.15
Slip.test.ts: Pass it on accessible name per hop, 44 px hit area from Slip.css (45.5 px tall), native button for Enter and Space, disabled keeps label, mocked HTML copy renders as text. 23/23 pass. Gap: .slip-button has no min-width; width relies on label length.

## 2026-11-20 - relay 6.16
scan.test.ts: relay scans for no network, no hard-coded relay strings outside copy.ts, no radio/walkie/internet call in relay copy. All three pass. The existing layering scan caught a real violation: relay-channel.slow.test.ts imports src/ui from src/audio (fixed by 6.20).

## 2026-11-20 - relay 6.17
Added src/audio/relay-channel.slow.test.ts. Per-profile check passes on Room, Call, Quiet, 3/3 decoded each, about 4.5 s. Real bug caught by the A to B to C modem case: A printed its own message when B passed it on, because own-echo matches exact bytes and transmit never marks its key seen. Fix is task 3.4; case moves to src/ui in 6.20.

## 2026-11-20 - relay 6.18
e2e/fake-mic.spec.ts: new test hears the fixture TEXT frame (hop 0, no via text), taps Pass it on -> hop 1, sees Passed on with no extra slip, ignores the looped repeat, and still shows Passed on after reload. 55/55 e2e pass in 6.7 min. No native crash.

## 2026-11-20 - relay 3.4
controller.ts runSend: after a successful send, decode the sent wire and markSeen its frame key, so a passed-on copy of the phone's own message is ignored. BUSY and failed sends record nothing. own-echo.ts unchanged. Controller and relay/receive property tests pass (38), tsc and Biome clean.

## 2026-11-20 - relay 6.20
Moved the A to B to C case to src/ui/relay-chain.slow.test.ts using real controllers and the real ggwave modem: B prints hop 0 and passes on, C prints hop 1 with via 1 hop, A prints nothing for B's copy. src/audio/relay-channel.slow.test.ts keeps only the per-profile check. Slow tests 4/4 pass, scan.test.ts 19/19, typecheck clean.

## 2026-11-20 - relay 6.19
Added Property 20 to relay-controller.prop.test.ts: after an ok transmit, copies with any hop and ttl print nothing; after BUSY, MODEM_FAILED or a throw, a copy prints a Heard slip. 7/7 pass, 25 runs each. Limit: seen order is private, so a reorder without a slip would go unnoticed.

## 2026-11-20 - relay 7.1 checkpoint (rerun)
All six pass first time: typecheck; lint 0 errors, 7 existing warnings; test 725/725; test:props 203/203; test:slow 64/64 in 6 min 12 s, including both relay modem tests; test:e2e 55/55 in 3 min 33 s, including the relay test. No native crash this run.

## 2026-11-20 - relay 4.6
relayView returns none for both restart cases (no relay meta, no held wire); restart reason and copy.relay.endRestart removed. Reloaded slips show no button and no reason line; other reasons unchanged. Slip, relay-view, persist and scan tests pass (54), typecheck clean. e2e reload step now expects only Passed on.

## 2026-11-20 - relay 4.7
Slip.css: .slip-button::after is now centred with min-width and min-height 44px (same 4 px and 7 px growth as before), so the hit area no longer depends on label length. Button visuals unchanged. Slip size test now reads the minimums from CSS. Slip, TransmitKey and scan tests pass 55/55, typecheck clean.

## 2026-11-20 - relay 7.2 checkpoint
npm test 726/726 (92 files, 41.5 s); test:e2e 55/55 in 3.5 min, including the relay pass-on and reload test. No native crash. No code changes needed.
## 2026-11-21 - crypto 1.1
Added GROUP_KEY_LEN = 16 and GROUP_NAME_MAX = 32 to src/protocol/budget.ts and exported both from index.ts. Typecheck passed. The size table in the frame-protocol design still matches (128/112/127/111).
## 2026-11-21 - crypto 1.5
Amended the frame-protocol requirements and design per crypto Req 22: AAD settled including total, TAG_LEN stays 16, PROVISIONAL wording removed, QR deferred, messageKey and GROUP_KEY_LEN recorded. validate_spec_format clean on both files.
## 2026-11-21 - crypto 1.6
Amended the relay requirements and design per crypto Req 21: Locked_No_Key_Slip, key-offer System_Slip, AAD forward note widened to include total. validate_spec_format clean. Finding: crypto task 6.9 must ensure key-offer slips never get an action or "Passed on", even with a tampered passedOn.
## 2026-11-21 - crypto 1.7
Amended the ui-shell requirements and design per crypto Req 20: mode-aware Well_Limit (112 locked, 128 open), airtime adds TAG_LEN when Locked, new 6.10, keys stored only in the Key_Store. validate_spec_format clean.
## 2026-11-21 - crypto 2.1
Created scripts/gen-word-list.mjs: validates 2048 words and distinct prefixes, checks the pinned SHA-256, needs the full 40-character --commit. Added scripts/** to the Biome includes and reformatted quotes in copy-fonts.mjs. Every synthetic failure case exits 1.
## 2026-11-21 - crypto 3.1
Created src/protocol/test-support/recording-subtle.ts (installRecordingCrypto, failingSubtle) plus a 7-case sanity test. Typecheck clean, lint 0 errors (7 existing warnings), npm test 733/733. Finding: layering.test.ts reads only top-level .ts files, so the sub-folder is skipped; offline.test.ts and ui scan.test.ts do recurse into it and pass. restore() re-stubs the real crypto, so a later vi.unstubAllGlobals still restores Node's original.
## 2026-11-21 - crypto 1.2
Added messageKey(messageId, index) to src/protocol/frame.ts; frameKey now delegates to it with the same format. Exported from index.ts, plus one frame.test.ts case. Typecheck clean, Biome clean, vitest src/protocol 228/229. The failure is layering.test.ts: the new word-list.ts contains the BIP39 word "fetch", which trips the forbidden-fetch check. Task 1.3 needs to handle that.
## 2026-11-21 - crypto 1.3
Added a layering.test.ts case asserting GROUP_KEY_LEN = 16 and GROUP_NAME_MAX = 32 are exported by the Protocol_Index. Typecheck and Biome clean; layering.test.ts 7/8, new case passes. The failure is the unchanged purity scan: word-list.ts holds BIP39 words "fetch" and "process" as strings. Left for the orchestrator, since 1.3 keeps other cases unchanged; the scan should strip string literals or the fix belongs with 3.21.
## 2026-11-21 - crypto 2.2
Generated src/protocol/word-list.ts from bip-0039/english.txt (commit ce1862ac6bcffa1dd20aad858380e51e66e949ea, downloaded to %TEMP%, not in the repo). Wrote CREDITS.md with that hash and the MIT notice. Re-ran gen-word-list.mjs: exit 0, digest matches the pin, output byte-identical. Biome clean. Finding: the words "fetch" and "process" trip the layering.test.ts forbidden-facility scan; left for 3.21.
## 2026-11-21 - crypto 2.4
README.md: added the design's disclosure line to the pre-existing material list, after ggwave and the fonts. It credits the BIP-39 English word list (MIT) for the four check words and links CREDITS.md, which exists at the repo root. No other README changes and no tests run.
## 2026-11-21 - crypto 2.3
Created src/protocol/word-list.test.ts: 2048 words, all distinct, 3 to 8 lowercase ASCII letters, distinct first-four-letter prefixes, and the SHA-256 of the newline-joined list equals the pinned digest via crypto.subtle.digest. 5/5 pass, Biome and typecheck clean. layering.test.ts skips *.test.ts, so crypto.subtle in the test does not trip the purity scan.
## 2026-11-21 - crypto 1.4
Created src/protocol/frame.prop.test.ts (it did not exist) with Property 23: frames from makeFrames, encodeFrame and decodeFrame (all types, total 1 to 16, any hop and ttl) give messageKey equal to frameKey, the 16-hex:index form and an independent reference string. Pairs of messages share, flip or redraw the ID, so key equality holds iff ID and index match. 300 runs pass; Biome and typecheck clean.
## 2026-11-21 - crypto 3.2
Created src/protocol/key-offer.ts: keyOfferBody, parseKeyOffer, validGroupNameBytes, groupNameFromText, groupNameText, with a hand-written UTF-8 walk (no TextDecoder), design check order, copied outputs, no throws. Exported from index.ts. Added a small key-offer.test.ts smoke file (4 cases) for task 3.3 to extend. Typecheck and Biome clean; full suite 743/745, both failures from word-list.ts (task 3.21).
## 2026-11-21 - crypto 3.4
Created src/protocol/key-offer.prop.test.ts with Property 10: keyOfferBody, makeFrames (type 4, E 0, hop 0, ttl 0, newMessageId), encodeFrame, decodeFrame, parseKeyOffer return the key and name byte-equal, wire exactly 28 + name length, inputs unchanged, outputs unaliased. Names mix 1- to 4-byte code points with interior whitespace and force exact 32-byte cases. 300 runs pass; no bug found in key-offer.ts. Biome and typecheck clean.
## 2026-11-21 - crypto 3.3
Extended src/protocol/key-offer.test.ts to 42 cases: ill-formed UTF-8 (C0 80, ED A0 80, F4 90 80 80, E2 82, 80 and more) through all three entry points, 2- to 4-byte boundary names, byte limits (32 ASCII, 11 x €), controls, end whitespace, bodies of 15 and 16 bytes, other types, reason order and NFC shrink and growth (U+0958). All pass, Biome clean; typecheck run produced no log. No bug in key-offer.ts.
## 2026-11-21 - crypto 3.6
Created src/protocol/check-words.ts: checkWords reads globalThis.crypto.subtle per call, SHA-256 of label, 0x00, key, name; 4 x 11 bits big-endian into WORD_LIST; BAD_KEY_LENGTH, BAD_NAME, DIGEST_FAILED. Exported with CheckWordsErrorCode from index.ts. A temporary test matched a node:crypto reference on 50 keys, then was deleted. layering.test.ts fails on subtle as expected (3.21). Typecheck and lint not run: shell stopped responding.
## 2026-11-21 - crypto 3.7
Created src/protocol/check-words.test.ts: pinned vector (key 0x01..0x10, "Shelter B" gives lock, enough, cruel, lemon, computed with node:crypto createHash), failingSubtle("digest") resolves DIGEST_FAILED, key lengths 0/15/17 give BAD_KEY_LENGTH with invalid names, BAD_NAME case. 6/6 pass. check-words.ts: typecheck clean; Biome found two formatting issues, fixed with --write, now clean.
## 2026-11-21 - crypto 3.10
Created src/protocol/group-cipher.ts: newGroupKey, importGroupKey (AES-GCM, non-extractable, encrypt/decrypt), sealBody and openBody with the design check orders, IV from ivFor, AAD from aadFor, tagLength TAG_LEN * 8, globalThis.crypto.subtle read per call, copied inputs and outputs, every failure a resolved error Result. Exported with its error types from index.ts. Added a one-case group-cipher.test.ts smoke file for 3.11+. Typecheck and Biome clean; layering subtle failure expected (3.21).
## 2026-11-21 - crypto 3.8
Created src/protocol/check-words.prop.test.ts, Property 9 (four its, 200 runs each): words match a node:crypto SHA-256 plus BigInt reference and repeat across calls; results equal iff key and name bytes equal (same key, one key byte flipped, case and NFC/NFD variants, copies); other key lengths give BAD_KEY_LENGTH; invalid names give BAD_NAME. All pass, no bug in check-words.ts. Typecheck and Biome clean.
## 2026-11-21 - crypto 3.5
Added Property 11 to src/protocol/key-offer.prop.test.ts: bad-name generators (empty, 33-112 bytes, each ill-formed UTF-8 kind, edge whitespace, controls) give BAD_NAME in memory and after the wire; a fatal-TextDecoder model matches on random bytes; bad key lengths, short, 16-byte and non-KEY_OFFER bodies; groupNameFromText matches a trim/NFC reference model. 8/8 pass, typecheck and Biome clean. No bug in key-offer.ts.
## 2026-11-21 - crypto 3.9
Added Property 22 (checkWords part) to src/protocol/check-words.prop.test.ts under failingSubtle("digest"), restored in afterEach: valid keys and names resolve (never reject) to DIGEST_FAILED with no value and one digest call; wrong key lengths and invalid names still give BAD_KEY_LENGTH or BAD_NAME with zero digest calls. 6/6 pass at 200 runs, typecheck and Biome clean. No bug in check-words.ts.
## 2026-11-21 - crypto 3.11
Extended src/protocol/group-cipher.test.ts: newGroupKey good RNG (no shared memory), default getRandomValues, short/long/non-array RNG give BAD_RNG with a spy proving no fallback; importGroupKey properties, BAD_KEY_LENGTH with zero subtle calls, IMPORT_FAILED via failingSubtle; TAG_LEN body opens empty; KEY_OFFER_ENCRYPTED with no subtle call; two keys used by identity. 25/25 pass, typecheck and Biome clean. No bug in group-cipher.ts.
## 2026-11-21 - crypto 3.12
Created src/protocol/group-cipher.prop.test.ts with shared generators (key, ID, sealable type, total, hop/ttl, plaintext including 0 and capacity) and a buildSealed helper (import, sealBody, makeFrames, encodeFrame). Property 1: body is plaintext + 16 bytes; opens directly and after decodeFrame, no aliasing, inputs unchanged. Passes at 200 runs (~1 s), typecheck and Biome clean. No bug in group-cipher.ts.
## 2026-11-21 - crypto 3.21
layering.test.ts: subtle and crypto.subtle allowed only in group-cipher.ts and check-words.ts (both must exist); seven crypto functions added to the index list. Fix 1: the scan now blanks string and template text, keeps regex and `${}` code, throws on unterminated literals, bans string-keyed access, with scanner self-checks. Fix 2: gen-word-list.mjs header names the source without a URL; word-list.ts regenerated, digest unchanged. 328/328 pass, typecheck and Biome clean.
## 2026-11-21 - crypto 3.13
Added Property 2 to src/protocol/group-cipher.prop.test.ts: each run seals once, checks the untouched frame opens, then applies changes (a) to (g) separately. (a), (c) to (f) must give OPEN_FAILED; (b) gives BODY_TOO_SHORT below 16 bytes, else OPEN_FAILED; (g) CRC-fixed wire edits fail decode or open. Shared helpers added for 3.14 and 3.15, with a 60 s timeout. Passes at 200 runs, typecheck and Biome clean. No bug in group-cipher.ts.
## 2026-11-21 - crypto 3.14
Added Property 3 to src/protocol/group-cipher.prop.test.ts. First it: patchRouting to any hop and TTL keeps ID, type, total, index and body, and the frame opens to the plaintext. Second it: relayWire loop on single-frame wires under installRecordingCrypto (restored in finally) makes zero subtle calls, stops after min(ttl, 15 - hop) passes, and every relayed wire opens. Passes at 200 runs, typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.15
Added Property 4 to src/protocol/group-cipher.prop.test.ts with two opening-key generators: an independent random key filtered to differ, and the sealing key with one of 128 bits flipped. Each run checks the sealing key opens (control), then the wrong key gives OPEN_FAILED with no value, directly and after decodeFrame. 6/6 pass at 200 runs, typecheck and Biome clean. No bug in group-cipher.ts.
## 2026-11-21 - crypto 3.16
Added Property 5 to src/protocol/group-cipher.prop.test.ts. IV (ID plus 4-byte big-endian index) and AAD (ID, type, total - 1) are built by hand and checked against ivFor and aadFor. Under installRecordingCrypto (restored in finally), sealBody makes one encrypt with AES-GCM, that 12-byte IV, 10-byte AAD and tagLength 128. Its output equals a direct crypto.subtle.encrypt. 7/7 pass at 200 runs, typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.17
Added Property 6 to src/protocol/group-cipher.prop.test.ts. Plaintexts of capacity + 1 to 140 bytes (112 single, 111 multi), as random bytes, mixed UTF-8, or multi-byte-only UTF-8 with fewer characters than capacity, give PLAINTEXT_TOO_LONG with no value and zero subtle calls (recording seam, restored in finally). Exactly capacity seals with one encrypt. Inputs unchanged. 8/8 pass at 200 runs, typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.18
Added Property 7 to src/protocol/group-cipher.prop.test.ts: four its for openBody, sealBody, importGroupKey and checkWords. Inputs can break several rules at once, and WebCrypto rejects in about a quarter of runs. Each code must match a reference check-order model. Early rejections must make zero subtle calls. Results must resolve, inputs must stay unchanged, and every code must appear. 12/12 pass at 200 runs, typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.19
Added Property 8 to src/protocol/group-cipher.prop.test.ts. Each run seals 3 to 50 distinct (message ID, index) pairs under one key. Forced pairs include a shared ID at two indexes and every other ID, near-misses differing in one byte included, at a shared index. installRecordingCrypto captures each encrypt IV. All IVs are 12 bytes, equal the hand-built IV and ivFor, and are distinct. 13/13 pass (100 runs), typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.20
Added Property 22 to src/protocol/group-cipher.prop.test.ts: three its using failingSubtle for importKey, encrypt and decrypt, on valid keys, seal inputs and Sealed_Frames built beforehand. Each resolves to IMPORT_FAILED, SEAL_FAILED or OPEN_FAILED with no value, one recorded call, unchanged inputs, and succeeds after restore. 16/16 pass at 200 runs, typecheck and Biome clean. No bug found.
## 2026-11-21 - crypto 3.22
Checkpoint. typecheck clean; lint 248 files, 0 errors, 7 known CSS warnings. npm test 101/101 files, 847/847 tests. test:props first failed 1/234: Property 7 checkWords rarely drew a 16-byte key, so DIGEST_FAILED went unseen. Key generator now gives 16 bytes about two runs in three. After fix: test:props 43/43 files, 234/234 tests; group-cipher.prop passed 5/5 repeats. No timeouts.
## 2026-11-21 - crypto 6.1
meter.ts: SendMode type (temporary home until group-model.ts re-exports it) and wellLimit(mode = "open") from plaintextCapacity: 128 open, 112 locked. draftView(text, mode) adds TAG_LEN to wireLength when Locked, so 41 bytes ask for 53 open and 69 locked; 56 é fit locked, 57 do not. Meter, draft and scan tests 40/40, typecheck and Biome clean.
## 2026-11-21 - crypto 4.7
src/ui/model/send-sealed.ts: buildKeyScreech(key, nameBytes, rng?) runs keyOfferBody, newMessageId, makeFrames (type 4, open, hop 0, TTL 0) and encodeFrame. Wire is 28 + name bytes, 60 at most. BAD_NAME and BAD_KEY_LENGTH pass through before any ID is drawn; a bad RNG gives ID_FAILED. send-sealed.test.ts 6/6, typecheck and Biome clean. Kept the file from the cut-off attempt unchanged.
## 2026-11-21 - crypto 4.1
Kept the cut-off attempt's edits: tape.ts gains locked and locked-no-key slips (relay meta, no text on no-key), sent.group, system.detail and ten notice keys; reducer.ts SheetId gains five key-* Sheets. Only typecheck break was Slip.tsx reading mode on live locked slips; it now falls back to "room". persist.ts untouched, so new kinds drop on load. Typecheck clean, src/ui 362/362. Biome: one format error in parallel fake-key-store.ts.
## 2026-11-21 - crypto 4.4
src/ui/model/offers.ts: reduceOffers and sameGroup, pure, byte-for-byte key and name compare, no message IDs. Heard rules in order: repeat of pending (no slip), Active_Group (key-offer-same), different while pending (keep first, ignoredNote), else new pending (copied bytes). ignore, join-done, power-off clear; sheet-closed clears only the note. Kept the cut-off file, Biome reformatted only. offers.test.ts 13/13, typecheck and Biome clean.
## 2026-11-21 - crypto 4.2
Kept the cut-off key-store-port.ts (ports, validateRecord, guardKeyStore with per-call token, pending/done/timed-out, one onLate per late settle, silent late reconcile load and askPersist); added a catch for a throwing timer.set. New fake-key-store.ts: in-memory record, scripted ok/fail/hang/late-commit/late-no-commit, persist answers, finishLate commits then settles, start/end log. Throwaway smoke test passed and was deleted. Typecheck and Biome clean.
## 2026-11-21 - crypto 6.9
relay-view.ts: locked and locked-no-key use the decision table. The key-offer System slip skips it: reason key-offer with meta, none after reload, never action or passed, even with tampered passedOn. New relay-view.test.ts (hop/TTL 0..15 sweep); prop test adds both locked kinds, key-offer and all other notice keys. 43 tests pass (with Slip.test.ts), typecheck and Biome clean. Slip.tsx not yet relay-aware for these kinds.
## 2026-11-21 - crypto 6.3
send-sealed.ts: async buildSealedWire(text, key, seen, deps) and ID_ATTEMPTS = 3. EMPTY/TOO_LONG against wellLimit("locked") before any call, one chunk, up to three IDs checked with messageKey against seen, sealBody, makeFrames (encrypted, hop 0, SEND_TTL), encodeFrame. Reuses SEND_TTL and BuiltWire from send.ts. Every failure is an error, never an open wire. send-sealed.test.ts 17/17, typecheck and Biome clean.
## 2026-11-21 - crypto 6.6
receive.ts: sync classifyFrame (own echo, messageKey dedupe, markSeen first; sealed, key-offer, slip, none) and pure commitSealed (Locked, Locked_No_Key, opened chunks in partial, closed capped at CLOSED_MAX = 64, no decode of an unopened body, holdsWire = canRelay). receiveFrame now wraps both: encrypted TEXT prints Locked_No_Key, KEY_OFFER prints nothing. New receive.test.ts; prop and controller tests updated. 434 UI tests, typecheck and Biome pass.
## 2026-11-21 - crypto 4.5
group-model.ts: GroupView, sendModeOf, effects, deps (plus optional now), createGroupService with start, create, cancelCreate. One internal state, one update/emit path, one store lane behind guardKeyStore (onLate stub). Start: import, words, hint, key-gone. Create: replace confirm, memory before disk, hint after save, askPersist once, key-not-saved with old-record delete. SendMode re-exported from meter.ts. Smoke test 7/7, typecheck, Biome and scan tests clean.
## 2026-11-21 - crypto 4.3
key-store-port.test.ts: guardKeyStore with a multi-handle fake Timer covers timeouts (failed, false, unavailable), thrown and rejected calls, timer.set throwing, one onLate per timed-out load/save/remove, nothing for reconcile loads or askPersist, a throwing onLate swallowed. Fake store finishLate and call log covered. key-store-port.prop.test.ts: Property 21 (500 runs). 25 tests pass, typecheck and Biome clean. No port or fake bugs found.
## 2026-11-21 - crypto 6.8
reducer.ts: new `frame-heard` event sets connectUntil = now + CONNECT_HOLD_MS when power is on, otherwise returns the same state; prints nothing. The slip case now uses holdsConnect(kind) for heard, locked and locked-no-key. reducer.test.ts and a new status.test.ts cover MR, RD, CONNECT and signal down during the hold, sending winning, power off unchanged. Not wired into controller.ts yet (7.10). Tests, typecheck and Biome clean.
## 2026-11-21 - crypto 6.2
draft.prop.test.ts: Property 20 (300 runs per case). A passthrough vi.mock of protocol/index spies on plaintextCapacity; one case returns arbitrary capacities, so no literal can pass. Covers limit, UTF-8 bytes, over-limit, lit count and wireLength in both modes, 113-128 byte drafts, and mode from GroupView via sendModeOf. No bugs found. The Transmit accessible name is not implemented yet and is not tested. Typecheck and Biome clean.
## 2026-11-21 - crypto 6.4
send-sealed.prop.test.ts: Property 13 (300 runs). Passthrough vi.mock spies on newMessageId, sealBody, makeFrames, encodeFrame; installRecordingCrypto records crypto.subtle. Empty and 113-448 byte drafts (multi-byte, few code points but many bytes, arbitrary Unicode, fixed edges) return EMPTY or TOO_LONG with no spy or subtle call and no wire. A 100-run control shows accepted drafts reach every spy. No bugs found. Tests, typecheck and Biome clean.
## 2026-11-21 - crypto 4.6
group-model.ts: hearOffer (reduceOffers decides sync, returns slip/pending/ignoredNote/open; words computed after, applied only while that offer is pending; digest failure clears it and prints key-offer-bad), join (import, replace locked, sheetClose, joined slip, JOIN_PATTERN, shared persistNew save path with create), ignoreOffer, powerOff. Second Join tap is a no-op. 6 smoke cases added, 13 tests, typecheck and Biome pass.
## 2026-11-21 - crypto 6.7
receive.prop.test.ts: Property 15, three properties (100 runs each). Real sealed frames failing by wrong key, tamper or no group, plus random bodies; multi-frame with mixed fates, duplicates and arbitrary commit orders. Checks bare locked-no-key slips, no body in hex/base64/base64url/number list in slips or state, a TextDecoder spy, dropped chunks, silent later commits, closed cap. No bugs found. Typecheck and Biome clean.
## 2026-11-21 - crypto 6.5
send-sealed.prop.test.ts: Property 14 (150 runs). Scripted RNG gives 0-3 seen IDs, a fresh ID or a bad draw; seal is real, a failing stub or a decrypt-only key. Checks N+28 wire at most 140, encrypted TEXT 1 of 1, hop 0, SEND_TTL, opens to the draft, no plaintext run, unseen ID, ID_FAILED and SEAL_FAILED with no later calls, inputs unchanged, new ID on rebuild. No bugs found. Typecheck and Biome clean.
## 2026-11-21 - crypto 4.8
group-model.ts: setMode (refused while loading, writing, txBusy, a screech or a first save; memory-only move when not persisted; failed write keeps position, modeError), playScreech (buildKeyScreech, one send, no slip, busy/failed reason), askLeave, stayInGroup, leave (delete first, forget on success, failed keeps all), setTxBusy, active (CryptoKey, name, name bytes, position). 11 smoke cases, 24 tests, typecheck and Biome pass.
## 2026-11-21 - crypto 4.9
group-model.test.ts: 14 example tests added, plus requirement tags on existing cases (38 tests). Covers: load timeout with no hint, unread record left in place, create then reload on a second service, save, mode and delete timeouts, Escape during confirmReplace and during key generation, Stay after a failed leave, second Join tap (passthrough importGroupKey spy: one import, one save), askPersist granted, unavailable, hang and declined with no vibrate. No bugs found. Typecheck and Biome clean.
## 2026-11-21 - crypto 5.1
key-store.ts: createKeyStore(env?) over IndexedDB dialtone.v1 v1, store group, key "active". Opens and closes per call, resolves on transaction complete, deletes a corrupt record and reports none, locked missing loads true, save validates and copies the three fields. askPersist maps absent/reject/true/false. Missing factory, open error, blocked and throws resolve as failed; never rejects or logs. Scan and offline tests and Biome pass; typecheck errors are only 5.3's groupHint.
## 2026-11-21 - crypto 4.10
offers.prop.test.ts: Property 12, two properties. Pure reduceOffers (300 runs) with sheet-closed and input mutation after each call. Group service with the fake store (100 runs), fed through classifyFrame and parseKeyOffer with own echoes, reused and fresh message IDs, case, NFC/NFD and one-byte-key variants, single and double joins, failing saves, ignore, power off, create. Checks outcome, view, record, slips, closes, haptics and no key bytes. No bugs found. Typecheck and Biome clean.
## 2026-11-21 - crypto 4.11
group-state.prop.test.ts: Property 18 (100 runs, 1 to 20 ops). Create, join, mode moves, leave, Stay and reload (new service on the same fake store and saved hint) with each store call ok, fail or hang (timer fired). After every op checks store calls, slips, hints, record (7.9/7.10 delete), shown group via check words and a key tag, Send_Mode, hint follows persistence, no key bytes in slips, views or hints. Shared harness at top level for 4.14. No bugs found. Typecheck and Biome clean.
## 2026-11-21 - crypto 5.3
persist.ts: SavedFlags.groupHint (string or null), loaded through validGroupHint (string, no lone surrogate, validGroupNameBytes of its UTF-8), otherwise null without touching other flags; written with flags even when PERSIST_ENABLED is false. reducer: flags.groupHint and event group-hint (invalid name ignored). controller savedOf and change check include it. Tests: round trip, invalid hints, disabled write. All src/ui tests, typecheck and Biome pass.
## 2026-11-21 - crypto 5.2
key-store.test.ts: 53 tests over a hand-written IndexedDB fake that records calls and scripts failures, with async events. Covers: replace in one readwrite put that resolves only at complete, stored copies, open error, blocked, a throwing open, a failed upgrade and a missing factory resolving as failed, late connections closed, corrupt record deleted and reported none, missing locked loads Locked, remove of a missing record, askPersist mapping. No bugs found. Biome clean; typecheck errors are only in group-model.ts.
## 2026-11-21 - crypto 5.4
persist.ts load table: locked (text, recomputed bytes, hop 0-15, valid group), locked-no-key (hop, passedOn; stored text ignored), optional valid group on sent, nine new notice keys, detail validated on joined/left/key-gone and ignored elsewhere, any array field drops the slip. storedSlip strips relay from the new kinds. send-failed is not in the table, so it is dropped on load. 24 persist tests pass; Biome clean; my files typecheck.
## 2026-11-21 - crypto 4.12
group-model.ts: reconcile of late store results. onLate queues or merges, or sets again while running; pumpReconcile waits for opsInFlight 0 (create, join, leave, mode write); reconcile runs in the store lane, applies the record, prints one quiet key-store-corrected only when the shown group changed. If an operation or an in-memory switch move happened during the load, it re-reads afterwards. settled() added. firstSave guard kept: an on-time save raises no late result. Tests, typecheck, Biome pass.
## 2026-11-21 - crypto 5.5
persist.ts already accepted key-store-corrected from 5.4 (NOTICE_KEYS; detail read only on joined, left, key-gone). No code change. Added one persist test: the slip loads with no detail, a stored detail is ignored without dropping it, an unknown key is dropped, and serialize then load round-trips. send-failed is still dropped on load, unchanged. 19 persist tests pass; Biome and typecheck clean.
## 2026-11-21 - crypto 4.13
group-model.test.ts: reconcile examples, one per design-table row (leave delete committed and not, mode write to Open, create save, join replacing A with failed delete, start load). Also: Key_Share_Sheet close-if lands just before the no-group view, offer untouched; timed-out reconcile load and rejected import keep everything, late reconcile load starts nothing; create, join and leave defer it; Transmit in flight not waited for, no send. Recorder now logs effect order. No bugs found.
## 2026-11-21 - crypto 5.6
persist.prop.test.ts: Property 24. Valid stored slips get one hostile mutation each (array fields, invalid group/detail, extra key/text/bytes/group, bad passedOn, unknown notice keys, bad hops, wrong types) plus junk items and invalid hints (lone surrogates, over-long, controls). Loaded through createStore().load and checked against the load table, field whitelist, no arrays, hint and flags, and a reload round trip. Passes first run; no persist.ts bug found. Typecheck and Biome clean.
## 2026-11-21 - crypto 4.14
group-state.prop.test.ts: Property 26. Operations draw ok, fail, late-commit and late-no-commit per call; late calls complete between and inside operations and while reconciles run. Checks (a) to (e) from the effect order and the fake store log. (a) is strict unless an in-time save or start-load failure (14.6, 14.7) was never followed by a reconcile read. 1,500-run hunt passed; no group-model.ts bug found. Property 18 still passes.
## 2026-11-21 - crypto 6.10
Checkpoint, no code changes. typecheck clean. lint: 266 files, 0 errors, 7 pre-existing CSS warnings (Led.css, base.css). npm test: 113 files, 1,083 tests pass (three runs). test:props: 47 files, 254 tests pass. Phase 4-6 files re-run five times: 24 files, 330 tests pass each time. Slowest test is Property 18 at 4.8 s, under its 120 s timeout.
## 2026-11-21 - crypto 7.1
tokens.css: added --switch-track-fill, --switch-track-inset, --switch-thumb-fill, --switch-thumb-shadow in :root, values moved verbatim from channel-switch.css. Aliases resolve per mode since data-theme sits on <html>, so Beige keeps its look. Track drop-shadow now uses the identical --shadow-raised-3. channel-switch.css rgba count 8 to 3; scan pin tightened to 3. chassis e2e checks geometry only, unaffected. UI style tests and Biome pass.
## 2026-11-21 - crypto 7.2
copy.ts: copy.group holds every design copy-table string (bar, mode, transmit, sheets, create, share, leave, join, offer, 10 notices incl. key-store-corrected); slip gains lockedNoKeyShort, lockedMeta, openMark, lockedName. noticeCopy resolves all 15 NoticeKeys, none fall back. scan.test copyStrings now calls word-list functions with four words. Figma sheet texts unconfirmed, left for Design QA 10.1. 573 src/ui tests, typecheck, Biome pass.
## 2026-11-22 - crypto 7.4
CheckWords.tsx/.css: four upper-case chips (Figma 270:413: 26 px high, 6 px gap, padding 0 10, --type-check-word) in --phosphor on --glass, one role="img" named by copy.group.bar.checkWords, chips aria-hidden, nothing for null or under four words. No animation. CheckWords.test.ts, typecheck, Biome pass. scan.test fails until components/CheckWords.css joins PHOSPHOR_FILES (left to 7.3).
## 2026-11-22 - crypto 7.5
ModeSwitch.tsx/.css: native button role="switch" over the 304 x 44 row, aria-checked, name "Send mode, Locked/Open", 56 x 28 track and 24 px thumb from the shared switch tokens, spring with a reduced-motion jump. Disabled or pending uses aria-disabled at 0.55, so it stays focusable. The hidden reason and the failure text sit outside the button, linked by aria-describedby. ModeSwitch.test.ts (13), typecheck and Biome pass.
## 2026-11-22 - crypto 7.3
scan.test.ts: crypto scans. Honesty strings 15.1/15.3/15.7 must exist in copy and appear (whole or per sentence) in no other src/ui code; banned words of 15.5/15.6 absent from group copy. indexedDB and network references checked on raw text, comments included; group-model.ts comment reworded. fetch matched as identifier, so the word-list entry passes. CheckWords.css added to PHOSPHOR_FILES. 26 tests, typecheck, Biome pass.
## 2026-11-22 - crypto 7.6
GroupKeyBar.tsx/.css: loading, open, locked (with ModeSwitch), held-open and Gallery locked without switch, heights 54/54/118/118/66.05, key row 66, gap 10. Loading reuses the open padlock at 0.4, two --glass-hi skeleton bars, "Key" disabled at 0.55 with a hidden reason. role="group", aria-busy while loading, full name in the bar name, CSS ellipsis. groupKeyBarProps maps GroupView. GroupKeyBar.test.ts (16), related tests, typecheck, Biome pass.
## 2026-11-22 - crypto 7.8
Slip.tsx: live locked and locked-no-key kinds. Lock_Mark "Locked · <group>" on locked and sealed sent slips, Open_Mark on open Heard slips when Tape passes groupHeld. No-key slip named "Locked message", no body text, full Figma text only with the action. key-offer System slip shows its reason line only. Marks use --print-meta, no phosphor or red. GallerySlip drops the locked kinds. Slip and Tape tests, typecheck, Biome pass.
## 2026-11-22 - crypto 7.7
KeySheets.tsx/.css: key-open, key-create, key-share, key-join, key-offer on the Sheet shell, strings from copy.group. Create checks bytes with groupNameFromText, one reason. Disabled buttons use aria-disabled plus aria-describedby. Offer focus starts on Ignore; Join waits for words. Escape and scrim take the secondary path. Sheet gains disabled, initialFocus, focusKey, scrimCloses, footer and pressButton. KeySheets.test.ts (31), scan, contrast, typecheck, Biome pass.
## 2026-11-22 - crypto 7.9
controller.ts: group service wired with keyStore (createKeyStore in main.tsx, null in tests). UiState.group, group-view event. Transmit reads the mode once, seals async, holds txBusy, prints send-failed on seal errors, Sent slip carries group. transmitState waits for the load. Group effects notify once per run, so bar and Share sheet close together. Close routing, offer sheet sync, quiet group slips, screech keeps the draft. src/ui tests, typecheck, Biome pass.
## 2026-11-22 - crypto 7.10
controller.ts: frame branch uses classifyFrame and an ordered receive queue. Opens start at arrival with the key active then, slips print in arrival order, a rejected open prints Locked_No_Key without blocking. ControllerDeps.open seam. Sealed frames and KEY_OFFERs get frame-heard and one haptic at arrival. onKeyOffer prints key-offer, key-offer-same or key-offer-bad. Locked slips hold wires; reducer marks them passed on. src/ui tests, slow relay chain, typecheck, Biome pass.
## 2026-11-22 - crypto 7.11
Screen.tsx and Device.tsx wired live: group key bar in every power state via groupKeyBarProps (Mode_Switch inside), five key Sheets with actions mapped to the controller, Transmit name from transmitName, mode-aware draftView meter, groupHeld on the Tape, Listen for key through listenForKey. The group key slot sizes to caption plus bar (76 or 140). SOS and quick keys stay unmounted. Screen, Device, scan tests, slots e2e, typecheck, Biome pass.
## 2026-11-22 - crypto 7.16
contrast.test.ts: GROUP_KEY_PAIRS holds all 15 rows of the design table, every background end, both modes, 4.5:1, pair named in each test title. Added pins that .sheet keeps --plate-hi and --plate, .sheet-body and .sheet-kicker keep --ink-2, and the group component CSS uses the Tokens each pair names. All pairs pass, no CSS changed. Biome passes.
## 2026-11-22 - crypto 7.12
controller.test.ts: nine group examples on the fake transport and fake key store. Create then reload, second Join tap (one slip, one save), join haptic differs from send and receive, Escape and scrim paths, screech disabled on Call and while sending, Transmit enabled when the load ends, no CONNECT hold with power off, late leave delete leaves LED and Status_Window unchanged. Covered 7.9/7.10 cases tagged. No controller.ts change. Tests, typecheck, Biome pass.

## 2026-11-22 - crypto 7.13
receive.prop.test.ts: Property 16 drives the real controller with a deferred `open` seam. Random arrivals (sealed single and multi-frame, open, KEY_OFFER, copies, echoes) and random completion or rejection order. Checks arrival-order slips, once-only printing, Locked_No_Key, at-most-one open per frame, one haptic per sealed arrival. 100 runs pass, no source change. Typecheck, Biome pass.
## 2026-11-22 - crypto 7.14
group-state.prop.test.ts: Property 19 drives the real controller (fake transport, fake key store, manual clock). Random moves with ok, failing and hung writes, held sends with refused moves, sealed and open arrivals, draft changes, reloads. Checks wire flag at the tap, refusals without writes, open in either position, revert with modeError, one write, limits 112/128. 100 runs pass, no source change. Properties 18 and 26 still pass. Typecheck, Biome pass.
## 2026-11-22 - crypto 7.15
group-storage.prop.test.ts: Property 17 drives the real controller and real Key_Store over an IndexedDB stub, with recording localStorage, sessionStorage, cookie, console and a throwing Cache API trap. Random create, join, leave, mode moves, reloads, sends, sealed and offer arrivals, failing writes and askPersist answers. Key encodings and check-word sets appear only in the three-field "active" record; askPersist once per saved create or join. 100 runs pass, no source change. Typecheck, Biome pass.
## 2026-11-22 - crypto 7.17
Checkpoint, UI and controller. Typecheck clean. `npm test`: 118 files, 1259 tests pass. `npm run test:props`: 48 files, 257 tests pass. Biome: 0 errors; the new `.silk-label` descending-specificity warning in device.css is gone (rule moved up, cascade unchanged), 7 older CSS warnings remain (Led.css, base.css). No test fixes needed. e2e/slots.spec.ts checked by inspection only.
## 2026-11-22 - crypto 9.1
group-channel.slow.test.ts: Property 25 through real ggwave and the rx pipeline. Per profile 6 runs of an encrypted TEXT frame (multi-byte text up to 112 bytes) or a KEY_OFFER. Delivered 6 of 6 in room, call and quiet. Run time 6 s for the file under `npm run test:slow`. `npm test` skips it. No source change. Typecheck, Biome pass.
## 2026-11-22 - crypto 8.1
Added 18 Gallery names (five key sheets, five bar states, four mode switches, check-words, locked-slip, locked-no-key-slip). `GalleryExtras` gains `group: GroupView` (load done, "Shelter B", abandon/ability/able/about) and `part`. Component-only names render through the new `GalleryPart` from `main.tsx`; sheets render in the device. Group fixtures live in `gallery-groups.ts` so `gallery.ts` keeps the storage guard. No store, send or newGroupKey call. Typecheck, Biome, src/ui tests pass.
## 2026-11-22 - crypto 9.2
e2e/group.spec.ts (preview, Chromium): power on, create "Shelter Nine", Share sheet with four check words, locked Sent slip with Lock_Mark, Mode_Switch Open and back, reload restores the group, leave through the confirm shows the open bar. Found a bug: LiveApp subscribed after first paint, so a start-up group load finishing in between was never rendered (bar stuck on loading). Fixed in live.tsx by re-rendering once after subscribe. Passes in 7.7 s.
## 2026-11-22 - crypto 9.3
e2e/group-join.spec.ts (preview, Chromium): a beforeAll builds a fake-mic WAV in test-results/ (not committed) holding two KEY_OFFER screeches of one group, 12 s apart, via buildKeyScreech and real ggwave. Offer sheet shows the name and check words (matching checkWords); Ignore keeps the open bar; the second screech reopens it; Join group shows the Locked bar and switch; reload keeps it. Replaying one wire is dropped as a duplicate, hence two message IDs. Passes in 25 s. No app change.
## 2026-11-22 - crypto 9.4
e2e/offline.spec.ts: second test, offline after one load: create a group, send a locked message, then decode the sent wire with decodeFrame and reopen it with openBody (encrypted, type TEXT, plaintext matches). Key bytes come from the IndexedDB record. Leave through the confirm. Every request stayed same-origin, none failed. The e2e hook gained `sent` (copies of wires passed to send, only under ?e2e=1). Passes in 9 s.

## 2026-11-22 - crypto 8.2
Added Gallery names group-screen-07 to 13 in src/ui/model/gallery.ts. 07 to 11 reuse the key-open, create, share, join and offer sheets over the device (scrim is the 45% `--scrim` token). 12 is the locked bar with a Locked slip and a sealed Sent slip; 13 is no group with a Locked no-key slip. No Figma calls, no store or send. Typecheck, Biome and src/ui tests pass (749). 8.3 updates the Gallery tests.
## 2026-11-22 - crypto 8.4
docs/figma-source-map.md: added a table of every Requirement 18.1 node with size, status and exact Gallery name (checked against gallery.ts). `270:375` is marked Gallery only. Bar heights 54, 54, 118, 118 and 66.05 are the design table values, not re-read from Figma; Design QA (10.1) confirms them. Deferred items now list only `270:389`, `270:421` and `256:2`. Docs only, no tests run.
## 2026-11-22 - crypto 8.3
Gallery tests updated. New gallery-render.test.ts renders the 24 new names with trapped localStorage, sessionStorage and indexedDB, a getRandomValues spy and recording actions. gallery.test.ts checks Valid_Group_Name, WORD_LIST words and unique names. gallery-only.test.ts pins GallerySlip to four kinds. Screen.test.ts skips part names. e2e/gallery.spec.ts gained rows and a PARTS table, and openGallery waits for `.gallery-part`. 54 e2e tests, 754 src/ui tests, typecheck pass.
## 2026-11-22 - crypto 10.1
Figma MCP had no tools, so 0 of 24 Gallery names were compared with Figma. Took Playwright shots of all 24 at 390 x 844 from the dev server (test-results/qa-shots/crypto-10-1), measured part sizes (bars and switches match the source map; Locked slips measure 91.4 and 187.0 against 173.3 and 221.0), stopped the server. Recorded exceptions and open items in docs/ui-design-qa.md. No fixes: no verified Figma values.
## 2026-11-22 - crypto 10.1 (Figma pass)
Figma MCP back: compared 24 of 24 Gallery names (some by node numbers only; no 2x, the tool returns natural size). Fixes: check-word chip radius and shadow, no glass strip behind sheet words, radial bar fill, Mode switch thumb -3px spread, Lock_Mark and Locked meta in print-hop, group screens 12 and 13 show the bar, tape order. Loading padlock verified (open, 0.4). Open items listed in docs/ui-design-qa.md. src/ui 754 tests, typecheck, Biome and 56 e2e pass.
## 2026-11-22 - crypto 12.1
Final run: typecheck, lint (7 CSS warnings, pre-existing), build, test (119 files, 1264 tests), test:props (48, 257), test:slow (11, 67, incl. group-channel.slow.test.ts) and test:e2e (82 passed, no native crash) all pass. Fixed a Property 17 flake in group-storage.prop.test.ts: the fake clock restarted at 1000 on reload, so slip ids repeated and the Set under-counted. The clock now keeps advancing; a final drain waits for askPersist.
## 2026-11-22 - crypto pre-commit review
README replay-limit bullet now says 256 (SEEN_MAX in src/protocol/relay.ts). Removed the PROVISIONAL note on `aadFor` (confirmed by crypto 17.3). Group key bar check words are one `Locked · WORD …` line, wrapping to two lines like Figma 270:375; the 8 px offset is fixed (name y 9.5, words y 24.5). The longest four words need three lines, nothing is clipped. Chips stay in the sheets. Deleted 14 stray root logs. Final: npm test 119 files, 1266 tests; test:e2e 85 passed, no native crash.
## 2026-11-22 - crypto copy review
Reworded six group strings in copy.ts: name too long, offer check line, join body, key-store-corrected, send-failed (now says the text is still in the box). Removed unused `sheet.openText1` and `offer.text`. Added `bar.groupNamed(name)` and used it in GroupKeyBar. Updated tests, e2e specs, crypto requirements and design, and ui-design-qa (Figma overrides). Typecheck, Biome (7 CSS warnings), npm test 119 files, 1268 tests, test:e2e 85 passed.

## 2026-11-23 quick-actions 1.1 location codec
Added src/protocol/location.ts (encodeLocation/decodeLocation, 7-byte body) and exports. Ran layering.test.ts (11 pass), tsc clean, Biome clean. Codec tests come in 1.3-1.8.

## 2026-11-23 quick-actions 1.2 geo
Added src/protocol/geo.ts (haversine distance, bearing, 8-point compass) and exports. Ran layering.test.ts (11 pass), Biome clean. Geo tests come in 1.3 and 1.9-1.12.

## 2026-11-23 quick-actions 1.3, 1.4, 1.9
Added location.test.ts and geo.test.ts (17 pass), location.prop.test.ts Property 1 (round trip, error bound, 3 tests pass), geo.prop.test.ts Property 6 (metric, antipode within 1 m of pi*R, 2 pass).

## 2026-11-23 quick-actions 1.5, 1.10
Added Property 2 (canonical form, decode range; location.prop 5 pass) and Property 7 (triangle inequality, 1e-3 m tolerance; geo.prop 3 pass).

## 2026-11-23 quick-actions 1.6, 1.11
Added Property 3 codec part (body length = 7 + note; location.prop 6 pass) and Property 8 (bearing range, compass oracle, totality; geo.prop 6 pass).

## 2026-11-23 quick-actions 1.7, 1.8, 1.12 and 1.10 fix
Added Properties 4, 5, 9. location.prop 11 pass, geo.prop 7 pass. Finding: Property 7 failed (seed -892549751) near antipodes because haversine is only ~0.06 m accurate there; tolerance raised from 1e-3 m to 0.1 m.

## 2026-11-23 quick-actions checkpoint 2
src/protocol: 376 tests pass, typecheck clean, lint clean after formatting two new test files.

## 2026-11-23 quick-actions 3.1, 3.3, 3.5
Added sos-hold.ts (Hold_Guard), staging.ts (reducer, sendBlock, positionAge), near.ts (formatters). Typecheck and Biome clean; no tests yet (3.2, 3.4, 3.6).

## 2026-11-23 quick-actions 3.8
Added well.ts (wellView for TEXT and staged messages). Typecheck and Biome clean; tests in 3.9.

## 2026-11-23 quick-actions 3.2, 3.4, 3.6, 3.7, 3.10
Added tests: sos-hold (12), staging (30), near (16 + 3 prop, Property 23). Added quick-send.ts (buildQuickWire). Finding: spec's accuracy-line rule 12.10 had no code, so showsAccuracyLine was added to near.ts for task 11.3 to use.

## 2026-11-23 quick-actions 3.9, 3.14
Added well.test.ts (6 pass) and sos-hold.prop.test.ts (Property 11, independent oracle, 500 runs, 2 pass). No bugs found.

## 2026-11-23 quick-actions 3.11, 3.12
Added quick-send.test.ts (11 pass) and staging.prop.test.ts with Property 3 builder part (2 pass, 150 runs each). Size table wire lengths 12/28/19/35 confirmed.

## 2026-11-23 quick-actions 3.13
Added Property 19 (SOS never sealed, 150 runs) to staging.prop.test.ts. Passes; no sealBody call for any SOS.

## 2026-11-23 quick-actions 3.15
Added Property 20 (location read window, 200 runs) to staging.prop.test.ts. Passes; staging.ts needed no fix.

## 2026-11-23 quick-actions checkpoint 4
src/ui/model and src/protocol: 768 tests pass in 74 files, typecheck clean. Biome fixed formatting in 5 new test files.

## 2026-11-23 quick-actions 3.9 fix, 5.1, 6.1, 7.1
well.test.ts no longer imports from components. Added quick-slip.ts (local QuickSlip type, 5.2 to reconcile), position-reader.ts (real and fake readers), copy.quick plus kicker renames. src/ui: 842 tests pass, typecheck clean. Retried after a network failure.

## 2026-11-23 quick-actions 5.2, 6.2
Extended Slip union (sos, safe, location) in tape.ts, relay-view and quick-slip; NearView now lives in tape.ts. Added position-reader.test.ts (27 pass). src/ui: 869 tests pass. Two timeouts under load on first full run, clean on rerun.

## 2026-11-23 quick-actions 5.3, 5.4
persist.ts strips place/near from stored slips and loads sos/safe/location; receive.ts routes quick frames via quickSlipFromBody. src/ui/model: 392 tests pass. Three old receive tests that treated types 1-3 as unreadable moved to type 5.

## 2026-11-23 quick-actions 5.5, 5.6, 7.2
Added quick-slip, persist, receive and tape tests (78 pass) and Property 10 slip kind mapping (design numbers it 10, not 12). reducer.ts and status.ts now carry staging, SOS guard, flash and cancelable state. src/ui/model: 436 tests pass, typecheck clean.

## 2026-11-23 quick-actions 5.7, 7.3
Added quick-state.test.ts and copy.test.ts (30 pass) and quick-receive.prop.test.ts (Property 15, 100 runs). Finding: sealed-path property was slow on a cold run (8 s), so its timeout was raised to 60 s.

## 2026-11-23 quick-actions checkpoint 8
src: 137 files, 1490 tests pass; typecheck clean; lint 0 errors, 7 old warnings.

## 2026-11-23 quick-actions 9.1
Controller now stages SAFE and LOCATION, runs one Position_Reader read per Location tap (30 s window), keeps own position in memory only, with stale and age timers. main.tsx wires the real reader. src/ui: 945 tests pass, typecheck clean. Controller tests come in 9.6.

## 2026-11-23 quick-actions 9.2
Controller quick send via buildQuickWire with the staging and age gate re-checked after the async build; sendSos added (never sealed, public until 9.3). Added notice keys quick-too-long and sos-not-sealable. src/ui: 945 tests pass, typecheck clean.

## 2026-11-23 quick-actions 9.3
SOS guard wired into controller (sosPointer, sosKey, sosCancel, sosConfirm); sendSos is private and only the guard's fire effect calls it. Timer uses wakeAt. src/ui: 945 tests pass. Open: Locked-mode sosOpen announcement has no FlashKey, left for 11.x.

## 2026-11-23 quick-actions 9.4
onSlip gives one cue per message (VIBRATE_SOS for opened or plain SOS, else VIBRATE_HEARD) and adds near to heard LOCATION slips from in-memory own position. Also removed an old double cue on opened sealed TEXT. src/ui: 945 tests pass, lint 0 errors.

## 2026-11-23 quick-actions 9.5, 9.6, 9.7
Added window.__dialtone.setFakePosition (gated by ?e2e=1 or dev), controller.quick.test.ts plus harness (38 pass), controller.sos.prop.test.ts (Property 12, 3 pass, about 47 s). No controller bugs found. Open gap: Locked-mode confirm-opened does not announce sosOpen; assigned to 11.2.

## 2026-11-23 quick-actions 9.8
Added controller.wire.prop.test.ts (Property 13, 60 runs each, about 22 s, 2 pass): SAFE and LOCATION wire shape Open and Locked, real AES-GCM, position within 1.4 m.

## 2026-11-23 quick-actions 9.9
Added controller.soswire.prop.test.ts (Property 14, 50 runs, 6.7 s, pass): SOS wire is type 3, plain, ttl 7, 12 + Note bytes, no group or place on the slip.

## 2026-11-23 quick-actions 9.10
Added controller.staging.prop.test.ts (Property 16, 50 runs, pass) against an independent model, including a final Transmit step (sends once when sendable, nothing when reading, no position, stale or off). No source bugs.

## 2026-11-23 quick-actions 9.11
Added controller.geo.prop.test.ts (Property 17, 3 pass, 7-12 s): getCurrentPosition only inside an accepted Location tap, fixed options, never watchPosition or clearWatch. Harness gained readerFactory and fakeGeolocation. No source bugs.

## 2026-11-23 quick-actions 9.12
Added controller.storage.prop.test.ts (Property 18, 2 pass, 8.5 s): no own coordinates in any stored value at any precision or encoding, sent LOCATION slips stored without place or near, reload tape clean. No source bugs.

## 2026-11-23 quick-actions 9.13
Added controller.agegate.prop.test.ts (Property 21, 2 pass, about 26 s): Transmit sends only below STALE_MS with no read running; otherwise nothing goes out, position-old or still-finding shows, staging kept, Transmit key soft state matches the gate.

## 2026-11-23 quick-actions 9.14
Added controller.stale.prop.test.ts (Property 22, 60 runs, pass) with a lateReader harness helper. No stale, late, cancelled or superseded fix ever goes out. Note: controller has no own 30 s read timer; relies on the reader's timeout.

## 2026-11-23 quick-actions checkpoint 10 fixes
Full run found two test defects, no product bugs. Property 22: a late fix settles a read once, test model now tracks that (seed -1966838624). Property 18: needle '10' matched inside tape JSON (seed 460111671); needles under 5 chars dropped and a leak sanity test added. Full src: 1543 of 1544 passed before fixes.

## 2026-11-23 quick-actions checkpoint 10
src: 146 files, 1545 tests pass in 55 s; typecheck clean; lint 0 errors.

## 2026-11-24 quick-actions 11.1, 11.2
Updated QuickKeys and SosButton, added SosConfirm, updated MessageWell, StatusWindow, TransmitKey. Closed the Locked-mode sosOpen announcement gap with a new flash key sos-confirm-open-locked routed through the status aria-live region. src/ui: 1000 tests pass, typecheck clean. 11.3 must not pass onCancel to QuickKeys (StatusWindow has the Cancel). Follow-up: the unused onCancel prop and its Cancel key were removed from QuickKeys.

## 2026-11-24 quick-actions 11.3
Slip, SosSlip (new SosSentSlip), Screen, Device and live wired to the quick actions; added sosWhileLocked to Sent slips (persisted). Typecheck clean. First vitest run 999/1000, second showed load timeouts in receive.prop and group-storage.prop that pass alone. Meta line still shows hard-coded room or call words for live quick slips (pre-existing).

## 2026-11-24 quick-actions 11.4
Added quick-components.test.ts (45), quick-styles.scan.test.ts (20) and a quick-actions block in scan.test.ts. Finding: the scan caught src/audio/quick-actions.slow.test.ts importing from src/ui (layering rule); 12.1 being reworked.

## 2026-11-24 quick-actions 12.1
Added src/audio/quick-actions.slow.test.ts (15 cases: 3 profiles x SOS, SAFE Open and Locked, LOCATION Open and Locked), real ggwave at 48 kHz, wires built from src/protocol only. Requires at least 1 of 4 runs delivered per case; all 15 pass. TTL constants copied locally, so they will not follow a change in the UI model.

## 2026-11-24 quick-actions 12.2, 13.1-13.4
Added e2e/quick-actions.spec.ts (15 pass, Chromium, preview build). It caught a real bug: every location-* notice printed the 'Cannot show this' slip because noticeCopy in Slip.tsx lacked the keys; fixed. Not covered: heard quick slips and cues in e2e (fake mic loops one recording). Amended ui-shell, crypto, relay specs and design-system steering.

## 2026-11-24 quick-actions 13.5, 13.6
Amended figma-source-map.md, ui-design-qa.md (quick-actions QA section; visual match marked Not compared, real-phone checks listed as manual) and README.md (Quick actions section, no delivery claims).

## 2026-11-24 quick-actions final checkpoint 14
typecheck clean, lint 0 errors, vitest 148 files and 1620 tests, test:props 305, test:slow 82 (218 s), build ok, e2e 100 pass. Fixes: QuickKeys sr-only span margin broke the fluid layout at 360-430 px; slots and gallery e2e assertions updated for the mounted quick keys and SOS slots (ui-shell amendment). No new network calls, no watchPosition in dist.

## 2026-11-24 pre-commit fixes 2 and 3
Removed the unused onCancel and second Cancel key from QuickKeys. Moved SEND_TTL and SOS_TTL into src/protocol/budget.ts (ui re-exports); the slow test imports them, no scan exception. Finding: heard TEXT slips carry no channel, so fix 1 changed to dropping the hard-coded word on heard quick slips.

## 2026-11-24 pre-commit verification
Heard quick slips no longer print a channel word (option A). test: 148 files, 1622 pass. test:slow: 12 files, 82 pass. test:e2e: 100 pass. typecheck 0 errors, lint 0 errors. Not committed.

## 2026-11-24 ui-design-qa channel deviation
Recorded in docs/ui-design-qa.md that heard SOS, SAFE and LOCATION slips show no channel word on purpose (RX_LISTEN_SCOPE is all), overriding Figma 256:240 (Heard Location, 'call') and 256:273 (Heard I'm safe, 'room'). Docs only, no tests run. No Figma node shows a channel word on a heard SOS slip.
