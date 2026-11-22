# Implementation Plan: crypto (Group Key)

## Overview

Implementation language: TypeScript (the design uses TypeScript throughout). The work runs in this order: frame-protocol amendments, word list, protocol modules (`key-offer`, `check-words`, `group-cipher`), the pure group model with its Key_Store port, the IndexedDB Key_Store and persistence changes, the send and receive paths, UI components and controller wiring, Gallery states, end-to-end and slow tests, Design QA, README, and a final checkpoint.

All 26 correctness properties of the design are required tasks. None carries the `*` marker, including the slow modem test and the Playwright flows.

On Windows, run npm through `npm.cmd` and `npx.cmd` (PowerShell blocks `npm.ps1`). Do not change the execution policy. Do not start dev servers from a task; use `npm.cmd run preview` only through Playwright's own web server config.

Wave note: `src/protocol/index.ts`, `layering.test.ts`, `send-sealed.ts`, `group-model.ts`, `controller.ts` and the shared `*.prop.test.ts` files are written by several tasks, so those tasks sit in different waves of the graph.

## Tasks

- [x] 1. Frame-protocol amendments (Requirements 20 to 22)
  - [x] 1.1 Add `GROUP_KEY_LEN` and `GROUP_NAME_MAX` to the Budget
    - In `src/protocol/budget.ts` add `GROUP_KEY_LEN = 16` and `GROUP_NAME_MAX = 32` with the doc comments of the design
    - Export both from `src/protocol/index.ts`
    - _Requirements: 19.5, 22.5_

  - [x] 1.2 Add `messageKey` to `src/protocol/frame.ts`
    - Add `messageKey(messageId, index)` returning the lowercase hex ID, a colon and the decimal index
    - Make `frameKey(frame)` return `messageKey(frame.header.messageId, frame.header.index)` with an unchanged format
    - Export `messageKey` from `src/protocol/index.ts`
    - _Requirements: 22.9, 8.9, 10.10_

  - [x] 1.3 Extend the budget-constants test in `src/protocol/layering.test.ts`
    - Assert `GROUP_KEY_LEN` equals 16 and is exported by the Protocol_Index
    - Assert `GROUP_NAME_MAX` equals 32 and is exported
    - Leave the other cases of the file unchanged for now (the `subtle` rule changes in task 3.21)
    - _Requirements: 22.5, 19.5_

  - [x] 1.4 Write property test that `messageKey` agrees with `frameKey`
    - Extend `src/protocol/frame.prop.test.ts` with fast-check and `verbose: true`
    - **Property 23: messageKey agrees with frameKey**
    - **Validates: Requirements 8.9, 10.10, 22.9**

  - [x] 1.5 Edit the frame-protocol spec files (docs only)
    - In `.kiro/specs/frame-protocol/requirements.md` and `design.md` make the changes of Requirements 22.1 to 22.4 and 22.7: settle the AAD and tag length, drop the PROVISIONAL wording, replace the `ui-flows` key-screech duties and the QR wording, amend 14.4, update the `crypto` obligation and the collision-math mitigation 3
    - Record `GROUP_KEY_LEN` in Requirement 5.1 and `messageKey` in Requirements 2.11 and 14.5 and the Frame_Codec glossary (22.5, 22.9)
    - Renumber nothing. The word "PROVISIONAL" must appear nowhere in the two files afterwards.
    - Run `validate_spec_format` on both files
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.7, 22.8, 22.9_

  - [x] 1.6 Edit the relay spec files (docs only)
    - In `.kiro/specs/relay/requirements.md` and `design.md` make the changes of Requirement 21.1 to 21.8: Heard_Slip glossary, Requirements 4.3, 4.13, 4.14, 4.15 to 4.17, the forward note, the settled open items, and the Unreadable_Notice glossary
    - Run `validate_spec_format` on both files
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8_

  - [x] 1.7 Edit the ui-shell spec files (docs only)
    - In `.kiro/specs/ui-shell/requirements.md` (and `design.md` where it repeats the same rules) make the changes of Requirement 20.1 to 20.13: Requirements 16.5, 16.3, 16.1, 6.7, 6.2, 6.3, 6.1, 6.10 (new), 5.2, 5.5 to 5.7, 7.5, 14.3, 14.6, 15.1 to 15.4, 4.1, 4.7 and the Well_Limit glossary entry
    - Run `validate_spec_format` on the changed files
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.10, 20.11, 20.12, 20.13_

- [x] 2. Word list and credits
  - [x] 2.1 Create `scripts/gen-word-list.mjs`
    - Takes the path of a downloaded `english.txt`
    - Before writing: check 2048 lines, all distinct, each 3 to 8 lowercase ASCII letters, 2048 distinct first-four-letter prefixes (a 3-letter word is its own prefix)
    - Compute the SHA-256 of the file bytes as read, with no normalisation, and exit non-zero unless it equals `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`
    - On success write `src/protocol/word-list.ts` (`export const WORD_LIST: readonly string[]`, header comment naming the source and "generated, do not edit") and print the `bitcoin/bips` commit given by a `--commit` argument
    - _Requirements: 2.6, 2.7, 2.14_

  - [x] 2.2 Download the list, generate `word-list.ts`, write `CREDITS.md`
    - Download https://raw.githubusercontent.com/bitcoin/bips/master/bip-0039/english.txt to a temp path outside `src/` with `Invoke-WebRequest`, look up the current commit hash of that file in the bitcoin/bips repository, and run the script from task 2.1
    - Create `CREDITS.md` at the repository root with the content of the design section "CREDITS.md and README", with the real commit hash in place of the placeholder
    - Do not commit the downloaded file
    - _Requirements: 2.6, 2.7, 2.8_

  - [x] 2.3 Write `src/protocol/word-list.test.ts`
    - Checks: length 2048, all distinct, 3 to 8 lowercase ASCII letters, no shared first four letters, and the SHA-256 of `WORD_LIST.map((w) => w + "\n").join("")` equals the pinned digest, computed with `crypto.subtle.digest`
    - _Requirements: 2.6, 2.14_

  - [x] 2.4 Link `CREDITS.md` from the README
    - Add the disclosure line of the design to the README list of pre-existing material (next to ggwave and the fonts)
    - _Requirements: 2.8_

- [x] 3. Protocol modules (`src/protocol`)
  - [x] 3.1 Create the WebCrypto test helper
    - Create `src/protocol/test-support/recording-subtle.ts` with `installRecordingCrypto()` (records `importKey`, `encrypt`, `decrypt`, `digest`; forwards to the real `crypto.subtle`; `restore()` via `vi.stubGlobal`) and `failingSubtle(method)` (one method rejects)
    - It sits in a sub-folder so `layering.test.ts` does not scan it
    - _Requirements: 19.7, 23.1_

  - [x] 3.2 Create `src/protocol/key-offer.ts`
    - Export `keyOfferBody`, `parseKeyOffer`, `validGroupNameBytes`, `groupNameFromText`, `groupNameText` and the error types, with the UTF-8 walk, check order and error codes of the design (no `TextDecoder`)
    - Return new arrays that do not alias the input. Never throw.
    - Export from `src/protocol/index.ts`
    - _Requirements: 1.2, 1.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.9, 3.10, 3.11, 19.1, 19.4, 19.5_

  - [x] 3.3 Write unit tests `src/protocol/key-offer.test.ts`
    - UTF-8 vectors: `C0 80`, `ED A0 80`, `F4 90 80 80`, `E2 82`, `80`, valid 2-, 3- and 4-byte names
    - 32 ASCII letters accepted, 11 three-byte characters rejected, empty and control characters, whitespace at the ends, body of 15 and 16 bytes, non-KEY_OFFER frame
    - `groupNameFromText` reason order `EMPTY`, `BAD_CHAR`, `TOO_LONG` and NFC length measured after normalising
    - _Requirements: 1.2, 1.3, 3.3, 3.4, 3.5, 3.9, 3.11_

  - [x] 3.4 Write property test for the KEY_OFFER round trip
    - Create `src/protocol/key-offer.prop.test.ts` with fast-check and `verbose: true`
    - **Property 10: KEY_OFFER round trip**
    - **Validates: Requirements 3.1, 3.2, 3.6, 3.8, 3.10, 23.10**

  - [x] 3.5 Write property test for bad names and bad keys
    - Extend `src/protocol/key-offer.prop.test.ts`, including the `groupNameFromText` reference model
    - **Property 11: Bad names and bad keys are rejected**
    - **Validates: Requirements 1.2, 1.3, 3.3, 3.4, 3.5, 3.9, 3.11, 23.18**

  - [x] 3.6 Create `src/protocol/check-words.ts`
    - Export `checkWords(key, nameBytes)` returning a Promise of a Result, with the digest input, bit reading and error order `BAD_KEY_LENGTH`, `BAD_NAME`, `DIGEST_FAILED` of the design
    - Read `globalThis.crypto.subtle` on every call. Use the name bytes as given. Export from `src/protocol/index.ts`.
    - _Requirements: 2.1, 2.2, 2.5, 2.11, 2.12, 2.15, 19.3, 19.7_

  - [x] 3.7 Write unit tests `src/protocol/check-words.test.ts`
    - One pinned vector (fixed key, fixed name, four expected words)
    - A failing `digest` resolves to `DIGEST_FAILED` and never rejects
    - Key lengths 0, 15, 17 return `BAD_KEY_LENGTH` even with an invalid name
    - _Requirements: 2.3, 2.5, 2.11, 2.15_

  - [x] 3.8 Write property test for check words
    - Create `src/protocol/check-words.prop.test.ts`
    - **Property 9: Check words**
    - **Validates: Requirements 2.1, 2.3, 2.4, 2.5, 2.11, 2.12, 23.9**

  - [x] 3.9 Write property test for digest failures
    - Extend `src/protocol/check-words.prop.test.ts` with `failingSubtle("digest")`
    - **Property 22: WebCrypto failures resolve as Results** (the `checkWords` and `DIGEST_FAILED` part)
    - **Validates: Requirements 2.15, 23.21**

  - [x] 3.10 Create `src/protocol/group-cipher.ts`
    - Export `newGroupKey`, `importGroupKey`, `sealBody`, `openBody` and the error types with the check orders and error codes of the design
    - Use `GROUP_KEY_LEN` and `TAG_LEN` from the Budget, `aadFor` and `ivFor` from the Crypto_Inputs, a 128-bit tag, and `globalThis.crypto.subtle` read on every call. No module state holds a key.
    - Export from `src/protocol/index.ts`
    - _Requirements: 1.5, 1.6, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.9, 9.10, 17.1, 17.2, 17.3, 17.4, 17.8, 19.3, 19.5_

  - [x] 3.11 Write unit tests `src/protocol/group-cipher.test.ts`
    - `newGroupKey` with a good RNG, a short RNG and a non-array RNG (`BAD_RNG`, no fallback)
    - `importGroupKey` result properties (AES-GCM, 128 bits, not extractable, usages), `BAD_KEY_LENGTH`, `IMPORT_FAILED`
    - A body of exactly `TAG_LEN` bytes opens to an empty array; `KEY_OFFER_ENCRYPTED`; two calls with different keys use only their own key
    - _Requirements: 1.5, 1.6, 8.1, 8.5, 9.10, 17.4_

  - [x] 3.12 Write property test for the seal and open round trip
    - Create `src/protocol/group-cipher.prop.test.ts`
    - **Property 1: Seal and open round trip**
    - **Validates: Requirements 8.1, 8.2, 8.3, 9.1, 9.10, 9.11, 23.2**

  - [x] 3.13 Write property test for tamper detection
    - Extend `src/protocol/group-cipher.prop.test.ts` with the seven changes (a) to (g)
    - **Property 2: Tamper is detected**
    - **Validates: Requirements 9.5, 9.12, 17.10, 23.3**

  - [x] 3.14 Write property test for relay invariance
    - Extend the file, using `patchRouting`, `relayWire` and `installRecordingCrypto()` to check that the relay loop makes no `crypto.subtle` call
    - **Property 3: Relay invariance**
    - **Validates: Requirements 9.8, 17.5, 17.9, 23.4**

  - [x] 3.15 Write property test for the wrong key
    - Extend the file with the two opening-key generators
    - **Property 4: Wrong key fails**
    - **Validates: Requirements 9.5, 9.12, 23.5**

  - [x] 3.16 Write property test against a reference AES-GCM call
    - Extend the file; check IV (12 bytes), AAD (10 bytes) and `tagLength` 128 through the recording wrapper
    - **Property 5: Seal output equals a reference AES-GCM call**
    - **Validates: Requirements 8.3, 17.1, 17.2, 17.3, 17.8, 23.6**

  - [x] 3.17 Write property test for the seal length guard
    - Extend the file; plaintexts from capacity plus 1 to 140 bytes; no `crypto.subtle` call
    - **Property 6: Seal length guard**
    - **Validates: Requirements 8.4, 23.17**

  - [x] 3.18 Write property test for totality and check order
    - Extend the file; ranges of Requirement 23.8, including `importGroupKey` and `checkWords` error codes
    - **Property 7: Seal and open are total and check in order**
    - **Validates: Requirements 2.5, 2.11, 8.1, 8.5, 8.6, 9.3, 9.4, 9.6, 9.7, 9.9, 23.8**

  - [x] 3.19 Write property test for IV uniqueness
    - Extend the file; 3 to 50 `sealBody` calls over distinct (message ID, index) pairs
    - **Property 8: IVs never repeat**
    - **Validates: Requirements 17.2, 23.16**

  - [x] 3.20 Write property test for cipher WebCrypto failures
    - Extend the file with `failingSubtle` for `importKey`, `encrypt`, `decrypt`
    - **Property 22: WebCrypto failures resolve as Results** (the `importGroupKey`, `sealBody`, `openBody` part)
    - **Validates: Requirements 8.1, 8.6, 9.5, 9.7, 23.21**

  - [x] 3.21 Change `src/protocol/layering.test.ts` for `subtle`
    - Allow `subtle` and `crypto.subtle` only in `group-cipher.ts` and `check-words.ts`; fail when any other file uses `subtle` or a `crypto` member other than `getRandomValues`; fail when either of the two files is missing
    - Keep `fetch`, `window`, `document`, `XMLHttpRequest`, `WebSocket`, `process`, `Buffer` and `TextDecoder` forbidden everywhere
    - Add `newGroupKey`, `importGroupKey`, `sealBody`, `openBody`, `checkWords`, `keyOfferBody`, `parseKeyOffer` to the function list
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 22.6_

  - [x] 3.22 Checkpoint - protocol modules
    - Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test` and `npm.cmd run test:props`. Fix failures in the work of phases 1 to 3.
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 23.1_

- [x] 4. Group model (`src/ui/model`)
  - [x] 4.1 Extend the tape types and `SheetId`
    - In `src/ui/model/tape.ts` add the slip kinds `locked` and `locked-no-key`, an optional `group` on `sent`, an optional `detail` on `system` slips, `relay` meta on the new kinds, and the notice keys `key-offer`, `key-offer-bad`, `key-offer-same`, `joined`, `left`, `key-not-saved`, `key-may-be-cleared`, `key-gone`, `key-store-corrected`, `send-failed`
    - Add `key-open`, `key-create`, `key-share`, `key-join`, `key-offer` to `SheetId` (in the file that defines it)
    - Keep `npm.cmd run typecheck` passing: give existing exhaustive switches a minimal branch for the new kinds
    - _Requirements: 8.13, 10.2, 10.3, 20.9_

  - [x] 4.2 Create `src/ui/model/key-store-port.ts` and `fake-key-store.ts`
    - Port types `GroupRecord`, `StoreLoad`, `KeyStorePort` (with `askPersist`), `LateResult`, `GuardedKeyStore`, `validateRecord`, `guardKeyStore(port, timer, onLate, limitMs?)` and `KEY_STORE_TIME_LIMIT_MS = 2000`, with the `Timer` type of `persist.ts`
    - Late-result detection in the guard: a new token and a `pending` state per call; the first of port settle or timer moves it to `done` or `timed-out`; a timeout resolves at once as failed (`{ kind: "failed" }` or `false`); a port call that settles (resolves, rejects or throws) while `timed-out` calls `onLate({ token, op })` exactly once and its value is discarded; a Mode_Switch write reports `op: "save"`
    - `load("reconcile")` that times out and settles later calls nothing; `askPersist` uses the same limit, maps a timeout to `"unavailable"` and never raises `late`
    - `fake-key-store.ts` (`createFakeKeyStore`): in-memory record, scripted outcomes `ok`, `fail`, `hang`, `late-commit`, `late-no-commit` for `load`, `save`, `remove`, and `askPersist` answers (`granted`, `declined`, `unavailable`, `hang`); a `late-*` call stays pending until `finishLate(id)`, which for `late-commit` applies the write or delete to the record first and then settles the call; a log of the start and end of every call
    - _Requirements: 14.1, 14.8, 14.9, 14.10, 14.12, 14.17, 14.22_

  - [x] 4.3 Write tests for the port
    - Create `src/ui/model/key-store-port.test.ts` with a fake Timer: a timeout maps to failed, a thrown call counts as failed, a late settle of a timed-out `load`, `save` or `remove` calls `onLate` exactly once with its token and op and its value is never returned, a call that settles in time raises no `late`, a late `load("reconcile")` and a late `askPersist` raise nothing
    - Cover `finishLate` of the fake store: `late-commit` changes the record before the settle, `late-no-commit` leaves it unchanged, the call log records start and end
    - Create `src/ui/model/key-store-port.prop.test.ts` for the record validation property
    - **Property 21: Key record validation**
    - **Validates: Requirements 14.1, 14.9**

  - [x] 4.4 Create `src/ui/model/offers.ts`
    - Export `reduceOffers` and `sameGroup` with the four `heard` rules and the `ignore`, `join-done`, `power-off`, `sheet-closed` events
    - Add `offers.test.ts` with one example per rule
    - _Requirements: 5.1, 5.3, 7.1, 7.2, 7.3, 7.4, 7.7, 7.8_

  - [x] 4.5 Create `src/ui/model/group-model.ts`: view, start and create
    - Define `GroupView`, `SendMode`, `sendModeOf`, `GroupEffects`, `GroupDeps`, `GroupService`
    - Implement `createGroupService` with `start` (load, import, check words, hint rules, `key-gone`) and `create` (validation, replace confirm, memory before disk, `askPersist` once per successful save, `key-not-saved`, `key-may-be-cleared`), `cancelCreate`
    - `GroupEffects` includes `sheetCloseIf(id)` (closes only when that Sheet is the open one), used by the reconcile in task 4.12
    - Wrap the port with `guardKeyStore`, passing the service's own `onLate` handler (a stub until task 4.12). Run store calls through one promise chain.
    - _Requirements: 1.4, 1.7, 1.8, 1.9, 1.10, 1.11, 7.9, 7.10, 11.6, 11.9, 14.2, 14.5, 14.6, 14.7, 14.8, 14.11, 14.13, 14.16_

  - [x] 4.6 Extend `group-model.ts`: offers
    - Add `hearOffer` (offer rules, words computed after the sync decision, `key-offer-bad` on a digest failure), `join` (import, replace, `joined` slip, `JOIN_PATTERN` haptic through the effect, save, hint after save), `ignoreOffer`, `powerOff`
    - `JOIN_PATTERN = [25, 50, 25, 50, 90]`
    - _Requirements: 5.1, 5.3, 5.6, 5.8, 5.9, 6.1, 6.2, 6.3, 6.4, 6.5, 6.10, 7.1, 7.2, 7.4, 7.5, 7.6, 16.4_

  - [x] 4.7 Create `src/ui/model/send-sealed.ts` with `buildKeyScreech`
    - `buildKeyScreech(key, nameBytes, rng?)`: `keyOfferBody`, a new `newMessageId`, `makeFrames` (type 4, encrypted 0, hop 0, ttl 0), `encodeFrame`
    - Add `send-sealed.test.ts` with unit cases: wire at most 60 bytes, a new ID on each call, error passthrough
    - _Requirements: 3.8, 3.12, 4.3, 4.4_

  - [x] 4.8 Extend `group-model.ts`: mode, share and leave
    - Add `setMode` (refused while loading, writing or `txBusy`; revert and `modeError` on a failed write; memory-only move when not persisted), `playScreech` (disabled cases, Call, no slip, reason on error), `askLeave`, `stayInGroup`, `leave` (delete first, forget only on success), `setTxBusy`, `active`
    - _Requirements: 4.3, 4.5, 4.6, 4.8, 4.9, 4.11, 11.13, 11.14, 13.1, 13.2, 13.3, 13.4, 13.6, 13.8, 13.10, 14.14, 14.15_

  - [x] 4.9 Write unit tests `src/ui/model/group-model.test.ts`
    - Examples with the fake store and a fake Timer: start with no record and no hint, start with a hint and no record, load timeout, create then reload, save failure, second Join tap, Escape paths, leave failure, mode write failure, `askPersist` answers, and that `key-may-be-cleared` causes no `vibrate` call
    - _Requirements: 6.4, 11.9, 13.6, 14.6, 14.7, 14.11, 14.12, 14.14, 14.16_

  - [x] 4.10 Write property test for the offer rules
    - Create `src/ui/model/offers.prop.test.ts` using the group service with the fake store
    - **Property 12: Offer rules**
    - **Validates: Requirements 5.1, 5.3, 5.6, 5.7, 5.10, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3, 7.4, 7.7, 7.8, 23.11**

  - [x] 4.11 Write property test for leave and reload
    - Create `src/ui/model/group-state.prop.test.ts`
    - **Property 18: Leave and reload**
    - **Validates: Requirements 7.6, 7.9, 7.10, 13.3, 13.4, 13.6, 14.2, 14.5, 14.6, 14.7, 14.11, 14.13, 23.19**

  - [x] 4.12 Extend `group-model.ts`: reconcile of late store results
    - Follow the design section "Reconcile of late store results" and the `late`, `pumpReconcile` and `reconcile` rows of the transition table
    - Internal state `reconcile: "idle" | "queued" | "running"`, `again`, `opsInFlight`. `opsInFlight` rises when a create or "Join group" passes its guard, a leave starts its delete, or a Mode_Switch write starts; it falls when that operation has settled (for create and join after the save and any follow-up delete of Requirement 7.9; `askPersist` does not count), and then calls `pumpReconcile()`
    - `onLate`: `idle` to `queued`, `queued` stays (merged), `running` sets `again`; then `pumpReconcile()`. No state, slip or sheet change in the handler
    - `pumpReconcile`: start only when `queued` and `opsInFlight === 0`; after a run, `again` queues exactly one more. Create, join, leave and Mode_Switch writes wait in the store lane while a reconcile runs
    - `reconcile`: `snapshot = shownOf(state)`, `store.load("reconcile")`; on `failed` or an `importGroupKey` or `checkWords` error keep everything, no slip; otherwise apply the record (same group: set `locked`, `persisted: true`, `hintSet(name)`, keep its `CryptoKey`; other group: replace, drop the old key, `hintSet(name)`; `none`: drop key and `CryptoKey`, no group, `hintSet(null)`, `leave: "idle"`, `sheetCloseIf("key-share")` in the same view update); `switchPending: false`; `modeError: false` when the position changed
    - State correction slip: when `changed(snapshot, shownOf(state))` (null versus non-null, key bytes, name bytes or `locked` differ) print exactly one System_Slip `key-store-corrected` through `effects.slip` with no `vibrate` and no cue; print nothing when unchanged
    - Never touch the draft, never call `send`, never wait for or cancel `txBusy`
    - Add `settled()`: resolves when no operation, reconcile or queued reconcile remains
    - _Requirements: 11.9, 14.12, 14.17, 14.18, 14.19, 14.20, 14.21, 14.22, 14.23, 14.24, 14.25_

  - [x] 4.13 Write reconcile examples in `src/ui/model/group-model.test.ts`
    - One example per row of the design table "Examples of what a reconcile corrects" (late leave delete committed and not committed, late Mode write to Open, late create save, late join save replacing A with a failed delete, late start load)
    - Key_Share_Sheet closed through `sheetCloseIf("key-share")` in the same view update as the bar change when no group remains; other Sheets and a Pending_Offer untouched
    - A failing or timed-out reconcile load and a record `importGroupKey` rejects keep the shown state and print no slip; a late `load("reconcile")` starts no further reconcile
    - A late result during a create, join, leave or Mode_Switch write waits until it settles; two late results while queued give one reconcile; one while running gives exactly one more
    - `key-store-corrected` causes no `vibrate` call; a reconcile during a Transmit in flight makes no `send` call and leaves the draft unchanged
    - _Requirements: 14.17, 14.18, 14.19, 14.20, 14.21, 14.22, 14.23, 14.24, 14.25_

  - [x] 4.14 Write property test for the late-store reconcile
    - Extend `src/ui/model/group-state.prop.test.ts` with fast-check and `verbose: true`, on the pure group service with `createFakeKeyStore` and a fake `Timer`
    - Generators of the design: per-call outcomes `ok`, `fail`, `late-commit`, `late-no-commit`; "complete a late call" drawn at any point, including during an operation or a reconcile and several in a row; reconcile loads `ok` only; reload builds a new service on the same fake store and runs `start`; 1 to 25 operations from create, join, leave, Mode_Switch move, reload and late completion
    - After every late call has completed, the timer is advanced past every limit and `settled()` has resolved, check (a) to (e) of the property: model equals the record (or no group and Send_Mode Open), `key-store-corrected` iff `changed` and at most one per reconcile with no `vibrate` and no `connectUntil` change, no `left` slip while the store held a record, no reconcile load overlapping another reconcile load or a create, join, leave or Mode_Switch write (from the fake store's call log), draft unchanged and no `send` from a reconcile
    - **Property 26: Late store results reconcile to the record**
    - **Validates: Requirements 14.12, 14.17, 14.18, 14.19, 14.20, 14.21, 14.23, 14.24, 14.25, 23.22**

- [x] 5. Key_Store and persistence
  - [x] 5.1 Create `src/ui/key-store.ts`
    - `createKeyStore(env?)` implementing `KeyStorePort` over IndexedDB `dialtone.v1` version 1, store `group`, key `"active"`; open per call; commit on the transaction `complete` event; a corrupt record is deleted and reported `none`; `locked` missing loads as true; `askPersist` maps absent, rejecting, true, false to `unavailable`, `unavailable`, `granted`, `declined`
    - It is the only non-test file that names `indexedDB`. Never throws.
    - _Requirements: 14.1, 14.8, 14.9, 14.10, 14.13, 19.8, 19.9_

  - [x] 5.2 Write `src/ui/key-store.test.ts` with a hand-written `IDBFactory` stub
    - A replace is one readwrite transaction (`put` on `"active"`) resolved at `complete`; open error, `onblocked` and a missing factory resolve as failed; a corrupt record is reported `none` and a delete is attempted; `askPersist` mapping; a record with no `locked` loads Locked
    - _Requirements: 14.8, 14.9, 14.10, 14.13_

  - [x] 5.3 Add the Group_Hint to flags in `persist.ts` and the reducer
    - `SavedFlags.groupHint`: kept only when it passes `validGroupNameBytes`, otherwise null; written with the flags whatever `PERSIST_ENABLED` is
    - Add `groupHint` to `UiState.flags` and the reducer event `group-hint`
    - _Requirements: 14.5, 20.10_

  - [x] 5.4 Amend slip validation and storage in `persist.ts`
    - Apply the load table of the design: `locked`, `locked-no-key`, `sent` with `group`, `detail`, the new notice keys, array-valued fields drop the slip, `locked-no-key` never keeps `text`, `passedOn` only when true; `storedSlip` drops `relay` for the new kinds
    - Update `persist.test.ts` and `persist.prop.test.ts` for the new flag field, kinds and keys
    - _Requirements: 20.9, 20.10, 20.13_

  - [x] 5.5 Accept the `key-store-corrected` notice in `persist.ts`
    - Add `key-store-corrected` to the System notice keys accepted on load; like `key-may-be-cleared` it carries no `detail`, and a stored `detail` on it is ignored without dropping the slip
    - Extend `persist.test.ts`: a stored `key-store-corrected` slip loads with no `detail`, one with a stored `detail` loads without it, an unknown notice key is still dropped
    - _Requirements: 14.18, 20.9, 20.13_

  - [x] 5.6 Write property test for stored group slips and the hint
    - Extend `src/ui/model/persist.prop.test.ts`; the generated System slips include `key-may-be-cleared` and `key-store-corrected`
    - **Property 24: Stored group slips and hint load safely**
    - **Validates: Requirements 20.9, 20.10, 20.13**

- [x] 6. Send path and receive path
  - [x] 6.1 Make the limit, meter and airtime request mode-aware
    - `meter.ts`: `wellLimit(mode = "open")` from `plaintextCapacity`; `draft.ts`: `draftView(text, mode = "open")` with `wireLength` plus `TAG_LEN` when Locked
    - Update `meter.test.ts` and `draft.test.ts`; the default argument keeps existing cases valid
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.7, 12.10, 20.4, 20.11_

  - [x] 6.2 Write property test for limit, meter and airtime
    - Extend `src/ui/model/draft.prop.test.ts`, spying on `plaintextCapacity`
    - **Property 20: Limit, meter and airtime follow the Send_Mode**
    - **Validates: Requirements 11.5, 11.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 20.4**

  - [x] 6.3 Add `buildSealedWire` to `send-sealed.ts`
    - Order: `EMPTY`/`TOO_LONG` before any other call, one chunk, up to `ID_ATTEMPTS = 3` ID draws with a `messageKey` check against `seen`, `sealBody`, `makeFrames` (type 0, encrypted, hop 0, ttl `SEND_TTL`), `encodeFrame`
    - Extend `send-sealed.test.ts`: wire length `N + 12 + 16`, `ID_FAILED` after three collisions, `SEAL_FAILED` passthrough with no open fallback
    - _Requirements: 8.7, 8.8, 8.9, 8.10, 8.12, 8.14, 8.15_

  - [x] 6.4 Write property test for the locked send length guard
    - Create `src/ui/model/send-sealed.prop.test.ts` with spies on `newMessageId`, `sealBody`, `crypto.subtle`, `makeFrames`, `encodeFrame`
    - **Property 13: Locked send length guard**
    - **Validates: Requirements 8.8, 12.6, 12.8, 23.7**

  - [x] 6.5 Write property test for the sealed send
    - Extend `src/ui/model/send-sealed.prop.test.ts`
    - **Property 14: Sealed send**
    - **Validates: Requirements 8.7, 8.9, 8.10, 8.12, 8.15, 23.14**

  - [x] 6.6 Add `classifyFrame` and `commitSealed` to `src/ui/model/receive.ts`
    - Implement the sync classifier (own echo, dedupe with `messageKey`, `markSeen` before any async work) and the pure commit (Locked slip, Locked_No_Key slip, multi-frame partial and `closed` list capped at `CLOSED_MAX = 64`, no `TextDecoder` on an unopened body, `holdsWire`)
    - Keep `receiveFrame` for open frames. Update `receive.test.ts` and `receive.prop.test.ts`: KEY_OFFER and encrypted TEXT no longer print `unreadable`.
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.10, 10.11, 10.12, 10.13, 21.2_

  - [x] 6.7 Write property test that an unopened body never leaks
    - Extend `src/ui/model/receive.prop.test.ts`
    - **Property 15: An unopened body never leaks**
    - **Validates: Requirements 10.3, 10.5, 10.11, 10.13, 23.12**

  - [x] 6.8 Add the `frame-heard` event to the reducer
    - `reducer.ts`: `{ type: "frame-heard"; now }` sets `connectUntil = now + CONNECT_HOLD_MS` when power is on; extend the `slip` case through one helper `holdsConnect(kind)` for `heard`, `locked`, `locked-no-key`
    - Update `reducer.test.ts` and `status.test.ts`: MR, RD and `CONNECT` during the hold, power off changes nothing
    - _Requirements: 16.1, 16.2_

  - [x] 6.9 Make Locked slips and `key-offer` relay-aware in `relay-view.ts`
    - `relayable` is true also for `locked`, `locked-no-key` and the `key-offer` System slip; the `key-offer` slip gets the reason `key-offer` and never an action
    - Update `relay-view.test.ts` and `relay-view.prop.test.ts`
    - _Requirements: 5.4, 21.1, 21.3, 21.7, 21.8_

  - [x] 6.10 Checkpoint - model, storage, send and receive
    - Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test` and `npm.cmd run test:props`. Fix failures in phases 4 to 6.
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 23.1_

- [x] 7. UI components and controller wiring
  - [x] 7.1 Move the switch recipes into shared tokens
    - In `tokens.css` add `--switch-track-fill`, `--switch-track-inset`, `--switch-thumb-fill`, `--switch-thumb-shadow`; make `channel-switch.css` use them with no visual change
    - Check `e2e/chassis.spec.ts` expectations still hold
    - _Requirements: 11.12_

  - [x] 7.2 Add the group strings to `src/ui/copy.ts`
    - Add `copy.group` with every string of the design copy table (bar, mode, transmit names, sheets, create, share, leave, join, offer, notices, slip marks); notices take a name argument where the table says so
    - Include `notices["key-store-corrected"]` with the text "This phone's saved group key changed after a delay. The key bar now shows what is saved." (no name argument) and add it to the `NoticeKey` union
    - Take Figma strings from the nodes named in the table (`get_design_context` when the text is not in the repo)
    - _Requirements: 14.18, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_

  - [x] 7.3 Write the source-scan tests in `src/ui/scan.test.ts`
    - The strings of 15.1, 15.3, 15.7 appear as literals only in `copy.ts`; the copy has none of the banned words or phrases; `indexedDB` only in `key-store.ts`; no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` and no `http://` or `https://` text in the group files
    - _Requirements: 15.5, 15.6, 15.9, 19.8, 19.9_

  - [x] 7.4 Create `CheckWords` component
    - `src/ui/components/CheckWords.tsx` and css: four upper-case chips in `--phosphor` on glass, one `role="img"` accessible name "Check words: A, B, C, D", nothing for fewer than four words
    - Add `CheckWords.test.ts` (markup)
    - _Requirements: 2.9, 2.10, 2.13_

  - [x] 7.5 Create `ModeSwitch` component
    - `ModeSwitch.tsx` and css: `role="switch"`, `aria-checked`, label "Locked" or "Open", 304 by 44 row, 56 by 28 track and 24 px thumb from the shared tokens, disabled look at opacity 0.55, `aria-describedby` for the reason and the failure text, spring slide and reduced-motion jump
    - Add `ModeSwitch.test.ts` (role, name, 44 px target, Enter and Space, failure text outside the button)
    - _Requirements: 11.12, 11.14, 14.14, 16.5_

  - [x] 7.6 Build the `GroupKeyBar` variants
    - The `loading` state draws the open padlock of the Open state (the same asset as Open and Held open, Figma icon frame `318:62`, 18 px at (14, 18)) at opacity 0.4, then two `--glass-hi` skeleton bars (96 by 10 and 140 by 8, radius 2, gap 4) and the "Key" mini key disabled at opacity 0.55; no text, Group_Name, check words or Mode_Switch. No new icon asset.
    - Extend `GroupKeyBar.tsx` and css with `loading`, `open`, `locked` (with switch), `held-open` and the Gallery-only `showSwitch: false` layout, with the sizes of the design table (54, 54, 118, 118, 66.05), group name ellipsis and full accessible name, `role="group"` and `aria-busy` while loading
    - Add `GroupKeyBar.test.ts`, including that `loading` uses the same padlock asset as `open` at opacity 0.4 and a disabled "Key" button
    - _Requirements: 11.1, 11.2, 11.3, 11.8, 11.10, 11.11, 16.5_

  - [x] 7.7 Create the five key Sheets
    - `src/ui/components/KeySheets.tsx`: `key-open`, `key-create`, `key-share`, `key-join`, `key-offer` on the existing Sheet shell, with the contents, buttons and disabled reasons of the design table; focus starts on "Ignore" in the offer sheet; "Join group" disabled until words are known; Escape and scrim take the secondary-button path; no key byte in any attribute or text
    - Add `KeySheets.test.ts`
    - _Requirements: 1.1, 1.3, 1.7, 4.2, 4.5, 4.6, 5.2, 5.5, 5.11, 5.12, 6.6, 6.8, 6.9, 7.2, 7.5, 13.1, 13.2, 13.6, 13.10, 15.1, 15.2, 15.3, 15.7, 16.5, 16.6, 16.7_

  - [x] 7.8 Render Locked slips, Lock_Mark and Open_Mark
    - `Slip.tsx`: `locked` and `locked-no-key` kinds, Lock_Mark on `locked` and sealed `sent` slips, Open_Mark on open Heard slips while a group exists (`groupHeld` prop from `Tape`), accessible name "Locked message", no `--phosphor` and no red
    - Show the full no-key text only when `relayView` is `action`, otherwise the short text
    - Update `Slip.test.ts` and `Tape.test.ts`
    - _Requirements: 8.13, 10.2, 10.3, 10.4, 10.8, 10.9, 16.8, 21.8_

  - [x] 7.9 Wire the group service and the send path in `controller.ts`
    - Add `UiState.group` (`GroupView`) and the reducer event `group-view`; create the group service with the Key_Store (or `null`), call `start()`, pass `groupHint`, effects and the `JOIN_PATTERN`
    - `transmit()` as in the design: read the mode once, async sealed build, `setTxBusy`, `send-failed` notice on build errors, Sent slip with `group`, `markSeen` after ok; `transmitState` disabled while the load is pending
    - Implement the `sheetCloseIf(id)` effect so a reconcile that leaves no group closes an open Key_Share_Sheet in the same render as the bar change; print `key-store-corrected` through the slip path with no `cue()` and no haptic
    - `syncAirtime` after every `group-view`; sheet close routing (`key-offer` to ignore, `key-create` to cancel, `key-share` to stay); `offerSheetSync`; power-off drops the offer
    - Update the existing controller tests: pass `keyStore: null` unless a case needs the fake store
    - _Requirements: 1.11, 4.7, 4.9, 4.12, 5.3, 5.8, 8.13, 8.14, 8.16, 8.17, 11.5, 11.6, 11.7, 11.15, 12.4, 13.9, 14.2, 14.18, 14.25, 16.4, 16.7, 20.4, 20.12_

  - [x] 7.10 Wire the ordered receive queue and key offers in `controller.ts`
    - Frame branch with `classifyFrame`, `enqueue` (work starts at once, slips print in arrival order, a rejected job does not block later ones), a `ControllerDeps.open` seam, `frame-heard` and one haptic at arrival for sealed frames and KEY_OFFERs, `onKeyOffer` rules, no second haptic when a locked slip prints
    - Store Held_Wires for locked slips; `passOn` is unchanged and calls no cipher function
    - _Requirements: 5.1, 5.4, 5.6, 5.7, 5.10, 10.1, 10.2, 10.3, 10.6, 10.7, 10.10, 10.11, 10.12, 10.13, 10.14, 16.1, 16.2, 17.5_

  - [x] 7.11 Wire the live Screen and Device
    - `Screen.tsx` and `Device.tsx`: pass the bar (every power state, never an empty slot), the Mode_Switch, the five Sheets and their actions, the Transmit accessible name, the mode-aware meter and "Listen for key" (`setListening(true)` once, power and microphone reasons)
    - Keep `SosButton` and `QuickKeys` unmounted
    - _Requirements: 6.7, 6.8, 6.9, 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 11.11, 11.13, 12.3, 20.6_

  - [x] 7.12 Write controller examples with the fake transport and fake store
    - Create then reload; second tap on "Join group"; Escape and scrim paths; screech disabled on Call and while sending, no slip for a screech; join haptic differs from send and receive; Transmit disabled until the load ends; no `frame-heard` hold when power is off; pass-on of a locked slip makes no `crypto.subtle` call
    - Late leave delete that committed: after the reconcile the Key_Share_Sheet is closed and the bar is Open in the same render, one `key-store-corrected` slip, no LED, Status_Window or haptic change, draft unchanged
    - _Requirements: 4.5, 4.6, 4.9, 6.4, 11.6, 14.18, 14.23, 14.25, 16.1, 16.2, 16.4, 17.5_

  - [x] 7.13 Write property test for ordered, once-only receive
    - Extend `src/ui/model/receive.prop.test.ts` using the controller `open` seam to complete `openBody` promises in random order
    - **Property 16: Ordered, once-only receive**
    - **Validates: Requirements 10.1, 10.2, 10.6, 10.8, 10.10, 10.12, 10.14**

  - [x] 7.14 Write property test for the mode switch
    - Extend `src/ui/model/group-state.prop.test.ts` with send and receive-sealed-frame operations
    - **Property 19: Mode switch**
    - **Validates: Requirements 8.17, 10.14, 11.12, 11.13, 11.14, 14.14, 14.15, 23.20**

  - [x] 7.15 Write property test that no key is stored outside the Key_Store
    - Create `src/ui/group-storage.prop.test.ts` with recording stubs for `localStorage`, the Cache API (a trap), IndexedDB, `console` and `askPersist` answers
    - **Property 17: No key outside the Key_Store**
    - **Validates: Requirements 5.9, 14.4, 14.8, 14.16, 23.13**

  - [x] 7.16 Extend the contrast test
    - In `src/ui/styles/contrast.test.ts` add `GROUP_KEY_PAIRS` with every row of the design contrast table in both token modes, each pair named in its test title, plus checks that `.sheet` still uses `--plate-hi` and `--plate` and `.sheet-body` uses `--ink-2`
    - _Requirements: 16.9_

  - [x] 7.17 Checkpoint - UI and controller
    - Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test` and `npm.cmd run test:props`. Fix failures in phase 7.
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 23.1_

- [x] 8. Gallery and Source_Map
  - [x] 8.1 Add the sheet, bar, switch, check-word and slip Gallery names
    - In `gallery.ts` add `key-open`, `key-create`, `key-share`, `key-join`, `key-offer`, `group-bar-open`, `group-bar-loading`, `group-bar-locked-switch`, `group-bar-held-open`, `group-bar-locked`, the four `mode-switch-*` names, `check-words`, `locked-slip`, `locked-no-key-slip`, with a `group: GroupView` extra and fixtures from the design ("Shelter B", `abandon`, `ability`, `able`, `about`)
    - No Key_Store, `localStorage`, `newGroupKey` or `send` call from any Gallery name
    - _Requirements: 18.1, 18.2, 18.3, 18.9_

  - [x] 8.2 Add the New screen Gallery names
    - Add `group-screen-07` to `group-screen-13` for Figma `249:2` to `255:2` (screens 07 to 11 are 390 by 844 with the device under a 45% scrim and the sheet docked; 12 and 13 are full frames)
    - _Requirements: 18.1, 18.2, 18.3, 18.9_

  - [x] 8.3 Update the Gallery tests
    - Every new name resolves and is unique; fixtures use a Valid_Group_Name and words that are in `WORD_LIST`; rendering a name makes no Key_Store, `localStorage`, `newGroupKey` or `send` call; `gallery-only.test.ts` lists only `relayed`, `sos`, `location`, `safe` now; update `e2e/gallery.spec.ts` for the new names
    - _Requirements: 18.1, 18.2, 18.3, 18.9_

  - [x] 8.4 Update `docs/figma-source-map.md`
    - List every node of Requirement 18.1 with size, status build (spec crypto) and Gallery name; mark `270:375` Gallery-only; record the bar heights read from Figma; remove the items from "Deferred items"; keep `270:421` and `256:2` deferred
    - _Requirements: 18.4_

- [x] 9. Slow modem test and end-to-end flows
  - [x] 9.1 Write the slow modem property
    - Create `src/audio/group-channel.slow.test.ts` (imports only `src/audio` and `src/protocol`), at most 20 runs per profile; accept an equal frame that opens to the sent text, a decode error or no result; fail on any frame that opens to different text. Confirm it runs under `npm.cmd run test:slow`.
    - **Property 25: A sealed frame survives the modem or is rejected (slow)**
    - **Validates: Requirements 23.15**

  - [x] 9.2 Write the Playwright group flow `e2e/group.spec.ts`
    - Against `npm.cmd run preview` (via the Playwright config): power on, create a group, see the Share sheet and four check words, transmit a locked message and see the Sent slip with the Lock_Mark, move the Mode_Switch to Open and back, reload and see the group restored, leave through the confirm and see the open bar
    - _Requirements: 1.4, 4.2, 8.13, 11.13, 13.3, 13.4, 14.2, 19.10_

  - [x] 9.3 Write the Playwright join flow with a fake mic
    - Build a fixture WAV of a KEY_OFFER frame with the existing fixture build approach used by `e2e/fake-mic.spec.ts`; heard offer opens the Key offer sheet with the words; "Ignore" leaves the group unchanged; a second hearing of a new screech and "Join group" joins and shows the Locked bar; reload keeps the group
    - Extend `e2e/helpers.ts` only if a helper is missing
    - _Requirements: 5.1, 5.2, 6.1, 6.3, 6.5, 14.2_

  - [x] 9.4 Extend the offline e2e
    - In `e2e/offline.spec.ts`, with the network off after one load: create a group, transmit a Sealed_Frame of type TEXT, reopen it with the same key through the test seam, leave after the confirm, and check no network request was made
    - _Requirements: 19.10_

- [x] 10. Design QA
  - [x] 10.1 Compare every group Gallery name with Figma and record the result
    - For each Gallery name of Requirement 18.1 take a Figma `get_screenshot` at 2x or more and a Playwright screenshot from `npm run dev` at 390 by 844 (run the dev server through a background process, then stop it)
    - Record in `docs/ui-design-qa.md` the Gallery name, node id, each difference, and the fix or reason; list the approved exceptions of 18.7; list unfixed differences as open items; include the Mode_Switch_Failure_Text placement and the thumb shadow spread as open items
    - Compare the Loading state (`318:60`) with Figma like every other state: the open padlock at opacity 0.4
    - Fix differences that are not exceptions
    - _Requirements: 11.8, 18.5, 18.6, 18.7, 18.8_

- [x] 11. README
  - [x] 11.1 Document the group key in the README
    - Add a short section: what a locked message protects and what it does not (anyone who hears the key screech can join, anyone with the unlocked phone can read the key, no sender identity, listeners learn that a message was sent, the 1,000,000-message limit per key and that nothing counts or enforces it), key screech only in the room, QR sharing deferred; keep the BIP-39 credit link
    - Do not mention radio, walkie-talkie or internet calls; no `docs/kiro-journal.md` edit (the sibling specs have none)
    - _Requirements: 2.8, 15.1, 15.3, 17.6, 17.7_

- [x] 12. Final checkpoint
  - [x] 12.1 Run everything in order and report
    - Run each of these in order; each must pass before the next: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test`, `npm.cmd run test:props`, `npm.cmd run test:slow`, `npm.cmd run test:e2e`
    - Fix every failure in the crypto work. If `test:e2e` crashes natively (no output, exit code -1073740791), rerun it once and report whether it crashed on both runs.
    - Report a results table: command, pass or fail, counts of files and tests passed, failed, skipped. State that `group-channel.slow.test.ts` ran under `test:slow`. List decisions made that the user did not ask for. Do not commit anything.
    - _Requirements: 19.2, 19.10, 23.1, 23.15_

## Notes

- All test tasks are required, including the slow modem test (9.1) and the Playwright flows (9.2 to 9.4). Each property task names its design property number.
- Tasks 1.5 to 1.7 are docs-only edits of other specs, as Requirements 20 to 22 demand. Each ends with `validate_spec_format`.
- `buildKeyScreech` (4.7) is created before `buildSealedWire` (6.3) because the group service plays the key screech; both live in `send-sealed.ts`.
- The `subtle` rule change in `layering.test.ts` waits for task 3.21, after both WebCrypto modules exist.
- The late-store reconcile is split across late detection in the guard and the fake store (4.2, 4.3), the reconcile queue and state correction in the group model (4.12, 4.13), the required Property 26 test (4.14), the persist validation of `key-store-corrected` (5.5), its copy (7.2) and the controller's `sheetCloseIf` and quiet slip (7.9, 7.12).
- The Loading bar reuses the open padlock asset at opacity 0.4 (7.6); Design QA compares it with Figma like any other state (10.1).
- Each task references specific requirements for traceability.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.5", "1.6", "1.7", "2.1", "3.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.2"] },
    { "id": 2, "tasks": ["1.4", "2.3", "2.4", "3.2"] },
    { "id": 3, "tasks": ["3.3", "3.4", "3.6"] },
    { "id": 4, "tasks": ["3.5", "3.7", "3.8", "3.10"] },
    { "id": 5, "tasks": ["3.9", "3.11", "3.12", "3.21"] },
    { "id": 6, "tasks": ["3.13"] },
    { "id": 7, "tasks": ["3.14"] },
    { "id": 8, "tasks": ["3.15"] },
    { "id": 9, "tasks": ["3.16"] },
    { "id": 10, "tasks": ["3.17"] },
    { "id": 11, "tasks": ["3.18"] },
    { "id": 12, "tasks": ["3.19"] },
    { "id": 13, "tasks": ["3.20"] },
    { "id": 14, "tasks": ["3.22"] },
    { "id": 15, "tasks": ["4.1", "4.2", "4.4", "4.7", "6.1"] },
    { "id": 16, "tasks": ["4.3", "4.5", "6.2", "6.3", "6.6", "6.8", "6.9"] },
    { "id": 17, "tasks": ["4.6", "6.4", "6.7"] },
    { "id": 18, "tasks": ["4.8", "6.5"] },
    { "id": 19, "tasks": ["4.9"] },
    { "id": 20, "tasks": ["4.10", "4.11", "5.1", "5.3"] },
    { "id": 21, "tasks": ["4.12", "5.2", "5.4"] },
    { "id": 22, "tasks": ["4.13", "5.5"] },
    { "id": 23, "tasks": ["4.14", "5.6"] },
    { "id": 24, "tasks": ["6.10"] },
    { "id": 25, "tasks": ["7.1", "7.2"] },
    { "id": 26, "tasks": ["7.3", "7.4", "7.5"] },
    { "id": 27, "tasks": ["7.6", "7.7", "7.8"] },
    { "id": 28, "tasks": ["7.9"] },
    { "id": 29, "tasks": ["7.10"] },
    { "id": 30, "tasks": ["7.11"] },
    { "id": 31, "tasks": ["7.12", "7.13", "7.14", "7.15", "7.16"] },
    { "id": 32, "tasks": ["7.17"] },
    { "id": 33, "tasks": ["8.1", "9.1", "9.2", "9.3", "9.4"] },
    { "id": 34, "tasks": ["8.2"] },
    { "id": 35, "tasks": ["8.3", "8.4"] },
    { "id": 36, "tasks": ["10.1", "11.1"] },
    { "id": 37, "tasks": ["12.1"] }
  ]
}
```
