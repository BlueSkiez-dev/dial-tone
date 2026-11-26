---
inclusion: fileMatch
fileMatchPattern: ["src/protocol/**", "src/audio/**"]
---

# Field findings as rules

Source: `docs/FIELD-FINDINGS.md` (simulation plus real-phone tests, Nov 13). Read it before changing a channel profile. Stack and pipeline details live in `tech.md` (see "Audio pipeline" and "Byte budget"); this file only holds the channel rules.

## Channel rules
- **Call mode uses dual-tone (DT) only.** DT tones sit at ~1.1-2.6 kHz (measured 1,120-2,580 Hz), inside the voice band. It is the only family that survived every simulated narrowband channel. Default profile: DT fastest (~3 s for a 24-character message).
- **Audible is for Room mode only.** Its tones reach ~6.4 kHz, so it fails on any narrowband path.
- **Ultrasound is for Quiet mode only.** Short range. Nothing narrowband carries it. Some phones can't hear it, so Quiet needs a fallback hint.
- **Receivers must try several frame alignments.** Decoding depends on alignment: one Opus 32 kbps message decoded at only 1 of 4 offsets. Use parallel decoders offset by 256 samples. Decoder count and threading: `tech.md` "Audio pipeline".
- **Measure test noise against the transmitted level.** A channel simulator that adds noise at an absolute level gives wrong results. Express noise as a ratio to the transmit level.
- **Voice notes only work at low Opus bitrates.** Simulated: 12 and 16 kbps decode, 24 kbps mostly fails, 32 kbps fails. Real-phone voice notes worked. The cause (Opus switching to CELT above ~20 kbps) is a guess, not verified. Don't state it as fact.
- **Never claim walkie-talkie, radio or internet-call support.** All three are untested on real hardware. No Radio mode in the UI, copy, README or demo until it is tested. See `product.md`.

## Verification status
- Field-verified on real phones: room, mobile call, voice note.
- Simulation only: DT on walkie-talkie channels, G.711 phone-call model.
- Not covered by simulation: AMR/AMR-WB/EVS speech codecs, real speakers and mics, room acoustics, voice-note app noise suppression.

When a field test changes a finding, update `docs/FIELD-FINDINGS.md` first, then this file.

## Field test log

### 2026-11-24 Quick actions on two phones (Room, 2 m)
- Devices: sender (Phone A) Pixel 9 Pro XL, Chrome, OS not stated. Receiver (Phone B) Redmi Note 10S, Chrome, OS not stated. App build and Chrome versions not stated.
- Channel: Room. No other channel is named in the notes, so Call, Quiet and voice note are untested here.
- Distance / setup: 2 m apart, indoors. Only two phones, no third phone.
- What worked:
  - I'm safe: B showed "Heard 11:34 PM · Open · I'M SAFE".
  - Location: B showed "LOCATION 5.0019, 7.9606" and the distance line "30 m E of you". The phones were 2 m apart. The notes give no reason for the 30 m, and none is assumed here. The notes do not say whether B tapped Location first, or what accuracy the fix had.
  - SOS tap: the card appeared and disappeared after 5 s. The notes do not say whether anything was sent.
  - SOS hold 2 s: sent. B showed a red slip and buzzed.
  - SOS while Locked: "readable on the phone without the key". The notes do not say which phone, or whether the SOS open notice was shown.
  - Hopping on B: "Pass it on → hop 1" was shown. After the tap the slip changed to "Passed on". A showed nothing. The notes do not say which message was passed on.
  - Not tested: Location permission denied, and receiving a passed-on copy (no third phone).
- What failed: none stated.
- Contradicts: none found.
- Proposed fix tasks: none, because no failures were stated.

### 2026-11-24 Quick actions follow-up answers (Room, 2 m)
- Devices: same session as the entry above. Sender (Phone A) Pixel 9 Pro XL, Chrome, OS not stated. Receiver (Phone B) Redmi Note 10S, Chrome, OS not stated. App build and Chrome versions not stated.
- Channel: Room. No other channel is named in the notes, so Call, Quiet and voice note are untested here.
- Distance / setup: 2 m apart, indoors. Only two phones, no third phone.
- What worked:
  - Location: B tapped Location before the distance line appeared. B showed "LOCATION 5.0019, 7.9606" and the distance line "30 m E of you", with "Position may be inaccurate" under it. The phones were 2 m apart, indoors. Why the distance was 30 m is not stated. Indoor GPS error is a possible cause, unverified. The accuracy value is not stated.
  - SOS tap: the card appeared and closed by itself after 5 s. Nothing was sent. B printed nothing.
  - SOS while Locked: Phone A was in the group and sent the SOS. Phone B had no key and could read it. The SOS open notice showed when holding SOS in Locked mode.
  - Pass it on: B tapped "Pass it on" on the I'm safe slip and it changed to "Passed on". A printed nothing new. A sent the original message, so A ignores its own message ID (relay design).
  - Hopping across phones: not testable with two phones. A real hop needs a third phone out of A's range. This is not a failure.
  - Not tested: Location permission denied, and receiving a passed-on copy on a third phone.
- What failed: none stated.
- Contradicts: none found.
  - Checked, no conflict: quick-actions Requirement 5.7 (a click never sends) and 5.8 (a tap opens the SOS card) vs the SOS tap sending nothing. quick-actions Requirement 1.7 (SOS is plain in every Send_Mode) vs B reading the SOS without a key. quick-actions Requirement 12.10 ("Position may be inaccurate" shown with the distance) vs the line shown under "30 m E of you". relay Requirement 3.12 (a sender ignores a passed-on copy of its own message) vs A printing nothing. relay Requirement 4.10 ("Passed on" replaces the action) vs the slip change on B.
- Proposed fix tasks: none, because no failures were stated.
