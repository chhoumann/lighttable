/*
  Text scanning that stays linear whatever it is given: positions through
  one newline index, and a leak scan whose patterns cannot backtrack across
  the input. Diagnostics name where a secret is and never what it is.
*/

export interface Position {
  line: number
  column: number
}

/** Finds the line of any offset in O(log lines), after one pass over the text. */
export function lineIndex(text: string): (offset: number) => Position {
  const starts = [0]
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1)
  return (offset) => {
    let [low, high] = [0, starts.length - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= offset) low = middle
      else high = middle - 1
    }
    return { line: low + 1, column: offset - starts[low]! + 1 }
  }
}

/*
  Each alternative starts at a fixed prefix and runs over one character
  class, so a failed match costs its own run and no other start repeats it.
  The JWT starts only where its run does: allowed anywhere inside one,
  "eyJ-eyJ-..." would rescan the run from every start.

  A token may follow an escape such as \n, whose letter would otherwise read
  as part of the word: a log holds strings within strings.
*/
const CREDENTIAL = new RegExp([
  String.raw`-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----`,
  String.raw`(?:\b|(?<=\\[nrt]))(?:gh[pousr]_[a-z\d]{20,}|github_pat_[a-z\d_]{25,}|glpat-[\w-]{20,}|[sr]k_live_[a-z\d]{16,}|sk-[a-z\d_-]{24,}|xox[baprs]-[a-z\d-]{20,}|(?:AKIA[A-Z\d]{16}|AIza[\w-]{35})(?![a-z\d]))`,
  String.raw`(?:(?<![\w-])|(?<=\\[nrt]))eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}`,
].join("|"), "gi")
/** `scheme://user:password@host`. A slash ends every run, so no character is read twice. */
const LOGIN = /:\/\/[^\s:/@"'`]*:([^\s/@"'`]+)@([a-z\d.-]+)/gi
/** A password that says where the real one goes: $PASS, {pass}, <pass>, ***. */
const PLACEHOLDER = /^(?:[$<{*]|%[sv]$)/

/** A mailbox name ends in a letter or a digit, so the sign a diff puts before a decorator is none. */
const ADDRESS = /(?<=\w)(?<!\\[nrt])(?:@|%40)([a-z\d][a-z\d.-]*)/gi
/** A domain up to its last top-level name, without what a sentence or a file name put after it. */
const DOMAIN = /^.*\.[a-z]{2,}(?![a-z\d])/i
/** `next@15.0.0-canary.abc` is a release and `shot@2x.png` a density. */
const VERSION = /^v?\d+(?:\.\d+)+|^\dx\./i
/** Names RFC 2606 and RFC 6761 set aside, the same names under any top level as fixtures write them, and GitHub's no-reply addresses. */
const FICTIONAL = /(?:^|\.)(?:example|test|invalid|localhost)$|(?:^|\.)example\.[a-z]{2,}$|^users\.noreply\.github\.com$/i
/** `getty@tty1.service` is an instance of a systemd template, not a mailbox. */
const SYSTEMD_UNIT = /\.(?:service|scope|slice|timer|socket|target|mount|path)$/i

/** `git@github.com:owner/repo` is how a clone is addressed, and belongs to nobody. */
const isRemote = (text: string, at: number) => text.slice(Math.max(0, at - 3), at) === "git" && !/[\w.+-]/.test(text[at - 4] ?? "")

/** `actions/checkout@v7.main` is a version of a repository. Without the owner and the slash, `v7.main` could be anybody's domain. */
function isAction(text: string, at: number, domain: string): boolean {
  if (!/^v\d+\./i.test(domain)) return false
  let start = at
  while (start > 0 && /[\w.-]/.test(text[start - 1]!)) start--
  return text[start - 1] === "/" && /[\w-]/.test(text[start - 2] ?? "")
}

/** `ssh://deploy@host`: the part before the @ names a login on a machine. No two walks cover the same text, since each ends at the @ before it. */
function isUserInfo(text: string, at: number): boolean {
  // Percent-encoded, an @ is part of a name and separates nothing.
  if (text[at] === "%") return false
  for (let i = at - 1; i >= 0; i--) {
    const char = text[i]!
    if (char === "/") return text[i - 1] === "/" && text[i - 2] === ":"
    if ("@?#".includes(char) || /\s/.test(char)) return false
  }
  return false
}

/** Keys are random: somewhere a long run with no dash, and a digit. A CSS class such as sk-folding-cube-wrapper has neither. */
const isKey = (token: string) => !/^sk-/i.test(token) || (/\d/.test(token) && /[a-z\d]{16}/i.test(token))
/** A login on a machine of one's own, or in a fixture, opens nothing. */
const isPublicHost = (host: string) => host.includes(".") && !FICTIONAL.test(host) && !/^127\./.test(host)

export interface Leak extends Position {
  message: string
}

/** Every credential and private address in `text`, up to a few of each. `binary` looks for credentials alone: random bytes spell an address now and then. */
export function findLeaks(text: string, { binary = false } = {}): Leak[] {
  const found: { offset: number; message: string }[] = []
  const first = (matches: Iterable<RegExpMatchArray>, message: (match: RegExpMatchArray) => string | undefined) => {
    let count = 0
    for (const match of matches) {
      const text = message(match)
      if (text && found.push({ offset: match.index!, message: text }) && ++count === 3) return
    }
  }
  first(text.matchAll(CREDENTIAL), ([token]) => (isKey(token) ? "this looks like a credential" : undefined))
  first(text.matchAll(LOGIN), ([, password, host]) => (isPublicHost(host!) && !PLACEHOLDER.test(password!) ? "this address holds a password" : undefined))
  if (!binary) first(text.matchAll(ADDRESS), ({ 1: name, index }) => {
    const domain = DOMAIN.exec(name!)?.[0]
    if (!domain || VERSION.test(domain) || FICTIONAL.test(domain) || SYSTEMD_UNIT.test(domain) || isAction(text, index!, domain) || isRemote(text, index!) || isUserInfo(text, index!)) return undefined
    return `this looks like a private email address (...@${domain})`
  })
  if (!found.length) return []
  const position = lineIndex(text)
  return found.map(({ offset, message }) => ({ ...position(offset), message }))
}

// Colors and cursor moves a terminal would have consumed.
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
export const plainText = (text: string) => (text.includes("\x1b") ? text.replace(ANSI, "") : text)

/** Decodes %20 and the like. Text with a stray % is already what it says. */
export function decodeText(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
