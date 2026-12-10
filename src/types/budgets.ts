/*
  Reading budgets. A reviewer should reach a decision in minutes, so each
  part of the reading path gets a time, converted to words at one reading
  speed. `lighttable verify` compiles this file in, so it must stay free of
  imports and runtime code beyond constants.

  The reading path is what a reviewer reads to decide: the brief, the
  verdict, every finding with its body, and the not-checked line. Deep
  views (maps, data, primers, labs) are off the path; verify prints their
  word count so bloat that moves there stays visible.

  The walkthrough is the teaching path, read once to understand the change
  rather than to decide on it. It gets room to explain, with pacing caps
  so it stays a walkthrough and not a document.
*/

/** Average silent reading speed for non-fiction in English (Brysbaert 2019 meta-analysis: 238 wpm), rounded down for technical text. */
export const WORDS_PER_MINUTE = 230

/** Seconds of reading each part may take. */
export const BUDGET_SECONDS = {
  /** What this is, before, after and the verdict: "the change in 30 seconds". */
  brief: 30,
  /** One opened finding: claim, impact, ask and reason. Longer means two findings, or detail that belongs in its proof. */
  finding: 20,
  /** Everything a reviewer reads to decide. */
  path: 300,
} as const

/** Seconds of reading the walkthrough may take. */
export const WALKTHROUGH_SECONDS = {
  /** The whole walkthrough. A complex architectural PR can take 1,200 to 2,400 words of prose plus tables, tradeoffs, and model checks; 15 minutes (3,450 words) lets it breathe while still catching filler walls. */
  total: 900,
  /** One section between two headings. Four minutes (920 words) leaves room for prose, a table or analogy, and a multi-choice model check without forcing artificial splits. A model check's reveal and choice feedback stay folded until the reader answers, so they count against the paragraph cap only. */
  section: 240,
  /** The one tradeoffs section: standalone cards a reader scans by kind and title, each with up to five short fields. Six minutes (1,380 words) holds ten cards of about 130 words, so every design choice fits in one section. */
  tradeoffs: 360,
  /** One paragraph. Thirty seconds (115 words) is about ten lines at reading width; longer reads as a wall. */
  paragraph: 30,
} as const

/** Two lines at a phone's 390 px, one at desktop width. */
export const FINDING_TITLE_CHARS = 90

export const wordBudget = (seconds: number): number => Math.floor((seconds * WORDS_PER_MINUTE) / 60)

export const readingSeconds = (words: number): number => (words * 60) / WORDS_PER_MINUTE

export const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0
