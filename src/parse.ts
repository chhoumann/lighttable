import { createProcessor, type ProcessorOptions } from "@mdx-js/mdx"
import remarkGfm from "remark-gfm"
import { htmlSyntax, SyntaxProblem, tameGfm } from "./html-block.ts"
import type { Heading } from "./model.ts"
import type { Position } from "./text.ts"

/*
  Reads a document once. The Markdown and MDX tokenizers build one tree, one
  walk over it collects every fact the build needs, and the same tree is
  then compiled. Nothing searches the source text, so an lt: reference in a
  code sample, a comment or escaped prose is what it looks like: text.
*/

interface Reference extends Position {
  ref: string
  /** The component that draws it, or "link". */
  by: string
  /** The one file of a diff a <Diff> shows. */
  file?: string
}

/** What a page shows in place of a file the document names. */
export interface Asset {
  url: string
  width?: number
  height?: number
}

interface Problem extends Position {
  message: string
}

export interface ParsedDocument {
  title?: string
  toc: Heading[]
  references: Reference[]
  /** Path-like words of the prose and code, for telling which changed files the document mentions. */
  mentions: Set<string>
  problems: Problem[]
  /** Whether the document imports modules of its own, which a bundler then has to resolve. */
  imports: boolean
  /** An ES module when the document has imports; else a function body that takes the JSX runtime and returns the exports. */
  code: string
}

/** Components a document uses without an import. Those with a capture take it as `capture`. */
const DRAWS = new Set(["Waterfall", "Chart", "Diff", "Code", "UndiscussedFiles", "SystemMap"])
/** Drawn from what the document says, with evidence in `ref` and `refs`. */
const ATLAS = new Set(["OnePageModel", "TrustMatrix", "SequenceDiagram", "StateMachine", "SchemaView", "ConceptCallout"])
const COMPONENTS: ReadonlySet<string> = new Set([...DRAWS, ...ATLAS, "Cite", "HtmlFrame", "Html", "Callout", "StatusBadge"])

// An mdast or estree node, read structurally: the walk only follows children and named fields.
type Node = { type: string; [key: string]: any }

interface Element {
  name: string
  at: Position
  attribute(name: string): string | undefined
  add(name: string, value: string): void
}

/** The text of an attribute that is written out. A computed one is checked when the page renders. */
function literal(value: any): string | undefined {
  if (typeof value === "string") return value
  const expression = value?.type === "Literal" || value?.type === "TemplateLiteral" ? value : value?.type === "JSXExpressionContainer" ? value.expression : value?.data?.estree?.body?.[0]?.expression
  if (expression?.type === "TemplateLiteral" && expression.quasis.length === 1) return expression.quasis[0].value.cooked
  return typeof expression?.value === "string" ? expression.value : undefined
}

/** The texts written out in an attribute or a property that takes one or a list, each with the node that holds it. */
function listed(value: any): { text: string; node: Node }[] {
  const expression = value?.type === "JSXExpressionContainer" ? value.expression : (value?.data?.estree?.body?.[0]?.expression ?? value)
  return (expression?.type === "ArrayExpression" ? expression.elements : [expression]).flatMap((node: any) => {
    const text = literal(node)
    return text === undefined ? [] : [{ text, node }]
  })
}

const positionOf = (node: Node): Position => (node.position ? { line: node.position.start.line, column: node.position.start.column } : node.loc ? { line: node.loc.start.line, column: node.loc.start.column + 1 } : { line: 1, column: 1 })

/** Turns <a href="lt:..."> into the claim it means, so HTML pasted into a document cites like Markdown. */
function asCite(node: Node) {
  const inner = node.type === "JSXElement"
  const tag = inner ? node.openingElement : node
  for (const item of tag.attributes) if ((inner ? item.name?.name : item.name) === "href") inner ? (item.name.name = "ref") : (item.name = "ref")
  if (!inner) return void (node.name = "Cite")
  tag.name.name = "Cite"
  if (node.closingElement) node.closingElement.name.name = "Cite"
}

/**
 * Hands an <a> or <img> whose address is computed to a component of ours, which reads it when the page renders: an lt:
 * address there is checked like any other claim. The names are not ones a document would pick.
 */
function deferAddress(node: Node, at: Position) {
  const inner = node.type === "JSXElement"
  const tag = inner ? node.openingElement : node
  const element = elementOf(tag)!
  const address = { a: "href", img: "src" }[element.name]
  if (!address || element.attribute(address) !== undefined) return
  if (!tag.attributes.some((item: any) => (inner ? item.name?.name : item.name) === address || /SpreadAttribute|ExpressionAttribute$/.test(item.type))) return
  const name = element.name === "a" ? "LtAnchor" : "LtImage"
  element.add("at", `${at.line}:${at.column}`)
  if (!inner) return void (node.name = name)
  tag.name.name = name
  if (node.closingElement) node.closingElement.name.name = name
}

/** A JSX element in the document's flow or inside an expression, behind one face. */
function elementOf(node: Node): Element | undefined {
  const inner = node.type === "JSXOpeningElement"
  if (!inner && node.type !== "mdxJsxFlowElement" && node.type !== "mdxJsxTextElement") return undefined
  let name = node.name
  if (inner) {
    for (name = node.name; name.type === "JSXMemberExpression";) name = name.object
    name = name.name
  }
  const nameOf = (item: any): string | undefined => (inner ? item.name?.name : item.name)
  return {
    name: String(name ?? "").split(".")[0]!,
    at: positionOf(node),
    attribute: (wanted) => literal(node.attributes.find((item: any) => nameOf(item) === wanted)?.value),
    add: (key, value) => void node.attributes.push(inner ? { type: "JSXAttribute", name: { type: "JSXIdentifier", name: key }, value: { type: "Literal", value } } : { type: "mdxJsxAttribute", name: key, value }),
  }
}

const isImage = (node: Node) => node.type === "image" || node.type === "imageReference"

/** The images of a paragraph that holds nothing else, each on a line of its own. */
function imagesAlone(node: Node): Node[] | undefined {
  if (node.type !== "paragraph" || !node.children.some(isImage)) return undefined
  const between = (child: Node) => child.type === "break" || (child.type === "text" && /^\s*\n\s*$/.test(child.value))
  return node.children.every((child: Node, i: number) => (i % 2 ? between(child) : isImage(child))) ? node.children.filter(isImage) : undefined
}

const textOf = (node: Node): string => (typeof node.value === "string" && !node.type.startsWith("mdx") ? node.value : node.children ? (node.children as Node[]).map(textOf).join("") : "")

function slugger() {
  const used = new Set<string>()
  const next = new Map<string, number>()
  return (text: string) => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "section"
    let slug = base
    // Skips a number another heading already spelled out, such as "Again" twice beside "Again 2".
    for (let count = next.get(base) ?? 2; used.has(slug); count++) {
      slug = `${base}-${count}`
      next.set(base, count + 1)
    }
    used.add(slug)
    return slug
  }
}

/** `key="value"` and `key='value'` pairs, from a fence's info string or an opening tag. */
function pairs(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(/(?<![\w-])([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)].map(([, key, double, single]) => [key!, double ?? single ?? ""]))
}

/** Where the opening tag of a raw block ends: the first > outside quotes. */
function tagEnd(raw: string): number {
  let quote = ""
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i]!
    if (quote) quote = char === quote ? "" : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === ">") return i
  }
  return raw.length
}

/** CSS written the JSX way, <style>{`...`}</style>, as the CSS it means. */
function plainStyles(html: string): string {
  let out = ""
  let at = 0
  for (;;) {
    const open = html.indexOf("<style", at)
    const start = open === -1 ? -1 : html.indexOf(">", open)
    const end = start === -1 ? -1 : html.indexOf("</style>", start)
    if (end === -1) return out + html.slice(at)
    const css = html.slice(start + 1, end)
    const inner = css.trim()
    out += html.slice(at, start + 1) + (inner.startsWith("{`") && inner.endsWith("`}") ? inner.slice(2, -2) : css)
    at = end
  }
}

const frame = (html: string, { title, caption }: Record<string, string>, position: unknown): Node => ({
  type: "mdxJsxFlowElement",
  name: "HtmlFrame",
  attributes: Object.entries({ html: plainStyles(html), title, caption }).filter(([, value]) => value !== undefined).map(([name, value]) => ({ type: "mdxJsxAttribute", name, value })),
  children: [],
  position,
})

/** An HTML style string as the object React takes, so HTML pasted into MDX renders as it reads. */
function styleObject(css: string): Node {
  const properties: Node[] = []
  let start = 0
  let depth = 0
  for (let i = 0; i <= css.length; i++) {
    if (css[i] === "(") depth++
    else if (css[i] === ")") depth--
    else if (i === css.length || (css[i] === ";" && depth <= 0)) {
      const colon = css.indexOf(":", start)
      if (colon !== -1 && colon < i) {
        const name = css.slice(start, colon).trim()
        const key = name.startsWith("--") ? name : name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
        properties.push({ type: "Property", kind: "init", method: false, shorthand: false, computed: false, key: { type: "Literal", value: key }, value: { type: "Literal", value: css.slice(colon + 1, i).trim() } })
      }
      start = i + 1
    }
  }
  return { type: "mdxJsxAttributeValueExpression", value: "", data: { estree: { type: "Program", sourceType: "module", comments: [], body: [{ type: "ExpressionStatement", expression: { type: "ObjectExpression", properties } }] } } }
}

const BARE_LINK = /(?<![\w/])(?:https?:\/\/|www\.)[^\s<]+/gi

/** Splits a text node around the bare addresses in it, leaving out what ends the sentence and not the address. */
function linkify(node: Node): Node[] {
  const text: string = node.value
  const out: Node[] = []
  let at = 0
  for (const match of text.matchAll(BARE_LINK)) {
    let url = match[0]
    let [opened, closed] = [0, 0]
    for (const char of url) char === "(" ? opened++ : char === ")" && closed++
    let end = url.length
    for (; end; end--) {
      if (url[end - 1] === ")" && closed > opened) closed--
      else if (!"?!.,:;*_~'\"".includes(url[end - 1]!)) break
    }
    url = url.slice(0, end)
    if (!/^(?:https?:\/\/)?[^/.]+\.?[^/]/i.test(url)) continue
    out.push({ type: "text", value: text.slice(at, match.index) }, { type: "link", url: /^www/i.test(url) ? `http://${url}` : url, title: null, children: [{ type: "text", value: url }], position: node.position })
    at = match.index + end
  }
  if (!out.length) return [node]
  return [...out, { type: "text", value: text.slice(at) }].filter((item) => item.type !== "text" || item.value)
}

const PATH_WORD = /[\w.@~+/-]+/g

/** Adds the words of `text` that could name a file: those with a slash or a dot inside. */
function addPaths(mentions: Set<string>, text: string) {
  for (const [word] of text.matchAll(PATH_WORD)) {
    let [start, end] = [word.startsWith("./") ? 2 : 0, word.length]
    while (end > start && (word[end - 1] === "." || word[end - 1] === "-")) end--
    const path = word.slice(start, end)
    if (/[./]/.test(path)) mentions.add(path)
  }
}

/** The names a declaration binds: one, or each that a destructuring pattern picks out. */
function bound(pattern: Node | null, names: Set<string>) {
  if (!pattern) return
  if (pattern.type === "Identifier") names.add(pattern.name)
  for (const part of [...(pattern.properties ?? []), ...(pattern.elements ?? []), pattern.type === "Property" ? pattern.value : null, pattern.type === "AssignmentPattern" ? pattern.left : null, pattern.argument]) bound(part ?? null, names)
}

/** Names that import, export or declaration statements bring into the document. */
function declared(program: Node, names: Set<string>) {
  for (const statement of program.body ?? []) {
    const node = statement.declaration ?? statement
    for (const item of statement.type === "ImportDeclaration" ? statement.specifiers : []) names.add(item.local.name)
    if (node.id) names.add(node.id.name)
    for (const item of node.declarations ?? []) bound(item.id, names)
  }
}

/** Blank lines in place of the frontmatter keep every later position true. */
function frontmatter(source: string): { body: string; title?: string } {
  if (!/^---[ \t]*\r?\n/.test(source)) return { body: source }
  const lines = source.split("\n")
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---")
  if (end === -1) return { body: source }
  const title = lines.slice(1, end).find((line) => line.startsWith("title:"))?.slice("title:".length).trim()
  return { body: "\n".repeat(end) + lines.slice(end + 1).map((line) => `\n${line}`).join(""), title: title && /^(["']).*\1$/.test(title) ? title.slice(1, -1) : title }
}

/** Adds the raw HTML and comment tokenizers, and the tree node a raw block becomes. */
function remarkHtml(this: { data(): any }) {
  const data = this.data()
  const jsx = data.micromarkExtensions.find((item: any) => [item.flow?.[60]].flat().some((construct: any) => construct?.name === "mdxJsxFlowTag"))
  data.micromarkExtensions.forEach(tameGfm)
  data.micromarkExtensions.push(htmlSyntax(jsx))
  // Their search for bare links starts over after each near miss; linkify below reads the text once.
  for (const extension of data.fromMarkdownExtensions.flat()) if (extension.transforms) extension.transforms = []
  let line = 0
  data.fromMarkdownExtensions.push({
    enter: {
      ltHtml(this: any, token: any) {
        line = token.start.line
        this.enter({ type: "ltHtml", value: "" }, token)
      },
    },
    exit: {
      ltChunk(this: any, token: any) {
        const node = this.stack.at(-1)
        if (node.type !== "ltHtml") return
        node.value += "\n".repeat(token.start.line - line) + this.sliceSerialize(token)
        line = token.start.line
      },
      ltHtml(this: any, token: any) {
        this.exit(token)
      },
    },
  })
}

const SHARED: ProcessorOptions = { remarkPlugins: [remarkGfm, remarkHtml as never], development: false }

/** `asset` gives the published address of what a `tag` shows, or undefined for one to leave as it is. */
export function parseDocument(source: string, { format = "mdx", asset }: { format?: "mdx" | "md"; asset?: (url: string, at: Position, tag: string) => Asset | undefined } = {}): ParsedDocument {
  const { body, title } = frontmatter(source)
  const parsed: ParsedDocument = { title, toc: [], references: [], mentions: new Set(), problems: [], imports: false, code: "" }
  const { toc, references, mentions, problems } = parsed
  const used: Element[] = []
  const names = new Set<string>()
  const slug = slugger()
  // A definition's address can serve links and images, and either may come first.
  const definitions = new Map<string, Node>()
  const drawn: { node: Node; at: Position; tag: string; url: string; set(asset: Asset): void }[] = []
  const figures = new Set<Node>()

  const visit = (node: Node, linked: boolean) => {
    const at = positionOf(node)
    if (node.children) node.children = node.children.flatMap((child: Node) => {
      const images = imagesAlone(child)
      for (const image of images ?? []) figures.add(image)
      return images ?? [child]
    })
    if (node.children && !linked) node.children = node.children.flatMap((child: Node) => (child.type === "text" ? linkify(child) : [child]))
    switch (node.type) {
      case "heading": {
        const text = textOf(node).trim()
        const id = slug(text)
        node.data = { ...node.data, hProperties: { id } }
        toc.push({ id, text: text || "Section", depth: node.depth })
        break
      }
      case "definition":
        // The first of a name is the one that counts.
        if (!definitions.has(node.identifier)) definitions.set(node.identifier, node)
        break
      case "link":
        if (node.url.startsWith("lt:")) references.push({ ref: node.url, by: "link", ...at })
        break
      case "image":
      case "imageReference":
        // One in a link does what the link does. Any other opens at its full size.
        node.data = { hName: linked ? "img" : figures.has(node) ? "LtFigure" : "LtZoom", hProperties: linked ? { className: ["lt-picture"] } : {} }
        drawn.push({ node, at, tag: "img", url: node.url ?? "", set: ({ url, width, height }) => {
          if (node.type === "image") node.url = url
          Object.assign(node.data.hProperties, { width, height })
        } })
        break
      case "JSXElement": {
        const tag = elementOf(node.openingElement)!
        if (tag.name === "a" && tag.attribute("href")?.startsWith("lt:")) asCite(node)
        else deferAddress(node, at)
        break
      }
      case "text":
        addPaths(mentions, node.value)
        break
      case "inlineCode":
        // A path with spaces or brackets is one word when it is all of a code span.
        mentions.add(node.value.trim())
        addPaths(mentions, node.value)
        break
      case "code": {
        const live = /^live(?:\s|$)/.test(node.meta ?? "") && ["html", "svg"].includes(node.lang)
        if (!live) addPaths(mentions, node.value)
        else Object.assign(node, { lang: undefined, meta: undefined, value: undefined }, frame(node.value, pairs(node.meta), node.position))
        break
      }
      case "ltHtml": {
        const end = tagEnd(node.value)
        const html = node.value.slice(end + 1, node.value.lastIndexOf("</Html>"))
        const tag = node.value.slice(0, end)
        Object.assign(node, { value: undefined }, frame(html, pairs(tag), node.position))
        break
      }
      case "Property": {
        // What a component's data cites and names, such as { refs: ["lt:policy"], files: ["src/retry.ts"] }.
        const key = node.key.name ?? node.key.value
        if (key === "ref" || key === "refs") for (const { text, node: item } of listed(node.value)) if (text.startsWith("lt:")) references.push({ ref: text, by: "link", ...positionOf(item) })
        if (key === "files") for (const { text } of listed(node.value)) mentions.add(text)
        break
      }
      case "ImportDeclaration":
        parsed.imports = true
        break
      case "Program":
        declared(node, names)
        break
    }
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      if (node.name === "a" && elementOf(node)!.attribute("href")?.startsWith("lt:")) asCite(node)
      else deferAddress(node, at)
    }
    const element = elementOf(node)
    if (!element) return
    used.push(element)
    const { name } = element
    if (/^[a-z]/.test(name) && !name.includes("-")) {
      const src = element.attribute("src")
      for (const item of node.attributes) {
        if (item.name === "src" || item.name?.name === "src") {
          if (src !== undefined) drawn.push({ node, at, tag: name, url: src, set: ({ url, width, height }) => {
            item.value = node.type === "JSXOpeningElement" ? { type: "Literal", value: url } : url
            // An author who gives either one, or spreads what may be one, has the last word.
            if (!width || !height || node.attributes.some((other: any) => ["width", "height", undefined].includes(other.name?.name ?? other.name))) return
            element.add("width", String(width))
            element.add("height", String(height))
          } })
        } else if (typeof item.value !== "string") continue
        else if (item.name === "class") item.name = "className"
        else if (item.name === "style") item.value = styleObject(item.value)
      }
      return
    }
    const file = element.attribute("file")
    if (file) mentions.add(file)
    const ref = element.attribute("ref")
    const capture = element.attribute("capture")
    if (ref?.startsWith("lt:") || (ref !== undefined && name === "Cite")) references.push({ ref, by: name, ...at })
    if (ATLAS.has(name)) {
      const refs = node.attributes.find((item: any) => item.name === "refs" || item.name?.name === "refs")
      for (const { text } of refs ? listed(refs.value) : []) if (text.startsWith("lt:")) references.push({ ref: text, by: name, ...at })
    }
    if (capture !== undefined && DRAWS.has(name)) references.push({ ref: capture.startsWith("lt:") ? capture : `lt:${capture}`, by: name, ...at, ...(name === "Diff" && file && { file }) })
    // A component that fails to draw can then say which line asked for it, and a note on it can lead back to it alone.
    if (COMPONENTS.has(name)) element.add("at", `${at.line}:${at.column}`)
    if (DRAWS.has(name) || ATLAS.has(name)) element.add("anchor", slug([name, capture ?? element.attribute("title"), file, element.attribute("pointer")].filter(Boolean).join(" ")))
  }

  try {
    const parser = createProcessor({ ...SHARED, format, outputFormat: "function-body" })
    const tree = parser.parse(body)
    // An explicit stack: a document nested deeper than the call stack still gets an answer.
    const stack: { node: Node; linked: boolean }[] = [{ node: tree as unknown as Node, linked: false }]
    while (stack.length) {
      const { node, linked: inside } = stack.pop()!
      // A link inside a link is two links to a browser, so bare addresses in one stay text.
      const linked = inside || node.type === "link" || node.type === "linkReference" || (["mdxJsxFlowElement", "mdxJsxTextElement"].includes(node.type) && ["a", "Cite", "LtAnchor"].includes(node.name))
      visit(node, linked)
      const children: Node[] = []
      for (const key in node) {
        if (key === "position" || key === "loc") continue
        const value = node[key]
        for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child === "object" && (typeof child.type === "string" || child.estree)) children.push(child)
      }
      // In document order, so ids, contents and problems come out as a reader meets them.
      for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i]!, linked })
    }
    const pictured = new Map<Node, Asset>()
    for (const { node, at, tag, url, set } of drawn) {
      const definition = node.type === "imageReference" ? definitions.get(node.identifier) : undefined
      if (node.type === "imageReference" && !definition) continue
      const address: string = definition?.url ?? url
      const capture = address.startsWith("lt:")
      if (capture) problems.push({ message: `an image cannot show the capture ${address}; use <Code>, <Diff> or <Chart>, or link to it`, ...at })
      const shown = (definition && pictured.get(definition)) ?? (capture ? undefined : asset?.(address, at, tag)) ?? { url: address }
      set(shown)
      if (!definition) continue
      definition.url = shown.url
      pictured.set(definition, shown)
    }
    for (const node of definitions.values()) if (node.url.startsWith("lt:") && !pictured.has(node)) references.push({ ref: node.url, by: "link", ...positionOf(node) })
    references.sort((a, b) => a.line - b.line || a.column - b.column)
    for (const { name, at } of used) {
      if (/^[A-Z]/.test(name) && !COMPONENTS.has(name) && !names.has(name) && !["LtAnchor", "LtImage"].includes(name)) problems.push({ message: `there is no component <${name}>; import it, or use one of ${[...COMPONENTS].filter((item) => item !== "StatusBadge").join(", ")}`, ...at })
    }
    if (!problems.length) {
      const compiler = parsed.imports ? createProcessor({ ...SHARED, format, outputFormat: "program" }) : parser
      parsed.code = String(compiler.stringify(compiler.runSync(tree as never) as never))
    }
  } catch (error) {
    problems.push(explain(error))
  }
  return parsed
}

/** The tokenizer's own words, with what to write instead when that is not obvious. */
function explain(error: unknown): Problem {
  if (error instanceof SyntaxProblem) return { message: error.message, line: error.line, column: error.column }
  if (error instanceof RangeError) return { message: "this document nests too deeply to render", line: 1, column: 1 }
  // Only the parser's own complaints are about the document. Anything else is a bug here, and says so with its stack.
  if (!(error instanceof Error) || !("reason" in error)) throw error
  const { reason, message, line, column, place } = error as { reason?: string; message: string; line?: number; column?: number; place?: Partial<Position> & { start?: Position } }
  // For a tag still open at the end of the document, the place is only in the message: "`<b>` (3:1-3:4)".
  const [, told, toldColumn] = /\((\d+):(\d+)-/.exec(reason ?? message) ?? []
  const start = place?.start ?? place ?? (told ? { line: Number(told), column: Number(toldColumn) } : undefined)
  return {
    message: `${(reason ?? message).split("\n")[0]}. A literal { or < in MDX is written \\{ or \\<, and HTML goes in <Html>...</Html> or a \`\`\`html live fence`,
    line: line ?? start?.line ?? 1,
    column: column ?? start?.column ?? 1,
  }
}
