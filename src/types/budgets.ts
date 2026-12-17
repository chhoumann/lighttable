/*
  Reading budgets. A reviewer should reach a judgment in minutes, so each
  part of the reading path gets a time, converted to words at one reading
  speed. `lighttable verify` compiles this file in, so it must stay free of
  imports and runtime code beyond constants.

  The reading path is what a reviewer reads to judge: the change brief and
  what was not checked, the concept primers, the decisions and the open
  questions, as they show before anything is unfolded. Deep views (maps,
  data, screens) are off the path; verify prints their word count so bloat
  that moves there stays visible.

  The walkthrough is the teaching path, read once to understand the change
  rather than to judge it. It gets room to explain, with pacing caps so it
  stays a walkthrough and not a document.
*/

/** Average silent reading speed for non-fiction in English (Brysbaert 2019 meta-analysis: 238 wpm), rounded down for technical text. */
export const WORDS_PER_MINUTE = 230

/**
 * The change brief's touches, before, after and judgment together. Seven plain sentences at the typical 15 to 16 words
 * of an English sentence: one for what it touches, two each for before and after, and two for the call. That reads in
 * under 30 seconds and scans in 15 to 20 without forcing clipped, telegraphic prose.
 */
export const BRIEF_WORDS = 110

/** Seconds of reading each part may take. */
export const BUDGET_SECONDS = {
  /** One primer or decision card as it shows: a handful of fields of one or two sentences each, scanned rather than studied. */
  card: 60,
  /** One open question: what is true and what the reader is asked. Longer means two questions, or detail that belongs in its proof. */
  question: 20,
  /** Everything a reviewer reads to judge. */
  path: 300,
} as const

/** Seconds of reading the walkthrough may take. */
export const WALKTHROUGH_SECONDS = {
  /** The whole walkthrough. A complex architectural PR can take 1,200 to 2,400 words of prose plus tables and model checks; 15 minutes (3,450 words) lets it breathe while still catching filler walls. */
  total: 900,
  /** One section between two headings. Four minutes (920 words) leaves room for prose, a table and a multi-choice model check without forcing artificial splits. A model check's reveal and choice feedback stay folded until the reader answers, so they count against the paragraph cap only. */
  section: 240,
  /** One paragraph, anywhere in the reading flow. Thirty seconds (115 words) is about ten lines at reading width; longer reads as a wall. */
  paragraph: 30,
} as const

/** Two lines at a phone's 390 px, one at desktop width: the most a card or question title may take. */
export const TITLE_CHARS = 90

export const wordBudget = (seconds: number): number => Math.floor((seconds * WORDS_PER_MINUTE) / 60)

export const readingSeconds = (words: number): number => (words * 60) / WORDS_PER_MINUTE

export const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0
