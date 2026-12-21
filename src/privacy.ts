/*
  What no text a packet ships may hold: an em dash an author typed, a
  credential, or a real person's email address. verify scans every packet
  file with these, `lighttable trace` refuses an excerpt that holds one
  before it is copied in, and `lighttable map --enrich` refuses an
  enrichment file that does.
*/

// Only the line and domain are reported. Match the last local-part character
// and @ first so the URL userinfo check runs once per @, even on long lines.
export const EMAIL = /[\w.+-]@(?<!:\/\/[^\s/@]*@)(?!\dx\.)[a-z\d][a-z\d.-]*\.[a-z]{2,}/gi
export const FICTIONAL_EMAIL = /@(?:[\w-]+\.)*(?:example|test|invalid|localhost)$|@example\.(?:com|org|net)$|@users\.noreply\.github\.com$/i
export const CREDENTIAL =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-z\d]{20,}|github_pat_[a-z\d_]{25,}|sk-(?:proj-|ant-)?[a-z\d_-]{24,}|xox[baprs]-[a-z\d-]{20,}|AKIA[A-Z\d]{16}|AIza[\w-]{35})\b|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/i
// Built from its code point and kept inside this module: an exported constant would be inlined into dist/cli.js as the character itself, which the package's own clean scan rejects.
const EM_DASH = String.fromCharCode(0x2014)

/** Where `text` first holds an em dash, or -1. */
export const emDashAt = (text: string): number => text.indexOf(EM_DASH)

/** Each line of `text` that holds an em dash, a credential or a real-looking email address, named as verify names it. */
export function textProblems(text: string): string[] {
  const problems: string[] = []
  const lineOf = (offset: number) => text.slice(0, offset).split("\n").length
  const dash = emDashAt(text)
  if (dash >= 0) problems.push(`line ${lineOf(dash)} holds an em dash; use a plain dash`)
  const credential = CREDENTIAL.exec(text)
  if (credential) problems.push(`line ${lineOf(credential.index)} looks like a credential`)
  for (const match of text.matchAll(EMAIL)) {
    if (!FICTIONAL_EMAIL.test(match[0])) problems.push(`line ${lineOf(match.index)} holds a real-looking email address (...${match[0].slice(match[0].indexOf("@"))})`)
  }
  return problems
}
