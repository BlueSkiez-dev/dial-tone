import type { GalleryExtras } from "../model/gallery";
import { CheckWords } from "./CheckWords";
import { GroupKeyBar, groupKeyBarProps } from "./GroupKeyBar";
import { ModeSwitch } from "./ModeSwitch";
import { Slip } from "./Slip";

/**
 * One component alone, for the Gallery names that are not whole screens (Figma component
 * frames). Pure data in, no actions: nothing here reaches the Key_Store or the transport.
 */
export function GalleryPart({ extras }: { extras: GalleryExtras }) {
  const p = extras.part;
  if (p === null) return null;
  const view = extras.group;
  const words = view.group?.checkWords ?? [];
  switch (p.kind) {
    case "bar": {
      const props = groupKeyBarProps(view);
      // Gallery only (Figma 270:375): the Locked layout without the switch row.
      const bare =
        !p.showSwitch && props.state === "locked"
          ? {
              state: "locked" as const,
              groupName: props.groupName,
              checkWords: props.checkWords,
              showSwitch: false as const,
            }
          : props;
      return (
        <div class="gallery-part" data-part="bar">
          <GroupKeyBar {...bare} />
        </div>
      );
    }
    case "mode-switch":
      return (
        <div class="gallery-part" data-part="mode-switch">
          <ModeSwitch
            locked={view.group?.locked === true}
            disabled={view.txBusy}
            reason="busy"
          />
        </div>
      );
    case "check-words":
      return (
        <div class="gallery-part" data-part="check-words">
          <CheckWords words={words} />
        </div>
      );
    case "slip":
      return (
        <div class="gallery-part" data-part="slip">
          <Slip slip={p.slip} relay={p.relay} groupHeld={view.group !== null} />
        </div>
      );
  }
}
