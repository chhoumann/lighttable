import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { UsageError } from "./args.ts"
import { bundleDocument, type Bundled } from "./bundle.ts"
import type { Bundle } from "./model.ts"
import { BUNDLE_FILE, BuildError, OUT_DIR, resolve, type Resolved } from "./resolve.ts"
import { artifactWarnings, dataUri, embed, inlined, readerStyles, typeOf } from "./single.ts"
import { decodeText } from "./text.ts"
import { webAssets } from "./web.ts"

/*
  Writes a resolved document as a static page: the prebuilt reader app, the
  document as one small script, and the images it shows. A plain document
  needs no bundler, so it builds in milliseconds; Vite loads only for one
  that imports its own components. Either way the script runs once in Node
  first, so a component that would fail in the reader's browser fails here.
*/

/** dist/app, beside the built CLI. */
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "app")
/** What the page says made it, in the place of its head that is above everything a document put in it. */
const madeBy = (page: string) => /<meta name="generator" content="([^"]*)"/.exec(readFileSync(page, "utf8"))?.[1]
const FOLDER = "lighttable"
const ONE_FILE = "lighttable, one file"

const hashed = (name: string, content: string | Uint8Array) => {
  const { name: stem, ext } = path.parse(name)
  return `${stem}-${createHash("sha256").update(content).digest("hex").slice(0, 8)}${ext}`
}

const dataOf = (bundle: Bundle) => `JSON.parse(${JSON.stringify(JSON.stringify(bundle))})`

/** The document's own code, as a classic script that leaves the document with the app. React comes from the app, so a page holds one copy. */
async function codeOf({ code, imports, entry }: Resolved): Promise<Bundled> {
  if (!imports) return { js: `Lighttable.document = (function () {\n${code}})(Lighttable.jsx).default\n`, css: "", files: new Map() }
  return bundleDocument(entry, code)
}

/** Renders the document as a reader's browser would, and gives its markup and the HTML of the frames in it. */
async function renderOnce(js: string, { entry }: Bundle) {
  const { render } = (await import(path.join(APP, "check.js"))) as typeof import("./ui/check.tsx")
  try {
    return render(js)
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0]!
    throw new BuildError(message.startsWith(`${entry}:`) ? message : `${entry}: this document does not render: ${message}`)
  }
}

/**
 * A build deletes what is at its --out first, so it only takes a file or a folder that an earlier build made, or an
 * empty folder. A page in one file can be put in any folder, so it does not speak for what is beside it.
 */
function checkOut(out: string, page: string) {
  const found = statSync(out, { throwIfNoEntry: false })
  if (!found) return
  const refuse = (why: string) => { throw new UsageError(`${out} ${why}. Choose another --out.`) }
  if (found.isDirectory() === (out === page)) refuse(found.isDirectory() ? "is a folder, and this build writes a file" : "is a file, and this build writes a folder")
  const maker = existsSync(page) ? madeBy(page) : undefined
  const alone = out === page || readdirSync(out).every((name) => name === "index.html")
  if (maker !== FOLDER && !(alone && (maker === ONE_FILE || !existsSync(page)))) refuse("holds what no lighttable build wrote, and this one would delete it")
}

interface Built extends Resolved {
  /** The HTML file. */
  page: string
}

export async function buildDocument(doc: string, out = path.join(doc, OUT_DIR), { dev = false, single = false }: { dev?: boolean; single?: boolean } = {}): Promise<Built> {
  const page = single && /\.html?$/i.test(out) ? out : path.join(out, "index.html")
  checkOut(out, page)
  const resolved = resolve(doc, single ? dataUri : undefined)
  const { bundle, media } = resolved
  const { js, css, files: assets } = await codeOf(resolved)
  // An asset gets a plain name. What has a folder in it came from a build of its own inside this one.
  for (const name of assets.keys()) if (name.includes("/")) throw new BuildError(`${bundle.entry}: a page cannot carry ${name}, which its own code would load, as a web worker is`)
  // The evidence comes after the code, so nothing that is done to the code can touch it.
  const withEvidence = (code: string) => `${code}\nLighttable.mount(Lighttable.document, ${dataOf(bundle)})\n`
  const { markup, frames } = await renderOnce(withEvidence(js), bundle)

  const app = (name: string) => readFileSync(path.join(APP, name), "utf8")
  const files = new Map<string, string | Uint8Array>(assets)
  const add = (name: string, content: string) => {
    const target = hashed(name, content)
    files.set(target, content)
    return `./${target}`
  }
  const own = single ? { js: embed(js, assets), css: embed(css, assets) } : { js, css }
  let held: { head: string; body: string }
  if (single) held = inlined([readerStyles(APP), ...(css ? [own.css] : [])], [app("app.js"), withEvidence(own.js)])
  else {
    const styles = [add("app.css", app("app.css")), ...(css ? [add("document.css", css)] : [])]
    // The one place the dev script is named. A build never reaches it.
    const scripts = [add("app.js", app("app.js")), add("document.js", withEvidence(js)), ...(dev ? [add("dev.js", app("dev.js"))] : [])]
    held = { head: [...styles.map((href) => `<link rel="stylesheet" href="${href}" />`), ...scripts.map((src) => `<script defer src="${src}"></script>`)].join("\n    "), body: "" }
  }
  const parts: Record<string, string> = { ...held, generator: single ? ONE_FILE : FOLDER, title: bundle.title.replace(/&/g, "&amp;").replace(/</g, "&lt;") }
  const html = app("index.html").replace(/<!--(generator|title|head|body)-->/g, (_, part: string) => parts[part]!)
  if (single) resolved.warnings.push(...artifactWarnings(html, resolved, own, webAssets([markup, ...frames], css)))

  rmSync(out, { recursive: true, force: true })
  mkdirSync(path.dirname(page), { recursive: true })
  if (!single) {
    for (const [name, content] of files) writeFileSync(path.join(out, name), content)
    cpSync(path.join(APP, "fonts"), path.join(out, "fonts"), { recursive: true })
    if (media.size) mkdirSync(path.join(out, "media"))
    for (const [target, source] of media) copyFileSync(source, path.join(out, target))
  }
  // Last, so a page never names a file that is not there yet.
  writeFileSync(page, html)
  return { ...resolved, page }
}

/** A static server on localhost. `events` is a stream the dev script listens to. */
async function listen(root: string, port: number | undefined, fallback: number) {
  const clients = new Set<import("node:http").ServerResponse>()
  let last = ""
  const server = createServer((request, response) => {
    const url = decodeText((request.url ?? "/").split("?", 1)[0]!)
    if (url === "/__events") {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write(last || ":\n\n")
      clients.add(response)
      request.on("close", () => clients.delete(response))
      return
    }
    const file = path.join(root, url.endsWith("/") ? `${url}index.html` : url)
    if (path.relative(root, file).startsWith("..") || !statSync(file, { throwIfNoEntry: false })?.isFile()) return void response.writeHead(404).end("Not found")
    response.writeHead(200, { "content-type": typeOf(file), "cache-control": "no-store" }).end(readFileSync(file))
  })
  await new Promise<void>((resolve, reject) => {
    server.on("error", (error: NodeJS.ErrnoException) => {
      // The usual port is only a preference; a port that was asked for is not.
      if (error.code === "EADDRINUSE" && port === undefined) server.listen(0, "127.0.0.1")
      else reject(error.code === "EADDRINUSE" ? new UsageError(`Port ${port} is in use.`) : error)
    })
    server.listen(port ?? fallback, "127.0.0.1", resolve)
    server.on("listening", resolve)
  })
  const address = server.address()
  return {
    url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : port}/`,
    /** `problem` stays until the next send, so a page opened after a failed build still shows it. */
    send(event: "reload" | "problem", text = "") {
      const message = `event: ${event}\ndata: ${JSON.stringify(text)}\n\n`
      last = event === "problem" ? message : ""
      for (const client of clients) client.write(message)
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

const interrupted = () => new Promise<void>((resolve) => void process.once("SIGINT", resolve).once("SIGTERM", resolve))

/** Builds the page and serves exactly what a build publishes. */
export async function serveDocument(doc: string, port: number | undefined, report: (resolved: Resolved) => void): Promise<void> {
  const out = path.join(doc, OUT_DIR)
  report(await buildDocument(doc, out))
  const server = await listen(out, port, 4180)
  console.log(`Serving ${server.url} (Ctrl-C stops it)`)
  await interrupted()
  server.close()
}

/** Serves a build kept in a temp folder, and on every save rebuilds it and reloads the page. */
export async function devDocument(doc: string, port: number | undefined, report: (resolved: Resolved) => void): Promise<void> {
  const out = mkdtempSync(path.join(tmpdir(), "lighttable-dev-"))
  const rebuild = async () => {
    try {
      report(await buildDocument(doc, out, { dev: true }))
      return ""
    } catch (error) {
      if (!(error instanceof BuildError)) throw error
      console.error(error.message)
      return error.message
    }
  }
  const server = await listen(out, port, 5173)
  try {
    const first = await rebuild()
    if (first) {
      // No page was ever built, so the problem is the page until one is.
      writeFileSync(path.join(out, "index.html"), `<!doctype html><meta name="generator" content="${FOLDER}"><title>Lighttable</title><pre style="font:14px/1.6 monospace;padding:24px;white-space:pre-wrap">${first.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre><script>new EventSource("/__events").addEventListener("reload", () => location.reload())</script>`)
    }
    console.log(`Editing at ${server.url} (Ctrl-C stops it). Saving the document reloads the page.`)
    let timer: NodeJS.Timeout | undefined
    let running = Promise.resolve()
    const watcher = watch(doc, { recursive: true }, (_event, file) => {
      if (!file || file === BUNDLE_FILE || file.split(path.sep)[0] === OUT_DIR || file.includes("node_modules")) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        running = running.then(async () => {
          const problem = await rebuild()
          server.send(problem ? "problem" : "reload", problem)
        })
      }, 40)
    })
    await interrupted()
    watcher.close()
    await running
  } finally {
    server.close()
    rmSync(out, { recursive: true, force: true })
  }
}
