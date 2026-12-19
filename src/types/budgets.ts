/** One reading speed for all the technical prose on the Brief page. */
export const WORDS_PER_MINUTE = 230

/** Two sentences for the product and change, then one or two each for before, after and judgment, at about 16 words each. */
export const BRIEF_WORDS = 130

/** Reading ceilings in seconds. */
export const BUDGET_SECONDS = {
  /** The Brief is one scroll, including the walkthrough. Limit the whole unfolded page to seven minutes. */
  page: 420,
  /** One primer or decision as shown, with a sentence per field and one concrete case or set of options. */
  card: 45,
  /** One walkthrough heading covers a lead, a few paragraphs and the words around a table or visual. */
  section: 90,
  /** One or two sentences of fact and one ask. */
  question: 15,
  /** A section lead, card summary or option summary should orient the reader in a sentence or two. */
  lead: 10,
  /** About three sentences, or five desktop lines at twelve words per line, including in the brief. */
  paragraph: 15,
} as const

/** Two lines at a phone's 390 px, one at desktop width: the most a card or question title may take. */
export const TITLE_CHARS = 90

export const wordBudget = (seconds: number): number => Math.floor((seconds * WORDS_PER_MINUTE) / 60)

export const readingSeconds = (words: number): number => (words * 60) / WORDS_PER_MINUTE

export const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0
