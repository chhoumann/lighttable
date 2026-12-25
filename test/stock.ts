import { attention } from "micromark-core-commonmark"

/** The parser's own emphasis resolver. Import this before src/parse.ts, which replaces it. */
export const stockEmphasis = attention.resolveAll!
