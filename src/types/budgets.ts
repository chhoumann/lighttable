/*
  Reading budgets. A reviewer should reach a judgment in one sitting, so each
  part of the reading path gets a time, converted to words at one reading
  speed. `lighttable verify` compiles this file in, so it must stay free of
  imports and runtime code beyond constants.

  The reading path is what a reviewer reads to judge: the change brief, its
  example and what was not checked, the concept primers, the decisions and
  the open questions, as they show before anything is unfolded. Deep views
  (maps, data, screens) are off the path; verify prints their word count so
  bloat that moves there stays visible.

  The walkthrough is the teaching path, read once to understand the change
  rather than to judge it. It gets room to explain, with pacing caps so it
  stays a walkthrough and not a document.

  The caps guard against walls of text, not against whole sentences: each
  one leaves room for plain, complete prose, so no part has to be written as
  clipped fragments to fit.
*/

/** Average silent reading speed for non-fiction in English (Brysbaert 2019 meta-analysis: 238 wpm), rounded down for technical text. */
export const WORDS_PER_MINUTE = 230

/**
 * The change brief's touches, before, after and judgment together, a little over a minute of reading. A reader with
 * no context needs whole sentences: two for what the product does and which part this touches, four or five each for
 * what was broken and what changed, and two or three for the call. That is about 16 sentences at the typical 15 to 16
 * words of an English sentence.
 */
export const BRIEF_WORDS = 260

/** Seconds of reading each part may take. */
export const BUDGET_SECONDS = {
  /**
   * One primer or decision card as it shows, a minute and a half (345 words). A primer holds a one-sentence summary,
   * a paragraph of explanation, a short scenario of three or four steps and why it matters here; a decision holds the
   * situation, the choice, what it could have done instead, why, its impact and its options. Each field in a sentence
   * or three of plain prose fits; a second paragraph of explanation means the detail belongs in the walkthrough.
   */
  card: 90,
  /** One open question: what is true and what the reader is asked. Longer means two questions, or detail that belongs in its proof. */
  question: 20,
} as const

/**
 * Everything a reviewer reads to judge, about twelve minutes of reading: the brief and its example (about 400 words)
 * and up to seven primer and decision cards near their cap (7 x 345 = 2,415 words). A change that needs more concepts
 * and calls than that before a judgment is two changes, or its detail belongs in the walkthrough.
 */
export const READING_PATH_WORDS = 2800

/** Seconds of reading the walkthrough may take. */
export const WALKTHROUGH_SECONDS = {
  /** The whole walkthrough. A complex architectural PR can take 1,200 to 2,400 words of prose plus tables and model checks; 15 minutes (3,450 words) lets it breathe while still catching filler walls. */
  total: 900,
  /** One section between two headings. Four minutes (920 words) leaves room for prose, a table and a multi-choice model check without forcing artificial splits. A model check's reveal and choice feedback stay folded until the reader answers, so they count against the paragraph cap only. */
  section: 240,
  /**
   * One paragraph, anywhere in the reading flow. Forty seconds (153 words) is about thirteen lines of the 760 px
   * reading column at twelve words a line, room for a full explanation in five to eight sentences; longer reads as a
   * wall.
   */
  paragraph: 40,
} as const

/** Two lines at a phone's 390 px, one at desktop width: the most a card or question title may take. */
export const TITLE_CHARS = 90

export const wordBudget = (seconds: number): number => Math.floor((seconds * WORDS_PER_MINUTE) / 60)

export const readingSeconds = (words: number): number => (words * 60) / WORDS_PER_MINUTE

export const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0
