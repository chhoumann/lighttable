import { readFileSync } from "node:fs"
import path from "node:path"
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
export const bytes = (size: number) => `${size.toLocaleString("en-US")} bytes`

const TYPES: Record<string, string> = { ".html": "text/html;charset=utf-8", ".js": "text/javascript;charset=utf-8", ".css": "text/css;charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".txt": "text/plain;charset=utf-8" }
export const typeOf = (file: string) => TYPES[path.extname(file)] ?? "application/octet-stream"
const dataUri = (name: string, content: string | Uint8Array) => `data:${typeOf(name)};base64,${Buffer.from(content).toString("base64")}`

/**
 * A script waits in an element that no browser runs, until RUN does. In there an HTML parser reads only "</script" and
 * "<!--", and an escape for them would change what String.raw says. So a mark goes behind the <, and comes out again.
 */
const waiting = (js: string) => `<script type="text/plain" data-lighttable>${js.replace(/<(?=[!/~])/g, "<~")}</script>`

/**
 * Runs the scripts that are still in the page, in order. Each leaves it as it runs, so none runs twice, whoever comes
 * first: the browser, the handler below, or a host that runs the scripts it inserted. Without a double quote, because
 * it is also the value of an attribute.
 */
const RUN = `for (const kept of document.querySelectorAll('script[data-lighttable]')) {
  const script = document.createElement('script')
  script.textContent = kept.textContent.replaceAll('<~', '<')
  kept.replaceWith(script)
  script.remove()
}`

/** The head and the body of a page that names no other file. `app` is the folder of the reader app, whose styles come first. */
export function inlined(app: string, [appStyles, ...ownStyles]: string[], scripts: string[], assets: ReadonlyMap<string, string | Uint8Array>, media: ReadonlyMap<string, string>) {
  // Extended Latin would be 200 KB of a page that has a limit, for letters the system's fonts have too.
  const reader = appStyles!.replace(/@font-face\s*\{[^}]*-latin-ext-[^}]*\}/g, "").replace(/\.\/(fonts\/[\w-]+\.woff2)/g, (_, file: string) => dataUri(file, readFileSync(path.join(app, file))))
  // Their names carry a hash of their content, so nothing else on the page reads like one.
  const files = [...assets, ...[...media].map(([name, source]) => [name, readFileSync(source)] as const)]
  const whole = (text: string) => files.reduce((all, [name, content]) => all.split(`./${name}`).join(name).split(name).join(dataUri(name, content)), text)
  return {
    head: [reader, ...ownStyles.map(whole)].map((css) => `<style>${css.replace(/<\/(?=style)/gi, "<\\/")}</style>`).join("\n    "),
    // A browser runs no <script> that innerHTML inserted, and it does run the handler of an image that fails to load.
    body: [...scripts.map(whole).map(waiting), `<script>${RUN}</script>`, `<img hidden alt="" src="data:," onerror="${RUN}\nthis.remove()" />`].join("\n    "),
  }
}

const ON_THE_WEB = /(?:[\s.](?:src|srcset|poster)\s*=\s*["']?|<(?:link|image|use)\b[^>]*?\shref\s*=\s*["']?|url\(\s*["']?|(?:@import|\bfrom|\bimport)\s*\(?\s*["'])(https?:\/\/[^\s"'<>)]+)/gi

/** The addresses on the web that a page loads from as it opens. Where its links lead is not among them. */
export function webAssets({ markup, frames }: { markup: string; frames: string[] }, css: string): string[] {
  // The text between the tags can quote any code.
  const tags = (markup.match(/<[^>]+>/g) ?? []).join("\n").replaceAll("&amp;", "&")
  return [...new Set([tags, ...frames, css].flatMap((text) => [...text.matchAll(ON_THE_WEB)].map(([, url]) => url!)))]
}

/** What would keep the page from working as a GitHub PR artifact. */
export function artifactWarnings(html: string, { bundle, media }: Resolved, web: string[]): string[] {
  const warnings: string[] = []
  if (web.length) warnings.push(`the page loads from the web, which a strict sandbox such as a GitHub PR artifact blocks; keep a copy in the document folder instead:\n${web.map((url) => `  ${url}`).join("\n")}`)
  const size = Buffer.byteLength(html)
  if (size > ARTIFACT_BYTES) {
    // As a value stands in the page: JSON in a string of a script.
    const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(JSON.stringify(value)))
    const parts = [
      ...Object.values(bundle.captures).map((capture) => [`lt:${capture.id}${nameOf(capture) === capture.id ? "" : `, ${nameOf(capture)}`}`, sizeOf(capture) + (bundle.replay[capture.id] ? sizeOf(bundle.replay[capture.id]) : 0)] as const),
      ...[...media].map(([name, source]) => [path.basename(source), dataUri(name, readFileSync(source)).length] as const),
    ].sort((a, b) => b[1] - a[1])
    // Ten lines are enough to find what to trim, and a page can have a hundred captures.
    warnings.push(`the page is ${bytes(size)} of UTF-8, ${bytes(size - ARTIFACT_BYTES)} over the ${bytes(ARTIFACT_BYTES)} (1 MiB) a GitHub PR artifact holds. Its largest captures and images:\n${parts.slice(0, 10).map(([name, part]) => `  ${bytes(part)}  ${name}`).join("\n")}`)
  }
  return warnings
}
