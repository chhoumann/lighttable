import assert from "node:assert/strict"
import { mkdirSync, statSync, writeFileSync } from "node:fs"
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
