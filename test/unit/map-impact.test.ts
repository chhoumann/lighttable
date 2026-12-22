import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, readdirSync, rmSync, symlinkSync, watch, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { buildRepoMap } from "../../src/map/build.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { CLI, lighttable, ROOT, run, tempDir, writeRepo } from "../helpers.ts"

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

test("namespace reads retain use lines and computed reads stay possible dependents", (t) => {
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
  assert.deepEqual(map.diff!.dependents.map(({ file, line }) => [file, line]), [["src/known.ts", 3], ["src/unknown.ts", 1]])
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

function compareFiles(files: Record<string, string>, changed: string, text: string) {
  const repo = writeRepo(files)
  writeFileSync(path.join(repo, changed), text)
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  assert.equal(result.code, 0, result.stderr)
  return parseRepoMap(JSON.parse(result.stdout), assert.fail)!
}

test("a changed binding reaches exports that read it, without crossing a shadowing parameter", () => {
  const code = "export const rate = 1, price = () => rate, same = (rate: number) => rate"
  const { diff } = compareFiles({
    "leaf.ts": code,
    "user.ts": 'import {price} from "./leaf"',
    "other.ts": 'import {same} from "./leaf"',
  }, "leaf.ts", code.replace("1", "2"))
  assert.deepEqual(diff!.files[0]!.symbols, ["price", "rate"])
  assert.deepEqual(diff!.dependents.map((item) => item.file), ["user.ts"])
})

test("private helpers propagate alongside a changed sibling through chained and cyclic bindings", () => {
  const code = "function helper() { return flag ? 1 : a() }\nconst nested = () => helper()\nexport const a = () => nested(), b = 1, c = 0"
  const { diff } = compareFiles({ "leaf.ts": code }, "leaf.ts", code.replaceAll("1", "2"))
  assert.deepEqual(diff!.files[0]!.symbols, ["a", "b"])
})

test("unscoped top-level effects keep all consumers even when another export changed", () => {
  const code = "export const a = {}, b = 1\nsetup(a, 1)"
  const { diff } = compareFiles({ "leaf.ts": code, "user.ts": 'import {a} from "./leaf"' }, "leaf.ts", code.replaceAll("1", "2"))
  assert.equal(diff!.dependents[0]?.file, "user.ts")
})

for (const effect of ["register(routes)", "const load = () => routes; register(load)"]) {
  test("top-level effect reads retain sibling consumers through " + effect, () => {
    const code = `const routes = 1; ${effect}; export const a = 1; export const b = 1`
    const { diff } = compareFiles({
      "leaf.ts": code,
      "user.ts": 'import {a} from "./leaf"',
    }, "leaf.ts", code.replace("routes = 1", "routes = 2").replace("b = 1", "b = 2"))
    assert.deepEqual(diff!.dependents.map(({ file, hop }) => [file, hop]), [["user.ts", 1]])
    assert.deepEqual(diff!.files[0]!.symbols, ["*", "b"])
  })
}

test("destructured and string namespace keys keep precise reads and escapes stay possible", () => {
  const use = (body: string) => 'import * as ns from "./leaf"\n' + body
  const map = compareFiles({
    "leaf.ts": leaf,
    "destructure.ts": use("const {a: local, same} = ns"),
    "key.ts": use('ns["a"]'),
    "other.ts": use('ns["same"]'),
    "escape.ts": use("reg(ns); ns.same"),
    "export.ts": use("export default ns"),
    "spy.test.ts": use('spy(ns, "a")'),
  }, "leaf.ts", leaf.replace("a = 1", "a = 3"))
  assert.deepEqual(map.diff!.dependents.map((item) => item.file), ["destructure.ts", "escape.ts", "export.ts", "key.ts"])
  assert.deepEqual(map.diff!.affectedTests.map((item) => item.file), ["spy.test.ts"])
  assert.deepEqual(map.dynamicBoundaries?.map((item) => item.file), ["escape.ts", "export.ts", "spy.test.ts"])
  assert.deepEqual(map.fileEdges.find((edge) => edge.sourceFile === "destructure.ts")?.sites?.[0]?.reads, [{ line: 2, symbol: "a" }, { line: 2, symbol: "same" }])
  assert.deepEqual(map.fileEdges.find((edge) => edge.sourceFile === "escape.ts")?.symbols, ["*", "same"])
})

test("changed test helpers reach tests without introducing production dependencies", () => {
  const map = compareFiles({
    "test/helpers.ts": leaf,
    "test/x.test.ts": 'import {a} from "./helpers"',
    "prod.ts": 'import {a} from "./test/helpers"',
  }, "test/helpers.ts", leaf.replace("a = 1", "a = 3"))
  assert.deepEqual(map.diff!.affectedTests.map(({ file, hop }) => [file, hop]), [["test/x.test.ts", 1]])
  assert.deepEqual(map.diff!.dependents, [])
  assert.deepEqual(map.fileEdges, [])
})

test("import then export preserves siblings but a local use still reaches the rest of the module", () => {
  const forwarding = 'import {a as local, same} from "./leaf"\nexport {local as renamed, same}'
  const { diff } = compareFiles({
    "leaf.ts": leaf,
    "hub.ts": forwarding,
    "mixed.ts": forwarding + "\nexport const derived = local",
    "unused.ts": 'import {same} from "./hub"',
    "used.ts": 'import {renamed} from "./hub"',
    "consumer.ts": 'import {derived} from "./mixed"',
  }, "leaf.ts", leaf.replace("a = 1", "a = 3"))
  assert.deepEqual(diff!.dependents.map(({ file, hop }) => [file, hop]), [["hub.ts", 1], ["mixed.ts", 1], ["consumer.ts", 2], ["used.ts", 2]])
})

test("external namespace escapes and computed members are outside the repository graph", () => {
  const repo = writeRepo({ "app.ts": 'import * as React from "react"\nimport * as path from "node:path"\nwrap(React); mock(path); path[key]' })
  const result = lighttable(["map", repo, "--json"])
  assert.equal(result.code, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).dynamicBoundaries, [])
})

for (const example of [
  "switch (x) { case 1: const ns = local; ns.same; break }",
  "namespace Inner { const ns = local; ns.same }",
  "function f() { enum ns { same }; return ns.same }",
  "function f() { type ns = unknown; type T = ns.same }",
  "function f() { interface ns {}; type T = ns.same }",
  "function f<ns>() { type T = ns.same }",
  "type F = (ns: number) => void",
  "type Tuple = [ns: string]",
]) {
  test("namespace scoping ignores local names in " + example, () => {
    const repo = writeRepo({ "leaf.ts": leaf, "app.ts": 'import * as ns from "./leaf"\n' + example + "\nns.a" })
    const result = lighttable(["map", repo, "--json"])
    assert.equal(result.code, 0, result.stderr)
    const map = JSON.parse(result.stdout)
    assert.deepEqual([map.fileEdges[0].symbols, map.dynamicBoundaries], [["a"], []])
  })
}

test("a require after 3000 concatenated terms is found without overflowing the call stack", () => {
  const repo = writeRepo({ "leaf.ts": leaf, "app.ts": 'const message = ' + '"s" + '.repeat(3000) + 'require("./leaf")' })
  const result = lighttable(["map", repo, "--json"])
  assert.equal(result.code, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).fileEdges[0].targetFile, "leaf.ts")
})

test("a mapped folder absent at base is all added", () => {
  const repo = writeRepo({ "existing.ts": leaf })
  mkdirSync(path.join(repo, "pkg"))
  writeFileSync(path.join(repo, "pkg/new.ts"), leaf)
  const result = lighttable(["map", path.join(repo, "pkg"), "--base", "HEAD", "--json"])
  assert.equal(result.code, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).diff.files[0].status, "added")
})

test("snapshot reads raw tracked files despite required smudge filters and archive attributes", () => {
  const repo = writeRepo({ ".gitattributes": "*.ts filter=broken export-ignore", "dist/leaf.ts": leaf })
  const result = lighttable(["map", repo, "--head", "HEAD", "--json"], { env: {
    ...process.env, GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "filter.broken.smudge", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "filter.broken.required", GIT_CONFIG_VALUE_1: "true",
  } })
  assert.equal(result.code, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).files.map((file: { path: string }) => file.path), ["dist/leaf.ts"])
})

for (const file of ["src/leaf.ts", "templates/app/leaf.ts"]) {
  test("map --base skips an unparseable template tsconfig while indexing " + file, () => {
    const repo = writeRepo({ [file]: leaf, "templates/app/tsconfig.json": "{{options}}" })
    const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
    assert.equal(result.code, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).diff.files, [{ path: file, status: "unchanged", symbols: [] }])
  })
}

for (const entry of ["dangling symlink", "gitlink"] as const) {
  test("map --base skips a tracked " + entry + " with a source extension", () => {
    const repo = writeRepo({ "src/leaf.ts": leaf })
    const git = (...args: string[]) => {
      const result = run("git", ["-C", repo, ...args])
      assert.equal(result.code, 0, result.output)
      return result.stdout.trim()
    }
    if (entry === "dangling symlink") {
      symlinkSync("absent.ts", path.join(repo, "src/gone.ts"))
      git("add", "src/gone.ts")
    } else {
      mkdirSync(path.join(repo, "vendor/three.js"), { recursive: true })
      git("update-index", "--add", "--cacheinfo", "160000", git("rev-parse", "HEAD"), "vendor/three.js")
    }
    git("-c", "user.name=Acme Bot", "-c", "user.email=bot@acme.example", "commit", "-qm", entry)
    const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
    assert.equal(result.code, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).diff.files, [{ path: "src/leaf.ts", status: "unchanged", symbols: [] }])
  })
}

test("a gitignored extended config resolves aliases identically at a clean base", () => {
  const repo = writeRepo({
    ".gitignore": ".generated/",
    "tsconfig.json": '{"extends":"./.generated/tsconfig.json"}',
    "src/leaf.ts": leaf,
    "src/app.ts": 'import {a} from "@alias/leaf"',
  })
  mkdirSync(path.join(repo, ".generated"))
  writeFileSync(path.join(repo, ".generated/tsconfig.json"), '{"compilerOptions":{"paths":{"@alias/*":["../src/*"]}}}')
  const result = lighttable(["map", repo, "--base", "HEAD", "--json"])
  assert.equal(result.code, 0, result.stderr)
  const map = JSON.parse(result.stdout)
  assert.equal(map.fileEdges[0]?.targetFile, "src/leaf.ts")
  assert.deepEqual(map.diff.addedEdges, [])
})

test("unknown revisions are CLI usage errors without an internal stack", () => {
  const result = lighttable(["map", "--base", "missing-revision", "--json"])
  assert.equal(result.code, 2, result.stderr)
  assert.match(result.stderr, /missing-revision.*\nRun lighttable map --help/)
  assert.doesNotMatch(result.stderr, /\n\s+at /)
})

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test("snapshot cleanup on " + signal, { skip: process.platform === "win32" }, async () => {
    const temp = tempDir("signals")
    const child = spawn(process.execPath, [CLI, "map", ROOT, "--base", "HEAD", "--head", "HEAD", "--json"], {
      env: { ...process.env, TMPDIR: temp }, stdio: "ignore",
    })
    let sent = false
    const watcher = watch(temp, (_, file) => {
      if (!sent && file?.startsWith("lighttable-map-")) sent = child.kill(signal)
    })
    try {
      const [code, reason] = await once(child, "exit")
      assert.ok(sent, "the signal must interrupt a live checkout")
      assert.deepEqual(readdirSync(temp).filter((file) => file.startsWith("lighttable-map-")), [], "the interrupted checkout must be removed")
      assert.ok(reason === signal || code === (signal === "SIGINT" ? 130 : 143), String(code))
    } finally {
      watcher.close()
    }
  })
}

test("changing a declaration kind reaches readers without including unrelated siblings", () => {
  const code = "export const rate = 1; export const price = rate, same = 0"
  const { diff } = compareFiles({ "leaf.ts": code, "user.ts": 'import {same} from "./leaf"' }, "leaf.ts", code.replace("const", "let"))
  assert.deepEqual(diff!.files[0]!.symbols, ["price", "rate"])
  assert.deepEqual(diff!.dependents, [])
})

test("adding a sibling to an import does not change exports that use the original binding", () => {
  const code = 'import type {A} from "./types"\nexport type First = A'
  const { diff } = compareFiles({
    "types.ts": "export type A = 1; export type B = 2",
    "hub.ts": code,
    "user.ts": 'import type {First} from "./hub"',
  }, "hub.ts", code.replace("{A}", "{A, B}") + "\nexport type Second = B")
  assert.deepEqual(diff!.files.find((item) => item.path === "hub.ts")!.symbols, ["Second"])
  assert.deepEqual(diff!.dependents, [])
})
