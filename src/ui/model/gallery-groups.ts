import { type GroupView, INITIAL_GROUP_VIEW } from "./group-model";

/** Group fixtures of the Gallery. The check words are four entries of the Word_List. */
export const GROUP_NAME = "Shelter B";
export const WORDS = ["abandon", "ability", "able", "about"] as const;

/** The Key_Store load has finished with no group. */
export const NO_GROUP: GroupView = { ...INITIAL_GROUP_VIEW, load: "done" };

export function inGroup(locked: boolean): GroupView {
  return {
    ...NO_GROUP,
    group: { name: GROUP_NAME, checkWords: WORDS, locked, persisted: true },
  };
}

export const OFFER_VIEW: GroupView = {
  ...NO_GROUP,
  offer: {
    name: GROUP_NAME,
    checkWords: WORDS,
    ignoredNote: false,
    replacing: null,
  },
};
