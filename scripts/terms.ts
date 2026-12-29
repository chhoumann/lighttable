/* Finds terms in text while knowing only their hashes, so a list of them can be stored where nobody should read it. */
import { hash } from "node:crypto"

export interface Term {
  /** Matches only where no letter or digit touches it, for a term that ordinary words contain. */
  wholeWord: boolean
  length: number
  /** The sum of the character codes, modulo 256. Few stretches of text share it, and only those are hashed. */
  sum: number
  sha256: string
}

/** Lower case, one character for one. The long s and the Kelvin sign are the only others that are equal to an ASCII letter when case is ignored. */
const fold = (text: string) => text.replace(/[A-Z\u017f\u212a]/g, (char) => (char === "\u017f" ? "s" : char.toLowerCase()))
/** The prefix keeps the hashes out of public tables of hashed words. */
const digest = (folded: string) => hash("sha256", `lighttable check:clean ${folded}`)

/** The entry to store for an ASCII term. */
export function hashTerm(term: string, wholeWord = false): Term {
  const folded = fold(term)
  return { wholeWord, length: folded.length, sum: [...folded].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 256, sha256: digest(folded) }
}

/** Where `term` first occurs in `text`, whose folded form is `folded`, or -1. */
function find({ wholeWord, length, sum, sha256 }: Term, text: string, folded: string): number {
  let rolling = 0
  for (let end = 0; end < folded.length; end++) {
    rolling += folded.charCodeAt(end)
    if (end >= length) rolling -= folded.charCodeAt(end - length)
    const at = end - length + 1
    if (at < 0 || rolling % 256 !== sum || digest(folded.slice(at, end + 1)) !== sha256) continue
    if (!wholeWord || !(/[\p{L}\p{N}]$/iu.test(text.slice(0, at)) || /^[\p{L}\p{N}]/iu.test(text.slice(end + 1)))) return at
  }
  return -1
}

/** Which of `terms` occur in `text`, ignoring case, by their position in the list, and where each first does. */
export function findTerms(terms: readonly Term[], text: string): { term: number; at: number }[] {
  const folded = fold(text)
  return terms.map((term, position) => ({ term: position, at: find(term, text, folded) })).filter(({ at }) => at !== -1)
}

/** `text` with every term starred out. */
export function maskTerms(terms: readonly Term[], text: string): string {
  for (let [found] = findTerms(terms, text); found; [found] = findTerms(terms, text)) {
    const { length } = terms[found.term]!
    text = text.slice(0, found.at) + "*".repeat(length) + text.slice(found.at + length)
  }
  return text
}
