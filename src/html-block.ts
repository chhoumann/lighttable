import { attention, labelEnd, labelStartImage, labelStartLink } from "micromark-core-commonmark"
import { resolveAll } from "micromark-util-resolve-all"
import type { Code, Construct, Effects, Event, Extension, State, Token, TokenizeContext } from "micromark-util-types"

/*
  Two Markdown constructs for the tokenizer itself, so nothing rewrites the
  source first and every position stays true:

  - <Html>...</Html> on its own lines holds HTML as it is. No brace, quote
    or tag inside needs JSX escaping.
  - <!-- comments --> work in MDX as they do in Markdown.

  The tokenizer decides where a block may start, so <Html> inside a code
  fence or a code span is still code.
*/

declare module "micromark-util-types" {
  interface TokenTypeMap {
    ltHtml: "ltHtml"
    ltChunk: "ltChunk"
    ltComment: "ltComment"
  }
}

const OPEN = "<Html"
const CLOSE = "</Html>"

const isEol = (code: Code) => code !== null && code < -2
const isSpace = (code: Code) => code === -2 || code === -1 || code === 32

/** Moves over a line ending when the next line belongs to the same container, e.g. the same list item. */
const nextLine: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    return (code) => {
      if (!isEol(code)) return nok(code)
      effects.enter("lineEnding")
      effects.consume(code)
      effects.exit("lineEnding")
      return (after) => (this.parser.lazy[this.now().line] ? nok(after) : ok(after))
    }
  },
}

/** Consumes everything to `end`, line by line, as chunk tokens. The first code is already inside a chunk. */
function until(effects: Effects, end: string, done: State, unclosed: () => never): State {
  let matched = 0
  const inside: State = (code) => {
    if (code === null) return unclosed()
    if (isEol(code)) {
      effects.exit("ltChunk")
      return line(code)
    }
    matched = code === end.charCodeAt(matched) ? matched + 1 : code === end.charCodeAt(0) ? Math.max(1, restart(end, matched, code)) : 0
    effects.consume(code)
    if (matched < end.length) return inside
    effects.exit("ltChunk")
    return done
  }
  const line: State = (code) => (code === null ? unclosed() : effects.attempt(nextLine, begin, unclosed)(code))
  // A blank line has no chunk; the lines before and after it say it was there.
  const begin: State = (code) => {
    if (code === null) return unclosed()
    if (isEol(code)) return line(code)
    matched = 0
    effects.enter("ltChunk")
    return inside(code)
  }
  return inside
}

/** How much of `end` still matches after a mismatch: `--->` ends a comment although `--` was followed by `-`. */
const restart = (end: string, matched: number, code: number) => (end.startsWith("--") && matched === 2 && code === 45 ? 2 : 1)

/** A mistake in the document's own syntax, at a 1-based line and column. */
export class SyntaxProblem extends Error {
  readonly line: number
  readonly column: number
  constructor(message: string, { line, column }: { line: number; column: number }) {
    super(message)
    this.line = line
    this.column = column
  }
}

function fail(reason: string, context: TokenizeContext, start = context.now()): never {
  throw new SyntaxProblem(reason, start)
}

const literal = (effects: Effects, text: string, then: State, nok: State): State => {
  let at = 0
  const next: State = (code) => {
    if (code !== text.charCodeAt(at)) return nok(code)
    effects.consume(code)
    return ++at === text.length ? then : next
  }
  return next
}

/** After a block's end only spaces may follow on the line. */
const lineEnd = (effects: Effects, ok: State, other: State): State => {
  const spaces: State = (code) => {
    if (isSpace(code)) {
      effects.consume(code)
      return spaces
    }
    effects.exit("whitespace")
    return code === null || isEol(code) ? ok(code) : other(code)
  }
  return (code) => {
    if (!isSpace(code)) return code === null || isEol(code) ? ok(code) : other(code)
    effects.enter("whitespace")
    return spaces(code)
  }
}

const htmlBlock: Construct = {
  name: "ltHtml",
  concrete: true,
  tokenize(effects, ok, nok) {
    const context = this
    const start = context.now()
    let quote: Code = null
    const unclosed = () => fail(`<Html> is never closed; end it with ${CLOSE} on a line of its own or after its content`, context, start)
    const attributes: State = (code) => {
      if (code === null) return unclosed()
      if (quote !== null) {
        if (code === quote) quote = null
      } else if (code === 34 || code === 39) quote = code
      // An attribute written as an expression, or <Html ... />, is the JSX form of the component.
      else if (code === 123 || code === 47) return nok(code)
      else if (code === 62) {
        effects.consume(code)
        return until(effects, CLOSE, after, unclosed)
      }
      if (isEol(code)) {
        effects.exit("ltChunk")
        return effects.attempt(nextLine, resume, unclosed)(code)
      }
      effects.consume(code)
      return attributes
    }
    const resume: State = (code) => {
      if (code === null || isEol(code)) return unclosed()
      effects.enter("ltChunk")
      return attributes(code)
    }
    const after: State = (code) => {
      effects.exit("ltHtml")
      return lineEnd(effects, ok, () => fail(`Text after ${CLOSE} belongs on a line of its own`, context))(code)
    }
    const name: State = (code) => {
      if (code !== 62 && !isSpace(code) && !isEol(code)) return nok(code)
      return context.interrupt ? ok(code) : attributes(code)
    }
    return (code) => {
      effects.enter("ltHtml")
      effects.enter("ltChunk")
      return literal(effects, OPEN, name, nok)(code)
    }
  },
}

const comment = (flow: boolean): Construct => ({
  name: "ltComment",
  concrete: flow,
  tokenize(effects, ok, nok) {
    const context = this
    const start = context.now()
    const unclosed = () => fail("This comment is never closed; end it with -->", context, start)
    const done: State = (code) => {
      effects.exit("ltComment")
      return flow ? lineEnd(effects, ok, nok)(code) : ok(code)
    }
    const body: State = (code) => (flow && context.interrupt ? ok(code) : until(effects, "-->", done, unclosed)(code))
    return (code) => {
      effects.enter("ltComment")
      effects.enter("ltChunk")
      return literal(effects, "<!--", body, nok)(code)
    }
  },
})

/** Fails for `<!`, which the JSX tokenizer would stop the whole document over, and so leaves a comment to the text around it. */
const notComment: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    return (code) => {
      effects.enter("ltChunk")
      effects.consume(code)
      return (next) => {
        effects.exit("ltChunk")
        return next === 33 ? nok(next) : ok(next)
      }
    }
  },
}

type Labels = TokenizeContext & { _labelStarts?: Token[] }

/** A `]` with no `[` waiting is text. GitHub's footnotes would look for one back through the whole paragraph, for every such bracket. */
const strayBracket: Construct = {
  name: "ltStrayBracket",
  tokenize(effects, ok, nok) {
    // The parser's own list of brackets still open. It drops those that turned out to open nothing the same way.
    const waiting = (this as Labels)._labelStarts ?? []
    while (waiting.at(-1)?._balanced) waiting.pop()
    return (code) => {
      if (waiting.length) return nok(code)
      effects.enter("data")
      effects.consume(code)
      effects.exit("data")
      return ok
    }
  },
}

/** CommonMark caps the name of a definition at 999 characters, and GitHub that of a footnote. */
const LONGEST_LABEL = 999
/** The end of a link or image, as the parser reads it, but for two costs that grow with the square of the paragraph. */
const labelEnding: Construct = {
  ...labelEnd,
  name: "ltLabelEnd",
  tokenize(effects, ok, nok) {
    // It looks up the text since the bracket among the definitions, at every bracket. Text too long to be a name is not read.
    const sliceSerialize: TokenizeContext["sliceSerialize"] = (token, expand) => (token.end.offset - token.start.offset > LONGEST_LABEL ? "" : this.sliceSerialize(token, expand))
    return labelEnd.tokenize.call(Object.create(this, { sliceSerialize: { value: sliceSerialize } }), effects, ok, nok)
  },
  resolveTo(events, context) {
    const resolved = labelEnd.resolveTo!(events, context)
    // Each image goes over everything inside it once more, so images within images stop where other nesting does.
    const image = resolved.at(-1)![1] as Token & { depth?: number }
    image.depth = 1
    for (let i = resolved.length - 2; resolved[i]![1] !== image; i--) image.depth = Math.max(image.depth, ((resolved[i]![1] as typeof image).depth ?? 0) + 1)
    if (image.depth > DEEPEST) throw new SyntaxProblem("this nests too deeply to render", image.start)
    return resolved
  },
}

/** GitHub's `![^note]` is an exclamation mark and a footnote. It looks back through the paragraph for the bracket at every `]`; the parser's list says whether it is one. */
function boundFootnotes(extension: Extension) {
  for (const construct of [extension.text?.[93]].flat()) {
    if (construct?.name !== "gfmPotentialFootnoteCall") continue
    const { tokenize } = construct
    construct.tokenize = function (effects, ok, nok) {
      const bracket = (this as Labels)._labelStarts?.at(-1)
      const since = bracket && { start: bracket.end, end: this.now() }
      const isNote = bracket?.type === "labelImage" && since!.end.offset - since!.start.offset <= LONGEST_LABEL + 1 && this.sliceSerialize(since!).startsWith("^")
      return isNote ? tokenize.call(this, effects, ok, nok) : nok
    }
  }
}

/** Joins neighboring text events in one pass. The parser does it too, but by removing each run from the middle of the list, which thousands of unmatched brackets make quadratic. */
function joinText(events: Event[]): Event[] {
  let kept = 0
  for (let i = 0; i < events.length; i++) {
    const before = events[kept - 1]
    if (before && before[0] === "exit" && before[1].type === "data" && events[i]![1].type === "data" && events[i]![2] === before[2]) {
      before[1].end = events[++i]![1].end
      continue
    }
    events[kept++] = events[i]!
  }
  events.length = kept
  return events
}

/**
 * GitHub's strikethrough looks for an opener back through the whole paragraph, for every `~` that could close. This works
 * out first which ones have none, keeping the openers of each length in a stack, and leaves only the rest to look.
 */
function pairStrikethrough(extension: Extension) {
  for (const construct of [extension.text?.[126]].flat()) {
    if (construct?.name !== "strikethrough") continue
    const { resolveAll } = construct
    construct.resolveAll = (events, context) => {
      const openers: number[] = []
      const waiting = [0, 0, 0]
      for (const [direction, token] of events) {
        if ((token.type as string) !== "strikethroughSequenceTemporary") continue
        const size = length(token)
        if (direction === "exit") {
          if (!token._open) continue
          openers.push(size)
          waiting[size]!++
        } else if (token._close && waiting[size]) {
          // Pairing takes everything after the opener with it, and this one can open nothing any more.
          for (let opener = 0; opener !== size;) waiting[opener = openers.pop()!]!--
          token._open = false
        } else token._close = false
      }
      return resolveAll!(events, context)
    }
  }
}

const BARE_LINKS = new Set(["wwwAutolink", "protocolAutolink", "emailAutolink"])

/**
 * Takes GitHub's bare-link tokenizers out. They rescan from each "www.", and they are tried at every letter, which breaks
 * each word into single-letter events for every later step to carry. Bare links are found in the finished tree instead.
 */
function withoutBareLinks(extension: Extension) {
  for (const [code, value] of Object.entries(extension.text ?? {})) {
    const rest = [value].flat().filter((construct) => !BARE_LINKS.has(construct?.name ?? ""))
    if (rest.length) extension.text![Number(code)] = rest as Construct[]
    else delete extension.text![Number(code)]
  }
}

/** Takes the slow parts out of GitHub's extension, in place. */
export function tameGfm(extension: Extension) {
  withoutBareLinks(extension)
  pairStrikethrough(extension)
  boundFootnotes(extension)
}

const joining = (construct: Construct): Construct => ({ ...construct, name: `lt-${construct.name}`, add: "after", resolveAll: (events, context) => joinText(construct.resolveAll!(events, context)) })

/** Between 800 and 1,600 nested quotes the compiler runs out of call stack, so no page can nest this deep, and finding that out late costs the square of the depth. */
const DEEPEST = 1000

/** Counts the quotes and list items one line opens, and stops at a depth no page can have. Always leaves the opening to the real tokenizers. */
function nesting(): Construct {
  let line = 0
  let column = 0
  let depth = 0
  return {
    name: "ltNesting",
    tokenize(_effects, _ok, nok) {
      const now = this.now()
      if (now.line !== line) [line, column, depth] = [now.line, 0, 0]
      // The parser tries each opening twice, first to look and then to take it.
      if (now.column > column) [column, depth] = [now.column, depth + 1]
      if (depth > DEEPEST) fail("this nests too deeply to render", this)
      return nok
    },
  }
}

const length = ({ start, end }: Token) => end.offset - start.offset
const span = (type: string, start: Token["start"], end: Token["end"]) => ({ type, start: { ...start }, end: { ...end } }) as Token
const moved = (point: Token["start"], by: number) => ({ ...point, column: point.column + by, offset: point.offset + by, _bufferIndex: point._bufferIndex + by })

/**
 * Pairs `*` and `_` runs as the parser's own resolver does, without its two quadratic steps. It keeps the runs that can
 * still open in a stack, and remembers how far back a kind of closer has already searched in vain, as CommonMark's
 * reference parser does; and it builds a new list where the original cuts each pair out of the middle of the old one.
 */
function pairEmphasis(events: Event[], context: TokenizeContext): Event[] {
  const out: Event[] = []
  const openers: { at: number; token: Token; marker: number; depth: number }[] = []
  const searched = new Map<string, number>()
  let nested = 0
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!
    const token = event[1]
    out.push(event)
    if (token.type !== "attentionSequence") continue
    if (event[0] === "exit") {
      if (token._open) {
        openers.push({ at: out.length - 1, token, marker: context.sliceSerialize({ start: token.start, end: moved(token.start, 1) }).charCodeAt(0), depth: nested })
        nested = 0
      }
      continue
    }
    if (!token._close) continue
    const marker = context.sliceSerialize({ start: token.start, end: moved(token.start, 1) }).charCodeAt(0)
    while (length(token)) {
      const kind = `${marker} ${token._open} ${length(token) % 3}`
      let k = openers.length - 1
      for (; k >= 0 && openers[k]!.token.start.offset >= (searched.get(kind) ?? 0); k--) {
        const { token: opener, marker: opens } = openers[k]!
        // A run that can both open and close pairs only when the two lengths do not add up to a multiple of three.
        if (opens === marker && !((opener._close || token._open) && length(token) % 3 && !((length(opener) + length(token)) % 3))) break
      }
      const found = openers[k]
      if (!found || found.token.start.offset < (searched.get(kind) ?? 0)) {
        searched.set(kind, token.start.offset)
        break
      }
      const opener = found.token
      const use = length(opener) > 1 && length(token) > 1 ? 2 : 1
      const [name, inner] = use > 1 ? ["strong", "strongText"] : ["emphasis", "emphasisText"]
      const opening = span(`${name}Sequence`, moved(opener.end, -use), opener.end)
      const closing = span(`${name}Sequence`, token.start, moved(token.start, use))
      const text = span(inner, opener.end, token.start)
      const group = span(name, opening.start, closing.end)
      const depth = Math.max(nested, ...openers.slice(k + 1).map((item) => item.depth)) + 1
      if (depth > DEEPEST) throw new SyntaxProblem("this nests too deeply to render", group.start)
      const between = out.slice(found.at + 1, -1)
      opener.end = { ...opening.start }
      token.start = { ...closing.end }
      out.length = found.at - 1
      openers.length = k
      if (length(opener)) {
        out.push(["enter", opener, context], ["exit", opener, context])
        openers.push(found)
        // It is shorter now, so a closer that passed it over may fit.
        for (const [key, offset] of searched) searched.set(key, Math.min(offset, opener.start.offset))
      } else nested = Math.max(nested, found.depth)
      out.push(["enter", group, context], ["enter", opening, context], ["exit", opening, context], ["enter", text, context])
      for (const item of resolveAll(context.parser.constructs.insideSpan.null as Construct[], between, context)) out.push(item)
      out.push(["exit", text, context], ["enter", closing, context], ["exit", closing, context], ["exit", group, context])
      nested = Math.max(nested, depth)
      if (length(token)) out.push(["enter", token, context])
      // Used up, and the event that would end it with it.
      else i++
    }
  }
  // The parser holds on to the list it passed in, so the result goes back into it.
  events.length = 0
  for (const event of out) {
    if (event[1].type === "attentionSequence") event[1].type = "data"
    events.push(event)
  }
  return events
}
attention.resolveAll = pairEmphasis

/** Added after the MDX extensions. `jsx` is theirs, whose block construct is guarded against comments. */
export function htmlSyntax(jsx: Extension | undefined): Extension {
  const flow = jsx?.flow?.[60]
  for (const construct of Array.isArray(flow) ? flow : flow ? [flow] : []) {
    if (construct.name !== "mdxJsxFlowTag") continue
    const { tokenize } = construct
    construct.tokenize = function (effects, ok, nok) {
      return effects.check(notComment, tokenize.call(this, effects, ok, nok), nok)
    }
  }
  const guard = nesting()
  return {
    document: Object.fromEntries([...">*+-0123456789"].map((char) => [char.charCodeAt(0), guard])),
    flow: { 60: jsx ? [htmlBlock, comment(true)] : [htmlBlock] },
    text: { 33: joining(labelStartImage), 91: joining(labelStartLink), 93: [strayBracket, labelEnding], ...(jsx && { 60: comment(false) }) },
    disable: { null: [labelStartImage.name!, labelStartLink.name!, labelEnd.name!] },
  }
}
