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
import { decodeText } from "./text.ts"

/*
  Writes a resolved document as a static page: the prebuilt reader app, the
  document as one small script, and the images it shows. A plain document
  needs no bundler, so it builds in milliseconds; Vite loads only for one
  that imports its own components. Either way the script runs once in Node
  first, so a component that would fail in the reader's browser fails here.
*/

/** dist/app, beside the built CLI. */
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "app")
const GENERATOR = 'name="generator" content="lighttable"'

const hashed = (name: string, content: string | Uint8Array) => {
  const { name: stem, ext } = path.parse(name)
  return `${stem}-${createHash("sha256").update(content).digest("hex").slice(0, 8)}${ext}`
}

const dataOf = (bundle: Bundle) => `JSON.parse(${JSON.stringify(JSON.stringify(bundle))})`

/** The document as a classic script that hands itself to the app. React comes from the app, so a page holds one copy. */
async function scriptOf({ bundle, code, imports, entry }: Resolved): Promise<Bundled> {
  if (!imports) return { js: `Lighttable.mount((function () {\n${code}})(Lighttable.jsx).default, ${dataOf(bundle)})\n`, css: "", files: new Map() }
  return bundleDocument(entry, code, dataOf(bundle))
}

async function renderOnce(js: string, { entry }: Bundle) {
  const { render } = (await import(path.join(APP, "check.js"))) as { render: (script: string) => string }
  try {
    render(js)
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0]!
    throw new BuildError(message.startsWith(`${entry}:`) ? message : `${entry}: this document does not render: ${message}`)
  }
}

/** A build empties its folder first, so it only takes one that is empty or that an earlier build made. */
function checkOut(out: string) {
  if (!existsSync(out) || readdirSync(out).length === 0) return
  const page = path.join(out, "index.html")
  if (!existsSync(page) || !readFileSync(page, "utf8").includes(GENERATOR)) throw new UsageError(`${out} holds files no lighttable build wrote, and a build would delete them. Choose another --out.`)
}

export async function buildDocument(doc: string, out = path.join(doc, OUT_DIR), { dev = false }: { dev?: boolean } = {}): Promise<Resolved> {
  checkOut(out)
  const resolved = resolve(doc)
  const { js, css, files: assets } = await scriptOf(resolved)
  await renderOnce(js, resolved.bundle)

  const files = new Map<string, string | Uint8Array>(assets)
  const add = (name: string, content: string | Uint8Array) => {
    const target = hashed(name, content)
    files.set(target, content)
    return `./${target}`
  }
  const styles = [add("app.css", readFileSync(path.join(APP, "app.css"))), ...(css ? [add("document.css", css)] : [])]
  const scripts = [add("app.js", readFileSync(path.join(APP, "app.js"))), add("document.js", js)]
  // The one place the dev script is named. A build never reaches it.
  if (dev) scripts.push(add("dev.js", readFileSync(path.join(APP, "dev.js"))))
  const title = resolved.bundle.title.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  const page = readFileSync(path.join(APP, "index.html"), "utf8")
    .replace("<!--title-->", () => title)
    .replace("<!--head-->", () => [...styles.map((href) => `<link rel="stylesheet" href="${href}" />`), ...scripts.map((src) => `<script defer src="${src}"></script>`)].join("\n    "))

  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  for (const [name, content] of files) writeFileSync(path.join(out, name), content)
  cpSync(path.join(APP, "fonts"), path.join(out, "fonts"), { recursive: true })
  if (resolved.media.size) mkdirSync(path.join(out, "media"))
  for (const [target, source] of resolved.media) copyFileSync(source, path.join(out, target))
  // Last, so a page never names a file that is not there yet.
  writeFileSync(path.join(out, "index.html"), page)
  return resolved
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".txt": "text/plain; charset=utf-8" }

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
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(readFileSync(file))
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
      writeFileSync(path.join(out, "index.html"), `<!doctype html><meta ${GENERATOR}><title>Lighttable</title><pre style="font:14px/1.6 monospace;padding:24px;white-space:pre-wrap">${first.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre><script>new EventSource("/__events").addEventListener("reload", () => location.reload())</script>`)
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
