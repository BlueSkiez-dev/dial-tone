# Design Document: crypto (Group Key)

## Overview

Group Key lets a few phones in one room share a 16-byte AES-128-GCM key over sound and then send messages that only phones holding the key can read. This design covers four things: the pure protocol modules (`group-cipher`, `check-words`, `key-offer`, the Word_List), a group model that decides every transition and the order of its side effects, the IndexedDB Key_Store, and the changes to the send path, the receive path, the Tape, the Sheets and the Group_Key_Bar. It adds no frame header byte. It reuses `aadFor`, `ivFor`, `TAG_LEN`, `plaintextCapacity`, `newMessageId`, `makeFrames`, `encodeFrame`, `decodeFrame`, `relayWire` and the KEY_OFFER body layout that `frame-protocol` already defines.

What the code looks like after this spec:
- `src/protocol` gains `group-cipher.ts`, `check-words.ts`, `key-offer.ts` and `word-list.ts`. They run in Node under Vitest. Only `group-cipher.ts` and `check-words.ts` may touch `crypto.subtle`.
- `src/ui/model` gains `group-model.ts` (the group state machine and service), `offers.ts` (the pure offer rules of Requirements 5 to 7), `key-store-port.ts` (the port, the time limit and record validation) and `send-sealed.ts`. `receive.ts`, `persist.ts`, `reducer.ts`, `tape.ts`, `draft.ts`, `meter.ts`, `relay-view.ts` and `gallery.ts` change.
- `src/ui/key-store.ts` is the only file that names `indexedDB`.
- `src/ui/controller.ts` wires the group service, the ordered receive queue and the mode-aware send path.
- Components: `GroupKeyBar` (today Gallery-only, with `open` and `locked`) gets the live states Loading, Open, Locked with switch and Held open, plus the Gallery-only Locked layout without a switch. A new `ModeSwitch`, a `CheckWords` chip row, five Sheet contents, and `Slip` learns Locked_Slip, Locked_No_Key_Slip, the Lock_Mark and the Open_Mark.
- `src/protocol/frame.ts` gains `messageKey(messageId, index)`, and `frameKey` delegates to it.

Decisions in this design:

| Decision | Choice | Why |
|---|---|---|
| WebCrypto access | `group-cipher.ts` and `check-words.ts` read `globalThis.crypto.subtle` on every call and cache nothing | Requirement 19.7 allows only the global `crypto`. A test that replaces `globalThis.crypto` with a recording wrapper then sees every call. |
| Secrets in the UI | Raw key bytes, the `CryptoKey` and the name bytes stay inside the group service. `UiState` holds only a `GroupView` (name, check words, flags). | Components can never print key bytes (Requirements 5.5, 5.11, 14.4). |
| Async work | WebCrypto calls are async. Slips are printed through an ordered queue; the work behind each slip starts at once. | The transport's frame handler stays synchronous and slips never print out of arrival order (Requirement 10.10). |
| Store time limit | One wrapper, `guardKeyStore`, applies the 2,000 ms limit to any `KeyStorePort`. The group service always wraps the port it is given. | One timer, one place, injectable in Node tests (Requirements 11.9, 14.12). |
| Late store results | The guard keeps a token per call. A call that settles after its limit raises a `late` event instead of being dropped. The group service then runs one reconcile: re-read the record and make the shown group match it. | The stored record is the truth; the phone must not keep showing a state the store contradicts (Requirements 14.17 to 14.25). |
| Schema version | The IndexedDB database version (1) is the schema version. The record has no `v` field. | Requirement 14.1 lists the record fields and says "only". |
| Check-word hash | SHA-256 through `crypto.subtle.digest` (async) | No hand-written hash. The words are computed once per group or offer and kept in the state, so rendering stays synchronous. |
| Bar heights | Loading 54, Open 54, Locked with switch 118, Held open 118 (Locked without switch 66.05, Gallery only). All read from Figma with `get_metadata`. | See "Figma reference". |
| Heard hold | A new reducer event `frame-heard` sets the same `connectUntil` hold a Heard slip sets | See "Receive path", "The frame-heard hold". |
| Eviction | After a create or join save succeeds, the Key_Store calls `navigator.storage.persist()` once and returns the answer. A `false` answer prints one quiet `key-may-be-cleared` slip. | Requirements 14.8 and 14.16. |
| `messageKey` | New function in `src/protocol/frame.ts`, exported by the Protocol_Index. `frameKey` delegates to it. A `frame-protocol` amendment (Requirement 22.9). | The send path needs a Message_Key before a frame exists. |

## Architecture

```mermaid
graph TD
    subgraph P[src/protocol - pure, Node]
        GC[group-cipher.ts: newGroupKey, importGroupKey, sealBody, openBody]
        CW[check-words.ts: checkWords]
        WL[word-list.ts: WORD_LIST]
        KO[key-offer.ts: keyOfferBody, parseKeyOffer, validateGroupName]
        BU[budget.ts: GROUP_KEY_LEN, GROUP_NAME_MAX]
        FC[frame-crypto-inputs.ts: aadFor, ivFor]
        RL[relay.ts: relayWire, hasSeen, markSeen]
        GC --> FC
        GC --> BU
        CW --> WL
        CW --> KO
        KO --> BU
    end
    subgraph M[src/ui/model - pure, Node]
        GM[group-model.ts: createGroupService]
        OF[offers.ts: reduceOffers]
        KP[key-store-port.ts: KeyStorePort, guardKeyStore, validateRecord]
        SS[send-sealed.ts: buildSealedWire, buildKeyScreech]
        RV[receive.ts: classifyFrame, commitSealed]
        RD[reducer.ts: UiState.group]
        GM --> OF
        GM --> KP
    end
    subgraph U[src/ui]
        KS[key-store.ts: IndexedDB glue]
        CT[controller.ts: ordered receive queue, group wiring]
        CP[components: GroupKeyBar, KeySheets, CheckWords, Slip]
        PS[persist.ts: groupHint flag]
    end
    CT --> GM
    CT --> RV
    CT --> SS
    GM -->|GroupView| RD
    KS -.implements.-> KP
    CP --> RD
    SS --> GC
    RV --> GC
    GM --> GC
    GM --> CW
    GM --> KO
    CT --> TR[UiTransport.send]
```

Layering follows `structure.md`. `src/protocol` imports only siblings. `src/ui/model` imports `src/protocol` only through `index.ts` and imports no DOM and no Preact. Only `src/ui/key-store.ts` and `src/ui/main.tsx` touch IndexedDB and `navigator.storage`. `src/audio` is unchanged.

### Receive path (sealed types 0 to 3)

```mermaid
sequenceDiagram
    participant T as UiTransport
    participant C as controller (sync handler)
    participant R as classifyFrame (sync)
    participant W as openBody (async work)
    participant Q as ordered queue
    participant S as store (tape)
    T->>C: frame event (frame, wire, ownEcho)
    C->>R: classifyFrame(receive, event)
    R-->>C: next seen state, action
    Note over C: markSeen already done, so a copy that<br/>arrives while openBody is pending is dropped
    C->>W: start openBody with the key held now
    C->>Q: enqueue(seq n, promise of work)
    W-->>Q: plaintext or error (any order)
    Q->>S: print slip n only after slip n-1 is printed
```

### Group state

```mermaid
stateDiagram-v2
    [*] --> Loading
    Loading --> NoGroup: load none, failed or timeout
    Loading --> Locked: record loaded, locked true or missing
    Loading --> HeldOpen: record loaded, locked false
    NoGroup --> Locked: create or join
    Locked --> HeldOpen: Mode_Switch to Open, write ok
    HeldOpen --> Locked: Mode_Switch to Locked, write ok
    Locked --> Locked: create or join replaces the group
    HeldOpen --> Locked: create or join replaces the group
    Locked --> NoGroup: leave, delete ok
    HeldOpen --> NoGroup: leave, delete ok
    Locked --> Locked: leave, delete failed
    HeldOpen --> HeldOpen: leave, delete failed
    Locked --> NoGroup: reconcile, store holds no record
    HeldOpen --> NoGroup: reconcile, store holds no record
    NoGroup --> Locked: reconcile, record locked true
    NoGroup --> HeldOpen: reconcile, record locked false
    Locked --> HeldOpen: reconcile, record locked false
    HeldOpen --> Locked: reconcile, record locked true
```

A reconcile can also replace one group with another of the same switch position, when the record holds a different key or name than the phone shows.

## Components and Interfaces

### 1. Protocol modules (`src/protocol`)

#### budget.ts additions

```ts
/** Group_Key length in bytes (AES-128). */
export const GROUP_KEY_LEN = 16;
/** Longest Valid_Group_Name in UTF-8 bytes (design parameter). */
export const GROUP_NAME_MAX = 32;
```

`GROUP_KEY_LEN` is the number 16 once, here. `group-cipher.ts` uses `GROUP_KEY_LEN` and `TAG_LEN` and never writes 16 (Requirement 17.1). `index.ts` exports both constants (Requirement 19.5). The `layering.test.ts` budget-constants test adds `GROUP_KEY_LEN: 16` (Requirement 22.5). A KEY_OFFER with a 32-byte name is 12 + 16 + 32 = 60 bytes, about 5.8 s of airtime (0.096 s per byte). The size table of `frame-protocol` does not change.

#### group-cipher.ts

```ts
import type { Frame, FrameHeader, Result, ErrorOf } from "./types";

export type NewGroupKeyErrorCode = "BAD_RNG";
export type ImportErrorCode = "BAD_KEY_LENGTH" | "IMPORT_FAILED"; // IMPORT_FAILED: WebCrypto importKey rejected (Requirement 8.1)
export type SealErrorCode =
  | "BAD_ID_LENGTH" | "BAD_TYPE" | "BAD_FRAME_INDEX"
  | "KEY_OFFER_ENCRYPTED" | "PLAINTEXT_TOO_LONG" | "SEAL_FAILED";
export type OpenErrorCode =
  | "NOT_ENCRYPTED" | "BODY_TOO_SHORT" | "BAD_ID_LENGTH"
  | "BAD_TYPE" | "BAD_FRAME_INDEX" | "OPEN_FAILED";

/** Same shape as message-id.ts Rng: called with the number of bytes wanted. */
export type KeyRng = (n: number) => Uint8Array;

/** GROUP_KEY_LEN random bytes. Never falls back to the default RNG when an injected RNG misbehaves. */
export function newGroupKey(rng?: KeyRng): Result<Uint8Array, ErrorOf<NewGroupKeyErrorCode>>;

/** AES-GCM, 128 bits, extractable false, usages exactly ["encrypt", "decrypt"]. Never throws or rejects. */
export function importGroupKey(raw: Uint8Array): Promise<Result<CryptoKey, ErrorOf<ImportErrorCode>>>;

/** Returns ciphertext || tag, exactly plaintext.length + TAG_LEN bytes. */
export function sealBody(
  key: CryptoKey,
  header: Pick<FrameHeader, "messageId" | "type" | "index" | "total">,
  plaintext: Uint8Array,
): Promise<Result<Uint8Array, ErrorOf<SealErrorCode>>>;

/** Returns a new array of body.length - TAG_LEN bytes that does not alias the Body. */
export function openBody(key: CryptoKey, frame: Frame): Promise<Result<Uint8Array, ErrorOf<OpenErrorCode>>>;
```

How the functions work:
- `newGroupKey`: `const bytes = rng(GROUP_KEY_LEN)`; if it is not a `Uint8Array` of length `GROUP_KEY_LEN` return `BAD_RNG`; otherwise return `bytes.slice()`. The default RNG is `globalThis.crypto.getRandomValues` on a new array.
- `importGroupKey`: a `raw` that is not a `Uint8Array` of exactly `GROUP_KEY_LEN` bytes returns `BAD_KEY_LENGTH` and never reaches `crypto.subtle`. Otherwise `subtle.importKey("raw", raw.slice(), { name: "AES-GCM", length: 128 }, false, ["encrypt", "decrypt"])` inside `try`. A rejection returns `IMPORT_FAILED`.
- `sealBody` check order (Requirement 8.6): `BAD_ID_LENGTH` (message ID not `MESSAGE_ID_LEN` bytes), `BAD_TYPE` (not an integer 0 to 5), `BAD_FRAME_INDEX` (`total` not an integer 1 to `MAX_FRAMES`, or `index` not an integer 0 to `total - 1`), `KEY_OFFER_ENCRYPTED` (type 4), `PLAINTEXT_TOO_LONG` (`plaintext.length > plaintextCapacity({ encrypted: true, multi: total > 1 })`), then `aadFor` and `ivFor` (which cannot fail after the checks above), then `subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: TAG_LEN * 8 }, key, plaintext)`. A rejection returns `SEAL_FAILED`.
- `openBody` check order (Requirement 9.6): `NOT_ENCRYPTED` (`header.encrypted` false), `BODY_TOO_SHORT` (`body.length < TAG_LEN`), `BAD_ID_LENGTH`, `BAD_TYPE`, `BAD_FRAME_INDEX` (same rule as seal), then `subtle.decrypt` with the same IV, AAD and tag length over the whole Body (WebCrypto takes ciphertext followed by tag, which is how `sealBody` returns it). A rejection of any kind returns `OPEN_FAILED`. A Body of exactly `TAG_LEN` bytes opens to an empty array.
- Neither function reads hop, ttl, the multi-frame flag or the CRC. Neither mutates its arguments. `sealBody` copies `plaintext`, and `openBody` returns `new Uint8Array(buffer)`.
- Both functions call `webcrypto()` on every call: `const webcrypto = (): SubtleCrypto => globalThis.crypto.subtle;`. No module state holds a key (Requirement 17.4).

The AAD is the 10-byte output of `aadFor` (message ID, type, total minus 1) and the IV is `ivFor(messageId, index)`. This confirms the `frame-protocol` layout and settles its design open item 1 (Requirements 17.3 and 22.1). TAG_LEN stays 16 (Requirement 17.8).

#### check-words.ts

```ts
export type CheckWordsErrorCode = "BAD_KEY_LENGTH" | "BAD_NAME" | "DIGEST_FAILED"; // DIGEST_FAILED: subtle.digest rejected (Requirement 2.15)

/** Returns a Promise that resolves to a Result. Never rejects, never throws. */
export function checkWords(
  key: Uint8Array,
  nameBytes: Uint8Array,
): Promise<Result<readonly [string, string, string, string], ErrorOf<CheckWordsErrorCode>>>;
```

Algorithm (Requirement 2.2):
1. Key not exactly `GROUP_KEY_LEN` bytes: `BAD_KEY_LENGTH`, whatever the name is (Requirement 2.5).
2. `validGroupNameBytes(nameBytes)` false: `BAD_NAME`.
3. Digest input: the 23 ASCII bytes of `"dialtone check words v1"`, one `0x00`, the key bytes, the name bytes. `digest = SHA-256(input)` through `subtle.digest` inside `try`; a rejection returns `DIGEST_FAILED` and no words.
4. For `i` in 0 to 3: read bits `11*i` to `11*i + 10` of the digest, bit 0 being the top bit of byte 0, as a big-endian number `n` in 0 to 2047. Word `i` is `WORD_LIST[n]`.
5. The name bytes are used as given: no trim, no normalisation, no case change (Requirement 2.12).

Four words carry 44 bits. An attacker in earshot needs about 2^44 trials to find a key whose words match the sender's. Plain SHA-256 with no slow derivation is accepted; the reasoning is in "Security Considerations".

Rendering: the chips show `word.toUpperCase()` (Requirement 2.9). The lower-case Word_List spelling is what `checkWords` returns.

#### word-list.ts

`export const WORD_LIST: readonly string[]` holds the 2048 words of the BIP-39 English list in the published order, as one array literal of strings. It is bundled by Vite with the app, so there is no fetch and no separate asset to precache (Requirement 2.7). The file is generated once by `scripts/gen-word-list.mjs <path-to-english.txt>` from `bip-0039/english.txt` in the bitcoin/bips repository; the script is a dev tool and is not part of the app. The generated file starts with a comment that names the source and says "generated, do not edit".

`word-list.test.ts` (Requirement 2.14) checks:
- length 2048, all distinct, each word 3 to 8 lowercase ASCII letters, no two words share their first four letters (a 3-letter word is its own prefix);
- the SHA-256 of `WORD_LIST.map((w) => w + "\n").join("")` equals the pinned hex digest `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`, computed with `crypto.subtle.digest` in the test.

The pinned digest is the SHA-256 of the bytes of `bip-0039/english.txt` exactly as downloaded from https://raw.githubusercontent.com/bitcoin/bips/master/bip-0039/english.txt (UTF-8, LF line endings, one word per line, with the trailing LF). The value is:

```
2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda
```

`word-list.test.ts` asserts this exact value and the digest of `WORD_LIST.map((w) => w + "\n").join("")` must equal it. The value was computed from the downloaded file, which has 2048 lines, 2048 distinct words and 2048 distinct first-four-letter prefixes.

`scripts/gen-word-list.mjs` is run once by a developer with the downloaded file. Before it writes anything it must: (1) re-verify the word rules (2048 lines, all distinct, all 3 to 8 lowercase ASCII letters, 2048 distinct first-four-letter prefixes); (2) compute the SHA-256 of the file bytes as read, with no normalisation, and fail unless it equals the pinned value above; (3) print the commit of `bitcoin/bips` the file came from and write it into `CREDITS.md`. The generator fails if any check fails, so a changed or mistyped list cannot be written.

#### key-offer.ts

```ts
export type KeyOfferErrorCode = "BAD_KEY_LENGTH" | "BAD_NAME" | "NOT_KEY_OFFER" | "BODY_TOO_SHORT";
export type GroupNameReason = "EMPTY" | "BAD_CHAR" | "TOO_LONG";

/** key (16) followed by name bytes. Name must be a Valid_Group_Name. Key length is checked first. */
export function keyOfferBody(key: Uint8Array, nameBytes: Uint8Array): Result<Uint8Array, ErrorOf<"BAD_KEY_LENGTH" | "BAD_NAME">>;

/** NOT_KEY_OFFER (type is not 4), BODY_TOO_SHORT (< GROUP_KEY_LEN), BAD_NAME. New arrays, no aliasing. */
export function parseKeyOffer(frame: Frame): Result<{ key: Uint8Array; nameBytes: Uint8Array }, ErrorOf<"NOT_KEY_OFFER" | "BODY_TOO_SHORT" | "BAD_NAME">>;

/** true iff the bytes are a Valid_Group_Name. */
export function validGroupNameBytes(bytes: Uint8Array): boolean;

/** Typed text to bytes: trim, NFC, then check. The reason is for the Create sheet (Requirement 1.3). */
export function groupNameFromText(typed: string): Result<{ name: string; nameBytes: Uint8Array }, ErrorOf<GroupNameReason>>;

/** Decodes valid name bytes to a string for display. Only call after validGroupNameBytes. */
export function groupNameText(bytes: Uint8Array): string;
```

UTF-8 validation without `TextDecoder` (Requirement 3.7). `decodeScalars(bytes)` walks the bytes once and returns the code points or `null`:
- `00..7F`: one byte.
- `C2..DF` then one continuation (`80..BF`). `C0` and `C1` are rejected (overlong).
- `E0` then `A0..BF`, `E1..EC` then `80..BF`, `ED` then `80..9F` (rejects encoded surrogates), `EE..EF` then `80..BF`; then one more continuation.
- `F0` then `90..BF`, `F1..F3` then `80..BF`, `F4` then `80..8F` (rejects above U+10FFFF); then two more continuations.
- `80..BF` at a start position, and `F5..FF`, are rejected. A sequence cut short by the end of the array is rejected.

`validGroupNameBytes` is true when: length is 1 to `GROUP_NAME_MAX`, `decodeScalars` is not null, the first and last code points are not whitespace (`String.fromCodePoint(cp).trim() === ""` is false), and no code point is in U+0000 to U+001F or U+007F to U+009F. Whitespace in the middle is allowed.

`groupNameFromText(typed)`: `candidate = typed.trim().normalize("NFC")`; encode with `TextEncoder`. The reason order is `EMPTY` (0 bytes), `BAD_CHAR` (a control character, or a lone surrogate found by scanning UTF-16 units, since `TextEncoder` would replace it with U+FFFD), `TOO_LONG` (over `GROUP_NAME_MAX` bytes). NFC can change the byte length, so the length is measured after normalisation (Requirement 1.2). Both `trim` and `normalize` are language built-ins, not runtime facilities in the sense of Requirement 19.4.

`parseKeyOffer` returns `BAD_NAME` for a body of exactly `GROUP_KEY_LEN` bytes (zero name bytes) and for names of 33 to 112 bytes that `frame-protocol` still accepts (Requirement 3.5).

#### index.ts and layering.test.ts

`index.ts` adds: `GROUP_KEY_LEN`, `GROUP_NAME_MAX`, `newGroupKey`, `importGroupKey`, `sealBody`, `openBody`, `checkWords`, `keyOfferBody`, `parseKeyOffer`, `validGroupNameBytes`, `groupNameFromText`, `groupNameText`, `messageKey` (see "Send path"), and the types `NewGroupKeyErrorCode`, `ImportErrorCode`, `SealErrorCode`, `OpenErrorCode`, `CheckWordsErrorCode`, `KeyOfferErrorCode`, `GroupNameReason`. `WORD_LIST` is exported only for tests, from `word-list.ts` directly; the Gallery fixtures check their words against it by importing the file in a test, not in `src/ui`.

`layering.test.ts` changes (Requirement 22.6):

```ts
const SUBTLE_FILES = new Set(["group-cipher.ts", "check-words.ts"]);
// forbidden list: remove /\bsubtle\b/ from the shared list, keep the others for every file
it("allows subtle only in group-cipher.ts and check-words.ts", () => {
  expect([...SUBTLE_FILES].every((f) => sources.some((s) => s.name === f))).toBe(true);
  for (const { name, code } of sources) {
    if (!SUBTLE_FILES.has(name)) expect(code, name).not.toMatch(/\bsubtle\b/);
  }
});
it("calls only getRandomValues on crypto, plus subtle in the two files", () => {
  for (const { name, code } of sources) {
    const allowed = SUBTLE_FILES.has(name) ? ["getRandomValues", "subtle"] : ["getRandomValues"];
    for (const m of code.matchAll(/\bcrypto\.(\w+)/g)) expect(allowed, `${name} crypto.${m[1]}`).toContain(m[1]);
  }
});
```

The shared forbidden list keeps `fetch`, `window`, `document`, `XMLHttpRequest`, `WebSocket`, `process`, `Buffer` and `TextDecoder` for all files. The function list adds `newGroupKey`, `importGroupKey`, `sealBody`, `openBody`, `checkWords`, `keyOfferBody`, `parseKeyOffer`. The import-path test already accepts `./word-list`, `./key-offer`, `./check-words` and `./group-cipher`.

Test seam for WebCrypto. A helper lives in `src/protocol/test-support/recording-subtle.ts`. It is in a sub-folder because `layering.test.ts` scans only the top level of `src/protocol` and the helper names `subtle`. It exports `installRecordingCrypto()`:

```ts
export interface SubtleCall { readonly method: "importKey" | "encrypt" | "decrypt" | "digest"; readonly args: readonly unknown[] }
export function installRecordingCrypto(): { calls: SubtleCall[]; restore(): void };
```

It calls `vi.stubGlobal("crypto", wrapper)` where `wrapper.getRandomValues` forwards to the real one and `wrapper.subtle` is an object whose four methods push to `calls` and forward to the real `crypto.subtle`. Because the modules read `globalThis.crypto.subtle` on each call, the stub is seen with no change to production code and no injected parameter. A variant `failingSubtle(method)` makes one method reject, which drives `SEAL_FAILED`, `OPEN_FAILED`, `IMPORT_FAILED` and `DIGEST_FAILED`.

### 2. Group model (`src/ui/model/group-model.ts`, `offers.ts`, `key-store-port.ts`)

#### Ports

```ts
/** What the Key_Store holds. No CryptoKey, no check words (Requirement 14.1). */
export interface GroupRecord {
  readonly key: Uint8Array;        // GROUP_KEY_LEN bytes
  readonly nameBytes: Uint8Array;  // Valid_Group_Name
  readonly locked: boolean;        // Mode_Switch position
}
export type StoreLoad =
  | { readonly kind: "record"; readonly record: GroupRecord }
  | { readonly kind: "none" }      // nothing stored, or a corrupt record that was removed
  | { readonly kind: "failed" };   // open failed, request failed, or time limit
export interface KeyStorePort {
  load(): Promise<StoreLoad>;
  /** Replaces the single record in one transaction. true = stored. */
  save(record: GroupRecord): Promise<boolean>;
  /** true = no record exists afterwards. */
  remove(): Promise<boolean>;
  /** navigator.storage.persist(), once per successful create or join save. Never rejects. */
  askPersist(): Promise<"granted" | "declined" | "unavailable">;
}
/** A record call that settled after its time limit. */
export interface LateResult {
  readonly token: number;                       // per-call token from the guard
  readonly op: "load" | "save" | "remove";      // a Mode_Switch write is a "save"
}
/** The guarded port. `load` takes its origin so a reconcile's own late load starts nothing. */
export interface GuardedKeyStore {
  load(origin?: "normal" | "reconcile"): Promise<StoreLoad>;
  save(record: GroupRecord): Promise<boolean>;
  remove(): Promise<boolean>;
  askPersist(): Promise<"granted" | "declined" | "unavailable">;
}
/** Applies the time limit. A record call that settles after it calls `onLate` once; its value is never applied. */
export function guardKeyStore(
  port: KeyStorePort, timer: Timer, onLate: (late: LateResult) => void, limitMs?: number, // 2000
): GuardedKeyStore;
export const KEY_STORE_TIME_LIMIT_MS = 2000;
/** Pure. Null for any record that fails Requirement 14.9; `locked` missing or not boolean loads as true. */
export function validateRecord(raw: unknown): GroupRecord | null;
```

`Timer` is the type already used by `persist.ts` (`set`, `clear`). `guardKeyStore` races the port's result against the timer, per call:
- Each call takes a new token (`++seq`) and a state `pending`. The first of the port's settle or the timer wins and moves the state to `done` or `timed-out`.
- Timer first: the call resolves at once as failed. `load` maps a timeout to `{ kind: "failed" }`, `save` and `remove` to `false`.
- Port first: its value is returned. A thrown or rejected port call counts as failed.
- Port settles while the state is `timed-out` (resolved, rejected or thrown): this is a late result. The guard calls `onLate({ token, op })` exactly once and discards the value. The guard never knows whether the late call committed, so the reconcile re-reads instead of trusting it (Requirement 14.12).
- A `load("reconcile")` that times out and later settles calls nothing (Requirement 14.22).
- `askPersist` uses the same limit and maps a timeout to `"unavailable"`, so a hanging permission prompt prints no slip. A late `askPersist` raises no `late` event, because it does not touch the record.

Other ports of the service:

```ts
export interface GroupEffects {
  hintSet(name: string | null): void;          // writes flags.groupHint
  slip(slip: Slip): void;                       // prints on the Tape (ordered by the controller)
  sheetOpen(id: SheetId): void;
  sheetClose(): void;
  sheetCloseIf(id: SheetId): void;              // closes only when that Sheet is the open one
  vibrate(pattern: number | number[]): void;
  listen(on: boolean): void;                    // UiTransport.setListening
  send(wire: Uint8Array): Promise<"ok" | "busy" | "failed">;
  view(view: GroupView): void;                  // publishes to the reducer
}
export interface GroupDeps {
  store: KeyStorePort | null;                   // null: no persistence, load finishes at once as none
  timer: Timer;
  hint: string | null;                          // flags.groupHint at start
  effects: GroupEffects;
  rng?: KeyRng;
  newId?: typeof newMessageId;
}
```

#### GroupView (the only group data in `UiState`)

```ts
export type SendMode = "open" | "locked";
export interface GroupView {
  readonly load: "pending" | "done";
  readonly group: null | {
    readonly name: string;
    readonly checkWords: readonly string[];   // four words, lower case
    readonly locked: boolean;                 // Mode_Switch position
    readonly persisted: boolean;              // false: held in memory only (Requirement 14.6)
  };
  readonly switchPending: boolean;            // mode write in flight
  readonly modeError: boolean;                // Mode_Switch_Failure_Text showing
  readonly txBusy: boolean;                   // build or send in flight, set by the controller
  readonly create: { readonly busy: boolean; readonly confirmReplace: boolean; readonly error: boolean };
  readonly offer: null | {
    readonly name: string;
    readonly checkWords: readonly string[] | null;  // null until the digest finishes
    readonly ignoredNote: boolean;                  // Requirement 7.2
    readonly replacing: string | null;              // current name when it differs (Requirement 7.5)
  };
  readonly share: {
    readonly screech: "idle" | "playing" | "error";
    readonly screechError: string | null;           // reason text key
    readonly leave: "idle" | "confirm" | "deleting" | "failed";
  };
}
export function sendModeOf(v: GroupView): SendMode;   // "locked" iff v.group !== null && v.group.locked
```

`sendModeOf` is the only place that turns a view into a Send_Mode (Requirement 11.7). `draftView(text, mode)`, `wellLimit(mode)`, the Transmit accessible name and the airtime frame length all take that value.

#### Service interface

```ts
export interface GroupService {
  start(): Promise<void>;                                        // load at app start
  create(typedName: string, confirmed: boolean): Promise<void>;
  cancelCreate(): void;                                          // Back, Escape
  hearOffer(o: { key: Uint8Array; nameBytes: Uint8Array }): void;     // sync; words arrive later
  join(): Promise<void>;                                         // "Join group"
  ignoreOffer(): void;                                           // Ignore, Escape, scrim
  setMode(locked: boolean): Promise<void>;
  playScreech(ctx: { power: boolean; channel: ProfileId; inFlight: boolean; fault: boolean }): Promise<void>;
  askLeave(): void;
  stayInGroup(): void;                                           // Stay, Escape, scrim
  leave(): Promise<void>;                                        // "Leave group"
  powerOff(): void;                                              // drops the offer
  setTxBusy(b: boolean): void;
  /** Secrets for the controller, never copied into UiState. */
  active(): null | { key: CryptoKey; name: string; locked: boolean };
  /** Resolves when no operation, reconcile or queued reconcile remains. For tests. */
  settled(): Promise<void>;
}
```

The `late` handler and the reconcile are internal: `createGroupService` passes its own `onLate` to `guardKeyStore`.

#### Transition table and the order of side effects

Every operation runs in one of two lanes. The offer lane is synchronous (it only edits the in-memory offer). The store lane is a promise chain, so a `save` is always followed by the next `remove` or `save` in call order. A busy flag per operation makes a second activation a no-op.

| Operation | Guard | Steps, in order |
|---|---|---|
| `start` | once | 1. view `load: pending`. 2. `store.load()` under the limit. 3. `record`: `importGroupKey`, then `checkWords`. Both ok: set the group (`locked` from the record, `persisted: true`), `hintSet(name)`. Any error: go to 5. 4. `none` or `failed`: go to 5. 5. No group; with a hint: `hintSet(null)` and print `key-gone` with the hint name; with no hint: print nothing. 6. view `load: done`. A result that arrives after the time limit is never applied; it raises `late` (row below, Requirement 11.9). |
| `create(name, confirmed)` | name valid; not `create.busy` | 1. `groupNameFromText`; on error show the reason and stop. 2. A group exists and not `confirmed`: set `confirmReplace: true` and stop (nothing changes). 3. `busy: true`. 4. `newGroupKey`, `importGroupKey`, `checkWords`; any error: `error: true`, `busy: false`, stop with the old group and store unchanged. 5. Replace the in-memory group (new key, `locked: true`, `persisted: false`), drop the old key. 6. `sheetOpen("key-share")`. 7. Queue `store.save(record)`. 8. On success: `persisted: true`, `hintSet(name)`, then `askPersist()`; `declined` prints one `key-may-be-cleared`. On failure: `hintSet(null)`, queue `store.remove()` when an earlier group existed (best effort), print one `key-not-saved`. |
| `hearOffer(o)` (sync) | frame already accepted by the receive queue | `reduceOffers` decides (see below). It returns `{ pending, ignoredNote, slip, open }`. Then the service computes `checkWords` for a new pending offer and publishes the words, or clears the offer and prints `key-offer-bad` when the digest fails. |
| `join` | offer present with words; not joining | 1. `joining = true` (a second activation stops here). 2. `importGroupKey(offer.key)`; on error: clear the offer, `sheetClose()`, print `key-offer-bad`, stop. 3. Replace the in-memory group (`locked: true`, `persisted: false`), drop the old key. 4. Clear the offer, `sheetClose()`. 5. Print `joined` and `vibrate(JOIN_PATTERN)`. 6. Queue `store.save`. 7. On success `persisted: true`, `hintSet(name)`, then `askPersist()`; `declined` prints one `key-may-be-cleared`. On failure `hintSet(null)`, `remove()` of the old record when a group was replaced, print one `key-not-saved`. |
| `ignoreOffer` | offer present | Clear the offer. No slip, no store call (Requirement 6.3). |
| `setMode(locked)` | group, `load: done`, not `switchPending`, not `txBusy` | 1. `modeError: false`. 2. `persisted: false`: move in memory and stop. 3. `switchPending: true`; queue `store.save({ ...record, locked })`. 4. Success: `group.locked = locked`, `switchPending: false`. Failure: keep the old position, `switchPending: false`, `modeError: true`. |
| `playScreech(ctx)` | see Requirement 4.5, 4.6 | Disabled cases return at once. Otherwise: `newMessageId`, `keyOfferBody`, `makeFrames` with the KEY_OFFER template, `encodeFrame`; any error: no transmission, group unchanged. `effects.send(wire)`; `screech: "playing"` then `"idle"`, or `"error"` with the reason. No slip. Never `markSeen` of anything but the screech's own key. |
| `askLeave` | group | `leave: "confirm"`. |
| `stayInGroup` | `leave` is `confirm` or `failed` | `leave: "idle"`, `sheetClose()`. Nothing else changes. |
| `leave` | `leave` is `confirm` or `failed` | 1. `leave: "deleting"`. 2. `store.remove()` first. 3. `true`: remove key and `CryptoKey` from memory, no group, `hintSet(null)`, print `left` (old name), `sheetClose()`, `leave: "idle"`. 4. `false`: `leave: "failed"`; group, key, switch position, hint and slips unchanged. |
| `powerOff` | any | Clear the offer; close the offer sheet if open. Group and store unchanged. |
| `late(result)` (from the guard) | any; never for a `load("reconcile")` | 1. `reconcile` `idle`: set `queued`. `queued`: stay `queued` (merged). `running`: set `again = true` (at most one more). 2. Call `pumpReconcile()`. No state, slip or sheet changes here. |
| `pumpReconcile` | `reconcile` is `queued` and `opsInFlight === 0` | Set `running`, run `reconcile`. When it settles: if `again`, clear it and set `queued`, else set `idle`; then `pumpReconcile()` again. Also called whenever `opsInFlight` drops to 0. |
| `reconcile` | started only by `pumpReconcile` | 1. `snapshot = shownOf(state)`. 2. `store.load("reconcile")` under the limit. 3. `failed` (including the limit): keep everything, no slip, stop. 4. `record`: `importGroupKey` and `checkWords` of the record (skipped when key and name bytes equal the shown group's, which reuses its `CryptoKey` and words); any error: keep everything, no slip, stop. 5. Apply the record: same group: set `locked`, `persisted: true`, `hintSet(name)`; other group: replace the group (`persisted: true`), drop the old key, `hintSet(name)`. `none`: drop key and `CryptoKey`, no group, `hintSet(null)`, `leave: "idle"`, `sheetCloseIf("key-share")`. 6. `switchPending: false`; `modeError: false` when the position changed. 7. `changed(snapshot, shownOf(state))`: print one quiet `key-store-corrected` slip. Never touches the draft, never calls `send`, never cancels a transmission. |

Order rules the table enforces:
- Delete before forget (leave). The phone never shows that it left while a record exists (Requirement 13.3, 13.6).
- Memory before disk (create, join). The new group is usable at once. Transmit seals with the new key even if the save fails (Requirement 6.1).
- Replace in one transaction. `save` is a single `put` into one fixed key, so a successful create or join leaves no old record (Requirement 14.13).
- Revert on a failed mode write. The switch keeps its old position and shows the failure text until the next activation (Requirement 14.14).
- Hint after disk. `hintSet(name)` is only called after a `save` or `load` succeeded (Requirement 14.5).
- One time limit. Every `store.*` call goes through `guardKeyStore` (default 2,000 ms). Tests pass a fake `Timer` and advance it by hand.
- The record wins after a delay. A late result is never applied; it only starts a reconcile that re-reads the record (Requirement 14.17).

#### Reconcile of late store results

```mermaid
sequenceDiagram
    participant G as guardKeyStore
    participant S as group service
    participant K as Key_Store
    G->>S: late({ token, op })
    Note over S: idle -> queued, queued -> merged,<br/>running -> again = true
    S->>S: wait until opsInFlight = 0
    S->>K: load("reconcile") under the limit
    K-->>S: record, none or failed
    Note over S: failed: keep shown, no slip.<br/>Otherwise apply record, compare with snapshot
    S-->>S: changed: one quiet key-store-corrected slip
```

Internal state of the service:

```ts
type ReconcileState = "idle" | "queued" | "running";
let reconcile: ReconcileState = "idle";
let again = false;          // a late result arrived while running: one more reconcile after it
let opsInFlight = 0;        // create, join, leave and Mode_Switch write in progress
```

- Detection. The guard gives every call a token and remembers whether its timer fired. Only a settle of a timed-out call raises `late`, once per call. A late `load("reconcile")` raises nothing, so a reconcile never feeds itself (Requirement 14.22).
- Deferral. `opsInFlight` goes up when a create passes its validity guard, when "Join group" passes its guard, when a leave starts its delete and when a Mode_Switch write starts. It goes down when that operation has settled: succeeded, failed, or reached the limit (for create and join, when the save and any follow-up delete of Requirement 7.9 have settled; `askPersist` does not count). A reconcile starts only at `opsInFlight === 0` (Requirement 14.20). While a reconcile runs, a create, join, leave or Mode_Switch write waits for it in the store lane, so the two never overlap.
- Coalescing. At most one reconcile runs. Late results that arrive while one is queued merge into it. Late results that arrive while one runs set `again`, which queues exactly one more (Requirement 14.21). The trigger carries no data the reconcile uses; it always re-reads.
- Comparison. `shownOf(state)` returns `null` or `{ key, nameBytes, locked }` from the in-memory Active_Group, where `key` is the raw bytes the service holds. `changed(a, b)` is true when exactly one is `null`, or the key bytes differ, or the name bytes differ, or `locked` differs. The Send_Mode is `locked` of a non-null value, so a Send_Mode change is covered. `persisted`, the Group_Hint and the check words are not compared; they follow from the record (Requirements 14.18, 14.19).
- Truth. The record read replaces the shown group only when it holds another group, and a session group the record holds is kept with its `CryptoKey` (Requirement 14.24). When the record holds the session's group, `persisted` becomes `true`, which ends the in-memory-only state of Requirement 14.6. When the store holds no record, or `validateRecord` rejects it (reported as `none`), the phone holds no group and the Send_Mode is Open (Requirement 14.17).
- Sheets. With no group left, `sheetCloseIf("key-share")` closes an open Key_Share_Sheet in the same view update that changes the bar (Requirement 14.25). Other Sheets and a Pending_Offer are untouched; a Key_Offer_Sheet keeps its offer, and its replace line follows the new group at render.
- The slip. `key-store-corrected` goes through `effects.slip` without `cue()`. It is a System_Slip, so the reducer's hold rule does not set `connectUntil`: no haptic, no LED and no Status_Window change (Requirement 14.18).
- Sending. The reconcile reads `txBusy` but does not wait for it. A Transmit in flight keeps the key and Send_Mode it read at the tap (Requirement 14.23, 11.15). The reconcile never edits the draft and never calls `send`.

Examples of what a reconcile corrects:

| Late call | Store after it | Shown before | Shown after | Slip |
|---|---|---|---|---|
| Leave delete, committed late | no record | group, Leave_Failure_Text | no group, Share sheet closed | `key-store-corrected` |
| Leave delete, not committed | record | group | group | none |
| Mode write to Open, committed late | `locked: false` | Locked, failure text | Held open | `key-store-corrected` |
| Create save, committed late | new group | new group, `persisted: false` | new group, `persisted: true`, hint set | none |
| Join save replacing A, timed out and not committed, delete of Requirement 7.9 failed | A | B in memory | A | `key-store-corrected` |
| Start load, late | record | no group (load failed) | the record's group | `key-store-corrected` |

#### Offer rules (`offers.ts`, pure)

```ts
export interface OfferState { readonly pending: null | { key: Uint8Array; nameBytes: Uint8Array }; readonly ignoredNote: boolean }
export interface ActiveRef { readonly key: Uint8Array; readonly nameBytes: Uint8Array }
export type OfferSlip = "key-offer" | "key-offer-same" | "none";
export function reduceOffers(
  s: OfferState,
  ev:
    | { type: "heard"; offer: { key: Uint8Array; nameBytes: Uint8Array }; active: ActiveRef | null }
    | { type: "ignore" } | { type: "join-done" } | { type: "power-off" } | { type: "sheet-closed" },
): { state: OfferState; slip: OfferSlip };
export function sameGroup(a: ActiveRef, b: ActiveRef): boolean; // all key bytes and all name bytes, nothing else
```

`heard` rules, first match wins:
1. Same key and name as `pending`: no state change, slip `none` (Requirement 7.1).
2. Same as `active`: no state change, slip `key-offer-same` (Requirement 7.4).
3. `pending` exists and differs from both: keep `pending`, set `ignoredNote: true`, slip `key-offer` (Requirement 7.2; Requirement 5.4 says "any other offer ... one `key-offer` slip").
4. Otherwise: `pending = offer`, slip `key-offer`.

`ignore`, `join-done`, `power-off` and `sheet-closed` clear `pending` and `ignoredNote` (`sheet-closed` clears only the note; a closed sheet with a live offer cannot happen because closing means ignore). Message IDs are not part of the state, so two screeches of one group are the same offer (Requirement 7.7). The Message_Key `seen` check happens before this reducer (Requirements 5.7, 5.10).

### 3. Key_Store (`src/ui/key-store.ts`)

```ts
export interface KeyStoreEnv {
  readonly idb: IDBFactory | null;                       // default: globalThis.indexedDB, null when absent
  readonly persist?: (() => Promise<boolean>) | null;    // default: navigator.storage?.persist?.bind(navigator.storage)
}
export function createKeyStore(env?: KeyStoreEnv): KeyStorePort;
```

Schema:

| Item | Value |
|---|---|
| Database | `dialtone.v1`, IndexedDB version 1 |
| Object store | `group`, no key path, no indexes |
| Key | the constant string `"active"` (one record) |
| Value | `{ key: Uint8Array (16), nameBytes: Uint8Array (1 to 32), locked: boolean }` |
| Version | the database version (1). A later layout opens `dialtone.v1` at version 2 and migrates in `onupgradeneeded`. The record has no version field, because Requirement 14.1 lists its fields. |

Behavior:
- Open per call: `idb.open("dialtone.v1", 1)`, run one transaction, `db.close()`. No cached handle, so a stale handle after a version change cannot occur. `onupgradeneeded` creates the store. `onblocked` and `onerror` resolve the call as failed. Absent `idb` (private mode on old browsers) resolves every call as failed without throwing (Requirement 14.10).
- `load`: readonly transaction, `get("active")`. A missing record is `none`. A record that `validateRecord` rejects (wrong key length, missing name, invalid name bytes) is deleted in a second readwrite transaction (best effort, a failed delete changes nothing) and reported as `none` (Requirement 14.9). A `locked` field that is missing or not a boolean loads as `true`.
- `save`: one readwrite transaction with one `put(record, "active")`. The call resolves on the transaction's `complete` event, not on the request's success, so the data is committed. A replace is therefore atomic: the old record and the new one never coexist and neither is lost on a crash (Requirement 14.13).
- Persistent storage (Requirements 14.8, 14.16). The port has a separate call `askPersist(): Promise<"granted" | "declined" | "unavailable">`. The Key_Store maps `navigator.storage.persist` absent to `unavailable`, a rejection to `unavailable`, `true` to `granted` and `false` to `declined`; it never throws. The group service calls it exactly once after each `save` that succeeded for a create or a join (not for a Mode_Switch write, not after a failed save), outside the store lane so it never delays the next store call. `declined` prints one `key-may-be-cleared` System_Slip; the other answers print nothing. The answer changes no group state.
- The `key-may-be-cleared` slip is quiet: it goes through `effects.slip` without `cue()`, and it is not a kind that sets `connectUntil`, so no haptic, no LED and no Status_Window change.
- `remove`: one readwrite transaction, `delete("active")`, resolved on `complete`. A missing record also counts as success.
- The time limit is not in this file. `createGroupService` wraps the port with `guardKeyStore`. A timed-out transaction cannot be cancelled and may still commit; the guard reports its settle as a `late` result, and the reconcile re-reads the record so the phone shows what is stored ("Reconcile of late store results").

Why not localStorage:
- IndexedDB stores the 16 key bytes as bytes. localStorage holds strings, so the key would sit as base64 beside the plain-text tape under one prefix, which `ui-shell` 16.5 forbids.
- The record is one object that "Leave this group" deletes in one call, and a replace is one transaction.
- The Group_Hint stays in localStorage because it holds only the name, no key.
- `PERSIST_ENABLED` does not apply. It controls message history; the key is a setting the person chose (Requirement 14.3).

Browser eviction: browsers can clear site data under storage pressure. `persist()` asks to prevent it where supported. When the record is gone but a hint exists, the start shows `key-gone` (Requirement 14.7). The `key-may-be-cleared` slip tells the person in advance when the browser declines persistence (Requirement 14.16).

### 4. persist.ts changes

```ts
export interface SavedFlags {
  readonly onboarded: boolean;
  readonly micWasGranted: boolean;
  readonly firstPowerShown: boolean;
  /** Group_Name of the last group the Key_Store saved or loaded. Never key bytes. */
  readonly groupHint: string | null;
}
```

- `validFlags` keeps `groupHint` only when it is a string that passes `validGroupNameBytes(new TextEncoder().encode(v))`; otherwise `null` (Requirement 20.10).
- The hint is written with the flags under `dialtone.v1.flags` whatever `PERSIST_ENABLED` is (the existing `write` already writes flags outside the `enabled` branch).
- `controller.ts` `savedOf` and the change check in `persist()` include `groupHint`. `UiState.flags` gets `groupHint` and a reducer event `{ type: "group-hint"; name: string | null }`.
- Amended load validation of `ui-shell` 16.3 (Requirements 20.9, 20.13). `validSlip` changes as follows:

| Kind | Kept fields | Rule |
|---|---|---|
| `sent` | existing fields plus optional `group` | `group` present and not a Valid_Group_Name: drop the slip. |
| `locked` (new) | `id`, `at`, `text`, `bytes`, `hop`, `group`, `passedOn` | `text` through `capText`, `bytes` recomputed with `utf8ByteLength`, `hop` an integer 0 to 15, `group` must be a Valid_Group_Name or the slip is dropped, `passedOn` only when `true`. |
| `locked-no-key` (new) | `id`, `at`, `hop`, `passedOn` | No text field is ever read, so a stored `text` is ignored. |
| `system` | notice keys extended with `key-offer`, `key-offer-bad`, `key-offer-same`, `joined`, `left`, `key-not-saved`, `key-may-be-cleared`, `key-gone`, `key-store-corrected` | Unknown key: drop. `key-may-be-cleared` and `key-store-corrected` carry no `detail`; a stored `detail` on them is ignored. |
| any | | A field whose value is an array drops the slip. `relay` is never read. |

`storedSlip` drops `relay` for `locked` and `locked-no-key` as it does for `heard`. A `joined`, `left` or `key-gone` slip stores only its notice key and the group name in a new optional `detail` string (a Valid_Group_Name, validated on load), because the slip text includes the name (Requirements 6.4, 13.4, 14.7). A slip whose `detail` is invalid is dropped.

### 5. Send path

`send.ts` keeps `buildWire(text)` for the Open mode and adds the mode argument to its length rule only through `wellLimit(mode)`. A new `send-sealed.ts` holds the sealed build.

```ts
export type SealedBuildError = "EMPTY" | "TOO_LONG" | "ID_FAILED" | "SEAL_FAILED" | "FRAME_FAILED";
export const ID_ATTEMPTS = 3;

export function buildSealedWire(
  text: string,
  key: CryptoKey,
  seen: readonly string[],
  deps?: { rng?: Rng; seal?: typeof sealBody },
): Promise<Result<BuiltWire, { code: SealedBuildError }>>;

export function buildKeyScreech(
  key: Uint8Array, nameBytes: Uint8Array, rng?: Rng,
): Result<Uint8Array, { code: "ID_FAILED" | "BAD_NAME" | "FRAME_FAILED" }>;
```

`buildSealedWire`, in order:
1. `payload = TextEncoder.encode(text)`. 0 bytes: `EMPTY`. More than `wellLimit("locked")` bytes: `TOO_LONG`. Both before any call to `newMessageId`, `sealBody`, `makeFrames`, `encodeFrame` or `crypto.subtle` (Requirement 8.8).
2. `splitPayload(payload, { encrypted: true, utf8Boundaries: true })` must give exactly one chunk, else `TOO_LONG`.
3. Up to `ID_ATTEMPTS` (3) times: `newMessageId(rng)`; an error returns `ID_FAILED`; if `hasSeen(seen, messageKey(id, 0))` take another. After 3 collisions return `ID_FAILED` without calling `sealBody` (Requirement 8.15). Every build takes new IDs; none is cached (Requirement 8.10).
4. `sealBody(key, { messageId, type: 0, index: 0, total: 1 }, chunk)`; error: `SEAL_FAILED` (the controller prints the notice and sends nothing; there is no open fallback, Requirement 8.14).
5. `makeFrames({ type: 0, encrypted: true, hop: 0, ttl: SEND_TTL, messageId }, [sealed])`, then `encodeFrame`. The wire length is exactly `N + frameOverhead(1) + TAG_LEN`, at most 140.

Quick messages (`quick-actions`, Requirements 8.18 to 8.20). `buildSealedWire` stays the TEXT builder. SAFE and LOCATION are sealed by `buildQuickWire` in `src/ui/model/quick-send.ts`, which calls the same injected `sealBody` with `{ messageId, type, index: 0, total: 1 }`. It therefore uses the same `ivFor` and the same 10-byte `aadFor`, which holds the type, so the type of a sealed quick message is authenticated and a sealed SAFE frame retyped to LOCATION fails with `OPEN_FAILED` (Requirement 17.3). No header byte and no IV byte is added. Sizes, with `frameOverhead(1)` 12 and TAG_LEN 16:

| Message | Open | Sealed | Note limit open | Note limit sealed |
|---|---|---|---|---|
| SAFE, no Note | 12 | 28 | 128 | 112 |
| LOCATION, no Note (7-byte body) | 19 | 35 | 121 | 105 |

The sealed Note limit of a LOCATION is `plaintextCapacity({ encrypted: true, multi: false })` (112) minus the 7-byte Location_Body, so 105. SOS is never sealed: `sealedFor("sos", mode)` is false in every Send_Mode, a request to seal one returns `SOS_NOT_SEALABLE`, and `sealBody` has zero calls for it. Every statement in this design that a message follows the Send_Mode applies to TEXT, SAFE and LOCATION only (`quick-actions` Requirement 18.6).

Multi-frame sealing (Requirement 8.11) is supported by the same loop shape (`sealBody` once per chunk, same ID and total, own index), but the live app only builds single frames, as `ui-shell` does today. A multi-frame builder is tested at the `sealBody` level by Property 1.

`messageKey(messageId, index)` (Message_Key_Helper, a `frame-protocol` amendment by Requirement 22.9): `frame.ts` already builds the Message_Key in `frameKey(frame)`. The design adds `export function messageKey(messageId: Uint8Array, index: number): string` to `frame.ts` (lowercase hex of the ID, a colon, the index in decimal) and makes `frameKey(frame)` return `messageKey(frame.header.messageId, frame.header.index)`. The format does not change. The Protocol_Index exports it, and the `frame-protocol` Requirements 2.11 and 14.5 and the Frame_Codec glossary entry record it. The controller uses `messageKey` for every Relay_State check: the ID-collision check of the sealed build, `markSeen` of the sent frame and of the own key screech, and the dedupe in `classifyFrame`. This lets the send path test a candidate ID before a frame exists. A unit property checks `messageKey(f.header.messageId, f.header.index) === frameKey(f)` for all decoded frames.

`buildKeyScreech`: `keyOfferBody(key, nameBytes)`, `newMessageId`, `makeFrames({ type: 4, encrypted: false, hop: 0, ttl: 0, messageId }, [body])`, `encodeFrame`. A new ID per call (Requirement 4.4). The wire is at most 60 bytes.

Mode-aware limit, meter and airtime:
- `meter.ts`: `wellLimit(mode: SendMode = "open")` returns `plaintextCapacity({ encrypted: mode === "locked", multi: false })`. No number is written in the file (Requirement 12.2).
- `draft.ts`: `draftView(text, mode = "open")` uses `wellLimit(mode)`. `wireLength` is `bytes + frameOverhead(1) + (mode === "locked" ? TAG_LEN : 0)`, so 41 bytes asks for 69 locked and 53 open (Requirement 20.4).
- The default argument keeps existing call sites and tests valid. `controller.ts`, `MessageWell`, `Screen` and `gallery.ts` pass `sendModeOf(state.group)`.
- A draft of 113 to 128 bytes becomes over-limit when the mode turns Locked, and stays untouched in the text field (Requirement 12.5, 12.9).
- `controller.syncAirtime()` runs after every `group-view` dispatch, so a mode change asks for the new length once when it is not cached (Requirement 20.4).

Controller `transmit()` becomes:

```ts
transmit() {
  if (sendInFlight || transmitState(state) !== "default") return;
  const mode = sendModeOf(state.group);            // read once, at the tap (Requirement 11.15)
  const group = mode === "locked" ? groups.active() : null;
  const text = state.draft;
  sendInFlight = true;                              // also blocks a second tap during the async build
  groups.setTxBusy(true);
  void (async () => {
    const built = group
      ? await buildSealedWire(text, group.key, receive.seen)
      : buildWire(text);
    if (!built.ok) { onBuildError(built.error.code); return; }  // keeps the draft, no Sent slip
    dispatch({ type: "transmit", now: clock.now() });
    await runSend(built.value, text, state.channel, group?.name ?? null);
  })().finally(() => { sendInFlight = false; groups.setTxBusy(false); });
}
```

`onBuildError` for `SEAL_FAILED`, `ID_FAILED` and `FRAME_FAILED` dispatches the `tx-end` failure (status window `ERROR`) and prints the `send-failed` System notice with a plain reason (Requirement 20.12). `EMPTY` and `TOO_LONG` cannot happen after the Transmit guard, so they only dispatch the failure. `transmitState` also returns `disabled` while `group.load === "pending"` (Requirement 11.6). The Sent slip carries `group` (Requirement 8.13), so the Lock_Mark prints the name used to seal, even when a leave finished meanwhile (Requirement 13.9). After an `ok` outcome the controller calls `markSeen` for the sent frame key exactly as `runSend` does today.

### 6. Receive path

`receive.ts` splits `receiveFrame` into a synchronous classifier and an ordered commit. The existing `receiveFrame` stays for tests of the open path and calls the same helpers.

```ts
export type Action =
  | { kind: "none" }                                      // own echo, duplicate
  | { kind: "slip"; slip: Slip; holdsWire: boolean }      // open TEXT, unreadable, unsupported (open quick frames: quick-actions)
  | { kind: "sealed"; frame: Frame }                      // encrypted type 0 to 3, needs openBody
  | { kind: "key-offer"; frame: Frame };                  // type 4

/** Sync. Applies ownEcho and the Relay_State (markSeen) before anything async starts. */
export function classifyFrame(rs: ReceiveState, ev: { frame: Frame; ownEcho: boolean; atMs: number }): { next: ReceiveState; action: Action };

/** Pure commit of one opened (or failed) sealed frame, run in arrival order. */
export function commitSealed(
  rs: ReceiveState,
  c: { frame: Frame; opened: Uint8Array | null; group: string | null; atMs: number },
): { next: ReceiveState; slip: Slip | null; holdsWire: boolean };
```

`ReceiveState` gains `closed: readonly string[]` (hex message IDs of sealed multi-frame messages that already failed or finished, capped at `CLOSED_MAX = 64`, a design parameter) and `partial` entries may hold opened chunks.

`classifyFrame`:
- `ownEcho`: `none`. Message_Key already in `seen`: `none`. Otherwise `markSeen` now.
- Type 4: `key-offer`. The classifier returns it even for a frame that `decodeFrame` could not produce, because only decoded frames reach it.
- Encrypted type 0 to 3 (TEXT, LOCATION, SAFE, SOS): `sealed`. `quick-actions` Requirement 18.2 widens this from TEXT only.
- Encrypted frame of type 4 or 5 or an unknown type, or any unencrypted type other than types 0 to 3 and 4 (an unencrypted type 1 to 3 prints its Quick_Slip, see `quick-actions`): the existing `unreadable` and `unsupported` System slips (Requirement 10.7).
- Unencrypted TEXT: the existing Heard path, now with the Open_Mark decided at render time.

Controller frame branch:

```ts
case "frame": {
  const r = classifyFrame(receive, { frame: ev.frame, ownEcho: ev.ownEcho, atMs: clock.now() });
  receive = r.next;
  const a = r.action;
  if (a.kind === "none") return;
  if (a.kind === "slip") { enqueue(() => a.slip, a.holdsWire ? ev.wire : null); return; }
  if (a.kind === "key-offer") { onKeyOffer(a.frame); return; }
  // sealed: frame-heard and the cue at arrival, then capture the key and group name.
  // Type 3 (SOS) gives no cue here: its one cue comes after openBody returns (quick-actions 11.9, 18.8).
  dispatch({ type: "frame-heard", now: clock.now() });
  if (a.frame.header.type !== SOS) cue(VIBRATE_HEARD);
  const g = groups.active();
  const work = g ? openBody(g.key, a.frame).then((o) => (o.ok ? o.value : null)) : Promise.resolve(null);
  enqueue(async () => {
    const opened = await work;
    const c = commitSealed(receive, { frame: a.frame, opened, group: g?.name ?? null, atMs: clock.now() });
    receive = c.next;
    return c.slip;      // may be null for an unfinished multi-frame message
  }, ev.wire);
}
```

`enqueue(make, wire)` appends to a single promise chain: `order = order.then(async () => { const slip = await make(); if (slip) { if (wire && canRelay-derived flag) held.set(slip.id, wire); onSlip(slip); } })`. Two guarantees follow:
- Work starts at arrival and runs in parallel (`openBody` calls overlap), but a slip is printed only after every earlier slip was printed. A fast open that arrives second still prints second.
- Dedupe is decided before the first `await`. A copy of a message whose `openBody` has not returned finds its key in `seen` and gets `none` (Requirement 10.10).

A rejected `make()` is caught inside the chain so one failure never blocks later slips.

`commitSealed` rules:
- Single frame (`total` 1): `opened !== null` gives a `locked` slip (text through `sanitizeText`, `bytes = opened.length`, `hop`, `group`, `relay` meta, id `frameKey`); `opened === null` gives a `locked-no-key` slip (no text, no byte of the body kept). This covers a wrong key, a tampered body, and no Active_Group (Requirements 10.2, 10.3, 10.11).
- Multi-frame: `opened` chunks go into `partial[msgHex]` as frames whose body is the plaintext chunk. The first failure (or no group) prints one `locked-no-key` slip, deletes the partial entry, adds `msgHex` to `closed`, and later frames of that ID print nothing (Requirement 10.13). When all indexes are present, `reassemble` yields one `locked` slip and `msgHex` joins `closed`. Nothing prints before then (Requirement 10.12). `reassemble` never sees a sealed body (Requirement 10.6).
- Types 1 to 3 (LOCATION, SAFE, SOS) follow the same rules with the types of `quick-actions` in place of TEXT: `opened !== null` gives the Quick_Slip of the header type with `group` for the Lock_Mark, and `opened === null` gives a `locked-no-key` slip that shows no type (`relay` 4.13). A sealed multi-frame frame of types 1 to 3 keeps the `unsupported` notice. The Locked_No_Key_Slip covers types 0 to 3.
- The decoded text of a failed frame is never computed: `commitSealed` does not call `TextDecoder` on a body whose `opened` is null (Requirement 10.5).
- `holdsWire` is `canRelay(frame.header)` for single frames, so a sealed message with `ttl >= 1` and `hop < 15` can be passed on (Requirement 21.2).

`UiState.tape` ordering is the order of `dispatch({ type: "slip" })` calls, which is the queue order.

Key offers in the controller:

```ts
function onKeyOffer(frame: Frame) {
  cue(VIBRATE_HEARD);                                   // once per new Message_Key (classifyFrame already deduped)
  dispatch({ type: "frame-heard", now: clock.now() });  // RD, CONNECT, signal line: same hold as a Heard slip
  const parsed = parseKeyOffer(frame);
  if (!parsed.ok) { enqueue(() => badOfferSlip(), null); return; }   // key-offer-bad, no offer change
  const outcome = groups.hearOffer(parsed.value);        // offers.ts rules, sync
  if (outcome.slip !== "none") enqueue(() => keyOfferSlip(outcome.slip, frame), null);
}
```

#### The frame-heard hold

What the code does today (read from `src/ui/model/reducer.ts`, `status.ts` and `controller.ts`):
- `reducer.ts` case `"slip"`: when `e.slip.kind === "heard"` and `s.power === "on"`, it sets `connectUntil: e.now + CONNECT_HOLD_MS`. `CONNECT_HOLD_MS = 3000` (design parameter in `reducer.ts`). Any other slip kind leaves `connectUntil` unchanged. `powerReset` sets `connectUntil: 0`.
- `status.ts` `statusView`: after the sending row, `if (now < s.connectUntil) return row(["MR", "RD"], "CONNECT", "connect")`. So during the hold MR and RD are lit and the readout is `CONNECT`. Sending (`SD`, `ATDT`) wins over it, and it wins over `CARRIER`.
- `status.ts` `signalDirection`: `"down"` while `now < s.connectUntil` (and power on, not sending).
- `update-guard.ts` `canRestartNow` treats the hold as busy.
- `controller.ts` `onSlip`: dispatches `slip`, then `cue(VIBRATE_HEARD)` for a `heard` slip. `VIBRATE_HEARD = [40, 60, 40]`, `VIBRATE_SENT = 30`.

The change:
- `UiEvent` gains `{ type: "frame-heard"; now: number }`. The reducer case is `if (s.power !== "on") return s; return { ...s, connectUntil: e.now + CONNECT_HOLD_MS };`. It prints nothing.
- The `slip` case extends its hold rule from `kind === "heard"` to `kind` in `heard`, `locked` or `locked-no-key`, through one helper `holdsConnect(kind)`. The rule stays in one place.
- KEY_OFFER: `onKeyOffer` dispatches `frame-heard` at arrival, before any slip is queued, and calls `cue(VIBRATE_HEARD)` once. This covers the cases where no slip prints (a repeat of the Pending_Offer, Requirement 7.1) and the `key-offer`, `key-offer-same` and `key-offer-bad` System_Slips, which do not set the hold through the `slip` case (Requirement 16.1, 16.2).
- Sealed type 3 (SOS): the controller dispatches `frame-heard` at arrival, which starts the RD and `CONNECT` hold, and gives no haptic cue there. The `enqueue` work calls `cue` once after `openBody` has returned (or after it is known that no Active_Group exists): `VIBRATE_SOS` if the frame opened, `VIBRATE_HEARD` if it did not, never both (`quick-actions` Requirements 11.9 and 18.8). This phone never sends a sealed SOS, so the case comes only from another build.
- Sealed TEXT, LOCATION and SAFE (types 0 to 2): the controller dispatches `frame-heard` and calls `cue(VIBRATE_HEARD)` at arrival, in the synchronous frame branch, before `openBody` resolves. The Locked_Slip or Locked_No_Key_Slip printed later also passes through the `slip` case, which re-arms the same hold from its own `now`; the hold is a timestamp, so this only extends it. `onSlip` gives no second haptic for `locked` and `locked-no-key` slips, because the cue was given at arrival.
- An open Heard slip keeps today's path unchanged.
- Under `prefers-reduced-motion: reduce` the signal line pulse is already dropped by the existing CSS; RD and `CONNECT` stay. The `key-offer` slip carries `relay: { hop, ttl, multi: false, keyOffer: true }` so `relayView` returns the reason `key-offer`. `holdsWire` is false, so no Held_Wire exists (Requirements 4.10, 5.4).

A KEY_OFFER with `ownEcho` true never reaches `onKeyOffer` (`classifyFrame` returns `none`; Requirement 5.7). After the controller sends its own key screech it calls `markSeen` with the screech's key as a precaution.

`offerSheetSync()` runs after every group view or sheet change: when `group.offer` has words and `state.sheet === null`, call `sheetOpen("key-offer")`; this is how a waiting offer opens when another sheet closes (Requirement 5.3). `power-off` drops the offer (Requirement 5.8). The offer and its words never go to storage (Requirement 5.9).

Pass-on of sealed frames. `passOn(slipId)` is unchanged: it takes the Held_Wire, calls `relayWire`, and sends. `relayWire` reads only header numbers and patches routing and the CRC, so the controller never calls `importGroupKey`, `sealBody` or `openBody` for a pass-on, and the body bytes sent equal the body bytes heard (Requirement 17.5). A leave does not remove Held_Wires; the Tape keeps its slips and their pass-on actions.

`relay-view.ts` change: `relayable` is true also for `locked`, `locked-no-key` and a System slip with `noticeKey: "key-offer"`. The decision table is otherwise unchanged. `Slip.tsx` shows the full Figma text of `locked-no-key` (including "You can still pass it on") only when `relayView` returns `action`; otherwise only "Locked with a group key you don’t have." plus any reason line (Requirement 21.8). `slip-parts.tsx` is unchanged.

### 7. UI components

#### GroupKeyBar

```ts
export type GroupKeyBarProps =
  | { state: "loading" }
  | { state: "open"; onKey: () => void }
  | { state: "locked"; groupName: string; checkWords: readonly string[]; switch: SwitchProps; onShare: () => void; showSwitch?: boolean }
  | { state: "held-open"; groupName: string; switch: SwitchProps; onShare: () => void };
export interface SwitchProps { locked: boolean; disabledReason: string | null; error: boolean; onToggle: () => void }
```

`GroupKeyBar.tsx` exists today as a Gallery-only component with `open` and `locked`. `Device.tsx` already has the slot (`slot-group-key`, `data-slot="group-key"`), which collapses to 0 x 0 while `props.groupKey` is empty (`slotClass`). The live `Screen` now passes the bar as `groupKey` in every power state, so the slot is never empty. It derives the state from `GroupView`: `load: "pending"` gives `loading`; no group gives `open`; a group with `locked` true gives `locked` (Figma `318:21`); with `locked` false gives `held-open` (Figma `318:39`). `showSwitch: false` is used only by the Gallery name `group-bar-locked` and draws Figma `270:375` (66.05 px, no switch row). The live app never draws `270:375`.

Sizes and layout, read from Figma with `get_metadata` and `get_design_context`:

| State | Figma node | Bar size | Row 1 | Row 2 | Slot (22 px label row + bar) |
|---|---|---|---|---|---|
| `open` | `270:361` | 304 x 54 | display (flex 1) + "Key" mini key, gap 10 | none | 76 |
| `loading` | `318:60` | 304 x 54 | display 239.40 x 54 + "Key" mini key 54.60 x 54 at opacity 0.55, gap 10 (grid columns 239.40 / 54.60) | none | 76 |
| `locked` (live) | `318:21` | 304 x 118 | "Key row" `318:34`, 304 x 66: display `318:22` 225 x 66 + "Share" `318:32` 69 x 66, gap 10 | Mode switch instance `318:35`, 304 x 44, at y 74 (8 px gap) | 140 |
| `held-open` | `318:39` | 304 x 118 | "Key row" `318:52`, 304 x 66: display `318:40` 225 x 66 + "Share" `318:50` 69 x 66, gap 10 | Mode switch instance `318:53`, 304 x 44, at y 74 | 140 |
| `locked`, `showSwitch: false` (Gallery only) | `270:375` | 304 x 66.05 | display `270:363` 224.62 x 66.05 + "Share" `270:373` 69.38 x 66.05 | none | not mounted in the slot |

Row contents:
- `loading` (`318:60`): the open padlock of the Open state (icon frame `318:62`, 18 px at (14, 18), the same asset as Open and Held open) at opacity 0.4, then a "Skeleton" column (`318:65`, gap 4) of two `--glass-hi` bars with radius 2: 96 x 10 (`318:73`) and 140 x 8 (`318:74`). No text, no group name, no check words, no switch. The "Key" mini key is drawn at opacity 0.55 and is `disabled` (Requirement 11.8).
- `locked` (`318:21`): closed padlock in `--phosphor` (icon `318:23`, 18 px at (14, 24)); text column at x 44, y 9.5: the group name ("SHELTER NET" in Figma, 15 px row, `--type-key-title`) and the check-word line ("Locked · YARROW LANTERN JADE CIRRUS", 32 px, two lines). The live build renders the check words with the `CheckWords` component so the accessible name rule of Requirement 2.10 holds.
- `held-open` (`318:39`): open padlock (icon `318:57`); text column at x 44, y 17.5, 166.62 wide: "Open channel" (`318:46`, IBM Plex Mono SemiBold 12.5 / 15, tracking 1.25, upper case, `--ink-on-glass-strong`) and the group name (`318:48`, IBM Plex Mono Regular 11.5 / 15.525, `--ink-on-glass`, one line, `text-overflow: ellipsis`, width 167). No check words.
- Displays in all states: radius 16, padding 10 / 14, gap 12, a radial `--glass-hi` to `--glass` fill, outer ring `0 0 0 1px rgba(0,0,0,.6), 0 1px 0 1.5px rgba(255,255,255,.6)`, inset `0 2px 7px rgba(0,0,0,.85)` and the gloss overlay; the same values `GroupKeyBar.css` already uses for `open` and `locked`. Mini keys: radius 10, padding 0 16, `--cap-hi` to `--cap-lo`, keycap lift, inset top light, label Barlow Condensed Bold 12 / 12, tracking 1.92, upper case, `--ink`.

`GroupKeyBar.css` adds `data-state="loading" | "held-open"` and a `data-switch` attribute; for the two group states `.group-key-bar` becomes a column with `gap: 8px`, row 1 at 66 px and row 2 at 44 px. Both group states are 118 px, so moving the switch moves nothing below the bar. The group name uses `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` and the full name is in the accessible name of the display (Requirement 11.10).

#### ModeSwitch

`ModeSwitch.tsx` builds the Figma component set "Mode switch" `318:18`:

| Variant | Node | Size | Thumb position |
|---|---|---|---|
| Mode=Locked, Disabled=No | `318:2` | 304 x 44 | left 30 (right end) |
| Mode=Open, Disabled=No | `318:6` | 304 x 44 | left 2 (left end) |
| Mode=Locked, Disabled=Yes | `318:10` | 304 x 44, opacity 0.55 | left 30 |
| Mode=Open, Disabled=Yes | `318:14` | 304 x 44, opacity 0.55 | left 2 |

Values from `get_design_context` of `318:6` and `318:10`:
- Row: 304 x 44, `display: flex; justify-content: space-between; align-items: center; padding: 0 4px`.
- Label (`318:3`, at (4, 13.5), 17 px high): Barlow Condensed Bold 14 / normal, tracking 1.96, upper case, `--ink`. Text "Locked" or "Open" (Requirement 11.12).
- Track (`318:4`): 56 x 28 at (244, 8), radius 14 (`--radius-14`). The Channel switch track recipe from `src/ui/styles/channel-switch.css`: `linear-gradient(to bottom, var(--plate-lo), var(--plate))`, `filter: drop-shadow(0 1px 0 rgba(255,255,255,.75))`, and an `::after` with `box-shadow: inset 0 2px 5px rgba(0,0,0,.3)`.
- Thumb (`318:5`): 24 x 24 at top 2, radius 12. The Channel switch thumb recipe: `linear-gradient(to bottom, var(--cap-hi), var(--cap) 60%, var(--cap-lo))` with `var(--shadow-edge-light), inset 0 -2px 0 rgba(0,0,0,.08), 0 1px 1px rgba(0,0,0,.28), 0 5px 9px rgba(0,0,0,.32)`. Figma writes the last shadow as `0 5px 9px -3px`; the build shares the existing Channel switch value so the two controls stay identical, and Design QA records the 3 px spread difference if it shows.
- Disabled: the whole row at `opacity: 0.55`.
- To avoid duplicated CSS, the two recipes move into shared custom properties in `tokens.css` (`--switch-track-fill`, `--switch-track-inset`, `--switch-thumb-fill`, `--switch-thumb-shadow`), and `channel-switch.css` uses them with no visual change.

Behaviour: `<button type="button" role="switch" aria-checked={locked}>` spanning the 304 x 44 row (tap target 304 x 44, Requirement 11.12). Accessible name "Send mode, Locked" or "Send mode, Open" (contains the visible label). `aria-describedby` points at the disabled reason or the failure text. Enter and Space activate it. The thumb slides with the Channel switch spring (340 ms) and jumps under `prefers-reduced-motion: reduce`. Disabled reasons: "Checking for a saved group key." (load pending), "Saving the mode…" (write pending), "A message is on the line." (`txBusy`). The Mode_Switch_Failure_Text "Couldn’t save the mode. Try again." shows inside the 44 px row, in the free space between the label (ends at x 53) and the track (starts at x 244): a block of at most 183 px wide, right-aligned, in `--type-key-status` (11.5 / 15.525), `--ink`, wrapping to two lines (31 px). It is an element outside the `<button>`, linked by `aria-describedby`. The row and the slot keep their Figma height, so Requirement 11.1 holds while the text shows. Figma has no failure variant; Design QA records this as an approved addition (Requirement 14.14 requires the text).

Focus order inside the bar: display, "Key" or "Share", switch row.

#### CheckWords

`CheckWords.tsx`: `{ words: readonly string[] | null }`. `null` or fewer than four words renders nothing (Requirement 2.13). Otherwise one `<span role="img" aria-label="Check words: WORD1, WORD2, WORD3, WORD4">` wrapping four `<span aria-hidden="true">` chips: `font: var(--type-fine-print-large)` is replaced by the "Check word" style (IBM Plex Mono SemiBold 13 / 13, tracking 1.3), `color: var(--phosphor)` on `--glass`. The bar and the Sheets use the same component. In the Sheets the chips sit on a glass strip (`--glass-hi` to `--glass`), because phosphor appears only inside glass.

#### Key sheets

`SheetId` adds `"key-open" | "key-create" | "key-share" | "key-join" | "key-offer"`. `KeySheets.tsx` holds the five contents, next to `SheetContent.tsx`, so the existing file does not grow. They use the existing `Sheet` shell (grip, two 13 px screws, kicker, title, body, two buttons, focus trap, Escape, scrim).

| Sheet | Contents | Buttons |
|---|---|---|
| `key-open` (270:179) | Figma texts 270:170 and 270:172 | "Create group" (primary), "Join a group" |
| `key-create` (270:205) | Name field (`maxlength` not used, the byte rule decides), one reason line, the text of Figma 270:194, then "Locked messages hide what you write. People nearby can still hear that a message was sent.", the replace notice when `confirmReplace` | "Back", "Create key" (becomes "Replace group" while the notice shows) |
| `key-share` (270:244) | Group name, `CheckWords`, the earshot text, "Anyone who can open this phone can read the group key.", the Call reason when it applies, the screech error when it applies, Leave confirm block when `leave` is not `idle` | "Done", "Play key screech"; link "Leave this group" (270:243). In confirm: "Stay", "Leave group" |
| `key-join` (270:269, without "Scan code") | Body text with "key screech" | "Back", "Listen for key" |
| `key-offer` (270:302) | Title "Join “<name>”?", the offer text (270:284, middle part reworded: "Check that these four words match the other phone"), `CheckWords`, "Once you join, what you send is locked to this group.", the replace line, the ignored-offer note | "Ignore", "Join group" |

Rules:
- The Key_Offer_Sheet puts the initial focus on "Ignore", not on "Join group", so a stray Enter cannot join (Requirement 6.2). "Join group" is disabled until the check words are known.
- The Group_Name is rendered as text. No key byte appears in any attribute, text or label (Requirements 5.5, 5.11).
- `controller.sheetClose()` routes by the sheet that closes: `key-offer` calls `groups.ignoreOffer()`, `key-create` calls `groups.cancelCreate()`, `key-share` calls `groups.stayInGroup()` when a leave confirm is showing. Escape and the scrim take the same path as the secondary buttons (Requirement 16.7). Only an explicit tap or key press on "Leave group" or the replace button changes the group.
- "Listen for key" calls `UiTransport.setListening(true)` once from the tap and closes the sheet. It is disabled with the reason text while the power is off ("Turn the power on first.") or the microphone is not `live` ("The microphone is off, so this phone can’t hear a key.").
- "Play key screech" is disabled while the power is off, a transmission is in flight, a fault is set, or the channel is Call (reason: "The key screech works only in the same room. Switch to Room or Quiet."). A disabled button keeps its label and exposes its reason through `aria-describedby`.

#### Slip

`Slip.tsx` adds `locked` and `locked-no-key` to the live kinds. The Figma variants are 270:477 and 270:540. The meta line uses the existing tokens (`--print-meta`, `--print-hop`), the redaction bars use `--print-meta` at 25% via `color-mix`, and no red and no `--phosphor` appear (Requirement 10.9).

| Slip | Meta line | Body | Accessible name |
|---|---|---|---|
| Locked | direction, hop text, `copy.slip.lockedLabel(group)` ("Locked · <group>") | the text | default |
| Locked no key | "Locked", hop text | redaction bars, the Figma text (270:540) or the short form | "Locked message" |
| Sent (sealed) | existing meta plus the Lock_Mark | the text | default |
| Heard (open) | existing meta plus "Open" while a group exists | the text | default |

The Open_Mark and the Lock_Mark are text, so a screen reader and a person with colour removed can tell the kinds apart (Requirement 16.8). `Slip` gets a prop `groupHeld: boolean` from `Tape`; it is computed from `GroupView` at render, so the Open_Mark appears and disappears with the group (Requirement 10.8). The meta line of a `locked-no-key` slip has no group name, since the phone has no key for it.

The Gallery-only `GallerySlip` kinds `locked` and `locked-no-key` are removed from `GallerySlip` because they are now live kinds. `gallery-only.test.ts` is updated to list only `relayed`, `sos`, `location` and `safe`.

#### Focus, aria and contrast

- Every control of Requirement 16.5 is a `<button>` (or the switch button) with `min-width` and `min-height` of 44 px at 390 px, a visible `:focus-visible` outline (`--amber`, as existing), and an accessible name that contains its visible label.
- Reasons for disabled controls use `aria-describedby`.
- The bar has `role="group"` and `aria-label="Group key"` in the Open state. The Locked and Held-open states use `copy.group.bar.groupNamed(name)`, "Group key, <name>", built inside `copy.ts`. In the loading state it adds `aria-busy="true"` and the name "Group key, loading".

#### Contrast pairs (Requirement 16.9)

Backgrounds, read from the stylesheets:
- Sheet panel (`src/ui/components/Sheet.css`, `.sheet`): `linear-gradient(to bottom, var(--plate-hi), var(--plate))` under the faceplate grain PNG, text colour `var(--ink)`. Titles use `--ink`; `.sheet-body` and `.sheet-kicker` use `--ink-2`. Secondary buttons: `--cap-hi` to `--cap-lo`, label `--ink`. Primary buttons: `--key-top` to `--key-bottom`, label `--ink-on-key`. Both ends of every gradient are checked.
- Group key display: `--glass-hi` to `--glass`. Mini keys: `--cap-hi` to `--cap-lo`.
- The Mode_Switch row and its failure text sit on the faceplate (`--plate-hi` to `--plate`).
- Slip paper `--paper`; System_Slip paper `--paper-system`.

Ratios computed from `src/ui/styles/tokens.css` with the WCAG formula that `contrast.test.ts` uses. Glass, paper, key and print Tokens are the same in both modes; only `--plate*`, `--cap*`, `--ink` and `--ink-2` change.

| Text | Foreground | Background | Ghost | Beige 96 |
|---|---|---|---|---|
| Bar title "Open channel" | `--ink-on-glass-strong` `#dfe4de` | `--glass` `#0d0f0e` / `--glass-hi` `#1e2120` | 14.92 / 12.59 | same |
| Bar status, held group name | `--ink-on-glass` `#a3a9a3` | `--glass` / `--glass-hi` | 8.02 / 6.77 | same |
| Locked group name, check words | `--phosphor` `#7dffb2` | `--glass` / `--glass-hi` | 15.40 / 13.00 | same |
| "Key", "Share" labels | `--ink` | `--cap-hi` / `--cap-lo` | 15.87 / 10.57 | 16.47 / 11.12 |
| Mode_Switch label, failure text | `--ink` | `--plate-hi` / `--plate` | 11.20 / 9.34 | 13.97 / 12.13 |
| Sheet title, strong lines | `--ink` | `--plate-hi` / `--plate` | 11.20 / 9.34 | 13.97 / 12.13 |
| Sheet body, kicker, fine print, disabled reasons | `--ink-2` | `--plate-hi` / `--plate` | 6.47 / 5.40 | 6.60 / 5.74 |
| Secondary button labels | `--ink` | `--cap-hi` / `--cap-lo` | 15.87 / 10.57 | 16.47 / 11.12 |
| Primary button labels | `--ink-on-key` `#eef0ee` | `--key-top` `#3b3e42` / `--key-bottom` `#1e2023` | 9.38 / 14.26 | same |
| Group name field text | `--ink` | `--well` `#fafaf8` | 15.44 | 16.46 |
| Check words in the Sheets | `--phosphor` | `--glass` / `--glass-hi` | 15.40 / 13.00 | same |
| Locked_Slip and Sent text | `--print` `#1d1e21` | `--paper` `#fbfaf6` | 15.96 | same |
| Lock_Mark, Open_Mark, "Locked" meta | `--print-meta` `#55585c` | `--paper` | 6.85 | same |
| Hop text | `--print-hop` `#127a43` | `--paper` | 5.17 | same |
| System_Slips of this spec | `--print-system` `#121314` | `--paper-system` `#7c7d7f` | 4.51 | same |

No pair is below 4.5:1, so no Token changes. The closest is `--print-system` on `--paper-system` at 4.51:1, which the existing `contrast.test.ts` already pins. The Group name field reuses the message well Tokens (`--well`, `--ink`).

`contrast.test.ts` adds a `GROUP_KEY_PAIRS` list with one entry per row above (foreground, every background end, minimum 4.5), runs it in both modes through the existing `modes` and `colour()` helpers, and names each pair in its test title so the list of checked pairs appears in the output. It also asserts that `.sheet` in `Sheet.css` still uses `--plate-hi` and `--plate`, and that `.sheet-body` uses `--ink-2`, so a stylesheet change that moves the text onto a different Token fails the test. Labels of disabled controls are excluded, as WCAG 1.4.3 does.

### 8. copy.ts additions

All strings live in `src/ui/copy.ts` under `copy.group` (Requirement 15.4). "Figma" strings are copied from the node when the component is built. "Req" strings are given verbatim by the requirements. "Draft" strings are written by this design and go to the copy review (open item 1). The words "military", "bank-grade", "unbreakable", "unhackable", "100%", "completely secure", "radio", "walkie", "internet call" and the background-listening phrases of Requirement 15.6 appear in none of them; the source-scan test checks this (Requirement 15.9).

| Key | Text | Source |
|---|---|---|
| `bar.openTitle`, `bar.openStatus` | "Open channel", "Anyone nearby can read" | Figma 270:361 |
| `bar.key`, `bar.share` | "Key", "Share" | Figma 270:361, 270:375 |
| `bar.group` | "Group key" | Draft (accessible name) |
| `bar.loading` | "Group key, loading" | Draft |
| `bar.groupNamed(name)` | `Group key, ${name}` (for example "Group key, Shelter B"), the accessible name of the Locked and Held-open bars, never truncated | Draft |
| `bar.checkWords(words)` | `Check words: A, B, C, D` | Req 2.10 |
| `mode.locked`, `mode.open` | "Locked", "Open" | Req 11.12, Figma `318:3` and `318:7` |
| `mode.name(label)` | `Send mode, ${label}` | Draft |
| `mode.reasonLoading` | "Checking for a saved group key." | Draft |
| `mode.reasonSaving` | "Saving the mode…" | Draft |
| `mode.reasonBusy` | "A message is on the line." | Draft |
| `mode.failure` | "Couldn’t save the mode. Try again." | Req 14.14 |
| `transmit.locked(name)` | `Transmit, locked to ${name}` | Req 11.5 |
| `transmit.open` | "Transmit, open channel" | Req 11.5 |
| `sheet.openText1Lead`, `sheet.openText1Rest`, `sheet.openText2` | text of Figma 270:170 (lead set bold, then the rest), 270:172 | Figma |
| `sheet.createGroup`, `sheet.joinGroup`, `sheet.back`, `sheet.createKey`, `sheet.done`, `sheet.play`, `sheet.leaveLink`, `sheet.listen`, `sheet.ignore`, `sheet.join`, `sheet.stay`, `sheet.leave` | "Create group", "Join a group", "Back", "Create key", "Done", "Play key screech", "Leave this group", "Listen for key", "Ignore", "Join group", "Stay", "Leave group" | Req 1, 4, 6, 13 |
| `sheet.kicker.*`, titles of open, create, share, join | kicker and title lines | Figma 270:179, 270:205, 270:244, 270:269 (copied at build) |
| `create.honesty1` | text of Figma 270:194 | Figma |
| `create.honesty2` | "Locked messages hide what you write. People nearby can still hear that a message was sent." | Req 15.7 |
| `create.reasonEmpty` | "Give the group a name." | Draft |
| `create.reasonChar` | "That name has a character that can’t be used." | Draft |
| `create.reasonLong` | "That name is too long. Try a shorter one." | Copy review |
| `create.replace(name)` | `This replaces ${name}. You’ll stop reading its messages.` | Draft (wording of Req 7.5) |
| `create.replaceButton` | "Replace group" | Draft |
| `create.failed` | "Couldn’t create the group. Try again." | Draft |
| `share.earshot` | "Anyone who hears the key screech can join this group, including from a recording. Play it only where everyone who can hear it should be in the group." | Req 15.1 |
| `share.phone` | "Anyone who can open this phone can read the group key." | Req 15.3 |
| `share.callReason` | "The key screech works only in the same room. Switch to Room or Quiet." | Req 4.6 |
| `share.sendError(code)` | `BUSY`: "Another message is being sent. Try again in a moment." Other: "The key screech didn’t play. Try again." | Draft |
| `leave.ask(name)` | `Leave ${name}? To join again you need the key screech in the same room. Messages already on the tape stay readable.` | Req 13.2 |
| `leave.failed` | "Couldn’t remove the group key. Try again." | Req 13.6 |
| `join.body` | "Ask someone in the group to tap Share, then Play key screech. This phone will listen for it." | Copy review, contains "key screech" |
| `join.reasonPower` | "Turn the power on first." | Req 6.8 |
| `join.reasonMic` | "The microphone is off, so this phone can’t hear a key." | Req 6.9 |
| `offer.title(name)` | `Join “${name}”?` | Req 5.2 |
| `offer.textLead`, `offer.textStrong`, `offer.textRest` | "A phone nearby is offering this group’s key.", "Check that these four words match the other phone" (set bold), "before you join:" | Figma 270:284 shape; `textStrong` wording from the copy review |
| `offer.locked` | "Once you join, what you send is locked to this group." | Req 5.2 |
| `offer.replacing(name)` | `Joining replaces ${name}. You’ll stop reading its messages.` | Req 7.5 |
| `offer.ignored` | "Another group key was heard and ignored. Close this one, then ask for that key again." | Req 7.2 |
| `notices["key-offer"]` | title "Group key", text "A phone nearby offered a group key." | Req 5.4, title Draft |
| `notices["key-offer-bad"]` | text "A group key arrived that this phone can’t use." | Req 5.6 |
| `notices["key-offer-same"]` | text `You’re already in ${name}.` | Req 7.4 |
| `notices.joined` | text `Joined ${name}. Messages you send are now locked to this group.` | Req 6.4 |
| `notices.left` | text `Left ${name}. Messages you send are open again.` | Req 13.4 |
| `notices["key-not-saved"]` | text "This phone couldn’t save the group key. It will be forgotten when the app closes." | Req 14.6 |
| `notices["key-may-be-cleared"]` | text "Your browser may clear this key when storage is low. If it does, join the group again." | Req 14.16 |
| `notices["key-gone"]` | text `The key for ${name} is gone from this phone. Messages you send are open.` | Req 14.7 |
| `notices["key-store-corrected"]` | text "The group key bar was out of date. It now shows what’s saved on this phone." | Req 14.18, Draft |
| `notices["send-failed"]` | title "Couldn’t send", text "The message couldn’t be locked, so it wasn’t sent. Your text is still in the box." | Req 8.14, wording from the copy review |
| `slip.lockedLabel(group)` | `Locked · ${group}` | Figma 270:469 (exists) |
| `slip.lockedNoKey` | text of Figma 270:540 (exists) | Figma |
| `slip.lockedNoKeyShort` | "Locked with a group key you don’t have." | Req 21.8 |
| `slip.lockedMeta`, `slip.openMark`, `slip.lockedName` | "Locked", "Open", "Locked message" | Req 10.3, 10.4, 10.8 |
| `slip.keyOfferEnd` | "Group keys can’t be passed on. Join in the same room." | Req 5.4 (exists as `relay.endKeyOffer`) |

The `key-offer`, `key-offer-bad`, `key-offer-same`, `joined`, `left`, `key-not-saved` and `key-gone` notices take a name argument, so `notices` entries become `{ title, text: string | ((name: string) => string) }`. The `NoticeKey` union grows by those seven, `key-may-be-cleared`, `key-store-corrected` and `send-failed`.

### 9. Gallery

`GalleryName` adds the names below. `GalleryExtras` gains `group: GroupView`, so every state renders through the same components as the live app. A Gallery name never calls the Key_Store, `localStorage`, `newGroupKey` or `UiTransport.send` (Requirement 18.2). The fixtures use the group name "Shelter B" and the words `abandon`, `ability`, `able`, `about` (four entries of the Word_List; a test imports `WORD_LIST` and checks they are in it).

| Gallery name | Shows | Figma node | Size (Figma) |
|---|---|---|---|
| `key-open` | Key open sheet | `270:179` | 390 x 308 |
| `key-create` | Key create sheet | `270:205` | 390 x 294 |
| `key-share` | Key share sheet, Call reason off, no Group code card | `270:244` | 390 x 594 |
| `key-join` | Key join sheet, no "Scan code" | `270:269` | 390 x 263 |
| `key-offer` | Key offer sheet | `270:302` | 390 x 344 |
| `group-bar-open` | Bar, Open | `270:361` | 304 x 54 |
| `group-bar-loading` | Bar, Loading | `318:60` | 304 x 54 |
| `group-bar-locked-switch` | Bar, Locked with switch (the live Locked bar) | `318:21` | 304 x 118 |
| `group-bar-held-open` | Bar, Held open | `318:39` | 304 x 118 |
| `group-bar-locked` | Bar, Locked without switch, `showSwitch: false` (Gallery only) | `270:375` | 304 x 66.05 |
| `mode-switch-locked` | Mode switch, Locked | `318:2` | 304 x 44 |
| `mode-switch-open` | Mode switch, Open | `318:6` | 304 x 44 |
| `mode-switch-locked-disabled` | Mode switch, Locked, disabled | `318:10` | 304 x 44 |
| `mode-switch-open-disabled` | Mode switch, Open, disabled | `318:14` | 304 x 44 |
| `check-words` | Check words chips | `270:413` | 346 x 36 |
| `locked-slip` | Locked slip | `270:477` | 280 x 173.30 |
| `locked-no-key-slip` | Locked no key slip | `270:540` | 280 x 220.99 |
| `group-screen-07` | New screen 07, Key open sheet over the device | `249:2` (sheet `249:247`) | 390 x 844 (sheet 390 x 308 at y 536.10) |
| `group-screen-08` | New screen 08, Key create (name the group) | `250:2` (sheet `250:247`) | 390 x 844 (sheet 390 x 294 at y 550.10) |
| `group-screen-09` | New screen 09, Key share, without the Group code card | `251:2` (sheet `251:247`) | 390 x 844 (sheet 390 x 594 at y 250.10) |
| `group-screen-10` | New screen 10, Key join, without "Scan code" | `252:2` (sheet `252:247`) | 390 x 844 (sheet 390 x 263 at y 580.85) |
| `group-screen-11` | New screen 11, Key offered | `253:2` (sheet `253:247`) | 390 x 844 (sheet 390 x 344 at y 500.10) |
| `group-screen-12` | New screen 12, locked messages in the group (Locked bar, Locked and Sent slips) | `254:2` | 390 x 1539.21 |
| `group-screen-13` | New screen 13, locked message without a key | `255:2` | 390 x 1608.26 |

Screens 07 to 11 are 390 x 844 frames with the device (Device 370 wide, Faceplate 340 wide) under a 45% scrim and the sheet docked at the bottom. The device under the sheet is 1246.57 px high in Screens 07, 08, 10 and 11 and 1258.62 px in Screen 09; Screen 12's device is 1483.21 px and Screen 13's is 1552.26 px. Design QA compares the visible 390 x 844 viewport for 07 to 11 and the full frame for 12 and 13.

`docs/figma-source-map.md` changes (Requirement 18.4): every node above is listed with its size, status build (spec crypto) and Gallery name; `270:375` is marked Gallery-only; they leave the "Deferred items" list; the Group code card (`270:421`) and New screen 14 (`256:2`) stay deferred.

Design QA (Requirements 18.5 to 18.8): for every Gallery name above, one Figma `get_screenshot` at 2x or more of the listed node and one Playwright screenshot from `npm run dev` at 390 x 844, compared and recorded in `docs/ui-design-qa.md` with the node id, each difference, and the fix or the reason. Approved exceptions, recorded and not reported as failures:
- the Group code card (`270:421`) missing from the Key share sheet and New screen 09;
- the "Scan code" button (`270:262`) missing from the Key join sheet and New screen 10;
- share and join text without "scan this code";
- the honesty lines of Requirements 15.1, 15.3 and 15.7;
- the Call-channel text of Requirement 4.6;
- the Leave_Confirm of Requirement 13.2;
- the Open_Mark of Requirement 10.8;
- any Figma Sheet text that differs from the drafted copy, where the drafted copy wins.

The Loading, Locked with switch and Held open bar states and the Mode switch are in Figma and are compared, not excepted. The Loading state is compared with the open padlock at opacity 0.4. The Mode_Switch_Failure_Text inside the 44 px row is accepted (Requirement 14.14) and is recorded as an approved addition, since Figma has no failure variant. A visible difference from the thumb shadow spread is recorded under Requirement 18.6 with its fix or reason.

## Figma reference

Every Group_Key_Bar state and the Mode_Switch are in Figma. The values below were read with the Figma MCP (`get_metadata` on `270:376`, `318:18`, `318:21`, `318:39`, `318:60`, `318:2`, `270:375`, `270:413` and New screens `249:2` to `255:2`; `get_design_context` on `318:39`, `318:60`, `318:6` and `318:10`).

| Item | Node | Size | Key values |
|---|---|---|---|
| Group key bar set | `270:376` | variants below | |
| State=Open | `270:361` | 304 x 54 | unchanged from `ui-shell` |
| State=Loading | `318:60` | 304 x 54 | display 239.40 x 54, open padlock `318:62` (18 px at (14, 18)) at opacity 0.4, skeleton 96 x 10 and 140 x 8 in `--glass-hi`, radius 2, gap 4; "Key" 54.60 x 54 at opacity 0.55 |
| State=Locked (Gallery only) | `270:375` | 304 x 66.05 | display 224.62 x 66.05, "Share" 69.38 x 66.05 |
| State=Locked with switch | `318:21` | 304 x 118 | Key row 304 x 66 (display 225, "Share" 69, gap 10), Mode switch 304 x 44 at y 74 |
| State=Held open | `318:39` | 304 x 118 | Key row 304 x 66, "Open channel" + group name, Mode switch 304 x 44 at y 74 |
| Mode switch set | `318:18` | 4 variants, each 304 x 44 | label Barlow Condensed Bold 14, tracking 1.96, upper case, `--ink`; track 56 x 28 at (244, 8), radius 14; thumb 24, radius 12, left 30 (Locked) or 2 (Open); disabled opacity 0.55 |
| Check words | `270:413` | 346 x 36 | four chips 26 high at y 10 (74, 83, 56 and 74 wide for the sample words, 6 px apart), text 13 high at (10, 7) |

Loading state accessibility: `role="group"`, `aria-label="Group key, loading"`, `aria-busy="true"`. The open padlock at opacity 0.4 is decorative (`aria-hidden="true"`), as in the Open state. The disabled "Key" button has `disabled` and `aria-describedby` pointing at a visually hidden "Checking for a saved group key." Transmit is disabled in the same period and its name contains neither "locked" nor "open channel" (Requirement 11.6). When the load finishes the bar re-renders into Open, Locked with switch or Held open in the same render in which Transmit becomes enabled (Requirement 11.7). No live-region announcement is made, because the common case is no group. Figma gives no shimmer; the skeleton is static, so `prefers-reduced-motion` changes nothing here.

The icon frame `318:62` of the Loading state is the open padlock copied from State=Open, at opacity 0.4. The build reuses the open padlock asset that the Open and Held open states draw, with `opacity: 0.4` on the icon only (Requirement 11.8).

## CREDITS.md and README

`CREDITS.md` at the repository root:

```markdown
# Credits

Third-party material that Dial Tone ships or bundles. The README links here.

## BIP-39 English word list

- What: the 2048-word English list used for the four check words that two phones compare before joining a group. Bundled as `src/protocol/word-list.ts`, generated unchanged and in order from `bip-0039/english.txt`.
- Source: https://github.com/bitcoin/bips (BIP-39, "Mnemonic code for generating deterministic keys", by Marek Palatinus, Pavol Rusnak, Aaron Voisine and Sean Bowe).
- Licence: MIT. The BIP itself states: "This BIP falls under the MIT License." Its header lists "License: MIT".
- The repository commit the list was copied from: <commit hash, recorded when the file is generated>.

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this list and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

Licence notice, checked against `bip-0039.mediawiki` on the `master` branch of bitcoin/bips while writing this design: the header reads "License: MIT", the authors are the four names above, and the "Copyright" section reads, in full, "This BIP falls under the MIT License." The BIP gives no copyright holder or year, so `CREDITS.md` quotes that sentence, names the authors as the BIP lists them, and adds the standard MIT permission text without inventing a copyright line. The generator task records the commit hash of the copy it used.

README disclosure line, added to the existing disclosure list (next to ggwave and the fonts):

> The four check words shown when joining a group come from the BIP-39 English word list (MIT licence). See [CREDITS.md](CREDITS.md).

## Data Models

### Stored and in-memory shapes

| Name | Where | Fields | Lifetime |
|---|---|---|---|
| Key_Store record | IndexedDB `dialtone.v1`, store `group`, key `"active"` | `key` (16 bytes), `nameBytes` (1 to 32 bytes), `locked` (boolean) | Until leave or replace |
| Group_Hint | localStorage `dialtone.v1.flags` field `groupHint` | Valid_Group_Name string or `null` | Written only after a Key_Store save or load succeeds |
| Active_Group secrets | group service closure | key bytes, name bytes, `CryptoKey`, check words | Memory only; dropped on leave and replace |
| `GroupView` | `UiState.group` | as above, no key bytes | Memory only |
| Pending_Offer | group service closure and `GroupView.offer` | key bytes (service only), name, words | Memory only, never stored |
| Held_Wire | controller `held` map | wire bytes by slip id | Memory only, as in `relay` |
| `ReceiveState.closed` | controller `receive` | hex message IDs, at most 64 | Memory only |

### Wire examples

The KEY_OFFER frame for the name "Shelter B" (9 bytes) and a key `K` of 16 bytes:

```
B0      = 01 0 0 100 0 = 0x48    (ver=1, E=0, M=0, type=KEY_OFFER, rsv=0)
ROUTING = 0x00                   (hop=0, ttl=0)
ID      = 8 random bytes
BODY    = K (16) || 53 68 65 6C 74 65 72 20 42   ("Shelter B")
CRC     = 2 bytes
total   = 10 + 16 + 9 + 2 = 37 bytes (maximum 60 with a 32-byte name)
```

A sealed single-frame TEXT message of N bytes:

```
B0      = 01 1 0 000 0 = 0x60    (ver=1, E=1, M=0, type=TEXT, rsv=0)
ROUTING = hop 0, ttl SEND_TTL (3) = 0x03
ID      = 8 random bytes (also the first 8 bytes of the IV)
BODY    = ciphertext (N) || tag (16)
CRC     = 2 bytes
total   = 10 + N + 16 + 2 = N + 28, at most 140, so N <= 112
```

### Size table check

This spec adds no header field. The table in `frame-protocol` stays as it is; the rows that matter here are the 12-byte header and trailer plus the 16-byte tag, which leave 112 bytes of text per sealed frame (about 3 s per Call message more than open text only through the tag, since the IV is derived and not sent).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All properties use fast-check under Vitest with `environment: node` and Node's WebCrypto. Each runs at least 100 times, with `verbose` reporting so a failure prints its seed and path (Requirement 23.1). Properties 1 to 11 are in `src/protocol/*.prop.test.ts`. Properties 12 to 21, 24 and 26 are in `src/ui/model/*.prop.test.ts` and `src/ui/*.prop.test.ts`. Properties 22 and 23 are in `src/protocol`. Property 25 is slow. None of Properties 1 to 24 and 26 imports `vendor/ggwave.js` or `src/audio` (Requirement 23.15).

Reflection: round trip (1), tamper (2), wrong key (4) and the reference model (5) stay separate because each catches a different bug (wrong AAD or IV, missing check, wrong key handling, wrong tag length). Requirement 9.8 and 17.9 are one relay-invariance property (3). Requirements 10.5, 10.11 and 23.12 are one unopened-body property (15). The Requirement 12 checks are one mode-aware property (20).

### Property 1: Seal and open round trip

For all Group_Keys of `GROUP_KEY_LEN` random bytes, 8-byte message IDs, types 0 to 3 and 5, totals 1 to 16, indexes 0 to `total - 1`, and plaintexts of 0 to `plaintextCapacity({ encrypted: true, multi: total > 1 })` bytes (the generator includes 0 and the exact capacity), `sealBody` returns a body of exactly `plaintext.length + TAG_LEN` bytes, and `openBody` of the encrypted frame built from it (any hop and ttl 0 to 15), both directly and after `encodeFrame` then `decodeFrame`, returns the original plaintext. The key bytes, message ID and plaintext equal copies taken before the calls.

Module: `group-cipher.ts`. Generators: `fc.uint8Array({ minLength: 16, maxLength: 16 })`, ID and plaintext arrays, `fc.integer` for total and index (index derived by `fc.nat(total - 1)`).

**Validates: Requirements 8.1, 8.2, 8.3, 9.1, 9.10, 9.11, 23.2**

### Property 2: Tamper is detected

For all sealed frames of Property 1 and exactly one change: (a) one body byte XOR 1 to 255; (b) the body shortened by 1 to its length, or lengthened by 1 to 16 bytes; (c) one message ID byte XOR 1 to 255; (d) the type set to another value 0 to 5; (e) `total` set to another value 1 to 16 that keeps `index` below it; (f) `index` set to another value below `total`; (g) one byte of the encoded wire other than the hop-and-ttl byte and the CRC trailer XOR 1 to 255, with the CRC recomputed: `decodeFrame` returns an error, or `openBody` returns `ok: false` with `OPEN_FAILED`, `NOT_ENCRYPTED`, `BODY_TOO_SHORT` or `BAD_FRAME_INDEX`. `openBody` never returns `ok: true`.

**Validates: Requirements 9.5, 9.12, 17.10, 23.3**

### Property 3: Relay invariance

For all encoded sealed frames of Property 1 and all hop and ttl values 0 to 15 written by `patchRouting`, the patched wire decodes with the original ID, type, total, index and body, and `openBody` returns the original plaintext. For all sealed single-frame wires of a type other than KEY_OFFER with a starting hop and ttl 0 to 15, applying `relayWire` until it returns an error (at most 15 passes) gives wires that all open to the original plaintext, and no call to `importGroupKey`, `sealBody` or `openBody` is made by the relay (a recording `crypto.subtle` sees zero calls during the `relayWire` loop).

Module: `group-cipher.ts` with `relay.ts`. Seam: `installRecordingCrypto()` wraps `globalThis.crypto`.

**Validates: Requirements 9.8, 17.5, 17.9, 23.4**

### Property 4: Wrong key fails

For all sealed frames of Property 1 and all opening keys that differ from the sealing key, `openBody` returns `ok: false` with `OPEN_FAILED` and no plaintext. The opening keys come from two generators: independent random keys filtered to differ, and the sealing key with one of its 128 bits flipped.

**Validates: Requirements 9.5, 9.12, 23.5**

### Property 5: Seal output equals a reference AES-GCM call

For all inputs of Property 1, the body from `sealBody` equals the output of a `crypto.subtle.encrypt` call made in the test with `AES-GCM`, the IV `ivFor(messageId, index)`, the additional data `aadFor({ messageId, type, total })` and a tag length of 128 bits. The recording wrapper also checks that `sealBody` passes exactly that IV (12 bytes), that AAD (10 bytes) and `tagLength` 128.

**Validates: Requirements 8.3, 17.1, 17.2, 17.3, 17.8, 23.6**

### Property 6: Seal length guard

For all headers of Property 1 and all plaintexts of `plaintextCapacity({ encrypted: true, multi: total > 1 }) + 1` to 140 bytes, `sealBody` returns `PLAINTEXT_TOO_LONG` and the recording `crypto.subtle` sees no call. A plaintext of exactly the capacity is accepted.

**Validates: Requirements 8.4, 23.17**

### Property 7: Seal and open are total and check in order

For all frames with the encrypted flag set or clear, any type 0 to 5, hop and ttl 0 to 15, a message ID of 0 to 16 bytes, `total` and `index` from -1 to 17, and a body of 0 to 128 bytes, `openBody` resolves to a Result (never throws or rejects), leaves its input unchanged, and when several checks fail returns the first code in the order `NOT_ENCRYPTED`, `BODY_TOO_SHORT`, `BAD_ID_LENGTH`, `BAD_TYPE`, `BAD_FRAME_INDEX`, `OPEN_FAILED`. The same holds for `sealBody` on headers from the same ranges with plaintexts of 0 to 140 bytes, in the order `BAD_ID_LENGTH`, `BAD_TYPE`, `BAD_FRAME_INDEX`, `KEY_OFFER_ENCRYPTED`, `PLAINTEXT_TOO_LONG`, `SEAL_FAILED`. For `importGroupKey` on raw arrays of 0 to 32 bytes and for `checkWords` on keys of 0 to 32 bytes and names of 0 to 40 bytes, the result is a resolved Result whose error code, when any, is in that function's list in the Crypto_Error_Codes glossary entry (`importGroupKey`: `BAD_KEY_LENGTH`, `IMPORT_FAILED`; `checkWords`: `BAD_KEY_LENGTH`, `BAD_NAME`, `DIGEST_FAILED`, in that order).

**Validates: Requirements 2.5, 2.11, 8.1, 8.5, 8.6, 9.3, 9.4, 9.6, 9.7, 9.9, 23.8**

### Property 8: IVs never repeat

For all sequences of 3 to 50 `sealBody` calls over distinct (message ID, index) pairs, with the generator forcing pairs that share an ID and differ in index and pairs that share an index and differ in ID, the IVs recorded at `crypto.subtle.encrypt` are each 12 bytes, each equal `ivFor(messageId, index)`, and no two are byte-equal.

**Validates: Requirements 17.2, 23.16**

### Property 9: Check words

For all (Group_Key, Valid_Group_Name) pairs, `checkWords` returns exactly four words that are all in `WORD_LIST`, the same four in the same order on every call, and two results are equal if and only if both the key bytes and the name bytes are equal. The generator includes pairs sharing the key and differing in the name, and pairs sharing the name and differing in one key byte. A key of any other length returns `BAD_KEY_LENGTH` whatever the name; an invalid name with a good key returns `BAD_NAME`. One pinned example (fixed key, fixed name, expected four words) is a unit test.

**Validates: Requirements 2.1, 2.3, 2.4, 2.5, 2.11, 2.12, 23.9**

### Property 10: KEY_OFFER round trip

For all Group_Keys and all Valid_Group_Names of 1 to `GROUP_NAME_MAX` bytes (names built from 2-, 3- and 4-byte code points, and names of exactly 32 bytes), `keyOfferBody` then `makeFrames` (type 4, E 0, hop 0, ttl 0), `encodeFrame` gives wire bytes of exactly `28 + name.length` (at most 60); `decodeFrame` then `parseKeyOffer` returns key and name bytes equal to the input, in new arrays that do not alias the input.

**Validates: Requirements 3.1, 3.2, 3.6, 3.8, 3.10, 23.10**

### Property 11: Bad names and bad keys are rejected

For all keys and all names that are empty, longer than 32 bytes, ill-formed UTF-8 (overlong, encoded surrogates, above U+10FFFF, truncated, stray continuation), have a whitespace first or last character, or contain a control character, `keyOfferBody` returns `BAD_NAME` and `parseKeyOffer` of a KEY_OFFER frame with that body returns `BAD_NAME`. A key length other than 16 returns `BAD_KEY_LENGTH` first. A KEY_OFFER body shorter than 16 bytes returns `BODY_TOO_SHORT`, a body of exactly 16 returns `BAD_NAME`, and a non-KEY_OFFER frame returns `NOT_KEY_OFFER`. For all typed strings, `groupNameFromText` agrees with a reference model: trim, NFC, then `EMPTY`, `BAD_CHAR`, `TOO_LONG` in that order, with 32 ASCII letters accepted and 11 three-byte characters rejected.

**Validates: Requirements 1.2, 1.3, 3.3, 3.4, 3.5, 3.9, 3.11, 23.18**

### Property 12: Offer rules

For all sequences of 1 to 30 events drawn from heard KEY_OFFERs (same as the Pending_Offer, different, same as the Active_Group, different from it), Ignore taps and Join taps, run on `reduceOffers` plus the group service with a fake store: the Active_Group changes only on a Join tap with a Pending_Offer present and then equals that offer's key and name bytes; a heard offer becomes the Pending_Offer only when none is pending and it differs from the Active_Group; a pending offer stays byte-equal until an Ignore or Join clears it; a repeat of the pending offer prints no slip; an offer equal to the Active_Group prints exactly `key-offer-same`; message IDs play no part in any comparison; a join twice in a row prints one `joined` slip; an offer with `ownEcho` or a known Message_Key changes nothing.

**Validates: Requirements 5.1, 5.3, 5.6, 5.7, 5.10, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3, 7.4, 7.7, 7.8, 23.11**

### Property 13: Locked send length guard

While the Send_Mode is Locked, for all Unicode drafts that are empty or have 113 to 4 x 112 UTF-8 bytes (including 2-, 3- and 4-byte code points and drafts of at most 112 code points but over 112 bytes), `buildSealedWire` returns `EMPTY` or `TOO_LONG` and makes no call to `newMessageId`, `sealBody`, `crypto.subtle`, `makeFrames`, `encodeFrame` or `UiTransport.send`.

**Validates: Requirements 8.8, 12.6, 12.8, 23.7**

### Property 14: Sealed send

While the Send_Mode is Locked, for all drafts of 1 to 112 UTF-8 bytes (including drafts of exactly 112 bytes made of multi-byte characters), `buildSealedWire` returns a wire of exactly `N + 12 + 16` bytes and at most 140, which decodes to a single-frame TEXT frame with the encrypted flag set, hop 0 and ttl `SEND_TTL`, whose body opens with the group key to the UTF-8 bytes of the draft. Two builds of the same draft have different message IDs. When the first drawn ID is already in the Relay_State, a second is drawn; after three collisions the result is `ID_FAILED` and `sealBody` is not called. When `newMessageId` fails the result is `ID_FAILED`.

**Validates: Requirements 8.7, 8.9, 8.10, 8.12, 8.15, 23.14**

### Property 15: An unopened body never leaks

For all sealed TEXT frames of total 1 that do not open (wrong key from Property 4, no Active_Group, or a change from Property 2), `commitSealed` produces exactly one `locked-no-key` slip for the Message_Key; the slip has no `text` field and holds no byte array; no string on it contains the body bytes as hex, base64 or base64url; a recording `TextDecoder` stub receives none of the body bytes. For sealed multi-frame messages, the first failed frame produces one `locked-no-key` slip, chunks already opened are dropped, and later frames of that ID produce nothing.

**Validates: Requirements 10.3, 10.5, 10.11, 10.13, 23.12**

### Property 16: Ordered, once-only receive

For all sequences of frame events (sealed, open, duplicates, own echoes, KEY_OFFERs) and all completion orders of the `openBody` promises (a fake `openBody` whose promises resolve in a random permutation), the tape prints slips in arrival order, at most one slip per Message_Key, nothing for a copy that arrives while its `openBody` is pending, one `locked` slip for a complete sealed multi-frame message after its last frame opens and none before, and the Open_Mark rule: an open Heard slip shows the mark if and only if a group exists at render time.

**Validates: Requirements 10.1, 10.2, 10.6, 10.8, 10.10, 10.12, 10.14**

### Property 17: No key outside the Key_Store

For all runs of 1 to 20 operations drawn from create, join, leave, send and receive, with recording stubs for `localStorage`, the Cache API, IndexedDB and `console`, no value written outside the Key_Store record contains the Group_Key as 16 raw bytes, lowercase or uppercase hex, base64 with or without padding, base64url, or a JSON array of 16 numbers. The same holds for the tape, slips, the draft, the Group_Hint and the Pending_Offer. In the same runs, `askPersist` of the fake Key_Store is drawn per call from absent (`unavailable`), rejecting (`unavailable`), `granted` and `declined`: `askPersist` is called exactly once per successful create or join save and never for a failed save or a Mode_Switch write; exactly one `key-may-be-cleared` slip is printed per `declined` answer and none otherwise; and no `key-may-be-cleared` slip causes a `vibrate` call or a change of `connectUntil`.

**Validates: Requirements 5.9, 14.4, 14.8, 14.16, 23.13**

### Property 18: Leave and reload

For all sequences of 1 to 20 operations drawn from create, join, leave with a working delete, leave with a failing delete (fails or reaches the time limit), and reload (restore from the fake Key_Store), run on the group service: (a) a `left` slip is printed for a leave only when the fake store holds no record afterwards; (b) after a failed leave, the Active_Group, its key bytes, the Mode_Switch position and the Send_Mode equal their values before the leave, the failure text is shown, and no `left` slip and no other slip was printed; (c) after a reload the Active_Group equals the record in the fake store when one exists, with the Mode_Switch at the saved position, and there is no Active_Group when the store holds none. A create or join leaves exactly one record in the store, the new one. A failed save keeps the new group in memory with one `key-not-saved` slip and no Group_Hint.

**Validates: Requirements 13.3, 13.4, 13.6, 14.2, 14.5, 14.6, 14.7, 14.11, 14.13, 7.6, 7.9, 7.10, 23.19**

### Property 19: Mode switch

For all sequences of 1 to 20 operations drawn from create, join, switch-to-Open, switch-to-Locked, send, receive-sealed-frame and reload, on the group service and send path: a send builds a sealed wire if and only if a group exists and the Mode_Switch is Locked at the moment of the send; a received sealed frame sealed with the group key opens whatever the switch position; create and join set the switch to Locked; a switch writes the fake store with the same key and name bytes and the new `locked` value; a failed write keeps the old position and shows the failure text; a reload restores the saved position, and Locked when the field is missing; a switch is refused while the load is pending, a write is pending or a transmission is in flight.

**Validates: Requirements 8.17, 10.14, 11.12, 11.13, 11.14, 14.14, 14.15, 23.20**

### Property 20: Limit, meter and airtime follow the Send_Mode

For all texts and both Send_Modes: `draftView(text, mode).limit` equals `plaintextCapacity({ encrypted: mode === "locked", multi: false })` (spied, so no fixed number can pass); `bytes` equals `utf8ByteLength(text)`; `status` is `too-long` if and only if `bytes > limit`; the lit count is `min(24, ceil(bytes * 24 / limit))` (41 bytes light 9 segments Locked and 8 Open); `wireLength` is `bytes + frameOverhead(1)` Open and `+ TAG_LEN` Locked; a draft of 113 to 128 bytes is over-limit Locked and within the limit Open with the text unchanged; 56 `é` characters are within the Locked limit and 57 are over. Changing the mode changes the Transmit accessible name, the limit and the airtime request length in one derived view (`sendModeOf` is the only source).

**Validates: Requirements 11.5, 11.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 20.4**

### Property 21: Key record validation

For all stored values (valid records, wrong key length, missing key or name, name that is not a Valid_Group_Name, `locked` missing or not a boolean, extra fields, non-objects), `validateRecord` returns a record only for a 16-byte key and a Valid_Group_Name, loads `locked` as `true` when missing or not a boolean, never throws, and the record it returns holds exactly `key`, `nameBytes` and `locked`.

**Validates: Requirements 14.1, 14.9**

### Property 22: WebCrypto failures resolve as Results

With `crypto.subtle` stubbed by `failingSubtle(method)` so that `importKey`, `encrypt`, `decrypt` or `digest` rejects, for all inputs that pass the earlier checks of the function (16-byte raw keys; headers and plaintexts of Property 1; sealed frames of Property 1; 16-byte keys with Valid_Group_Names): `importGroupKey` resolves to `IMPORT_FAILED`, `sealBody` to `SEAL_FAILED`, `openBody` to `OPEN_FAILED` and `checkWords` to `DIGEST_FAILED`. No call throws or rejects, and no failed Result carries a value.

**Validates: Requirements 2.15, 8.1, 8.6, 9.5, 9.7, 23.21**

### Property 23: messageKey agrees with frameKey

For all frames `decodeFrame` returns from wires built by `makeFrames` and `encodeFrame` (any type, total 1 to 16, any index below total, any hop and ttl), `messageKey(frame.header.messageId, frame.header.index)` equals `frameKey(frame)`, is the 16 lowercase hex characters of the message ID, a colon and the decimal index, and two frames give equal keys if and only if their message IDs and indexes are equal.

**Validates: Requirements 8.9, 10.10, 22.9**

### Property 24: Stored group slips and hint load safely

For all stored tapes built from valid `locked`, `locked-no-key`, `sent` (with and without `group`) and System slips with the notice keys of this spec (including `key-may-be-cleared` and `key-store-corrected`), then mutated by a generator (a group name that is not a Valid_Group_Name, an array-valued field, a stored `text` on `locked-no-key`, a `passedOn` other than `true`, an unknown notice key, a hop outside 0 to 15), and for all stored `groupHint` values: loading never throws; a slip is kept exactly when the rules of the `persist.ts` table hold; a kept `locked-no-key` slip has no `text`; a `passedOn` other than `true` is removed without dropping the slip; a kept `locked` slip's `bytes` equals `utf8ByteLength` of its stored text; and the hint loads as itself when it is a Valid_Group_Name and as `null` otherwise.

**Validates: Requirements 20.9, 20.10, 20.13**

### Property 25: A sealed frame survives the modem or is rejected (slow)

For all sealed frames and KEY_OFFER frames `encodeFrame` accepts, sent through real ggwave under each channel profile (few runs, at most 20 per profile), the received bytes decode to a frame equal to the one sent that opens to the sent text, or fail to decode, or ggwave returns nothing. A frame that opens to different text fails the test. The file is `src/audio/group-channel.slow.test.ts` and imports only `src/audio` and `src/protocol`.

**Validates: Requirements 23.15**

### Property 26: Late store results reconcile to the record

For all sequences of 1 to 25 operations drawn from create, join, leave, Mode_Switch move, reload and "complete a late call", run on the group service with `createFakeKeyStore` and a fake `Timer`: after every timed-out call has had its late completion and the model has settled (`settled()` resolved, timer advanced past every limit), (a) the Active_Group key and name bytes, the Mode_Switch position and the Send_Mode equal the record in the fake store, or there is no Active_Group and the Send_Mode is Open when the store holds none; (b) one `key-store-corrected` slip was printed for a reconcile if and only if `changed(shown before, shown after)` was true for it, and at most one per reconcile, with no `vibrate` call and no change of `connectUntil` for it; (c) no `left` slip was printed while the fake store held a record; (d) no reconcile load overlapped another reconcile load or a create, join, leave or Mode_Switch write; (e) the draft is unchanged and no `UiTransport.send` call was made by a reconcile.

Generators:
- Each record call of an operation draws its outcome from `ok`, `fail`, `late-commit` and `late-no-commit`. A `late-*` call hangs past the limit; the test advances the fake `Timer` by `KEY_STORE_TIME_LIMIT_MS`, so the service sees a failure (Leave_Failure_Text, Mode_Switch_Failure_Text, `key-not-saved` or a failed start load).
- "Complete a late call" picks one outstanding `late-*` call. For `late-commit` the fake store applies the write (or delete, or for a load nothing) to its record first, then settles the call; for `late-no-commit` it settles without changing the record.
- Late completions are drawn at any point, including while another operation or a reconcile is in progress, and several in a row, so merging and the single extra queued reconcile are exercised.
- Reconcile loads draw `ok` only, because a failing reconcile load keeps the shown state on purpose (Requirement 14.22, covered by a unit example). A late `load("reconcile")` is also covered by that example: it raises no further reconcile.
- Reload builds a new service on the same fake store and runs `start`.

**Validates: Requirements 14.12, 14.17, 14.18, 14.19, 14.20, 14.21, 14.23, 14.24, 14.25, 23.22**

## Error Handling

| Condition | Where | Response | Requirement |
|---|---|---|---|
| `newGroupKey` returns `BAD_RNG`, or `importGroupKey` returns `BAD_KEY_LENGTH` or `IMPORT_FAILED`, on create | group service | Keep the old group and record; `create.error` shows `create.failed`; "Create key" re-enabled | 1.10 |
| `checkWords` returns `DIGEST_FAILED` (or any error) on create | group service | Same as the row above: the create stops before the group changes | 1.10, 2.13 |
| `importGroupKey` returns `BAD_KEY_LENGTH` or `IMPORT_FAILED` on join | group service | Clear the offer, close the sheet, print `key-offer-bad`, no `joined` | 6.10 |
| `checkWords` returns `DIGEST_FAILED` for an offer | group service | Clear the offer, print `key-offer-bad`, show no words | 2.13, 5.6 |
| `importGroupKey` returns `IMPORT_FAILED` or `checkWords` returns `DIGEST_FAILED` for a loaded record | group service | Treated as a failed load: Send_Mode Open, the record stays in place, `key-gone` when a hint exists | 14.7, 14.11 |
| `sealBody` returns `SEAL_FAILED`, or `openBody` returns `OPEN_FAILED` because `subtle` rejected | send path, receive queue | Same as any seal or open error: no send and a `send-failed` notice, or one `locked-no-key` slip | 8.14, 10.3 |
| Key_Store save fails or times out | group service | Keep the group in memory, Locked, `persisted: false`, no hint, one `key-not-saved`; try to remove the old record when a group was replaced | 7.9, 7.10, 14.6 |
| Key_Store load fails, times out, no record or corrupt, and a hint exists | group service | Send_Mode Open, hint cleared, one `key-gone` | 11.9, 14.7, 14.12 |
| Same, and no hint | group service | Send_Mode Open, no slip | 14.11 |
| Key_Store delete fails or times out on leave | group service | Stay in the group; sheet open; `leave.failed` text; Leave button enabled again; no slip | 13.6 |
| Mode write fails or times out | group service | Old position kept; `mode.failure` shown until the next activation | 14.14 |
| Mode switch in memory-only group | group service | Moves in memory with no write | 14.14 |
| `sealBody` or `encodeFrame` fails while Locked | controller | Nothing sent, draft kept, `ERROR` readout, `send-failed` notice. No open fallback | 8.14, 20.12 |
| No usable message ID in 3 tries | controller | `ID_FAILED`; nothing sent; draft kept | 8.15 |
| `UiTransport.send` returns an error for a screech | group service | Reason shown in the share sheet until the next tap; no slip; no retry | 4.8, 4.9, 4.11 |
| Channel is Call | share sheet | "Play key screech" disabled with the reason | 4.6 |
| `openBody` fails, or no group | receive queue | One `locked-no-key` slip, no text, body never decoded | 10.3, 10.5, 10.11 |
| Sealed frame of a type other than 0 to 3 | receive queue | `unreadable` notice, `openBody` not called | 10.7 |
| KEY_OFFER with a bad name | controller | One `key-offer-bad` slip, no offer change | 5.6 |
| KEY_OFFER is the own echo or a known Message_Key | classifier | Nothing | 5.7, 5.10 |
| A different offer while one is pending | offers.ts | First offer kept, ignored-offer note shown | 7.2 |
| Stored slip with an invalid group name, an array field, or an unknown kind | persist.ts | Slip dropped, the rest of the tape loads | 20.9, 20.13 |
| Stored `groupHint` not a Valid_Group_Name | persist.ts | Loads as no hint | 20.10 |
| IndexedDB absent, blocked or failing | key-store.ts | `load` is `failed`, `save` and `remove` are `false`; never throws | 14.10 |
| `navigator.storage.persist` missing, rejecting, reaching the time limit or resolving `true` | key-store.ts, group service | `unavailable` or `granted`; no slip, no state change | 14.8, 14.16 |
| `navigator.storage.persist` resolves `false` after a create or join save | group service | One quiet `key-may-be-cleared` slip; no haptic, no LED or Status_Window change; group unchanged | 14.16 |
| Haptic call throws on join | controller | Join and slip still complete | 16.4 |
| A load, save, delete or Mode_Switch write settles after the time limit | guardKeyStore, group service | Value not applied; one `late` event; a reconcile is queued, merged or marked `again` | 14.12, 14.17, 14.21 |
| Late result while a create, join, leave or Mode_Switch write is in progress | group service | Reconcile waits until `opsInFlight` is 0 | 14.20 |
| Reconcile load fails, times out, or `importGroupKey` or `checkWords` rejects the record | group service | Shown group, switch, Send_Mode, bar and hint kept; no slip; its own late load starts nothing | 14.22 |
| Reconcile finds a record different from what was shown | group service | Group, switch, Send_Mode, bar and hint set from the record; one quiet `key-store-corrected` slip | 14.17, 14.18, 14.24 |
| Reconcile finds the record equal to what was shown | group service | `persisted: true` and hint set as needed; no slip | 14.19 |
| Reconcile finds no record while the Key_Share_Sheet is open | group service | No group; Share sheet closed in the same update | 14.25 |
| Reconcile while a transmission is in flight | group service | The send continues with the key and mode read at its tap; draft unchanged | 14.23 |

## Testing Strategy

PBT applies to the protocol modules, the offer rules, the group service with a fake store, the send build, the receive commit and the record validation, because they are pure or have injected ports and their behaviour varies widely with input. PBT does not apply to the IndexedDB glue, the Sheets, the bar and the CSS. Those use example tests, markup snapshots and Playwright.

### Property-based tests (fast-check, Node)

| File | Properties |
|---|---|
| `src/protocol/group-cipher.prop.test.ts` | 1 to 8, 22 (import, encrypt, decrypt) |
| `src/protocol/check-words.prop.test.ts` | 9, 22 (digest) |
| `src/protocol/key-offer.prop.test.ts` | 10, 11 |
| `src/protocol/frame.prop.test.ts` (extended) | 23 |
| `src/ui/model/persist.prop.test.ts` (extended) | 24 |
| `src/ui/model/offers.prop.test.ts` and `group-state.prop.test.ts` | 12, 18, 19, 26 (service with the fake store and a fake `Timer`) |
| `src/ui/model/send-sealed.prop.test.ts` | 13, 14 |
| `src/ui/model/receive.prop.test.ts` (extended) | 15, 16 |
| `src/ui/model/draft.prop.test.ts` (extended) | 20 |
| `src/ui/model/key-store-port.prop.test.ts` | 21 |
| `src/ui/group-storage.prop.test.ts` | 17 |
| `src/audio/group-channel.slow.test.ts` | 25 |

Each property test carries the tag `Feature: crypto, Property N: <title>` in a comment. The slow file is picked up by `vitest.slow.config.ts`.

Seams:
- WebCrypto: `installRecordingCrypto()` (above). It records `importKey`, `encrypt`, `decrypt` and `digest` and can fail one method. Production code reads `globalThis.crypto.subtle` on every call, so this needs no injected parameter and keeps the "global crypto only" rule (Requirement 19.7).
- Key_Store: `createFakeKeyStore(opts)` in `src/ui/model/fake-key-store.ts` holds one record in memory and takes a script of outcomes (`ok`, `fail`, `hang`, `late-commit`, `late-no-commit`) for `load`, `save` and `remove`, and a script of `askPersist` answers (`granted`, `declined`, `unavailable`, `hang`). `hang` never resolves. A `late-*` call stays pending until the test calls `finishLate(id)`, which applies the write to the record first for `late-commit` and then settles the call. The time limit is exercised with a fake `Timer` advanced by the test. The fake also logs the start and end of every call, which Property 26 (d) checks for overlap.
- Time: a fake `Timer` (`set`, `clear`, `advance(ms)`).
- RNG: `newGroupKey(rng)` and `newMessageId(rng)` take injected generators, so ID collisions and `BAD_RNG` are testable.
- Storage recording: a `StorageLike` stub, a spy on `console`, and the fake Key_Store's record log. No Cache API call exists in the code; the stub is a trap that fails the test if called.
- Transport: the existing `createFakeTransport` with `send` counters, for Properties 13 and 16.
- Receive ordering: Property 16 injects a fake `open` function into the controller's receive branch (`ControllerDeps.open?: typeof openBody`) so tests control completion order.

### Unit and example tests

- `word-list.test.ts` (Requirement 2.14) and one pinned `checkWords` vector.
- UTF-8 vectors for `key-offer.ts`: `C0 80`, `ED A0 80`, `F4 90 80 80`, `E2 82`, `80`, valid 2-, 3- and 4-byte names.
- Layering and scan tests: `layering.test.ts` changes; `scan.test.ts` asserts `indexedDB` appears only in `key-store.ts` (test files may stub it), no network facility and no `http://` or `https://` text in the group files (Requirement 19.8), the fixed strings of Requirements 15.1, 15.3 and 15.7 occur as literals only in `copy.ts`, and the copy contains none of the banned words (Requirement 15.9).
- `key-store.test.ts` with a hand-written `IDBFactory` stub: a successful replace is one readwrite transaction (`put` on the fixed key) resolved at `complete`; `askPersist` maps a missing `navigator.storage.persist` and a rejection to `unavailable`, `true` to `granted` and `false` to `declined`, and never throws; an `open` error, `onblocked` and a missing factory resolve as failed; a corrupt record is reported `none` and a delete is attempted; a record with `locked` missing loads Locked.
- Component snapshots with `preact-render-to-string`: the four bar states and the switch (role, `aria-checked`, name, 44 px class), `CheckWords` (one accessible name, no chips for fewer than four words), Locked, Locked no key and Sent slips (Lock_Mark, no text on no-key), the Open_Mark, the five sheets (no key bytes in any attribute).
- Controller examples with the fake transport and fake store: create then reload; second tap on "Join group"; Escape and scrim paths; screech disabled on Call and while sending; join haptic differs from the send and receive patterns; Transmit disabled until the load finishes; a create whose `askPersist` answers `declined` prints one `key-may-be-cleared` slip with no `vibrate` call and `statusView` unchanged.
- `frame-heard` examples on `reduce`: power on sets `connectUntil` to `now + CONNECT_HOLD_MS` and `statusView` shows MR, RD and `CONNECT` until then; power off changes nothing; a KEY_OFFER repeat (no slip) still shows the hold and gives one `[40, 60, 40]` haptic; a sealed frame gives one haptic at arrival and none when its slip prints.
- Reconcile examples on the group service with the fake store: a failing or timed-out reconcile load keeps the shown state and prints nothing, and its late settle starts no further reconcile (Requirement 14.22); a late leave delete that committed closes an open Key_Share_Sheet and prints one `key-store-corrected` slip with no `vibrate` call and `statusView` unchanged; `guardKeyStore` calls `onLate` exactly once per timed-out call and never for a call that finished in time.
- `checkWords` returns a Promise: tests `await` it; one unit test checks that a failing `digest` resolves to `DIGEST_FAILED` and never rejects, and one checks that `importGroupKey` resolves to `IMPORT_FAILED` when `importKey` rejects.
- Contrast table test with every pair of "Contrast pairs (Requirement 16.9)", both modes.
- Gallery test: every new name resolves, fixtures use a Valid_Group_Name and words from `WORD_LIST`, and rendering a name makes no Key_Store, localStorage, `newGroupKey` or `send` call.
- Playwright (Chromium): create a group offline, transmit a sealed frame, reload and see the group restored, leave after the confirm (Requirement 19.10). The group bar and sheets are compared with Figma in the Design QA task. Real two-phone key exchange is checked by hand on devices, as `tech.md` says for audio.

### Impact on existing tests

| Test | Change |
|---|---|
| `controller.test.ts` | Controllers get a Key_Store: tests pass `keyStore: null` (load finishes at once with no group) so Transmit works as before, or the fake store. |
| `draft.test.ts`, `meter.test.ts` | Unchanged; the mode argument defaults to `open`. |
| `receive.prop.test.ts` | KEY_OFFER and encrypted TEXT no longer print `unreadable`; the new rules replace those cases. |
| `persist.test.ts`, `persist.prop.test.ts` | New flag field, new slip kinds and notice keys (including `key-may-be-cleared`); round trips compare the stored shape. |
| `reducer.test.ts`, `status.test.ts` | The `frame-heard` event and the `locked` and `locked-no-key` kinds in the hold rule. |
| `frame.test.ts` | `messageKey` and `frameKey` give the same string; the format is unchanged. |
| `channel-switch` snapshots and `e2e/chassis.spec.ts` | The track and thumb recipes move into shared Tokens with no visual change. |
| `gallery.test.ts`, `gallery-only.test.ts` | New names; `locked` and `locked-no-key` leave the gallery-only list. |
| `relay-view.prop.test.ts` | `locked`, `locked-no-key` and `key-offer` are relayable kinds. |
| `layering.test.ts` | Changes above. |
| `Tape.test.ts`, `Slip.test.ts`, `Device.test.ts`, `Screen.test.ts` | New props and the bar in the slot. |

## Security Considerations

What is protected: the text of a sealed message from anyone who hears it without the key, including relays. A changed byte in a sealed body, message ID, type, total or frame index makes the frame fail to open (Properties 2 and 4). The key never leaves the Key_Store record except as the key screech the person plays.

What is not protected:
- Anyone who hears the key screech, or a recording of it, can join. The share sheet says so before the button (Requirement 15.1).
- Anyone who can use the unlocked phone, or read the browser's site data, can read the key. The share sheet says so (Requirement 15.3). This is not a defence against a seized or compromised device.
- Every member holds the same key. Any member can write a message that looks like it came from any other member. There is no sender identity.
- Listeners learn that a message was sent, when, its length, its type, its message ID, hop and ttl.
- Opened messages stay on the tape in plain text, like open messages.
- Open messages carry no authentication. Anyone nearby can forge one, or clear the encrypted flag on a sealed frame so a receiver tries to show ciphertext as open text. The Open_Mark lets a person tell open slips from locked ones when they hold a group.
- Old frames can be replayed. Dedupe catches short-term copies only.
- Between a store call that times out and the reconcile that follows its late result, the phone can show a state that differs from the stored record. The reconcile then corrects the bar and prints `key-store-corrected`. A Transmit tapped in that window seals with the key it read at the tap.
- The browser may evict the Key_Store under storage pressure. The phone asks for persistent storage after each create or join save and prints `key-may-be-cleared` when the browser declines; it cannot prevent eviction.

Design choices with a security effect:
- No open fallback. A draft that cannot be sealed while Locked is not sent (Requirement 8.14).
- The Send_Mode is read once at the Transmit tap. The switch is disabled while a build or send is in flight, so the mode cannot change between the tap and the send.
- A second offer never replaces the first while a sheet is open, so a key cannot be swapped after the words were compared (Requirement 7.2). The Offer sheet focuses "Ignore" first.
- Four check words carry 44 bits, derived with one plain SHA-256 and no slow derivation. This is accepted for these reasons:
  - The attack the words stop is a nearby attacker who plays a different key screech and hopes the joiner accepts it. To pass, the attacker's key must give the same four words as the honest key, which takes about 2^44 (1.8e13) SHA-256 trials on average.
  - That search has to finish in real time. The words are compared while both screens are open, and the rule that a second offer never replaces the one on screen (Requirements 7.2 and 7.3) means the attacker cannot swap in a matching key after the comparison starts: a later offer is discarded and reported, and a tap on "Join group" joins the key whose words the sheet shows. So a precomputed match has to be played first, before the honest screech, and must match words the attacker cannot know in advance, because the honest key is fresh random bytes.
  - A slow derivation such as PBKDF2 would raise the cost of each trial, but it would slow every join and every check-word render on a low-end phone, and it adds nothing against the real-time attack that the second-offer rule already covers.
  - The words do not defend against an attacker who controls the honest sender's screen or the joiner's phone. People must compare the words with the sender's screen.
- Nonce safety. IVs come from a random 64-bit message ID plus the frame index, never repeat for distinct pairs (Property 8), and are never sent. The chance that two messages under one key share an ID is about n^2 / 2^65: 2.7e-8 at 1,000,000 messages. A repeated ID with the same index reuses a GCM nonce, which leaks the XOR of two plaintexts and exposes the authentication key. The known limit is 1,000,000 messages per Group_Key. One message every 30 seconds reaches it in about one year (1,051,200 messages). The app has no rotation control, does not count sealed messages and does not enforce the limit (Requirements 17.6, 17.7). A new group, a join or a leave changes the key.
- The key is held as a non-extractable `CryptoKey` for sealing and opening. The raw bytes stay in memory only to play the key screech and to rewrite the record on a mode change.
- Untrusted text. The Group_Name from a KEY_OFFER and slip text from sound are rendered as text, never as HTML. Names pass `validGroupNameBytes` before they reach the UI, so they hold no control characters.
- KEY_OFFER is never relayed (relay Requirement 1.3), is sent with hop 0 and ttl 0, and never prints a Pass_On_Action.
- No network. None of the new files uses `fetch`, XHR, WebSocket, EventSource or `sendBeacon`, and none contains `http://` or `https://` text (the licence URL is in `CREDITS.md`, which is not scanned).

## Design parameters resolved

| Parameter | Value |
|---|---|
| Bar heights (bar, slot), from Figma | Open `270:361` 54, 76. Loading `318:60` 54, 76. Locked with switch `318:21` 118, 140. Held open `318:39` 118, 140. Locked without switch `270:375` 66.05 (Gallery only, not in the slot). |
| Mode switch, from Figma `318:18` | 304 x 44 row, 8 px below the 66 px key row; track 56 x 28; thumb 24; disabled opacity 0.55 |
| Heard hold, from `reducer.ts` | `CONNECT_HOLD_MS` 3,000 ms, reused for `frame-heard`, `locked` and `locked-no-key` |
| Receive haptic, from `controller.ts` | `VIBRATE_HEARD` `[40, 60, 40]`; send `VIBRATE_SENT` 30 |
| Join haptic pattern | `[25, 50, 25, 50, 90]` ms. Different from the send pattern `30` and the receive pattern `[40, 60, 40]`. |
| Key_Store_Time_Limit | 2,000 ms |
| ID attempts per sealed build | 3 |
| `CLOSED_MAX` (sealed message IDs remembered as finished or failed) | 64 |
| Sheet copy not in Figma | Drafts in the copy table, reviewed in open item 1 |
| Reconciles running at once | 1, plus at most 1 queued |
| Key offer slip hop and ttl on the sender | hop 0, ttl 0 |

## Open items for review

1. **Copy review.** Every string marked Draft in the copy table needs review, including the bar, switch and sheet reasons, the `key-may-be-cleared` text and the `key-store-corrected` text (Requirements open item 1).