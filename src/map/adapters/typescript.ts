import { readFileSync } from "node:fs"
import path from "node:path"
import { parseSync, type StaticExportEntry, type StaticImportEntry } from "oxc-parser"
import { ResolverFactory } from "oxc-resolver"
import type { ImportKind } from "../../types/map.ts"
import { physicalLines, type ExtractedImport, type LanguageAdapter, type RepoContext, type Workspace } from "../adapter.ts"

/*
  TypeScript and JavaScript, read with oxc: each file's static imports,
  re-exports, type-only imports, literal dynamic imports, `import('...')`
  types and literal `require('...')` calls, the exact symbols each takes, and
  its top-level exports. oxc-resolver resolves a specifier as the project's
  own tsconfig (paths, baseUrl, extends) would. A workspace package resolves
  from its own package.json (exports, then main, module or types), so a clean
  checkout with no node_modules maps the same as an installed one. A bare
  specifier that resolves nowhere in the repo is an external package and is
  left out.
*/

const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const

/** A request taken whole: the module namespace of `import * as`, `export * from`, `import()` and `require()`. */
const ALL = "*"

function importSymbol(entry: StaticImportEntry): string | undefined {
  switch (entry.importName.kind) {
    case "Name":
      return entry.importName.name ?? undefined
    case "Default":
      return "default"
    case "NamespaceObject":
      return ALL
    default:
      return undefined
  }
}

function reexportSymbol(entry: StaticExportEntry): string | undefined {
  switch (entry.importName.kind) {
    case "Name":
      return entry.importName.name ?? undefined
    case "All":
    case "AllButDefault":
      return ALL
    default:
      return undefined
  }
}

/** The text of a string literal or a template with no substitutions, else undefined: `import(name)` names no file we can know. */
function literal(source: string): string | undefined {
  const match = /^(["'`])(.*)\1$/s.exec(source.trim())
  if (!match || (match[1] === "`" && match[2]!.includes("${"))) return undefined
  return match[2]
}

const relative = (specifier: string) => specifier.startsWith(".") || specifier.startsWith("/")

function resolverFor(): ResolverFactory {
  return new ResolverFactory({
    tsconfig: "auto",
    extensions: [...EXTENSIONS, ".json"],
    // A .js specifier in TypeScript names the .ts file it compiles from.
    extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"], ".jsx": [".tsx", ".jsx"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
    conditionNames: ["source", "import", "module", "require", "node", "browser", "default"],
    mainFields: ["module", "main"],
    builtinModules: true,
  })
}

/** A resolved path relative to the root, or undefined when it is outside it or in node_modules. */
function inRepo(repo: RepoContext, resolved: string | undefined): string | undefined {
  if (!resolved) return undefined
  const target = path.relative(repo.root, resolved)
  if (target.startsWith("..") || path.isAbsolute(target) || target.split(path.sep).includes("node_modules")) return undefined
  return target.split(path.sep).join("/")
}

/** Every path a package.json `exports` value offers for `subpath`, in the order it lists them, whatever the condition. */
function exportTargets(exports: unknown, subpath: string): string[] {
  const conditions = (value: unknown): string[] =>
    typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(conditions) : value && typeof value === "object" ? Object.values(value).flatMap(conditions) : []
  const map = exports && typeof exports === "object" && !Array.isArray(exports) && Object.keys(exports).some((key) => key.startsWith(".")) ? (exports as Record<string, unknown>) : { ".": exports }
  if (subpath in map) return conditions(map[subpath])
  // A pattern such as "./utils/*": the longest prefix wins, and its match fills every * in the target.
  for (const [key, value] of Object.entries(map).sort(([a], [b]) => b.length - a.length)) {
    const star = key.indexOf("*")
    if (star === -1) continue
    const [before, after] = [key.slice(0, star), key.slice(star + 1)]
    if (subpath.length < before.length + after.length || !subpath.startsWith(before) || !subpath.endsWith(after)) continue
    const match = subpath.slice(before.length, subpath.length - after.length)
    return conditions(value).map((target) => target.replaceAll("*", match))
  }
  return []
}

/**
 * The source file a request for workspace package `workspace` names: its subpath through the package's `exports`,
 * or with none, its main, module or types for the package itself. undefined when nothing it offers is a source file.
 */
function resolveWorkspace(repo: RepoContext, resolver: ResolverFactory, sources: ReadonlySet<string>, workspace: Workspace, specifier: string): string | undefined {
  const manifest = path.join(repo.root, workspace.dir, "package.json")
  let pkg: { exports?: unknown; main?: unknown; module?: unknown; types?: unknown }
  try {
    pkg = JSON.parse(readFileSync(manifest, "utf8"))
  } catch {
    pkg = {}
  }
  const subpath = specifier === workspace.name ? "." : `.${specifier.slice(workspace.name.length)}`
  const targets =
    pkg.exports !== undefined ? exportTargets(pkg.exports, subpath) : subpath === "." ? [pkg.module, pkg.main, pkg.types, "."].filter((item): item is string => typeof item === "string") : [subpath]
  for (const target of targets) {
    const found = inRepo(repo, resolver.resolveFileSync(manifest, target.startsWith(".") ? target : `./${target}`).path)
    if (found !== undefined && sources.has(found)) return found
  }
  return undefined
}

/** The workspace package a bare specifier names, the longest name first so a scope never shadows a package inside it. */
const workspaceOf = (repo: RepoContext, specifier: string) =>
  repo.workspaces.filter((item) => specifier === item.name || specifier.startsWith(`${item.name}/`)).sort((a, b) => b.name.length - a.name.length)[0]

type Node = { type?: string; [key: string]: unknown }

/** Every node in an oxc ESTree, depth first. */
function* nodes(value: unknown): Generator<Node> {
  if (Array.isArray(value)) for (const item of value) yield* nodes(item)
  else if (value && typeof value === "object") {
    if (typeof (value as Node).type === "string") yield value as Node
    for (const child of Object.values(value)) if (child && typeof child === "object") yield* nodes(child)
  }
}

const named = (node: unknown, name: string) => (node as Node | undefined)?.type === "Identifier" && (node as Node).name === name
const stringOf = (node: unknown) => ((node as Node | undefined)?.type === "Literal" && typeof (node as Node).value === "string" ? ((node as Node).value as string) : undefined)

/**
 * The `import('...')` types and `require('...')` calls a file makes, which the module record leaves out. A file that
 * binds `require` to anything but createRequire's result calls something else by that name, so its calls count as nothing.
 */
function typesAndRequires(program: unknown): { types: { specifier: string; symbol: string }[]; requires: string[] } {
  const types: { specifier: string; symbol: string }[] = []
  const requires: string[] = []
  let shadowed = false
  for (const node of nodes(program)) {
    if (node.type === "TSImportType") {
      const specifier = stringOf(node.source)
      let qualifier = node.qualifier as Node | null
      while (qualifier?.type === "TSQualifiedName") qualifier = qualifier.left as Node
      if (specifier !== undefined) types.push({ specifier, symbol: typeof qualifier?.name === "string" ? qualifier.name : ALL })
    } else if (node.type === "CallExpression" && named(node.callee, "require") && (node.arguments as unknown[]).length === 1) {
      const specifier = stringOf((node.arguments as unknown[])[0])
      if (specifier !== undefined) requires.push(specifier)
    } else if (node.type === "VariableDeclarator" && named(node.id, "require")) {
      const init = node.init as Node | null
      const callee = init?.type === "CallExpression" ? (init.callee as Node) : undefined
      if (!(named(callee, "createRequire") || (callee?.type === "MemberExpression" && named(callee.property, "createRequire")))) shadowed = true
    } else if (((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && (node.params as unknown[]).some((param) => named(param, "require"))) || (typeof node.type === "string" && node.type.startsWith("Import") && named(node.local, "require"))) {
      shadowed = true
    }
  }
  return { types, requires: shadowed ? [] : requires }
}

export const typescriptAdapter: LanguageAdapter = {
  id: "typescript",
  extensions: EXTENSIONS,
  resolve: (repo, from, request) => inRepo(repo, resolverFor().resolveFileSync(path.join(repo.root, from), request.replace(/[?#].*$/, "")).path),
  extract(repo, files) {
    const resolver = resolverFor()
    const sources = new Set(files)
    return files.map((file) => {
      const absolute = path.join(repo.root, file)
      const source = readFileSync(absolute, "utf8")
      const parsed = parseSync(absolute, source)
      const { module } = parsed
      // Under verbatimModuleSyntax, `import { type X }` stays in the output as `import {}`, which still runs the module.
      const verbatim = resolver.findTsconfigSync(absolute)?.tsconfig.compilerOptions.verbatimModuleSyntax === true
      // One record per specifier and kind, its symbols in source order.
      const requests = new Map<string, { specifier: string; kind: ImportKind; symbols: string[] }>()
      const add = (specifier: string, kind: ImportKind, symbols: (string | undefined)[]) => {
        const key = `${kind}\0${specifier}`
        const request = requests.get(key) ?? { specifier, kind, symbols: [] }
        requests.set(key, request)
        for (const symbol of symbols) if (symbol !== undefined && !request.symbols.includes(symbol)) request.symbols.push(symbol)
      }
      for (const item of module.staticImports) {
        const types = item.entries.filter((entry) => entry.isType)
        const values = item.entries.filter((entry) => !entry.isType)
        const survives = verbatim && !values.length && types.length > 0 && !/^import\s+type\b/.test(source.slice(item.start, item.end))
        if (types.length) add(item.moduleRequest.value, survives ? "static" : "type", types.map(importSymbol))
        // An import with no bindings runs the module for its side effects.
        if (values.length || !item.entries.length) add(item.moduleRequest.value, "static", values.map(importSymbol))
      }
      const exports: string[] = []
      for (const item of module.staticExports) {
        const survives = verbatim && item.entries.every((entry) => entry.isType) && !/^export\s+type\b/.test(source.slice(item.start, item.end))
        for (const entry of item.entries) {
          const name = entry.exportName.kind === "Default" ? "default" : entry.exportName.kind === "Name" ? entry.exportName.name : null
          if (name && !exports.includes(name)) exports.push(name)
          if (entry.moduleRequest) add(entry.moduleRequest.value, entry.isType && !survives ? "type" : "reexport", [reexportSymbol(entry)])
        }
      }
      for (const item of module.dynamicImports) {
        const specifier = literal(source.slice(item.moduleRequest.start, item.moduleRequest.end))
        if (specifier !== undefined) add(specifier, "dynamic", [ALL])
      }
      // Reading the whole tree costs far more than the module record, so only a file that may hold either pays for it.
      if (/\b(?:import|require)\s*\(/.test(source)) {
        const { types, requires } = typesAndRequires(parsed.program)
        for (const { specifier, symbol } of types) add(specifier, "type", [symbol])
        for (const specifier of requires) add(specifier, "static", [ALL])
      }
      const imports: ExtractedImport[] = []
      let unresolved = 0
      for (const { specifier, kind, symbols } of requests.values()) {
        const workspace = relative(specifier) ? undefined : workspaceOf(repo, specifier)
        if (workspace) {
          // The repo's own package: a request that names none of its source files is counted.
          const target = resolveWorkspace(repo, resolver, sources, workspace, specifier)
          if (target === undefined) unresolved++
          else imports.push({ target, kind, symbols })
          continue
        }
        // A bundler query such as ?raw or ?url names the same file.
        const resolved = resolver.resolveFileSync(absolute, relative(specifier) ? specifier.replace(/[?#].*$/, "") : specifier).path
        // A relative request that names no file is counted; an external package is not.
        if (!resolved && relative(specifier)) unresolved++
        const target = inRepo(repo, resolved)
        if (target !== undefined) imports.push({ target, kind, symbols })
      }
      return { path: file, loc: physicalLines(source), exports, imports, unresolved }
    })
  },
}
