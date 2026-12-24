import react from "@vitejs/plugin-react"
import { createHash } from "node:crypto"
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { normalizePath, type InlineConfig, type Plugin, type ViteDevServer } from "vite"
import { PACKET_DATA_FILES } from "../kit/packet"
import type { RepoMapData } from "../types/map.ts"
import { UsageError } from "./args"
import { diagramTypes } from "./diagram"
import { selectPackets } from "./reviews"

/*
  The Vite app the CLI runs, with no config in the reviews dir. Vite's root
  is this package's dist/app, so the shell and its dependencies resolve from
  this package wherever it is installed. Packets live outside that root and
  reach the app through one virtual module that lists them. "@chhoumann/lighttable"
  and its stylesheet are aliased to this package's own dist, and React and
  @ui-sdk are deduped to the copies beside it, so the shell and every packet
  share one React and one lighttable module whatever the install layout.
*/

/** The package root: dist/cli.js sits one level below it. */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const APP_ROOT = path.join(PACKAGE_ROOT, "dist", "app")
const VIRTUAL = "virtual:lighttable/packets"
const RESOLVED = `\0${VIRTUAL}`
const MAP_VIRTUAL = "virtual:lighttable/map"
const MAP_RESOLVED = `\0${MAP_VIRTUAL}`
/** The whole-repo map's page in dist/app; `lighttable map --out` writes it as index.html. */
export const MAP_PAGE = "map.html"
/** Screenshots and short recordings a journey screen, the brief or a walkthrough media block shows. */
const SCREEN = /\.(?:webp|png|jpe?g|avif|gif|svg|mp4|webm)$/i
const LOG = /\.log$/
const PROJECTION = /\.json$/
/** Imports a packet may make that must resolve to the copy the shell uses. */
const SHARED = ["react", "react-dom", "@ui-sdk/core", "@ui-sdk/react", "lucide-react"]

const PNG_SIGNATURE = "89504e470d0a1a0a"

/** A PNG's width and height from its header, or null for any other file. */
function pngSize(file: string): [width: number, height: number] | null {
  const header = Buffer.alloc(24)
  const fd = openSync(file, "r")
  try {
    if (readSync(fd, header, 0, 24, 0) < 24 || header.toString("hex", 0, 8) !== PNG_SIGNATURE) return null
  } finally {
    closeSync(fd)
  }
  return [header.readUInt32BE(16), header.readUInt32BE(20)]
}

/**
 * Imports that register the renderer of every diagram type the packets draw, so a build's diagrams render in the first
 * paint. Only a build gets them: dev would find these dependencies late and reload the page to optimize them.
 */
function diagramRenderers(packets: { dir: string }[]): string[] {
  const types = new Set(packets.flatMap(({ dir }) => {
    const file = path.join(dir, "data", PACKET_DATA_FILES.walkthrough)
    return existsSync(file) ? diagramTypes(readFileSync(file, "utf8")) : []
  }))
  if (types.size === 0) return []
  const names = [...types].sort()
  return ['import { register } from "pele/lazy"', ...names.map((type, i) => `import d${i} from ${JSON.stringify(`pele/diagrams/${type}`)}`), `register(${names.map((_, i) => `d${i}`).join(", ")})`]
}

/**
 * The virtual module's source, as imports: each packet's data/*.json files, its index.tsx when it has one, its
 * screens/ images and recordings with its PNGs' sizes, its receipts/ logs and probe snapshots, its projections/
 * comparisons and its traces/ excerpts.
 */
function packetsModule(dir: string, only: string | undefined, building: boolean): string {
  const selected = selectPackets(dir, only)
  const lines = building ? diagramRenderers(selected) : []
  const entries: string[] = []
  selected.forEach((packet, i) => {
    if (packet.entry) lines.push(`import * as p${i} from ${JSON.stringify(packet.entry)}`)
    const data = Object.entries(PACKET_DATA_FILES).filter(([, file]) => existsSync(path.join(packet.dir, "data", file)))
    data.forEach(([key, file]) => lines.push(`import p${i}d_${key} from ${JSON.stringify(path.join(packet.dir, "data", file))}`))
    const dataFields = data.map(([key]) => `${key}: p${i}d_${key}`).join(", ")
    const screensDir = path.join(packet.dir, "screens")
    const screens = existsSync(screensDir) ? readdirSync(screensDir).filter((file) => SCREEN.test(file)).sort() : []
    screens.forEach((file, j) => lines.push(`import p${i}s${j} from ${JSON.stringify(path.join(screensDir, file))}`))
    const urls = screens.map((file, j) => `${JSON.stringify(file)}: p${i}s${j}`).join(", ")
    const sizes = Object.fromEntries(screens.flatMap((file) => {
      const size = pngSize(path.join(screensDir, file))
      return size ? [[file, size]] : []
    }))
    const logsDir = path.join(packet.dir, "receipts")
    const logs = existsSync(logsDir) ? readdirSync(logsDir).filter((file) => LOG.test(file)).sort() : []
    // A log is fetched when its drawer opens, so it ships as a file, not in the bundle.
    logs.forEach((file, j) => lines.push(`import p${i}l${j} from ${JSON.stringify(`${path.join(logsDir, file)}?url`)}`))
    const logUrls = logs.map((file, j) => `${JSON.stringify(file.replace(LOG, ""))}: p${i}l${j}`).join(", ")
    const probesDir = path.join(logsDir, "probes")
    const probes = existsSync(probesDir) ? readdirSync(probesDir).sort() : []
    // A probe loads as its raw text when the reader opens it: fetching its file would get the dev server's transform of it.
    const probeLoaders = probes.map((file) => `${JSON.stringify(`receipts/probes/${file}`)}: () => import(${JSON.stringify(`${path.join(probesDir, file)}?raw`)}).then((m) => m.default)`).join(", ")
    const projectionsDir = path.join(packet.dir, "projections")
    const comparisons = existsSync(projectionsDir) ? readdirSync(projectionsDir).filter((file) => PROJECTION.test(file)).sort() : []
    // A stripped comparison is fetched when its drawer opens, like a log.
    comparisons.forEach((file, j) => lines.push(`import p${i}x${j} from ${JSON.stringify(`${path.join(projectionsDir, file)}?url`)}`))
    const projectionUrls = comparisons.map((file, j) => `${JSON.stringify(file.replace(PROJECTION, ""))}: p${i}x${j}`).join(", ")
    const tracesDir = path.join(packet.dir, "traces")
    const traces = existsSync(tracesDir) ? readdirSync(tracesDir).sort() : []
    // A trace excerpt is fetched when its drawer opens, like a log.
    traces.forEach((file, j) => lines.push(`import p${i}t${j} from ${JSON.stringify(`${path.join(tracesDir, file)}?url`)}`))
    const traceUrls = traces.map((file, j) => `${JSON.stringify(`traces/${file}`)}: p${i}t${j}`).join(", ")
    entries.push(
      `{ id: ${JSON.stringify(packet.slug)}, module: ${packet.entry ? `p${i}` : "null"}, data: { ${dataFields} }, screens: { ${urls} }, screenSizes: ${JSON.stringify(sizes)}, logs: { ${logUrls} }, probes: { ${probeLoaders} }, projections: { ${projectionUrls} }, traces: { ${traceUrls} } }`,
    )
  })
  return [...lines, `export const standalone = ${JSON.stringify(only ?? null)}`, `export const packets = [${entries.join(", ")}]`, ""].join("\n")
}

/** Serves the packet list, and in dev rebuilds it when a packet, an index.tsx, a data file, a screen or an evidence file comes or goes. */
function packetsPlugin(dir: string, only: string | undefined): Plugin {
  let building = false
  return {
    name: "lighttable:packets",
    configResolved: (config) => void (building = config.command === "build"),
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : undefined),
    load: (id) => (id === RESOLVED ? packetsModule(dir, only, building) : undefined),
    configureServer(server: ViteDevServer) {
      server.watcher.add(dir)
      const changed = (file: string) => {
        const parts = path.relative(dir, file).split(path.sep)
        if (parts[0] === ".." || path.isAbsolute(parts[0] ?? "")) return
        const listed =
          parts.length === 1 ||
          (parts.length === 2 && (parts[1] === "index.tsx" || parts[1] === "data")) ||
          (parts.length === 3 && ["data", "screens", "receipts", "projections", "traces"].includes(parts[1]!)) ||
          (parts.length === 4 && parts[1] === "receipts" && parts[2] === "probes")
        if (!listed) return
        const module = server.moduleGraph.getModuleById(RESOLVED)
        if (module) server.moduleGraph.invalidateModule(module)
        server.ws.send({ type: "full-reload" })
      }
      for (const event of ["add", "unlink", "addDir", "unlinkDir"] as const) server.watcher.on(event, changed)
    },
  }
}

/** The Latin files of the two fonts styles.css declares with font-display: optional. */
const FONT_PRELOADS = ["inter-latin-opsz-normal.woff2", "jetbrains-mono-latin-wght-normal.woff2"]

/**
 * Preloads the fonts so they arrive within optional's short block period and the first paint
 * already uses them. The build resolves the relative href to the same hashed asset the CSS loads;
 * the dev server serves dist/fonts, outside its root, only through /@fs/.
 */
function fontPreloads(): Plugin {
  let dev = false
  return {
    name: "lighttable:font-preloads",
    configResolved: (config) => void (dev = config.command === "serve"),
    transformIndexHtml: {
      order: "pre",
      handler: () =>
        FONT_PRELOADS.map((file) => ({
          tag: "link",
          injectTo: "head",
          attrs: { rel: "preload", href: dev ? `/@fs${normalizePath(path.join(PACKAGE_ROOT, "dist", "fonts", file))}` : `../fonts/${file}`, as: "font", type: "font/woff2", crossorigin: true },
        })),
    },
  }
}

/**
 * In `lighttable dev` only, adds dist/app/dev-annotations.js to the page, which mounts the Agentation
 * toolbar for annotating elements for an agent. `apply: "serve"` keeps the plugin out of build and
 * preview, and index.html never names the file, so no build can bundle it.
 */
function agentationDev(): Plugin {
  return {
    name: "lighttable:agentation",
    apply: "serve",
    config: () => ({ optimizeDeps: { include: ["agentation"] } }),
    transformIndexHtml: () => [{ tag: "script", attrs: { type: "module", src: "./dev-annotations.js" }, injectTo: "body" }],
  }
}

/**
 * DataSpecimen highlights only JSON, in its own CSS-variables theme, on Shiki's default JavaScript engine. @pierre/diffs
 * reaches Shiki's catalog of every grammar, two catalogs of stock themes, its Highlights backend and Shiki's WASM engine
 * through dynamic imports, so a build shipped ~400 chunks no review can load. In a build, the grammar catalog holds JSON
 * alone, the theme catalogs are empty, and the unused backend and engine fail if loaded. Pierre names a language or
 * theme it cannot find, which is the cue to add it here.
 */
function trimHighlighter(): Plugin {
  const LANGS = "\0lighttable:shiki-langs"
  const NO_THEMES = "\0lighttable:no-themes"
  const UNUSED = "\0lighttable:unused-highlighter"
  let json = ""
  return {
    name: "lighttable:trim-highlighter",
    apply: "build",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!importer?.split(path.sep).join("/").includes("/@pierre/diffs/")) return undefined
      if (source === "shiki/langs") {
        const catalog = await this.resolve(source, importer)
        const grammar = catalog && (await this.resolve("@shikijs/langs/json", catalog.id))
        if (!grammar) throw new Error("Could not resolve Shiki's JSON grammar from @pierre/diffs.")
        json = grammar.id
        return LANGS
      }
      if (source === "@pierre/theming/themes" || source === "@pierre/highlights/themes/loader") return NO_THEMES
      if (source === "./backends/highlights.js" || source === "shiki/wasm") return UNUSED
      return undefined
    },
    load(id) {
      if (id === LANGS) return `export const bundledLanguages = { json: () => import(${JSON.stringify(json)}) }`
      if (id === NO_THEMES) return "export const themes = { getTheme: () => undefined }"
      if (id === UNUSED) return 'throw new Error("This build carries Shiki\'s JavaScript engine only.")'
      return undefined
    },
  }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** One cache per folder the app reads, outside it and outside this package, so neither gains files. */
function cacheDir(dir: string): string {
  return path.join(tmpdir(), "lighttable-vite", createHash("sha256").update(dir).digest("hex").slice(0, 16))
}

/** What the review app and the map app share: dist/app as the root, the kit's plugins, and one copy of React and lighttable. */
function shellConfig({ page, cacheFor, plugins, allow, outDir }: { page: string; cacheFor: string; plugins: Plugin[]; allow: string[]; outDir?: string }): InlineConfig {
  if (!existsSync(path.join(APP_ROOT, page))) throw new Error(`${APP_ROOT}/${page} is missing. Build lighttable first.`)
  return {
    configFile: false,
    root: APP_ROOT,
    base: "./",
    publicDir: false,
    cacheDir: cacheDir(cacheFor),
    logLevel: "warn",
    clearScreen: false,
    // dist/ is prebuilt, and Fast Refresh around the shell's entry would re-run it on every packet edit instead of reloading.
    plugins: [react({ exclude: [/\/node_modules\//, new RegExp(`^${escapeRegExp(path.join(PACKAGE_ROOT, "dist") + path.sep)}`)] }), ...plugins, fontPreloads(), agentationDev(), trimHighlighter()],
    resolve: {
      alias: [
        { find: /^@chhoumann\/lighttable$/, replacement: path.join(PACKAGE_ROOT, "dist", "index.js") },
        { find: /^@chhoumann\/lighttable\/styles\.css$/, replacement: path.join(PACKAGE_ROOT, "dist", "styles.css") },
      ],
      dedupe: SHARED,
    },
    optimizeDeps: { entries: [path.join(APP_ROOT, page)] },
    server: { fs: { allow } },
    // A packet author cannot shrink the kit, so a chunk-size warning would only be noise.
    build: {
      outDir,
      emptyOutDir: true,
      target: "es2023",
      reportCompressedSize: false,
      chunkSizeWarningLimit: Number.POSITIVE_INFINITY,
      ...(page === "index.html" ? {} : { rolldownOptions: { input: path.join(APP_ROOT, page) } }),
    },
  }
}

export function appConfig({ dir, only, outDir }: { dir: string; only: string | undefined; outDir?: string }): InlineConfig {
  return shellConfig({ page: "index.html", cacheFor: dir, plugins: [packetsPlugin(dir, only)], allow: [PACKAGE_ROOT, dir], outDir })
}

/**
 * Serves the map as data, never the repo's files: the page imports one virtual module that holds it. In
 * `lighttable map` each page load reads the repo again, so a reload shows the code as it is now, and a change to
 * a `watch` file, such as the enrichment, reloads the page itself. The server answers / with the map page.
 */
function mapPlugin(read: () => RepoMapData, watch: readonly string[]): Plugin {
  let dev: ViteDevServer | undefined
  const invalidate = () => {
    const module = dev?.moduleGraph.getModuleById(MAP_RESOLVED)
    if (module) dev!.moduleGraph.invalidateModule(module)
  }
  return {
    name: "lighttable:map",
    resolveId: (id) => (id === MAP_VIRTUAL ? MAP_RESOLVED : undefined),
    load: (id) => (id === MAP_RESOLVED ? `export const map = ${JSON.stringify(read())}` : undefined),
    configureServer(server) {
      dev = server
      server.middlewares.use((req, _res, next) => {
        if (req.url === "/" || req.url?.startsWith("/?")) req.url = `/${MAP_PAGE}${req.url.slice(1)}`
        next()
      })
      if (!watch.length) return
      server.watcher.add([...watch])
      const watched = new Set(watch.map((file) => path.resolve(file)))
      const changed = (file: string) => {
        if (!watched.has(path.resolve(file))) return
        invalidate()
        server.ws.send({ type: "full-reload" })
      }
      for (const event of ["add", "change", "unlink"] as const) server.watcher.on(event, changed)
    },
    transformIndexHtml: invalidate,
  }
}

/** The map app over `root`, whose map `read` builds. Nothing from the repo but that data reaches the page, so a build holds no local path. */
export function mapConfig({ root, read, outDir, watch = [] }: { root: string; read: () => RepoMapData; outDir?: string; watch?: readonly string[] }): InlineConfig {
  return shellConfig({ page: MAP_PAGE, cacheFor: root, plugins: [mapPlugin(read, watch)], allow: [PACKAGE_ROOT], outDir })
}

/** Waits for Ctrl-C, then closes the server. */
export function serveUntilInterrupted(close: () => Promise<void>): Promise<number> {
  return new Promise((resolve) => {
    const stop = () => void close().then(() => resolve(0))
    process.once("SIGINT", stop)
    process.once("SIGTERM", stop)
  })
}

/**
 * A path with every symlink resolved, also one that does not exist yet: its nearest existing folder's real path,
 * then the rest. The native realpath also spells each existing name as the disk does, so on a case-insensitive
 * volume `Project` and `project` come out the same.
 */
function realPath(target: string): string {
  const missing: string[] = []
  let existing = path.resolve(target)
  while (!existsSync(existing)) {
    missing.unshift(path.basename(existing))
    existing = path.dirname(existing)
  }
  return path.join(realpathSync.native(existing), ...missing)
}

/** `child` is `parent` or under it. A name that only starts with two dots, such as `..generated`, is under it. */
const inside = (child: string, parent: string) => {
  const relative = path.relative(parent, child)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/**
 * Refuses an output dir whose emptying would delete `dir` or the working directory. Paths compare with symlinks
 * resolved, so an alias of either is refused too. `readOnly` also refuses an output dir inside `dir`, for a command
 * that writes nothing there. `keep` names more inputs the build reads, such as an enrichment file, which the output
 * dir may neither hold nor be.
 */
export function checkOutDir(
  outDir: string,
  dir: string,
  { readOnly = false, what = "the reviews dir", keep = [] }: { readOnly?: boolean; what?: string; keep?: readonly { path: string; what: string }[] } = {},
): void {
  const [out, source, cwd] = [outDir, dir, process.cwd()].map(realPath) as [string, string, string]
  if (inside(source, out) || inside(cwd, out)) {
    throw new UsageError(`--out ${outDir} would be emptied before the build, and it holds ${inside(source, out) ? `${what} ${dir}` : "the working directory"}.`)
  }
  if (readOnly && inside(out, source)) throw new UsageError(`--out ${outDir} is inside ${what} ${dir}, which lighttable map only reads. Build the map outside it.`)
  for (const input of keep) {
    // A symlink is two files: the link the reader named, in its real folder, and what it points at. Emptying --out may delete neither.
    const entry = path.join(realPath(path.dirname(path.resolve(input.path))), path.basename(input.path))
    for (const kept of new Set([entry, realPath(input.path)])) {
      if (inside(out, kept)) throw new UsageError(`--out ${outDir} is ${input.what} ${input.path}, or inside it. Build the map somewhere else.`)
      if (inside(kept, out)) throw new UsageError(`--out ${outDir} would be emptied before the build, and it holds ${input.what} ${input.path}. Build the map somewhere else.`)
    }
  }
}

export function defaultOutDir(dir: string): string {
  return path.join(dir, "dist")
}
