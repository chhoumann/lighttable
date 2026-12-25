/*
  Documents and diffs of any size, and inputs built to make a careless
  parser quadratic. The benchmark times them and the tests bound them.
*/

/** About `kb` kilobytes of the mix real documents hold: prose, links, code, tables, JSX and raw HTML. */
export function sampleDocument(kb: number): string {
  const section = (i: number) => `## Section ${i % 40}

The run left [${i} checks failing](lt:c${i % 50}#/failed) and *changed* \`src/mod${i}/file.ts\`, see https://docs.example/p/${i}. It may take longer. <Cite ref="lt:c${i % 50}#/failed" /> of them are new.

- one **bold** item with \`code\`
- two, with [a link](https://acme.example/${i})
  1. nested

| Name | Count |
| --- | ---: |
| alpha | ${i} |

\`\`\`ts
const value = { id: ${i}, text: "lt:not-a-reference" } // <Cite ref="lt:nope" />
\`\`\`

<Chart
  capture="c${i % 50}"
  xKey="day"
  yKey={["failed"]}
/>

<Html title="Block ${i}">
  <style>.a { color: var(--foreground) }</style>
  <p class="a">{not} "escaped" ${i}</p>
</Html>

<!-- lt:commented-out -->
`
  let text = "# Sample\n\n"
  for (let i = 0; text.length < kb * 1024; i++) text += section(i)
  return text
}

/** git's combined output for a change of about `lines` patch lines over many files. */
export function sampleDiff(lines: number): string {
  const files = Math.max(1, Math.round(lines / 50))
  const names = Array.from({ length: files }, (_, i) => `src/mod${i}/file.ts`)
  const hunk = (i: number) => `@@ -1,34 +1,34 @@ function f${i}() {\n${Array.from({ length: 14 }, (_, k) => ` const same${k} = ${k}\n-const was${k} = call(${k}, "a")\n+const now${k} = call(${k}, "b")\n`).join("")}`
  return `${names.map((name) => `:100644 100644 1111111 2222222 M\0${name}\0`).join("")}${names.map((name) => `14\t14\t${name}\0`).join("")}\0${names.map((name, i) => `diff --git a/${name} b/${name}\nindex 1111111..2222222 100644\n--- a/${name}\n+++ b/${name}\n${hunk(i)}`).join("")}`
}

/** 50 KB each of what makes backtracking and look-behind scans blow up. */
export function hostileInputs(size = 50 * 1024): Record<string, string> {
  const fill = (text: string) => text.repeat(Math.ceil(size / text.length)).slice(0, size)
  return {
    "eyJ- chains": fill("eyJ-"),
    "JWT halves": fill("eyJaaaaaaaaaaaa.eyJaaaaaaaaaaaa."),
    "a@a@a@": fill("a@"),
    "logins with no end": `https://${fill("a%40b.io:")}`,
    "a@b.c1.": `a@${fill("b.1.")}`,
    "PRIVATE KEY runs": fill("-----BEGIN PRIVATE KEY "),
    "one long word": fill("a"),
    "a-a-a-": fill("a-"),
    "www.a_": fill("www.a_"),
    "https://": fill("https://"),
    "closing brackets": fill("]"),
    "open brackets": fill("["),
    "nested brackets": fill("[").slice(size / 2) + fill("]").slice(size / 2),
    "nested images": fill("![").slice(size / 2) + fill("](u)").slice(size / 2),
    "footnote calls": fill("[^a"),
    "emphasis runs": fill("*a _b "),
    "strong inside emphasis": fill("**a*"),
    "emphasis opened, never closed": fill("**a "),
    "emphasis inside emphasis": fill("*a ").slice(size / 2) + fill("b* ").slice(size / 2),
    "strikethrough opened, never closed": fill("~~a ").slice(size / 2) + fill("b~ ").slice(size / 2),
    "nested quotes": `${fill("> ")}x`,
    "nested lists": `${fill("+ ")}x`,
    "backtick runs": fill("` `` ``` "),
    "comment starts": `<!-- ${fill("<!-- - --")} -->`,
    "html that nearly closes": `<Html>\n${fill("</Htm </Html ")}\n</Html>`,
    "quotes in a tag": `<Html title="${fill("' = ")}">\nx\n</Html>`,
    "words in a fence's info": `\`\`\`html live ${fill("a-")}\nx\n\`\`\``,
    "table pipes": `| a |\n| - |\n${fill("|")}`,
    "blank lines": fill("\n"),
    "list markers": fill("- a\n"),
  }
}
