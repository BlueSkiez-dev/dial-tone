# Requirements Document

## Introduction

Quick actions are three emergency messages: SOS, I'm safe and Location. Each is short, so it takes little airtime, and each prints a distinct slip on the phone that hears it. They use the message types that `frame-protocol` already reserves (LOCATION = 1, SAFE = 2, SOS = 3), so this spec adds no header field and no header byte. It defines the three message bodies, how I'm safe and Location are staged in the message well and sent with Transmit, how SOS is sent (a 2-second hold, or a tap followed by "Send SOS now"), the one-time position read, the receive side (slips and cues), and the copy that tells people what these messages can and cannot do.

This spec fills the body formats that `frame-protocol` leaves open ("message body formats for LOCATION, SAFE, SOS ... (`ui-flows` and later specs)"). It also mounts the two Reserved_Slots that `ui-shell` Requirement 15 keeps collapsed (Quick keys, Figma `270:389`, slot `273:188`, 304 x 40; SOS button, Figma `213:377`, slot `273:208`, 78 x 95) and turns on the Slip variants SOS `213:480`, Location `270:569` and I'm safe `270:589`, which exist today only as Gallery components. The SOS hold ring, the Quick keys and the three Slip variants already exist as Preact components (`SosButton.tsx`, `QuickKeys.tsx`, `Slip.tsx`, `SosSlip.tsx`), as do the tokens `--sos`, `--sos-hi`, `--sos-lo`, `--sos-edge` and `--print-sos`.

The content of this spec follows Figma New screen 14 (`256:2`, "I'm safe and Location"). The confirmed nodes are:

| Figma node | Element | Content |
|---|---|---|
| `256:192` | Quick key | "I’m safe" |
| `256:197` | Quick key | "Location" |
| `256:217` | SOS button label | "Hold 2 s" |
| `256:244` | Location slip kicker | "LOCATION" |
| `256:247` | Location slip coordinates | "6.4612, 3.4031" (4 decimals, display only) |
| `256:250` | Location slip note line | for example "Water point, blue gate" |
| `256:257` | Location slip distance | "1.2 km NE of you" (km or m, 8-point compass, "of you") |
| `256:277` | I'm safe slip kicker | "I’M SAFE" |
| `256:279` | I'm safe slip note line | the Note |
| `321:30` | Well stamp set | Variants `321:8` Type=I’m safe, `321:14` Type=Location, `321:22` Type=Location stale. 28 px high, hugs content, fill `--cap`, 1 px `--plate-lo` inside edge, shadow 0 1 1 rgba(0,0,0,.12), radius 4. Icon 16 px (check in `--meter-ok`, pin in `--ink`), label Barlow Condensed SemiBold 12 `--ink`, age text IBM Plex Mono 10 `--ink-2`. Stale adds an "OLD" chip (Barlow Condensed Bold 11, uppercase, `--ink` on `--meter-warn`, radius 3). × glyph 16 px `--ink-2` in a 28 px frame. |
| `321:35` | SOS card | 304 wide, hugs height (172 px with the current copy), padding 12, gap 10, fill `--cap`, radius 8, Slip shadow. Send SOS now key 280 x 48 in Transmit key styling, label Barlow Condensed SemiBold 16 uppercase, tracking 1.6, `--ink-on-key`. Then the SOS_Open_Notice (IBM Plex Sans SemiBold 12, `--ink`) the SOS_Honesty (IBM Plex Sans Regular 12, `--ink-2`) and the SOS_Hold_Tip (IBM Plex Sans Regular 12, `--ink-2`). |
| `321:40` | Finding hint | 276 x 44 inside the Status_Window glass. "Finding your position…" in IBM Plex Mono Medium 11.5, `--ink-on-glass`. "Cancel" in Barlow Condensed SemiBold 12, uppercase, tracking 1.2, underlined, `--ink-on-glass-strong`, 44 px hit area. |

The Figma well for a staged I'm safe shows "✓ I’m safe." with the meter "15 / 128 B" and "~1.4 s on air". The Design QA task must compare the built screens with Figma.

Decisions made in this spec, for review:

1. **I'm safe and Location stage a message and do not send.** A tap on either key stages a SAFE or LOCATION message in the message well, with its stamp, the optional typed Note, the meter and the airtime. The Transmit key sends it. The older `design-system.md` text said the key "prefixes the message with ✓ I'm safe." Requirement 18.5 replaces it with this staged model.
2. **Location reads the position on the tap that stages it** and attaches it to the staged message. The tap is the consent. The app never reads the position on load, on power-on, on hearing a message, on pressing Transmit, or in the background, and it never uses `watchPosition`.
3. **SOS always sends open**, whatever the Send_Mode is. The hint reads "SOS is sent open so anyone nearby can read it." Only SAFE and LOCATION follow Locked or Open. The app shows and announces this while Locked (Requirement 21).
4. **Guard for SOS: a 2-second hold, or a tap followed by "Send SOS now".** The hold matches the Figma button ("Hold 2 s", a ring that fills over 2 s, early release cancels) and the existing `SosButton`. A plain tap or click sends nothing. It shows the SOS card with a "Send SOS now" button for 5 seconds, and activating that button sends. A person with wet hands or a screen reader can use the button, and a synthetic click on the SOS key alone never sends.
5. **Position format: 7 bytes.** Latitude 3 bytes, longitude 3 bytes, accuracy 1 byte (see the size table). Text in decimal degrees would cost about 20 bytes. The slip shows 4 decimals for display only, and the 7 bytes keep full precision.
6. **SOS gets a larger TTL than other messages**, as `frame-protocol` design foresees ("SOS wants a larger one"). The value is a design parameter, proposed as 7 and accepted.
7. **Distance and bearing use the position this phone read at its latest Location read in this power-on.** The app never reads a position just to show a distance.
8. **No separate size caption before sending.** The staged readout in the well (meter and airtime) covers I'm safe and Location. SOS shows its size on the Sent slip and its airtime in the Status_Window after sending (Requirement 14).
9. **Sent slips carry the stamp of their type** (accepted).
10. **SOS cancels a pending Location read** (accepted).
11. **A Location read lasts up to 30 seconds from the tap, and the user can cancel it.** A cold GPS fix takes 15 to 30 s. The app shows "Finding your position…" with a Cancel control, and accepts any fix that arrives before Cancel or the 30 s limit, including after a slow permission answer (Requirements 8 and 9).
12. **A staged position goes stale after 5 minutes**, and the stamp shows its age ("position from 3 min ago"). After 5 minutes Transmit asks for a new Location tap (Requirement 20).
13. **Transmit uses `aria-disabled`, not the native `disabled`, while a read is pending or the position is stale**, so that the key stays focusable and its hint is announced (Requirement 20.8 to 20.11).
14. **The send path refuses to seal an SOS** (Requirement 22), and the single haptic cue of a sealed type-3 frame (sent only by another build) moves to after the open (Requirement 11.2 and 11.6).
15. **The slip kicker strings are `copy.slip.safeKicker` and `copy.slip.locationKicker`.** They replace the earlier names `safeStamp` and `locationStamp`, so that "Stamp" names only the mark in the well.
16. **The Figma gaps are RESOLVED.** The designer has added the Well stamp set (`321:30`), the SOS card (`321:35`) and the Finding hint (`321:40`). Requirement 23 records their sizes and Tokens, which replace the sizes that this spec proposed earlier.
17. **A stale position shows an "OLD" chip, never amber text.** The chip is `--meter-warn` as a fill with `--ink` text, and the Age_Text stays `--ink-2`. Amber is never used as a text colour on paper or in the well (Requirements 20.17 and 23).
18. **The Figma wording of the SOS copy is canonical and is split into two strings.** `copy.quick.sosHonesty` states what an SOS can and cannot do, and the SOS card and the Sent SOS slip both show it. `copy.quick.sosHoldTip` tells the user about the 2-second hold, and only the SOS card shows it, after `sosHonesty`, never the Sent slip. Requirement 15.2 holds the exact sentences, and Requirement 15 keeps the honesty constraints.

Decided for Design QA (accepted). The Figma well example "15 / 128 B" and "~1.4 s on air" equals the byte count of the stamp text "✓ I’m safe." (3 + 1 + 1 + 3 + 1 + 1 + 4 + 1 = 15 bytes). This spec does not send the stamp text, because the message type already says SAFE. The staged readout therefore counts the bytes that the message carries (Requirement 14.1), which is 0 / 128 B and about 1.2 s for an I'm safe with no Note. The app sends real bytes and shows real airtime, and the Figma figures "15 / 128 B" and "~1.4 s" are illustrative. Requirement 23 records this in `docs/ui-design-qa.md`.

Out of scope: repeating SOS ("repeating screech"), a map or any link that opens a map, sharing a position by QR code, "tape mode" (.wav export), multi-frame quick messages, and any claim about radio or walkie-talkie. SOS auto-repeat can be a later spec.

### Size and airtime

Every byte costs about 0.1 s of airtime (about 0.096 s per byte in DT fastest, `frame-protocol` design). Header plus CRC trailer is 12 bytes for a single frame, and the GCM tag adds 16 bytes while a SAFE or LOCATION is sent Locked. SOS never carries the tag, because it is always sent open. The figures below are estimates for DT fastest. The app shows the airtime that the encoder reports for the selected channel (`UiTransport.airtimeMs`). The authoritative size table goes into `design.md`.

| Field | Bytes | Reason |
|---|---|---|
| Header plus CRC trailer (unchanged) | 12 | `frame-protocol` size table. This spec adds nothing. |
| SOS body | 0 to 128 | Optional note, UTF-8. The message type already says "SOS", so no body byte is spent on it. |
| SAFE body | 0 to 128 | Optional note, UTF-8. Same reason. |
| LOCATION latitude | 3 | 24 bits over 180 degrees: a step of 1.07e-5 degrees, so the quantisation error is at most 0.6 m. |
| LOCATION longitude | 3 | 24 bits over 360 degrees: a step of 2.15e-5 degrees, so the error is at most 1.2 m at the equator and less elsewhere. |
| LOCATION accuracy | 1 | Accuracy radius in metres, 0 to 254, 255 meaning "255 m or worse or unknown". The slip needs it to say "may be inaccurate". |
| LOCATION note | 0 to 121 | Optional note, UTF-8. |
| Crypto overhead (SAFE and LOCATION while Locked) | 16 | GCM tag. The IV is derived and costs 0 bytes on the wire. |

Alternatives considered for the position: 20 bits per axis (5 bytes in total) gives a step of about 19 m, which is coarser than a typical phone fix. 32 bits per axis (8 bytes in total) buys millimetres that no phone measures. Decimal text such as `47.37690,8.54170` takes 16 bytes before the accuracy.

| Message | Open: frame bytes | Open: airtime | Locked: frame bytes | Locked: airtime |
|---|---|---|---|---|
| SOS, no note | 12 | about 1.2 s | 12 (always open) | about 1.2 s |
| I'm safe, no note | 12 | about 1.2 s | 28 | about 2.7 s |
| Location, no note | 19 | about 1.8 s | 35 | about 3.4 s |
| SOS, longest note | 140 | about 13.4 s | 140 (always open) | about 13.4 s |
| I'm safe, longest note | 140 | about 13.4 s | 140 | about 13.4 s |
| Location, longest note | 140 | about 13.4 s | 140 | about 13.4 s |

Longest note: 128 bytes for SOS in every mode, 128 bytes Open and 112 bytes Locked for I'm safe (`plaintextCapacity`), and 121 and 105 bytes for Location (the same capacities minus the 7 fixed bytes). Each note byte adds about 0.1 s.

## Glossary

- **Quick_Action**: One of SOS, I'm safe and Location.
- **Quick_Message**: The single-frame message that a Quick_Action sends: type SOS (3), SAFE (2) or LOCATION (1).
- **Staged_Message**: A SAFE or LOCATION message that the message well holds and that has not been sent. At most one exists at a time.
- **Stage_Type**: The type of the Staged_Message, SAFE or LOCATION.
- **Stamp**: The non-editable mark at the start of the well that shows the Stage_Type: "✓ I’m safe." for SAFE (Figma well) and the pin icon with the word "Location" for LOCATION. The Stamp is display only: its text is never part of the Note and never part of a body.
- **Kicker**: The first line of a Quick_Slip that names its type: "LOCATION" (`256:244`) or "I’M SAFE" (`256:277`), or the `*** SOS ***` band.
- **Staged_Readout**: The meter ("N / L B") and the airtime ("~X.X s on air") that the well shows while a Staged_Message exists.
- **Staged_Position**: The Position_Fix that a staged LOCATION holds, with the time it was read.
- **STALE_MS**: The age after which a Staged_Position counts as stale, 300,000 ms (5 minutes).
- **LOCATE_MS**: The time limit of one Location read, counted from the tap on the "Location" key, 30,000 ms.
- **Finding_Hint**: The Status_Window hint "Finding your position…" (`copy.quick.finding`) that shows while a Location read is in progress.
- **Cancel_Control**: The native button labelled "Cancel" that shows next to the Finding_Hint while a Location read is in progress.
- **Age_Text**: The text in the Stamp of a LOCATION that states the age of the Staged_Position, "position from N min ago" (Requirement 20.16).
- **Old_Chip**: The chip "OLD" in the Stamp of a stale LOCATION (Figma `321:22`): Barlow Condensed Bold 11, uppercase, `--ink` text on a `--meter-warn` fill, radius 3.
- **Quick_Send_Path**: The code in `src/ui` that builds the frame of a Quick_Message from a type, a Note, a Send_Mode and an optional Staged_Position, and hands the Wire_Bytes to `UiTransport.send`.
- **Figma_Gap**: An element that this spec required and that had no Figma node. All five Figma_Gaps are RESOLVED by the nodes `321:30`, `321:35` and `321:40`, listed in Requirement 23.
- **SOS_Card**: The card that holds the Send_Now_Button, the SOS_Open_Notice, the SOS_Honesty and the SOS_Hold_Tip, in this order, during the Confirm_Window.
- **SOS_Honesty**: The string `copy.quick.sosHonesty`, exactly "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services." The SOS_Card and the Sent SOS slip show it.
- **SOS_Hold_Tip**: The string `copy.quick.sosHoldTip`, exactly "Hold SOS for 2 s to send without this step." Only the SOS_Card shows it, after the SOS_Honesty, and the Sent SOS slip never shows it.
- **Transmit_Key**: The Transmit keycap of `ui-shell`.
- **Quick_Keys**: The Preact component `QuickKeys` (Figma `270:389`, 304 x 40) with the keys "I’m safe" (`256:192`) and "Location" (`256:197`).
- **SOS_Button**: The Preact component `SosButton` (Figma `213:377`, states Default `213:355`, Holding `213:366`, Disabled `213:376`, label "Hold 2 s" `256:217`).
- **Hold_Guard**: The pure module `src/ui/model/sos-hold.ts` that turns pointer and keyboard events and clock ticks into one `fire` effect, either after an uninterrupted hold of `HOLD_MS` or after a confirm event inside the Confirm_Window. It imports no DOM global and no Preact.
- **HOLD_MS**: The hold time of the Hold_Guard, 2000 ms (Figma, `design-system.md`).
- **Confirm_Window**: The period of `CONFIRM_MS` after a plain tap or click on the SOS_Button during which the Send_Now_Button is shown.
- **CONFIRM_MS**: The length of the Confirm_Window, 5000 ms.
- **Send_Now_Button**: The button labelled "Send SOS now" that appears next to the SOS_Button during the Confirm_Window.
- **SOS_Open_Notice**: The sentence "SOS is sent open so anyone nearby can read it." (`copy.quick.sosOpen`).
- **SOS_TTL**: The `ttl` of a sent SOS frame, a design parameter proposed as 7. It is larger than `SEND_TTL` (3), which SAFE and LOCATION frames keep.
- **Location_Codec**: The pure module `src/protocol/location.ts` with `encodeLocation` and `decodeLocation`. It imports only `src/protocol` modules.
- **Geo**: The pure module `src/protocol/geo.ts` with `distanceMeters`, `bearingDegrees` and `compassPoint`.
- **Location_Body**: The LOCATION body: latitude (3 bytes), longitude (3 bytes), accuracy (1 byte), then an optional note.
- **Position_Fix**: A latitude, longitude and accuracy that the Position_Reader returns for one read.
- **Position_Reader**: The port in `src/ui` that calls `navigator.geolocation.getCurrentPosition` once per call and returns a Result. `FakePosition` is its deterministic stand-in for `vite dev` and tests.
- **Own_Position**: The Position_Fix of the latest successful Location read in the current power-on, with the time it was read. It is held in memory only and cleared at power-off.
- **Note**: The text in the message well at the moment of sending, as UTF-8 bytes, which a Quick_Message carries in its body. It may be empty.
- **Quick_Slip**: A Slip of kind `sos`, `safe` or `location` (Figma `213:480`, `270:589`, `270:569`, content of `256:2`).
- **Slip_Mapper**: The pure function `slipKindFor` in `src/ui/model/quick-slip.ts` that maps a decoded header and an open result to a slip kind.
- **Honesty_Copy**: The strings of `copy.quick` in `src/ui/copy.ts` that state what Quick_Actions can and cannot do (Requirement 15). For SOS they are the SOS_Honesty and the SOS_Hold_Tip, which are separate strings.
- **Spec_Set**: The specs `frame-protocol`, `relay`, `crypto`, `ui-shell` and `quick-actions`, with `design-system.md` and `docs/figma-source-map.md`.
- **Send_Mode**, **Locked_Slip**, **Locked_No_Key_Slip**, **Lock_Mark**, **Open_Mark**, **Active_Group**, **Mode_Switch**, **Key_Store**: As defined in `crypto`.
- **Relay**, **Relay_State**, **Heard_Slip**, **Held_Wire**, **Pass_On_Action**, **Passed_On_Flag**, **Relayable_Frame**, **Unreadable_Notice**, **End_Of_Line_Reason**, **Message_Key**: As defined in `relay`.
- **Controller**, **Tape**, **Slip**, **System_Slip**, **Status_Window**, **Readout**, **UiTransport**, **Well_Limit**, **Byte_Meter**, **Reserved_Slot**, **Gallery**, **Persistence_Flag**, **Token**, **Source_Map**: As defined in `ui-shell`.
- **Frame**, **Wire_Bytes**, **Budget**, **Protocol_Index**, **Plaintext_Capacity**, **TAG_LEN**, **Result**: As defined in `frame-protocol`.

## Requirements

### Requirement 1: Message types and bodies

**User Story:** As a protocol engineer, I want fixed, compact bodies for SOS, SAFE and LOCATION on the existing types, so that every phone reads the same bytes the same way and no header byte is added.

#### Acceptance Criteria

1. THE Quick_Message SHALL use the existing message types LOCATION (1), SAFE (2) and SOS (3), and THE Quick_Message SHALL add no header field, no header byte and no trailer byte to the frame of `frame-protocol`.
2. THE body of an SOS frame and the body of a SAFE frame SHALL be the Note as UTF-8 bytes, with 0 bytes allowed.
3. THE Location_Body SHALL be latitude in bytes 0 to 2, longitude in bytes 3 to 5, accuracy in byte 6, and the Note as UTF-8 bytes from byte 7.
4. THE Quick_Message SHALL always be a single frame (total of 1), and no Quick_Action SHALL send a multi-frame message.
5. WHILE the Send_Mode is Locked, THE body of a SAFE frame and of a LOCATION frame SHALL be the output of `sealBody` over the plaintext body of criteria 2 and 3, with the encrypted flag set and the authenticated data of `aadFor` unchanged, so that the type of a sealed Quick_Message stays authenticated.
6. WHILE the Send_Mode is Open, THE body of a SAFE frame and of a LOCATION frame SHALL be the plaintext body of criteria 2 and 3 with the encrypted flag clear.
7. THE body of an SOS frame SHALL be the plaintext body of criterion 2 with the encrypted flag clear in both Send_Modes, and THE Controller SHALL NOT call `sealBody` for an SOS.
8. THE size table of `frame-protocol` SHALL stay unchanged by this spec, because criterion 1 adds no header byte.
9. THE Note limit SHALL be `plaintextCapacity({ encrypted: false, multi: false })` (128 bytes) for SOS in every Send_Mode, `plaintextCapacity({ encrypted, multi: false })` for SAFE, and the same value minus 7 for LOCATION, where `encrypted` is true while the Send_Mode is Locked, and THE Note SHALL be counted in UTF-8 bytes and never in characters.
10. THE Stamp text, including "✓ I’m safe.", SHALL NOT be part of the Note or of any body, so that a SAFE with an empty Note has a body of 0 bytes and the message type carries the meaning.

### Requirement 2: Location codec

**User Story:** As a protocol engineer, I want a compact, exact-enough position encoding with a proven error bound, so that a position costs 7 bytes and the receiver can trust it to within a stated distance.

#### Acceptance Criteria

1. THE Location_Codec SHALL provide `encodeLocation({ lat, lon, accuracyM, note })` that returns a Result holding the Location_Body bytes.
2. THE Location_Codec SHALL quantise latitude as `round((lat + 90) * (2^24 - 1) / 180)` and longitude as `round((lon + 180) * (2^24 - 1) / 360)`, each as a 24-bit unsigned integer, high byte first.
3. THE Location_Codec SHALL encode accuracy as `min(255, ceil(accuracyM))` in one byte, and SHALL encode a missing or non-finite accuracy as 255.
4. IF `lat` is not a finite number from -90 to 90, THEN THE Location_Codec SHALL return the error `BAD_LATITUDE`.
5. IF `lon` is not a finite number from -180 to 180, THEN THE Location_Codec SHALL return the error `BAD_LONGITUDE`.
6. IF both `lat` and `lon` are out of range, THEN THE Location_Codec SHALL return `BAD_LATITUDE`.
7. THE Location_Codec SHALL provide `decodeLocation(body)` that returns a Result holding `lat`, `lon`, `accuracyM` (255 meaning "255 m or worse or unknown") and the Note bytes, and SHALL return a new array for the Note that does not alias the input.
8. IF the body is shorter than 7 bytes, THEN THE Location_Codec SHALL return the error `BODY_TOO_SHORT`.
9. THE Location_Codec SHALL return a `lat` from -90 to 90 and a `lon` from -180 to 180 for every body of 7 bytes or more, including the all-ones 24-bit values.
10. THE Location_Codec SHALL return a Result and SHALL NOT throw for any input.
11. THE Location_Codec SHALL import only from `src/protocol` and SHALL run in Node under Vitest with `environment: node`.
12. THE `src/protocol/index.ts` SHALL export `encodeLocation` and `decodeLocation` with their public types.

### Requirement 3: Distance, bearing and compass

**User Story:** As a person who hears a location, I want to know how far away it is and in which direction, so that I can decide what to do.

#### Acceptance Criteria

1. THE Geo SHALL provide `distanceMeters(a, b)` that returns the great-circle distance between two positions in metres, using the haversine formula and a sphere of radius 6,371,008.8 m.
2. THE Geo SHALL provide `bearingDegrees(a, b)` that returns the initial bearing from `a` to `b` in degrees clockwise from true north, in the range from 0 up to but not including 360.
3. THE Geo SHALL return 0 for `distanceMeters(a, a)` and 0 for `bearingDegrees(a, a)`.
4. THE Geo SHALL return a finite number for every pair of positions in range, including positions at a pole, positions on the 180-degree meridian and antipodal positions, and SHALL NOT return NaN or throw.
5. WHEN `a` is (0, 0) and `b` is one degree due north, east, south or west, THE Geo SHALL return bearings of 0, 90, 180 and 270 degrees, each within 0.01 degrees.
6. WHEN `a` is (0, 0) and `b` is (0, 1), THE Geo SHALL return a distance of 111,195 m within 100 m.
7. THE Geo SHALL provide `compassPoint(bearing)` that maps a bearing to one of the 8 points N, NE, E, SE, S, SW, W and NW, where each point covers 45 degrees centred on its heading (N covers 337.5 degrees up to but not including 360, and 0 up to but not including 22.5).
8. THE Geo SHALL import only from `src/protocol` and SHALL run in Node under Vitest with `environment: node`.
9. THE `src/protocol/index.ts` SHALL export `distanceMeters`, `bearingDegrees` and `compassPoint` with their public types.

### Requirement 4: Sending a Quick_Message

**User Story:** As a sender, I want each quick message to follow the same rules as a typed message, so that the byte guard, the locked or open choice and the relay rules hold without surprises.

#### Acceptance Criteria

1. THE Controller SHALL build the frame of a Quick_Message with `newMessageId`, `makeFrames` and `encodeFrame` from `src/protocol`, with `sealBody` for a SAFE or LOCATION while the Send_Mode is Locked and never for an SOS, using hop 0, attempt 0 and a new random message ID for every send.
2. THE Controller SHALL set the `ttl` of an SOS frame to SOS_TTL and the `ttl` of a SAFE or LOCATION frame to `SEND_TTL`.
3. WHEN the Transmit_Key is activated while a Staged_Message exists and the conditions of Requirement 20.9 hold, THE Controller SHALL read the Send_Mode at that moment, SHALL build either a sealed frame or a plain frame of the Stage_Type, and SHALL send it, and no Quick_Action SHALL change the Send_Mode.
4. IF the Note is longer than the Note limit of Requirement 1.9, THEN THE Controller SHALL call none of `newMessageId`, `sealBody`, `makeFrames`, `encodeFrame` and `UiTransport.send`, SHALL keep the draft and the staging unchanged, and SHALL print a System notice slip that says by how many bytes the Note is too long.
5. IF `sealBody` returns an error while a SAFE or LOCATION is sent Locked, THEN THE Controller SHALL build and send no plain frame for that send, SHALL keep the draft and the staging unchanged, and SHALL show `ERROR` with a System notice slip, as `ui-shell` Requirement 6.10 states.
6. WHEN `UiTransport.send` returns ok for a Quick_Message, THE Tape SHALL print a Sent slip that carries the Kicker of its type (Requirement 14.4), THE Controller SHALL clear the draft and any Staged_Message, AND THE Relay_State SHALL record the Message_Key of the frame, so that a passed-on copy prints no slip (`relay` Requirement 3.12).
7. IF `UiTransport.send` returns `BUSY`, THEN THE Controller SHALL keep the draft and the staging, SHALL flash the control for the `ui-shell` BUSY duration, and SHALL show no `ERROR` readout.
8. IF `UiTransport.send` returns an error other than `BUSY`, THEN THE Controller SHALL keep the draft and the staging, SHALL show `ERROR` for 3 seconds, and SHALL print a System notice slip with a plain reason, as `ui-shell` Requirement 6.6 states.
9. THE Controller SHALL enable the Send_Now_Button, the SOS_Button and the keys of Quick_Keys only while the power is on, no fault is set, no transmission is in flight, and the Key_Store load at start-up has finished, and SHALL disable them otherwise with each control keeping its label.
10. THE Controller SHALL start no audio and no microphone for a Quick_Action, because the power switch has already started audio, and no code path of this spec SHALL start or resume audio from a Geolocation callback or a timer.
11. THE Quick_Action send path SHALL send each activation as one transmission and SHALL NOT queue, schedule, retry or repeat a Quick_Message.

### Requirement 5: Guard against accidental SOS

**User Story:** As a person carrying a phone in a pocket or bag, I want SOS to need a deliberate hold or a deliberate confirmation, so that a bump or a stray tap never broadcasts an alarm.

#### Acceptance Criteria

1. THE Hold_Guard SHALL emit its `fire` effect if and only if either the pointer or key has stayed down without interruption for at least HOLD_MS (2000 ms) since a hold started, or the Send_Now_Button was activated inside an open Confirm_Window.
2. WHEN the user presses the SOS_Button while it is enabled, THE Hold_Guard SHALL start a hold, THE SOS_Button SHALL enter the Holding state, AND THE ring SHALL fill in proportion to the elapsed time over HOLD_MS.
3. WHEN the pointer or key is released before HOLD_MS has elapsed, THE Hold_Guard SHALL cancel the hold, THE ring SHALL return to empty, AND THE Controller SHALL NOT send.
4. WHEN the pointer leaves the SOS_Button, the pointer is cancelled by the browser, the page becomes hidden, or the window loses focus during a hold, THE Hold_Guard SHALL cancel the hold.
5. WHEN the power goes off or a fault is set during a hold or while the Confirm_Window is open, THE Hold_Guard SHALL cancel the hold, close the Confirm_Window and hide the Send_Now_Button.
6. WHEN the user holds the Space key or the Enter key on the focused SOS_Button, THE Hold_Guard SHALL treat the key as a hold, SHALL ignore key repeat events, and SHALL apply criteria 1 to 5 to it.
7. THE SOS_Button SHALL send nothing on a `click` event, so that a tap, a click without a hold and a synthetic click on the SOS_Button never send.
8. WHEN the user taps or clicks the SOS_Button without completing a hold, THE Hold_Guard SHALL open the Confirm_Window for CONFIRM_MS (5000 ms), AND THE Controller SHALL show the SOS_Card with the Send_Now_Button, and THE Status_Window SHALL keep the hint and the Readout that it showed before the tap.
9. WHEN the user activates the Send_Now_Button while the Confirm_Window is open, THE Hold_Guard SHALL emit exactly one `fire`, close the Confirm_Window and hide the Send_Now_Button.
10. WHEN the Confirm_Window has been open for CONFIRM_MS without activation, THE Hold_Guard SHALL close the Confirm_Window and THE Controller SHALL hide the SOS_Card and the Send_Now_Button.
11. WHEN the user taps or clicks the SOS_Button while the Confirm_Window is open, THE Hold_Guard SHALL restart the Confirm_Window at CONFIRM_MS, and WHEN the user starts a hold while it is open, THE Hold_Guard SHALL close it.
12. THE Send_Now_Button SHALL exist only while the Confirm_Window is open, so that no activation of it can happen without a prior tap or click on the SOS_Button.
13. THE Send_Now_Button SHALL be a native button with the accessible name "Send SOS now", SHALL be reachable and operable by keyboard (Tab, Enter and Space), SHALL have a hit area of at least 44 by 44 px, AND WHEN the Confirm_Window was opened by a key press, THE Controller SHALL move focus to the Send_Now_Button.
14. WHEN the Confirm_Window opens or closes, THE Controller SHALL announce it in the existing `aria-live` region, for example "Send SOS now is available for 5 seconds".
15. WHEN a hold completes, THE Hold_Guard SHALL emit exactly one `fire` for that hold, and SHALL emit no second `fire` until the pointer or key has been released and a new hold has lasted HOLD_MS or a new Confirm_Window has been opened and confirmed.
16. THE Hold_Guard SHALL read time only from the injected clock, so that tests drive it with a fake clock.
17. THE SOS_Button SHALL suppress the browser long-press context menu and text selection, so that the hold is not cancelled by them.
18. THE Controller SHALL call the SOS send path only from the handler of the Hold_Guard `fire` effect, and no Gallery fixture, no e2e hook method and no other handler SHALL call it.
19. WHILE a hold is in progress, THE Status_Window SHALL show the hint "Keep holding to send SOS…" (Figma State 07, `277:2`).
20. WHILE the user holds the SOS_Button, THE ring SHALL keep its progress under `prefers-reduced-motion: reduce`, drawn without easing, as `design-system.md` states.

### Requirement 6: SOS button behaviour

**User Story:** As a person in danger, I want SOS to work even when I have typed nothing, and to say plainly what it did, so that I can act fast and know what happened.

#### Acceptance Criteria

1. WHEN the Hold_Guard emits `fire`, THE Controller SHALL send one SOS message with the Note as body (Requirement 1.2), whether the Note is empty or not, and whether a Staged_Message exists or not.
2. THE SOS_Button SHALL show the label "Hold 2 s" (Figma `256:217`) and SHALL stay enabled with an empty draft, because an SOS needs no text.
3. WHILE the Note is longer than the SOS Note limit of 128 bytes, THE SOS_Button SHALL be disabled and THE Status_Window SHALL show the amber "Too long" hint of `ui-shell`, so that the guard of Requirement 4.4 is visible before the hold.
4. WHILE a transmission is in flight, THE SOS_Button and the Send_Now_Button SHALL be disabled, with the Disabled variant of Figma `213:376` for the SOS_Button.
5. WHEN `UiTransport.send` accepts the SOS, THE Status_Window SHALL light SD and show `ATDT` with the airtime, THE signal line SHALL pulse up, AND THE Controller SHALL give one haptic cue where `navigator.vibrate` exists.
6. WHEN a Location read is in progress and the Hold_Guard emits `fire`, THE Controller SHALL cancel the Location read, SHALL discard its later result, and SHALL send the SOS, so that SOS has priority.
7. WHEN an SOS is sent while a Staged_Message exists, THE Controller SHALL send only the SOS, SHALL attach no position to it, and WHEN `UiTransport.send` accepts it, SHALL clear the draft and the staging, as Requirement 4.6 states.
8. THE SOS_Button SHALL carry the accessible name "SOS, hold 2 seconds to send" and a description that holds the SOS_Open_Notice and the SOS_Honesty of Requirement 15.2, and the description SHALL NOT state a size or an airtime before sending.
9. THE SOS_Button SHALL have a hit area of at least 44 by 44 px.

### Requirement 7: I'm safe

**User Story:** As a person who is out of danger, I want to prepare an "I'm safe" message with one tap and send it when I am ready, so that people looking for me can stop worrying and I do not send it by mistake.

#### Acceptance Criteria

1. WHEN the user taps the "I’m safe" key (Figma `256:192`) while it is enabled, THE Controller SHALL stage a SAFE message as Requirement 20 states and SHALL send nothing.
2. THE "I’m safe" key SHALL stay enabled with an empty draft.
3. THE "I’m safe" key SHALL carry the accessible name "I’m safe" and a description that says it stages the message and that Transmit sends it.
4. THE "I’m safe" key SHALL have a hit area of at least 44 px in height and its width as Figma `273:189` sets it.
5. WHILE a SAFE message is staged, THE "I’m safe" key SHALL show its pressed state with `aria-pressed` true, so that the staging does not rely on colour alone.

### Requirement 8: Location read

**User Story:** As a person who wants to be found, I want one tap to prepare my position and I want my position never to leave the phone unless I tapped and then sent it, so that I stay in control of my privacy.

#### Acceptance Criteria

1. WHEN the user taps the "Location" key (Figma `256:197`) while it is enabled and no read is in progress, THE Controller SHALL stage a LOCATION message as Requirement 20 states, AND THE Position_Reader SHALL call `navigator.geolocation.getCurrentPosition` exactly once, with high accuracy requested, a `maximumAge` of 0 and a `timeout` of LOCATE_MS (30,000 ms), and THE Controller SHALL start the LOCATE_MS timer at the tap.
2. THE app SHALL call the Geolocation API only from the Position_Reader, and only from the handler of a tap or key press on the "Location" key.
3. THE app SHALL NOT call `getCurrentPosition` or `watchPosition` on load, at power-on, when a message is heard, when the Transmit_Key is activated, on a timer, or from any other handler, and SHALL NOT call `watchPosition` at all.
4. THE app SHALL send a position only after a Location read in the same power-on and an activation of the Transmit_Key, so that a stored, cached or earlier Position_Fix is never sent without a new Location tap.
5. WHILE a Location read is in progress, THE Status_Window SHALL show the Finding_Hint "Finding your position…" with the Cancel_Control, THE "Location" key SHALL show a busy state, AND THE Transmit_Key SHALL refuse to send as Requirement 20.8 states, while the SOS_Button stays enabled.
6. THE Position_Reader SHALL enforce LOCATE_MS (30,000 ms from the tap) with its own timer, in addition to the `timeout` option, SHALL accept any fix that arrives before a cancel or the end of LOCATE_MS, including a fix that arrives after a slow answer to the browser's permission prompt, and SHALL ignore any result that arrives after the limit, after a cancel, or after power-off.
7. WHEN the Position_Reader returns a Position_Fix whose latitude and longitude are valid and the staged LOCATION is still the one that started the read, THE Controller SHALL attach the fix to the Staged_Message as the Staged_Position, SHALL store it as the Own_Position, SHALL light no SD LED, and SHALL send nothing.
8. IF the Position_Reader returns a Position_Fix with an invalid latitude or longitude, THEN THE Controller SHALL attach nothing and SHALL report the reason of Requirement 9.5.
9. WHEN the power goes off during a Location read, THE Position_Reader SHALL cancel the read and THE Controller SHALL discard any later result and any staging.
10. THE Controller SHALL hold the Own_Position and the Staged_Position in memory only and SHALL clear them at power-off.
11. THE Location key SHALL carry the accessible name "Location" and a description that says it reads the position once, stages the message and that Transmit sends it.
12. THE Location key SHALL have a hit area of at least 44 px in height and its width as Figma `273:193` sets it.
13. WHILE a LOCATION message is staged, THE "Location" key SHALL show its pressed state with `aria-pressed` true.
14. THE Cancel_Control SHALL be a native button with the visible label "Cancel" and the accessible name "Cancel finding position", SHALL match Figma `321:40` as Requirement 23.10 states (Barlow Condensed SemiBold 12 px, uppercase, tracking 1.2, underlined, `--ink-on-glass-strong`, inside the 276 x 44 px Finding_Hint), SHALL have a hit area of at least 44 x 44 px, SHALL support keyboard operation (Tab, Enter and Space), and SHALL exist only while a Location read is in progress.
15. WHEN the user activates the Cancel_Control, THE Position_Reader SHALL cancel the read, THE Controller SHALL discard any later result, end the busy state of the "Location" key, remove the Finding_Hint, announce "Position search cancelled" in the existing `aria-live` region, print no slip and show no `ERROR`, AND THE Controller SHALL apply the staging rules of Requirement 9.6 and 9.7 as for a failed read.

### Requirement 9: Location failures

**User Story:** As a person whose position could not be read, I want a plain reason and a next step, so that I know whether to try again.

#### Acceptance Criteria

1. IF the browser reports `PERMISSION_DENIED`, THEN THE Controller SHALL attach no position, SHALL show `ERROR` for 3 seconds, and SHALL print a System notice slip that says location is blocked for this app and that the user can allow it in the browser settings and tap Location again.
2. IF the browser reports `POSITION_UNAVAILABLE`, THEN THE Controller SHALL attach no position and SHALL print a System notice slip that says no position fix was found and suggests a place with a clear view of the sky.
3. IF the browser reports `TIMEOUT` or LOCATE_MS (30 seconds) of Requirement 8.6 passes, THEN THE Controller SHALL attach no position and SHALL print a System notice slip that says the position took too long (30 seconds) and suggests a clear view of the sky.
4. IF `navigator.geolocation` is missing or the page is not a secure context, THEN THE Controller SHALL attach no position and SHALL print a System notice slip that says this browser cannot give a position.
5. IF a Position_Fix has an invalid latitude or longitude, THEN THE Controller SHALL attach no position and SHALL print a System notice slip that says the position was not valid.
6. IF a Location read fails for any reason, or the user cancels it (Requirement 8.15), and no earlier Staged_Position exists, THEN THE Controller SHALL clear the staging, SHALL keep the draft as the Note, SHALL end the busy state of the "Location" key, and SHALL NOT retry, so that the user decides whether to tap again.
7. IF a Location read started by a re-tap fails or the user cancels it, THEN THE Controller SHALL keep the earlier Staged_Position and the staging, SHALL end the busy state of the "Location" key, and SHALL NOT retry.
8. THE System notice texts of criteria 1 to 5 SHALL be plain sentences, SHALL hold no error code and no browser constant name, and SHALL be defined in `copy.quick`.
9. THE Controller SHALL keep Own_Position unchanged after a failed read.

### Requirement 10: Receiving a Quick_Message

**User Story:** As a receiver, I want each quick message to print the right kind of slip, and to be told when I cannot read it, so that nothing is hidden or mislabelled.

#### Acceptance Criteria

1. THE Slip_Mapper SHALL map the header type and the open result of a decoded single frame to a slip kind: TEXT to `heard`, LOCATION to `location`, SAFE to `safe` and SOS to `sos` for a plain frame, and the same four kinds for a sealed frame that `openBody` opens, with the Lock_Mark.
2. THE Slip_Mapper SHALL map a sealed frame of type TEXT, LOCATION, SAFE or SOS that this phone cannot open (no Active_Group or `openBody` returns an error) to `locked-no-key`, and SHALL reveal no message type on that slip, as `relay` Requirement 4.13 states.
3. THE Slip_Mapper SHALL map KEY_OFFER to the System_Slips of `crypto`, and RESEND_REQUEST and any unknown type to the System notice "cannot show this", whatever their encrypted flag is.
4. THE Slip_Mapper SHALL be a total function: for every type from 0 to 5, both values of the encrypted flag and both open results, it SHALL return exactly one slip kind and SHALL NOT throw.
5. THE Slip_Mapper SHALL return the kind `sos` only for the type SOS, `safe` only for SAFE and `location` only for LOCATION.
6. WHEN a LOCATION frame has a body shorter than 7 bytes after any opening, THE Tape SHALL print an Unreadable_Notice with the Pass_On_Action as `relay` Requirement 4.3 states for a frame whose body this phone cannot read, and SHALL print no coordinates.
7. WHEN a frame has `ownEcho` true or a Message_Key already in the Relay_State, THE Tape SHALL print nothing and THE phone SHALL give no cue, as `ui-shell` Requirements 7.2 and 7.3 and `relay` Requirement 3.2 state.
8. THE Tape SHALL render the Note of a Quick_Slip as text and never as HTML, SHALL strip control characters and SHALL cap it at 1,024 characters, as `ui-shell` Requirement 7.12 states.
9. THE decoded Note SHALL be decoded leniently from UTF-8, so that invalid bytes never prevent a slip, as `frame-protocol` Requirement 3.14 states.
10. THE phone SHALL play no sound when a Quick_Message is heard, and the cues SHALL be the visual and haptic cues of Requirement 11.

### Requirement 11: Heard SOS

**User Story:** As a person near an SOS, I want it to look and feel different from every other message, so that I notice it at once.

#### Acceptance Criteria

1. WHEN the app prints a Quick_Slip of kind `sos`, THE Slip SHALL show the red `*** SOS ***` band of Figma `213:480` in `--print-sos`, the Note if any, the hop, and the time.
2. WHEN the app prints a Quick_Slip of kind `sos`, THE Controller SHALL, for a sealed frame after `openBody` has returned (criterion 9) and for a plain frame when the frame arrives, call `navigator.vibrate` exactly once, with a pattern `VIBRATE_SOS` that differs from `VIBRATE_HEARD` and `VIBRATE_SENT`, and SHALL NOT also give the `VIBRATE_HEARD` cue.
3. WHEN the app prints a Quick_Slip of kind `sos`, THE Status_Window SHALL light RD and show `CONNECT` for the hold time of `ui-shell` Requirement 7.8, with the hint "SOS heard" in place of the default hint, AND THE signal line SHALL pulse down.
4. THE Controller SHALL give the SOS cues once per message, so that a duplicate, an own echo or a passed-on copy of the same message gives no second cue.
5. WHERE `navigator.vibrate` is missing, THE Slip band and the Status_Window hint SHALL still carry the cue.
6. WHEN a sealed frame of type SOS arrives (this app never sends one, but another build may) and `openBody` returns an error or no Active_Group exists, THE phone SHALL give the single `VIBRATE_HEARD` cue of `crypto` after that result and print the Locked_No_Key_Slip, and SHALL NOT claim that the message is an SOS.
7. THE `--sos`, `--sos-hi`, `--sos-lo`, `--sos-edge` and `--print-sos` Tokens SHALL appear only in the SOS_Button, the SOS_Button ring and the SOS band of a Slip, as `design-system.md` states.
8. THE Quick_Slip band of kind `sos` SHALL carry the visible text "SOS" and SHALL NOT rely on colour alone.
9. WHEN a sealed frame of type SOS arrives with `ownEcho` false and a Message_Key not in the Relay_State, THE Controller SHALL give no haptic cue before `openBody` returns (or before it is known that no Active_Group exists), AND THE Controller SHALL then give exactly one haptic cue: `VIBRATE_SOS` with the SOS cues of criteria 1 to 3 when `openBody` opens the frame, and `VIBRATE_HEARD` as criterion 6 states otherwise, so that a sealed type-3 frame never gives two cues.

### Requirement 12: Heard I'm safe and Location

**User Story:** As a receiver, I want to see that someone is safe, or where someone is and how far away, so that I can act on it.

#### Acceptance Criteria

1. WHEN the app prints a Quick_Slip of kind `safe`, THE Slip SHALL show the Kicker "I’M SAFE" (Figma `256:277`, `copy.slip.safeKicker`), the Note line if a Note exists (Figma `256:279`), the hop and the time.
2. WHEN the app prints a Quick_Slip of kind `location`, THE Slip SHALL show the Kicker "LOCATION" (Figma `256:244`, `copy.slip.locationKicker`), the coordinates line (Figma `256:247`), the Note line if a Note exists (Figma `256:250`), the distance line of criterion 4 where it applies (Figma `256:257`), the hop and the time.
3. THE coordinates line SHALL show latitude, a comma and a space, and longitude, each as signed decimal degrees rounded to 4 decimals and without hemisphere letters or a degree sign, for example `6.4612, 3.4031`, and the rounding SHALL be for display only, so that the decoded position keeps its full precision.
4. WHILE this phone has an Own_Position, THE Slip of kind `location` SHALL show the straight-line distance from the Own_Position to the heard position, the unit "m" or "km", the 8-point compass direction of the bearing from the Own_Position to the heard position, and the words "of you", for example "1.2 km NE of you" or "450 m SW of you".
5. WHILE this phone has no Own_Position, THE Slip of kind `location` SHALL show no distance and no direction and SHALL show a line that says the user can tap Location to compare, and the app SHALL NOT read the position to show a distance.
6. THE Slip SHALL round the distance to the nearest 10 m below 1 km and show it in "m", to 0.1 km from 1 km to below 100 km and show it in "km", and to the nearest 1 km from 100 km and show it in "km".
7. WHEN the rounded distance is below 10 m, THE Slip SHALL show "At your position" in place of the distance line and no direction.
8. THE distance line of a Slip SHALL be computed once when the slip prints, from the Own_Position at that moment, SHALL stay in memory only, and SHALL be absent from a slip loaded from storage.
9. THE Slip SHALL give the distance line as plain text so that the direction never relies on an arrow or a graphic.
10. WHEN the accuracy byte is 255 or the accuracy is larger than the distance shown, THE Slip SHALL add the line "Position may be inaccurate" (`copy.quick`) in `--print-meta`, never in red, and SHALL NOT hide the distance.
11. THE Tape SHALL print a Quick_Slip of kind `safe` or `location` with the same single haptic and LED cue as a Heard_Slip (`VIBRATE_HEARD`, RD with `CONNECT`), and SHALL NOT use the SOS cue.

### Requirement 13: Passing on and Locked mode

**User Story:** As a relaying person, I want to pass on a quick message exactly as I heard it, so that the people farther away get it unchanged.

#### Acceptance Criteria

1. THE Relay SHALL treat Quick_Messages as Relayable_Frames under `relay` Requirement 1.6, without any change to `src/protocol/relay.ts`.
2. WHEN a Quick_Slip has its Held_Wire in memory, hops left of at least 1, hop below 15 and Passed_On_Flag false, THE Slip SHALL show the Pass_On_Action "Pass it on → hop N", and THE Pass_On_Action SHALL send the Patched_Wire without re-encoding, re-sealing or reading the body.
3. WHEN the user passes on a Quick_Message, THE Controller SHALL send the Patched_Wire exactly as `relay` Requirement 6 states and SHALL apply the SOS cue rules of Requirement 11 only to the phone that hears the frame, not to the phone that passes it on.
4. IF a Quick_Slip has no hops left or hop 15, THEN THE Slip SHALL show the End_Of_Line_Reason of `relay` Requirement 4.
5. THE SAFE and LOCATION messages that this phone sends SHALL be sealed or plain according to Requirement 1.5 and 1.6, THE SOS that this phone sends SHALL be plain according to Requirement 1.7, and a relay that holds no key SHALL carry a sealed Quick_Message it cannot read, as `relay` Requirement 2.9 states.
6. WHILE an Active_Group exists, THE Slip of a plain Quick_Message SHALL show the Open_Mark, and THE Slip of a sealed Quick_Message that this phone opened SHALL show the Lock_Mark with the Group_Name.
7. THE Sent slip of a sealed SAFE or LOCATION SHALL show the Lock_Mark with the Group_Name, as `crypto` Requirement 10 states for a sealed TEXT, and THE Sent slip of an SOS SHALL show the Open_Mark in every Send_Mode.

### Requirement 14: Size, airtime and the Sent slip

**User Story:** As a sender, I want to see how many bytes and how much airtime a staged message takes before I press Transmit, and what was sent afterwards, so that I can judge the cost without a separate caption.

#### Acceptance Criteria

1. WHILE a Staged_Message exists, THE well SHALL show the Staged_Readout: the meter "N / L B", where N is the body length in bytes (the Note bytes for SAFE, and 7 plus the Note bytes for LOCATION) and L is `plaintextCapacity({ encrypted, multi: false })` for the current Send_Mode, and the airtime "~X.X s on air" with one decimal, for example "0 / 128 B" and "~1.2 s on air" for an I'm safe with no Note.
2. THE Controller SHALL obtain each airtime from `UiTransport.airtimeMs` for the frame length of the message, SHALL reuse a cached value for a length already requested on the current channel, and SHALL NOT compute airtime from a constant.
3. THE frame length used for criterion 2 SHALL be `12 + body length` while the Send_Mode is Open or the message is an SOS, and `12 + body length + TAG_LEN` while the Send_Mode is Locked and the message is a SAFE or LOCATION.
4. THE Sent slip of a Quick_Message SHALL carry the Kicker of its type (the SOS band, "I’M SAFE" or "LOCATION"), the byte count, the channel and the airtime, and the Sent slip of a LOCATION SHALL show the coordinates that were sent in the format of Requirement 12.3.
5. WHILE a Quick_Message is in flight, THE Status_Window SHALL show `ATDT` with the real airtime, as `ui-shell` Requirement 6.4 states.
6. THE app SHALL show no separate size caption on the Quick_Keys, the SOS_Button or the Send_Now_Button before sending, because the Staged_Readout covers SAFE and LOCATION and the Sent slip and the Status_Window cover SOS.
7. WHILE no Staged_Message exists, THE well and the Byte_Meter SHALL keep their `ui-shell` meaning (the TEXT draft against the Well_Limit).
8. THE `design.md` of this spec SHALL carry the size table of the Introduction with the exact capacities from `plaintextCapacity`, and SHALL state the airtime of each row with its source.

### Requirement 15: Honest copy

**User Story:** As a person who might rely on these messages, I want the app to say plainly what they can and cannot do, so that I do not trust them with more than they can deliver.

#### Acceptance Criteria

1. THE Honesty_Copy SHALL be defined only in `copy.quick` in `src/ui/copy.ts`, so that no component hard-codes it.
2. THE Honesty_Copy for SOS SHALL be two separate strings that together are the Figma text of `321:35`: `copy.quick.sosHonesty`, exactly "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services.", which states that an SOS reaches only phones that run Dial Tone within earshot or phones that pass it on and that it does not call emergency services; and `copy.quick.sosHoldTip`, exactly "Hold SOS for 2 s to send without this step."
3. THE Honesty_Copy for Location SHALL state that a position may need a clear view of the sky and may be inaccurate.
4. THE SOS_Card SHALL show `copy.quick.sosHonesty` followed by `copy.quick.sosHoldTip`, THE Sent slip of an SOS SHALL show `copy.quick.sosHonesty` and SHALL NOT show `copy.quick.sosHoldTip`, and THE Sent slip of a LOCATION SHALL show the Honesty_Copy of criterion 3.
5. THE Honesty_Copy SHALL name only Room, Call and Quiet as channels and SHALL NOT mention radio, walkie-talkie or internet calls, as `field-findings.md` requires.
6. THE `copy.quick` strings SHALL NOT claim that a Quick_Action works without a signal, offline, anywhere, always or with a guarantee of delivery, and SHALL NOT promise rescue or a reply.
7. THE `copy.quick` strings SHALL NOT mention the phrase "emergency services" except in the negated sentence of `copy.quick.sosHonesty` in criterion 2.
8. THE README SHALL state the same limits of criteria 2 and 3 in its description of quick actions, and SHALL state that SOS is always sent open.
9. THE `copy.quick.sosOpen` string SHALL be exactly "SOS is sent open so anyone nearby can read it." and no `copy.quick` string SHALL say that an SOS can be locked or that only group members can read it.

### Requirement 16: Privacy, persistence and offline

**User Story:** As a person sharing a position, I want it to stay on the phones that I chose, and I want everything to work without network calls, so that I keep control.

#### Acceptance Criteria

1. THE app SHALL hold the Own_Position and the Staged_Position in memory only, and SHALL NOT write any Position_Fix of this phone, any raw latitude or longitude of them, or any distance or direction to localStorage, IndexedDB, the Cache API or any other storage.
2. WHERE the Persistence_Flag is on, THE stored tape SHALL accept the slip kinds `sos`, `safe` and `location`, with the text capped at 1,024 characters, a hop from 0 to 15, a Group_Name that is a Valid_Group_Name where present, the Passed_On_Flag, and for `location` a latitude from -90 to 90, a longitude from -180 to 180 and an accuracy that is an integer from 0 to 255, as the amendment of Requirement 18.3 states.
3. THE app SHALL NOT store binary data for a Quick_Message, as `ui-shell` Requirement 16.5 states.
4. THE app SHALL make no network call for a Quick_Action, SHALL import no module that does, and the source-scan test of `ui-shell` Requirement 20.5 SHALL cover the new files.
5. THE Position_Reader SHALL be the only module that names `navigator.geolocation`, and a source-scan test SHALL show it.
6. THE Location_Codec, the Geo, the Hold_Guard and the Slip_Mapper SHALL run in Node under Vitest with `environment: node`, and `src/protocol` SHALL NOT import from `src/audio` or `src/ui`.
7. THE `src/ui` code SHALL import the Location_Codec and the Geo only through the `src/protocol` index.

### Requirement 17: Accessibility, motion and mounting

**User Story:** As a user under stress, I want large targets, clear state and a layout that does not shift, so that I can act without reading.

#### Acceptance Criteria

1. THE live app SHALL mount the Quick_Keys and the SOS_Button in their Reserved_Slots, at the Figma sizes 304 x 40 and 78 x 95, within 1 px, and the Transmit_Key SHALL still fill 100% of its row width within 1 px, as `ui-shell` Requirement 21.2 states.
2. EVERY Quick_Action control SHALL have an accessible name, keyboard operation, and a tap target of at least 44 by 44 px, as `ui-shell` Requirement 19.3 states.
3. EVERY Quick_Action event (tap, stage, clear, hold start, confirm window open, send, fix, cancel of a read, stale position, failure, SOS heard) SHALL have a visual cue and, where `navigator.vibrate` exists, a haptic cue.
4. UNDER `prefers-reduced-motion: reduce`, THE app SHALL drop the decorative motion of Quick_Actions and SHALL keep the SOS ring progress, as `design-system.md` states.
5. THE Status_Window readout and hint changes of Quick_Actions SHALL go into the existing `aria-live` region and SHALL NOT repeat the same announcement.
6. THE Quick_Action controls SHALL use only Tokens and no literal colour value, and red (`--sos`, `--print-sos`) SHALL NOT appear on the "I’m safe" key, the "Location" key, the Send_Now_Button, the Stamp, a notice, a warning or an error.

### Requirement 18: Amendments to other specs

**User Story:** As the owner of the neighbouring specs, I want every clause that this spec changes to be named, so that the spec set stays consistent.

#### Acceptance Criteria

1. THE Spec_Set SHALL change `ui-shell` Requirements 15.1, 15.3 and 15.4 so that the live app mounts the Quick_Keys and the SOS_Button and prints Quick_Slips of kinds `sos`, `safe` and `location`, and still prints no Relayed slip.
2. THE Spec_Set SHALL change `ui-shell` Requirement 7.5 and `crypto` Requirements 10.1 and 10.7 so that `crypto` Requirement 10.1 calls `openBody` for a Sealed_Frame of type LOCATION, SAFE or SOS as it does for TEXT, and so that an unencrypted frame of type LOCATION, SAFE or SOS prints its Quick_Slip, a sealed one that opens prints its Quick_Slip with the Lock_Mark, and a sealed one that does not open prints a Locked_No_Key_Slip, while RESEND_REQUEST and unknown types keep the System notice of `ui-shell` Requirement 7.5.
3. THE Spec_Set SHALL change `ui-shell` Requirement 16.3 so that the stored tape accepts the slip kinds of Requirement 16.2.
4. THE Spec_Set SHALL change the definition of Locked_No_Key_Slip in `crypto` and Heard_Slip in `relay` so that they cover sealed frames of type LOCATION, SAFE and SOS, and SHALL change `relay` Requirements 4.3 and 4.16 only as far as that scope requires.
5. THE Spec_Set SHALL change `design-system.md` so that the Quick keys note reads "I’m safe and Location stage a message in the well, and Transmit sends it. Location reads the position once, on its tap.", so that the old wording "prefixes the message with ✓ I'm safe." is removed, and so that the SOS note reads "Hold 2 s sends SOS. A tap shows Send SOS now for 5 s. SOS is always sent open.", and SHALL change the "Quick keys" row of `docs/figma-source-map.md` from deferred to build, and the "New screen 14" row from deferred to build.
6. THE Spec_Set SHALL change every clause of `crypto` and `ui-shell` that says every message follows the Send_Mode so that only TEXT, SAFE and LOCATION follow it and SOS is always sent open.
7. THE Spec_Set SHALL leave `frame-protocol` Requirement 1 and its size table unchanged, SHALL leave `src/protocol/relay.ts` unchanged, and SHALL change `SEND_TTL` only by adding a separate SOS_TTL.
8. THE Spec_Set SHALL change the cue rules of `crypto` and `ui-shell` for a frame that this phone cannot read at arrival so that, for a sealed frame of type SOS, the single haptic cue moves from the arrival of the frame to the moment after `openBody` has returned (Requirement 11.9), and a sealed frame of type SOS that opens gives `VIBRATE_SOS` and no `VIBRATE_HEARD`.
9. THE Spec_Set SHALL record in `docs/ui-design-qa.md` that the Figma well figures "15 / 128 B" and "~1.4 s on air" for a staged I’m safe are illustrative, that the app shows the real byte count and the real airtime (Requirement 14.1), and that the app does not send the text "✓ I’m safe." (Requirement 1.10).
10. THE Spec_Set SHALL add the Well stamp set (`321:30`, with `321:8`, `321:14` and `321:22`), the SOS card (`321:35`) and the Finding hint (`321:40`) of Requirement 23 to `docs/figma-source-map.md` with their Figma sizes and Tokens, marked RESOLVED.

### Requirement 19: Correctness properties

**User Story:** As a protocol engineer, I want the codec, the geometry, the slip mapping, the staging and the SOS guard pinned by property-based tests, so that regressions are caught with a replayable seed.

#### Acceptance Criteria

1. THE test suite SHALL include the property files `location.prop.test.ts`, `geo.prop.test.ts`, `quick-slip.prop.test.ts`, `sos-hold.prop.test.ts` and `staging.prop.test.ts` using fast-check, which print the seed on failure.
2. FOR ALL latitudes from -90 to 90, longitudes from -180 to 180, accuracies from 0 to 1000 and Notes of valid UTF-8 up to the Note limit, `decodeLocation(encodeLocation(x))` SHALL return a latitude within 90/(2^24 - 1) degrees, a longitude within 180/(2^24 - 1) degrees, the accuracy `min(255, ceil(accuracyM))` and the same Note bytes (round-trip and precision bound).
3. FOR ALL byte arrays of 7 bytes or more, `encodeLocation` applied to the result of `decodeLocation` SHALL return the same first 7 bytes (canonical form).
4. FOR ALL Position_Fixes in range and ALL Notes, the encoded Location_Body SHALL be exactly 7 plus the Note byte length, and for every Note longer than the Note limit the send path SHALL reject it before `encodeFrame`, including Notes with multi-byte UTF-8 where the character count and the byte count differ.
5. FOR ALL latitudes and longitudes outside their ranges, and for NaN and infinities, `encodeLocation` SHALL return `BAD_LATITUDE` or `BAD_LONGITUDE` and SHALL NOT throw.
6. FOR ALL byte arrays of length 0 to 200, `decodeLocation` SHALL return without throwing, and FOR ALL arrays shorter than 7 bytes it SHALL return `BODY_TOO_SHORT`.
7. FOR ALL positions a and b, `distanceMeters(a, b)` SHALL be at least 0, SHALL equal `distanceMeters(b, a)` within 1e-6 m, SHALL be 0 for a equal to b, and SHALL not exceed half the circumference of the sphere (about 20,015,087 m).
8. FOR ALL positions a, b and c, `distanceMeters(a, c)` SHALL not exceed `distanceMeters(a, b) + distanceMeters(b, c)` plus 1e-3 m (triangle inequality).
9. FOR ALL positions a and b, `bearingDegrees(a, b)` SHALL be at least 0 and below 360, FOR ALL bearings from 0 up to but not including 360 `compassPoint` SHALL return exactly one of the 8 points, and FOR ALL a, a decoded copy of a SHALL lie within 1.4 m of a (the bound of criterion 2 in metres).
10. THE Geo SHALL return the fixed examples of Requirement 3.5 and 3.6, the compass points N for 0 and 359, NE for 45, E for 90, SW for 225 and NW for 315, and a pair of positions with a known distance (Paris, 48.8566 N 2.3522 E, to London, 51.5074 N 0.1278 W, about 344 km) within 2 km.
11. FOR ALL header types from 0 to 5, both values of the encrypted flag and both open results, `slipKindFor` SHALL return exactly one kind from the closed set, SHALL return `sos` for type 3 only, `safe` for type 2 only and `location` for type 1 only when the frame is shown, and SHALL return `locked-no-key` for every sealed frame of type 0 to 3 that is not opened (type-to-slip mapping).
12. FOR ALL sequences of Hold_Guard events (down, up, cancel, key down, key up, key repeat, tap, click, confirm, hidden, blur, power-off, tick) with non-decreasing time stamps, the Hold_Guard SHALL emit `fire` if and only if some hold lasted at least HOLD_MS without an interrupting event, or a confirm event came while a Confirm_Window opened by a tap or click was open (less than CONFIRM_MS after the latest tap or click, with no close event in between), SHALL emit at most one `fire` per hold and at most one `fire` per Confirm_Window, and SHALL emit none when every hold is shorter than HOLD_MS and no confirm event came inside a window (SOS never sent without the guard).
13. FOR ALL sequences of user events on the SOS_Button that hold for less than HOLD_MS (taps, clicks, Enter and Space presses, synthetic clicks, pointer leaves) with no activation of the Send_Now_Button, THE Controller test SHALL show zero calls of `UiTransport.send` with a type 3 frame, FOR a hold of HOLD_MS or longer it SHALL show exactly one, and FOR a tap followed by an activation of the Send_Now_Button less than CONFIRM_MS later it SHALL show exactly one, and FOR an activation 5000 ms or more later it SHALL show none.
14. FOR ALL SAFE and LOCATION messages sent through the Controller with a fake transport, in Locked and in Open mode, the wire SHALL be at most 140 bytes, SHALL decode with `decodeFrame`, SHALL have the type of the Stage_Type, `total` 1 and hop 0, and a Locked wire SHALL open with `openBody` to the body of Requirement 1.2 or 1.3.
15. FOR ALL SOS messages sent through the Controller with a fake transport, in Locked and in Open mode, the wire SHALL have the encrypted flag clear, SHALL have `ttl` SOS_TTL, SHALL carry the Note as plain body, and `sealBody` SHALL have zero calls.
16. FOR ALL Quick_Messages, passing the wire on through `relayWire` SHALL give a frame that differs only in the routing byte and the CRC, and the Slip_Mapper SHALL return the same kind for the Held_Wire and the Patched_Wire.
17. FOR ALL sequences of taps on the "I’m safe" key and the "Location" key, edits of the Note, clears, mode changes and channel changes with no activation of the Transmit_Key and no SOS, THE Controller test SHALL show zero calls of `UiTransport.send`, and FOR each such sequence followed by one activation of the Transmit_Key with the staged conditions met it SHALL show exactly one call with the last Stage_Type, the last Note and the Send_Mode at that moment (staging model).
18. FOR ALL runs of the Controller with a fake Position_Reader, the number of `getCurrentPosition` calls SHALL be at most the number of Location taps that started a read, and SHALL be 0 for every run with no Location tap, including runs that hear LOCATION frames or activate the Transmit_Key.
19. FOR ALL runs of the storage recorder of `relay` Requirement 9.15 with Quick_Actions, no written value SHALL contain the Own_Position, the Staged_Position, a distance or a direction.
20. A source-scan test SHALL show that the Tokens `--sos`, `--sos-hi`, `--sos-lo`, `--sos-edge` and `--print-sos` are used only in the files of the SOS_Button, its ring and the SOS band, and a copy test SHALL show that `copy.quick` holds none of the banned claims of Requirement 15.6, 15.7 and 15.9.
21. THE Playwright e2e suite SHALL cover, on Chromium with a fake position, an I'm safe stage and Transmit, a Location stage with a granted fix and Transmit, a permission denial, a 30-second timeout, a cancel of a read, a fix that arrives after a slow permission answer but before 30 seconds, a stale position after 5 minutes that makes Transmit refuse with the hint, and a failed fix, an SOS with a 2-second hold, an early release that sends nothing, a tap on SOS followed by "Send SOS now", a tap followed by a 5-second wait that sends nothing, and an SOS in Locked mode that is heard as a plain SOS, and SHALL state that real-phone checks of the Geolocation prompt on iOS and Android are manual.
22. FOR ALL requests to the Quick_Send_Path with type SOS, ANY Send_Mode, ANY Active_Group or none, ANY Note up to the Note limit, and ANY request flag that asks for sealing, the result SHALL be either a frame with the encrypted flag clear and body equal to the Note, or the error `SOS_NOT_SEALABLE` when sealing was requested, SHALL never be a frame with the encrypted flag set, and SHALL show zero calls of `sealBody`, and a request with type SAFE or LOCATION and the same flag SHALL NOT return `SOS_NOT_SEALABLE` (SOS never sealed).
23. FOR ALL times t from 0 to 40,000 ms after a Location tap, a fix that arrives at t before a cancel and with t below LOCATE_MS SHALL become the Staged_Position, and a fix that arrives at t of LOCATE_MS or more, or after a cancel, SHALL change neither the staging nor the Own_Position, whatever the time of the permission answer.
24. FOR ALL ages a of a Staged_Position, THE Controller SHALL send a LOCATION on Transmit if and only if a is below STALE_MS (300,000 ms) and no read is in progress, and for every other age or state it SHALL call `UiTransport.send` zero times, keep the staging and show the matching hint.

### Requirement 20: Staging I'm safe and Location

**User Story:** As a sender, I want I'm safe and Location to wait in the message well until I press Transmit, so that I can add a note, check the size and avoid sending by mistake.

#### Acceptance Criteria

1. WHEN the user taps the "I’m safe" key or the "Location" key while no Staged_Message exists, THE Controller SHALL stage a message of that Stage_Type, SHALL show the Stamp at the start of the well and the Staged_Readout of Requirement 14.1, SHALL keep any text already in the well as the Note, and SHALL NOT call `UiTransport.send`.
2. WHILE a Staged_Message exists, THE well SHALL accept edits of the Note, THE Staged_Readout SHALL update on every edit, and THE Stamp SHALL stay non-editable.
3. WHEN the user taps the key of the Stage_Type that is already staged, THE Controller SHALL keep the staging and the Note unchanged and SHALL announce that the message is already staged, except that a re-tap of the "Location" key with no read in progress SHALL start a new read as Requirement 8.1 states.
4. WHEN the user taps the key of the other type while a Staged_Message exists, THE Controller SHALL replace the staging by the new Stage_Type, SHALL keep the Note, SHALL discard any Staged_Position, and SHALL cancel any read in progress and discard its later result.
5. THE Stamp SHALL carry a clear control, a native button with the accessible name "Clear staged message" and a hit area of at least 44 by 44 px, AND WHEN the user activates it, THE Controller SHALL remove the staging, cancel any read in progress and discard its later result, discard any Staged_Position, and keep the Note in the well as a TEXT draft.
6. WHEN the Send_Mode or the channel changes while a Staged_Message exists, THE Controller SHALL keep the staging, the Note and the Staged_Position, SHALL recompute the Staged_Readout with the new limit and airtime, AND THE Controller SHALL build the frame at the moment of Transmit with the Send_Mode of that moment.
7. WHILE the Note is longer than the Note limit of Requirement 1.9 for the staged type and the current Send_Mode, THE Transmit_Key SHALL be disabled, THE Status_Window SHALL show the amber "Too long" hint, and THE Controller SHALL keep the Note so that the user can shorten it.
8. WHILE a Location read is in progress, THE Transmit_Key SHALL carry `aria-disabled` true, SHALL stay focusable, and SHALL keep its label, AND WHEN the Transmit_Key is activated, THE Controller SHALL send nothing, SHALL show the hint "Still finding your position…", and SHALL NOT queue the send or send when the fix arrives.
9. THE Controller SHALL send a Staged_Message only when the Transmit_Key is activated, the Note is within the limit, a SAFE has no further condition, and a LOCATION holds a Staged_Position that is not stale and was read for the staged LOCATION.
10. WHEN the age of the Staged_Position reaches STALE_MS (300,000 ms, 5 minutes), THE Controller SHALL mark the staging stale, THE Status_Window SHALL show the hint "Position is old. Tap Location to refresh.", AND THE Transmit_Key SHALL carry `aria-disabled` true and stay focusable until a re-tap of the "Location" key attaches a new Staged_Position.
11. WHEN the Transmit_Key is activated while a LOCATION is staged and its Staged_Position is stale, THE Controller SHALL send nothing, SHALL keep the staging and the Note, and SHALL show the hint of criterion 10, and the Controller SHALL NOT read the position on that activation.
12. WHEN the Transmit_Key is activated while a LOCATION is staged and the read failed with no Staged_Position, THE Controller SHALL NOT be able to send, because Requirement 9.6 has cleared the staging.
13. WHEN the Transmit_Key is activated while no Staged_Message exists, THE Controller SHALL send the draft as TEXT, as `ui-shell` states.
14. WHEN the power goes off, THE Controller SHALL clear the staging, the Staged_Position and any read in progress, and SHALL keep the draft only as `ui-shell` keeps it.
15. THE Stamp SHALL be visible and announced when the staging begins and ends, so that a staged message is never mistaken for a TEXT draft.
16. WHILE a LOCATION is staged and holds a Staged_Position, THE Stamp SHALL show the Age_Text "position from N min ago", where N is the whole number of minutes since the read (`floor(age / 60,000 ms)`), and "position from <1 min ago" while the age is below 60,000 ms, AND THE Controller SHALL refresh the Age_Text at least every 30 seconds with a timer that reads no position.
17. WHEN the staging becomes stale, THE Stamp SHALL switch to the stale variant (Figma `321:22`) and show the Old_Chip with the word "OLD" (`--ink` text on a `--meter-warn` fill, never red), AND THE Age_Text SHALL stay in `--ink-2`, so that no amber text appears on paper or in the well and the state does not rely on colour alone, AND THE Controller SHALL announce the stale hint once in the existing `aria-live` region and SHALL NOT announce each refresh of the Age_Text.
18. WHILE the Transmit_Key carries `aria-disabled` true under criterion 8 or 10, THE Transmit_Key SHALL reference the current hint through `aria-describedby`, AND WHEN it is activated, THE Controller SHALL announce that hint in the existing `aria-live` region.

### Requirement 21: SOS is always open

**User Story:** As a person sending an SOS while my phone is set to Locked, I want to be told that the SOS is open, so that I know anyone nearby can read it and do not assume group-only privacy.

#### Acceptance Criteria

1. WHEN an SOS is sent, THE Controller SHALL send it with the encrypted flag clear whatever the Send_Mode is.
2. WHILE the Send_Mode is Locked, WHEN the Confirm_Window opens, THE Controller SHALL announce the SOS_Open_Notice in the existing `aria-live` region, and THE SOS_Card SHALL show it as visible text.
3. WHILE the Send_Mode is Locked, THE hold hint "Keep holding to send SOS…" SHALL be followed by the SOS_Open_Notice, AND THE Controller SHALL announce the SOS_Open_Notice when a hold starts.
4. THE SOS_Button description SHALL hold the SOS_Open_Notice in every Send_Mode, as Requirement 6.8 states.
5. WHILE the Send_Mode is Locked, THE Send_Now_Button SHALL be accompanied by the SOS_Open_Notice as visible text in the SOS_Card, and the Send_Now_Button SHALL reference that text through `aria-describedby`.
6. THE Sent slip of an SOS SHALL show the Open_Mark, and WHILE the Send_Mode is Locked at the time of sending, THE Sent slip SHALL add the SOS_Open_Notice.
7. THE Mode_Switch position SHALL stay unchanged by an SOS, so that the next SAFE, LOCATION or TEXT message follows the Send_Mode that the user chose.
8. THE SOS_Open_Notice SHALL be defined once in `copy.quick.sosOpen`, and no other component SHALL hard-code it.

### Requirement 22: The send path refuses to seal an SOS

**User Story:** As a person sending an SOS, I want the app to make it impossible to lock an SOS, so that no code path or future change can hide an alarm from the people nearby.

#### Acceptance Criteria

1. THE Quick_Send_Path SHALL decide whether a frame is sealed through one function of the type and the Send_Mode that returns "plain" for the type SOS in every Send_Mode.
2. IF a request to the Quick_Send_Path has the type SOS and asks for sealing, THEN THE Quick_Send_Path SHALL return the error `SOS_NOT_SEALABLE`, SHALL build no frame, SHALL call no `sealBody` and no `UiTransport.send`.
3. WHEN the Quick_Send_Path builds a frame of type SOS, THE Quick_Send_Path SHALL clear the encrypted flag and SHALL set the body to the Note as UTF-8 bytes, whatever the Send_Mode and whether an Active_Group exists or not.
4. IF the Quick_Send_Path returns `SOS_NOT_SEALABLE`, THEN THE Controller SHALL keep the draft, SHALL show `ERROR` for 3 seconds and SHALL print a System notice slip with a plain reason, as Requirement 4.8 states.
5. THE Quick_Send_Path SHALL take `sealBody` as an injected dependency, so that a test counts its calls and shows zero calls for every SOS.
6. THE Pass_On_Action SHALL send the Patched_Wire without sealing, as Requirement 13.2 states, and SHALL NOT be a route by which an SOS becomes sealed.


### Requirement 23: Figma nodes (gaps RESOLVED) and Design QA

**User Story:** As the designer and the Design QA reviewer, I want every element of this spec to match its Figma node, so that the build can be compared with Figma and no size or Token is guessed.

#### Acceptance Criteria

1. THE five Figma_Gaps (the × clear control, the Location Stamp with its Age_Text, the I’m safe Stamp, the SOS_Card, and the Finding_Hint with the Cancel_Control) SHALL be RESOLVED by the Figma nodes of criteria 2 to 6, and THE Design QA task SHALL compare each built element with its node and SHALL record any difference in `docs/ui-design-qa.md`.
2. THE Well stamp set (Figma `321:30`, variants Type=I’m safe `321:8`, Type=Location `321:14` and Type=Location stale `321:22`) SHALL be a raised tag 28 px high that hugs its content, with the fill `--cap`, a 1 px `--plate-lo` inside edge, the drop shadow 0 1 1 rgba(0,0,0,.12) and the radius 4 px.
3. THE Stamp SHALL hold a 16 px icon (the check of `public/art/icon-check.svg` in `--meter-ok` for I’m safe, and the pin of `public/art/icon-pin.svg` in `--ink` for Location), a label in Barlow Condensed SemiBold 12 px in `--ink` ("I’m safe." or "Location"), and, for a Location with a Staged_Position, the Age_Text in IBM Plex Mono 10 px in `--ink-2`.
4. THE stale variant (Figma `321:22`) SHALL add the Old_Chip with the text "OLD" in Barlow Condensed Bold 11 px, uppercase, `--ink` on a `--meter-warn` fill, with the radius 3 px, AND THE Age_Text SHALL stay in `--ink-2`.
5. THE app SHALL NOT use amber (`--meter-warn`) as a text colour on paper or in the well, and SHALL use it only as the fill of the Old_Chip and of the other fills that `design-system.md` allows.
6. THE × clear control on the Stamp SHALL draw a 16 px glyph in `--ink-2` inside a 28 px frame, SHALL have a hit area of 44 x 44 px in code, SHALL show the glyph in `--ink` while pressed or focused, SHALL show the focus ring of the Source_Map, and SHALL use no red Token.
7. THE SOS_Card (Figma `321:35`) SHALL be 304 px wide and SHALL hug its height (172 px with the current copy), with padding 12 px, a gap of 10 px between its children, the fill `--cap`, the radius 8 px and the Slip shadow of `design-system.md`, and SHALL use no red Token.
8. THE SOS_Card SHALL hold, in this order: the Send_Now_Button at 280 x 48 px in the Transmit_Key styling with the label "Send SOS now" in Barlow Condensed SemiBold 16 px, uppercase, with tracking 1.6 and the text colour `--ink-on-key`; the SOS_Open_Notice in IBM Plex Sans SemiBold 12 px in `--ink`; the SOS_Honesty of Requirement 15.2 in IBM Plex Sans Regular 12 px in `--ink-2`; and the SOS_Hold_Tip of Requirement 15.2 in IBM Plex Sans Regular 12 px in `--ink-2`, after the SOS_Honesty.
9. THE Finding_Hint (Figma `321:40`) SHALL be 276 x 44 px inside the Status_Window glass, with the text "Finding your position…" in IBM Plex Mono Medium 11.5 px in `--ink-on-glass`.
10. THE Cancel_Control SHALL show the label "Cancel" in Barlow Condensed SemiBold 12 px, uppercase, with tracking 1.2, underlined and in `--ink-on-glass-strong`, SHALL have a hit area of 44 px (at least 44 x 44 px in code), SHALL show the underline as its second cue, and SHALL use no red Token and no `--phosphor`.
11. THE Design QA task SHALL record in `docs/ui-design-qa.md` that the Figma well figures "15 / 128 B" and "~1.4 s on air" are illustrative, that the app shows the real byte count and the real airtime of the staged message, and that the app does not send the Stamp text, as Requirements 1.10 and 14.1 state.
12. THE Design QA task SHALL record in `docs/ui-design-qa.md` that the SOS_Honesty and the SOS_Hold_Tip of `321:35` are the canonical text of Requirement 15.2, shown as two strings (the Sent SOS slip shows only the SOS_Honesty), and that the stale state is the Old_Chip of criterion 4 and not amber text.
13. THE Design QA task SHALL compare the built I’m safe and Location staged screens, the SOS_Card, the Finding_Hint with the Cancel_Control, and the stale-position state with Figma New screen 14 (`256:2`) and with the nodes of criteria 2 to 10 at 390 px width, and SHALL list every difference with its fix or its reason.
