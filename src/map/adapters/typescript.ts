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
  own tsconfig (paths, baseUrl, extends) would, with the package conditions
  of the loader that asks: `require` for a require() call, `import` for the
  rest. A workspace package that leads to no source file that way resolves
  from its own package.json (exports with the same conditions, then main,
  module or types), so a clean checkout with no node_modules maps the same as
  an installed one. A bare specifier that resolves nowhere in the repo is an
  external package and is left out.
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

/**
 * The package.json `exports` conditions a request matches: at runtime, an `import` or a `require()` as Node resolves
 * it, which never takes `types`; a type-only import as TypeScript does, `types` first. Each also picks the package.json
 * fields a package without `exports` names its entry by.
 */
const CONDITIONS = {
  import: { names: ["import", "node", "default"], fields: ["module", "main"] },
  require: { names: ["require", "node", "default"], fields: ["main"] },
  types: { names: ["types", "import", "node", "default"], fields: ["types", "module", "main"] },
} as const
type Loader = keyof typeof CONDITIONS

function resolverFor(loader: Loader): ResolverFactory {
  return new ResolverFactory({
    tsconfig: "auto",
    extensions: [...EXTENSIONS, ".json"],
    // A .js specifier in TypeScript names the .ts file it compiles from.
    extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"], ".jsx": [".tsx", ".jsx"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
    conditionNames: [...CONDITIONS[loader].names],
    mainFields: [...CONDITIONS[loader].fields],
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

/**
 * Every path a package.json `exports` value offers `loader` for `subpath`, in the order it lists them: only the
 * branches of conditions that loader matches, so a `require()` never takes the `import` file.
 */
function exportTargets(exports: unknown, subpath: string, loader: Loader): string[] {
  const active: readonly string[] = CONDITIONS[loader].names
  const conditions = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : Array.isArray(value)
        ? value.flatMap(conditions)
        : value && typeof value === "object"
          ? Object.entries(value).flatMap(([condition, target]) => (active.includes(condition) ? conditions(target) : []))
          : []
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
 * or with none, the entry fields `loader` reads for the package itself. undefined when nothing it offers is a source file.
 */
function resolveWorkspace(repo: RepoContext, resolver: ResolverFactory, sources: ReadonlySet<string>, workspace: Workspace, specifier: string, loader: Loader): string | undefined {
  const manifest = path.join(repo.root, workspace.dir, "package.json")
  let pkg: Record<string, unknown>
  try {
    pkg = JSON.parse(readFileSync(manifest, "utf8"))
  } catch {
    pkg = {}
  }
  const subpath = specifier === workspace.name ? "." : `.${specifier.slice(workspace.name.length)}`
  const targets =
    pkg.exports !== undefined
      ? exportTargets(pkg.exports, subpath, loader)
      : subpath === "."
        ? [...CONDITIONS[loader].fields.map((field) => pkg[field]), "."].filter((item): item is string => typeof item === "string")
        : [subpath]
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

const named = (node: unknown, name: string) => (node as Node | undefined)?.type === "Identifier" && (node as Node).name === name
const stringOf = (node: unknown) => ((node as Node | undefined)?.type === "Literal" && typeof (node as Node).value === "string" ? ((node as Node).value as string) : undefined)

/** A binding of `require` a scope declares: the real one when createRequire made it, else something else by that name. */
function bindsRequire(declarator: Node): "real" | "other" | undefined {
  if (!named(declarator.id, "require")) return undefined
  const init = declarator.init as Node | null
  const callee = init?.type === "CallExpression" ? (init.callee as Node) : undefined
  return named(callee, "createRequire") || (callee?.type === "MemberExpression" && named(callee.property, "createRequire")) ? "real" : "other"
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"])

/** The `var` declarators a function or the program holds, outside any function nested in it: they bind in its scope. */
function* hoisted(value: unknown): Generator<Node> {
  for (const node of children(value)) {
    if (FUNCTIONS.has(node.type!)) continue
    if (node.type === "VariableDeclaration" && node.kind === "var") yield* node.declarations as Node[]
    yield* hoisted(node)
  }
}

/** A node's direct child nodes. */
function* children(value: unknown): Generator<Node> {
  for (const child of Object.values(value as object)) {
    if (Array.isArray(child)) for (const item of child) if (item && typeof item === "object" && typeof (item as Node).type === "string") yield item as Node
    if (child && typeof child === "object" && !Array.isArray(child) && typeof (child as Node).type === "string") yield child as Node
  }
}

/** The names a parameter or catch binding binds: its binding positions alone, never a default value or a property key. */
function boundNames(pattern: Node | null | undefined): string[] {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name as string]
    case "AssignmentPattern":
      return boundNames(pattern.left as Node)
    case "RestElement":
      return boundNames(pattern.argument as Node)
    case "ArrayPattern":
      return (pattern.elements as (Node | null)[]).flatMap(boundNames)
    case "ObjectPattern":
      return (pattern.properties as Node[]).flatMap((property) => boundNames((property.type === "Property" ? property.value : property) as Node))
    case "TSParameterProperty":
      return boundNames(pattern.parameter as Node)
    default:
      return []
  }
}

/** What a scope node makes `require` inside it: the real one, something else, or what it was outside. */
function requireIn(node: Node): "real" | "other" | undefined {
  let found: "real" | "other" | undefined
  const take = (kind: "real" | "other" | undefined) => (found = kind ?? found)
  if (node.type === "Program" || FUNCTIONS.has(node.type!)) {
    for (const param of (node.params as Node[] | undefined) ?? []) if (boundNames(param).includes("require")) take("other")
    for (const declarator of hoisted(node.type === "Program" ? node : node.body)) take(bindsRequire(declarator))
  }
  if (node.type === "CatchClause" && boundNames(node.param as Node | null).includes("require")) take("other")
  for (const statement of (node.type === "Program" || node.type === "BlockStatement" ? (node.body as Node[]) : [])) {
    if (statement.type === "VariableDeclaration" && statement.kind !== "var") for (const declarator of statement.declarations as Node[]) take(bindsRequire(declarator))
    if ((statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") && named(statement.id, "require")) take("other")
    if (statement.type === "ImportDeclaration" && (statement.specifiers as Node[]).some((specifier) => named(specifier.local, "require"))) take("other")
  }
  return found
}

/**
 * The `import('...')` types and `require('...')` calls a file makes, which the module record leaves out. A call only
 * counts where `require` is the real one: a scope that binds the name to anything but createRequire's result, such as
 * `function load(require)`, calls something else inside it, and only inside it.
 */
function typesAndRequires(program: Node): { types: { specifier: string; symbol: string }[]; requires: string[] } {
  const types: { specifier: string; symbol: string }[] = []
  const requires: string[] = []
  const visit = (node: Node, other: boolean) => {
    const binding = requireIn(node)
    const inside = binding === undefined ? other : binding === "other"
    if (node.type === "TSImportType") {
      const specifier = stringOf(node.source)
      let qualifier = node.qualifier as Node | null
      while (qualifier?.type === "TSQualifiedName") qualifier = qualifier.left as Node
      if (specifier !== undefined) types.push({ specifier, symbol: typeof qualifier?.name === "string" ? qualifier.name : ALL })
    } else if (node.type === "CallExpression" && !inside && named(node.callee, "require") && (node.arguments as unknown[]).length === 1) {
      const specifier = stringOf((node.arguments as unknown[])[0])
      if (specifier !== undefined) requires.push(specifier)
    }
    for (const child of children(node)) visit(child, inside)
  }
  visit(program, false)
  return { types, requires }
}

export const typescriptAdapter: LanguageAdapter = {
  id: "typescript",
  extensions: EXTENSIONS,
  resolve: (repo, from, request) => inRepo(repo, resolverFor("import").resolveFileSync(path.join(repo.root, from), request.replace(/[?#].*$/, "")).path),
  extract(repo, files) {
    const resolvers = { import: resolverFor("import"), require: resolverFor("require"), types: resolverFor("types") }
    const sources = new Set(files)
    return files.map((file) => {
      const absolute = path.join(repo.root, file)
      const source = readFileSync(absolute, "utf8")
      const parsed = parseSync(absolute, source)
      const { module } = parsed
      // Under verbatimModuleSyntax, `import { type X }` stays in the output as `import {}`, which still runs the module.
      const verbatim = resolvers.import.findTsconfigSync(absolute)?.tsconfig.compilerOptions.verbatimModuleSyntax === true
      // The declarations written `import type` or `export type`, by where they start: TypeScript drops them whole, while it keeps an inline `{ type X }` under verbatimModuleSyntax.
      let typeOnly: Set<number> | undefined
      const declaredType = (start: number) =>
        (typeOnly ??= new Set(
          (parsed.program.body as unknown as Node[]).flatMap((statement) => (statement.importKind === "type" || statement.exportKind === "type" ? [statement.start as number] : [])),
        )).has(start)
      // One record per specifier, kind and loader, its symbols in source order.
      const requests = new Map<string, { specifier: string; kind: ImportKind; loader: Loader; symbols: string[] }>()
      const add = (specifier: string, kind: ImportKind, symbols: (string | undefined)[], loader: Loader = "import") => {
        const key = `${kind}\0${loader}\0${specifier}`
        const request = requests.get(key) ?? { specifier, kind, loader, symbols: [] }
        requests.set(key, request)
        for (const symbol of symbols) if (symbol !== undefined && !request.symbols.includes(symbol)) request.symbols.push(symbol)
      }
      for (const item of module.staticImports) {
        const types = item.entries.filter((entry) => entry.isType)
        const values = item.entries.filter((entry) => !entry.isType)
        const survives = verbatim && !values.length && types.length > 0 && !declaredType(item.start)
        if (types.length) add(item.moduleRequest.value, survives ? "static" : "type", types.map(importSymbol))
        // An import with no bindings runs the module for its side effects.
        if (values.length || !item.entries.length) add(item.moduleRequest.value, "static", values.map(importSymbol))
      }
      const exports: string[] = []
      for (const item of module.staticExports) {
        const survives = verbatim && item.entries.every((entry) => entry.isType) && !declaredType(item.start)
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
        const { types, requires } = typesAndRequires(parsed.program as unknown as Node)
        for (const { specifier, symbol } of types) add(specifier, "type", [symbol])
        for (const specifier of requires) add(specifier, "static", [ALL], "require")
      }
      const imports: ExtractedImport[] = []
      let unresolved = 0
      for (const request of requests.values()) {
        const { specifier, kind, symbols } = request
        // A type-only import is resolved as TypeScript reads it; anything that runs, as Node loads it.
        const loader: Loader = kind === "type" ? "types" : request.loader
        const resolver = resolvers[loader]
        // A bundler query such as ?raw or ?url names the same file.
        const resolved = resolver.resolveFileSync(absolute, relative(specifier) ? specifier.replace(/[?#].*$/, "") : specifier).path
        const target = inRepo(repo, resolved)
        const workspace = relative(specifier) ? undefined : workspaceOf(repo, specifier)
        if (workspace && (target === undefined || !sources.has(target))) {
          // The repo's own package, which tsconfig paths and node_modules did not lead to a source file: its package.json says where, and a request that names none of its files is counted.
          const found = resolveWorkspace(repo, resolver, sources, workspace, specifier, loader)
          if (found === undefined) unresolved++
          else imports.push({ target: found, kind, symbols })
          continue
        }
        // A relative request that names no file is counted; an external package is not.
        if (!resolved && relative(specifier)) unresolved++
        if (target !== undefined) imports.push({ target, kind, symbols })
      }
      return { path: file, loc: physicalLines(source), exports, imports, unresolved }
    })
  },
}
