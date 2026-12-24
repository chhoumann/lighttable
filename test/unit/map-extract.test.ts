import assert from "node:assert/strict"
import { mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { typescriptAdapter } from "../../src/map/adapters/typescript.ts"
import { buildRepoMap } from "../../src/map/build.ts"
import { discoverFiles, ENTRY_RULES, extract, findWorkspaces, folderPartition } from "../../src/map/extract.ts"
import { run, writeRepo } from "../helpers.ts"

/*
  Layer 1 of lighttable map against real folders on disk: what the
  TypeScript adapter reads from each file, which files count, how they
  resolve with no node_modules installed, and how the zero-config grouping
  folds them into folder modules.
*/

const edgesOf = (dir: string) => extract(dir).fileEdges.map((edge) => `${edge.sourceFile} ${edge.kind} ${edge.targetFile} [${edge.symbols.join(",")}]`)

test("the adapter reads every import kind with its exact symbols, and every top-level export", () => {
  const dir = writeRepo({
    "src/a.ts": [
      'import def, { b as bee, type T } from "./b"',
      'import type { U } from "./b.js"',
      'import * as all from "./c"',
      'import "./side"',
      'export { q } from "./b"',
      'export * from "./c"',
      'export type { V } from "./b"',
      'export * as ns from "./c"',
      "export const k = 1, m = 2",
      "export type W = string",
      "export default function main() {}",
      'const lazy = () => import("./c")',
      "const named = (file: string) => import(file)",
      'import fs from "node:fs"',
      'import react from "react"',
      'import gone from "./missing"',
      'import raw from "./c?raw"',
    ].join("\n"),
    "src/b.ts": "export const b = 1\nexport type T = 1\nexport type U = 2\nexport const q = 3\nexport type V = 4\nexport default 0\n",
    "src/c.ts": "export const c = 1\n",
    "src/side.ts": "globalThis.x = 1\n",
  })
  assert.deepEqual(edgesOf(dir), [
    "src/a.ts static src/b.ts [b,default]",
    "src/a.ts reexport src/b.ts [q]",
    "src/a.ts type src/b.ts [T,U,V]",
    // ./c?raw names c.ts too: a bundler query reads the same file.
    "src/a.ts static src/c.ts [*,default]",
    "src/a.ts dynamic src/c.ts [*]",
    "src/a.ts reexport src/c.ts [*]",
    "src/a.ts static src/side.ts []",
  ])
  const extraction = extract(dir)
  assert.deepEqual(extraction.files.find((file) => file.path === "src/a.ts")?.exports, ["q", "V", "ns", "k", "m", "W", "default"])
  assert.equal(extraction.files.find((file) => file.path === "src/a.ts")?.loc, 17)
  // ./missing names no file; react and node:fs are outside the repo, and import(file) names no file anyone can know.
  assert.equal(extraction.unresolvedImports, 1)
})

test("tsconfig paths resolve through a missing extends with no node_modules, and a workspace package resolves from its folder", () => {
  const dir = writeRepo({
    "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  # a comment\n  - \"!packages/ignored\"\n",
    "package.json": JSON.stringify({ name: "root", private: true }),
    "tsconfig.json": JSON.stringify({ extends: "@tsconfig/strictest/tsconfig.json", compilerOptions: { baseUrl: ".", paths: { "@app/*": ["packages/app/src/*"] } } }),
    "packages/app/package.json": JSON.stringify({ name: "@acme/app", main: "src/main.ts" }),
    "packages/app/src/main.ts": 'import { util } from "@acme/util"\nimport { local } from "@app/local"\nimport { deep } from "@acme/util/src/deep"\nexport const main = util + local + deep\n',
    "packages/app/src/local.ts": "export const local = 1\n",
    "packages/util/package.json": JSON.stringify({ name: "@acme/util", main: "src/index.ts" }),
    "packages/util/src/index.ts": "export const util = 1\n",
    "packages/util/src/deep.ts": "export const deep = 1\n",
    "packages/ignored/package.json": JSON.stringify({ name: "@acme/ignored" }),
  })
  assert.deepEqual(findWorkspaces(dir, discoverFiles(dir)), [
    { name: "@acme/app", dir: "packages/app" },
    { name: "@acme/util", dir: "packages/util" },
  ])
  assert.deepEqual(edgesOf(dir), [
    "packages/app/src/main.ts static packages/app/src/local.ts [local]",
    "packages/app/src/main.ts static packages/util/src/deep.ts [deep]",
    "packages/app/src/main.ts static packages/util/src/index.ts [util]",
  ])
  const extraction = extract(dir)
  const partition = folderPartition(extraction, 24)
  assert.deepEqual(partition.groups, [
    { id: "packages/app", label: "@acme/app" },
    { id: "packages/util", label: "@acme/util" },
  ])
  assert.equal(extraction.sourceRoot, ".")
})

test("git decides which files count, and the map leaves the repo's index and status untouched", () => {
  const dir = writeRepo({ ".gitignore": "generated/\n", "src/kept.ts": "export const kept = 1\n", "generated/out.ts": "export const out = 1\n" })
  writeFileSync(path.join(dir, "src/new.ts"), 'import { kept } from "./kept"\nexport const fresh = kept\n')
  // The test's own git status may refresh the index, so it runs before the index is measured and after it is checked.
  const before = run("git", ["-C", dir, "status", "--porcelain"]).stdout
  const index = statSync(path.join(dir, ".git", "index")).mtimeMs
  const map = buildRepoMap(dir, 24)
  assert.deepEqual(
    map.files.map((file) => file.path),
    ["src/kept.ts", "src/new.ts"],
  )
  assert.equal(map.meta.dirty, true, "the untracked file makes the map dirty")
  assert.equal(statSync(path.join(dir, ".git", "index")).mtimeMs, index, "the index is not rewritten")
  assert.equal(run("git", ["-C", dir, "status", "--porcelain"]).stdout, before)
})

test("outside git, a walk skips dependencies and build output", () => {
  const dir = writeRepo({ "src/a.ts": "export const a = 1\n", "node_modules/pkg/index.js": "", "dist/a.js": "", "coverage/x.js": "", "build/x.js": "", ".next/x.js": "" }, { git: false })
  assert.deepEqual(
    extract(dir).files.map((file) => file.path),
    ["src/a.ts"],
  )
})

test("tests, declarations and stories are left out and counted", () => {
  const dir = writeRepo({
    "src/a.ts": 'import { b } from "./b"\nexport const a = b\n',
    "src/b.ts": "export const b = 1\n",
    "src/a.test.ts": 'import { a } from "./a"\n',
    "src/a.spec.tsx": "",
    "src/a.stories.tsx": "",
    "src/types.d.ts": "",
    "src/__tests__/x.ts": "",
    "test/helpers.ts": "",
    "tests/e2e.ts": "",
  })
  const extraction = extract(dir)
  assert.deepEqual(
    extraction.files.map((file) => file.path),
    ["src/a.ts", "src/b.ts"],
  )
  assert.equal(extraction.excludedFiles, 7)
})

/** n files of `loc` lines each under `dir`. */
const files = (dir: string, n: number, loc = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/f${i}.ts`, `export const v${i} = 0\n`.repeat(loc)]))

test("a source root holding 70% of the files makes its child folders the groups, and the largest module splits first", () => {
  const dir = writeRepo({ ...files("src/big/one", 3, 100), ...files("src/big/two", 2, 50), ...files("src/big/tiny", 1, 10), ...files("src/big", 1, 5), ...files("src/small", 2), "src/main.ts": "export {}\n", "scripts/build.ts": "export {}\n" })
  const extraction = extract(dir)
  assert.equal(extraction.sourceRoot, "src")
  const partition = folderPartition(extraction, 24)
  assert.deepEqual(
    partition.groups.map((group) => group.id),
    ["scripts", "src", "src/big", "src/small"],
  )
  // src/big's direct file and its one-file folder under 150 lines form its core; src/big/one and two stand alone.
  assert.deepEqual(
    partition.modules.map((module) => `${module.id} ${module.group}`),
    ["scripts scripts", "src src", "src/big/core src/big", "src/big/one src/big", "src/big/two src/big", "src/small src/small"],
  )
  assert.equal(partition.moduleOf.get("src/big/tiny/f0.ts"), "src/big/core")
  assert.equal(partition.modules.find((module) => module.id === "src/big/core")?.label, "src/big (core)")
  // A split that would pass --max-modules stops the splitting.
  assert.deepEqual(
    folderPartition(extraction, 4).modules.map((module) => module.id),
    ["scripts", "src", "src/big", "src/small"],
  )
})

test("with no folder holding 70%, the root's folders are the groups and its own files group as root", () => {
  const dir = writeRepo({ ...files("src", 2), ...files("lib", 2), "index.ts": "export {}\n" })
  const extraction = extract(dir)
  assert.equal(extraction.sourceRoot, ".")
  assert.deepEqual(folderPartition(extraction, 24).groups, [
    { id: ".", label: "root" },
    { id: "lib", label: "lib" },
    { id: "src", label: "src" },
  ])
})

test("entry files come from package.json, HTML pages, scripts, entry names and tool configs", () => {
  const dir = writeRepo({
    "package.json": JSON.stringify({ bin: { tool: "./bin/tool.ts" }, exports: { ".": { import: "./src/index.ts" } }, scripts: { build: "node scripts/build.ts --flag" } }),
    "bin/tool.ts": "",
    "src/index.ts": "",
    "src/deep/index.ts": "",
    "src/cli/main.ts": "",
    "scripts/build.ts": "",
    "scripts/other.ts": "",
    "web/index.html": '<script type="module" src="./app.js"></script><script src="https://cdn.example/x.js"></script>',
    "web/app.tsx": "",
    "vite.config.ts": "",
  })
  assert.deepEqual(extract(dir).entry, {
    files: ["bin/tool.ts", "scripts/build.ts", "src/cli/main.ts", "src/index.ts", "vite.config.ts", "web/app.tsx"],
    rules: ENTRY_RULES,
  })
})

test("the adapter resolves a page's script the way it resolves an import", () => {
  const dir = writeRepo({ "web/index.html": "", "web/app.tsx": "" }, { git: false })
  mkdirSync(path.join(dir, "web", "nested"))
  assert.equal(typescriptAdapter.resolve({ root: dir, workspaces: [] }, "web/index.html", "./app.js"), "web/app.tsx")
  assert.equal(typescriptAdapter.resolve({ root: dir, workspaces: [] }, "web/index.html", "./gone.js"), undefined)
})

test("workspace packages resolve through their own exports and subpaths on a clean checkout with no node_modules", () => {
  const dir = writeRepo({
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    "packages/app/package.json": JSON.stringify({ name: "@acme/app", exports: "./src/index.ts" }),
    "packages/app/src/index.ts": 'import { util } from "@acme/util"\nimport { feature } from "@acme/util/feature"\nimport { pad } from "@acme/util/strings/pad"\nimport { gone } from "@acme/util/missing"\nexport const app = util + feature + pad + gone\n',
    "packages/util/package.json": JSON.stringify({ name: "@acme/util", exports: { ".": { types: "./dist/index.d.ts", import: "./src/index.ts" }, "./feature": "./src/feature.ts", "./strings/*": "./src/strings/*.ts" } }),
    "packages/util/src/index.ts": 'import { app } from "@acme/app"\nexport const util = app\n',
    "packages/util/src/feature.ts": "export const feature = 1\n",
    "packages/util/src/strings/pad.ts": "export const pad = 1\n",
  })
  assert.deepEqual(edgesOf(dir), [
    "packages/app/src/index.ts static packages/util/src/feature.ts [feature]",
    "packages/app/src/index.ts static packages/util/src/index.ts [util]",
    "packages/app/src/index.ts static packages/util/src/strings/pad.ts [pad]",
    "packages/util/src/index.ts static packages/app/src/index.ts [app]",
  ])
  // The package's own import that names nothing it exports is counted, not dropped as an external package.
  assert.equal(extract(dir).unresolvedImports, 1)
  assert.deepEqual(
    buildRepoMap(dir, 24).checks.cycles.runtime.map((cycle) => cycle.modules),
    [["packages/app", "packages/util"]],
  )
})

test("under verbatimModuleSyntax an inline type import still runs its module, and a declaration-level one does not", () => {
  const files = {
    "src/a/index.ts": 'import { type B } from "../b/index.js"\nimport type { C } from "../c/index.js"\nexport { type D } from "../d/index.js"\nexport type A = B | C\n',
    "src/b/index.ts": 'import "../a/index.js"\nexport type B = 1\n',
    "src/c/index.ts": "export type C = 1\n",
    "src/d/index.ts": "export type D = 1\n",
  }
  const verbatim = writeRepo({ ...files, "tsconfig.json": JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }) })
  assert.deepEqual(edgesOf(verbatim), [
    "src/a/index.ts static src/b/index.ts [B]",
    "src/a/index.ts type src/c/index.ts [C]",
    "src/a/index.ts reexport src/d/index.ts [D]",
    "src/b/index.ts static src/a/index.ts []",
  ])
  assert.deepEqual(
    buildRepoMap(verbatim, 24).checks.cycles.runtime.map((cycle) => cycle.modules),
    [["src/a", "src/b"]],
  )
  // Without it, TypeScript drops the inline type import, so the loop closes only through types.
  const elided = writeRepo(files)
  assert.deepEqual(edgesOf(elided).slice(0, 1), ["src/a/index.ts type src/b/index.ts [B]"])
  assert.deepEqual(buildRepoMap(elided, 24).checks.cycles.runtime, [])
})

test("import('...') types are type imports and literal require() calls are runtime imports, unless require is something else", () => {
  const dir = writeRepo({
    "src/a/index.ts": 'export type X = import("../b/types").Y.Z\nexport type All = typeof import("../c/index")\nconst lib = require("../b/lib.cjs")\nexport const a = lib\n',
    "src/b/types.ts": "export type Y = { Z: 1 }\n",
    "src/b/lib.cjs": 'const { a } = require("../a/index")\nmodule.exports = a\n',
    "src/c/index.ts": "export const c = 1\n",
    "src/d/index.js": 'function load(require) {\n  return require("../c/index")\n}\nexport default load\n',
    "src/e/index.js": 'import { createRequire } from "node:module"\nconst require = createRequire(import.meta.url)\nexport const c = require("../c/index")\n',
  })
  assert.deepEqual(edgesOf(dir), [
    "src/a/index.ts static src/b/lib.cjs [*]",
    "src/a/index.ts type src/b/types.ts [Y]",
    "src/a/index.ts type src/c/index.ts [*]",
    "src/b/lib.cjs static src/a/index.ts [*]",
    "src/e/index.js static src/c/index.ts [*]",
  ])
  assert.deepEqual(
    buildRepoMap(dir, 24).checks.cycles.runtime.map((cycle) => cycle.modules),
    [["src/a", "src/b"]],
  )
})

test("a page's script resolves from its own folder, or from the root when it starts with /", () => {
  const dir = writeRepo({
    "web/index.html": '<script type="module" src="src/ui/run.ts"></script><script type="module" src="/src/global/start.js"></script>',
    "web/src/ui/run.ts": "export {}\n",
    "src/global/start.ts": "export {}\n",
    "src/global/other.ts": "export {}\n",
  })
  assert.deepEqual(extract(dir).entry.files, ["src/global/start.ts", "web/src/ui/run.ts"])
})

test("the core module takes an id no child folder has, so folders named core and core-files never share one", () => {
  const dir = writeRepo({ ...files("src/kit/core", 2), ...files("src/kit/core-files", 2), ...files("src/kit/other", 2), ...files("src/kit", 1), ...files("src/app", 2), "src/main.ts": "export {}\n" })
  const partition = folderPartition(extract(dir), 24)
  const ids = partition.modules.map((module) => module.id)
  assert.equal(new Set(ids).size, ids.length, `module ids repeat: ${ids.join(", ")}`)
  assert.deepEqual(ids, ["src", "src/app", "src/kit/core", "src/kit/core-2", "src/kit/core-files", "src/kit/other"])
  assert.equal(partition.moduleOf.get("src/kit/f0.ts"), "src/kit/core-2")
  assert.equal(partition.moduleOf.get("src/kit/core-files/f0.ts"), "src/kit/core-files")
})

test("a workspace import follows tsconfig paths to source before the package's exports point at an unbuilt dist", () => {
  const dir = writeRepo({
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@org/a": ["packages/a/src/index.ts"] } } }),
    "packages/a/package.json": JSON.stringify({ name: "@org/a", exports: "./dist/index.js" }),
    "packages/a/src/index.ts": "export const a = 1\n",
    "packages/b/package.json": JSON.stringify({ name: "@org/b", exports: "./src/index.ts" }),
    "packages/b/src/index.ts": 'import { a } from "@org/a"\nexport const b = a\n',
  })
  assert.deepEqual(edgesOf(dir), ["packages/b/src/index.ts static packages/a/src/index.ts [a]"])
  assert.equal(extract(dir).unresolvedImports, 0)
})

test("a require() takes a workspace package's require export and an import its import export", () => {
  const dir = writeRepo({
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    "packages/core/package.json": JSON.stringify({ name: "@org/core", exports: { ".": { import: "./esm.mjs", require: "./common.cjs" } } }),
    "packages/core/esm.mjs": "export const core = 1\n",
    "packages/core/common.cjs": "module.exports = { core: 1 }\n",
    "packages/app/package.json": JSON.stringify({ name: "@org/app" }),
    "packages/app/index.cjs": 'const { core } = require("@org/core")\nmodule.exports = core\n',
    "packages/app/index.mjs": 'import { core } from "@org/core"\nexport default core\n',
  })
  assert.deepEqual(edgesOf(dir), ["packages/app/index.cjs static packages/core/common.cjs [*]", "packages/app/index.mjs static packages/core/esm.mjs [core]"])
})

test("a require parameter shadows require only inside its own function", () => {
  const dir = writeRepo({
    "src/a/index.js": 'const lib = require("../b/index.cjs")\nfunction wrap(require) {\n  return require("../c/index.cjs")\n}\nfunction later() {\n  if (true) {\n    const require = (name) => name\n    require("../c/index.cjs")\n  }\n  return require("../d/index.cjs")\n}\nmodule.exports = { lib, wrap, later }\n',
    "src/b/index.cjs": "module.exports = 1\n",
    "src/c/index.cjs": "module.exports = 1\n",
    "src/d/index.cjs": "module.exports = 1\n",
  })
  assert.deepEqual(edgesOf(dir), ["src/a/index.js static src/b/index.cjs [*]", "src/a/index.js static src/d/index.cjs [*]"])
})

test("under verbatimModuleSyntax a declaration-level import type is a type import even with a comment before type", () => {
  const dir = writeRepo({
    "tsconfig.json": JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }),
    "src/a/index.ts": 'import /* types */ type { B } from "../b/index.js"\nexport /* types */ type { C } from "../c/index.js"\nexport type A = B\n',
    "src/b/index.ts": "export type B = 1\n",
    "src/c/index.ts": "export type C = 1\n",
  })
  assert.deepEqual(edgesOf(dir), ["src/a/index.ts type src/b/index.ts [B]", "src/a/index.ts type src/c/index.ts [C]"])
})

test("a types-first export serves only type imports: at runtime import and require() take their own files, installed or not", () => {
  const files = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    "packages/core/package.json": JSON.stringify({ name: "@org/core", exports: { ".": { types: "./src/types.ts", import: "./esm.mjs", require: "./common.cjs" } } }),
    "packages/core/src/types.ts": "export type Core = number\n",
    "packages/core/esm.mjs": "export const core = 1\n",
    "packages/core/common.cjs": "module.exports = { core: 1 }\n",
    "packages/app/package.json": JSON.stringify({ name: "@org/app" }),
    "packages/app/index.cjs": 'const { core } = require("@org/core")\nmodule.exports = core\n',
    "packages/app/index.mjs": 'import { core } from "@org/core"\nexport default core\n',
    "packages/app/types.ts": 'import type { Core } from "@org/core"\nexport type App = Core\n',
  }
  const expected = [
    "packages/app/index.cjs static packages/core/common.cjs [*]",
    "packages/app/index.mjs static packages/core/esm.mjs [core]",
    "packages/app/types.ts type packages/core/src/types.ts [Core]",
  ]
  const uninstalled = writeRepo(files)
  assert.deepEqual(edgesOf(uninstalled), expected, "a clean checkout")
  const installed = writeRepo(files)
  mkdirSync(path.join(installed, "node_modules", "@org"), { recursive: true })
  symlinkSync(path.join(installed, "packages", "core"), path.join(installed, "node_modules", "@org", "core"))
  assert.deepEqual(edgesOf(installed), expected, "an installed checkout")
})

test("require in a parameter's default value or as a property key binds nothing; only a bound name shadows it", () => {
  const dir = writeRepo({
    "src/a/index.js": [
      'function run(x = require("../b/b.cjs")) {',
      '  return x + require("../c/c.cjs")',
      "}",
      'function keyed({ require: load }) {',
      '  return load + require("../d/d.cjs")',
      "}",
      "function bound({ require }) {",
      '  return require("../e/e.cjs")',
      "}",
      "module.exports = { run, keyed, bound }",
      "",
    ].join("\n"),
    "src/b/b.cjs": "module.exports = 1\n",
    "src/c/c.cjs": "module.exports = 1\n",
    "src/d/d.cjs": "module.exports = 1\n",
    "src/e/e.cjs": "module.exports = 1\n",
  })
  assert.deepEqual(edgesOf(dir), ["src/a/index.js static src/b/b.cjs [*]", "src/a/index.js static src/c/c.cjs [*]", "src/a/index.js static src/d/d.cjs [*]"])
})

/** The worker edges and boundaries of one app.ts beside two files a worker could run. */
function workers(app: string, more: Record<string, string> = {}) {
  const extraction = extract(writeRepo({ "src/app.ts": app, "src/fit.worker.ts": "export const fit = 1\n", "src/hub.worker.ts": "export const hub = 1\n", ...more }, { git: false }))
  return {
    edges: extraction.fileEdges.filter((edge) => edge.kind === "worker").map((edge) => `${edge.sourceFile}:${edge.line} ${edge.targetFile} [${edge.symbols.join(",")}]`),
    boundaries: extraction.dynamicBoundaries.map((item) => `${item.kind}:${item.line} ${item.expression}`),
    unresolved: extraction.unresolvedImports,
  }
}

test("a Worker or SharedWorker on a literal module URL is a worker edge at its line", () => {
  // The worker is the file's only reference, so nothing but the pre-scan can bring its syntax tree in.
  assert.deepEqual(workers('export const run = () =>\n  new Worker(new URL("./fit.worker.ts", import.meta.url), { type: "module" })\n'), { edges: ["src/app.ts:2 src/fit.worker.ts [*]"], boundaries: [], unresolved: 0 })
  assert.deepEqual(workers("new SharedWorker(new URL(`./hub.worker.js?v=1`, import.meta.url))\n"), { edges: ["src/app.ts:1 src/hub.worker.ts [*]"], boundaries: [], unresolved: 0 })
  // A URL needs no ./ to name the file beside it, and types and parentheses change nothing.
  assert.deepEqual(workers('const w = new (Worker as any)((new URL("fit.worker.ts" as string, import.meta.url)) as URL)\n').edges, ["src/app.ts:1 src/fit.worker.ts [*]"])
  for (const gone of ["./gone.worker.ts", "gone.worker.ts"]) assert.deepEqual(workers(`new Worker(new URL("${gone}", import.meta.url))\n`), { edges: [], boundaries: [], unresolved: 1 }, gone)
})

test("a worker edge counts as a runtime import of its module", () => {
  const map = buildRepoMap(writeRepo({ "src/ui/app.ts": 'new Worker(new URL("../jobs/fit.worker.ts", import.meta.url))\n', "src/jobs/fit.worker.ts": "export {}\n" }), 24)
  assert.deepEqual(map.graph.edges.map((edge) => [edge.source, edge.target, edge.label]), [["src/ui", "src/jobs", "worker loads"]])
  assert.deepEqual(map.edgeDetails.map(({ kinds, typeOnly }) => ({ kinds, typeOnly })), [{ kinds: ["worker"], typeOnly: false }])
})

test("a worker whose URL the source does not state is a dynamic boundary, and one on another host is neither", () => {
  assert.deepEqual(
    workers(
      [
        "new Worker(new URL(`./${name}.worker.ts`, import.meta.url))",
        "new SharedWorker(address)",
        'new Worker(new URL("./fit.worker.ts", document.baseURI))',
        'new Worker("./fit.worker.ts")',
        'new Worker(new URL("https://cdn.example/x.js", import.meta.url))',
        'new Worker("data:text/javascript,0")',
      ].join("\n"),
    ),
    {
      edges: [],
      boundaries: [
        "worker:1 new Worker(new URL(`./${name}.worker.ts`, import.meta.url))",
        "worker:2 new SharedWorker(address)",
        'worker:3 new Worker(new URL("./fit.worker.ts", document.baseURI))',
        'worker:4 new Worker("./fit.worker.ts")',
      ],
      unresolved: 0,
    },
  )
})

const START = 'new Worker(new URL("./fit.worker.ts", import.meta.url))'

for (const [name, source] of [
  ["a parameter", `const run = (Worker: any) => { ${START} }`],
  ["a block binding", `{ class Worker { constructor(_: URL) {} }; ${START} }`],
  ["an exported class", `export class Worker { constructor(_: URL) {} }\n${START}`],
  ["a named class expression", `const Pool = class Worker { constructor(_: URL) {}; more() { ${START} } }`],
  ["an import", `import { Worker } from "bullmq"\n${START}\nnew Worker(queue)`],
  ["a namespace import", `import * as Worker from "./hub.worker"\n${START}`],
  ["a SharedWorker binding", `function run(SharedWorker: any) { ${START.replace("Worker", "SharedWorker")} }`],
] as const) {
  test(`${name} that shadows the worker constructor makes no worker edge, only a boundary for the module URL it is given`, () => {
    // Whether it starts the file is not known, so it is neither claimed nor passed over. A queue's worker takes no module URL.
    const { edges, boundaries } = workers(source)
    assert.deepEqual(edges, [])
    assert.deepEqual(boundaries.filter((item) => item.startsWith("worker")).map((item) => item.replace(/^\w+:\d+ /, "")), [name === "a SharedWorker binding" ? START.replace("Worker", "SharedWorker") : START])
  })
}

test("a shadowed URL makes no worker edge, only a boundary, and the shadow ends with its scope", () => {
  assert.deepEqual(workers(`function run(URL: any) { ${START} }\n${START}`), { edges: ["src/app.ts:2 src/fit.worker.ts [*]"], boundaries: [`worker:1 ${START}`], unresolved: 0 })
  assert.deepEqual(workers(`import { URL } from "./hub.worker"\n${START}`), { edges: [], boundaries: [`worker:2 ${START}`], unresolved: 0 })
})

test("Node's own Worker and URL, and types of the same name, hide nothing", () => {
  assert.deepEqual(workers(`import { Worker } from "node:worker_threads"\nimport { URL } from "node:url"\n${START}`).edges, ["src/app.ts:3 src/fit.worker.ts [*]"])
  assert.deepEqual(workers(`interface Worker { id: string }\ndeclare const URL: any\n${START}`).edges, ["src/app.ts:3 src/fit.worker.ts [*]"])
})

test("a namespace import named URL keeps its exact reads", () => {
  const extraction = extract(writeRepo({ "src/app.ts": 'import * as URL from "./url"\nURL.parse\n', "src/url.ts": "export const parse = 1, format = 2\n" }, { git: false }))
  assert.deepEqual(extraction.fileEdges.map((edge) => edge.symbols), [["parse"]])
  assert.deepEqual(extraction.dynamicBoundaries, [])
})

test("an imported name that an object inherits, such as toString, reads like any other", () => {
  for (const name of ["toString", "constructor", "hasOwnProperty", "valueOf", "__proto__"]) {
    const { edges } = workers(`import { ${name} } from "mdast-util-to-string"\nimport * as hub from "./hub.worker"\nhub.hub\n${START}`)
    assert.deepEqual(edges, ["src/app.ts:4 src/fit.worker.ts [*]"], name)
  }
})

const URL_ARG = 'new URL("./fit.worker.ts", import.meta.url)'

for (const source of [
  `new window.Worker(${URL_ARG})`,
  `new globalThis.Worker(new globalThis.URL("./fit.worker.ts", import.meta.url))`,
  `new self.SharedWorker(${URL_ARG})`,
  `new (window as any)["Worker"](${URL_ARG})`,
  `import { Worker as NodeWorker } from "node:worker_threads"; new NodeWorker(${URL_ARG})`,
  `import { Worker as Thread } from "worker_threads"; new Thread(${URL_ARG})`,
  `import * as wt from "node:worker_threads"; new wt.Worker(${URL_ARG})`,
  `import wt from "node:worker_threads"; new wt.Worker(${URL_ARG})`,
  `import wt = require("node:worker_threads"); new wt.Worker(${URL_ARG})`,
  `const { Worker } = await import("node:worker_threads"); new Worker(${URL_ARG})`,
  `const { Worker: Thread } = await import("node:worker_threads"); new Thread(${URL_ARG})`,
  `const { Worker } = require("node:worker_threads"); new Worker(${URL_ARG})`,
  `const Worker = require("worker_threads").Worker; new Worker(${URL_ARG})`,
  `async function run() { const wt = await import("node:worker_threads"); const { Worker } = wt; new Worker(${URL_ARG}) }`,
  `import { createRequire } from "node:module"; const require = createRequire(import.meta.url); const wt = require("node:worker_threads"); new wt.Worker(${URL_ARG})`,
  `new (window?.Worker)(${URL_ARG})`,
  `const W = Worker; new W(${URL_ARG})`,
  `class Pool extends Worker { constructor() { super(${URL_ARG}, { type: "module" }) } }`,
  `import wt from "node:worker_threads"; export default class extends wt.Worker { constructor() { super(${URL_ARG}) } }`,
  `const Pool = class extends globalThis.SharedWorker { constructor() { super(${URL_ARG}) } }`,
  `class Pool extends Worker {}; class Fast extends Pool {}; new Fast(${URL_ARG})`,
]) {
  test("a worker edge comes from " + source, () => {
    const { edges, boundaries } = workers(source)
    assert.deepEqual([edges, boundaries], [["src/app.ts:1 src/fit.worker.ts [*]"], []])
  })
}

test("a worker constructor the source does not settle leaves a boundary, and a shadow of a known one makes no edge", () => {
  for (const [source, start] of [
    [`function run(window: any) { new window.Worker(${URL_ARG}) }`, `new window.Worker(${URL_ARG})`],
    [`import { Worker as NodeWorker } from "node:worker_threads"; function run(NodeWorker: any) { new NodeWorker(${URL_ARG}) }`, `new NodeWorker(${URL_ARG})`],
    [`import("node:worker_threads").then(({ Worker }) => new Worker(${URL_ARG}))`, `new Worker(${URL_ARG})`],
    [`import Worker from "web-worker"; new Worker(${URL_ARG})`, `new Worker(${URL_ARG})`],
    [`import * as wt from "node:worker_threads"; new wt.Worker(file)`, "new wt.Worker(file)"],
  ]) assert.deepEqual(workers(source!), { edges: [], boundaries: [`worker:1 ${start}`], unresolved: 0 }, source)
  assert.deepEqual(workers('import { Worker as Queue } from "bullmq"; import * as mq from "bullmq"; new Queue("jobs"); new mq.Worker("jobs", run)'), { edges: [], boundaries: [], unresolved: 0 })
})

/** The text every boundary of `source` quotes. No name in these files ends in Worker, so only the module URL can have them read. */
const quotedBoundaries = (source: string) => workers(source).boundaries.map((item) => item.replace(/:\d+ /, " "))

test("a module URL given to any class the source does not settle leaves a boundary, and a built-in one none", () => {
  const start = `new Ctor(${URL_ARG})`
  for (const source of [`const Ctor = globalThis[kind] ?? null; ${start}`, `import { Ctor } from "./ctor"; ${start}`, `let Ctor; Ctor = pick(); ${start}`, `function run(Ctor: any) { ${start} }`]) {
    assert.deepEqual(workers(source).edges, [], source)
    assert.deepEqual(quotedBoundaries(source), [`worker ${start}`], source)
  }
  assert.deepEqual(quotedBoundaries(`const Ctor = globalThis.Worker ?? null; ${start}`), [`worker ${start}`])
  for (const source of [`new URL(${URL_ARG})`, `new Request(${URL_ARG})`, `new Headers({ location: ${URL_ARG}.href })`, "new Headers({ location: new URL(path, import.meta.url).href })", `class Bad extends Error { constructor() { super(${URL_ARG}) } }`]) assert.deepEqual(workers(source), { edges: [], boundaries: [], unresolved: 0 }, source)
  // A binding named like a built-in is no built-in.
  assert.deepEqual(quotedBoundaries(`import { Image } from "./image"; new Image(${URL_ARG})`), [`worker new Image(${URL_ARG})`])
})

test("a module URL reaches an unsettled class through a name, a member, a call or an option", () => {
  for (const [before, start] of [
    [`const url = ${URL_ARG}; `, "new Pool(url)"],
    [`const url = ${URL_ARG}; `, "new Pool({ url })"],
    [`const url = ${URL_ARG}; const run = () => `, "new Pool(url.href)"],
    [`const { href } = ${URL_ARG}; `, "new Pool(href)"],
    [`const filename = fileURLToPath(${URL_ARG}); const options = { filename }; `, "new Pool(options)"],
    ["", `new Pool(${URL_ARG}.href)`],
    ["", `new Pool({ filename: ${URL_ARG}.href })`],
    ["", `new Pool(4, { workers: [{ filename: String(${URL_ARG}) }] })`],
    ["", "new Pool({ filename: new URL(`./${name}`, import.meta.url).href })"],
  ] as const) {
    const source = `import { Pool } from "piscina"; ${before}${start}`
    assert.deepEqual(workers(source), { edges: [], boundaries: [`worker:1 ${start}`], unresolved: 0 }, source)
  }
})

test("an unsettled class leaves no boundary for a URL no source file can answer, a shadowed name or a worker someone else starts", () => {
  for (const source of [
    'new DatabaseSync(new URL("./app.db", import.meta.url))',
    'new Schema(new URL("./schema.graphql", import.meta.url))',
    'new Headers({ location: new URL("/login", import.meta.url).href })',
    'new Pool(new URL("./gone.worker.ts", import.meta.url))',
    'new Pool(new URL("./sub", import.meta.url))',
    "new DatabaseSync(new URL(`./${name}.db`, import.meta.url))",
    'new DatabaseSync(new URL("./" + name + ".db?mode=ro", import.meta.url))',
    "new Pool(new URL(`./${name}/other.worker.ts`, import.meta.url))",
    'new Pool(new URL("./logo.png", import.meta.url))',
    'new Pool({ data: new URL("./data.json?v=1", import.meta.url).href })',
    "new Pool(new URL(`./icons/${name}.svg`, import.meta.url))",
    'const root = new URL("../", import.meta.url); new Pool({ root })',
    'new Pool(new URL("https://cdn.example/x.js", import.meta.url))',
    `const url = ${URL_ARG}; function run(url: string) { new Pool(url) }`,
    `const url = ${URL_ARG}; new Pool({ url: 1 }, options.url)`,
  ]) assert.deepEqual(workers(`import { DatabaseSync, Headers, Pool, Schema } from "acme"; ${source}`, { "src/sub/index.ts": "export {}\n" }), { edges: [], boundaries: [], unresolved: 0 }, source)
  // What a computed URL does say must fit a source file, by the name it is compiled to as well.
  for (const url of ["`./${name}.worker.js`", "`../${dir}/fit.worker`", '"./" + name + ".worker.ts?v=1"', "name"]) {
    assert.deepEqual(quotedBoundaries(`import { Pool } from "piscina"; new Pool(new URL(${url}, import.meta.url))`), [`worker new Pool(new URL(${url}, import.meta.url))`])
  }
  // The Worker inside is the one that loads the file, so its edge is all there is to say.
  for (const source of [`new Pool(new Worker(${URL_ARG}))`, `const worker = new Worker(${URL_ARG}); new Pool({ worker })`]) {
    assert.deepEqual(workers(`import { Pool } from "piscina"; ${source}`), { edges: ["src/app.ts:1 src/fit.worker.ts [*]"], boundaries: [], unresolved: 0 }, source)
  }
})

test("super() is a worker's only for the class around it", () => {
  assert.deepEqual(quotedBoundaries("class Pool extends Worker { constructor(url: URL) { super(url) } }"), ["worker super(url)"])
  assert.deepEqual(quotedBoundaries(`import { Base } from "./base"; class Pool extends Base { constructor() { super(${URL_ARG}) } }`), [`worker super(${URL_ARG})`])
  // A queue's class inside a worker's takes a name, not a file.
  assert.deepEqual(workers('import { Base } from "base"; class Pool extends Worker { more() { return class extends Base { constructor() { super("jobs") } } } }'), { edges: [], boundaries: [], unresolved: 0 })
})

test("a worker URL that is empty, a query, a fragment or a folder never stands for the index file beside it", () => {
  for (const url of ["", "?x=1", "#frag", "#", ".", "./", "./?x=1", "..", "sub/", "./sub", "sub", "sub?worker", "@/sub", "./pkg"]) {
    assert.deepEqual(workers(`new Worker(new URL("${url}", import.meta.url))`, {
      "src/index.ts": "export {}\n", "index.ts": "export {}\n", "src/sub/index.ts": "export {}\n",
      "src/pkg/package.json": '{ "main": "main.ts" }', "src/pkg/main.ts": "export {}\n",
      "tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
    }), { edges: [], boundaries: [], unresolved: 1 }, url)
  }
  // Naming the index file, in the URL or in the config behind it, is no guess.
  for (const url of ["./sub/index", "./sub/index.ts", "sub/index.js", "#sub"]) {
    assert.deepEqual(workers(`new Worker(new URL("${url}", import.meta.url))`, { "src/sub/index.ts": "export {}\n", "package.json": '{ "imports": { "#sub": "./src/sub/index.ts" } }' }).edges, ["src/app.ts:1 src/sub/index.ts [*]"], url)
  }
})

test("a worker URL resolves a package.json import and a tsconfig alias, after the file beside it", () => {
  const more = {
    "package.json": JSON.stringify({ name: "app", imports: { "#workers/*": "./src/workers/*" } }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"], "fit.worker.ts": ["./src/hub.worker.ts"] } } }),
    "src/index.ts": "export {}\n",
    "src/workers/fit.ts": "export {}\n",
  }
  for (const [url, target] of [["#workers/fit.ts", "src/workers/fit.ts"], ["#workers/fit.ts?v=1", "src/workers/fit.ts"], ["@/workers/fit.ts", "src/workers/fit.ts"], ["@/workers/fit.ts?worker#x", "src/workers/fit.ts"], ["fit.worker.ts", "src/fit.worker.ts"]]) {
    assert.deepEqual(workers(`new Worker(new URL("${url}", import.meta.url))`, more), { edges: [`src/app.ts:1 ${target} [*]`], boundaries: [], unresolved: 0 }, url)
  }
})

test("a bundler query on a workspace package's file names the file, in an import and in a worker URL", () => {
  const dir = writeRepo({
    "package.json": '{ "workspaces": ["packages/*"] }',
    "packages/jobs/package.json": '{ "name": "@acme/jobs", "exports": { "./fit": "./src/fit.ts" } }',
    "packages/jobs/src/fit.ts": "export const fit = 1\n",
    "packages/app/package.json": '{ "name": "@acme/app" }',
    "packages/app/main.ts": 'import fit from "@acme/jobs/fit?worker"\nnew Worker(new URL("@acme/jobs/fit?v=1", import.meta.url))\n',
  }, { git: false })
  assert.deepEqual(edgesOf(dir), ["packages/app/main.ts static packages/jobs/src/fit.ts [default]", "packages/app/main.ts worker packages/jobs/src/fit.ts [*]"])
  assert.equal(extract(dir).unresolvedImports, 0)
})
