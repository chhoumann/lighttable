import assert from "node:assert/strict"
import { stockEmphasis } from "./stock.ts"
import { scales } from "./scales.ts"
import { describe, test } from "node:test"
import { attention } from "micromark-core-commonmark"
import { hostileInputs, sampleDiff, sampleDocument } from "../scripts/samples.ts"
import { compareLines, hunkLines, parseDiff, splitRows } from "../src/diff.ts"
import { parseDocument } from "../src/parse.ts"
import { ranNoTests } from "../src/tests.ts"
import { undiscussedFiles } from "../src/resolve.ts"
import { findLeaks, lineIndex } from "../src/text.ts"

const refs = (source: string) => parseDocument(source).references.map((item) => item.ref)
const problem = (source: string) => {
  const [first] = parseDocument(source).problems
  assert.ok(first, `expected a problem in ${JSON.stringify(source.slice(0, 60))}`)
  return `${first.line}:${first.column} ${first.message}`
}
const compiled = (source: string) => {
  const parsed = parseDocument(source)
  assert.deepEqual(parsed.problems, [])
  return parsed.code
}

describe("references", () => {
  test("come from links and components, with their places", () => {
    const source = '# T\n\n[a](lt:one#/x) and <Cite ref="lt:two" />.\n\n<Chart\n  capture="three"\n  xKey="day"\n  yKey={["a", "b"]}\n/>\n\n<Diff capture="lt:git:four" file="src/a.ts" />\n\n{[1].map((n) => <Cite key={n} ref={`lt:five`} />)}\n\n[b][ref]\n\n[ref]: lt:six\n'
    assert.deepEqual(parseDocument(source).references, [
      { ref: "lt:one#/x", by: "link", line: 3, column: 1 },
      { ref: "lt:two", by: "Cite", line: 3, column: 20 },
      { ref: "lt:three", by: "Chart", line: 5, column: 1 },
      { ref: "lt:git:four", by: "Diff", line: 11, column: 1, file: "src/a.ts" },
      { ref: "lt:five", by: "Cite", line: 13, column: 17 },
      { ref: "lt:six", by: "link", line: 17, column: 1 },
    ])
  })

  test("are only text in code, comments, escapes, raw HTML and prose", () => {
    for (const source of [
      "```mdx\n[a](lt:broken) <Cite ref=\"lt:broken\" />\n```",
      "~~~~\n```\n<Chart capture=\"broken\" />\n```\n~~~~",
      "Write `[a](lt:broken)` or ``<Cite ref=\"lt:broken\" /> ` ``.",
      "<!-- [a](lt:broken) <Cite ref=\"lt:broken\" /> -->",
      "Before <!-- [a](lt:broken)\n over lines --> after.",
      "- item\n\n  <!--\n  lt:broken\n\n  <Cite ref=\"lt:broken\" />\n  -->",
      "{/* <Cite ref=\"lt:broken\" /> */}",
      "\\[a](lt:broken) and \\<Cite ref=\"lt:broken\" />",
      "The reference lt:broken is plain prose.",
      "<Html>\n<a href=\"lt:broken\">x</a> <Cite ref=\"lt:broken\" />\n</Html>",
      "```html live\n<a href=\"lt:broken\">x</a>\n```",
    ]) assert.deepEqual([refs(source), parseDocument(source).problems], [[], []], source)
  })
})

describe("references in a component's data", () => {
  test("are found with their places, in props and in what the document declares", () => {
    const source = 'export const nodes = [\n  { id: "a", refs: "lt:one", files: ["src/a.ts"] },\n  { id: "b", refs: ["lt:two#/x", { ref: "lt:three", label: "Three" }] },\n]\n\n<SystemMap nodes={nodes} edges={[{ from: "a", to: "b", refs: `lt:four` }]} />\n\n<ConceptCallout title="Why?" refs="lt:five">\n  Because.\n</ConceptCallout>\n\n<ConceptCallout title="How?" refs={["lt:six"]} />\n'
    assert.deepEqual(parseDocument(source).references.map(({ ref, line, column }) => [ref, line, column]), [["lt:one", 2, 20], ["lt:two#/x", 3, 21], ["lt:three", 3, 41], ["lt:four", 6, 62], ["lt:five", 8, 1], ["lt:six", 12, 1]])
    assert.ok(parseDocument(source).mentions.has("src/a.ts"), "a file a part names is one the page discusses")
  })

  test("are only text where the data says something else", () => {
    assert.deepEqual(refs('<TrustMatrix hops={[{ from: "a", to: "b", credential: "lt:broken", enforces: "refs: lt:broken", rejects: "x" }]} />\n\n{/* { refs: "lt:broken" } */}'), [])
  })
})

describe("references in HTML", () => {
  test("an anchor to a capture is checked and drawn as a claim, in flow and in an expression", () => {
    const source = 'x\n\nSee <a href="lt:missing" class="b">this</a>.\n\n{[1].map((n) => <a key={n} href="lt:other">that</a>)}\n'
    assert.deepEqual(parseDocument(source).references, [{ ref: "lt:missing", by: "Cite", line: 3, column: 5 }, { ref: "lt:other", by: "Cite", line: 5, column: 17 }])
    assert.match(compiled(source), /_jsx\(Cite, \{\s+ref: "lt:missing"[\s\S]*_jsx\(Cite, \{\s+ref: "lt:other"/)
    assert.deepEqual(refs('<a href="https://a.example">x</a>'), [])
  })
  test("an image cannot show a capture, however it is written", () => {
    for (const image of ["![x](lt:one)", '<img src="lt:one" />', '{[1].map(() => <img src="lt:one" />)}', "![x][d]\n\n[d]: lt:one"]) assert.match(problem(`a\n\n${image}`), /^3:\d+ an image cannot show the capture lt:one/, image)
  })
  test("an image takes its address from a definition too", () => {
    const seen: string[] = []
    const { code } = parseDocument("![x][d] ![y](b.png)\n\n[d]: a.png", { asset: (url) => (seen.push(url), { url: `./media/${url}` }) })
    assert.deepEqual(seen, ["a.png", "b.png"])
    assert.match(code, /src: "\.\/media\/a\.png"[\s\S]*src: "\.\/media\/b\.png"/)
  })
})

describe("images", () => {
  const asset = (url: string) => ({ url: `./media/${url}`, width: 30, height: 20 })
  /** The component that draws each image, with its props. */
  const drawn = (source: string, format?: "md") => {
    const { code, problems } = parseDocument(source, { format, asset })
    assert.deepEqual(problems, [])
    return [...code.matchAll(/_jsx\((?:_components\.)?(LtFigure|LtZoom|img|"img"), \{([^}]*)\}/g)].map(([, name, props]) => [name!.replaceAll('"', ""), Object.fromEntries([...props!.matchAll(/(\w+): "([^"]*)"/g)].map(([, key, value]) => [key, value]))])
  }
  const size = { width: "30", height: "20" }

  test("one on a line of its own is a figure, outside any paragraph, and its title comes along", () => {
    for (const format of [undefined, "md"] as const) {
      assert.deepEqual(drawn('![A b](a.png "Its caption")', format), [["LtFigure", { src: "./media/a.png", alt: "A b", title: "Its caption", ...size }]])
      assert.deepEqual(drawn("![x][d]\n![y](b.png)\n\n- ![z](c.png)\n\n[d]: a.png 'T'", format).map(([name, props]) => [name, (props as { src: string }).src]), [["LtFigure", "./media/a.png"], ["LtFigure", "./media/b.png"], ["LtFigure", "./media/c.png"]])
      assert.doesNotMatch(parseDocument("![x](a.png)", { format, asset }).code, /_components\.p\b/)
    }
  })
  test("one in a sentence, a cell, or beside another stays in its line", () => {
    for (const source of ["See ![x](a.png) here", "![x](a.png) ![x](a.png)", "| a |\n| - |\n| ![x](a.png) |", "# ![x](a.png)", "![x](a.png)<br />"]) assert.ok(drawn(source).length && drawn(source).every(([name]) => name === "LtZoom"), source)
  })
  test("one in a link leaves the click to the link", () => {
    assert.deepEqual(drawn("[![x](a.png)](https://a.example)"), [["img", { className: "lt-picture", src: "./media/a.png", alt: "x", ...size }]])
  })
  test("an <img> stays what its author wrote, with the size it left out", () => {
    assert.deepEqual(drawn('<img src="a.png" alt="x" />\n\n{[<img key="1" src="a.png" />]}'), [["img", { src: "./media/a.png", alt: "x", ...size }], ["img", { src: "./media/a.png", ...size }]])
    for (const own of ['width="9"', "height={9}", "{...props}"]) assert.doesNotMatch(parseDocument(`export const props = {}\n\n<img src="a.png" ${own} />`, { asset }).code, /"30"|"20"/, own)
  })
  test("of two definitions with one name the first counts, as it does on the page", () => {
    const seen: string[] = []
    const { code } = parseDocument("![x][d] ![y][D]\n\n[d]: a.png\n[d]: b.png", { asset: (url) => (seen.push(url), asset(url)) })
    assert.deepEqual(seen, ["a.png"])
    assert.match(code, /src: "\.\/media\/a\.png"/)
  })
  test("each is looked up once under the address it was written with, whatever uses it", () => {
    const seen: string[] = []
    const { code } = parseDocument('![x][d] ![y][d] [z][d]\n\n<video src="v.mp4" />\n\n[d]: a.png', { asset: (url, _at, tag) => (seen.push(`${tag} ${url}`), asset(url)) })
    assert.deepEqual(seen, ["img a.png", "video v.mp4"])
    assert.equal(code.match(/src: "\.\/media\/a\.png"/g)?.length, 2)
  })
})

describe("raw HTML", () => {
  const html = (source: string) => {
    const match = /html: ("(?:[^"\\]|\\.)*")/.exec(compiled(source))
    assert.ok(match, "a frame was compiled")
    return JSON.parse(match[1]!) as string
  }

  test("needs no escaping between <Html> and </Html>", () => {
    const body = `<style>
  .card { color: var(--foreground); } @media (width > 1px) { a { b: c } }
</style>

<svg viewBox="0 0 10 10"><path d='M0,0 L10,10' /></svg>
<p title="it's {fine}" onclick="go('{', "}")">1 < 2 && {braces} \`ticks\` <b>unclosed</p>


<script>
  const s = \`<p>\${"}"}</p>\`; if (a < b && c > d) { /* <!-- */ }
</script>`
    assert.equal(html(`Before.\n\n<Html title="Card" caption='A "quoted" one'>\n${body}\n</Html>\n\nAfter {1 + 1}.`), `\n${body}\n`)
    assert.match(compiled("<Html title=\"Card\" caption='A \"quoted\" one'>x</Html>"), /title: "Card",\s+caption: "A \\"quoted\\" one"/)
  })

  test("works in a fence, in lists and quotes, over a multiline tag, and with CSS written the JSX way", () => {
    assert.equal(html('```html live title="x"\n<b>{a}</b>\n```'), "<b>{a}</b>")
    assert.match(compiled('```svg live caption="Dots"\n<svg/>\n```'), /caption: "Dots"/)
    assert.equal(html("1. one\n\n   <Html\n     title=\"In a list\"\n   >\n     <b>{x}</b>\n\n   deep\n   </Html>\n\n2. two"), "\n  <b>{x}</b>\n\ndeep\n")
    assert.equal(html("> <Html>\n> <b>{x}</b>\n> </Html>"), "\n<b>{x}</b>\n")
    assert.equal(html("<Html>\n<style>{`.a { b: c }`}</style>\n</Html>"), "\n<style>.a { b: c }</style>\n")
  })

  test("is code in a plain fence, and JSX when its attributes are", () => {
    assert.doesNotMatch(compiled("```html\n<b>x</b>\n```"), /html:/)
    assert.doesNotMatch(compiled("Use `<Html>` like so:\n\n```mdx\n<Html>\n{\n```"), /html:/)
    assert.match(compiled("<Html html={`<b>x</b>`} />"), /_jsx\(Html, \{\s+html: `<b>x<\/b>`/)
  })

  test("HTML attributes on MDX elements mean what they say", () => {
    assert.match(compiled('<div class="a" style="color: red; background: url(a;b); --x: 1">x</div>'), /className: "a",\s+style: \{\s+"color": "red",\s+"background": "url\(a;b\)",\s+"--x": "1"/)
  })
})

describe("problems name the line and column", () => {
  for (const [source, expected] of [
    ["One.\n\nTwo {", /^3:6 Unexpected end of file in expression/],
    ["One.\n\n  <b>x", /^3:3 Expected a closing tag for `<b>`/],
    ["# A\n\n<Callout>\n\nnever closed\n", /^3:1 Expected a closing tag for `<Callout>`/],
    ["x\n\n{a b}", /^3:\d Could not parse expression/],
    ["x\n\n- y\n\n  <Html title=\"a\">\n  z", /^5:3 <Html> is never closed/],
    ["<Html>a</Html> b", /^1:16 Text after <\/Html> belongs on a line of its own/],
    ["a\n\nb <!-- c\n\nd", /^3:3 This comment is never closed/],
    ["---\ntitle: x\n---\n\n<Nope />", /^5:1 there is no component <Nope>/],
    ["x\n\n" + "> ".repeat(4000) + "x", /^3:2001 this nests too deeply/],
    ["1. ".repeat(4000) + "x", /^1:3001 this nests too deeply/],
    ["![".repeat(1002) + "x" + "](u)".repeat(1002), /^1:3 this nests too deeply/],
    ["x\n\n" + "*a ".repeat(1002) + "x" + " b*".repeat(1002), /^3:4 this nests too deeply/],
  ] as const) test(JSON.stringify(source.slice(0, 40)), () => assert.match(problem(source), expected))

  test("a component the document declares or imports is not missing", () => {
    for (const source of ['import { A } from "./a.tsx"\n\n<A />', "export const B = () => 1\n\n<B />", "export const { E, x: F = 1, ...G } = {}, [H] = []\n\n<E /><F /><G /><H />", 'import * as C from "./c.tsx"\n\n<C.D />']) assert.deepEqual(parseDocument(source).problems, [])
  })
})

test("headings get ids that never collide, also with a number another heading spells out", () => {
  const { toc } = parseDocument("# A `b` *c*\n\n## Again\n\n## Again 2\n\n## Again\n\n## Again\n\n## \n\n> ### Ünïcode & más!\n")
  assert.deepEqual(toc.map(({ id, text, depth }) => [id, text, depth]), [["a-b-c", "A b c", 1], ["again", "Again", 2], ["again-2", "Again 2", 2], ["again-3", "Again", 2], ["again-4", "Again", 2], ["section", "Section", 2], ["ünïcode-más", "Ünïcode & más!", 3]])
})

test("GitHub's Markdown still reads as GitHub reads it", () => {
  const code = compiled("See https://a.example/x_(y), www.b.example. ~~no~~ [^1]\n\n- [x] done\n\n| a |\n| - |\n| b |\n\n[^1]: Note\n\n[https://in.example](https://c.example)\n")
  for (const expected of [/href: "https:\/\/a\.example\/x_\(y\)"/, /href: "http:\/\/www\.b\.example"/, /_components\.del/, /type: "checkbox"/, /_components\.table/, /user-content-fn-1/, /href: "https:\/\/c\.example",\s+children: "https:\/\/in\.example"/]) assert.match(code, expected)
  assert.equal(code.match(/_jsx\(_components\.a,/g)!.length, 5)
})

test("a bare address inside a link stays text, so no link holds another", () => {
  for (const source of ['<a href="https://a.example">https://b.example</a>', '<a href="https://a.example">**https://b.example**</a>', "[*https://b.example*](https://a.example)"]) assert.doesNotMatch(compiled(source), /href: "https:\/\/b\.example"/, source)
  assert.match(compiled("<b>https://b.example</b>"), /href: "https:\/\/b\.example"/)
})

test("figures get ids of their own, also two from one capture", () => {
  const ids = [...compiled('# Diff change src a ts\n\n<Diff capture="change" file="src/a.ts" />\n\n<Diff capture="change" file="src/b.ts" />\n\n<Chart capture="r" xKey="a" yKey="b" />\n\n<Chart capture="r" xKey="a" yKey="c" />').matchAll(/(?:anchor|id): "([^"]+)"/g)].map((match) => match[1])
  assert.match(compiled('<StateMachine title="Order status" states={[{ id: "a" }]} />'), /anchor: "statemachine-order-status"/)
  assert.deepEqual(ids, ["diff-change-src-a-ts", "diff-change-src-a-ts-2", "diff-change-src-b-ts", "chart-r", "chart-r-2"])
})

test("no document makes the parser itself fail", () => {
  let seed = 5
  const random = (below: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * below)
  const parts = ["[", "![", "]", "](u)", "][d]", "[^n]", "![^n]", "![^", "a", " ", "\n", "\n\n", "*", "~~", "`", "<", ">", "<b>", "</b>", "<Html>", "</Html>", "<!--", "-->", "{", "}", "{1}", "- ", "> ", "# ", "| ", "\\", "```\n", "https://a.example"]
  for (let i = 0; i < 4000; i++) {
    const text = `${Array.from({ length: 2 + random(30) }, () => parts[random(parts.length)]).join("")}\n\n[d]: v\n\n[^n]: note\n`
    // A mistake in the document is a problem with a place. Anything thrown is a mistake in the parser.
    assert.doesNotThrow(() => parseDocument(text), JSON.stringify(text))
  }
})

test("a link keeps its reference however long its text", () => {
  for (const words of ["*a* ", "`a` ", "![i](u) "]) assert.deepEqual(refs(`[${words.repeat(900)}](lt:missing)`), ["lt:missing"], words)
  assert.match(compiled(`[${"*a* ".repeat(900)}](https://a.example)`), /href: "https:\/\/a\.example"/)
})

test("an address that is computed goes to a component that checks it as it renders", () => {
  for (const source of ["<a href={`lt:${n}`}>x</a>", "{[1].map((n) => <a href={`lt:${n}`}>x</a>)}", "<a {...props}>x</a>"]) assert.match(compiled(`export const n = 1, props = {}\n\n${source}`), /_jsx\(LtAnchor, \{/, source)
  assert.match(compiled("export const n = 1\n\n<img src={`lt:${n}`} />"), /_jsx\(LtImage, \{/)
  assert.doesNotMatch(compiled('<a name="x">y</a> <a href={"https://a.example"}>z</a> <img src="https://a.example/i.png" />'), /LtAnchor|LtImage/)
})

test("emphasis pairs exactly as the parser's own resolver pairs it", () => {
  const ours = attention.resolveAll
  let seed = 11
  const random = (below: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * below)
  const parts = ["*", "**", "***", "****", "_", "__", "*", "**", "_", "a", "b c", " ", ".", "`x`", "[", "](u)", "~~", "~", "\n", "é", "("]
  const compile = (resolver: typeof ours, text: string) => {
    attention.resolveAll = resolver
    return parseDocument(text).code
  }
  try {
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 2 + random(24) }, () => parts[random(parts.length)]).join("")
      assert.equal(compile(ours, text), compile(stockEmphasis, text), JSON.stringify(text))
    }
  } finally {
    attention.resolveAll = ours
  }
})

test("deep but reasonable nesting renders", () => {
  assert.match(compiled(`${"> ".repeat(60)}deep\n\n${Array.from({ length: 40 }, (_, i) => `${"  ".repeat(i)}- l${i}`).join("\n")}\n\n${"<div>".repeat(1)}\n\n${"**_".repeat(20)}x${"_**".repeat(20)}\n\n</div>`), /l39/)
})

describe("undiscussed files", () => {
  const files = ["src/app/index.ts", "src/lib/index.ts", "src/picker.mjs", "docs/a b.md", "app/[id]/page.tsx", "Makefile.am", "src/new.ts"]
  const missing = (source: string) => undiscussedFiles({ v: 1, id: "d", kind: "git-diff", repo: "", base: "", head: "", capturedAt: "", sha256: "", files: files.map((path) => ({ path, status: "M", additions: 1, deletions: 0, hunks: [], ...(path === "src/new.ts" && { oldPath: "src/old.ts" }) })) }, parseDocument(source).mentions, new Set())

  test("a file counts when prose, code or a diff names it by a path only it has", () => {
    assert.deepEqual(missing("Nothing."), files)
    assert.deepEqual(missing("See lib/index.ts, `picker.mjs`, ./Makefile.am. And `docs/a b.md`, `app/[id]/page.tsx`; once src/old.ts."), ["src/app/index.ts"])
    assert.deepEqual(missing("```\ncat shop/src/picker.mjs\n```\n\nindex.ts"), files.filter((file) => file !== "src/picker.mjs"), "index.ts names neither of two")
  })
  test("a name in a comment or inside a longer name does not count", () => {
    assert.deepEqual(missing("<!-- src/picker.mjs --> {/* src/new.ts */} src/picker.mjs.map, xsrc/new.ts"), files)
  })
})

describe("diffs", () => {
  test("hunk lines carry both numbers and the words an edit changed", () => {
    const { header, lines } = hunkLines("@@ -10,3 +20,4 @@ fn\n same\n-const wait = 200\n+const wait = 400 // ms\n+new\n\\ No newline at end of file\n")
    assert.equal(header, "@@ -10,3 +20,4 @@ fn")
    assert.deepEqual(lines.map(({ kind, old, new: now }) => [kind, old, now]), [["context", 10, 20], ["del", 11, undefined], ["add", undefined, 21], ["add", undefined, 22]])
    assert.equal(lines.at(-1)!.noNewline, true)
    const pair = hunkLines("@@ -1 +1 @@\n-export const wait = 200\n+export const pause = 400\n").lines
    assert.deepEqual(pair.map((line) => line.changed!.map(([a, b]) => line.text.slice(a, b))), [["wait", "200"], ["pause", "400"]])
  })
  test("a hunk with one side has no word marks, and neither has a line that replaced a blank one", () => {
    const changed = (hunk: string) => hunkLines(hunk).lines.map((line) => line.changed)
    assert.deepEqual(changed("@@ -0,0 +1,2 @@\n+a\n+b\n"), [undefined, undefined])
    assert.deepEqual(changed("@@ -1,2 +0,0 @@\n-a\n-b\n"), [undefined, undefined])
    assert.deepEqual(changed("@@ -1 +1 @@\n-\n+const wait = 200\n"), [undefined, undefined])
    assert.deepEqual(changed("@@ -1 +1 @@\n-const wait = 200\n+\n"), [undefined, undefined])
    assert.deepEqual(splitRows(hunkLines("@@ -0,0 +1,2 @@\n+a\n+b\n").lines).map(([left, right]) => [left?.text, right?.text]), [[undefined, "a"], [undefined, "b"]])
  })
  test("a split view pairs removals with the additions after them", () => {
    const { lines } = hunkLines("@@ -1,3 +1,2 @@\n-a\n-b\n+c\n d\n")
    assert.deepEqual(splitRows(lines).map(([left, right]) => [left?.text, right?.text]), [["a", "c"], ["b", undefined], ["d", "d"]])
  })
  test("a file that became a symlink is one file with both its hunks", () => {
    const patch = [":100644 120000 1 2 T\0f\0:100644 100644 3 4 M\0z\0", "1\t2\tf\0", "1\t0\tz\0\0", "diff --git a/f b/f\ndeleted file mode 100644\n--- a/f\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n", "diff --git a/f b/f\nnew file mode 120000\n--- /dev/null\n+++ b/f\n@@ -0,0 +1 @@\n+z\n\\ No newline at end of file\n", "diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1,2 @@\n z\n+y\n"].join("")
    assert.deepEqual(parseDiff(patch).map(({ path, status, hunks }) => [path, status, hunks.length]), [["f", "T", 2], ["z", "M", 1]])
  })
  test("two outputs compare line by line, however long", () => {
    const show = (a: string[], b: string[]) => compareLines(a, b).map((line) => ({ context: " ", add: "+", del: "-" })[line.kind] + line.text).join("")
    assert.equal(show(["a", "b", "c", "d"], ["a", "x", "c", "d", "e"]), " a-b+x c d+e")
    assert.equal(show([], ["a"]), "+a")
    assert.equal(show(["a"], ["a"]), " a")
    const [long, other] = [Array.from({ length: 5000 }, (_, i) => `l${i}`), Array.from({ length: 5000 }, (_, i) => `m${i}`)]
    assert.equal(compareLines(long, other).length, 10_000)
  })
})

describe("leaks", () => {
  const messages = (text: string) => findLeaks(text).map(({ line, column, message }) => `${line}:${column} ${message}`)
  test("credentials and private addresses are found where they are, and never repeated", () => {
    const token = `ghp_${"a1B2".repeat(9)}`
    assert.deepEqual(messages(`ok\n  ${token}`), ["2:3 this looks like a credential"])
    for (const secret of [`sk-ant-${"x1".repeat(20)}`, `AKIA${"A1".repeat(8)}`, `Bearer eyJ${"a".repeat(12)}.eyJ${"b".repeat(12)}.${"c".repeat(12)}`, "-----BEGIN OPENSSH PRIVATE KEY-----", "-----BEGIN PGP PRIVATE KEY BLOCK-----", `sk_live_${"a1".repeat(12)}`, `glpat-${"aB1-".repeat(5)}`, `sk-proj-${"aB3".repeat(12)}_x`, `{"log":"a\\nghp_${"a1".repeat(18)}"}`]) assert.equal(messages(`x ${secret} y`).length, 1, secret.slice(0, 8))
    for (const address of [["someone", "corp.io"], ["a.b+c", "mail.corp.co.uk"], ["x@y", "corp.io"], ["root", "example.corp.io"], ["legit", "corp.io"]]) assert.match(messages(`hi ${address.join("@")}, bye`)[0]!, /private email address \(\.\.\.@[\w.]+\)$/)
  })
  test("a password in an address is found, unless it opens nothing", () => {
    for (const url of ["DATABASE_URL=postgres://app:hunter2@db.corp.io/shop", "https://user:pw@host.corp.io/x"]) assert.match(messages(url).join(), /^1:\d+ this address holds a password$/, url)
    assert.deepEqual(messages("postgres://app:hunter2@localhost/x postgres://app:pw@db:5432 redis://:pw@127.0.0.1 https://a:$TOKEN@git.corp.io https://a:{pass}@git.corp.io https://a:pw@api.example.com"), [])
  })
  test("an address hidden in a query or by an escape is found", () => {
    for (const text of [["https://host.example?email=someone", "corp.io"].join("@"), ["https://x.example/u?mail=someone", "corp.io"].join("%40")]) assert.match(messages(text)[0]!, /private email address/, text)
  })
  test("a login spelled with %40 is still somebody's address, and a real one is looked for past it", () => {
    assert.match(messages("https://someone%40corp.io:8080/x")[0]!, /\(\.\.\.@corp\.io\)$/)
    for (const address of [["bob", "163.com"], ["user", "v0.dev"], ["user", "v7.main"], ["/user", "v0.dev"]]) assert.match(messages(address.join("@")).join(), /private email/, address.join())
  })
  test("CSS classes, prerelease versions and decorators are neither", () => {
    assert.deepEqual(messages('sk-folding-cube-animation-wrapper-2 next@15.0.0-canary.abc123 foo@1.0.0-beta.rc bar@v2.1.0-next.dev actions/checkout@v7.main\n+@app.route("/c")\n-@Foo.baz\n@app.route("/b")\n@pytest.fixture\n@Foo.bar\n{"code":"x\\n@app.route"}'), [])
  })
  test("fixtures, systemd units, versions, handles and logins in URLs are not addresses", () => {
    assert.deepEqual(messages("bot@acme.example a@example.com b@example.org c@sub.example.net d@example.dev e@api.example.io f@x.test 1+x@users.noreply.github.com getty@tty1.service user@1000.service app-gnome@autostart.scope shot@2x.png react@19.3.1 @types/node @octocat git@github.com:acme/shop.git ssh://deploy@host.corp.io/x"), [])
  })
  test("an offset maps to its line and column at every edge", () => {
    const at = lineIndex("ab\n\ncd")
    assert.deepEqual([0, 2, 3, 4, 5].map((offset) => Object.values(at(offset))), [[1, 1], [1, 3], [2, 1], [3, 1], [3, 2]])
  })
})

// Last in this file: a parser that has not warmed up inflates the small sample, which hides slow code.
describe("speed", () => {
  test("MDX parsing scales with document size", () => {
    const small = sampleDocument(40)
    parseDocument(small)
    scales("MDX", parseDocument, small, sampleDocument(400))
  })

  test("parsing, numbering and scanning scale up to a 5,000-line diff", () => {
    const [small, large] = [sampleDiff(500), sampleDiff(5000)]
    // sampleDiff grows the file count. Grow one hunk too, so recounting every preceding line is visible.
    const hunk = (pairs: number) => `@@ -1,${pairs} +1,${pairs} @@\n${"-old value\n+new value\n".repeat(pairs)}`
    scales("diff", (text) => parseDiff(text).forEach((file) => file.hunks.forEach(hunkLines)), small, large)
    scales("line numbering", hunkLines, hunk(250), hunk(2500))
    scales("diff leak scan", findLeaks, small, large)
  })

  test("parsing and both scans scale up to 50 KB of hostile input", () => {
    const small = hostileInputs(5 * 1024)
    // Parsing these stops at the depth limit checked above. Both scanners still read the entire input.
    const depthLimited = ["nested quotes", "nested lists", "nested images", "emphasis inside emphasis"]
    for (const [name, text] of Object.entries(hostileInputs())) {
      if (!depthLimited.includes(name)) scales(`parsing ${name}`, parseDocument, small[name]!, text)
      scales(`leak scan of ${name}`, findLeaks, small[name]!, text)
      scales(`test scan of ${name}`, (stdout) => ranNoTests({ stdout, stderr: "" }, "/"), small[name]!, text)
    }
  })
})
