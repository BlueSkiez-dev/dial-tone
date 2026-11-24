# UI design QA (ui-shell task 7.1)

Method: Figma screenshots from the MCP `get_screenshot` (file `VDyiOLNBAavxsBHP15j1Sj`), and Playwright screenshots of `?state=<name>` at 390 px width from `npm run dev`. Compared by eye. No pixel diff. The second pass also read node properties with `get_design_context` for the nodes listed below. Sizes that say "measured" come from screenshots; sizes that say "node" come from Figma properties.

## What was and was not compared

**Compared side by side (viewed and judged):** all 16 States (01 to 16) and the New screens 01 to 06, 15, 16, 17. The earlier pass covered 03, 06, 08, 09, 10, 11, New 01, 02, 15. The second pass (this one) viewed Figma and app screenshots for 01, 02, 04, 05, 07, 12, 13, 14, 15, 16, New 03, 04, 05, 06, 16, 17.

**Node properties read (get_design_context):** Sheet Microphone 270:155 (title 26 px, kicker 11 px, button size), Slip Update ready 270:462, Slip Relayed 213:459, Slip I'm safe 270:589. Sizes in the app were measured in the browser (getBoundingClientRect) for the Sheets, the SOS button, quick keys, group key bar, Transmit key, and the two slips.

**Not compared:** the Onboarding 1 and 2 node properties (only screenshots), animation (self-test sweep, warm-up, slip printing, ghost text), real-device rendering, and pixel differences (no pixel diff was run). State 02 and 04 to 06 frames in Figma are single frames of an animation; the app screenshots are taken 1.5 s after load, so LED sweep and warm-up cannot be matched frame by frame. The Slip variants Locked, Locked no key and Location were not compared (no gallery state, not printed by the live app). Sheet variants Key open to Key offer, Group key bar Locked, Check words and Group code card are deferred to the crypto spec.
## Rows

| State | Figma | Result | Fix or reason left |
|---|---|---|---|
| 01 Off `271:2` | `off` | Differences: readout hint was "Power is off.", Figma "Flip the power switch to start" (fixed); scope axis showed five ticks (6, 4, 2, 0, top label hidden), Figma shows three: "8k", "4k", "Hz" (fixed, see Scope below); Figma scope has a "STANDBY" tag top right, app has none; Figma frame shows the full content (group key bar, quick keys, SOS, long empty-tape text) dimmed, app keeps the slots empty. | Hint and axis fixed. **Resolved (decision 6):** STANDBY tag added on the scope while off (top 8, right 8, Barlow Condensed SemiBold 11, `--scope-band`, as node `271:98`). Slots and tape text as in State 03. |
| 02 Self-test `272:2` | `selftest` | Differences: hint "Self-test." vs Figma "Self-test…" (fixed). The app screenshot catches the warm-up mid-animation (scope bright green, OH amber mid sweep); Figma shows the end of the warm-up (dark scope with one green line, MR AA RD SD green, CD amber, OH off). | Hint fixed. Animation frames not comparable by screenshot; not checked. |
| 03 Ready `273:2` | `ready` | Differences: no CHANNEL and MESSAGE captions (fixed); no printer slit above the tape (fixed); status hint is longer than Figma's "Ready. Listening for messages."; scope caption read "ROOM BAND" instead of "ROOM · 1.9-6.4 KHZ" (fixed); empty tape text is "No paper yet", Figma has a longer sentence; Figma shows the group key bar, quick keys and SOS, the live-app slots stay empty by design; Figma puts the count "41 / 128 B" in the Message caption row as well as next to the meter, the app has it only next to the meter; the Figma fixture shows airtime "~2.2 s", the gallery has no transport so it shows "— s". | Fixed what is listed as fixed. Hint kept: it says the app listens only while open (tech.md rule). **Resolved (decision 3):** empty tape text is now Figma's sentence (node `271:230`): "No paper yet. Messages you send and hear print here, and anything you hear can be passed on to the next phone." Updated in `copy.ts`, `Slip.test.ts`, `e2e/gallery.spec.ts`. Slots kept empty: ui-shell design. |
| 04 Sending `274:2` | `sending` | Differences: Figma lights MR, **AA**, SD, the app lights MR, SD; Figma shows the channel switch at full strength, the app dims it while sending (it is disabled, e2e tests rely on it); Figma shows "Sending · 2.2 s" in the readout, the app shows "ATDT · 4.3 s" plus a longer hint that wraps to two lines (gallery fixture airtime and hint text); Figma shows a live spectrogram and a Sent slip, the gallery has no transport and no slip; Figma Transmit label "Sending" with the strip about 40% full, the app strip is about 10% full (fixture time). | **Resolved (decision 1):** AA is lit while sending (MR, AA, SD). Rest left: fixture content, not a layout difference. |
| 05 Hearing `275:2` | `hearing` | Differences: Figma lights MR, **AA**, CD, the app lights MR, CD; hint "Hearing a signal…" with an ellipsis (fixed); Figma shows spectrogram activity and a Sent slip, the gallery shows neither. | **Resolved (decision 1):** AA lit (MR, AA, CD). Hint fixed. |
| 06 Received `276:2` | `received` | Differences: Figma lights MR, **AA** and RD, the app lights MR and RD; Figma shows decoded text resolving on the scope, the gallery scope is static; readout hint "Message received" has no full stop in Figma; Figma tape slips overlapped the latch row in the app (fixed with the printer slit and a gap). | **Resolved (decision 1):** AA lit (MR, AA, RD); requirement 8.3, design, status table and e2e rows updated. Ghost text left: not part of the gallery fixture. |
| 07 SOS held `277:2` | `sos-held` | Differences: Transmit sat at the top of the Actions row, Figma centres it on the 95 px SOS slot (fixed, `.part-transmit`); quick key labels were 14 px, Figma 12 px (fixed, `QuickKeys.css`); the readout while holding says `ATDT` and "Keep holding to send SOS…" in Figma, the app shows the normal `OK` row; red ring fills about 60% in both (looked equal). Measured: SOS 78 x 95, cap 78, key bar 304 x 54, quick keys 98.6 and 104.9 x 40 (Figma 98 and 104 x 40), Transmit 210 x 72, Actions row 101. All equal to the node sizes. | **Resolved for the gallery (decision 5):** the `sos-held` fixture shows `ATDT` with "Keep holding to send SOS…" and MR, AA lit (Figma LEDs). Only the gallery does this (`Screen.tsx`, `sosRing > 0`); the live readout comes with the SOS spec. |
| 08 SOS received `278:2` | `sos-received` | Differences: SOS cap had no "SOS" text and the label read "SOS" (Figma: "SOS" in the cap, "HOLD 2 S" below) (fixed); quick keys stretched to half width each, Figma hugs the content (about 98 and 104 wide) (fixed); the gallery prints the SOS slip above the Tape, not inside it, so "No paper yet" shows under it; the slip's body text and the "Pass it on" button are missing in the gallery fixture; group key bar looks the right size but the caption "GROUP KEY" is missing. | Slip placement and missing text left: the fixture is a gallery stand-in and the e2e test expects 0 slips on the Tape. GROUP KEY caption left: it belongs to the deferred crypto spec. |
| 09 Call `279:2` | `call` | Scope window was 0 to 4 kHz with axis 3,2,1,0. Figma State 09 axis reads 8k, 4k, Hz, so the window is 0 to 8 kHz. Caption now "CALL · 1.1-2.6 KHZ". | Fixed: `scope-map.ts` call window 0 to 8000. This closes the earlier unverified Call window item. |
| 10 Quiet `280:2` | `quiet` | Window 12 to 20 kHz matches Figma (axis 20k, 16k, Hz). Caption and notice say 15-19.4 kHz, Figma says 15-19.5 kHz. Notice text matches. | Kept 19.4: the measured band (`PROFILES.quiet.carrierBandHz` is 15000 to 19400). Design open question 5. |
| 11 Too long `281:2` | `too-long` | 24 of 24 segments lit, amber, label "Too long", bold count, Transmit disabled, no red. Figma header reads "158 / 128 B" so the limit label says 128 in both. Differences: Figma status readout says "Message is too long to send. Shorten it."; the app readout shows the normal Ready hint. | **Resolved (decision 2):** the `OK` row shows "Message is too long to send. Shorten it." while the draft is over the limit (hint key `too-long`). |
| 12 Mic off `282:2` | `mic-off` | Differences: Figma readout is `OK` with "Ready to send. Microphone is off, so you can't hear messages."; the app shows `NO CARRIER` with "No microphone. You can still send."; latch "No mic" and AA dark match. | **Resolved (decision 4):** no microphone reads `OK` with Figma's hint; the e2e rows (also `mic-denied`, `mic-reset`), requirement 8.3, design and tests follow. |
| 13 Not listening `283:2` | `not-listening` | Matches (MR only, `NO CARRIER`, latch "Listen"). Hint was "Not listening. Press Listen.", Figma "Not listening. Press Listen to hear messages." (fixed). | Fixed. |
| 14 Tape expanded `284:2` | `tape-expanded` | Structure matches: five slips 280 wide with torn edges, "Show less" key at the bottom. Differences: Figma "Show less" has a small caret; the gallery slips are placeholders ("Message 1" to "Message 5", all Heard) where Figma shows Sent, Heard, hop 2, SOS with Pass it on buttons. | **Resolved (decision 6):** caret added as an `aria-hidden` SVG chevron (12 px, gap 8) after "Show less"; the button name is unchanged. Fixture text left: gallery stand-in. |
| 15 Legend `285:2` | `legend` | Matches in structure: two columns, MR CD RD left and AA OH SD right, same meanings. Differences: the divider above the legend is dotted in the app and a plain hairline in Figma; the readout hint is longer in the app. | Left: hairline style is a 1 px detail, not changed. |
| 16 Beige `286:2` | `beige` | Palette matches (tan faceplate, cream keys, dark glass). The Figma frame shows a received message with three slips and "See 1 more", the app fixture is the empty ready screen. Layout is identical to Ghost (checked by the e2e beige test). | Fixture content left. |
| New 01 Onboarding 1 `242:2` | `onboarding-1` | Differences: art panel sat under the body, Figma puts it between the title and the body (fixed); title was 18 px, Figma about 22 px with wider tracking, so it wraps like Figma (fixed); button labels were Plex Sans mixed case, Figma is condensed caps (fixed); Figma art is two phone outlines with a wave and labels YOU and ANY PHONE, the app has text only; Figma's last line "No internet, no accounts, no servers." is bold and body size, the app has it as small grey fine print; Figma shows three page dots under the buttons, the app has none; Figma screws are larger and drawn with a slot. | **Resolved (decision 8):** the glass panel now holds the two phones and the wave (`public/art/sheet-onboarding-1.svg`, from nodes `270:18` and `270:22`), with YOU and ANY PHONE as text placed as in Figma; the last line is SemiBold ink at body size (`.sheet-strong`); three page dots under the buttons (lit green lamp on step 1). Sheet height 483.6 against 484. Screws: now 13 px, rotated and slotted (task 9.2, nodes `270:3` and `270:6`). |
| New 02 Onboarding 2 `244:2` | `onboarding-2` | Same sheet differences as 01 (art order, title, buttons fixed; microphone drawing, page dots left). | **Resolved (decision 8):** microphone drawing and the green AA lamp (`public/art/sheet-onboarding-2.svg`, nodes `270:58`, `270:61`), AA and "SCREEN ON = LISTENING" as text, page dots (step 2). The last line "Your phone asks for permission..." is body size (15 px), not the small note (node `270:68`). Sheet height 478.8 against 479. Screws now 13 px, rotated and slotted (task 9.2). |
| New 03 Onboarding 3 `245:2` | `onboarding-3` | Differences: the two install steps ("Open the browser menu (the three dots)", "Choose Install app or Add to Home screen") were missing (fixed, reuses the Install sheet copy); kicker was 14 px bold, Figma says 11 px SemiBold tracking 2.2 (fixed; the kicker sits inside the content container `270:136`, which is neither the kicker text node nor a screw); title was 22 px, node `270:139` says 26 px / 27.3, tracking 2.08 (fixed; Mic reset now wraps to two lines like Figma); button gap 12 and height 48, node says gap 10 and 52 (fixed). Page dots now drawn (step 3). Sheet height was 415 px, Figma 471 px. | **Resolved (decision 8):** page dots; spacing now follows the node tree (content starts 33 px down, 10 px between blocks, 16 px after the art slot, 18 px before the buttons, 24 px at the bottom, list items 10 px apart). Height 471.1 against 471. Screws now 13 px, rotated and slotted (task 9.2). |
| New 04 First power-on `246:2` | `first-power` | Difference: Figma prints the dark "Dial Tone · Listening while open" system slip on the Tape. The gallery fixture has an empty tape ("No paper yet"). The slip itself exists and prints in the live app (reducer, first power-on). The system slip paper in Figma is plain grey (the Slip description says "striped paper", but the nodes carry no stripe layer), the app used the light paper. | **Resolved (decision 7):** `first-power` prints the "Listening while open" system slip on the Tape, on the grey system paper (Decision 7 as updated: grey paper plus grain, no stripe, ink 4.51:1; see Update ready). `beige` carries the same slip so the beige test still compares like with like. The e2e table has 1 slip for both, and `gallery.test.ts` checks the two Tapes are equal. |
| New 05 Mic denied `247:2` | `mic-denied` | Differences: the app adds the line "The browser blocked the microphone." above the body (written by the implementer, Figma has none); sheet is 382 px high, node says 361. Kicker, title and button sizes fixed as above. Figma shows the readout `OK` behind the sheet (see State 12). | Extra line left: it tells the user the cause (requirement text). Kept. |
| New 06 Mic reset `248:2` | `mic-reset` | Differences: title was "Microphone is off", Figma "Microphone access was reset" (fixed); body was two paragraphs, Figma has one: "Your phone forgot the permission. iPhones do this after a while. Allow it again to keep hearing messages." (fixed in `SheetContent.tsx` and `sheet-copy.ts`; `Sheet.test.ts` assertion updated to the new text). After the fix the screenshot matches Figma in title wrap, body and button positions. Sheet is 399 px high, the Figma screenshot shows about 411 px. | Fixed. 12 px height gap not traced. |
| New 15 Install sheet `257:2` | `install-sheet` | After fixes it matches Figma in order and spacing: title, app icon on the plate without a glass panel, body, list. Differences: the app adds an "iPhone: tap Share..." line that Figma's frame does not show; Figma's two list items are spaced further apart; screws. | Icon panel and order fixed. iPhone line kept (iOS needs it; requirement text). |
| New 16 Install notice `258:2` | `install-notice` | Difference: the Notice sat above the Tape header and crowded it, Figma puts it below the Tape, after the empty-tape text (fixed in `Screen.tsx`, 16 px gap in `Notice.css`). Plate, amber LED, text and INSTALL key look the same. | Fixed. |
| New 17 Update ready `259:2` | `update-ready` | Differences: Figma paper is the dark striped system paper, the app uses the light paper; Figma shows the Sent slip under it, the gallery has only the update slip. Text, meta line, Later and Restart now buttons match (node `270:462`: 280 wide, buttons 7 px radius, 12.5 px labels). Task 9.9: the buttons are now filled and raised instead of Figma's outlines, an approved exception (requirement 21.32, see "Visual refinement pass"). | **Resolved (decision 7, updated in task 9.4):** system slips (first power-on, Update ready, and the notice keys unsupported, mic-again, listening-open) use CSS-only grey paper: `--paper-system` `#7c7d7f` plus the paper grain, and nothing else. The stripe first added by Decision 7 is removed (`--paper-system-stripe` deleted), because the Figma file has no stripe layer: the paper vectors `261:9` and `246:231` have only the grain tile as a fill and Figma draws the empty base as `#7c7d7f`. The ink is `--print-system` `#121314`: 4.51:1 on the paper (the old `--print` `#1d1e21` gave 4.05:1), in Ghost and in Beige 96 (Beige overrides neither Token). Slip height 179 against 178.4. |

## Component sizes (node properties against the app)

| Component | Figma node | App | Result |
|---|---|---|---|
| Slip Relayed `213:459` | 280 x 169.3, meta block 39.3, Pass it on row 43.5 | 280 x 172.3, meta block was 42.3 (the empty line-break element added a 3 px row gap) | Fixed with `margin-top: -3px` on `.slip-meta-break`. Not re-measured after the fix. |
| Slip I'm safe `270:589` | 280 x 158.9, stamp 96 x 20, no padding above the text | 280 x 165.9, stamp 94.8 x 18, text had 9 px padding above | Fixed: stamp padding and text padding in `Slip.css`. Not re-measured after the fix; the sums match 158.9 on paper. Stamp width stays 94.8 (text width differs by about 1 px). |
| Sheet `270:345` Microphone | 390 x 361 | denied 372.8, reset 390.1 | Still taller. Figma ends the body with an empty 11 px paragraph plus 10 px padding that is not copied (it would add 21 px of blank space), and the app adds the cause line on "denied". Left. |
| Sheet Onboarding 1, 2, 3, Install | 484, 479, 471, 421 | 483.6, 478.8, 471.1, 453.3 | Onboarding 1 to 3 match. Install is 32 px taller: the iPhone line the app adds (22.5 px plus 10 px gap). With that line removed it is 420.8. Onboarding 3 and Install now hold the app icon in the 132 px slot on the plate (no glass), as Figma 270:316. |
| SOS `213:377` | 78 x 95 | 78 x 95, cap 78 | Matches. |
| Quick keys `270:389` | 304 x 40 | 304 x 40, keys 98.6 and 104.9 wide | Matches (font size fixed to 12 px). |
| Group key bar `270:376` Open | 304 x 54 in a 76 px slot | 304 x 54 in 76 | Matches. The "GROUP KEY" caption row is still missing (crypto spec). |
| Transmit key `213:343` | 210 x 72 | 210 x 72 | Matches. |
| Scope axis | "8k", "4k", "Hz" (Quiet: "20k", "16k", "Hz") | five ticks, top label clipped | Fixed: three labels, the top label is now inside the glass. |

## Measured segment counts (gallery, `?state=`)

| State | Lit segments | Colour |
|---|---|---|
| 03 ready (41 of 128 B) | 8 | `--meter-ok` (the Figma frame also shows 8 green) |
| 04 sending (same draft) | 8 | `--meter-ok` |
| 11 too-long (158 of 128 B in Figma, 140 in the gallery draft) | 24 | `--amber` |

Segment counts came from `.byte-meter-segment` elements that are not `data-color="off"`; the e2e gallery test asserts the same values (8 and 24) and passes. The glow and bold ink I checked by eye, not by computed style.

## Fixes applied in `src/ui`

- `Device.tsx`, `device.css`, `copy.ts`: CHANNEL and MESSAGE silkscreen captions.
- `Tape.tsx`, `Tape.css`: printer slit above the slips and the empty text.
- `SosButton.tsx`, `SosButton.css`: "SOS" in the cap, label "Hold 2 s".
- `QuickKeys.css`: keys hug their content.
- `scope-map.ts`: Call window 0 to 8 kHz. `Screen.tsx`: scope caption "NAME · lo-hi kHz" from the measured band.
- `Sheet.tsx`, `Sheet.css`, `SheetContent.tsx`: art above body, plain icon art, condensed caps buttons.
- Decisions 7 and 8: `tokens.css` (`--paper-system`, `--paper-system-stripe` (removed in task 9.4), `--dot-off`, `--shadow-glass-ring`, `--glass-gloss`; the new rgba values live here, so the per-file rgba pins in `scan.test.ts` are unchanged); `Slip.css` (system paper); `model/gallery.ts`, `gallery.test.ts`, `e2e/gallery.spec.ts`, `e2e/reachability.spec.ts` (first-power and beige carry the system slip); `Sheet.tsx`, `Sheet.css`, `SheetContent.tsx` (art before body in the DOM, page dots, glass panel with ring and gloss, Figma spacing, `.sheet-strong`, top corners 30 px); new `public/art/sheet-onboarding-1.svg` and `sheet-onboarding-2.svg` (both in the service worker precache, checked in `dist/sw.js`).
- Second pass: `Scope.tsx`, `scope.css` (three axis labels, top label visible); `copy.ts` (hints for off, selftest, carrier, latch-off); `Sheet.css` (kicker 11 px, title 26 px, button height 52 and gap 10); `SheetContent.tsx`, `sheet-copy.ts` (install steps on Onboarding 3, own title and body for Mic reset); `Sheet.test.ts` (reset assertion follows the new text); `Screen.tsx`, `Notice.css` (notice below the Tape); `device.css` (Transmit centred on the SOS slot); `QuickKeys.css` (12 px labels); `Slip.css` (Relayed meta height, I'm safe stamp and text spacing).

## Strings written by the implementer (not from Figma), for review

- Slot names: "Group key (reserved)", "Quick messages (reserved)", "SOS (reserved)"; "Circuit board"; tape label "Tape"; "Show less".
- Status hints: "Power is off.", "Self-test.", "Cannot send. Power off and on again.", "Could not send. Try again.", "Sending. Keep this phone near.", "Message received.", "Hearing a signal.", "Ready. Listens only while the app is open and the screen is on.", "Listening, but this phone may filter the sound. Signals can be missed.", "Listening stopped. Screen is off.", "Not listening. Press Listen.", "No microphone. You can still send."
- Status lights label: "Status lights. Tap for the light legend."; Rocker label "Power".
- Notices: "Cannot show this" and its text; "Microphone" / "The microphone stopped again. Sending still works."
- Scope caption format "Room · 1.9-6.4 kHz" is built from the profile, not copied (Figma's text matches for Room and Call).
- Sheet and channel strings in `sheet-copy.ts` and `channel-copy.ts` were not re-audited in this pass.

## Open items for the user

1. ~~AA LED~~ Resolved: lit whenever listening is active, in every powered-on row.
2. ~~Too-long hint~~ Resolved.
3. ~~Empty tape text~~ Resolved (Figma sentence).
4. ~~Sheet artwork, page dots, bold last line of Onboarding 1~~ Resolved (decision 8). Screws are now 13 px, rotated and slotted (task 9.2).
5. ~~Mic off readout~~ Resolved: `OK` with the Figma hint.
6. ~~SOS held readout~~ Resolved in the gallery only. The live SOS readout waits for the SOS spec.
7. ~~STANDBY tag and Show less caret~~ Resolved.
8. ~~System slip paper~~ Resolved (decision 7): grey CSS paper on every system slip, `first-power` and `beige` print the slip. The stripe was removed in task 9.4 and the ink `--print-system` is `#121314` (4.51:1 on `#7c7d7f`, was 4.05:1 with `--print` `#1d1e21`). The Install notice is a caution plate (New 16), not a slip, so it keeps its plate; there is no Install key among the notice slips.
9. Not compared: animation frames (self-test, warm-up, printing), Slip Locked, Locked no key and Location, real-device rendering, pixel differences. The Relayed and I'm safe heights were fixed from node numbers but not re-measured in the browser.

## Main screen against Figma_Main (task 9.5, requirements 21.16 to 21.19)

Method: Figma `get_screenshot` of `0:1` (the Main page; its one frame is `182:2`, 390 x 1671, a received-message state), `271:2` (State 01 Off) and `273:2` (State 03 Ready). Figma_Main holds one state only, so the off and on-with-draft states are paired with the matching State frames. Playwright (Chromium, 390 x 844, `npm run dev`, real controls: Skip onboarding, rocker, self-test wait, typing in the Message well) saved `app-off.png`, `app-on.png` and `app-draft.png` next to the Figma PNGs in `test-results/qa-shots` (git-ignored, not committed; `npm run test:e2e` wipes that folder). Compared by eye, no pixel diff. The dev build shows a "Fake transport (dev only)" badge that is not part of the design.

| State | Figma node | Differences found | Fix or reason left |
|---|---|---|---|
| Off | `271:2` (and `182:2` for header, status window and chassis) | Corner screws, POWER label, rail, dimple and bottom grille match in position. The rail and dimple did not match in look: they sat under the shell blur and did not show (found and fixed in task 9.9, see below). The rocker has an amber ring in the app (the first-use rocker hint after onboarding), Figma has none. Figma draws the Room band lines on the dark scope while off; the app now draws them too (task 9.6, requirement 21.20). The title deboss is the Prototype_Reference two-line shadow, an approved exception (requirement 21.6), not a difference. Figma shows the dimmed full content (group key bar, quick keys, SOS); the app collapses the reserved slots (requirement 21.1). The circuit board shows less around the shell than the Figma raster `182:5`. | Rocker ring kept: it tells a new user to tap it. Band lines while off: fixed in task 9.6 (`--scope-band`, faint static and STANDBY kept); 60% `--amber`, 1.5 px since task 9.10, the values of the Figma "Band lines" layer `308:2` (checked in task 9.11). Collapsed slots: by requirement. Board: known difference left unchanged (requirement 21.23).|
| On (after the self-test) | `273:2` (`182:2` for status window and scope) | OK row and MR, AA lit match. The band line is amber and solid in `--scope-band` (60% `--amber`, 1.5 px since task 9.10, as the Figma "Band lines" layer `308:8`), caption "ROOM · 1.9-6.4 KHZ" as in Figma; the app scope has a darker left gutter behind the axis labels where Figma has none. Figma ends with an empty Tape; the live app prints the "Dial Tone · Listening while open" system slip on first power-on (grey paper, no stripe). The hint is longer than Figma's. The group key bar, quick keys and SOS are collapsed in the app. | System slip: first-power flow. Hint kept (State 03 row above). Gutter: open item 3. |
| On with a draft | `273:2` and `182:2` (Message well, Transmit key) | Figma puts "41 / 128 B" in the MESSAGE caption row and the meter and airtime row inside the well. The app had the count next to the meter. Figma_Main has no divider line between text and meter, and the app draws none (checked in the browser: no border, rule or separator in the well). Transmit is full width in the app (SOS slot collapsed), 210 wide in Figma. The textarea shows a dark focus ring. The QA draft differs from Figma's ("39 / 128 B", about 5.1 s). | Count moved to the caption row in task 9.6 (requirement 21.21), the meter row now matches 213:258. The well sat 8 px too high (top 22 px in the Message block, Figma `273:155` at 30); fixed in task 9.8, the well now starts 8 px below the caption row `273:150`. Full-width Transmit: requirement 21.2. Focus ring is the focus cue, kept. |

No difference under requirement 21 needed a change in `src/ui` in this pass: tasks 9.1 to 9.4 had already built the chassis details, the scope band, the warm-up and the system slip.

### Known items carried from earlier tasks

- Grille ticks, the side rail and the bottom grille are not Figma nodes. Figma_Main draws the rail and grille in the raster board `182:5`, and the ticks do not appear at all. Their values were read from the Prototype_Reference and the rail and grille were checked on the Figma screenshot. Task 9.9 re-measured the rail on the `182:5` screenshot (within 1 px) and moved it above the shell blur so it shows.
- `270:136` is not a screw. It is the content container (it holds the kicker) of the Onboarding 3 and Microphone sheets. The real Sheet screws are `270:3` and `270:6` (Onboarding 1), `270:43` and `270:46`, `270:81` and `270:84`, `270:129` and `270:132`, `270:304` and `270:307`. The New 03 row now says so.
- Figma's own system slip ink fails 4.5:1 on its paper, so the Token `--print-system` (`#121314`, 4.51:1) was added instead of using Figma's value.
- `--scope-band` was `#6a4c0e`, and `--scope-band-caption` (`#6b8d77`) was added for the caption text. The band line is drawn solid. Task 9.9 re-sampled it on Figma MCP screenshots (not a PNG export) and kept it with a 1 px `--scope-band-weight` (past values). Task 9.10 changed both to `--amber` at 60% opacity, 1.5 px, and task 9.11 confirmed that every Figma "Band lines" layer now has these values (see "Band lines follow Figma (task 9.11)" below). The caption Token is unchanged.

### Screw and stripe notes (updated)

Sheet screws are 13 px, rotated and slotted, and the chassis corner screws match their Figma boxes (task 9.2). Earlier "10 px screws" notes are replaced above. The Decision 7 stripe is gone (New 04 and New 17 rows).

### Prototype_Reference: values read, nothing copied

`../dial-tone/prototype/index.html` was used only to read CSS values. Figma wins wherever it has a value.

| Value | Prototype location | Received by |
|---|---|---|
| Side rail slot `rr(W-12, H*0.34, 7, 78, 3.5)`, dimple `arc(W-8.5, H*0.3, 3.6)`, stroke 1.3 px, `rgba(46,48,52,.32)` | `drawPCB`, lines 517 to 520 | `.chassis-rail-slot`, `.chassis-rail-dimple`, `--board-ink-rail` |
| Bottom grille: 18 slots 5 x 8, 9 px apart, x = W/2 - 80 + 9i, y = H - 12, `rgba(46,48,52,.2)` | `drawPCB`, line 513 | `.chassis-bottom-grille`, `--board-ink-pin` |
| Grille ticks: strip 26 x 5, top 7, gradient `rgba(0,0,0,.22) 0 1px, rgba(255,255,255,.9) 1px 2px, transparent 2px 4px` | `.thumb::before`, line 154 | `GrilleTicks`, `--grille-dark`, `--grille-light` |
| Sheet screw offset, 12 px from each side | `.sheet .screw` | `.sheet-screw` position in `Sheet.css` |

### Open items (requirement 21.19)

1. Channel key grille ticks: not Figma nodes. The Prototype_Reference is their source, an approved exception (requirement 21.7). Not an open item.
2. Raster board `182:5` crop: known difference, intentionally left unchanged (requirement 21.23). Not an open item.
3. Scope left gutter: known difference, intentionally left unchanged (requirement 21.23). Not an open item.
4. Scope `271:2` band lines while off: fixed in task 9.6 (requirement 21.20).
5. Message well `273:149`: count and divider: fixed in task 9.6 (requirement 21.21). Figma_Main has no divider node.
6. Group key bar `270:376`, quick keys `270:389`, SOS `213:377`: absent from the live app by design (requirement 21.1).

### Visual decisions (task 9.6, requirements 21.6, 21.7, 21.20 to 21.23)

- Approved exceptions to Figma_Main, sourced from the Prototype_Reference: the faceplate title deboss and the channel key grille ticks. Neither is reported as a failure.
- Title deboss value taken from `../dial-tone/prototype/index.html` line 109 (`.mark`): `text-shadow: 0 1px 0 rgba(255,255,255,.85), 0 -1px 0 rgba(0,0,0,.3)`. Received by Tokens `--title-deboss-light`, `--title-deboss-dark` and `--shadow-title-deboss`, used by `.wordmark h1`. Task 9.9 kept this shadow and changed the fill from `--emboss` to `--title-fill` (`--ink-2`) for contrast (see below).
- Known differences intentionally left unchanged: the circuit board crop (the app draws the board in code and shows less of it than the raster `182:5`) and the darker left gutter behind the Scope axis labels. They are not open items and not failures.
- Off-state band lines: the Scope draws the active channel's two band lines in `--scope-band` while the power is off, with the faint static and the STANDBY tag kept. They are DOM lines over the canvas, so the e2e check reads their computed colour, width and position rather than canvas pixels.
- Message well: the byte count "41 / 128 B" sits in the MESSAGE caption row (Figma `182:135`), and the meter row matches `213:258`. Figma_Main has no divider node in the well, so none is drawn; the e2e check asserts there is none.

### Spacing around Transmit after the slot collapse (task 9.7, requirements 21.1, 21.24)
- Bug: task 9.1 collapsed the empty Reserved_Slots to 0 x 0, and the Transmit key then touched the message well (gap 0 px). The collapse had taken the neighbours' Figma spacing with it.
- Figma nodes (State 03 `273:2`): well `273:155`, quick messages `273:188`, Actions `273:218`, Transmit `273:199`, Tape header `273:219`. Message grid gap 8 px, Message block to Tape 20 px. Derivation: `docs/figma-source-map.md`, "Main screen spacing (Figma_Main)".
- Gaps in px, well to Transmit / Transmit to Tape. Slots collapsed, before: 0 / 44. Slots collapsed, after: 8 / 20 (derived from the nearest Figma gaps between visible neighbours). Slots mounted (`sos-held`, `sos-received`), before: 57.5 / 55.5. Slots mounted, after: 73.5 / 31.5, equal to the measured Figma gaps.
- Fix in `device.css`: spacing sits on the visible neighbours (`.actions-row` margin-top 8, `.slot-quick-keys:not(.slot-empty)` margin-top 8, Tape on the general 20 px part gap instead of 44 px). Collapsed slots still measure 0 x 0 with margin, padding and gap 0.
- Any note that the well and Transmit touch after the collapse now reads: the slots contribute 0 px, the neighbours keep the Figma gap. In the 9.5 section the "On with a draft" row is otherwise unchanged. The 8 px gap between the MESSAGE caption row and the well was still missing after task 9.7; task 9.8 adds it (below).

### Caption gap, Playwright servers and e2e flakes (task 9.8, requirements 21.24 to 21.26)

- Caption-to-well gap: before 0 px (well top 22 px in the Message block), after 8 px (well top 30 px), equal to Figma State 03: caption row `273:150` (y 0, 22 high) and well `273:155` (y 30). Fix: `.part-well { margin-top: 8px }` in `device.css`. The byte count keeps its Figma place in the caption row (`bottom: calc(100% + 13.5px)` of the well in `ByteMeter.css`). The 9.7 gaps are unchanged: well to Transmit 8 px, Transmit to Tape 20 px, collapsed slots 0 x 0, Transmit fills its row. `e2e/slots.spec.ts` now also asserts the caption-to-well gap within 1 px.
- Playwright starts its own servers: `playwright.config.ts` runs `npm.cmd` on Windows and `npm` elsewhere (`NPM` constant). PowerShell blocks `npm.ps1`, which is why the servers had to be started by hand before.
- Flake causes and fixes:
  1. Self-test "within 600 ms" (`reachability.spec.ts`): the wall-clock time from the click to the DOM read included Playwright round trips and measured 624 to 871 ms on a loaded machine, while the app was still in the self-test. Fix: a separate State 02 test installs the Playwright clock, so the self-test timer cannot fire before the screen is read; then `clock.runFor(1000)` and the Readout reads OK. Same state checked (ATZ, all six LEDs, as the `selftest` fixture).
  2. 2.5 s carrier quiet period (`waitForTimeout(2500)`): replaced by a poll on `window.__dialtone.carrierRearmed()` (new, `?e2e=1` only), which uses the same `carrierRearmed` rule the reducer uses.
  3. Held sends (`Hold sends (ms)` timer of 2500 and 3000 ms): on a slow run the 3000 ms hold ran out before the force-clicks, so the Call click changed the channel ("call" instead of "room"); on a fast one the 6 s wait for OK was too short when the send was held. Fix: the dev panel has "Hold sends until released" (`FakeControls.holdSendsUntilReleased`), and the tests release the send explicitly.
  4. Microphone sheet Escape: Escape was pressed after the sheet became visible but before its mount effect moved focus into it, so the key went to the page and the sheet stayed open. Fix: wait until `document.activeElement` is inside `[data-sheet]`.
  5. Fake microphone (`fake-mic.spec.ts`): with parallel workers several Chromium instances decode in real time at once; the decode worker fell behind and dropped chunks (`overrun` events, up to 356 dropped chunks in 25 s), so the frame was never heard. Fix: `workers: 1` in `playwright.config.ts`. With one worker 8 of 8 and 6 of 6 repeated runs passed.
  6. Scope warm-up samples (`chassis.spec.ts`, `waitForTimeout(150)` and `(600)`): replaced by the Playwright clock (`clock.install`, `clock.runFor`), so the three samples are taken at exact warm-up times.
- No assertion was loosened, no tolerance raised, no retry added and no test skipped.
- Two-run result: `typecheck` passed, `lint` 0 errors and 7 warnings (unchanged), `npm.cmd test` 87 files and 613 tests passed, `npm.cmd run test:e2e` 48 passed, in both runs, with Playwright starting both servers itself.

### Checks run

`npm.cmd run typecheck` passed. `npm.cmd run lint` reports 7 warnings and no errors. `npm.cmd test`: 87 files, 610 tests passed. `npm.cmd run test:e2e`: 45 passed.

### Strings written by the implementer in this task

None. The QA draft typed for the screenshot is not in the app.

## Visual refinement pass (task 9.9, requirements 21.6, 21.8, 21.12, 21.27 to 21.34)

Method: Figma MCP `get_screenshot` of `0:1` (Figma_Main), `182:5` (raster board), `271:2` (State 01 Off), `273:2` (State 03 Ready), `279:8` (State 09 Call faceplate) and `270:462` (Slip Update ready). Playwright (Chromium, 390 x 844, device scale 2, `npm run dev`) of the live app off, on after the self-test, on with a draft (real controls), and `?state=update-ready`, before and after the changes. Shots are in `test-results/qa-9.9` (git-ignored, not committed). Pixels were read by decoding the PNGs in Chromium (row and column samples), not by eye.

Screenshot scale: `get_screenshot` never renders above the node's natural size. With `maxDimension` 3240 on `182:5` it returned 370 x 1616 (`original_width` 370), with 1400 on `270:462` it returned 308 x 208, and with 4000 on `0:1` it returned 430 x 1722. So 1x (1 image px per CSS px at the 390 px frame) was the highest scale the MCP produced, below the 2x that requirement 21.12 asks for. The band line samples are still exact (see below), because the line falls on pixel rows.

| Screen | Figma node | Differences found | Fix or reason left |
|---|---|---|---|
| Off | `271:2`, `182:5`, `0:1` | Title fill `--emboss` was hard to read (1.43:1). The Side_Rail ring and slot show on the shell in `271:2` and `182:5` but not in the app (centre to stroke difference about 0 grey levels: the rail sat under the shell's 6 px backdrop blur). The white raised signal line with its bends at the status window and the Tape is present in both Figma and the app at the same place. Band lines: same colour and weight as the Figma sample in task 9.9. | Title: `--title-fill`. Rail: drawn above the shell; the e2e check now measures a stroke difference above 15 levels. Signal line: matches Figma, kept. Band lines: changed in task 9.10 to 60% `--amber`, 1.5 px, which the updated Figma "Band lines" layer matches (task 9.11). |
| On (after the self-test) | `273:2`, `0:1` | Title and rail as above. The Figma_Main spectrogram has no band line; State 03 and the app draw them. The first-power system slip in the app (grey paper) is not in Figma. | Title and rail fixed. Band lines: requirement 21.20 and 21.12. System slip: first-power flow, as in the 9.5 rows. |
| On with a draft | `273:2`, `0:1` | Title and rail as above. Message well, count and Transmit unchanged from tasks 9.6 to 9.8. The dev-only "Fake transport" badge overlaps the well corner in the dev build. | Title and rail fixed. Badge is dev only. |
| Update ready slip | `270:462` (Gallery `?state=update-ready`) | Figma draws "Later" and "Restart now" as 1.5 px outlines on the grey system paper, which read as dark text in dark boxes. | Approved exception (requirement 21.32): both buttons are filled and raised. Later is the light secondary (`--cap` fill, `--ink` label), Restart now the dark primary (`--key` fill, `--ink-on-key` label), both with the keycap lift shadow, no border, as in the Sheet button row. Size unchanged: 31.5 px high, hit area 45.5 px high (Later 71 px, Restart now 118 px wide). The `canRestartNow` guard in `pwa.ts` is unchanged. |

Side_Rail branch (21.8): the screenshot of `182:5` shows the rail, so it was kept and matched, not removed. Measured on that screenshot: ring centre (361.1, 484.0 of 1615), stroke-centre radius 3.5; slot stroke centres x 357.7 to 364.6, y 548.7 to 626.5. The CSS gives centre 361.5 and radius 3.6, slot x 358 to 365, top 34%, 78 high, all within 1 px, so only the layer changed. Only the ring and the slot are drawn. The dashed traces next to them in `182:5` are part of the raster board (circuit board crop, a known difference under 21.23).

Scope band (21.12): sampled at the line centre on `279:8` (x 180 and 250, y 382) and `271:2` (x 200, y 431): rgb(106, 76, 14) = `#6a4c0e`. The other line in each frame falls on two rows at half strength (rgb(53, 41, 11) and rgb(57, 43, 12)), which adds up to 1 px. Stroke weight 1 px. The earlier `#6a4c0e` passes (difference 0 per channel), so it was kept, and the weight moved into the Token `--scope-band-weight: 1px`. The app drew exactly rgb(106, 76, 14) over one CSS px (two device rows at 2x). So the band lines looked as faint in Figma as in the app. These are past values. Task 9.10 changed the band lines to 60% `--amber`, 1.5 px, Figma was then updated to the same values, and task 9.11 confirmed them on every "Band lines" layer (see below).

Contrast ratios (WCAG 2.x, from the Token values, checked by `src/ui/styles/contrast.test.ts`):

| Pair | Ghost | Beige 96 | Threshold |
|---|---|---|---|
| Title, old `--emboss` on `--plate` / `--plate-hi` | 1.43 / 1.71 | 1.34 / 1.54 | 3 |
| Title, new `--title-fill` (`--ink-2`) on `--plate` / `--plate-hi` | 5.40 / 6.47 | 5.74 / 6.60 | 3 |
| Later label `--ink` on `--cap` | 13.16 | 13.83 | 4.5 |
| Restart now label `--ink-on-key` on `--key` | 12.21 | 12.21 | 4.5 |
| Later boundary `--cap` on `--paper-system` | 3.36 | 3.31 | 3 |
| Restart now boundary `--key` on `--paper-system` | 3.39 | 3.39 | 3 |
| Slip body `--print-system` on `--paper-system` (21.15, unchanged) | 4.51 | 4.51 | 4.5 |

The title is checked against both ends of the faceplate gradient behind it (`--plate-hi` at the top, `--plate` at 55%).

New Tokens (documented aliases in `tokens.css`, no new colour literal): `--title-fill: var(--ink-2)`, `--slip-button-later-fill: var(--cap)`, `--slip-button-later-ink: var(--ink)`, `--slip-button-restart-fill: var(--key)`, `--slip-button-restart-ink: var(--ink-on-key)`, `--shadow-slip-button: var(--shadow-keycap-lift)`, `--scope-band-weight: 1px` (now `1.5px`, task 9.10).

Approved exceptions added in this pass: the darker title fill (21.6) and the filled, raised Update ready buttons (21.32).

Checks (task 9.9): `npm.cmd run typecheck` passed. `npm.cmd run lint` 0 errors, 7 warnings (unchanged). `npm.cmd test` 87 files, 630 tests passed. `npm.cmd run test:e2e` 48 passed, with Playwright starting both servers and `workers: 1`.

Strings written by the implementer in this task: none in the app. The button labels "Later" and "Restart now" are unchanged Figma copy.

## Scope band lines (task 9.10, requirements 21.12, 21.20, 21.22, 21.34)

History of the change. Figma was later updated to the new values, so the band lines are not an exception (task 9.11 below).

| | Old (task 9.9, sampled from Figma) | New (task 9.10) |
|---|---|---|
| `--scope-band` | `#6a4c0e` (about `--amber` at 40% on `--screen`) | `color-mix(in srgb, var(--amber) 60%, transparent)` |
| `--scope-band-weight` | `1px` | `1.5px` |
| `--scope-band-caption` | `#6b8d77` | unchanged |

- Both Tokens sit in the same-in-both-modes group of `tokens.css`, and Beige 96 overrides neither, so one definition covers Ghost and Beige 96. No hex literal was added.
- Drawing change: `.scope-band-line` is now a filled box (`height: var(--scope-band-weight); background: var(--scope-band)`) instead of `border-top: var(--scope-band-weight) solid var(--scope-band)`. Chromium snaps border widths down to whole device pixels, so a 1.5px border rendered as 1 px at device scale 1 (and 1.33 px at 3x). Heights are not snapped. The user chose this change when the first e2e run read `border-top-width: 1px`.
- Rendered values read by the e2e check in `e2e/chassis.spec.ts` (Chromium, 390 x 844, device scale 1, built app), the same with the power off (21.20) and on (`?state=ready`), for both lines: background colour `color(srgb 1 0.698039 0.101961 / 0.6)`, which is rgb(255, 178, 26) (`--amber`) at alpha 0.6; computed height `1.5px`, box height 1.5 px; border width 0px. The expected colour comes from a probe styled with the same `color-mix`, and the test also checks that the probe's channels equal `--amber` and its alpha is 0.6.
- The signal line is unchanged and still matches Figma.
- `Scope.test.ts` checks the Token values, that the caption Token is still `#6b8d77`, that Beige 96 does not override them, and that `.scope-band-line` draws through both Tokens with no border.

Checks (task 9.10): `npm.cmd run typecheck` passed. `npm.cmd run lint` 0 errors, 7 warnings (unchanged). `npm.cmd test` 87 files, 630 tests passed. `npm.cmd run test:e2e` 49 passed (the band line test now runs for off and on, one more than before), with Playwright starting both servers and `workers: 1`.

Strings written by the implementer in this task: none in the app.
## Band lines follow Figma (task 9.11, requirements 21.12, 21.22)

The band lines follow Figma and are not an exception. Read through the Figma MCP (`use_figma`, read only) on file `VDyiOLNBAavxsBHP15j1Sj`, every layer named "Band lines" on every page:

| Page | "Band lines" frames | Rectangles |
|---|---|---|
| Main (`0:1`) | `308:101` in Dial Tone `182:2` | `308:102`, `308:103` |
| States (`191:2`) | `308:2` (State 01) to `308:47` (State 16), every third id | `308:3`, `308:4` to `308:48`, `308:49` |
| New screens (`219:2`) | `308:50` (Screen 01) to `308:98` (Screen 17), every third id | `308:51`, `308:52` to `308:99`, `308:100` |
| Components (`191:3`) | none: the page has no Scope component | none |

- 34 frames, 68 rectangles ("Band edge · high" and "Band edge · low" in each frame). Every rectangle is 290 x 1.5, layer opacity 1, no stroke, one visible solid fill at opacity 0.6 (stored as 0.6000000238) bound to `light/led-amber` (`VariableID:211:40`, collection "Dial Tone"). No rectangle differs.
- `light/led-amber` is rgb(255, 178, 26) in both modes ("Ghost (clear)" and "Beige 96"). That is `#ffb21a`, the value of `--amber` in Ghost and Beige 96, so `--scope-band` keeps `color-mix(in srgb, var(--amber) 60%, transparent)` and `--scope-band-weight` keeps `1.5px`. No Token changed.
- Drawing method: the user approved, in a question card during task 9.10, drawing each band line as a filled box (`height: var(--scope-band-weight); background: var(--scope-band)`, no border), because Chromium rounds border widths to whole device pixels. `scope.css` draws them this way, `Scope.test.ts` checks the rule (height and background, no border), and `e2e/chassis.spec.ts` reads the computed `height` and `background-color`.
- Rendered values read by `e2e/chassis.spec.ts` (Chromium, built app), off and on: background colour `color(srgb 1 0.698039 0.101961 / 0.6)`, height `1.5px`, box height 1.5 px.
- The comments in `tokens.css`, `scope.css`, `Scope.test.ts` and `e2e/chassis.spec.ts`, and the Scope band row in `docs/figma-source-map.md`, now say the band lines follow Figma. The task 9.9 and 9.10 notes above stay as past values only.

Checks (task 9.11): `npm.cmd run typecheck` passed. `npm.cmd run lint` 0 errors, 7 warnings (unchanged). `npm.cmd test` 87 files, 630 tests passed. Band line e2e check (`npx.cmd playwright test e2e/chassis.spec.ts -g "band lines"`, Playwright starting its own servers, `workers: 1`) 2 passed, off and on.

Strings written by the implementer in this task: none in the app.

## Fluid layout (task 10.1, requirement 22)

The device now fills the phone width instead of sitting at a fixed 370 px. At a 390 px viewport the fluid rules give exactly the Figma sizes (device 370, faceplate 340, parts 304), so every Figma position check of requirement 21 still runs unchanged at 390. Those specs (`chassis.spec.ts`, `slots.spec.ts`, `gallery.spec.ts`) already run at 390 x 844 through the shared `viewport` in `playwright.config.ts`, so no spec needed pinning and no tolerance was loosened.

### Prototype_Reference values used (read only, nothing copied)

`../dial-tone/prototype/index.html`, rules `body`, `.device` (`#device`) and `.plate` (`#plate`):

| Value | Prototype location | Received by |
|---|---|---|
| Page side gutter `max(10px, env(safe-area-inset-left/right))`, top `max(16px, env(safe-area-inset-top))`, bottom `max(40px, env(safe-area-inset-bottom))` | `body` padding, line 50 | `.page` padding in `device.css` |
| `html, body { margin: 0 }` | line 45 | already in `base.css` (`body { margin: 0 }`) |
| Device `width: 100%; max-width: 430px` | `.device`, line 63 | `.device` (`width: 100%; max-width: 430px`) |
| Device padding `17px 15px` | `.device`, line 64 | `.device` padding (unchanged, 15 px sides) |
| Faceplate padding `26px 18px 28px` | `.plate`, line 80 | `.faceplate` padding (unchanged, 18 px sides) |
| Bottom grille x = W/2 - 80 | `drawPCB`, line 513 (already listed above) | `.chassis-bottom-grille` `left: calc(50% - 80px)` |
| Corner screws 8 px from each corner, right ones with `right` | `.screw.tr`, `.screw.br`, lines 93 and 94 | `.chassis-corner-tr`, `-br` (already `right: 8px`, unchanged) |

The prototype's faceplate fills the device by being a block child of it; the app does the same with `.faceplate { width: 100% }`. The device width is written against the padded page box (`width: 100%` inside the `.page` gutter) rather than `100vw - 20px`, so a classic vertical scrollbar cannot make the page wider than the viewport.

### Fixed widths replaced

| File | Was | Now |
|---|---|---|
| `styles/device.css` `.page` | `max-width: 390px`, `padding: 16px 10px 40px` | no max-width, safe-area padding above |
| `styles/device.css` `.device` | `width: 370px` | `width: 100%; max-width: 430px; min-width: 0` |
| `styles/device.css` `.faceplate` | `width: 340px`, gradient centre `170px` | `width: 100%`, gradient centre `50%` |
| `styles/device.css` faceplate children | none | `align-self: stretch; width: 100%; min-width: 0` (not on slots, grain, chassis layer, signal line) |
| `styles/device.css` `.faceplate-header` | columns `22px 214px 40px` | `22px minmax(0, 1fr) 40px` |
| `styles/device.css` `.slot-group-key`, `.slot-quick-keys` | `width: 304px` | `width: 100%` (collapsed still 0 x 0 through `.slot.slot-empty`) |
| `styles/device.css` `.message-block` | `width: 304px` | `width: 100%` |
| `styles/device.css` `.part-transmit` | `width: 210px`, row `justify-content: space-between` | `flex: 1 1 0; min-width: 0`, row `gap: 16px` (0 when solo); 304 - 78 - 16 = 210 at 390 |
| `styles/device.css` `.signal-line`, `.signal-vias` | `left: 94.71%; width: 2.64%`, `left: 96.35%; width: 2%` | `right: 9.01px; width: 8.98px`, `right: 5.61px; width: 6.8px` (the same values on the 340 px faceplate) |
| `styles/scope.css` `.scope`, `.scope-screen`, `.scope-canvas` | `304px`, `290px`, `290 x 184px` | `100%`, `100%`, `100% x 100%` |
| `styles/channel-switch.css` `.channel-switch`, `.channel-note`, `.quiet-notice` | `width: 304px` | `width: 100%` |
| `styles/channel-switch.css` thumb and keys | `98px` wide, keys at `5/103/201px`, thumb `translateX(98px/196px)`, label column `90px` | `--channel-key: calc((100% - 10px) / 3)`, keys at `5px + n * key`, thumb `translateX(100%/200%)`, label column `minmax(0, 1fr)` |
| `components/StatusWindow.css` | `width: 304px`, LEDs `repeat(6, 44.33px)`, legend `131px 131px` | `100%`, `repeat(6, minmax(0, 1fr))`, `repeat(2, minmax(0, 1fr))` |
| `components/Led.css` | cell `44.33px` | `width: 100%`, column `minmax(0, 1fr)` |
| `components/MessageWell.css`, `Tape.css`, `Notice.css`, `QuickKeys.css`, `GroupKeyBar.css`, `styles/listen-latch.css` | `width: 304px` | `width: 100%` |
| `components/Slip.css` | slip `280px`, redacted bars `248px`, `228px` | `calc(100% - 24px)`, `100%`, `calc(100% - 20px)` (280, 248, 228 at 390) |
| `components/Chassis.css` side rail | `left: 357.25px`, `left: 357.35px` | `right: 4.25px`, `right: 4.35px` (370 - x - width) |
| `components/Chassis.css` bottom grille | `left: 105px` | `left: calc(50% - 80px)` (105 on the 370 px chassis) |

Left unchanged on purpose: fixed sizes of small parts that keep their Figma size at every width (rocker 40, vent 22, LED lens 12, screws 13, SOS 78 x 95, latch button, airtime box 94, group key button 56, sheet art 280 x 110), the Sheet (`width: 390px; max-width: 100%`, an overlay outside the faceplate) and the dev panel.

Canvas (22.8): the Scope is the only canvas. A `ResizeObserver` on it reads the content size and `devicePixelRatio`, sets `canvas.width` and `canvas.height` through the pure `canvasBuffer` in `model/scope-map.ts` (unit test in `scope-map.test.ts`, Property 20 in `scope-map.prop.test.ts`), and is disconnected on unmount. A resize clears the history. All Scope drawing is `ImageData` in buffer pixels (`putImageData` ignores the context transform), so instead of scaling the context the spectrogram step is `round(dpr)` buffer pixels wide, which keeps the scroll speed at one CSS pixel per frame.

### Measured (Chromium, `e2e/fluid.spec.ts`, live app on the FakeTransport, powered on with a draft, height 844, devicePixelRatio 1)

| Viewport | Device | Faceplate | Content | Message well | Gutters left / right | `scrollWidth` |
|---|---|---|---|---|---|---|
| 360 | 340 | 310 | 274 | 274 | 10 / 10 | 360 |
| 375 | 355 | 325 | 289 | 289 | 10 / 10 | 375 |
| 390 | 370 | 340 | 304 | 304 | 10 / 10 | 390 |
| 430 | 410 | 380 | 344 | 344 | 10 / 10 | 430 |

At every width every part (and every element drawn inside it) stays inside the faceplate content box, the corner screws and signal line stay inside the faceplate, the side rail and bottom grille stay inside the device, the rail slot stays 4.35 px from the device right edge, and the Scope buffer equals its rendered size times `devicePixelRatio` within 1 px. The well is 344 px at 430 against 289 px at 375. The 430 px maximum is reached from a 450 px viewport up.

### Rows made stale by a fixed width

- Task 9.9 Side_Rail paragraph: "The CSS gives centre 361.5 … slot x 358 to 365" still holds at 390, but the boxes now come from `right` offsets, so at other widths the rail follows the right edge rather than sitting at a fixed x. `Chassis.test.ts` checks the `right` rules.
- Prototype_Reference table above, bottom grille: the prototype formula W/2 - 80 is now used literally (`calc(50% - 80px)`), where the app had the fixed 105 px.
- Component sizes table and the task 7.1 rows (Transmit 210 x 72, quick keys 304 x 40, group key bar 304 x 54, status window 304, LEDs 44.33): these are the sizes at 390 only. They still match there.
- `Device.test.ts` "uses the Figma sizes for device and faceplate" asserted `width: 370px` and `width: 340px`; it now asserts the fluid rules, and the 370 and 340 px results are checked in the browser by `fluid.spec.ts`.

Checks (task 10.1): `npm.cmd run typecheck` passed. `npm.cmd run lint` 0 errors, 7 warnings (unchanged). `npm.cmd test` 87 files, 634 tests passed. `npm.cmd run test:e2e` 54 passed (5 new in `fluid.spec.ts`, which runs in the `dev` project), with Playwright starting both servers and `workers: 1`.
Strings written by the implementer in this task: none in the app.


## Crypto Gallery names against Figma (crypto task 10.1, requirements 11.8, 18.5 to 18.8)

Method: Figma MCP `get_screenshot` per node (file `VDyiOLNBAavxsBHP15j1Sj`), `get_design_context` for numbers (`270:302`, `270:413`, `318:21`, `318:60`, `213:215`, `270:477`, `270:540`), the Loading padlock SVG asset, and Playwright (Chromium, 390 x 844) from `npm run dev` on port 5199 (background process, stopped, port closed). Compared by eye plus node numbers; no pixel diff. Screenshots are in `test-results/qa-shots/crypto-10-1/` (git-ignored; `npm run test:e2e` wipes that folder, so only `after/` of the last shots is left).

**2x was not possible.** `get_screenshot` returned each node at its natural size (for example 470 x 368 for `270:179` with `maxDimension` 2048, 304 x 119 for `318:21`); the tool does not upscale. Requirement 18.5 asks for 2x or more: recorded as a limitation, not met. The Playwright half was taken at 2x for the parts and 1x for sheets.

**Compared with Figma:** 24 of 24 names, at these depths. Viewed side by side: `key-open`, `key-create`, `key-share`, `key-join`, `key-offer`, `group-bar-open` (Figma shot fetched, structure only), `group-bar-loading`, `group-bar-locked-switch`, `group-bar-held-open`, `mode-switch-open` / `-locked-disabled` (Figma `318:6`, `318:10`), `locked-slip`, `locked-no-key-slip`, `group-screen-12`, `group-screen-13`. Compared by node numbers only (no Figma picture viewed): `mode-switch-locked` (instance inside `318:21`), `mode-switch-open-disabled` (`318:14`, same recipe as `318:10`; not fetched), `check-words` (numbers of `270:413`), `group-bar-locked` (Figma shot fetched, numbers from `318:21`), `group-screen-07` to `11` (same sheets as `270:179` to `270:302`; the docked frames `249:2` to `253:2` were not fetched).

### Result per name

| Gallery name | Node | Differences | Fix or reason |
|---|---|---|---|
| `key-open`, `group-screen-07` | `270:179` | None found: kicker, title, both paragraphs, both buttons equal; sheet 307.8 against 308. Create keycap shows a focus ring (autofocus), Figma has none. | Matched. |
| `key-create`, `-08` | `270:205` | Figma: paragraph, then field, then Back / Create key; build: field first, reason line, two honesty paragraphs. Sheet 376.1 against 294. Figma's field shows typed text with a blue ring, build ring is `--ink`. | Open: honesty texts 15.1/15.3 are extra drafted copy (exception "drafted copy wins"); the test requires them adjacent, so the field cannot sit between. Field-first is the focus design. Not forced. |
| `key-share`, `-09` | `270:244` | Group code card and QR missing; body text differs; build shows the group name as a line, Figma inside the card. Words: Figma chips centred on the plate, build had a glass strip behind them. Sheet 451.3 against 594. | Exceptions 18.7 (card, "scan" copy). Strip **fixed** (below). |
| `key-join`, `-10` | `270:269` | No "Scan code" (exception). Figma has "Back" as an underlined link under the two keys; build shows Back as the secondary key in place of Scan code. Text differs (drafted copy). Sheet 230.3 against 263. | Exceptions for Scan code and copy. Back link: open, a test pins Back as the secondary button. |
| `key-offer`, `-11` | `270:302` | Text, buttons and chips equal. Before the fix the words sat on a full-width glass strip (Figma: four separate chips, centred) and the sheet was 9.8 px taller. | **Fixed.** Sheet now 343.8 against 344. |
| `group-bar-open` | `270:361` | Padlock, two lines, "Key" key equal; height 54. | Matched (structure; Figma shot 309 x 63 includes the ring). |
| `group-bar-loading` | `318:60` | Open padlock: the Figma SVG is the open padlock paths, stroke `#8E938E`, group opacity 0.4, same as `public/art/icon-padlock-open.svg` at 0.4. Skeleton 96 x 10 and 140 x 8, radius 2, gap 4, "Key" at 0.55, gap 10, 54 high: all equal. | Matched, verified. |
| `group-bar-locked-switch` | `318:21` | Display fill was a linear gradient, Figma is radial (centre 25% across the top, radii 130% x 110%, `--glass-hi` to `--glass` at 70%). Words: Figma prints "Locked · YARROW LANTERN JADE CIRRUS" as grey text (`--ink-on-glass`, Plex Mono 11.5) under a phosphor name; build prints phosphor chips without the "Locked ·" prefix. Heights 66 + 8 + 44 = 118 equal. Padding 10/14, gap 12, radius 16, ring, inset and mini key (69 wide, radius 10) equal. | Radial fill **fixed**. Words **fixed** (see open item 3): one grey line "Locked · ABANDON ABILITY ABLE ABOUT", Plex Mono Regular 11.5 / 15.525 (computed), `rgb(163, 169, 163)` = `--ink-on-glass`, directly under the name (name 15 px high at y 17.7, words 15.5 px at y 32.7, bar 118 high). Figma's words box is 32 high (two wrapped lines, container 47 high at y 9.5); the build is one line with an ellipsis (user decision), so the text block is 30.5 high and centred, 8 px lower than Figma's. |
| `group-bar-held-open` | `318:39` | Layout, "Open channel", name line, Share, switch equal. Figma sample name is upper case ("SHELTER NET"); the build prints the name as typed. | Fill fixed as above. Name case: open (Figma text style not re-read for an upper-case rule). |
| `group-bar-locked` | `270:375` | As `318:21` without the switch; 66.05 high. Gallery only. | Fill fixed as above; words **fixed** as above (measured: name y 17.75, words y 32.75, bar 66.05 high). |
| `mode-switch-locked` / `-open` / `-locked-disabled` / `-open-disabled` | `318:2` / `318:6` / `318:10` / `318:14` | Label, track 56 x 28, thumb 24, positions and 0.55 dimming equal. Thumb shadow: Figma `0 5px 9px -3px`; build had no -3px spread. The Channel switch thumb (`213:199`) has no spread, so that one was right. | **Fixed** for the Mode switch only (token `--switch-thumb-shadow-mode`); Channel switch unchanged. |
| `check-words` | `270:413` | Chip radius was 6, Figma 8. Chip top-edge light: Figma has an outer `0 1px 0 rgba(255,255,255,.6)` and inset `0 1px 3px rgba(0,0,0,.8)`; build had inset `0 1px 0 rgba(255,255,255,.2)`. Chip 26 high, padding 7/10/6/10, gap 6, text 13: equal. Figma centres the row in 346 x 36; the Gallery part left-aligns it. | Radius and shadow **fixed**. Alignment: the Gallery part keeps left alignment (the bar needs left); noted. |
| `locked-slip` | `270:477` | Lock_Mark "Locked · SHELTER NET" and "Hop 1" are `--print-hop` in Figma, the build used `--print-meta`. Figma 173.3 high includes a two-row meta (39.3), a two-line body and the "Pass it on" row (43.5); the Gallery shows neither the action nor Figma's sample text, and the slip is wider, so it measures 91.4. | Colour **fixed**. Height: not a build error (the extra rows are fixture content). Open: the fixture shows no Pass it on action. |
| `locked-no-key-slip` | `270:540` | Meta "Locked" is `--print-hop` in Figma (build `--print-meta`; fixed). Redaction bars: Figma dashes `#c9c8c2`; the build mix is 30% of `--print-meta` over paper, which computes to about `#c9c9c7`: matched (the earlier 25% concern does not apply, the CSS already uses 30%). Figma 221.0 includes the "Pass it on" row (43.5) and a three-line note; the build slip carries the action in the Gallery (186.97 measured, wider slip, two-line note). Meta order differs: Figma "Heard, Hop 1, Locked, room, time"; build "Locked, via N hops, time". | Colour fixed. Heights explained by content and width. Meta order follows the earlier Heard slip design: open. |
| `group-screen-12` | `254:2` | The Gallery device showed no group bar. Tape order was Sent over Heard; Figma has the Locked Heard slip on top. Figma also shows a typed draft, quick keys, SOS, the CONNECT readout and "Locked message" on the scope. | Bar mounted (`showGroupKeyBar`) and tape order **fixed**. Bar words line added (open item 3): measured at 390 x 844, bar 304 x 118 at (43, 686.7), name y 704.5, words y 719.5, text width 166.6 (167 in Figma) with the line cut by the ellipsis (scroll width 242). Draft, quick keys, SOS, ghost text: fixture stand-in, left (as for States 04 to 08). Figma bar here is the no-switch form; the build shows `318:21` with the switch (source map: live uses `318:21`): open. |
| `group-screen-13` | `255:2` | Gallery device had no group bar (Figma: Open bar). Figma shows a draft, quick keys, SOS, a Heard slip below and "Pass it on" on the no-key slip; none in the fixture. | Open bar **fixed**. The rest is fixture content. |

Slot heights in the live Device (76 and 140) were not re-measured in Figma this pass; the Figma frame heights (1539.21 and 1608.26) are not reproduced by the Gallery (it has no quick keys, SOS or draft), so the totals are not comparable.

### Strings against `copy.group` (nodes of the task)

| Node | Result |
|---|---|
| `270:170`, `270:172` (key open) | Matched `copy.group` (`openText1Lead`, `openText1Rest`, `openText2`). |
| `270:194` / create paragraph | Matched `honesty1`. `honesty2` is extra (requirement 15). |
| `270:284`, `270:295` (offer) | Matched at task 10.1 (`textLead`, `textStrong`, `textRest`, `locked`), also the title and both keys. `textStrong` is now a product-owner override, see "Product-owner overrides of Figma text" below. |
| `270:179` kicker, titles of `270:205`, `270:244`, `270:269` | Seen in screenshots: "Group key", "Lock your messages", "Name your group", "Share the key", "Join a group" match `copy.group.sheet`. |
| `270:244` / `270:269` body paragraphs | Differ from the build; exceptions (QR, scan copy, drafted copy wins). Not changed. |
| `318:3`, `318:7` | "Locked" read in `318:2`'s design context; "Open" not read; `copy.group.mode` has both. Matched for Locked, Open not verified. |
| `270:375` text | Not read as text; bar copy "Locked ·" see above. |
| `270:302` | Matched. |
| `270:375`, `270:179` texts not mentioned above | No `copy.ts` change was made: no verified difference outside the exceptions. |

### Approved exceptions (requirement 18.7)

- Group code card `270:421` and the QR code are left out, so `key-share` and `group-screen-09` have no card and no "scan this code" copy.
- "Scan code" is not built in `key-join` and `group-screen-10`.
- Sheet text that differs from the drafted copy (create honesty texts, share and join paragraphs): the drafted copy wins.
- Slot heights 76 and 140; the live Locked bar is `318:21`, `270:375` is Gallery only.
- Earlier exceptions stand (title deboss, channel key ticks, system slip ink `--print-system`).

### Product-owner overrides of Figma text (crypto copy review, task 7.2 follow-up)

These strings were compared with Figma in task 10.1. The product owner's wording now differs on purpose. Figma is not changed; the code is the source of truth for these lines.

| Node | String | Now |
|---|---|---|
| `270:269` area (Key join sheet body) | `join.body` | "Ask someone in the group to tap Share, then Play key screech. This phone will listen for it." |
| `270:284` (Key offer text, bold middle part) | `offer.textStrong` | "Check that these four words match the other phone" (`textLead` and `textRest` unchanged) |
| Key create sheet reason line (`270:205`, the name field reasons) | `create.reasonLong` | "That name is too long. Try a shorter one." |

### Fixes made in this task

- `CheckWords.css`: chip radius 8, shadow `--shadow-recess-5` plus `--shadow-raised-1`.
- `KeySheets.css`: no glass strip behind the words; centred row (Figma `270:285`). Tests updated (`KeySheets.test.ts`, `contrast.test.ts`).
- `GroupKeyBar.css`: radial display fill (`318:22`, `318:61`).
- `tokens.css`, `ModeSwitch.css`: `--switch-thumb-shadow-mode` with the -3px spread; Channel switch untouched.
- `Slip.tsx`: Lock_Mark and the "Locked" meta use `--print-hop` (`Slip.test.ts` updated).
- Follow-up to 10.1: `GroupKeyBar.tsx` / `.css` and `copy.group.bar.wordsLine` print the bar words as one grey text line "Locked · WORD WORD WORD WORD" (open item 3); `GroupKeyBar.test.ts`, `gallery-only.test.ts`, `contrast.test.ts`, `e2e/gallery.spec.ts` updated. Second pass: the words line wraps (`min-height: 32px`, no ellipsis) and the 8 px offset is gone; `GroupKeyBar.test.ts` and `e2e/gallery.spec.ts` (measurements) updated.
- `gallery.ts`: `group-screen-12` shows the bar and prints Heard above Sent; `group-screen-13` shows the Open bar.

Checks: `npx vitest run src/ui` 59 files, 754 tests pass; typecheck passes; Biome 0 errors (7 existing warnings); `e2e/gallery.spec.ts`, `group.spec.ts`, `group-join.spec.ts` 56 passed.

### Open items (requirement 18.8)

1. **Mode_Switch_Failure_Text placement.** Not in any Figma variant, so it cannot be compared. The build puts it between the label and the track (right-aligned, up to two lines). Open.
2. **Thumb shadow spread.** Fixed for the Mode switch; the Channel switch is correct without it. Closed, listed as the task asked.
3. ~~Bar words~~ **Resolved.** Figma `270:375`, `318:21` (and the text `270:371`, `318:30`) print "Locked · YARROW LANTERN JADE CIRRUS" in `--ink-on-glass`, IBM Plex Mono Regular 11.5 / 15.525, under the phosphor name. Held open `318:39` has no words line. The bar now prints `copy.group.bar.wordsLine(words)` as a wrapping text line (class `group-key-words`, upper case, U+00B7 separator, nothing for fewer than four words); the accessible name `copy.group.bar.checkWords` is kept on that line (`role="img"`). The Sheets keep the chips. Figma geometry (metadata): display 66 high, Container at x 44, y 9.5, 166.6 x 47 = name 15 (y 0) + words box 32 (y 15, text 167 wide, left aligned, line-height 15.525, `word-break: break-word`, wraps to two lines). The build wraps at word boundaries (`white-space: normal`, `min-height: 32px`, no ellipsis, no overflow clipping, no fixed height). Measured at 390 x 844 (Playwright, bar pinned to 304): before, one line, name y 17.7 and words y 32.7 in the display (8 px low); after, name y 9.5, words y 24.5, words box 166.6 x 32, bar 118 (with switch) and 66.05 (Gallery-only), same as Figma. Longest case (the four longest WORD_LIST words, 8 letters: "Locked · ABSTRACT ACCIDENT ACOUSTIC ANNOUNCE"): about 24 characters fit per line, so it needs three lines (46.6 px), not two; nothing is cut, the block (15 + 46.6 = 61.6 px) stays inside the 66 px display (name y 2.2, bottom 63.8), and the bar heights do not change. Held open has no words line.
   Contrast of the line: `--ink-on-glass` on `--glass` / `--glass-hi`, the pair already tested for the bar status line in `contrast.test.ts`, passes at 4.5:1 or more in both modes.
4. Create sheet order and length (376 against 294).
5. Join sheet: Back as a link under Scan code and Listen; build uses Back as the secondary key.
6. Held-open name case (Figma sample upper case).
7. Locked slip fixtures show no "Pass it on" action; meta order and hop wording follow the Heard slip, not Figma's "Hop N" row.
8. Group screens 12 and 13: no draft, quick keys, SOS or ghost text; screen 12's Figma bar has no switch.
9. `group-screen-07` to `11` frames and the slot heights 76 / 140 in the live Device were not compared against the docked Figma frames.
10. Figma screenshots at 2x were not available (tool returns natural size).
11. Mode switch `318:14` and the Open label `318:7` were not fetched.

## Quick actions (quick-actions task 13.6, requirements 15.2, 15.8, 18.9, 23.1, 23.11 to 23.13)

Scope: Quick keys (I’m safe, Location), SOS button and hold ring, Confirm card (SOS_Card), Stamp, Finding hint with Cancel, and the new slips (Sent and Heard SOS, I’m safe, Location). Figma file `VDyiOLNBAavxsBHP15j1Sj`, New screen 14 is `256:2`.

How "verified" is used here: a row is marked **Tested** only when an automated test in the repo asserts it (component test, CSS scan test or Playwright e2e). This task changed docs only and did not re-run the suite; the full run is quick-actions task 14. **Not compared** means nobody has put the built screen next to the Figma screenshot at 390 px yet, so no "matches" claim is made.

### Figma gaps: RESOLVED

The five former gaps are resolved by these nodes. Requirement 23 holds the values; the CSS scan test (`src/ui/quick-styles.scan.test.ts`) asserts the ones marked Tested.

| Element | Figma node | Figma values | Check |
|---|---|---|---|
| Well stamp set | `321:30`, variants I’m safe `321:8`, Location `321:14`, Location stale `321:22` | 28 px high, hugs content, `--cap` fill, 1 px `--plate-lo` edge, shadow 0 1 1 rgba(0,0,0,.12), radius 4; icon 16 px; label Barlow Condensed SemiBold 12 `--ink`; Age_Text IBM Plex Mono 10 `--ink-2`; Old_Chip Barlow Condensed Bold 11 uppercase `--ink` on `--meter-warn`, radius 3; × glyph 16 px `--ink-2` in a 28 px frame | Tested (scan: 28 px, radius 4 and 3, 16/12/10/11 px, 28 px × frame with 44 px overlay) |
| × clear control | part of `321:30` | 16 px glyph in 28 px frame; app hit area 44 x 44 | Tested (scan and component test) |
| SOS card | `321:35` | 304 px wide, 172 px high with current copy, padding 12, gap 10, `--cap`, radius 8; Send now key 280 x 48, Barlow Condensed SemiBold 16, tracking 1.6, `--ink-on-key`; notice Plex Sans SemiBold 12 `--ink`; SOS_Honesty then SOS_Hold_Tip, Plex Sans Regular 12 `--ink-2` | Width, padding, gap, radius, key size and type Tested (scan). The 172 px height is **Not compared** |
| Finding hint | `321:40` | 276 x 44, IBM Plex Mono Medium 11.5 `--ink-on-glass`; Cancel Barlow Condensed SemiBold 12, tracking 1.2, underlined, `--ink-on-glass-strong`, 44 px hit area | Min height 44 and Cancel type and hit area Tested (scan). The 276 px width is **Not compared** |

### Illustrative Figma figures

- The Figma well example "15 / 128 B" and "~1.4 s on air" for a staged I’m safe are **illustrative**. 15 bytes is the length of the Stamp text "✓ I’m safe.", which the app does not send (the message type SAFE carries the meaning, requirements 1.10 and 14.1).
- The app shows the real byte count and airtime of the staged message: **0 / 128 B** for an I’m safe with no Note, and about **1.2 s** on air (12 bytes of header and CRC at about 0.1 s per byte).
- The app does not send "✓ I’m safe.". The Stamp text is not part of the field value (component test "the Stamp text is not part of the field value"; e2e "I'm safe: stage, then Transmit sends one SAFE frame").

### Canonical SOS text

The Figma text of `321:35` is canonical and is held in two strings in `src/ui/copy.ts`, as requirement 15.2 states:

- `copy.quick.sosHonesty`: "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services." Shown on the SOS card and on the Sent SOS slip.
- `copy.quick.sosHoldTip`: "Hold SOS for 2 s to send without this step." Shown on the SOS card only, after `sosHonesty`, never on the Sent slip.

Tested: `copy.test.ts` (exact strings, "emergency services" only in the negated sentence), `quick-components.test.ts` (order on the card; Sent SOS slip never shows the hold tip), `e2e/quick-actions.spec.ts` (card and Sent slip text).

### Stale position

The stale state is the Old_Chip: `--meter-warn` as the **fill**, text `--ink`, and the Age_Text stays `--ink-2`. It is not amber text. Tested: scan test "uses --meter-warn only as a background, never as a color" and "keeps the Age_Text in --ink-2 in every rule that touches it, stale or not"; component test "the stale Stamp shows the Old_Chip OLD and keeps the age text"; e2e "a position older than 5 minutes is marked OLD and Transmit refuses with the hint".

### Design QA checklist (against New screen 14 `256:2` and each node, 390 px)

Columns: what is compared, the Figma source, what the test suite asserts, the difference found, its fix or reason, and the status. "Difference found" says "none recorded" where no side-by-side was done. That does not mean none exists.

| Item | Figma | Asserted by tests | Difference found | Fix or reason | Status |
|---|---|---|---|---|---|
| I’m safe staged screen (Stamp in the well, key pressed) | `256:2`, `321:8` | Stamp size and Tokens (scan); `aria-pressed` on the staged key only (component); one SAFE frame on Transmit (e2e) | None recorded | Real count 0 / 128 B and about 1.2 s, not Figma's illustrative 15 / 128 B and ~1.4 s (see above). That is a known, accepted difference | Behaviour Tested. Visual **Not compared** |
| Location staged screen (Stamp with Age_Text) | `256:2`, `321:14` | Stamp, Age_Text `--ink-2`, no age before a fix (scan, component); granted fix staged and sent (e2e) | None recorded | Age_Text sample text differs from the Figma sample by design (real age) | Behaviour Tested. Visual **Not compared** |
| Stale Location (Old_Chip) | `256:2`, `321:22` | Old_Chip fill, ink and radius; Age_Text kept; Transmit refuses past 5 min (scan, component, e2e) | None recorded | Chip, not amber text (requirement 23.5) | Tested. Visual **Not compared** |
| × clear control | `321:30` | 28 px frame, 44 px overlay that does not grow the Stamp (scan); named button, calls `onClear` (component) | None recorded | Focus ring and pressed `--ink` glyph not asserted by a test | Size Tested. Focus and pressed look **Not compared** |
| SOS_Card (Send SOS now, notice, honesty, hold tip) | `321:35` | Sizes, type, Tokens, order, no red, floats above the slot without reflow (scan, component); tap opens, Send now sends, 5 s closes it (e2e) | None recorded | Card height 172 px not measured in a browser | Tested except height. Visual **Not compared** |
| SOS button and hold ring | `213:377` | 78 px button, 44 px minimum, ring fills with progress and clamps, reduced motion keeps progress (scan, component, `sos-hold` tests); 2 s hold sends, early release sends nothing (e2e) | None recorded | Earlier QA row State 07 measured 78 x 95 in the browser (gallery). Not re-measured for the live ring | Behaviour Tested. Live visual **Not compared** |
| Quick keys | `270:389`, `256:192`, `256:197` | 40 px look with 44 px hit area (scan, component); keyboard path (e2e) | None recorded | Sizes matched Figma in the first QA pass (Component sizes table above) | Tested |
| Finding hint with Cancel | `321:40` | Hint min height 44, Cancel type and 44 px hit area (scan); Cancel is a native button in tab order and calls `cancelLocate` (component); Cancel ends a read with no slip and no error (e2e) | None recorded | 276 px width and glass placement not measured | Behaviour Tested. Visual **Not compared** |
| New slips (Sent and Heard SOS, I’m safe, Location) | Slip nodes `213:*` family | Band, Open_Mark, honesty text, kicker, coordinates, distance line, Lock_Mark (`quick-components.test.ts`, `quick-slip` tests) | None recorded | No Figma slip variant for Heard Location with distance was compared | Content Tested. Visual **Not compared** |
| Channel word on Heard quick slips (SOS, I’m safe, Location) | `256:240` (text "call"), `256:273` (text "room"), see the note below | Heard SOS, SAFE and LOCATION slips carry no channel word in the meta line (`quick-components.test.ts`) | Figma's meta line shows a channel word. The app shows none on a heard quick slip | The phone listens on every profile at once (`RX_LISTEN_SCOPE` is `"all"`), so the receive path has no real channel to report. Showing the Figma word would print a guess. Heard TEXT slips already show none. Sent quick slips keep the real channel (`slip.mode`), as Sent TEXT slips do | **Intentional deviation** |
| Width 390 px, no overflow | all | Card capped at 100% of its container; slots 304 x 40 and 78 x 95 (scan) | None recorded | | Tested in CSS only. Live 390 px screenshot **Not compared** |

Channel word on Heard quick slips (read with Figma `get_metadata`, file `VDyiOLNBAavxsBHP15j1Sj`; these two nodes are not listed in `docs/figma-source-map.md`):

- `256:240` is the text "call" in the meta line of the Heard Location slip `256:230` in New screen 14. The meta line reads Heard, Hop 1, call, 02:16 PM.
- `256:273` is the text "room" in the meta line of the Heard I’m safe slip `256:266`. The meta line reads Heard, room, 02:12 PM.
- Deviation: the app prints no channel word on a heard SOS, I’m safe or Location slip. Reason: `RX_LISTEN_SCOPE` is `"all"`, so the decoder listens on every profile at once and nothing on the receive path says which profile carried the frame. Heard TEXT slips follow the same rule. A Sent quick slip shows `slip.mode`, the channel the user sent on.
- Future change: to show the real channel on heard slips, the `src/audio` decoder would have to put the decoded profile on the frame event. The UI could then print it. Until then this row stays an intentional deviation.

Strings written by the implementer (not from Figma): none added by this task. The `copy.quick` strings are specified by requirement 15 and tested in `copy.test.ts`.

### Manual checks (not verified, no automated test can show them)

These need a real phone. They are not tasks.

- Geolocation permission prompt on iOS (Safari and installed PWA) and on Android (Chrome): wording, one prompt per tap, a slow answer after the prompt, and denial then re-asking. The e2e tests use a scripted fake position, not the real prompt.
- Real GPS accuracy, time to first fix and the 30 s timeout on hardware, indoors and outdoors.
- Haptic cues for hold start, hold complete, send and receive (only the DOM and `navigator.vibrate` calls are covered by tests, not the feel; iOS has no vibration).
- WebKit and iOS audio: sending and hearing an SOS, I’m safe and Location frames, including the hold on a touchscreen without text selection or the callout menu. Playwright runs Chromium only.
- Screen reader (VoiceOver, TalkBack) reading of the Stamp, the SOS card, the Finding hint and the live-region announcements.
- A side-by-side visual comparison of each row marked **Not compared** with `256:2` and its node at 390 px.
