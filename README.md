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
