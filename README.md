# Dial Tone

Offline-first PWA messenger that turns text into modem-style audio. License: MIT.

## Pre-existing code and assets

- **ggwave 0.4.0** (MIT), the data-over-sound modem (WASM). Vendored unmodified in `vendor/ggwave.js`. License: `vendor/GGWAVE-LICENSE.txt`.
- **Fonts** (SIL Open Font License 1.1), bundled locally as Latin-subset woff2 files in `src/ui/fonts/`, each with its OFL license file:
  - Barlow Condensed
  - IBM Plex Sans
  - IBM Plex Mono
- The four check words shown when joining a group come from the BIP-39 English word list (MIT licence). See [CREDITS.md](CREDITS.md).

## Group key

A group has one 128-bit key. While a phone's switch is on Locked, the text it sends is sealed with AES-128-GCM. An open message holds up to 128 bytes of text. A locked one holds up to 112 bytes (about 110), because the 16-byte tag takes room.

What a locked message protects: people without the key, including every phone that passes it on, cannot read it. What it does not protect:

- Anyone who hears the key screech can join the group, including from a recording. Play it only where everyone who can hear it should be in the group.
- Anyone who can open an unlocked phone can read the group key.
- There is no sender identity. Any member can send as the group, and a message does not prove who wrote it.
- Listeners can still hear that a message was sent. Locking hides the text, not the sound.
- A recorded locked message can be played again later. The phone remembers only the last 256 messages it has seen, so once a message is outside that memory the phone will accept it again as new.
- One key should seal no more than 1,000,000 messages. Nothing in the app counts messages or enforces this, and there is no key rotation. To change the key, create a new group.

The key screech is shared by sound in the same room, in Room or Quiet mode. Call mode turns it off. Sharing the key by QR code is not built yet.

## Quick actions

Three short messages sit under the message well: I’m safe, Location and SOS. Each is a normal Dial Tone message, sent as sound and printed as a slip on the phones that hear it.

- **I’m safe.** One tap stages the message in the well. You can add a note, then press Transmit. Nothing is sent until you press Transmit. It follows the Locked or Open switch like any other message.
- **Location.** One tap reads this phone's position once, using the browser's Geolocation prompt, and stages it. The app makes one read per tap. It does not store your position and does not track you: the position lives in memory only, is not written to any storage, and leaves the phone only if you press Transmit. A position older than 5 minutes is marked OLD and will not send until you read it again. A position may need a clear view of the sky and may be inaccurate.
- **SOS.** Hold the SOS button for 2 seconds, or tap it and then press "Send SOS now" within 5 seconds. SOS is always sent open, even while the switch is on Locked, so anyone nearby can read it. It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services. SOS is sent once. It does not repeat.

These messages give no delivery guarantee, and nothing tells you that anyone heard them. They use Room, Call or Quiet like other messages, and the listening phone must have the app open with the screen on.

