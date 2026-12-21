import { readFileSync } from "node:fs"
import path from "node:path"
import { parseSync, type StaticExportEntry, type StaticImportEntry } from "oxc-parser"
import { ResolverFactory } from "oxc-resolver"
import type { ImportKind } from "../../types/map.ts"
import { physicalLines, type ExtractedImport, type LanguageAdapter, type RepoContext } from "../adapter.ts"

/*
  TypeScript and JavaScript, read with oxc: each file's static imports,
  re-exports, type-only imports and literal dynamic imports, the exact
  symbols each takes, and its top-level exports. oxc-resolver resolves a
  specifier as the project's own tsconfig (paths, baseUrl, extends) and
  package.json would, and finds a workspace package in its folder when
  node_modules is not installed. A bare specifier that resolves nowhere in
  the repo is an external package and is left out.
*/

const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const

/** A request taken whole: the module namespace of `import * as`, `export * from` and `import()`. */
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

function resolverFor(repo: RepoContext): ResolverFactory {
  return new ResolverFactory({
    tsconfig: "auto",
    extensions: [...EXTENSIONS, ".json"],
    // A .js specifier in TypeScript names the .ts file it compiles from.
    extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"], ".jsx": [".tsx", ".jsx"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
    conditionNames: ["source", "import", "module", "require", "node", "browser", "default"],
    mainFields: ["module", "main"],
    builtinModules: true,
    fallback: Object.fromEntries(repo.workspaces.map((workspace) => [workspace.name, [path.join(repo.root, workspace.dir)]])),
  })
}

/** A resolved path relative to the root, or undefined when it is outside it or in node_modules. */
function inRepo(repo: RepoContext, resolved: string | undefined): string | undefined {
  if (!resolved) return undefined
  const target = path.relative(repo.root, resolved)
  if (target.startsWith("..") || path.isAbsolute(target) || target.split(path.sep).includes("node_modules")) return undefined
  return target.split(path.sep).join("/")
}

export const typescriptAdapter: LanguageAdapter = {
  id: "typescript",
  extensions: EXTENSIONS,
  resolve: (repo, from, request) => inRepo(repo, resolverFor(repo).resolveFileSync(path.join(repo.root, from), request.replace(/[?#].*$/, "")).path),
  extract(repo, files) {
    const resolver = resolverFor(repo)
    return files.map((file) => {
      const absolute = path.join(repo.root, file)
      const source = readFileSync(absolute, "utf8")
      const { module } = parseSync(absolute, source)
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
        if (types.length) add(item.moduleRequest.value, "type", types.map(importSymbol))
        // An import with no bindings runs the module for its side effects.
        if (values.length || !item.entries.length) add(item.moduleRequest.value, "static", values.map(importSymbol))
      }
      const exports: string[] = []
      for (const item of module.staticExports) {
        for (const entry of item.entries) {
          const name = entry.exportName.kind === "Default" ? "default" : entry.exportName.kind === "Name" ? entry.exportName.name : null
          if (name && !exports.includes(name)) exports.push(name)
          if (entry.moduleRequest) add(entry.moduleRequest.value, entry.isType ? "type" : "reexport", [reexportSymbol(entry)])
        }
      }
      for (const item of module.dynamicImports) {
        const specifier = literal(source.slice(item.moduleRequest.start, item.moduleRequest.end))
        if (specifier !== undefined) add(specifier, "dynamic", [ALL])
      }
      const imports: ExtractedImport[] = []
      let unresolved = 0
      for (const { specifier, kind, symbols } of requests.values()) {
        // A bundler query such as ?raw or ?url names the same file.
        const request = relative(specifier) ? specifier.replace(/[?#].*$/, "") : specifier
        const resolved = resolver.resolveFileSync(absolute, request)
        if (!resolved.path) {
          if (relative(specifier)) unresolved++
          continue
        }
        const target = inRepo(repo, resolved.path)
        if (target !== undefined) imports.push({ target, kind, symbols })
      }
      return { path: file, loc: physicalLines(source), exports, imports, unresolved }
    })
  },
}
