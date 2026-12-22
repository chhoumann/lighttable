import assert from "node:assert/strict"
import { readdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { buildRepoMap } from "../../src/map/build.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { lighttable, run, tempDir, writeRepo } from "../helpers.ts"

const leaf = "export const a = 1, same = 2\nexport type Shape = string\nexport default 0\n"

function mapped(sources: Record<string, string>) {
  const repo = writeRepo(sources, { git: false })
  try {
    return buildRepoMap(repo, 24)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
}

for (const length of [2, 3]) {
  test(`star forwarding finds the definition beyond a ${length}-node cycle`, () => {
    const chain = Object.fromEntries(Array.from({ length }, (_, i) => [`${i}.ts`, `export * from "./${(i + 1) % length}"\n`]))
    chain[`${length - 1}.ts`] += 'export * from "./leaf"'
    const map = mapped({ ...chain, "leaf.ts": leaf, "app.ts": 'import {a} from "./0"' })
    const edge = map.forwardedEdges?.find((item) => item.sourceFile === "app.ts")
    assert.equal(edge?.targetFile, "leaf.ts", "the star cycle must still reach leaf.ts")
    assert.equal(edge.sites?.[0]?.via?.length, length)
  })
}

test("a diamond resolves once, ambiguous stars, local overrides and default do not forward", () => {
  const map = mapped({
    "leaf.ts": leaf,
    "left.ts": 'export * from "./leaf"',
    "right.ts": 'export * from "./leaf"',
    "other.ts": "export const same = 3",
    "hub.ts": 'export * from "./left"\nexport * from "./right"\nexport * from "./other"\nexport type Shape = number',
    "app.ts": 'import def, {a, same, type Shape} from "./hub"',
  })
  assert.deepEqual(map.forwardedEdges?.filter((edge) => edge.sourceFile === "app.ts").map((edge) => [edge.targetFile, edge.symbols, edge.sites?.length]), [["leaf.ts", ["a"], 1]])
})

test("aliased re-exports, namespace exports and type stars preserve every source line", () => {
  const map = mapped({
    "leaf.ts": leaf,
    "one.ts": '\nexport {a as b} from "./leaf"\nexport type * from "./leaf"',
    "two.ts": 'export {b as c} from "./one"\nexport type * from "./one"\nexport * as api from "./leaf"',
    "app.ts": '// 😀\r\nimport {c} from "./two"\nimport type {Shape} from "./two"\nimport {api} from "./two"\napi.a',
  })
  const direct = map.fileEdges.find((edge) => edge.sourceFile === "app.ts" && edge.kind === "static")
  assert.equal(direct?.line, 2, "first import line after a non-ASCII comment")
  assert.deepEqual(direct.sites?.map((site) => site.line), [2, 4])
  const via = map.forwardedEdges?.filter((edge) => edge.sourceFile === "app.ts" && edge.targetFile === "leaf.ts")
  assert.deepEqual(via?.find((edge) => edge.kind === "static")?.sites?.find((site) => site.line === 2), {
    line: 2, symbols: ["a"], via: [{ file: "two.ts", line: 1 }, { file: "one.ts", line: 2 }],
  })
  assert.deepEqual(via?.find((edge) => edge.kind === "static")?.sites?.find((site) => site.line === 4)?.via, [{ file: "two.ts", line: 3 }])
  assert.deepEqual(via?.find((edge) => edge.kind === "type")?.sites, [{ line: 3, symbols: ["Shape"], via: [{ file: "two.ts", line: 2 }, { file: "one.ts", line: 3 }] }])
})

test("namespace members respect function, block, loop and destructured bindings and type positions", () => {
  const map = mapped({
    "leaf.ts": leaf,
    "app.ts": [
      'import * as ns from "./leaf"',
      "type T = ns.Shape",
      "const value = ns.a",
      "function f(ns: any) { return ns.same }",
      "function g({ns}: any) { return ns.same }",
      "{ const ns = local; ns.same }",
      "for (const ns of many) ns.same",
      "const obj = { ns: value }; obj.ns",
      "function h() { if (flag) { var ns = local }; return ns.same }",
    ].join("\n"),
  })
  assert.deepEqual(map.fileEdges.flatMap((edge) => edge.symbols).sort(), ["Shape", "a"])
  assert.deepEqual(map.dynamicBoundaries, [])
})

test("computed import, require, namespace lookup and escape stop at their exact source site", () => {
  const map = mapped({
    "leaf.ts": leaf,
    "app.ts": [
      'import * as ns from "./leaf"',
      'import("./" + key + ".ts")',
      "require /* loader */ (file)",
      "ns[key]",
      "consume(ns)",
      "function f(require, ns) { require(file); ns[key] }",
      "import(`./leaf`)",
    ].join(";\n"),
  })
  assert.deepEqual(map.dynamicBoundaries, [
    { file: "app.ts", line: 2, kind: "import", expression: 'import("./" + key + ".ts")' },
    { file: "app.ts", line: 3, kind: "require", expression: "require /* loader */ (file)" },
    { file: "app.ts", line: 4, kind: "namespace", expression: "ns[key]" },
    { file: "app.ts", line: 5, kind: "escape", expression: "ns" },
  ])
  assert.equal(map.fileEdges.find((edge) => edge.kind === "dynamic")?.line, 7)
})

function fixture() {
  const repo = writeRepo({
    "src/lib/leaf.ts": leaf,
    "src/lib/gone.ts": "export const gone = 0",
    "src/api/hub.ts": 'export {a as renamed, same} from "../lib/leaf"',
    "src/ui/app.ts": 'import {renamed} from "../api/hub"\nexport const view = renamed',
    "src/ui/direct.ts": '\nimport {a} from "../lib/leaf"\nexport const direct = a',
    "src/ui/sibling.ts": 'import {same} from "../lib/leaf"',
    "src/ui/other.ts": 'import {same} from "../api/hub"',
    "src/ui/old.ts": 'import {gone} from "../lib/gone"',
    "test/app.test.ts": '\nimport {view} from "../src/ui/app"',
    "src/ui/direct.spec.ts": 'import {direct} from "./direct"',
    "test/other.test.ts": 'import "../src/ui/other"',
  })
  writeFileSync(path.join(repo, "src/lib/leaf.ts"), leaf.replace("a = 1", "a = 3"))
  rmSync(path.join(repo, "src/lib/gone.ts"))
  writeFileSync(path.join(repo, "src/ui/new.ts"), 'import {same} from "../lib/leaf"')
  return repo
}

test("map --base compares the dirty worktree, including additions, removals and changed export bodies", (t) => {
  const repo = fixture()
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  assert.equal(result.code, 0, result.stderr)
  const map = parseRepoMap(JSON.parse(result.stdout), assert.fail)!
  const files = map.diff!.files
  assert.deepEqual(files.find((file) => file.path === "src/lib/leaf.ts"), { path: "src/lib/leaf.ts", status: "modified", symbols: ["a"] })
  assert.equal(files.find((file) => file.path === "src/ui/app.ts")?.status, "unchanged")
  assert.equal(files.find((file) => file.path === "src/lib/gone.ts")?.status, "removed")
  assert.equal(files.find((file) => file.path === "src/ui/new.ts")?.status, "added")
  assert.equal(map.graph.nodes.find((node) => node.id === "src/lib")?.status, "modified")
  assert.deepEqual(map.diff!.addedEdges.map((edge) => edge.sourceFile), ["src/ui/new.ts"])
  assert.deepEqual(map.diff!.removedEdges.map((edge) => [edge.sourceFile, edge.line]), [["src/ui/old.ts", 1]])
})

test("reverse traversal counts physical hops through aliases, filters siblings, and isolates tests", (t) => {
  const repo = fixture()
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  assert.equal(result.code, 0, result.stderr)
  const map = parseRepoMap(JSON.parse(result.stdout), assert.fail)!
  const hops = ({ file, line, hop }: { file: string; line: number; hop: number }) => [file, line, hop]
  assert.deepEqual(map.diff!.dependents.map(hops), [["src/api/hub.ts", 1, 1], ["src/ui/direct.ts", 2, 1], ["src/ui/old.ts", 1, 1], ["src/ui/app.ts", 1, 2]])
  assert.deepEqual(map.diff!.affectedTests.map(hops), [["src/ui/direct.spec.ts", 1, 2], ["test/app.test.ts", 2, 3]])
  assert.equal(map.files.length, 8)
  rmSync(path.join(repo, "test"), { recursive: true })
  rmSync(path.join(repo, "src/ui/direct.spec.ts"))
  const withoutTests = buildRepoMap(repo, 24)
  assert.deepEqual(map.checks, withoutTests.checks)
  assert.deepEqual(map.fileEdges, withoutTests.fileEdges)
})

test("an explicit head reads clean snapshots, ignores local edits and leaves no checkouts on success or failure", (t) => {
  const repo = fixture()
  const temp = tempDir("checkouts")
  t.after(() => { for (const dir of [repo, temp]) rmSync(dir, { recursive: true, force: true }) })
  const git = (...args: string[]) => run("git", ["-C", repo, ...args]).stdout.trim()
  const status = git("status", "--short")
  const map = (head: string) => lighttable(["map", repo, "--base", "HEAD", "--head", head, "--json"], { env: { ...process.env, TMPDIR: temp } })
  const result = map("HEAD")
  assert.equal(result.code, 0, result.stderr)
  const data = parseRepoMap(JSON.parse(result.stdout), assert.fail)!
  assert.ok(data.diff!.files.every((file) => file.status === "unchanged"))
  assert.equal(data.meta.dirty, false)
  assert.equal(data.meta.head, git("rev-parse", "HEAD"))
  assert.match(map("oops").stderr, /oops/)
  assert.equal(git("status", "--short"), status)
  assert.deepEqual(readdirSync(temp), [])
})

test("editing a star barrel affects only the names whose definitions changed", (t) => {
  const repo = writeRepo({
    "src/leaf.ts": leaf,
    "src/other.ts": "export const next = 9",
    "src/hub.ts": 'export * from "./leaf"',
    "src/stable.ts": 'import {a} from "./hub"',
    "src/new.ts": 'import {next} from "./hub"',
  })
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  writeFileSync(path.join(repo, "src/hub.ts"), 'export * from "./leaf"\nexport * from "./other"')
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  const diff = parseRepoMap(JSON.parse(result.stdout), assert.fail)!.diff!
  assert.deepEqual(diff.files.find((file) => file.path === "src/hub.ts")?.symbols, ["next"])
  assert.deepEqual(diff.dependents.map((item) => item.file), ["src/new.ts"])
})

test("namespace reads retain use lines and a computed-only read cannot prove symbol impact", (t) => {
  const repo = writeRepo({
    "src/leaf.ts": leaf,
    "src/known.ts": 'import * as ns from "./leaf"\nconst { value } = obj\nuse(ns.a)',
    "src/unknown.ts": 'import * as ns from "./leaf"\nuse(ns[key])',
    "src/sibling.ts": 'import * as ns from "./leaf"\nuse(ns.same)',
  })
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  writeFileSync(path.join(repo, "src/leaf.ts"), leaf.replace("a = 1", "a = 9"))
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  const map = parseRepoMap(JSON.parse(result.stdout), assert.fail)!
  assert.deepEqual(map.diff!.dependents.map(({ file, line }) => [file, line]), [["src/known.ts", 3]])
  assert.equal(map.dynamicBoundaries?.[0]?.file, "src/unknown.ts")
})

test("type stars stay type-only, and unresolved re-exports cannot stand in for definitions", () => {
  const map = mapped({
    "src/leaf.ts": leaf,
    "src/types.ts": 'export type * from "./leaf"',
    "src/foreign.ts": 'export {foreign} from "external"',
    "src/hub.ts": 'export * from "./foreign"',
    "src/app.ts": 'import {Shape} from "./types"\nimport {foreign} from "./hub"\ntype T = Shape',
  })
  assert.deepEqual(map.forwardedEdges?.map((edge) => [edge.sourceFile, edge.targetFile, edge.kind]), [["src/app.ts", "src/leaf.ts", "type"]])
})

test("a local import exported later preserves the re-export line and the original binding", () => {
  const map = mapped({
    "leaf.ts": leaf,
    "hub.ts": 'import {a as local} from "./leaf"\n\nexport {local as value}',
    "app.ts": 'import {value} from "./hub"',
  })
  assert.deepEqual(map.forwardedEdges?.[0]?.sites, [{ line: 1, symbols: ["a"], via: [{ file: "hub.ts", line: 3 }] }])
})
