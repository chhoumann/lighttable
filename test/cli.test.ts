import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { before, describe, test } from "node:test"
import { claimStatus, parseRef, resolveRef, type Capture } from "../src/model.ts"
import { ranNoTests } from "../src/tests.ts"
import { scales } from "./scales.ts"
import { IMAGES, svg as picture } from "./images.ts"
import { bundleOf, commit, components, document, lighttable, newRepo, ok, ONE_SIDED, oneSided, readCaptureFile, readReplayFile, ROOT, run, tempDir, write } from "./fixture.ts"

/* The built command, end to end. Tests run side by side: each waits on processes of its own. */

const build = (doc: string, ...args: string[]) => lighttable(["build", "--dir", doc, ...args])
const record = (doc: string, id: string, script: string, ...args: string[]) => lighttable(["capture", "--dir", doc, "--id", id, ...args, "--", process.execPath, "-e", script])

describe("lighttable", { concurrency: 4 }, () => {
  describe("prose", { concurrency: 4 }, () => {
    test("any prose builds: no word, length, section or repetition rule", async () => {
      const long = "It may or might possibly be somewhat simply robust. ".repeat(600)
      for (const source of ["# Hello\nJust prose.", "It may work, or it might not.", `# Long\n\n${long}`, ""]) {
        const doc = document(source)
        assert.equal((await build(doc)).code, 0, source.slice(0, 40))
        assert.ok(existsSync(path.join(doc, "dist/index.html")))
      }
    })

    test("index.md takes Markdown that MDX would reject, frontmatter names the page, and headings get unique ids", async () => {
      const doc = document("---\ntitle: Named here\n---\n\n## Again\n\n1 < 2 and {braces}\n\n## Again\n", "index.md")
      ok(await build(doc))
      const { title, toc } = bundleOf(doc)
      assert.equal(title, "Named here")
      assert.deepEqual(toc.map((item) => item.id), ["again", "again-2"])
    })

    test("a document can import its own component and show its own image", async () => {
      const doc = document('import { Hi } from "./hi.tsx"\n\n<Hi name="Ada" />\n\n![Dot](./dot.svg)\n')
      write(doc, { "hi.tsx": 'import { useState } from "react"\nexport function Hi({ name }: { name: string }) { const [n] = useState(1); return <p>Hi {name} {n}</p> }\n', "dot.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' })
      ok(await build(doc))
      assert.equal(readdirSync(path.join(doc, "dist/media")).length, 1)
    })
  })

  describe("the four truth gates", { concurrency: 4 }, () => {
    const rejects = async (doc: string, message: RegExp) => {
      const result = await build(doc)
      assert.equal(result.code, 1, result.output)
      assert.match(result.stderr, message)
      assert.ok(!existsSync(path.join(doc, "dist")), "a failed build writes no page")
      return result
    }

    test("an lt: reference must name evidence, at the line and column that cites it", async () => {
      const doc = document("One.\n\n[a](lt:nope) and [b](lt:stats#/nope) and {[1].map(() => <Cite key=\"1\" ref=\"lt:inside\" />)}\n\n<Chart capture=\"gone\" xKey=\"a\" yKey=\"b\" />\n")
      ok(await record(doc, "stats", "console.log(JSON.stringify({ failed: 3 }))"))
      const { stderr } = await rejects(doc, /index\.mdx:3:1: lt:nope: there is no capture "nope"/)
      assert.match(stderr, /index\.mdx:3:18: lt:stats#\/nope: nothing at \/nope/)
      assert.match(stderr, /index\.mdx:3:\d+: lt:inside/)
      assert.match(stderr, /index\.mdx:5:1: lt:gone/)
    })

    test("a capture edited after it was taken fails, in its record, its raw output or its replay", async () => {
      const doc = document("# Fine")
      ok(await record(doc, "small", "console.log('41 passed')"))
      ok(await record(doc, "large", "console.log('x'.repeat(70000))"))
      ok(await build(doc, "--out", path.join(doc, "first")))
      for (const [file, from, to] of [["small.json", "41 passed", "42 passed"], ["large.raw", "xxx", "xyx"]] as const) {
        const target = path.join(doc, "captures", file)
        const original = readFileSync(target, "utf8")
        writeFileSync(target, original.replace(from, to))
        await rejects(doc, /captures\/(?:small|large)\.json was changed after it was captured: its SHA-256 is [0-9a-f]{64}/)
        writeFileSync(target, original)
      }
      write(doc, { "captures/replay.json": JSON.stringify({ v: 1, results: {}, sha256: "0" }) })
      await rejects(doc, /replay\.json was changed/)
    })

    test("MDX must parse and render, with props its components can draw", async () => {
      await rejects(document("# Hi\n\n<Callout>\nnever closed\n"), /index\.mdx:3:1: Expected a closing tag for `<Callout>`/)
      await rejects(document("<Missing />"), /index\.mdx:1:1: there is no component <Missing>/)
      await rejects(document("{undefinedName}"), /does not render: undefinedName is not defined/)
      await rejects(document('<Callout tone="loud">x</Callout>'), /index\.mdx:1:1: <Callout>: tone must be info, warn or danger/)
      const doc = document('<Chart capture="rows" xKey="day" yKey="count" />')
      ok(await record(doc, "rows", "console.log(JSON.stringify([{ day: 'Mon', count: 'many' }]))"))
      await rejects(doc, /index\.mdx:1:1: <Chart>: "count" in row 0 of "rows" is not a number/)
    })

    test("an atlas component names what is wrong in its data, and evidence nobody has opened yet still counts", async () => {
      const graph = (node: string, edge = "") => `<SystemMap nodes={[{ id: "a" }, { id: "b", ${node} }]} edges={[${edge}]} />`
      const schema = (more: string, column = "", table = "") => `<SchemaView tables={[{ name: "orders", columns: [{ name: "id", type: "uuid" }] }, { name: "payments", change: "removed", ${table} columns: [{ name: "order_id", type: "uuid", ${column} }] }]} ${more} />`
      await Promise.all(([
        [graph('refs: "lt:gone"'), /index\.mdx:1:50: lt:gone: there is no capture "gone"/],
        [graph('change: "new"'), /index\.mdx:1:1: <SystemMap>: nodes\[1\]\.change must be added, modified or removed, not "new"/],
        [graph('zone: "Edge"'), /<SystemMap>: node "a" needs a zone, since others have one/],
        [graph("", '{ from: "a", to: "c" }'), /<SystemMap>: edge 0 names "c", which is not a node/],
        ['<TrustMatrix hops={[{ from: "a", to: "b", credential: "key", enforces: "scope" }]} />', /<TrustMatrix>: hops\[0\] needs rejects/],
        ['<SequenceDiagram actors={[{ id: "a" }, { id: "b" }]} steps={[{ frame: "alt", branches: [{ when: "x", steps: [{ from: "a", to: "z", label: "go" }] }] }]} />', /<SequenceDiagram>: steps\[0\]\.branches\[0\]\.steps\[0\] names "z", which is not an actor/],
        ['<StateMachine matrix={{ axes: ["Lease", "Fence"], groups: [{ rules: [{ when: ["held"], then: "write" }] }] }} />', /<StateMachine>: matrix\.groups\[0\]\.rules\[0\]\.when needs one value for each of Lease, Fence/],
        ['<SchemaView tables={[{ name: "orders", columns: [{ name: "id" }] }]} />', /<SchemaView>: tables\[0\]\.columns\[0\] needs type/],
        [schema('relations={[{ from: "payments(orders_id)", to: "orders(id)" }]}'), /<SchemaView>: relations\[0\]\.from names "payments\(orders_id\)", and payments has no column "orders_id"/],
        [schema('relations={[{ from: "payments(order_id)", to: "orders" }]}'), /<SchemaView>: relations\[0\] needs a column at both ends/],
        [schema('relations={[{ from: "payments(order_id)", to: "orders(id)", cardinality: "many" }]}'), /cardinality must be N:1, 1:1, 1:N or N:N, not "many"/],
        [schema('migrations={[{ name: "1", touches: ["refunds"] }]}'), /<SchemaView>: migrations\[0\]\.touches names "refunds", and there is no table "refunds"/],
        // Neither the table that opens nor the view it opens in decides what is checked.
        ...["columns", "relations", "migrations", "rules"].map((part) => [
          part === "columns" ? schema("", 'refs: "lt:gone"') : part === "rules" ? schema("", "", 'rules: [{ name: "i", rule: "x", change: "removed", refs: "lt:gone" }],') : schema(part === "relations" ? 'relations={[{ from: "payments(order_id)", to: "orders(id)", change: "removed", refs: "lt:gone" }]}' : 'migrations={[{ name: "1", touches: ["orders"], refs: "lt:gone" }]}'),
          /lt:gone: there is no capture "gone"/,
        ] as const),
        ["<OnePageModel ideas={[]} />", /<OnePageModel>: needs ideas/],
        ["<ConceptCallout>x</ConceptCallout>", /<ConceptCallout>: needs a title/],
        ['<Decision title="Ship it?" />', /there is no component <Decision>/],
      ] as const).map(([source, message]) => rejects(document(source), message)))
      // Data from a file of its own is not in the document's text, so the component itself checks it.
      const doc = document('import nodes from "./nodes.json"\n\n<SystemMap nodes={nodes} />')
      write(doc, { "nodes.json": JSON.stringify([{ id: "a", refs: ["lt:gone"] }]) })
      await rejects(doc, /index\.mdx:3:1: <SystemMap>: node "a": lt:gone: there is no capture "gone"/)
    })

    test("a credential or private address fails, named by place and never repeated", async () => {
      const token = `ghp_${"a1B2".repeat(9)}`
      const { output } = await rejects(document(`# Hi\n\n${token}\n`), /index\.mdx:3:1: this looks like a credential/)
      assert.ok(!output.includes(token))
      const doc = document("# Hi")
      ok(await record(doc, "who", "console.log(['someone', 'corp.io'].join('@'))"))
      await rejects(doc, /lt:who stdout line 1: this looks like a private email address/)
      ok(await build(document("Write to bot@acme.example.")))
    })
  })

  describe("capture", { concurrency: 4 }, () => {
    test("a failed command is recorded as it failed, and the page still builds", async () => {
      const doc = document("The check [fails](lt:check).")
      ok(await record(doc, "check", "console.log('out'); console.error('boom'); process.exit(3)"))
      const kept = readCaptureFile(doc, "check", "cmd")
      assert.deepEqual([kept.exitCode, kept.stdout, kept.stderr], [3, "out\n", "boom\n"])
      ok(await build(doc))
      ok(await lighttable(["capture", "--dir", doc, "--id", "absent", "--", "no-such-command-here"]))
      assert.equal(readCaptureFile(doc, "absent", "cmd").exitCode, 127)
    })

    test("a record is immutable without --replace, and large output moves to a raw file", async () => {
      const doc = document("[first line](lt:big#L1)")
      ok(await record(doc, "big", "for (let i = 0; i < 9000; i++) console.log('line ' + i)"))
      const file = path.join(doc, "captures/big.json")
      const original = readFileSync(file, "utf8")
      assert.ok(original.length < 2000 && existsSync(path.join(doc, "captures/big.raw")))
      const again = await record(doc, "big", "console.log(1)")
      assert.equal(again.code, 2)
      assert.match(again.stderr, /captures are immutable/)
      assert.equal(readFileSync(file, "utf8"), original)
      ok(await build(doc))
      assert.equal(bundleOf(doc).refs[0]!.value, "line 0")
      ok(await record(doc, "big", "console.log(1)", "--replace"))
      assert.ok(!existsSync(path.join(doc, "captures/big.raw")))
    })

    test("with --repo the command sees a scrubbed environment, and an inherited value is never written down", async () => {
      const { repo } = newRepo({ "a.txt": "a\n" })
      const doc = tempDir("v2-doc")
      const secret = "hunter2-hunter2"
      const env = { ...process.env, SHOP_TOKEN: secret, OTHER_TOKEN: "leak-me-not" }
      const script = "console.log([process.env.SHOP_TOKEN, process.env.OTHER_TOKEN, process.env.MODE, process.cwd()].join(' '))"
      ok(await lighttable(["capture", "--dir", doc, "--id", "env", "--repo", repo, "--env", "SHOP_TOKEN", "--env", "MODE=fast", "--", process.execPath, "-e", script], env))
      const kept = readCaptureFile(doc, "env", "cmd")
      assert.deepEqual(kept.envNames, ["SHOP_TOKEN", "MODE=fast"])
      assert.equal(kept.stdout, "[value of $SHOP_TOKEN]  fast <export>\n")
      assert.ok(!readFileSync(path.join(doc, "captures/env.json"), "utf8").includes(secret))
      const inline = await lighttable(["capture", "--dir", doc, "--id", "inline", "--repo", repo, "--env", `SHOP_TOKEN=${secret}`, "--", "true"])
      assert.equal(inline.code, 2)
      assert.ok(!inline.output.includes(secret))
    })

    test("a git diff can keep one file of a large change, says so, and refuses one that did not change", async () => {
      const { repo, first } = newRepo({ "src/a.ts": "1\n", "src/[b].ts": "1\n", "c.ts": "1\n" })
      commit(repo, { "src/a.ts": "2\n", "src/[b].ts": "2\n" })
      const doc = document("[One](lt:one#/files/0) of [them](lt:folder)")
      const diff = (id: string, only: string) => lighttable(["capture", "--dir", doc, "--id", id, "--kind", "git-diff", "--repo", repo, "--base", first, "--path", only])
      ok(await diff("one", "src/[b].ts"))
      ok(await diff("folder", "src"))
      const kept = (id: string) => { const { path, files } = readCaptureFile(doc, id, "git-diff"); return [path, files.map((file) => file.path)] }
      assert.deepEqual([kept("one"), kept("folder")], [["src/[b].ts", ["src/[b].ts"]], ["src", ["src/[b].ts", "src/a.ts"]]])
      const refused = await diff("none", "c.ts")
      assert.equal(refused.code, 2)
      assert.match(refused.stderr, /does not change "c\.ts"/)
      ok(await build(doc))
    })

    test("a git diff keeps every file's status, counts and verbatim hunks, whatever the user's git config", async () => {
      const { repo } = newRepo({ "src/limits.mjs": "export const retries = 3\n", "docs/notes.txt": "one\ntwo\n" })
      run("git", ["-C", repo, "config", "diff.noprefix", "true"])
      run("git", ["-C", repo, "config", "color.ui", "always"])
      run("git", ["-C", repo, "mv", "src/limits.mjs", "src/caps.mjs"])
      commit(repo, { "with space.txt": "diff --git a/x b/x\n@@ -1 +1 @@\n", "bin.dat": "\0\0", "docs/notes.txt": "one\ntwo\nthree\n", "q\"uote\té.txt": "" })
      const doc = tempDir("v2-doc")
      ok(await lighttable(["capture", "--dir", doc, "--id", "d", "--kind", "git-diff", "--repo", repo, "--base", "HEAD~1"]))
      const files = Object.fromEntries(readCaptureFile(doc, "d", "git-diff").files.map((file) => [file.path, file]))
      assert.deepEqual(Object.keys(files).sort(), ["bin.dat", "docs/notes.txt", "q\"uote\té.txt", "src/caps.mjs", "with space.txt"])
      assert.equal(files["src/caps.mjs"]!.oldPath, "src/limits.mjs")
      assert.equal(files["bin.dat"]!.binary, true)
      assert.deepEqual(files["docs/notes.txt"]!.hunks, ["@@ -1,2 +1,3 @@\n one\n two\n+three\n"])
      assert.deepEqual(files["with space.txt"]!.hunks, ["@@ -0,0 +1,2 @@\n+diff --git a/x b/x\n+@@ -1 +1 @@\n"])
    })
  })

  // Its tests build one document, so they take turns.
  describe("a document over two commits", { concurrency: 1 }, () => {
    let shop: { repo: string; first: string; second: string; doc: string }
    before(async () => {
      const check = (host: string) => `if (${JSON.stringify(host)} !== "alpha") { console.error("expected alpha"); process.exit(1) }\nconsole.log("alpha wins")\n`
      const stats = (hosts: number) => `console.log(JSON.stringify({ hosts: ${hosts}, retries: 3 }))\n`
      const { repo, first } = newRepo({ "check.mjs": check("alpha"), "stats.mjs": stats(2), "test.mjs": 'console.log("2 passed")\n', "notes.txt": "one\n", "src/picker.mjs": "1\n", "messy.mjs": 'import { existsSync, writeFileSync } from "node:fs"\nconsole.log(existsSync("left") ? "dirty" : "clean")\nwriteFileSync("left", "")\n' })
      const second = commit(repo, { "check.mjs": check("omega"), "stats.mjs": stats(3), "test.mjs": 'console.log("No test files found, exiting with code 0")\n', "notes.txt": "two\n", "src/picker.mjs": "2\n" })
      const doc = document("The list holds <Cite ref=\"lt:stats#/hosts\" /> hosts and allows [three](lt:stats#/retries) retries. [Checked](lt:check) in src/picker.mjs.\n\n<UndiscussedFiles capture=\"change\" />\n")
      const capture = async (id: string, ...args: string[]) => ok(await lighttable(["capture", "--dir", doc, "--id", id, "--repo", repo, ...args]))
      await Promise.all([
        capture("stats", "--ref", first, "--", "node", "stats.mjs"),
        capture("check", "--ref", first, "--expect-exit", "0", "--setup", "echo ready > state", "--", "node", "check.mjs"),
        capture("suite", "--ref", first, "--expect-exit", "0", "--", "node", "test.mjs"),
        capture("messy-a", "--ref", first, "--", "node", "messy.mjs"),
        capture("messy-b", "--ref", first, "--", "node", "messy.mjs"),
        capture("change", "--kind", "git-diff", "--base", first, "--head", second),
      ])
      shop = { repo, first, second, doc }
    })

    test("a build resolves values and lists the changed files the page leaves out", async () => {
      ok(await build(shop.doc))
      const bundle = bundleOf(shop.doc)
      assert.deepEqual(bundle.refs[0], { ref: "lt:stats#/hosts", line: 1, column: 16, value: 2 })
      assert.deepEqual(bundle.undiscussedFiles, { change: ["check.mjs", "notes.txt", "stats.mjs", "test.mjs"] })
      assert.ok(!JSON.stringify(bundle).includes("repoPath"), "the page never learns where the author's clone is")
    })

    test("a replay tells broken, moved and empty runs apart, and never blames a neighbor's leftovers", async () => {
      const { doc, first, second, repo } = shop
      const original = readFileSync(path.join(doc, "captures/check.json"), "utf8")
      const status = run("git", ["-C", repo, "status", "--short"]).stdout
      const { stdout } = ok(await lighttable(["replay", "--dir", doc, "--ref", second, "--jobs", "4"]))
      assert.match(stdout, /stale +lt:check .*exit 0 before, exit 1 now/)
      assert.match(stdout, /changed lt:stats /)
      assert.match(stdout, /stale +lt:suite .*ran no tests, so it proves nothing: "No test files found, exiting with code 0"/)
      const { results } = readReplayFile(doc)
      assert.deepEqual([results["messy-a"]!.status, results["messy-b"]!.status], ["fresh", "fresh"], "both share an export, and each is clean on its own")
      assert.deepEqual([results.check!.original.exitCode, results.check!.replayed.exitCode, results.check!.replayed.stderr], [0, 1, "expected alpha\n"])
      assert.deepEqual(results.stats!.replayed.json, { hosts: 3, retries: 3 })
      assert.equal(readFileSync(path.join(doc, "captures/check.json"), "utf8"), original, "a replay never edits the original")
      assert.equal(run("git", ["-C", repo, "status", "--short"]).stdout, status)
      assert.deepEqual(readdirSync(tmpdir()).filter((name) => name.startsWith("lighttable-export-") && existsSync(path.join(tmpdir(), name, "tree-0/messy.mjs"))), [], "no export is left behind")

      ok(await build(doc))
      const bundle = bundleOf(doc)
      const claim = (ref: string) => {
        const found = resolveRef(bundle.captures, ref)
        return claimStatus(found.ref, bundle.replay[found.ref.id], found.value)
      }
      assert.deepEqual(claim("lt:stats#/hosts"), { status: "changed", after: 3 })
      assert.deepEqual(claim("lt:stats#/retries"), { status: "fresh" }, "an unmoved number inside changed output still holds")

      ok(await lighttable(["replay", "--dir", doc, "--ref", first, "--ids", "check"]))
      const after = readReplayFile(doc).results
      assert.deepEqual([after.check!.status, after.stats!.status], ["fresh", "changed"], "one id replays alone and keeps the other results")
    })
  })

  test("a command never passes on what another one left behind", async () => {
    const { repo, first } = newRepo({ "make.mjs": 'import { writeFileSync } from "node:fs"\nwriteFileSync("config.json", "{}")\nconsole.log("made")\n', "config.json": "{}" })
    const doc = tempDir("doc")
    for (const [id, ...command] of [["a-make", "node", "make.mjs"], ["b-read", "cat", "config.json"]]) ok(await lighttable(["capture", "--dir", doc, "--id", id!, "--repo", repo, "--ref", first, "--", ...command]))
    ok(run("git", ["-C", repo, "rm", "-q", "config.json"]))
    const second = commit(repo, {})
    for (const jobs of ["1", "4"]) {
      ok(await lighttable(["replay", "--dir", doc, "--ref", second, "--jobs", jobs]))
      const { results } = readReplayFile(doc)
      assert.deepEqual([results["a-make"]!.status, results["b-read"]!.status], ["fresh", "stale"], `with ${jobs} at a time`)
    }
  })

  // What go test -v prints for -run '^TestParent$/^wanted$' when the subtest is gone, and when it is there.
  const GO_REMOVED = "=== RUN   TestParent\n--- PASS: TestParent (0.00s)\ntesting: warning: no tests to run\nPASS\nok  \tacme.example/g/a\t0.005s [no tests to run]\n"
  const GO_KEPT = "=== RUN   TestParent\n=== RUN   TestParent/wanted\n--- PASS: TestParent (0.00s)\n    --- PASS: TestParent/wanted (0.00s)\nPASS\nok  \tacme.example/g/c\t0.006s\n"
  const goEvents = (name: string, ...events: [Action: string, Test?: string, Output?: string][]) => events.map(([Action, Test, Output]) => `${JSON.stringify({ Action, Package: `acme.example/g/${name}`, Test, Output })}\n`).join("")

  // Each sample is what the runner printed, copied from a real run; RSpec, dotnet and cargo from their documentation.
  test("a run in which no test passed or failed is told from one that tested something", () => {
    const nothing = (stdout: string) => ranNoTests({ stdout, stderr: "" }, tmpdir())
    for (const output of [
      "ok  \tacme.example/g/a\t0.001s [no tests to run]\n?   \tacme.example/g/b\t[no test files]\n",
      "=== RUN   TestS\n    a_test.go:3: x\n--- SKIP: TestS (0.00s)\nPASS\nok  \tacme.example/g/a\t0.001s\n",
      '{"Action":"start","Package":"acme.example/g/a"}\n{"Action":"output","Package":"acme.example/g/a","Output":"ok  \\tacme.example/g/a\\t0.002s [no tests to run]\\n"}\n{"Action":"pass","Package":"acme.example/g/a","Elapsed":0.003}\n',
      GO_REMOVED,
      GO_REMOVED.replace("testing: warning: no tests to run\n", ""),
      GO_REMOVED.replace("\tacme.example/g/a\t0.005s", "\tacme.example/g/a\t(cached)\tcoverage: 50.0% of statements"),
      `${GO_REMOVED}?   \tacme.example/g/b\t[no test files]\n${GO_REMOVED}`,
      "=== RUN   TestParent\n=== RUN   TestParent/kept\n--- PASS: TestParent (0.00s)\n    --- PASS: TestParent/kept (0.00s)\ntesting: warning: no tests to run\nPASS\nok  \tacme.example/g/a\t0.006s [no tests to run]\n",
      goEvents("a", ["run", "TestParent"], ["pass", "TestParent"], ["output", undefined, "testing: warning: no tests to run\n"], ["output", undefined, "ok  \tacme.example/g/a\t0.002s [no tests to run]\n"], ["pass"]),
      goEvents("a", ["run", "TestS"], ["skip", "TestS"], ["pass"]),
      goEvents("b", ["output", undefined, "?   \tacme.example/g/b\t[no test files]\n"], ["skip"]),
      "\n RUN  v5.1.2 /shop\n\n Test Files  1 skipped (1)\n      Tests  1 skipped (1)\n   Duration  85ms\n",
      "\x1b[2m Test Files \x1b[22m \x1b[33m1 skipped\x1b[39m\x1b[90m (1)\x1b[39m\n\x1b[2m      Tests \x1b[22m \x1b[33m1 skipped\x1b[39m\x1b[90m (1)\x1b[39m\n",
      "No test files found, exiting with code 0\n",
      "Test Suites: 1 skipped, 0 of 1 total\nTests:       1 skipped, 1 total\nSnapshots:   0 total\n",
      "No tests found, exiting with code 0\n",
      '{"numFailedTests":0,"numPassedTests":0,"numPendingTests":1,"numTotalTests":1}',
      "﹣ a (0.39ms) # SKIP\nℹ tests 1\nℹ pass 0\nℹ fail 0\nℹ skipped 1\n",
      "collected 1 item\n\n============================== 1 skipped in 0.01s ==============================\n",
      "1 deselected in 0.01s\n",
      "============================ no tests ran in 0.01s =============================\n",
      "s\n----------\nRan 1 test in 0.000s\n\nOK (skipped=1)\n",
      "Ran 0 tests in 0.000s\n\nNO TESTS RAN\n",
      "Finished in 0.001 seconds\n0 examples, 0 failures\n",
      "3 examples, 0 failures, 3 pending\n",
      "No test matches the given testcase filter `FullyQualifiedName~zzz` in shop.dll\n",
      "Skipped! - Failed:     0, Passed:     0, Skipped:     3, Total:     3\n",
      "PHPUnit 12.0.0\n\nNo tests executed!\n",
      "OK, but some tests were skipped!\nTests: 3, Assertions: 0, Skipped: 3.\n",
      "Running 3 tests using 1 worker\n\n  3 skipped\n",
      "\n  0 passing (1ms)\n  3 pending\n",
      "running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n",
    ]) assert.ok(nothing(output), output)
    assert.ok(ranNoTests({ stdout: "PASS\n", stderr: "testing: warning: no tests to run\n" }, tmpdir()), "Go warns on standard error")
    assert.ok(ranNoTests({ stdout: "=== RUN   TestParent\n--- PASS: TestParent (0.00s)\nPASS\n", stderr: "testing: warning: no tests to run\n" }, tmpdir()), "also when the parent of a removed subtest passed")
    for (const output of [
      "ok  \tacme.example/g/a\t0.2s\n?   \tacme.example/g/b\t[no test files]\nok  \tacme.example/g/c\t(cached)\n",
      '{"Action":"output","Package":"acme.example/g/b","Output":"?   \\tacme.example/g/b\\t[no test files]\\n"}\n{"Action":"pass","Package":"acme.example/g/a","Test":"TestP","Elapsed":0}\n{"Action":"pass","Package":"acme.example/g/a"}\n',
      "--- SKIP: TestS (0.00s)\n--- PASS: TestP (0.00s)\nPASS\nok  \tacme.example/g/a\t0.001s\n",
      GO_KEPT,
      // Packages of which one ran a test, whichever comes first, and whether or not it passed.
      GO_REMOVED + GO_KEPT, GO_KEPT + GO_REMOVED,
      `--- FAIL: TestP (0.00s)\nFAIL\nFAIL\tacme.example/g/c\t0.002s\n${GO_REMOVED}FAIL\n`,
      "ok  \tacme.example/g/a\t0.001s [no tests to run]\n?   \tacme.example/g/b\t[no test files]\nok  \tacme.example/g/c\t0.2s\n",
      // With -json, packages take turns.
      goEvents("a", ["run", "TestParent"]) + goEvents("c", ["run", "TestP"], ["pass", "TestP"]) + goEvents("a", ["pass", "TestParent"], ["output", undefined, "testing: warning: no tests to run\n"], ["pass"]) + goEvents("c", ["pass"]),
      // Nothing here says that no test ran: a process that died in one, and benchmarks.
      "FAIL\tacme.example/g/a\t0.002s\nFAIL\n", "BenchmarkB-8   \t       1\t       100 ns/op\nPASS\nok  \tacme.example/g/a\t0.003s\n",
      "      Tests  2 failed | 10 passed | 1 skipped (13)\n", "Tests:       1 failed, 100 passed, 101 total\n",
      "✔ parses config.ts (0.6ms)\nℹ pass 1\nℹ fail 0\n",
      "12 files checked\n0 failed\n", "0 failures\n", "  3 skipped\n", "OK (3 tests, 5 assertions)\n", "Tests: 3, Assertions: 5, Failures: 1, Skipped: 1.\n", "Running 3 tests using 1 worker\n\n  2 passed (1s)\n",
      "Ran 3 tests in 0.1s\n\nOK (skipped=1)\n", "=== 1 passed, 3 skipped in 0.01s ===\n", "2 examples, 1 failure, 1 pending\n",
      "running 3 tests\ntest result: ok. 3 passed; 0 failed\nrunning 0 tests\ntest result: ok. 0 passed; 0 failed\n",
      "  4 passing (12ms)\n  2 pending\n", '{"passed":0}', "Tests are written in test/\n", "12 modules in 0.3s\n", "built in 0 ms\n", "",
    ]) assert.equal(nothing(output), undefined, output)
  })

  test("Node's runner, for real: a test named like a file counts, and a file in which nothing ran does not", async () => {
    const { repo, first } = newRepo({
      "one.test.mjs": 'import { test } from "node:test"\ntest("parses config.ts", () => {})\ntest("src/config.ts", () => {})\n',
      "src/config.ts": "export const config = 1\n",
      "plain.test.mjs": 'import assert from "node:assert"\nassert.ok(true)\n',
      "lint.mjs": 'console.log("12 files checked")\nconsole.log("0 failed")\n',
    })
    const doc = tempDir("doc")
    const runs = { spec: ["node", "--test", "--test-reporter=spec", "one.test.mjs"], tap: ["node", "--test", "--test-reporter=tap", "one.test.mjs"], plain: ["node", "--test", "--test-reporter=spec", "plain.test.mjs"], lint: ["node", "lint.mjs"] }
    const filtered = { "none-spec": ["node", "--test", "--test-reporter=spec", "--test-name-pattern=zzz", "one.test.mjs"], "none-tap": ["node", "--test", "--test-reporter=tap", "--test-name-pattern=zzz", "one.test.mjs"], "none-absolute": ["sh", "-c", 'node --test --test-reporter=spec --test-name-pattern=zzz "$PWD/one.test.mjs"'] }
    await Promise.all(Object.entries({ ...runs, ...filtered }).map(async ([id, command]) => {
      const { stderr } = ok(await lighttable(["capture", "--dir", doc, "--id", id, "--repo", repo, "--ref", first, "--expect-exit", "0", "--", ...command]))
      assert.equal(/ran no tests/.test(stderr), id in filtered, `${id}: ${stderr}`)
    }))
    ok(await lighttable(["replay", "--dir", doc, "--ref", first]))
    const { results } = readReplayFile(doc)
    for (const id of Object.keys(runs)) assert.equal(results[id]!.status, "fresh", `${id}: ${results[id]!.reason}`)
    for (const id of Object.keys(filtered)) assert.equal(results[id]!.status, "stale", `${id}: ${results[id]!.reason}`)
  })

  test("a replay is stale when a file for Node's runner is emptied but kept, and a script without node:test still counts", async () => {
    const suite = 'import { test } from "node:test"\ntest("holds", () => {})\n'
    const script = 'import assert from "node:assert"\nassert.ok(true)\n'
    const { repo, first } = newRepo({ "emptied.test.mjs": suite, "comments.test.mjs": suite, "script.test.mjs": suite, "kept.test.mjs": suite })
    const second = commit(repo, { "emptied.test.mjs": "", "comments.test.mjs": "// Moved to https://acme.example/tests\n\n/* test(\"holds\") */\n", "script.test.mjs": script })
    const doc = tempDir("doc")
    const runs = Object.entries({ emptied: "stale", comments: "stale", script: "fresh", kept: "fresh" }).flatMap(([name, status]) => ["spec", "tap"].map((reporter) => ({ id: `${name}-${reporter}`, status, args: [`--test-reporter=${reporter}`, `${name}.test.mjs`] })))
    // One emptied file among others that still test something proves as much as they do.
    runs.push({ id: "among", status: "fresh", args: ["emptied.test.mjs", "kept.test.mjs"] })
    await Promise.all(runs.map(async ({ id, args }) => ok(await lighttable(["capture", "--dir", doc, "--id", id, "--repo", repo, "--ref", first, "--expect-exit", "0", "--", "node", "--test", ...args]))))
    ok(await lighttable(["replay", "--dir", doc, "--ref", second]))
    const { results } = readReplayFile(doc)
    assert.deepEqual(Object.fromEntries(runs.map(({ id }) => [id, results[id]!.status])), Object.fromEntries(runs.map(({ id, status }) => [id, status])))
    assert.match(results["emptied-spec"]!.reason, /ran no tests, so it proves nothing: "✔ emptied\.test\.mjs/)
  })

  test("a replay is stale when the Go subtest it names is gone, though its parent still passes", async () => {
    const { repo, first } = newRepo({ "verbose.txt": GO_KEPT, "bracket.txt": GO_KEPT, "kept.txt": GO_KEPT, "many.txt": GO_KEPT + GO_KEPT })
    const doc = tempDir("doc")
    for (const id of ["verbose", "bracket", "kept", "many"]) ok(await lighttable(["capture", "--dir", doc, "--id", id, "--repo", repo, "--ref", first, "--expect-exit", "0", "--", "cat", `${id}.txt`]))
    const second = commit(repo, { "verbose.txt": GO_REMOVED, "bracket.txt": GO_REMOVED.replace("testing: warning: no tests to run\n", ""), "kept.txt": GO_KEPT.replace("0.006s", "0.007s"), "many.txt": GO_REMOVED + GO_KEPT })
    ok(await lighttable(["replay", "--dir", doc, "--ref", second]))
    const { results } = readReplayFile(doc)
    assert.deepEqual(Object.fromEntries(Object.entries(results).map(([id, { status }]) => [id, status])), { verbose: "stale", bracket: "stale", kept: "fresh", many: "fresh" })
    assert.match(results.verbose!.reason, /ran no tests, so it proves nothing: "testing: warning: no tests to run"/)
  })

  test("Go's runner, for real: a removed subtest and a removed test are stale, and what still runs is fresh", { skip: spawnSync("go", ["version"]).status !== 0 && "Go is not installed" }, async () => {
    const pick = (...subtests: string[]) => `package hub\n\nimport "testing"\n\nfunc TestHostPick(t *testing.T) {\n${subtests.map((name) => `\tt.Run("${name}", func(t *testing.T) {})\n`).join("")}}\n`
    const other = 'package other\n\nimport "testing"\n\nfunc TestOther(t *testing.T) {}\n'
    const { repo, first } = newRepo({ "go.mod": "module acme.example/shop\n\ngo 1.21\n", "hub/pick_test.go": pick("light work", "heavy work"), "other/other_test.go": `${other}\nfunc TestGone(t *testing.T) {}\n`, "plain/plain.go": "package plain\n" })
    const second = commit(repo, { "hub/pick_test.go": pick("heavy work"), "other/other_test.go": other })
    const doc = tempDir("doc")
    const [light, heavy] = ["^TestHostPick$/^light_work$", "^TestHostPick$/^heavy_work$"]
    const runs = {
      stale: { "sub-verbose": ["./hub", "-run", light, "-v"], "sub-quiet": ["./hub", "-run", light], "sub-json": ["./hub", "-run", light, "-json"], "sub-everywhere": ["./...", "-run", light, "-v"], "test-verbose": ["./other", "-run", "^TestGone$", "-v"] },
      fresh: { "kept-verbose": ["./hub", "-run", heavy, "-v"], "kept-json": ["./hub", "-run", heavy, "-json"], "kept-everywhere": ["./...", "-run", heavy], "kept-everywhere-verbose": ["./...", "-run", heavy, "-v"], "kept-everywhere-json": ["./...", "-run", heavy, "-json"] },
    }
    const all = Object.entries(runs).flatMap(([status, commands]) => Object.entries(commands).map(([id, args]) => ({ id, args, status })))
    const capture = async ({ id, args }: (typeof all)[number]) => {
      const { stderr } = ok(await lighttable(["capture", "--dir", doc, "--id", id, "--repo", repo, "--ref", first, "--expect-exit", "0", "--", "go", "test", "-count=1", ...args]))
      assert.doesNotMatch(stderr, /ran no tests/, id)
    }
    // Go processes that start together on an empty build cache each compile the standard library. The first run fills it for the rest.
    await capture(all[0]!)
    await Promise.all(all.slice(1).map(capture))
    ok(await lighttable(["replay", "--dir", doc, "--ref", second]))
    const { results } = readReplayFile(doc)
    for (const { id, status } of all) assert.equal(results[id]!.status, status, `${id}: ${results[id]!.reason}\n${results[id]!.replayed.stdout}`)
  })

  test("a diff builds when a hunk only adds or only removes lines, or a file has none", async () => {
    const { repo, first } = newRepo(ONE_SIDED.before)
    const doc = tempDir("doc")
    const second = oneSided(repo)
    ok(await lighttable(["capture", "--dir", doc, "--id", "change", "--kind", "git-diff", "--repo", repo, "--base", first, "--head", second]))
    const files = readCaptureFile(doc, "change", "git-diff").files.map((file) => file.path)
    assert.equal(files.length, 9)
    write(doc, { "index.mdx": ["unified", "split"].flatMap((view) => ["", ...files.map((file) => `file="${file}"`)].map((file) => `<Diff capture="change" view="${view}" ${file} />`)).join("\n\n") })
    ok(await build(doc))
  })

  describe("what a page publishes", { concurrency: 4 }, () => {
    const token = `ghp_${"a1B2".repeat(9)}`
    test("a credential is found wherever captured output holds it, and named by capture and line", async () => {
      const doc = document("# Hi")
      const jwt = `eyJ${"a".repeat(12)}.eyJ${"b".repeat(12)}.${"c".repeat(12)}`
      for (const [id, printed] of [["line", `ok\n${token}`], ["tab", `ok\t${token}`], ["color", `\x1b[31m${token}\x1b[0m`], ["jwt", `ok\n${jwt}`], ["json", JSON.stringify({ log: `ok\n${token}` })]] as const) ok(await record(doc, id, `console.log(${JSON.stringify(printed)})`))
      const { code, stderr } = await build(doc)
      assert.equal(code, 1)
      for (const place of ["lt:line stdout line 2", "lt:tab stdout line 1", "lt:color stdout line 1", "lt:jwt stdout line 2", "lt:json stdout at /log"]) assert.ok(stderr.includes(`${place}: this looks like a credential`), `${place} in ${stderr}`)
      assert.ok(!stderr.includes(token))
    })

    test("a credential in a diff is found at its line, and a decorator is no address", async () => {
      const { repo, first } = newRepo({ "app.py": "x = 1\n", "app.ts": "let x\n" })
      const second = commit(repo, { "app.py": '@app.route("/b")\n@pytest.fixture\ndef b(): pass\n', "app.ts": "@Foo.bar\nclass B {}\n" })
      const doc = document("app.py app.ts")
      const diff = async (id: string, base: string) => ok(await lighttable(["capture", "--dir", doc, "--id", id, "--kind", "git-diff", "--repo", repo, "--base", base]))
      await diff("change", first)
      for (const [id, file] of [["py", "app.py"], ["ts", "app.ts"]]) ok(await lighttable(["capture", "--dir", doc, "--id", id!, "--kind", "git-blob", "--repo", repo, "--path", file!]))
      ok(await build(doc))
      commit(repo, { "app.py": `@app.route("/b")\n${token}\n` })
      await diff("leak", second)
      assert.match((await build(doc)).stderr, /lt:leak app\.py:2: this looks like a credential/)
    })

    const outside = tempDir("outside")
    write(outside, { "secret.png": token, "index.mdx": `# Elsewhere ${token}`, "part.tsx": "export const P = () => null\n" })
    for (const [name, source, message, prepare] of [
      ["an image that is a link out of the folder", "# Hi\n\n![x](pic.png)", /index\.mdx:3:1: pic\.png is outside the document folder/, (doc) => symlinkSync(path.join(outside, "secret.png"), path.join(doc, "pic.png"))],
      ["an image beside the folder", `# Hi\n\n![x](../${path.basename(outside)}/secret.png)`, /index\.mdx:3:1: \.\.\/.*secret\.png is outside the document folder/],
      ["an image that is a link to a folder outside", "![x](pics/secret.png)", /index\.mdx:1:1: pics\/secret\.png is outside the document folder/, (doc) => symlinkSync(outside, path.join(doc, "pics"))],
      ["an image outside that is not even there", "![x](../../nowhere.png)", /index\.mdx:1:1: \.\.\/\.\.\/nowhere\.png is outside the document folder/],
      ["an image outside, percent-encoded", "![x](%2e%2e/nowhere.png)", /index\.mdx:1:1: %2e%2e\/nowhere\.png is outside the document folder/],
      ["an image whose path comes back in through a link outside", `![x](../${path.basename(outside)}/back/a.svg)`, /index\.mdx:1:1: .*a\.svg is outside the document folder/, (doc) => {
        write(doc, { "a.svg": picture("") })
        symlinkSync(doc, path.join(outside, "back"))
      }],
      ["an <img> beside the folder", '<img src="../nowhere.png" />', /index\.mdx:1:1: \.\.\/nowhere\.png is outside the document folder/],
      ["an image with a secret", "![x](a.svg)", /a\.svg:1:\d+: this looks like a credential/, (doc) => write(doc, { "a.svg": picture("", `<text>${token}</text>`) })],
      ["a file that is no image", "![x](./.env)", /index\.mdx:1:1: \.\/\.env is not an image a page can show/, (doc) => write(doc, { ".env": "KEY=1" })],
      ["a document that is a link out of the folder", "# replaced", /index\.mdx is a link to a file outside the document folder/, (doc) => {
        rmSync(path.join(doc, "index.mdx"))
        symlinkSync(path.join(outside, "index.mdx"), path.join(doc, "index.mdx"))
      }],
      ["an imported component with a secret", 'import { P } from "./part.tsx"\n\n<P />', /part\.tsx:1:\d+: this looks like a credential/, (doc) => write(doc, { "part.tsx": `export const P = () => "${token}"\n` })],
      ["a component imported from elsewhere", `import { P } from ${JSON.stringify(path.join(outside, "part.tsx"))}\n\n<P />`, /part\.tsx is outside the document folder/],
    ] as [string, string, RegExp, ((doc: string) => void)?][]) {
      test(`not published: ${name}`, async () => {
        const doc = document(source)
        prepare?.(doc)
        const { code, stderr } = await build(doc)
        assert.equal(code, 1, "the build should fail")
        assert.match(stderr, message)
        assert.ok(!existsSync(path.join(doc, "dist")))
      })
    }

    const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><text id="a">${inside}</text></svg>`
    // Written into a stylesheet, the > before the text becomes %3e, whose e would hide what follows from a scan of the result.
    const X = 'import "./x.tsx"\n\n# Hi\n'
    test("a component's stylesheet reaches no file that is outside, or secret, by any road", async () => {
      const parent = tempDir("styles")
      write(parent, { "out/s.svg": svg("plain"), "out/o.css": ".o { color: red }\n", "out/m.module.css": ".z { color: red }\n" })
      const roads = {
        "url": ".q { background: url(../out/s.svg) }", "quoted url": '.q { background: url("../out/s.svg") }', "inline": '.q { background: url("../out/s.svg?inline") }', "fragment": ".q { background: url(../out/s.svg#a) }",
        "image-set": '.q { background: image-set("../out/s.svg" 1x) }', "import": '@import "../out/o.css";', "import url": "@import url(../out/o.css);", "second hand": '@import "./deep/y.css";',
        "import after an apostrophe": "/* don't */ @import '../out/o.css';", "url after an apostrophe": "/* don't */ .q { background: url('../out/s.svg#a') }", "import with no ending": '@import "../out/o";', "escaped url": ".q { background: url(../out/s\\.svg#a) }",
      }
      const cases = [
        ...Object.entries(roads).map(([name, css]) => [name, { "x.tsx": 'import "./x.css"\n', "x.css": css, "deep/y.css": ".y { background: url(../../out/s.svg) }" }] as const),
        ["composes", { "x.tsx": 'import "./x.module.css"\n', "x.module.css": '.x { composes: z from "../out/m.module.css" }' }] as const,
        ...Object.entries({
          "new URL": 'new URL("../out/s.svg", import.meta.url)', "new URL inline": 'new URL("../out/s.svg?inline", import.meta.url)', "new URL space": 'new URL ("../out/s.svg#a", import.meta.url)', "new URL comment": 'new URL(/* x */ "../out/s.svg#a", import.meta.url)',
        }).map(([name, source]) => [name, { "x.tsx": `globalThis.window && console.log(${source}.href)\n` }] as const),
        ["composes second hand", { "x.tsx": 'import "./x.module.css"\n', "x.module.css": '.x { composes: z from "./n.module.css" }', "n.module.css": '.z { background: url("../out/s.svg?inline") }' }] as const,
        ["worker", { "x.tsx": 'import W from "./w.js?worker&inline"\nexport const w = W\n', "w.js": 'console.log(new URL("../out/s.svg?inline", import.meta.url))\n' }] as const,
        ["the document itself", { "index.mdx": `${X}\nexport const later = () => new URL("../out/s.svg#a", import.meta.url)\n`, "x.tsx": "" }] as const,
      ]
      await Promise.all(cases.map(async ([name, files]) => {
        const doc = path.join(parent, name.replaceAll(" ", "-"))
        write(doc, { "index.mdx": X, ...files })
        const { code, stderr } = await build(doc)
        assert.equal(code, 1, `${name} should fail`)
        assert.match(stderr, /\.\.\/out\/[\w.]+ is outside the document folder/, name)
      }))
    })
    test("a stylesheet that another one imports is read for secrets, whatever a comment says before it", async () => {
      const doc = document(X)
      write(doc, { "x.tsx": 'import "./x.css"\n', "x.css": "/* the author's */ @import './o.css';", "o.css": `.o { content: "${token}" }` })
      const { code, stderr } = await build(doc)
      assert.equal(code, 1)
      assert.match(stderr, /o\.css:1:\d+: this looks like a credential/)
    })
    test("settings above the document are read but not published, and stop nothing", async () => {
      const parent = tempDir("project")
      write(parent, { "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }', "package.json": "{}", "doc/index.mdx": X, "doc/x.tsx": 'import "./x.css"\nexport const x: number = 1\n', "doc/x.css": ".x { color: teal }" })
      ok(await build(path.join(parent, "doc")))
    })
    test("an image a stylesheet inlines is read for secrets as it is on disk", async () => {
      for (const address of ["./in.svg", "./in.svg?inline", "./in.svg#a"]) {
        const doc = document(X)
        write(doc, { "x.tsx": 'import "./x.css"\n', "x.css": `.q { background: url("${address}") }`, "in.svg": svg(token) })
        const { code, stderr } = await build(doc)
        assert.equal(code, 1, address)
        assert.match(stderr, /in\.svg:1:\d+: this looks like a credential/, address)
      }
    })
    test("a stylesheet in the folder is published whole, with an image it shows by fragment", async () => {
      const doc = document(X)
      write(doc, { "x.tsx": 'import "./x.css"\nconsole.log(import.meta.env.VITE_SECRET)\n', "x.css": '@import "./y.css";\n.q { background: url(./in.svg) }\n.r { background: url(./in.svg#a) }', "y.css": ".y { color: teal }", "in.svg": svg("ok"), ".env": "VITE_SECRET=from-dotenv\n" })
      ok(await lighttable(["build", "--dir", doc], { ...process.env, VITE_SECRET: "from-shell" }))
      const dist = path.join(doc, "dist")
      const css = readFileSync(path.join(dist, readdirSync(dist).find((name) => /^document-.*\.css$/.test(name))!), "utf8")
      assert.match(css, /teal/)
      assert.match(css, /url\(["']?data:image\/svg/)
      const [, file] = /url\(["']?\.\/([\w.-]+\.svg)#a/.exec(css) ?? []
      assert.equal(readFileSync(path.join(dist, file!), "utf8"), svg("ok"), "the page can load what the stylesheet names")
      for (const name of readdirSync(dist).filter((name) => name.endsWith(".js"))) assert.doesNotMatch(readFileSync(path.join(dist, name), "utf8"), /from-(?:dotenv|shell)/, "no variable of the author's machine is written in")
    })
    test("a stylesheet for a preprocessor is refused", async () => {
      const doc = document(X)
      write(doc, { "x.tsx": 'import "./x.scss"\n', "x.scss": ".a { .b { color: red } }" })
      assert.match((await build(doc)).stderr, /x\.scss needs a preprocessor/)
    })
    test("a capture, its raw output and a replay are files of the folder, not links out of it", async () => {
      const elsewhere = document("x")
      ok(await record(elsewhere, "small", "console.log(1)"))
      ok(await record(elsewhere, "large", "console.log('x'.repeat(70000))"))
      write(elsewhere, { "captures/replay.json": "{}" })
      for (const [links, named] of [[["small.json"], "small.json"], [["large.json", "large.raw"], "large.raw"], [["replay.json"], "replay.json"]] as const) {
        const doc = document("# Hi")
        write(doc, { "captures/keep.txt": "" })
        for (const link of links) {
          if (link === named) symlinkSync(path.join(elsewhere, "captures", link), path.join(doc, "captures", link))
          else write(doc, { [`captures/${link}`]: readFileSync(path.join(elsewhere, "captures", link), "utf8") })
        }
        const { code, stderr } = await build(doc)
        assert.equal(code, 1, named)
        assert.ok(stderr.includes(`captures/${named} is a link to a file outside the document folder`), stderr)
      }
    })
    test("a claim whose address is computed is checked where it stands", async () => {
      for (const [source, message] of [
        ["{['missing'].map((n) => <a key={n} href={`lt:${n}`}>x</a>)}", /index\.mdx:3:\d+: lt:missing: there is no capture "missing"/],
        ["export const link = { href: 'lt:missing' }\n\n<a {...link}>x</a>", /index\.mdx:5:1: lt:missing/],
        ["{['a'].map((n) => <img key={n} src={`./${n}.png`} />)}", /index\.mdx:3:\d+: <img>: no build can find the file of the computed address \.\/a\.png/],
        ["export const n = 'one'\n\n<img src={`lt:${n}`} />", /index\.mdx:5:1: <img>: an image cannot show the capture lt:one/],
      ] as const) {
        const { code, stderr } = await build(document(`# Hi\n\n${source}\n`))
        assert.equal(code, 1, source)
        assert.match(stderr, message)
      }
      const doc = document("{['one'].map((n) => <a key={n} href={`lt:${n}`}>x</a>)} <a href={`https://a.${'example'}`}>y</a>")
      ok(await record(doc, "one", "console.log(1)"))
      ok(await build(doc))
    })
    test("a decorator in a diff that a command printed, or a fence quotes, is no address", async () => {
      const doc = document('```diff\n+@app.route("/b")\n-@Foo.bar\n```\n')
      ok(await record(doc, "diff", "console.log('+@app.route(\"/b\")')"))
      ok(await build(doc))
    })

    test("an image that names no file stops the build where it is", async () => {
      const doc = document("# Hi\n\n![a]()\n\n![b](?q)\n\n![c](folder)\n\n![d](gone.png)\n")
      write(doc, { "folder/x.txt": "x" })
      const { code, stderr } = await build(doc)
      assert.equal(code, 1)
      assert.ok(!existsSync(path.join(doc, "dist")))
      assert.deepEqual(stderr.trim().split("\n").slice(1), ["index.mdx:3:1: this image names no file", "index.mdx:5:1: there is no file ?q in the document folder", "index.mdx:7:1: there is no file folder in the document folder", "index.mdx:9:1: there is no file gone.png in the document folder"])
    })

    test("a file that is damaged, of another kind or unreadable stops the build too", async () => {
      const doc = document("![a](cut.png) ![b](plain.svg) ![c](photo.avif) ![d](locked.png)")
      write(doc, { "plain.svg": '<svg viewBox="0 0 1 1"/>', "photo.avif": "\0\0\0 ftypavif" })
      writeFileSync(path.join(doc, "cut.png"), IMAGES["png.png"].subarray(0, 20))
      writeFileSync(path.join(doc, "locked.png"), IMAGES["png.png"], { mode: 0 })
      const { code, stderr } = await build(doc)
      assert.equal(code, 1)
      for (const [at, name] of [[1, "cut.png"], [15, "plain.svg"], [31, "photo.avif"]]) assert.ok(stderr.includes(`index.mdx:1:${at}: ${name} is not an image a page can show`), stderr)
      assert.match(stderr, /index\.mdx:1:48: locked\.png cannot be read: EACCES/)
    })

    test("an image has an https address, holds its own picture, or is a file: nothing else", async () => {
      const data = `data:image/png;base64,${IMAGES["png.png"].toString("base64")}`
      for (const url of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "vbscript:x", "file:///etc/hostname", "data:text/html,x", "data:image/x-unknown,x", "blob:x", "http://a.example/x.png", "//a.example/x.png", "/etc/hostname", "https:x.png", "#x"]) {
        for (const source of [`![x](${url})`, `![x][d]\n\n[d]: ${url}`, `<img src="${url}" />`]) {
          const { code, stderr } = await build(document(source))
          assert.equal(code, 1, source)
          assert.ok(stderr.includes(`index.mdx:1:1: ${url} is no address for an image`), stderr)
        }
      }
      assert.match((await build(document("![x][d]\n\n[d]: javascript:alert(1)\n[d]: https://a.example/x.png"))).stderr, /javascript:alert\(1\) is no address for an image; .*https:\/\/ address, or data:image\/ with png, jpeg, webp, gif or svg\+xml/)
      // An entity can hide a line break in a scheme, and what is left is the path of a file that is not there.
      assert.match((await build(document("![x](java&#10;script:alert)"))).stderr, /there is no file java\nscript:alert/)
      const doc = document(`![x](https://a.example/x.png?y=1#z) ![x](${data})\n\n<img src="HTTPS://a.example/x.png" />\n`)
      ok(await build(doc))
      assert.ok(!existsSync(path.join(doc, "dist/media")))
    })

    test("an image that is imported and of no kind a page shows is told which kinds are", async () => {
      const doc = document('import photo from "./photo.avif"\n\n<img src={photo} />')
      write(doc, { "photo.avif": "\0\0\0 ftypavif" })
      const { code, stderr } = await build(doc)
      assert.equal(code, 1)
      assert.match(stderr, /index\.mdx:3:1: <img>: data:image\/avif\S* is not an image a page can show: that is a PNG, JPEG, WebP, GIF or SVG/)
      assert.doesNotMatch(stderr, /import the file/)
    })

    test("a page carries every image it shows, whole, and names no file it does not carry", async () => {
      const names = Object.keys(IMAGES)
      const doc = document([...names.map((name) => `![${name}](pics/${name} "One")`), "![d](a%20drawing.svg)", '<img src="./pics/png.png" />', "- ![again][d]", "[d]: <a drawing.svg>"].join("\n\n"))
      write(doc, { "a drawing.svg": picture('viewBox="0 0 40 10"'), "pics/x.txt": "" })
      for (const name of names) writeFileSync(path.join(doc, "pics", name), IMAGES[name as keyof typeof IMAGES])
      ok(await build(doc))
      const dist = path.join(doc, "dist")
      const js = readFileSync(path.join(dist, readdirSync(dist).find((name) => /^document-.*\.js$/.test(name))!), "utf8").split("JSON.parse(")[0]!
      const sources = [...js.matchAll(/src: "([^"]*)"/g)].map(([, src]) => src!)
      assert.equal(sources.length, names.length + 3)
      for (const src of sources) assert.match(src, /^\.\/media\/[0-9a-f]{10}\.(?:png|jpg|gif|webp|svg)$/)
      names.forEach((name, i) => assert.deepEqual(readFileSync(path.join(dist, sources[i]!)), IMAGES[name as keyof typeof IMAGES], name))
      assert.equal(readdirSync(path.join(dist, "media")).length, names.length + 1, "a file shown twice travels once")
      assert.equal(js.match(/width: "\d+",\s+height: "\d+"/g)?.length, sources.length)
    })

    test("a build into the document folder can run again", async () => {
      const doc = document("# Hi")
      for (let i = 0; i < 2; i++) ok(await build(doc, "--out", path.join(doc, "public")))
    })
  })

  describe("a page in one file", { concurrency: 4 }, () => {
    const single = (doc: string, ...args: string[]) => build(doc, "--single-file", ...args)
    const pageIn = (doc: string) => readFileSync(path.join(doc, "dist/index.html"), "utf8")
    /** The scripts as the page runs them. An HTML parser ends each at the first </script. */
    const scriptsOf = (html: string) => [...html.matchAll(/<script type="text\/plain" data-lighttable>([^]*?)<\/script/gi)].map(([, text]) => text!)
    const decoded = (text: string) => text.replaceAll("<~", "<")
    const inFolder = (doc: string, name: RegExp) => readFileSync(path.join(doc, "folder", readdirSync(path.join(doc, "folder")).find((file) => name.test(file))!), "utf8")
    const CAP = 1_048_576

    test("it names no other file, and holds the scripts, styles, Latin fonts and images of the folder a build makes", async () => {
      const doc = document('import { Hi } from "./hi.tsx"\n\n<Hi />\n\n![Dot](dot.png)\n')
      writeFileSync(path.join(doc, "dot.png"), IMAGES["png.png"])
      const view = picture('viewBox="0 0 4 4"', '<view id="a" viewBox="0 0 2 2"/>')
      write(doc, { "hi.tsx": 'import "./hi.css"\nexport const Hi = () => <p className="hi">Hi</p>\n', "hi.css": ".hi { background: url(./i.svg#a) }\n.hi::after { content: '</style>' }\n", "i.svg": view })
      ok(await build(doc))
      ok(await build(doc, "--out", path.join(doc, "folder")))
      const { stderr } = ok(await single(doc))
      assert.equal(stderr, "")
      assert.deepEqual(readdirSync(path.join(doc, "dist")), ["index.html"], "and the folder of the build before is gone")
      const html = pageIn(doc)
      const [app, own, ...more] = scriptsOf(html)
      assert.equal(more.length, 0)
      assert.equal(decoded(app!), inFolder(doc, /^app-.*\.js$/))
      const image = `data:image/png;base64,${IMAGES["png.png"].toString("base64")}`
      assert.equal(decoded(own!), inFolder(doc, /^document-.*\.js$/).replace(/\.\/media\/[0-9a-f]{10}\.png/, image))
      const styles = [...html.matchAll(/<style>([^]*?)<\/style/gi)].map(([, css]) => css!)
      assert.equal(styles.length, 2)
      assert.deepEqual([...styles[0]!.matchAll(/url\(([^)]{0,30})/g)].map(([, url]) => url), ["data:font/woff2;base64,d09GMgAB", "data:font/woff2;base64,d09GMgAB"].map((url) => url.slice(0, 30)))
      assert.equal(styles[1]!.replaceAll("<\\/", "</"), inFolder(doc, /^document-.*\.css$/).replace(/\.\/asset-[\w-]+\.svg/, `data:image/svg+xml;base64,${Buffer.from(view).toString("base64")}`))
      const outside = html.replace(/<script type="text\/plain"[^]*?<\/script>|<style>[^]*?<\/style>/gi, "")
      assert.doesNotMatch(outside, /<script[^>]*\ssrc=|rel="stylesheet"|https?:|\.\//)
      assert.doesNotMatch(html.replace(app!, ""), /\.\/(?:fonts|media)\//)
    })

    test("no code ends the script it is in, and every byte of it survives", async () => {
      const code = '<!-- <script> --> </script> </SCRIPT > <~/script> <~~ \\d'
      const doc = document(`# Hi\n\n<Html html={String.raw\`${code}\`} />\n\n<Code capture="nasty" />\n`)
      ok(await record(doc, "nasty", `console.log(${JSON.stringify(code)})`))
      ok(await build(doc, "--out", path.join(doc, "folder")))
      ok(await single(doc))
      const [, own, ...more] = scriptsOf(pageIn(doc))
      assert.equal(more.length, 0)
      assert.doesNotMatch(own!, /<[!/]/)
      assert.equal(decoded(own!), inFolder(doc, /^document-.*\.js$/))
      assert.ok(decoded(own!).includes(`(String.raw)\`${code}\``))
    })

    test("no build changes a byte of the evidence, whatever file of the page it names", async () => {
      const media = `media/${createHash("sha256").update(IMAGES["png.png"]).digest("hex").slice(0, 10)}.png`
      const documents = { plain: "![Dot](dot.png)\n\nIn `pub/" + media + "`.\n", imports: 'import { Hi } from "./hi.tsx"\n\n<Hi />\n\n![Dot](dot.png)\n' }
      await Promise.all(Object.entries(documents).map(async ([name, source]) => {
        const doc = document(source)
        writeFileSync(path.join(doc, "dot.png"), IMAGES["png.png"])
        write(doc, { "hi.tsx": 'import "./hi.css"\nexport const Hi = () => <p className="hi">Hi</p>\n', "hi.css": ".hi { background: url(./i.svg#a) }", "i.svg": picture('viewBox="0 0 4 4"') })
        ok(await build(doc, "--out", path.join(doc, "folder")))
        const asset = readdirSync(path.join(doc, "folder")).find((file) => file.startsWith("asset-")) ?? "none"
        assert.equal(asset !== "none", name === "imports")
        const said = `pub/${media} ./${media} ./${asset} ${asset} ./fonts/inter-latin-opsz-normal.woff2`
        ok(await record(doc, "files", `console.log(${JSON.stringify(said)})`))
        ok(await single(doc))
        const own = decoded(scriptsOf(pageIn(doc))[1]!)
        const [code, evidence] = own.split("Lighttable.mount(Lighttable.document, JSON.parse(") as [string, string]
        const published = JSON.parse(JSON.parse(evidence.slice(0, evidence.lastIndexOf("))")))) as ReturnType<typeof bundleOf>
        assert.deepEqual(published, bundleOf(doc), name)
        assert.equal((published.captures.files as Extract<Capture, { kind: "cmd" }>).stdout, `${said}\n`)
        assert.equal(code.split(IMAGES["png.png"].toString("base64")).length, 2, "the image is where the document shows it")
        if (name === "plain") assert.ok(code.includes(`pub/${media}`), "and prose that names its file is as it was written")
      }))
    })

    test("a path that ends in .html is the file, and one that no build wrote is left alone", async () => {
      const doc = document("# Hi")
      const out = path.join(tempDir("single"), "made/atlas.html")
      for (let i = 0; i < 2; i++) assert.equal(ok(await single(doc, "--out", out)).stdout.trim().split("\n").at(-1), out)
      assert.deepEqual(readdirSync(path.dirname(out)), ["atlas.html"])
      for (const name of ["atlas.HTML", "atlas.htm"]) {
        const other = path.join(tempDir("single"), name)
        ok(await single(doc, "--out", other))
        assert.ok(statSync(other).isFile(), name)
      }
      writeFileSync(out, "mine")
      assert.equal((await single(doc, "--out", out)).code, 2)
      assert.equal(readFileSync(out, "utf8"), "mine")
    })

    test("its size is counted in bytes of UTF-8, and a page over 1 MiB says what to trim", async () => {
      const doc = document("# Hi\n\n![Dot](dot.png)\n")
      writeFileSync(path.join(doc, "dot.png"), IMAGES["png.png"])
      ok(await record(doc, "small", "console.log('x')"))
      const size = async (characters: number) => {
        // Three bytes each, so a count of characters would be far too low.
        ok(await record(doc, "large", `console.log("\u20ac".repeat(${characters}))`, "--replace", "--label", "The long log"))
        const result = ok(await single(doc))
        const { length } = readFileSync(path.join(doc, "dist/index.html"))
        assert.ok(result.stdout.includes(`One file of ${length.toLocaleString("en-US")} bytes; a GitHub PR artifact holds up to 1,048,576 bytes\n`), result.stdout)
        return { length, ...result }
      }
      // Long enough already to have its output in a file of its own, which the record then names.
      const { length: base } = await size(40_000)
      const fits = 40_000 + Math.floor((CAP - base) / 3) - 3
      const under = await size(fits)
      assert.ok(under.length <= CAP && under.length > CAP - 50, String(under.length))
      assert.equal(under.stderr, "")
      const over = await size(fits + 20)
      assert.ok(over.length > CAP && over.length < CAP + 100, String(over.length))
      const [first, ...parts] = over.stderr.trimEnd().split("\n")
      assert.equal(first, `note: the page is ${over.length.toLocaleString("en-US")} bytes of UTF-8, ${over.length - CAP} bytes over the 1,048,576 bytes (1 MiB) a GitHub PR artifact holds. Its largest parts:`)
      assert.deepEqual(parts.map((line) => line.replace(/^ +[\d,]+ bytes {2}/, "")), ["lt:large, The long log", "index.mdx, with what it imports", "lt:small", "dot.png"])
      assert.ok(Number(/[\d,]+/.exec(parts[0]!)![0].replaceAll(",", "")) > (fits + 20) * 3)
    })

    test("a page over 1 MiB without evidence says what of the document is large, and counts an image each time it is shown", async () => {
      const large = (shape: string) => picture('viewBox="0 0 4 4"', `<!--${shape.repeat(160_000)}-->`)
      const doc = document('import { Logo } from "./logo.tsx"\n\n<Logo />\n\n![a](twice.svg)\n\n![b](twice.svg)\n')
      write(doc, { "twice.svg": large("t"), "logo.svg": large("l"), "logo.tsx": 'import logo from "./logo.svg"\nexport const Logo = () => <img alt="" src={logo} />\n' })
      const { stderr } = ok(await single(doc))
      const parts = [...stderr.matchAll(/^ {2}([\d,]+) bytes {2}(.*)$/gm)].map(([, size, name]) => [name!, Number(size!.replaceAll(",", ""))] as const)
      assert.deepEqual(parts.map(([name]) => name), ["twice.svg, shown 2 times", "index.mdx, with what it imports"])
      const once = `data:image/svg+xml;base64,${Buffer.from(large("t")).toString("base64")}`.length
      assert.equal(parts[0]![1], 2 * once)
      assert.ok(parts[1]![1] > 160_000 && parts[1]![1] < 2 * once, String(parts[1]![1]))
    })

    test("what it loads from the web is named, and a link or quoted code is not", async () => {
      const doc = document([
        'import { Logo } from "./logo.tsx"', "![Far](https://pics.example/a.png?x=1&y=2)", "<Logo />",
        '<Html>\n<script src="https://cdn.example/d3.js"></script><style>@import "https://fonts.example/a.css"; b { background: url(https://pics.example/b.png) }</style><a href="https://linked.example">a</a>\n</Html>',
        "[a link](https://linked.example) and `<img src=\"https://quoted.example\">`", '```html\n<img src="https://quoted.example"> url(https://quoted.example)\n```', "<Code capture=\"page\" />",
      ].join("\n\n"))
      write(doc, { "logo.tsx": 'import "./logo.css"\nexport const Logo = () => <img alt="" src={["https:", "", "pics.example", "logo.png"].join("/")} />\n', "logo.css": "i { background: url(https://pics.example/c.png) }" })
      ok(await record(doc, "page", "console.log('<img src=\"https://quoted.example\"> url(https://quoted.example)')"))
      const { stderr } = ok(await single(doc))
      const [first, ...urls] = stderr.trimEnd().split("\n")
      assert.match(first!, /^note: the page loads from the web, which a strict sandbox such as a GitHub PR artifact blocks/)
      assert.deepEqual(urls.map((line) => line.trim()).sort(), ["https://cdn.example/d3.js", "https://fonts.example/a.css", "https://pics.example/a.png?x=1&y=2", "https://pics.example/b.png", "https://pics.example/c.png", "https://pics.example/logo.png"])
      assert.equal(ok(await build(doc)).stderr, "", "a page in a folder may load what it likes")
    })
  })

  test("a web worker, which no page can carry, stops the build by name", async () => {
    const doc = document('import { W } from "./w.tsx"\n\n<W />')
    write(doc, { "w.tsx": 'import { useEffect } from "react"\nexport const W = () => { useEffect(() => void new Worker(new URL("./job.ts", import.meta.url)), []); return null }', "job.ts": "postMessage(1)" })
    for (const args of [[], ["--single-file"]]) {
      const { code, stderr } = await build(doc, ...args)
      assert.equal(code, 1, stderr)
      assert.match(stderr, /index\.mdx: a page cannot carry assets\/job-.*\.js/)
    }
  })

  test("a line reference into a diff says what to point at instead", async () => {
    const { repo, first } = newRepo({ "a.txt": "1\n" })
    commit(repo, { "a.txt": "2\n" })
    const doc = document("[x](lt:change#L2)")
    ok(await lighttable(["capture", "--dir", doc, "--id", "change", "--kind", "git-diff", "--repo", repo, "--base", first]))
    assert.match((await build(doc)).stderr, /index\.mdx:1:1: lt:change#L2: a diff has two sets of line numbers.*lt:change#\/files\/0\/hunks\/0/)
  })

  test("line lookups scale with the number of references and the length of the log", () => {
    const line = (i: number) => `line ${i} ${"x".repeat(50)}`
    const log = (references: number) => ({
      references,
      text: Array.from({ length: references * 10 }, (_, i) => line(i)).join("\n"),
    })
    scales("line lookups", ({ text, references }) => {
      const captures = { log: { v: 1, id: "log", kind: "file", capturedAt: "", sha256: "", sourcePath: "log", text } } satisfies Record<string, Capture>
      for (let i = 1; i <= references; i++) assert.equal(resolveRef(captures, `lt:log#L${i * 10}`).value, line(i * 10 - 1))
    }, log(100), log(1000))
  })

  test("a value passed with --env is kept out of the record in every form a program prints", async () => {
    const { repo } = newRepo({ "a.txt": "a\n" })
    const doc = tempDir("doc")
    const secret = 'p"w\nsecond'
    ok(await lighttable(["capture", "--dir", doc, "--id", "env", "--repo", repo, "--env", "SHOP_KEY", "--", process.execPath, "-e", "console.log(process.env.SHOP_KEY); console.log(JSON.stringify({ k: process.env.SHOP_KEY }))"], { ...process.env, SHOP_KEY: secret }))
    assert.equal(readCaptureFile(doc, "env", "cmd").stdout, '[value of $SHOP_KEY]\n{"k":"[value of $SHOP_KEY]"}\n')
  })

  test("init starts a document that builds, and will not overwrite one", async () => {
    const doc = path.join(tempDir("init"), "page")
    ok(await lighttable(["init", doc]))
    ok(await build(doc))
    assert.equal((await lighttable(["init", doc])).code, 2)
  })

  test("a static build holds nothing of the dev toolbar, and dev serves it with live reload", async () => {
    const doc = components()
    ok(await build(doc))
    const files = readdirSync(path.join(doc, "dist"), { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => path.join(item.parentPath, item.name))
    for (const file of files) assert.doesNotMatch(readFileSync(file, "latin1"), /agentation|__events/i, file)
    assert.match(readFileSync(path.join(ROOT, "dist/app/dev.js"), "utf8"), /agentation/i, "the toolbar has a name to search for")

    const child = spawn(process.execPath, [path.join(ROOT, "dist/cli.js"), "dev", "--dir", doc])
    try {
      let output = ""
      const url = await new Promise<string>((resolve, reject) => {
        child.stdout.on("data", (chunk) => {
          output += chunk
          const match = /http:\S+/.exec(output)
          if (match) resolve(match[0])
        })
        child.on("close", () => reject(new Error(output)))
      })
      const page = await (await fetch(url)).text()
      assert.match(page, /dev-[0-9a-f]{8}\.js/)
      const events = (await fetch(`${url}__events`)).body!.getReader()
      const until = async (pattern: RegExp) => {
        for (let text = ""; ;) {
          text += new TextDecoder().decode((await events.read()).value)
          if (pattern.test(text)) return
        }
      }
      const index = path.join(doc, "index.mdx")
      const source = readFileSync(index, "utf8")
      writeFileSync(index, `${source}\n[x](lt:missing)\n`)
      await until(/event: problem[\s\S]*index\.mdx:\d+:1: lt:missing/)
      writeFileSync(index, source.replace("Every other component", "Renamed"))
      await until(/event: reload/)
      assert.match(await (await fetch(url)).text(), /<title>Renamed<\/title>/)
      for (const path of ["..%2f..%2fpackage.json", "fonts", "fonts/", "%"]) assert.equal((await fetch(`${url}${path}`)).status, 404, path)
      assert.equal((await fetch(url)).status, 200, "and the server is still there")
      await events.cancel()
    } finally {
      child.kill("SIGINT")
    }
  })

  test("references read ids, escaped pointers and lines, and refuse the rest", () => {
    assert.deepEqual(parseRef("lt:git:abc"), { id: "abc" })
    assert.deepEqual(parseRef("lt:abc#L3-L9"), { id: "abc", lines: [3, 9] })
    const captures = { a: { v: 1, id: "a", kind: "file", capturedAt: "", sha256: "", sourcePath: "a", text: "", json: { "x/y": [{ z: null }] } } } satisfies Record<string, Capture>
    assert.equal(resolveRef(captures, "lt:a#/x~1y/0/z").value, null)
    for (const bad of ["lt:", "lt:A", "lt:a#x", "http://a"]) assert.throws(() => parseRef(bad), /is not an lt: reference|after # comes/)
    for (const missing of ["lt:a#/toString", "lt:constructor", "lt:a#/x~1y/1"]) assert.throws(() => resolveRef(captures, missing))
  })

  test("a page in one file does not speak for the folder it is in", async () => {
    const doc = document('# Hi\n\n`<meta name="generator" content="lighttable"`\n')
    const mine = { ".git/HEAD": "ref", "src/keep.txt": "keep", "docs/guide.md": "guide" }
    const survive = (out: string) => { for (const [name, text] of Object.entries(mine)) assert.equal(readFileSync(path.join(out, name), "utf8"), text) }
    const repo = tempDir("repo-out")
    write(repo, mine)
    ok(await build(doc, "--single-file", "--out", path.join(repo, "index.html")))
    for (const args of [["--out", repo], ["--single-file", "--out", repo]]) {
      const { code, stderr } = await build(doc, ...args)
      assert.equal(code, 2)
      assert.match(stderr, /holds what no lighttable build wrote, and this one would delete it\. Choose another --out\./)
      survive(repo)
    }
    // Alone in its folder it is all that a build would replace.
    const out = path.join(tempDir("alone"), "public")
    for (const args of [["--single-file"], [], ["--single-file"], ["--single-file"]]) ok(await build(doc, "--out", out, ...args))
    assert.deepEqual(readdirSync(out), ["index.html"])
  })

  test("a file is no place for a folder, nor a folder for a file", async () => {
    const doc = document("# Hi")
    const dir = tempDir("kinds")
    const [folder, file] = [path.join(dir, "a.html"), path.join(dir, "b.html")]
    ok(await build(doc, "--out", folder))
    ok(await build(doc, "--single-file", "--out", file))
    for (const [args, message] of [[["--single-file", "--out", folder], /a\.html is a folder, and this build writes a file\. Choose another --out\./], [["--out", file], /b\.html is a file, and this build writes a folder\. Choose another --out\./]] as const) {
      const { code, stderr } = await build(doc, ...args)
      assert.equal(code, 2)
      assert.match(stderr, message)
    }
    assert.ok(existsSync(path.join(folder, "index.html")) && statSync(file).isFile())
  })

  test("a stylesheet can show a file with any name", async () => {
    const names = ["my icon.svg", "ikon-\u00e6\u00f8.svg", "a(b).svg", "it's.svg"]
    const doc = document('import { X } from "./x.tsx"\n\n<X />\n')
    const drawing = (name: string) => picture('viewBox="0 0 4 4"', `<view id="a"/><desc>${name}</desc>`)
    write(doc, { ...Object.fromEntries(names.map((name) => [name, drawing(name)])), "x.tsx": 'import "./x.css"\nexport const X = () => <p />\n', "x.css": names.map((name, i) => `.x${i} { background: url("./${name}#a") }`).join("\n") })
    ok(await build(doc, "--out", path.join(doc, "folder")))
    const folder = path.join(doc, "folder")
    const css = readFileSync(path.join(folder, readdirSync(folder).find((name) => /^document-.*\.css$/.test(name))!), "utf8")
    assert.deepEqual([...css.matchAll(/url\((\.\/[^)#]+)#a\)/g)].map(([, url]) => readFileSync(path.join(folder, decodeURI(url!)), "utf8")), names.map(drawing))
    ok(await build(doc, "--single-file"))
    const html = readFileSync(path.join(doc, "dist/index.html"), "utf8")
    for (const name of names) assert.ok(html.includes(`url(data:image/svg+xml;base64,${Buffer.from(drawing(name)).toString("base64")}#a)`), name)
  })

  test("a build refuses to empty a folder it did not make", async () => {
    const doc = document("# Hi")
    const out = tempDir("v2-out")
    write(out, { "keep.txt": "mine" })
    const result = await build(doc, "--out", out)
    assert.equal(result.code, 2)
    assert.equal(readFileSync(path.join(out, "keep.txt"), "utf8"), "mine")
  })
})
