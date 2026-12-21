import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { git } from "../git.ts"
import type { FileEdge, RepoGroup } from "../types/map.ts"
import { IMPORT_KINDS } from "../types/vocab.ts"
import type { LanguageAdapter, Workspace } from "./adapter.ts"
import { typescriptAdapter } from "./adapters/typescript.ts"
import type { Partition } from "./analyze.ts"

/*
  Layer 1 of `lighttable map`: which files a repo holds, what each imports,
  and the zero-config grouping of files into folder modules. It only reads:
  git runs without optional locks, so it never refreshes the index, and
  nothing is written into the mapped folder.
*/

const ADAPTERS: readonly LanguageAdapter[] = [typescriptAdapter]

/** Folders a walk outside git skips: dependencies, VCS data and build output. */
const SKIPPED_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"])

/** Tests, declarations and stories: code about the product rather than the product, left out of every module. */
const EXCLUDED = [/\.(?:test|spec|stories)\.[^/]+$/, /\.d\.[cm]?ts$/, /(?:^|\/)(?:__tests__|__mocks__|tests?)\//]

/** The folders a source root may be, and the share of source files that makes one primary. */
const SOURCE_ROOTS = ["src", "app", "lib"]
const SOURCE_ROOT_SHARE = 0.7

/** A child folder big enough to stand as its own module: more than one file, or one file of real size. */
const SPLIT_FILES = 2
const SPLIT_LOC = 150

export interface ExtractedSource {
  path: string
  loc: number
  exports: string[]
}

export interface Extraction {
  /** The mapped folder, absolute with symlinks resolved. */
  root: string
  adapters: string[]
  files: ExtractedSource[]
  fileEdges: FileEdge[]
  workspaces: Workspace[]
  sourceRoot: string
  entry: { files: string[]; rules: string[] }
  excludedFiles: number
  unresolvedImports: number
}

const posix = (file: string) => file.split(path.sep).join("/")
const dirOf = (file: string) => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".")
const join = (dir: string, child: string) => (dir === "." ? child : `${dir}/${child}`)
const within = (file: string, dir: string) => dir === "." || file.startsWith(`${dir}/`)

/** Every file in the folder: in git, the tracked and untracked files .gitignore keeps; elsewhere, a walk past dependencies and build output. */
export function discoverFiles(root: string): string[] {
  const listed = git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])
  // A tracked file deleted in the worktree is still in the index.
  if (listed !== null) return [...new Set(listed.split("\0").filter(Boolean))].filter((file) => existsSync(path.join(root, file))).sort()
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(file)
      } else if (entry.isFile()) found.push(file)
    }
  }
  walk(".")
  return found.sort()
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return undefined
  }
}

type PackageJson = { name?: unknown; workspaces?: unknown; bin?: unknown; main?: unknown; module?: unknown; browser?: unknown; exports?: unknown; scripts?: unknown }
const packageJson = (root: string, dir: string) => (readJson(path.join(root, dir, "package.json")) ?? {}) as PackageJson

/** The `packages:` list of a pnpm-workspace.yaml: one quoted or bare glob per `- ` line. */
function pnpmGlobs(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => /^packages:\s*$/.test(line))
  if (start === -1) return []
  const globs: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:#.*)?$/.test(line)) continue
    const item = /^\s+-\s*(["']?)(.+?)\1\s*(?:#.*)?$/.exec(line)
    if (!item) break
    globs.push(item[2]!)
  }
  return globs
}

const globRegExp = (glob: string) =>
  new RegExp(`^${glob.replace(/^\.\//, "").replace(/\/$/, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*")}$`)

/** Workspace packages from pnpm-workspace.yaml or package.json `workspaces`: each folder they match that holds a package.json. */
export function findWorkspaces(root: string, files: readonly string[]): Workspace[] {
  const pnpm = path.join(root, "pnpm-workspace.yaml")
  const declared = packageJson(root, ".").workspaces
  const globs = existsSync(pnpm)
    ? pnpmGlobs(readFileSync(pnpm, "utf8"))
    : Array.isArray(declared)
      ? declared
      : Array.isArray((declared as { packages?: unknown } | undefined)?.packages)
        ? (declared as { packages: unknown[] }).packages
        : []
  const patterns = globs.filter((glob): glob is string => typeof glob === "string")
  const include = patterns.filter((glob) => !glob.startsWith("!")).map(globRegExp)
  const exclude = patterns.filter((glob) => glob.startsWith("!")).map((glob) => globRegExp(glob.slice(1)))
  if (!include.length) return []
  return files
    .filter((file) => file.endsWith("/package.json"))
    .map(dirOf)
    .filter((dir) => include.some((glob) => glob.test(dir)) && !exclude.some((glob) => glob.test(dir)))
    .map((dir) => {
      const name = packageJson(root, dir).name
      return { name: typeof name === "string" ? name : dir, dir }
    })
}

/** The folder most source files sit in, when it holds at least 70% of them; else the root. */
function primaryRoot(files: readonly string[]): string {
  const found = SOURCE_ROOTS.find((dir) => files.filter((file) => within(file, dir)).length >= SOURCE_ROOT_SHARE * files.length)
  return found ?? "."
}

const ENTRY_NAMES = /^(?:main|cli|server)\.[^.]+$/
const INDEX = /^index\.[^.]+$/
const CONFIG = /\.config\.[^.]+$/

export const ENTRY_RULES = [
  "A file package.json names in bin, main, module, browser or exports",
  "A script an HTML page loads",
  "A file a package.json script runs",
  "A file named main, cli or server, or an index file at the root, the source root or a workspace package",
  "A tool config file, named *.config.*",
]

/** Every string in a package.json `exports` or `bin` value, however nested. */
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []

/** The files nothing needs to import, by the rules in ENTRY_RULES, among `sources`. */
function entryFiles(root: string, all: readonly string[], sources: ReadonlySet<string>, sourceRoot: string, workspaces: readonly Workspace[], resolve: (from: string, request: string) => string | undefined): string[] {
  const entries = new Set<string>()
  const add = (file: string | undefined) => {
    if (file !== undefined && sources.has(file)) entries.add(file)
  }
  const packages = [".", ...workspaces.map((workspace) => workspace.dir)]
  for (const dir of packages) {
    const pkg = packageJson(root, dir)
    for (const target of [...strings(pkg.bin), ...strings(pkg.main), ...strings(pkg.module), ...strings(pkg.browser), ...strings(pkg.exports)]) add(posix(path.normalize(join(dir, target))))
    for (const script of strings(pkg.scripts)) for (const word of script.split(/\s+/)) add(posix(path.normalize(join(dir, word.replace(/^["']|["']$/g, "")))))
  }
  for (const page of all.filter((file) => file.endsWith(".html"))) {
    const html = readFileSync(path.join(root, page), "utf8")
    for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      if (/^[a-z]+:|^\/\//i.test(src!)) continue
      // A script's src is a URL: from the root when it starts with /, else from the page, never a package name.
      add(src!.startsWith("/") ? resolve("index.html", `.${src}`) : resolve(page, src!.startsWith(".") ? src! : `./${src}`))
    }
  }
  const roots = new Set([".", sourceRoot, ...packages, ...workspaces.map((workspace) => join(workspace.dir, "src"))])
  for (const file of sources) {
    const name = file.slice(file.lastIndexOf("/") + 1)
    if (ENTRY_NAMES.test(name) || CONFIG.test(name) || (INDEX.test(name) && roots.has(dirOf(file)))) entries.add(file)
  }
  return [...entries].sort()
}

/** Reads the folder: its source files, each resolved import between them, its workspaces, source root and entry files. */
export function extract(dir: string): Extraction {
  const root = realpathSync(dir)
  if (!statSync(root).isDirectory()) throw new Error(`${dir} is not a folder.`)
  const all = discoverFiles(root)
  const adapters = ADAPTERS.map((adapter) => ({ adapter, files: all.filter((file) => adapter.extensions.some((extension) => file.endsWith(extension))) }))
  const candidates = adapters.flatMap(({ files }) => files)
  const kept = (file: string) => !EXCLUDED.some((rule) => rule.test(file))
  const workspaces = findWorkspaces(root, all)
  const read = adapters.flatMap(({ adapter, files }) => adapter.extract({ root, workspaces }, files.filter(kept)))
  const sources = new Set(read.map((file) => file.path))
  const order = new Map(IMPORT_KINDS.map((kind, i) => [kind, i]))
  const fileEdges: FileEdge[] = read
    .flatMap((file) => file.imports.filter((item) => sources.has(item.target) && item.target !== file.path).map((item) => ({ sourceFile: file.path, targetFile: item.target, kind: item.kind, symbols: item.symbols })))
    .sort((a, b) => (a.sourceFile < b.sourceFile ? -1 : a.sourceFile > b.sourceFile ? 1 : a.targetFile < b.targetFile ? -1 : a.targetFile > b.targetFile ? 1 : order.get(a.kind)! - order.get(b.kind)!))
  // One file can import another twice under one kind, through two specifiers: one edge, every symbol.
  const merged: FileEdge[] = []
  for (const edge of fileEdges) {
    const last = merged.at(-1)
    if (last && last.sourceFile === edge.sourceFile && last.targetFile === edge.targetFile && last.kind === edge.kind) {
      for (const symbol of edge.symbols) if (!last.symbols.includes(symbol)) last.symbols.push(symbol)
    } else merged.push({ ...edge, symbols: [...edge.symbols] })
  }
  // Symbols in one order whatever order the imports came in, so the same code always reads the same.
  for (const edge of merged) edge.symbols.sort()
  const sourceRoot = workspaces.length ? "." : primaryRoot([...sources])
  // A page's module script resolves as a JavaScript import does.
  const resolveScript = (from: string, request: string) => typescriptAdapter.resolve({ root, workspaces }, from, request)
  return {
    root,
    adapters: ADAPTERS.map((adapter) => adapter.id),
    files: read.map(({ path: file, loc, exports }) => ({ path: file, loc, exports })),
    fileEdges: merged,
    workspaces,
    sourceRoot,
    entry: { files: entryFiles(root, all, sources, sourceRoot, workspaces, resolveScript), rules: ENTRY_RULES },
    excludedFiles: candidates.length - read.length,
    unresolvedImports: read.reduce((sum, file) => sum + file.unresolved, 0),
  }
}

/* Grouping */

interface Draft {
  id: string
  label: string
  group: string
  /** The folder its files sit under. */
  dir: string
  files: { path: string; loc: number }[]
  loc: number
}

const draft = (id: string, label: string, group: string, dir: string, files: Draft["files"]): Draft => ({ id, label, group, dir, files, loc: files.reduce((sum, file) => sum + file.loc, 0) })

/** The folder a file's group covers: its workspace package, else the source root's child folder, else its top-level folder, else the root. */
function groupDir(file: string, sourceRoot: string, workspaces: readonly Workspace[]): string {
  const workspace = workspaces.filter((item) => within(file, item.dir)).sort((a, b) => b.dir.length - a.dir.length)[0]
  if (workspace) return workspace.dir
  const base = sourceRoot !== "." && within(file, sourceRoot) ? sourceRoot : "."
  const rest = base === "." ? file : file.slice(base.length + 1)
  return rest.includes("/") ? join(base, rest.slice(0, rest.indexOf("/"))) : base
}

/**
 * A module's child folders that stand on their own, and one `<dir>/core`
 * module with the files directly in it and the folders too small to. A
 * module whose files all sit in one child folder first moves down into it.
 */
function split(module: Draft, taken: ReadonlySet<string>): Draft[] {
  let dir = module.dir
  const childOf = (file: string) => {
    const rest = dir === "." ? file : file.slice(dir.length + 1)
    return rest.includes("/") ? rest.slice(0, rest.indexOf("/")) : undefined
  }
  for (let only = childOf(module.files[0]!.path); only !== undefined && module.files.every((file) => childOf(file.path) === only); only = childOf(module.files[0]!.path)) dir = join(dir, only)
  const buckets = new Map<string, Draft["files"]>()
  const rest: Draft["files"] = []
  for (const file of module.files) {
    const child = childOf(file.path)
    if (child === undefined) rest.push(file)
    else buckets.set(child, [...(buckets.get(child) ?? []), file])
  }
  const parts: Draft[] = []
  for (const [child, files] of [...buckets].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (files.length >= SPLIT_FILES || files.reduce((sum, file) => sum + file.loc, 0) >= SPLIT_LOC) parts.push(draft(join(dir, child), join(dir, child), module.group, join(dir, child), files))
    else rest.push(...files)
  }
  if (rest.length) {
    // A child folder may itself be named core, core-2 and so on: the core module takes the first id no other module has.
    const used = new Set([...taken, ...parts.map((part) => part.id)])
    let id = join(dir, "core")
    for (let n = 2; used.has(id); n++) id = join(dir, `core-${n}`)
    parts.push(draft(id, `${dir === "." ? "root" : dir} (core)`, module.group, dir, rest))
  }
  return parts
}

/**
 * The default projection: one module per group, then the largest module
 * split into its child folders, again and again, while the map stays within
 * `maxModules`. A split that would pass it ends the splitting, so a smaller
 * module never splits while a larger one stays whole.
 */
export function folderPartition(extraction: Pick<Extraction, "files" | "sourceRoot" | "workspaces">, maxModules: number): Partition {
  const { files, sourceRoot, workspaces } = extraction
  const byGroup = new Map<string, Draft["files"]>()
  for (const file of files) {
    const dir = groupDir(file.path, sourceRoot, workspaces)
    byGroup.set(dir, [...(byGroup.get(dir) ?? []), file])
  }
  const groups: RepoGroup[] = [...byGroup.keys()].sort().map((dir) => ({ id: dir, label: workspaces.find((item) => item.dir === dir)?.name ?? (dir === "." ? "root" : dir) }))
  let modules = groups.map((group) => draft(group.id, group.label, group.id, group.id, byGroup.get(group.id)!))
  const whole = new Set<string>()
  for (;;) {
    const largest = modules.filter((module) => !whole.has(module.id)).sort((a, b) => b.loc - a.loc || (a.id < b.id ? -1 : 1))[0]
    if (!largest) break
    const parts = split(largest, new Set(modules.filter((module) => module !== largest).map((module) => module.id)))
    if (parts.length < 2) {
      whole.add(largest.id)
      continue
    }
    if (modules.length - 1 + parts.length > maxModules) break
    modules = modules.flatMap((module) => (module === largest ? parts : [module]))
  }
  modules.sort((a, b) => (a.id < b.id ? -1 : 1))
  return {
    groups,
    modules: modules.map(({ id, label, group }) => ({ id, label, group })),
    moduleOf: new Map(modules.flatMap((module) => module.files.map((file) => [file.path, module.id] as const))),
  }
}
