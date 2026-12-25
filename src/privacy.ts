// Only the line and domain are reported. Match the last local-part character
// and @ first so the URL userinfo check runs once per @, even on long lines.
const EMAIL = /[\w.+-]@(?<!:\/\/[^\s/@]*@)(?!\dx\.)[a-z\d][a-z\d.-]*\.[a-z]{2,}/gi
const FICTIONAL_EMAIL = /@(?:[\w-]+\.)*(?:example|test|invalid|localhost)$|@example\.(?:com|org|net)$|@users\.noreply\.github\.com$/i
const CREDENTIAL =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-z\d]{20,}|github_pat_[a-z\d_]{25,}|sk-(?:proj-|ant-)?[a-z\d_-]{24,}|xox[baprs]-[a-z\d-]{20,}|AKIA[A-Z\d]{16}|AIza[\w-]{35})\b|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/i

export function textProblems(text: string, { allowEmails = false } = {}): string[] {
  const problems: string[] = []
  const lineOf = (offset: number) => text.slice(0, offset).split("\n").length
  const credential = CREDENTIAL.exec(text)
  if (credential) problems.push(`line ${lineOf(credential.index)} looks like a credential`)
  if (allowEmails) return problems
  for (const match of text.matchAll(EMAIL)) {
    if (!FICTIONAL_EMAIL.test(match[0])) problems.push(`line ${lineOf(match.index)} holds a real-looking email address (...${match[0].slice(match[0].indexOf("@"))})`)
  }
  return problems
}
