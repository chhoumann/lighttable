import assert from "node:assert/strict"
import { test } from "node:test"
import { findTerms, hashTerm, maskTerms, type Term } from "../scripts/terms.ts"

const phrase = hashTerm("Blue Walrus #7")
const word = hashTerm("Skink", true)
const find = (term: Term, text: string) => findTerms([term], text)[0]?.at

test("a hashed term is found in any case, anywhere in a line, and near misses are not", () => {
  for (const [text, at] of [["Blue Walrus #7", 0], ["a BLUE WALRUS #7", 2], ["xblue walrus #78", 1], ["Blue Walru\u017f #7", 0], ["\u0130 \u{1f41f} blue walrus #7", 5]] as const) assert.equal(find(phrase, text), at, text)
  // The last one has the same letters, so only its hash tells it apart.
  for (const text of ["", "blue walrus #", "blue  walrus #7", "blue-walrus #7", "bleu walrus #7"]) assert.equal(find(phrase, text), undefined, text)
})

test("a whole-word term needs a place where no letter or digit touches it", () => {
  for (const [text, at] of [["skink", 0], ["a_SKINK-b", 2], ["s\u212aIN\u212a", 0], ["skinks_skink", 7], ["askink, skink.", 8]] as const) assert.equal(find(word, text), at, text)
  for (const text of ["skinks", "askink", "skink7", "\u00e9skink", "skink\u{1d400}", "\u{1d400}skink"]) assert.equal(find(word, text), undefined, text)
})

test("a path is printed without the terms in it", () => {
  assert.equal(maskTerms([phrase, word], "docs/Blue Walrus #7/blue walrus #7/skink.md"), `docs/${"*".repeat(14)}/${"*".repeat(14)}/*****.md`)
})
