import { readFileSync } from "node:fs"
import path from "node:path"
import { parseSync, visitorKeys, type ArrowFunctionExpression, type Function as FunctionNode, type Node, type Program, type StaticExportEntry, type StaticImportEntry } from "oxc-parser"
import { ResolverFactory } from "oxc-resolver"
import type { DynamicBoundary, ImportKind } from "../../types/map.ts"
import { physicalLines, type ExtractedImport, type LanguageAdapter, type RepoContext, type Workspace } from "../adapter.ts"

/*
  TypeScript and JavaScript, read with oxc: each file's static imports,
  re-exports, type-only imports, literal dynamic imports, `import('...')`
  types, literal `require('...')` calls and the workers it starts from
  `new URL('...', import.meta.url)`, the exact symbols each takes, and its
  top-level exports. oxc-resolver resolves a specifier as the project's
  own tsconfig (paths, baseUrl, extends) would, with the package conditions
  of the loader that asks: `require` for a require() call, `import` for the
  rest. A workspace package that leads to no source file that way resolves
  from its own package.json (exports with the same conditions, then main,
  module or types), so a clean checkout with no node_modules maps the same as
  an installed one. A bare specifier that resolves nowhere in the repo is an
  external package and is left out.
*/

const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const

/** A request taken whole: the module namespace of `import * as`, `export * from`, `import()` and `require()`, or the module a worker runs. */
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

const exportName = (entry: StaticExportEntry) => entry.exportName.kind === "Default" ? "default" : entry.exportName.kind === "Name" ? entry.exportName.name : null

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

const relative = (specifier: string) => specifier.startsWith(".") || specifier.startsWith("/")
/** A URL with its own scheme or host, which names no file in the repo. */
const EXTERNAL_URL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i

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

/** A template or fixture may contain a tsconfig that oxc cannot parse. */
export function findTsconfig(resolver: ResolverFactory, file: string) {
  try {
    return resolver.findTsconfigSync(file)
  } catch {
    return undefined
  }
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

interface Request extends Omit<ExtractedImport, "target"> {
  specifier: string
  loader?: Loader
}

/** oxc offsets and JS string offsets both count UTF-16 code units. */
function lineNumbers(source: string) {
  const starts = [0]
  for (const match of source.matchAll(/\r\n?|\n|\u2028|\u2029/g)) starts.push(match.index + match[0].length)
  return (offset: number) => {
    let low = 0
    let high = starts.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (starts[mid]! <= offset) low = mid + 1
      else high = mid
    }
    return low
  }
}

function boundNames(pattern: Node | null): string[] {
  switch (pattern?.type) {
    case "Identifier": return [pattern.name]
    case "AssignmentPattern": return boundNames(pattern.left)
    case "RestElement": return boundNames(pattern.argument)
    case "ArrayPattern": return pattern.elements.flatMap(boundNames)
    case "ObjectPattern": return pattern.properties.flatMap((property) => boundNames(property.type === "Property" ? property.value : property))
    case "TSParameterProperty": return boundNames(pattern.parameter)
    default: return []
  }
}

/** Compare exports and top-level effects with the bindings they read. Only changed files need these bodies. */
function definitions(file: string, source: string) {
  const parsed = parseSync(file, source)
  const bodies = new Map<string, { node: Node; text: string }[]>()
  const add = (name: string, node: Node, text = source.slice(node.start, node.end)) => {
    const nodes = bodies.get(name) ?? []
    nodes.push({ node, text })
    bodies.set(name, nodes)
  }
  for (const statement of parsed.program.body) {
    const node = statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration" ? statement.declaration : statement
    if (!node || node.type === "ExportAllDeclaration" || node.type === "EmptyStatement") continue
    if (node.type === "VariableDeclaration") {
      for (const decl of node.declarations) {
        for (const name of boundNames(decl.id)) add(name, decl, node.kind + source.slice(decl.start, decl.end))
      }
    } else if ("id" in node && node.id?.type === "Identifier") add(node.id.name, node)
    else if (statement.type === "ExportDefaultDeclaration") add("default", node)
    else if (node.type === "ImportDeclaration" && node.specifiers.length) {
      for (const specifier of node.specifiers) {
        add(specifier.local.name, node, JSON.stringify([node.source.value, node.importKind, source.slice(specifier.start, specifier.end)]))
      }
    } else add(ALL, node)
  }
  const bindings = new Map<string, { text: string[]; uses: Set<string> }>()
  for (const [name, nodes] of bodies) {
    const uses = new Set<string>()
    for (const { node } of nodes) walk(node, bodies, (id) => uses.add(id.name))
    bindings.set(name, { text: nodes.map(({ text }) => text), uses })
  }
  const signature = (local: string) => {
    const reachable = new Set([local])
    for (const binding of reachable) {
      for (const dep of bindings.get(binding)?.uses ?? []) reachable.add(dep)
    }
    return JSON.stringify([...reachable].map((id) => [id, bindings.get(id)?.text]))
  }
  const result = new Map<string, string>()
  if (bindings.has(ALL)) result.set(ALL, signature(ALL))
  for (const item of parsed.module.staticExports) {
    for (const entry of item.entries) {
      const name = exportName(entry)
      if (!name) continue
      if (entry.moduleRequest) {
        result.set(name, JSON.stringify([entry.moduleRequest.value, reexportSymbol(entry), entry.isType]))
        continue
      }
      result.set(name, signature(entry.localName.name ?? name))
    }
  }
  return result
}

function children(node: Node, visit: (child: Node, key: string) => void) {
  for (const key of visitorKeys[node.type] ?? []) {
    const child = (node as unknown as Record<string, Node | Node[] | null>)[key]
    if (Array.isArray(child)) {
      for (const item of child) if (item) visit(item, key)
    } else if (child) visit(child, key)
  }
}

const isFunction = (node: Node): node is FunctionNode | ArrowFunctionExpression => node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression"

/** The runtime's own names that load a file. A binding of the same name hides one. */
const GLOBALS: ReadonlySet<string> = new Set(["require", "Worker", "SharedWorker", "URL"])
/** The Node modules that export the same thing as the global, so importing it from there hides nothing. */
const BUILTINS: Record<string, RegExp> = { Worker: /^(?:node:)?worker_threads$/, URL: /^(?:node:)?url$/ }

/** The names a module's imports bind to something other than the runtime's own. */
const importedNames = (program: Program) =>
  new Set(
    program.body.flatMap((statement) =>
      statement.type !== "ImportDeclaration"
        ? []
        : statement.specifiers
            .filter((item) => !(item.type === "ImportSpecifier" && item.imported.type === "Identifier" && item.imported.name === item.local.name && BUILTINS[item.local.name]?.test(statement.source.value)))
            .map((item) => item.local.name),
    ),
  )

/**
 * Lexical declarations shadow the whole block. Only var crosses a nested block. A `require` made by createRequire is
 * "real", and an interface, a type or a `declare` is only a "type": neither puts another value under the name.
 */
function bindings(node: Node, bind: (name: string, as?: "real" | "type") => void) {
  const declare = (statement: Node) => {
    if (statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration") {
      if (statement.declaration) declare(statement.declaration)
      return
    }
    const as = statement.type === "TSInterfaceDeclaration" || statement.type === "TSTypeAliasDeclaration" || ("declare" in statement && statement.declare) ? "type" : undefined
    if (statement.type === "VariableDeclaration") {
      for (const { id, init } of statement.declarations) {
        const callee = init?.type === "CallExpression" ? init.callee : undefined
        const fn = callee?.type === "MemberExpression" ? callee.property : callee
        for (const name of boundNames(id)) bind(name, id.type === "Identifier" && fn?.type === "Identifier" && fn.name === "createRequire" ? "real" : as)
      }
    } else if ("id" in statement && statement.id?.type === "Identifier") bind(statement.id.name, as)
  }
  if (node.type === "ClassExpression" && node.id) bind(node.id.name)
  if (node.type === "Program" || isFunction(node)) {
    if (isFunction(node)) {
      if (node.id) bind(node.id.name)
      for (const param of node.params) for (const name of boundNames(param)) bind(name)
    }
    const pending: Node[] = []
    const push = (child: Node) => pending.push(child)
    children(node, push)
    while (pending.length) {
      const child = pending.pop()!
      if (isFunction(child) || child.type === "TSModuleBlock" || child.type === "StaticBlock") continue
      if (child.type === "VariableDeclaration" && child.kind === "var") declare(child)
      children(child, push)
    }
  }
  if ("typeParameters" in node && node.typeParameters?.type === "TSTypeParameterDeclaration") {
    for (const param of node.typeParameters.params) bind(param.name.name, "type")
  }
  if (node.type === "SwitchStatement") for (const clause of node.cases) for (const item of clause.consequent) declare(item)
  if (node.type === "CatchClause") for (const name of boundNames(node.param)) bind(name)
  if (node.type === "Program" || node.type === "BlockStatement" || node.type === "StaticBlock" || node.type === "TSModuleBlock") {
    for (const item of node.body) declare(item)
  }
  if (node.type === "ForStatement" && node.init) declare(node.init)
  if (node.type === "ForOfStatement" || node.type === "ForInStatement") declare(node.left)
}

function literal(node: Node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value
  if (node.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0]?.value.cooked ?? undefined
  return undefined
}

/** An expression without the parentheses and type assertions around it. */
function bare(node: Node): Node {
  while (node.type === "ParenthesizedExpression" || node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" || node.type === "TSNonNullExpression" || node.type === "TSTypeAssertion") node = node.expression
  return node
}

/** `import.meta.url` */
function isModuleUrl(node: Node) {
  if (node.type !== "MemberExpression" || node.object.type !== "MetaProperty" || node.object.meta.name !== "import") return false
  return (node.computed ? literal(node.property) : node.property.type === "Identifier" && node.property.name) === "url"
}

/** Exclude identifier positions that name a property or declaration instead of reading its value. */
function isName(parent: Node, key: string) {
  if (key === "key" && "computed" in parent && !parent.computed) return true
  if (key === "property" && (parent.type === "JSXMemberExpression" || parent.type === "MemberExpression" && !parent.computed)) return true
  if (key === "right" && parent.type === "TSQualifiedName") return true
  return key === "params" || key === "id" || key === "exported" || key === "label" || parent.type === "JSXAttribute"
}

type Identifier = Extract<Node, { type: "Identifier" | "JSXIdentifier" }>

/** Each pending node carries its lexical scope. Siblings share it until a declaration shadows a tracked name. */
function walk(
  root: Node,
  tracked: ReadonlyMap<string, unknown>,
  read: (id: Identifier, parent: Node, key: string) => void,
  visit?: (node: Node, scope: ReadonlySet<string>) => void,
) {
  const stack: { node: Node; scope: ReadonlySet<string> }[] = [{ node: root, scope: new Set() }]
  while (stack.length) {
    const { node, scope } = stack.pop()!
    if (node.type === "ImportDeclaration") continue
    let local: Set<string> | undefined
    bindings(node, (name, as) => {
      if (!tracked.has(name) && (as === "type" || !GLOBALS.has(name))) return
      local ??= new Set(scope)
      if (name === "require" && as === "real") local.delete(name)
      else local.add(name)
    })
    const shadowed = local ?? scope
    visit?.(node, shadowed)
    const start = stack.length
    children(node, (child, key) => {
      const inner = node.type === "SwitchStatement" && key === "discriminant" ? scope : shadowed
      if ((child.type === "Identifier" || child.type === "JSXIdentifier") && tracked.has(child.name) && !inner.has(child.name) && !isName(node, key)) {
        read(child, node, key)
      }
      stack.push({ node: child, scope: inner })
    })
    // Keep source order for sites on the same line.
    for (let i = start, j = stack.length - 1; i < j; i++, j--) [stack[i], stack[j]] = [stack[j]!, stack[i]!]
  }
}

function readExpressions(
  program: Program,
  namespaces: Map<string, Request>,
  forwarded: Map<string, { request: Request; name: string }>,
  requests: Request[],
  line: (offset: number) => number,
  boundary: (kind: DynamicBoundary["kind"], node: Node, owner?: Request) => void,
) {
  const tracked = new Map<string, unknown>([...namespaces, ...forwarded])
  const imported = importedNames(program)
  walk(program, tracked, (child, node, key) => {
    if (node.type !== "ExportSpecifier") forwarded.delete(child.name)
    const request = namespaces.get(child.name)
    if (!request) return
    const record = (symbol: string, offset: number) => {
      request.reads!.push({ line: line(offset), symbol })
      if (!request.symbols.includes(symbol)) request.symbols.push(symbol)
    }
    if ((key === "object" && (node.type === "MemberExpression" || node.type === "JSXMemberExpression")) || (key === "left" && node.type === "TSQualifiedName")) {
      const property = node.type === "TSQualifiedName" ? node.right : node.property
      const symbol = node.type === "MemberExpression" && node.computed ? literal(property) : "name" in property ? property.name : undefined
      if (typeof symbol === "string") record(symbol, child.start)
      else boundary("namespace", node, request)
    } else if (key === "init" && node.type === "VariableDeclarator" && node.id.type === "ObjectPattern") {
      for (const item of node.id.properties) {
        if (item.type === "RestElement") boundary("escape", child, request)
        else {
          const symbol = !item.computed && item.key.type === "Identifier" ? item.key.name : literal(item.key)
          if (symbol === undefined) boundary("namespace", item, request)
          else record(symbol, item.start)
        }
      }
    } else boundary("escape", child, request)
  }, (node, shadowed) => {
    /** `node` reads the runtime's own `name`, which nothing in scope hides. */
    const isGlobal = (node: Node, ...names: string[]) => node.type === "Identifier" && names.includes(node.name) && !shadowed.has(node.name) && !imported.has(node.name)
    if (node.type === "TSImportType") {
      const specifier = literal(node.source)
      let qualifier = node.qualifier
      while (qualifier?.type === "TSQualifiedName") qualifier = qualifier.left
      if (specifier !== undefined) requests.push({ specifier, kind: "type", line: line(node.start), symbols: [qualifier?.name ?? ALL] })
    } else if (node.type === "ImportExpression" || (node.type === "CallExpression" && isGlobal(node.callee, "require") && node.arguments.length === 1)) {
      const dynamic = node.type === "ImportExpression"
      const specifier = literal(dynamic ? node.source : node.arguments[0]!)
      if (specifier === undefined) boundary(dynamic ? "import" : "require", node)
      else requests.push({ specifier, line: line(node.start), kind: dynamic ? "dynamic" : "static", loader: dynamic ? "import" : "require", symbols: [ALL] })
    } else if (node.type === "NewExpression" && node.arguments.length && isGlobal(bare(node.callee), "Worker", "SharedWorker")) {
      const script = bare(node.arguments[0]!)
      const [address, from] = script.type === "NewExpression" && isGlobal(bare(script.callee), "URL") ? script.arguments.map(bare) : []
      // A string alone is resolved from the page or the working directory, which the source does not say.
      const name = address && literal(address)
      if (EXTERNAL_URL.test(name ?? literal(script) ?? "")) return
      if (name === undefined || !from || !isModuleUrl(from)) boundary("worker", node)
      else requests.push({ specifier: name, line: line(node.start), kind: "worker", loader: "import", symbols: [ALL] })
    }
  })
  for (const { request, name } of forwarded.values()) (request.passThrough ??= []).push(name)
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
      const line = lineNumbers(source)
      const dynamicBoundaries: DynamicBoundary[] = []
      const namespaceBoundaries = new Map<Request, DynamicBoundary[]>()
      const localExports = new Set<string>()
      // Under verbatimModuleSyntax, `import { type X }` stays in the output as `import {}`, which still runs the module.
      const verbatim = findTsconfig(resolvers.import, absolute)?.tsconfig.compilerOptions.verbatimModuleSyntax === true
      // The declarations written `import type` or `export type`, by where they start: TypeScript drops them whole, while it keeps an inline `{ type X }` under verbatimModuleSyntax.
      let typeOnly: Set<number> | undefined
      const declaredType = (start: number) =>
        (typeOnly ??= new Set(
          parsed.program.body.flatMap((statement) => ("importKind" in statement && statement.importKind === "type" || "exportKind" in statement && statement.exportKind === "type" ? [statement.start] : [])),
        )).has(start)
      const requests: Request[] = []
      const namespaces = new Map<string, Request>()
      const forwarded = new Map<string, { request: Request; name: string }>()
      // oxc associates a later export list with the original import declaration.
      const reexports = new Set(repo.diff ? module.staticExports.flatMap((item) => item.entries.filter((entry) => entry.start >= item.end).map((entry) => entry.importName.start)) : [])
      for (const item of module.staticImports) {
        const types = item.entries.filter((entry) => entry.isType)
        const values = item.entries.filter((entry) => !entry.isType)
        const survives = verbatim && !values.length && types.length > 0 && !declaredType(item.start)
        const add = (entries: StaticImportEntry[], kind: ImportKind) => {
          const request: Request = { specifier: item.moduleRequest.value, line: line(item.start), kind, symbols: entries.map(importSymbol).filter((name) => name !== undefined) }
          requests.push(request)
          for (const entry of entries) {
            const local = entry.localName.value
            if (entry.importName.kind === "Default") request.localDefault = local
            if (reexports.has(entry.importName.start)) forwarded.set(local, { request, name: importSymbol(entry)! })
            if (entry.importName.kind !== "NamespaceObject") continue
            request.symbols = request.symbols.filter((name) => name !== ALL)
            request.reads = []
            namespaces.set(entry.localName.value, request)
          }
        }
        if (types.length) add(types, survives ? "static" : "type")
        if (values.length || !item.entries.length) add(values, "static")
      }
      const exports: string[] = []
      for (const item of module.staticExports) {
        const survives = verbatim && item.entries.every((entry) => entry.isType) && !declaredType(item.start)
        for (const entry of item.entries) {
          const name = exportName(entry)
          if (name && !entry.moduleRequest) localExports.add(name)
          if (name && !exports.includes(name)) exports.push(name)
          const imported = reexportSymbol(entry)
          if (entry.moduleRequest && imported) {
            requests.push({
              specifier: entry.moduleRequest.value, line: line(entry.start >= item.end ? entry.start : item.start), kind: entry.isType && !survives ? "type" : "reexport",
              symbols: [imported], exported: name ?? ALL,
            })
          }
        }
      }
      // Only materialize the full syntax tree for files with expressions to inspect.
      if (namespaces.size || forwarded.size || module.dynamicImports.length || /\brequire\b|\bimport\s*(?:\(|\/|\.\s*meta\b)|\b(?:Shared)?Worker\b/.test(source)) {
        readExpressions(parsed.program, namespaces, forwarded, requests, line, (kind, node, owner) => {
          const item = { file, line: line(node.start), kind, expression: source.slice(node.start, node.end) }
          if (!owner) dynamicBoundaries.push(item)
          else {
            const items = namespaceBoundaries.get(owner) ?? []
            items.push(item)
            namespaceBoundaries.set(owner, items)
          }
        })
        for (const request of namespaces.values()) {
          if (!request.reads!.length || namespaceBoundaries.has(request)) request.symbols.push(ALL)
        }
      }
      const imports: ExtractedImport[] = []
      const unresolved = new Set<string>()
      for (const request of requests) {
        const { specifier, loader: requested, ...site } = request
        // A type-only import is resolved as TypeScript reads it; anything that runs, as Node loads it.
        const loader: Loader = site.kind === "type" ? "types" : requested ?? "import"
        const resolver = resolvers[loader]
        // A bundler query such as ?raw or ?url names the same file.
        const locate = (name: string) => resolver.resolveFileSync(absolute, relative(name) ? name.replace(/[?#].*$/, "") : name).path
        // `new URL("x.worker.ts", import.meta.url)` names the file beside this one. Bundlers read an alias or a package there too.
        const beside = site.kind === "worker" && !relative(specifier) ? locate(`./${specifier}`) : undefined
        const resolved = beside ?? locate(specifier)
        let target = inRepo(repo, resolved)
        const workspace = relative(specifier) ? undefined : workspaceOf(repo, specifier)
        if (workspace && (target === undefined || !sources.has(target))) {
          // The repo's own package, which tsconfig paths and node_modules did not lead to a source file: its package.json says where, and a request that names none of its files is counted.
          target = resolveWorkspace(repo, resolver, sources, workspace, specifier, loader)
        }
        if (target === undefined && (workspace || (!resolved && relative(specifier)))) unresolved.add(JSON.stringify([specifier, loader, site.kind]))
        if (target === undefined) continue
        imports.push({ target, ...site })
        if (sources.has(target)) dynamicBoundaries.push(...(namespaceBoundaries.get(request) ?? []))
      }
      dynamicBoundaries.sort((a, b) => a.line - b.line)
      return {
        path: file, loc: physicalLines(source), exports, localExports, imports, unresolved: unresolved.size, dynamicBoundaries,
        ...(repo.diff && { source, definitions: () => definitions(file, source) }),
      }
    })
  },
}
