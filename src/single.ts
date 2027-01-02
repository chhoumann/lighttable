import { readFileSync } from "node:fs"
import path from "node:path"
import type { Bundled } from "./bundle.ts"
import { nameOf } from "./model.ts"
import type { Resolved } from "./resolve.ts"

/*
  Puts a page in one HTML file, for a place that takes no folder, such as a
  GitHub PR artifact or a mail. Such a host can show the page in a sandbox
  that loads nothing from the web, and can insert it with innerHTML, where a
  browser runs no <script>.
*/

/** What GitHub takes as one HTML artifact of a pull request, in UTF-8. It refuses a byte more. */
export const ARTIFACT_BYTES = 1_048_576
type Part = [name: string, bytes: number]
export const bytes = (size: number) => `${size.toLocaleString("en-US")} bytes`

const TYPES: Record<string, string> = { ".html": "text/html;charset=utf-8", ".js": "text/javascript;charset=utf-8", ".css": "text/css;charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".txt": "text/plain;charset=utf-8" }
export const typeOf = (file: string) => TYPES[path.extname(file)] ?? "application/octet-stream"
export const dataUri = (name: string, content: string | Uint8Array) => `data:${typeOf(name)};base64,${Buffer.from(content).toString("base64")}`

/**
 * A script waits in an element that no browser runs, until RUN does. In there an HTML parser reads only "</script" and
 * "<!--", and an escape for them would change what String.raw says. So a mark goes behind the <, and comes out again.
 */
const waiting = (js: string) => `<script type="text/plain" data-lighttable>${js.replace(/<(?=[!/~])/g, "<~")}</script>`

/**
 * Takes the scripts out of the page and runs them, in order, unless the app is there already. A host that inserts the
 * page can also run the scripts itself, in their place or as copies beside them, before this or after it: a copy has
 * the same text, so it counts once. The page has to be in the document by then, because the app looks for its root
 * there. Without a double quote, because this is also the value of an attribute.
 */
const RUN = `{
  const texts = new Set()
  for (const kept of document.querySelectorAll('script[data-lighttable]')) {
    texts.add(kept.textContent.replaceAll('<~', '<'))
    kept.remove()
  }
  if (!window.Lighttable) for (const text of texts) {
    const script = document.createElement('script')
    script.textContent = text
    document.head.append(script)
    script.remove()
  }
}`

/** The styles of the reader app with its fonts in them. Extended Latin would be 200 KB of a page that has a limit, for letters the system's fonts have too. */
export const readerStyles = (app: string) => readFileSync(path.join(app, "app.css"), "utf8")
  .replace(/@font-face\s*\{[^}]*-latin-ext-[^}]*\}/g, "")
  .replace(/\.\/(fonts\/[\w-]+\.woff2)/g, (_, file: string) => dataUri(file, readFileSync(path.join(app, file))))

/** A document's own code or styles, with each asset in place of its name. */
export const embed = (text: string, assets: Bundled["files"]) => [...assets].reduce((all, [name, content]) => all.split(`./${name}`).join(name).split(name).join(dataUri(name, content)), text)

/** The head and the body of a page that names no other file. */
export const inlined = (styles: string[], scripts: string[]) => ({
  head: styles.map((css) => `<style>${css.replace(/<\/(?=style)/gi, "<\\/")}</style>`).join("\n    "),
  // A browser runs no <script> that innerHTML inserted, and it does run the handler of an image that fails to load.
  body: [...scripts.map(waiting), `<script>${RUN}</script>`, `<img hidden alt="" src="data:," onerror="${RUN}\nthis.remove()" />`].join("\n    "),
})

/** What would keep the page from working as a GitHub PR artifact. `own` is the document's code and styles. */
export function artifactWarnings(html: string, { bundle, media }: Resolved, own: { js: string; css: string }, web: string[]): string[] {
  const warnings: string[] = []
  if (web.length) warnings.push(`the page loads from the web, which a strict sandbox such as a GitHub PR artifact blocks; keep a copy in the document folder instead:\n${web.map((url) => `  ${url}`).join("\n")}`)
  const size = Buffer.byteLength(html)
  if (size > ARTIFACT_BYTES) {
    // As a value stands in the page: JSON in a string of a script.
    const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(JSON.stringify(value)))
    const evidence = Object.values(bundle.captures).map((capture): Part => [`lt:${capture.id}${nameOf(capture) === capture.id ? "" : `, ${nameOf(capture)}`}`, sizeOf(capture) + (bundle.replay[capture.id] ? sizeOf(bundle.replay[capture.id]) : 0)])
    const images = [...media].map(([name, source]): Part => {
      const uri = dataUri(name, readFileSync(source))
      const times = own.js.split(uri).length - 1
      return [`${path.basename(source)}${times > 1 ? `, shown ${times} times` : ""}`, uri.length * times]
    })
    const code = Buffer.byteLength(own.js) + Buffer.byteLength(own.css) - images.reduce((sum, [, part]) => sum + part, 0)
    const parts = [...evidence, ...images, [`${bundle.entry}, with what it imports`, code] as Part].sort((a, b) => b[1] - a[1])
    // Ten lines are enough to find what to trim, and a page can have a hundred captures.
    warnings.push(`the page is ${bytes(size)} of UTF-8, ${bytes(size - ARTIFACT_BYTES)} over the ${bytes(ARTIFACT_BYTES)} (1 MiB) a GitHub PR artifact holds. Its largest parts:\n${parts.slice(0, 10).map(([name, part]) => `  ${bytes(part)}  ${name}`).join("\n")}`)
  }
  return warnings
}
