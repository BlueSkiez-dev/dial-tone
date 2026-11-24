// UI strings. Strings marked "Figma" are copied verbatim from the Figma file
// (State 03, node 273:2). Add more here as components are built.

export const copy = {
  /** Figma, node 273:26 */
  deviceTitle: "Dial Tone",
  /** Figma, node 273:29 */
  tagline: "The scream from the dead internet",
  /** Written for this task: accessible names for the three empty reserved slots. */
  slots: {
    groupKey: "Group key (reserved)",
    quickKeys: "Quick messages (reserved)",
    sos: "SOS (reserved)",
  },
  /** Figma State 03 silkscreen captions (273:2): "CHANNEL", "MESSAGE" (design QA 7.1). */
  labels: {
    channel: "Channel",
    message: "Message",
    /** Figma 273:129 caption row of the group key slot ("GROUP KEY", design QA State 08). */
    groupKey: "Group key",
  },
  /** Written for this task: accessible name of the decorative board. */
  circuitBoardLabel: "Circuit board",
  /** Tape and Slip (task 4.7). */
  tape: {
    /** Figma 273:2 and 271:230 empty tape text. */
    empty:
      "No paper yet. Messages you send and hear print here, and anything you hear can be passed on to the next phone.",
    seeMore: "See more",
    showLess: "Show less",
    /** Written for this task. */
    label: "Tape",
  },
  /** Figma State 01 scope tag (271:98). */
  scope: { standby: "Standby" },
  slip: {
    sent: "Sent",
    heard: "Heard",
    /** Figma 213:481, Slip meta and buttons. */
    passedOn: (n: number) => `Passed on ×${n}`,
    hop: (n: number) => `Hop ${n}`,
    passOn: (hop: number) => `Pass it on → hop ${hop}`,
    later: "Later",
    restartNow: "Restart now",
    sos: "*** SOS ***",
    safeKicker: "I’M SAFE",
    locationKicker: "LOCATION",
    systemTitle: (title: string) => `Dial Tone · ${title}`,
    updateTitle: "Dial Tone · Update ready",
    /** Figma 270:462. */
    updateText:
      "A new version is ready. It won’t restart on its own, so no message gets cut off.",
    lockedLabel: (group: string) => `Locked · ${group}`,
    /** Figma 270:540. */
    lockedNoKey:
      "Locked with a group key you don’t have. You can still pass it on; only phones with the key can read it.",
    /** Crypto Requirement 21.8: the no-key text when the slip shows no Pass_On_Action. */
    lockedNoKeyShort: "Locked with a group key you don’t have.",
    /** Crypto Requirements 10.3, 10.4: the "Locked" meta item and the Lock_Mark. */
    lockedMeta: "Locked",
    /** Crypto Requirement 10.8: the Open_Mark on open Heard slips while a group exists. */
    openMark: "Open",
    /** Crypto Requirement 10.4: accessible name of a Locked_No_Key_Slip. */
    lockedName: "Locked message",
    /** Notice titles and texts by key. "listening-open" is Figma 270:444. The other two are written for this task. */
    notices: {
      "listening-open": {
        title: "Listening while open",
        text: "Dial Tone hears messages only while this screen is on. Keep it open where messages may arrive.",
      },
      unsupported: {
        title: "Cannot show this",
        text: "A message arrived that this version cannot show.",
      },
      "mic-again": {
        title: "Microphone",
        text: "The microphone stopped again. Sending still works.",
      },
      /** Relay spec 5.1: same strings as relay.unreadable and relay.failed. */
      unreadable: {
        title: "Cannot read this",
        text: "Can’t read this message.",
      },
      "relay-failed": {
        title: "Could not pass on",
        text: "The message was not sent. Try again.",
      },
    },
  },
  /** Relay strings (relay spec, task 5.1). Names only Room, Call and Quiet. */
  relay: {
    via: (n: number) => (n === 1 ? "via 1 hop" : `via ${n} hops`),
    passedOn: "Passed on",
    passOnLabel: (hop: number) => `Pass it on, hop ${hop}`,
    endNoHops: "End of the line. This message has no hops left to pass on.",
    endHopLimit: "End of the line. This message has gone as far as it can.",
    endMulti: "Long messages can’t be passed on yet.",
    endKeyOffer: "Group keys can’t be passed on. Join in the same room.",
    unreadable: {
      title: "Cannot read this",
      text: "Can’t read this message.",
      textRelayable: "Can’t read this message. You can still pass it on.",
    },
    failed: {
      title: "Could not pass on",
      text: "The message was not sent. Try again.",
    },
  },
  /**
   * Group key strings (crypto spec, design "copy.ts additions"). "Figma" texts are not
   * yet confirmed against the named nodes, except the bar texts (270:361, already in
   * GroupKeyBar); Design QA checks them. "Req" texts are verbatim from the requirements. "Draft"
   * texts go to the copy review. Group names and check words are data, not copy.
   * The slip marks live in `slip` and the KEY_OFFER reason in `relay.endKeyOffer`.
   */
  group: {
    bar: {
      /** Figma 270:361. */
      openTitle: "Open channel",
      openStatus: "Anyone nearby can read",
      /** Figma 270:361, 270:375. */
      key: "Key",
      share: "Share",
      /** Draft: accessible names of the bar. */
      group: "Group key",
      loading: "Group key, loading",
      /** Draft: accessible name of the Locked and Held-open states, "Group key, Shelter B". */
      groupNamed: (name: string) => `Group key, ${name}`,
      /** Figma 270:375, 318:21: the grey line under the group name, "Locked · A B C D". */
      wordsLine: (words: readonly string[]) =>
        `Locked \u00b7 ${words
          .slice(0, 4)
          .map((w) => w.toUpperCase())
          .join(" ")}`,
      /** Req 2.10: one accessible name for the four check words (chips, and the bar's words line). */
      checkWords: (words: readonly string[]) =>
        `Check words: ${words.map((w) => w.toUpperCase()).join(", ")}`,
    },
    mode: {
      /** Req 11.12, Figma 318:3 and 318:7. */
      locked: "Locked",
      open: "Open",
      /** Draft. */
      name: (label: string) => `Send mode, ${label}`,
      reasonLoading: "Checking for a saved group key.",
      reasonSaving: "Saving the mode…",
      reasonBusy: "A message is on the line.",
      /** Req 14.14: the Mode_Switch_Failure_Text. */
      failure: "Couldn’t save the mode. Try again.",
    },
    /** Req 11.5: accessible names of the Transmit key. */
    transmit: {
      locked: (name: string) => `Transmit, locked to ${name}`,
      open: "Transmit, open channel",
    },
    sheet: {
      /** Figma 270:179, 270:205, 270:244, 270:269, 270:302 (kicker). */
      kicker: {
        open: "Group key",
        create: "Group key",
        share: "Group key",
        join: "Group key",
        offer: "Group key",
      },
      /** Figma 270:179, 270:205, 270:244, 270:269 (title). The offer title is `offer.title`. */
      title: {
        open: "Lock your messages",
        create: "Name your group",
        share: "Share the key",
        join: "Join a group",
      },
      /** Figma 270:170: the lead is set bold, then the rest of the line. */
      openText1Lead: "Right now the channel is open:",
      openText1Rest: "anyone nearby can read what you send.",
      /** Figma 270:172. */
      openText2:
        "A group key locks messages so only phones with the key can read them. Phones without it can still pass them on.",
      /** Req 1, 4, 6, 13: button and link labels. */
      createGroup: "Create group",
      joinGroup: "Join a group",
      back: "Back",
      createKey: "Create key",
      done: "Done",
      play: "Play key screech",
      leaveLink: "Leave this group",
      listen: "Listen for key",
      ignore: "Ignore",
      join: "Join group",
      stay: "Stay",
      leave: "Leave group",
    },
    create: {
      /** Draft: accessible name of the Group_Name field. */
      fieldLabel: "Group name",
      /** Figma 270:194 (Req 15.2). */
      honesty1:
        "Pick a short name everyone will recognise. It’s printed on every locked slip.",
      /** Req 15.7. */
      honesty2:
        "Locked messages hide what you write. People nearby can still hear that a message was sent.",
      /** Draft: one reason at a time, in the order of Req 1.3. */
      reasonEmpty: "Give the group a name.",
      reasonChar: "That name has a character that can’t be used.",
      reasonLong: "That name is too long. Try a shorter one.",
      /** Draft (wording of Req 7.5). */
      replace: (name: string) =>
        `This replaces ${name}. You’ll stop reading its messages.`,
      replaceButton: "Replace group",
      failed: "Couldn’t create the group. Try again.",
    },
    share: {
      /** Req 15.1. */
      earshot:
        "Anyone who hears the key screech can join this group, including from a recording. Play it only where everyone who can hear it should be in the group.",
      /** Req 15.3. */
      phone: "Anyone who can open this phone can read the group key.",
      /** Req 4.6. */
      callReason:
        "The key screech works only in the same room. Switch to Room or Quiet.",
      /** Draft: by `ScreechErrorKey` (`busy` for BUSY, `failed` for any other error). */
      sendError: {
        busy: "Another message is being sent. Try again in a moment.",
        failed: "The key screech didn’t play. Try again.",
      },
    },
    leave: {
      /** Req 13.2. */
      ask: (name: string) =>
        `Leave ${name}? To join again you need the key screech in the same room. Messages already on the tape stay readable.`,
      /** Req 13.6. */
      failed: "Couldn’t remove the group key. Try again.",
    },
    join: {
      /** Draft, names the key screech. */
      body: "Ask someone in the group to tap Share, then Play key screech. This phone will listen for it.",
      /** Req 6.8. */
      reasonPower: "Turn the power on first.",
      /** Req 6.9. */
      reasonMic: "The microphone is off, so this phone can’t hear a key.",
    },
    offer: {
      /** Req 5.2. */
      title: (name: string) => `Join “${name}”?`,
      /** Figma 270:284: the middle sentence part is set bold. */
      textLead: "A phone nearby is offering this group’s key.",
      textStrong: "Check that these four words match the other phone",
      textRest: "before you join:",
      /** Req 5.2. */
      locked: "Once you join, what you send is locked to this group.",
      /** Req 7.5. */
      replacing: (name: string) =>
        `Joining replaces ${name}. You’ll stop reading its messages.`,
      /** Req 7.2. */
      ignored:
        "Another group key was heard and ignored. Close this one, then ask for that key again.",
    },
    /** Draft: the name used when a name notice has no stored Group_Name. */
    noticeNoName: "this group",
    /**
     * System notices by key. A function text takes the Group_Name (the slip's `detail`).
     * Titles are Draft except where noted.
     */
    notices: {
      /** Req 5.4. */
      "key-offer": {
        title: "Group key",
        text: "A phone nearby offered a group key.",
      },
      /** Req 5.6. */
      "key-offer-bad": {
        title: "Group key",
        text: "A group key arrived that this phone can’t use.",
      },
      /** Req 7.4. */
      "key-offer-same": {
        title: "Group key",
        text: (name: string) => `You’re already in ${name}.`,
      },
      /** Req 6.4. */
      joined: {
        title: "Group key",
        text: (name: string) =>
          `Joined ${name}. Messages you send are now locked to this group.`,
      },
      /** Req 13.4. */
      left: {
        title: "Group key",
        text: (name: string) =>
          `Left ${name}. Messages you send are open again.`,
      },
      /** Req 14.6. */
      "key-not-saved": {
        title: "Group key",
        text: "This phone couldn’t save the group key. It will be forgotten when the app closes.",
      },
      /** Req 14.16. */
      "key-may-be-cleared": {
        title: "Group key",
        text: "Your browser may clear this key when storage is low. If it does, join the group again.",
      },
      /** Req 14.7. */
      "key-gone": {
        title: "Group key",
        text: (name: string) =>
          `The key for ${name} is gone from this phone. Messages you send are open.`,
      },
      /** Req 14.18, Draft. */
      "key-store-corrected": {
        title: "Group key",
        text: "The group key bar was out of date. It now shows what’s saved on this phone.",
      },
      /** Quick send over the limit. The slip `detail` is the byte excess. */
      "quick-too-long": {
        title: "Couldn’t send",
        text: (excess: string) =>
          `The message is ${excess} ${excess === "1" ? "byte" : "bytes"} too long. Shorten the note.`,
      },
      /** Requirement 22.4: a defect path, never a user path. */
      "sos-not-sealable": {
        title: "Couldn’t send",
        text: "Nothing was sent. An SOS is sent open, never locked.",
      },
      /** Req 8.14, wording Draft; title from the design. */
      "send-failed": {
        title: "Couldn’t send",
        text: "The message couldn’t be locked, so it wasn’t sent. Your text is still in the box.",
      },
    },
  },
  /**
   * Quick actions (quick-actions spec, design "copy.quick"). Honesty copy lives only here
   * (Requirement 15.1). Names only Room, Call and Quiet, claims no delivery, and says
   * "emergency services" only in the negated sentence of `sosHonesty`.
   */
  quick: {
    safeKey: "I’m safe",
    locationKey: "Location",
    /** Figma 321:8: the label of the I’m safe Stamp in the well. */
    stampSafe: "I’m safe.",
    /** Figma 256:217. */
    sosLabel: "Hold 2 s",
    sosName: "SOS, hold 2 seconds to send",
    /** Requirement 15.9: exact. Defined once (Requirement 21.8). */
    sosOpen: "SOS is sent open so anyone nearby can read it.",
    /** Requirement 15.2: exact, first part of Figma 321:35. */
    sosHonesty:
      "It reaches only phones running Dial Tone within earshot, or phones that pass it on. It does not call emergency services.",
    /** Requirement 15.2: exact, second part of Figma 321:35. SOS card only. */
    sosHoldTip: "Hold SOS for 2 s to send without this step.",
    sosConfirmOpen: "Send SOS now is available for 5 seconds",
    sosConfirmClosed: "Send SOS now is no longer available",
    sendNow: "Send SOS now",
    /** Requirement 15.3. */
    locationHonesty:
      "A position may need a clear view of the sky and may be inaccurate.",
    finding: "Finding your position…",
    stillFinding: "Still finding your position…",
    positionOld: "Position is old. Tap Location to refresh.",
    cancel: "Cancel",
    cancelName: "Cancel finding position",
    searchCancelled: "Position search cancelled",
    clearName: "Clear staged message",
    /** Figma 321:22: the Old_Chip text. */
    old: "OLD",
    ageNow: "position from <1 min ago",
    ageMinutes: (n: number) => `position from ${n} min ago`,
    /** Requirement 22.4: a defect path, never a user path. */
    sosNotSealable: "Nothing was sent. An SOS is sent open, never locked.",
    inaccurate: "Position may be inaccurate",
    compareHint: "Tap Location to compare.",
    atYourPosition: "At your position",
    stagedSafe: "I’m safe is staged. Transmit sends it.",
    stagedLocation: "Location is staged. Transmit sends it.",
    alreadyStaged: "Already staged.",
    cleared: "Staged message cleared.",
    /** Status_Window hint text by hint key. */
    hints: {
      finding: "Finding your position…",
      "still-finding": "Still finding your position…",
      "position-old": "Position is old. Tap Location to refresh.",
    },
    /** Requirement 9.1 to 9.5, plain sentences (9.8). */
    notices: {
      locationDenied: {
        title: "Location",
        text: "Location is blocked for this app. Allow it in the browser settings, then tap Location again.",
      },
      locationUnavailable: {
        title: "Location",
        text: "No position fix was found. Try a place with a clear view of the sky.",
      },
      locationTimeout: {
        title: "Location",
        text: "Finding your position took too long (30 seconds). Try a place with a clear view of the sky.",
      },
      locationUnsupported: {
        title: "Location",
        text: "This browser cannot give a position.",
      },
      locationInvalid: {
        title: "Location",
        text: "The position was not valid.",
      },
    },
  },
  /** Rocker, status window and light legend (task 4.2). */
  rocker: {
    /** Written for this task. */
    label: "Power",
    /** Figma 213:5, 213:6 */
    on: "I",
    off: "O",
    /** Figma Main 182:41: the silkscreen caption under the rocker, shown uppercase. */
    silk: "Power",
  },
  status: {
    /** Written for this task. */
    lightsLabel: "Status lights. Tap for the light legend.",
    /** Figma, node 285:86 to 285:108: label and meaning. */
    legend: [
      { id: "MR", meaning: "Ready" },
      { id: "AA", meaning: "Listening" },
      { id: "CD", meaning: "Hearing a signal" },
      { id: "OH", meaning: "Call mode" },
      { id: "RD", meaning: "Message received" },
      { id: "SD", meaning: "Sending" },
    ],
    /** Written for this task (Figma shows only "Ready. Listening for messages."). */
    hints: {
      off: "Flip the power switch to start",
      selftest: "Self-test…",
      fault: "Cannot send. Power off and on again.",
      "send-error": "Could not send. Try again.",
      sending: "Sending. Keep this phone near.",
      connect: "Message received.",
      carrier: "Hearing a signal…",
      listening:
        "Ready. Listens only while the app is open and the screen is on.",
      /** Written for this task (requirement 11.5). */
      processing:
        "Listening, but this phone may filter the sound. Signals can be missed.",
      hidden: "Listening stopped. Screen is off.",
      "latch-off": "Not listening. Press Listen to hear messages.",
      /** Figma State 12 (282:2). */
      "no-mic": "Ready to send. Microphone is off, so you can’t hear messages.",
      /** Figma State 11 (281:2). */
      "too-long": "Message is too long to send. Shorten it.",
      /** Figma State 07 (277:2). Gallery only until the SOS spec. */
      "sos-hold": "Keep holding to send SOS…",
      /** Quick actions: same words as copy.quick (a test keeps them equal). */
      finding: "Finding your position…",
      "still-finding": "Still finding your position…",
      "position-old": "Position is old. Tap Location to refresh.",
      "search-cancelled": "Position search cancelled",
      "sos-heard": "SOS heard",
      "staged-safe": "I’m safe is staged. Transmit sends it.",
      "staged-location": "Location is staged. Transmit sends it.",
      "already-staged": "Already staged.",
      "already-reading": "Already finding your position…",
      cleared: "Staged message cleared.",
      /** Announce-only. Never shown as the visible hint. */
      "sos-confirm-open": "Send SOS now is available for 5 seconds",
      /** Announce-only. Open text, then the SOS_Open_Notice (Requirement 21.2, Locked only). */
      "sos-confirm-open-locked":
        "Send SOS now is available for 5 seconds. SOS is sent open so anyone nearby can read it.",
      "sos-confirm-closed": "Send SOS now is no longer available",
    },
  },
} as const;
