import assert from "node:assert/strict"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { classifyFileDiff, classifyGitRange } from "../../src/cli/semJiff.ts"
import { fromDataPack } from "../../src/kit/packet.ts"
import type { CodeHunk, FileTreeNode } from "../../src/types/review.ts"
import { lighttable, ROOT, run, tempDir } from "../helpers.ts"

test("classifyFileDiff detects moved, renamed, reformatted, extracted, inlined and edited changes", async () => {
  const moved = await classifyFileDiff({
    path: "src/users.ts",
    status: "M",
    oldText: [
      "export function loadUser(id: string) {",
      "  return db.find(id)",
      "}",
      "",
      "export function saveUser(user: { id: string }) {",
      "  return db.save(user)",
      "}",
      "",
    ].join("\n"),
    newText: [
      "export function saveUser(user: { id: string }) {",
      "  return db.save(user)",
      "}",
      "",
      "export function loadUser(id: string) {",
      "  return db.find(id)",
      "}",
      "",
    ].join("\n"),
    additions: 4,
    deletions: 4,
  })
  assert.equal(moved.supported, true)
  assert.ok(moved.tags.includes("moved"), `expected moved in ${JSON.stringify(moved.tags)}`)
  assert.ok(moved.mechanicalLines > 0)

  const renamed = await classifyFileDiff({
    path: "src/retry.ts",
    status: "M",
    oldText: "const MAX_RETRIES = 3\nexport function canRetry(n: number) {\n  return n < MAX_RETRIES\n}\n",
    newText: "const MAX_ATTEMPTS = 3\nexport function canRetry(n: number) {\n  return n < MAX_ATTEMPTS\n}\n",
    additions: 2,
    deletions: 2,
  })
  assert.equal(renamed.supported, true)
  assert.ok(renamed.tags.includes("renamed"), `expected renamed in ${JSON.stringify(renamed.tags)}`)

  const reformatted = await classifyFileDiff({
    path: "src/math.ts",
    status: "M",
    oldText: "export function sum(a: number, b: number, c: number) { return a + b + c }\n",
    newText: "export function sum(\n  a: number,\n  b: number,\n  c: number,\n) {\n  return a + b + c\n}\n",
    additions: 7,
    deletions: 1,
  })
  assert.equal(reformatted.supported, true)
  assert.ok(reformatted.tags.includes("reformatted"), `expected reformatted in ${JSON.stringify(reformatted.tags)}`)
  assert.ok(reformatted.mechanicalLines > 0)

  const extractedBefore = [
    "export function checkout(items: { price: number; qty: number }[]) {",
    "  let subtotal = 0",
    "  for (const item of items) {",
    "    subtotal += item.price * item.qty",
    "  }",
    "  return subtotal",
    "}",
    "",
  ].join("\n")
  const extractedAfter = [
    "function sumLineItems(items: { price: number; qty: number }[]) {",
    "  let subtotal = 0",
    "  for (const item of items) {",
    "    subtotal += item.price * item.qty",
    "  }",
    "  return subtotal",
    "}",
    "",
    "export function checkout(items: { price: number; qty: number }[]) {",
    "  return sumLineItems(items)",
    "}",
    "",
  ].join("\n")
  const extracted = await classifyFileDiff({
    path: "src/cart.ts",
    status: "M",
    oldText: extractedBefore,
    newText: extractedAfter,
    additions: 9,
    deletions: 5,
  })
  assert.ok(extracted.tags.includes("extracted"), `expected extracted in ${JSON.stringify(extracted.tags)}`)

  const inlined = await classifyFileDiff({
    path: "src/cart.ts",
    status: "M",
    oldText: extractedAfter,
    newText: extractedBefore,
    additions: 5,
    deletions: 9,
  })
  assert.ok(inlined.tags.includes("inlined"), `expected inlined in ${JSON.stringify(inlined.tags)}`)
})

test("classifyFileDiff falls back cleanly when a language is unsupported by sem-jiff", async () => {
  const sql = await classifyFileDiff({
    path: "db/migrations/001_init.sql",
    status: "A",
    oldText: "",
    newText: "CREATE TABLE accounts (id TEXT PRIMARY KEY);\n",
    additions: 1,
    deletions: 0,
  })
  assert.equal(sql.supported, false)
  assert.equal(sql.language, null)
  assert.deepEqual(sql.tags, ["edited"])
  assert.equal(sql.mechanicalLines, 0)
  assert.equal(sql.behavioralLines, 1)

  const pureMoveDoc = await classifyFileDiff({
    path: "docs/architecture.md",
    oldPath: "ARCHITECTURE.md",
    status: "R100",
    oldText: "# Architecture\n\nTwo layers.\n",
    newText: "# Architecture\n\nTwo layers.\n",
    additions: 0,
    deletions: 0,
  })
  assert.equal(pureMoveDoc.supported, false)
  assert.deepEqual(pureMoveDoc.tags, ["moved"])
  assert.equal(pureMoveDoc.mechanicalLines, 3)
  assert.equal(pureMoveDoc.behavioralLines, 0)
})

function gitFixture() {
  const repo = tempDir("sem-jiff-git")
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "Acme Bot",
    GIT_AUTHOR_EMAIL: "bot@acme.example",
    GIT_COMMITTER_NAME: "Acme Bot",
    GIT_COMMITTER_EMAIL: "bot@acme.example",
  }
  const git = (args: string[]) => {
    const res = run("git", ["-C", repo, ...args], { env })
    assert.equal(res.code, 0, res.output)
    return res.stdout.trim()
  }
  git(["init", "-q", "-b", "main"])
  return { repo, git }
}

test("a renamed binary stays a move with zero lines to read or skim", async () => {
  const { repo, git } = gitFixture()
  mkdirSync(path.join(repo, "assets"))
  const image = path.join(repo, "assets/a.png")
  writeFileSync(image, Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"))
  git(["add", "."])
  git(["commit", "-qm", "image"])
  renameSync(image, path.join(repo, "assets/b.png"))
  git(["add", "-A"])
  git(["commit", "-qm", "rename"])
  const { files } = await classifyGitRange(repo, "HEAD^", "HEAD")
  assert.equal(files[0]!.path, "assets/b.png")
  assert.equal(files[0]!.oldPath, "assets/a.png")
  assert.deepEqual(files[0]!.tags, ["moved"])
  assert.equal(files[0]!.mechanicalLines, 0, "a binary move has no text lines")
  assert.equal(files[0]!.behavioralLines, 0)
})

test("a UTF-8 path reaches the TypeScript classifier unquoted", async () => {
  const { repo, git } = gitFixture()
  git(["config", "core.quotePath", "true"])
  git(["commit", "--allow-empty", "-qm", "empty"])
  mkdirSync(path.join(repo, "src"))
  writeFileSync(path.join(repo, "src/café.ts"), "export const total = 1\n")
  git(["add", "."])
  git(["commit", "-qm", "source"])
  const { files } = await classifyGitRange(repo, "HEAD^", "HEAD")
  assert.equal(files[0]!.path, "src/café.ts")
  assert.equal(files[0]!.language, "typescript")
  assert.equal(files[0]!.behavioralLines, 1)
})

test("classify --write writes data/structural.json alone, the review loads its structure, and verify holds it to the pinned range", async () => {
  const { repo, git } = gitFixture()
  mkdirSync(path.join(repo, "src"), { recursive: true })
  mkdirSync(path.join(repo, "docs"), { recursive: true })
  writeFileSync(
    path.join(repo, "src/users.ts"),
    "export function first() {\n  return 1\n}\n\nexport function second() {\n  return 2\n}\n",
  )
  writeFileSync(path.join(repo, "docs/notes.txt"), "Users come first.\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "base"])
  const base = git(["rev-parse", "HEAD"])

  writeFileSync(
    path.join(repo, "src/users.ts"),
    "export function second() {\n  return 2\n}\n\nexport function first() {\n  return 1\n}\n",
  )
  writeFileSync(path.join(repo, "docs/notes.txt"), "Users come first, then roles.\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "head"])
  const head = git(["rev-parse", "HEAD"])

  const direct = await classifyGitRange(repo, base, head)
  assert.equal(direct.summary.supportedFiles, 1)
  assert.equal(direct.summary.unsupportedFiles, 1)
  assert.ok(direct.summary.mechanicalLines > 0)

  const reviews = tempDir("sem-jiff-reviews")
  const init = lighttable(["init", "acme-users-pr1", "--dir", reviews, "--repo", "acme/users", "--pr", "1", "--base", base, "--head", head])
  assert.equal(init.code, 0, init.output)

  const corePath = path.join(reviews, "acme-users-pr1", "data", "review-core.json")
  const treePath = path.join(reviews, "acme-users-pr1", "data", "file-tree.json")
  const core = JSON.parse(readFileSync(corePath, "utf8"))
  core.meta.fileCount = 2
  core.meta.additions = 5
  core.meta.deletions = 5
  core.brief = {
    touches: "The users module holds two small helpers.",
    before: "They were in the opposite order from the one people read them in.",
    after: "They swap places, and nothing else changes.",
    example: { kind: "specimen", specimenId: "order" },
    judgment: "Decide whether the new order reads better.",
  }
  writeFileSync(
    path.join(reviews, "acme-users-pr1", "data", "decisions.json"),
    JSON.stringify({
      decisions: [
        {
          id: "same-helpers",
          title: "Move the helpers without touching their bodies",
          kind: "routine",
          summary: "Both helpers keep their bodies; only their order changes.",
          choice: "first() and second() swap places unchanged.",
          why: "The order is the whole change.",
          evidence: [{ kind: "hunk", id: "h-users" }, { kind: "view", view: "file-tree" }],
        },
      ],
    }) + "\n",
  )
  core.subsystems = [{ id: "users", label: "Users", summary: "Two helpers swap places.", fileCount: 2, additions: 5, deletions: 5 }]
  writeFileSync(
    path.join(reviews, "acme-users-pr1", "data", "data-specimens.json"),
    JSON.stringify({ specimens: [{ id: "order", title: "Helper order", scenarios: [{ id: "order", label: "Order", view: { kind: "compare", before: ["first", "second"], after: ["second", "first"] } }] }] }) + "\n",
  )
  core.hunks = [
    {
      id: "h-users",
      title: "Reordered user helpers",
      anchor: `${head}:src/users.ts:1-7`,
      code: "export function second() {\n  return 2\n}\n\nexport function first() {\n  return 1\n}",
    },
  ]
  writeFileSync(corePath, JSON.stringify(core, null, 2) + "\n")
  writeFileSync(
    treePath,
    JSON.stringify(
      {
        path: ".",
        kind: "refactor-move",
        summary: "Root",
        fileCount: 2,
        additions: 5,
        deletions: 5,
        directCounts: { fileCount: 2, additions: 5, deletions: 5 },
        children: [
          {
            path: "src/users.ts",
            kind: "refactor-move",
            summary: "Moved functions",
            status: "M",
            fileCount: 1,
            additions: 4,
            deletions: 4,
            children: [],
          },
          {
            path: "docs/notes.txt",
            kind: "modified-shared",
            summary: "One note",
            status: "M",
            fileCount: 1,
            additions: 1,
            deletions: 1,
            children: [],
          },
        ],
      },
      null,
      2,
    ) + "\n",
  )

  const jsonRun = lighttable(["classify", "--dir", reviews, "--target-repo", repo, "--json"])
  assert.equal(jsonRun.code, 0, jsonRun.output)
  const parsedReport = JSON.parse(jsonRun.stdout)
  assert.equal(parsedReport.summary.supportedFiles, 1)
  assert.equal(parsedReport.summary.unsupportedFiles, 1)

  // --write adds data/structural.json and changes no byte of what the author wrote.
  const dataDir = path.join(reviews, "acme-users-pr1", "data")
  const authored = () => Object.fromEntries(["review-core.json", "decisions.json", "file-tree.json", "data-specimens.json", "receipts.json"].map((name) => [name, readFileSync(path.join(dataDir, name), "utf8")]))
  const before = authored()
  const writeRun = lighttable(["classify", "--dir", reviews, "--target-repo", repo, "--write"])
  assert.equal(writeRun.code, 0, writeRun.output)
  assert.match(writeRun.stdout, /Mechanical motion:/)
  assert.match(writeRun.stdout, /Wrote acme-users-pr1\/data\/structural\.json \(2 files\)/)
  assert.deepEqual(authored(), before)
  const structuralPath = path.join(dataDir, "structural.json")
  const structural = readFileSync(structuralPath, "utf8")
  const stored = JSON.parse(structural)
  assert.equal(stored.base, base)
  assert.equal(stored.head, head)
  assert.deepEqual(stored.files.map((file: { path: string }) => file.path), ["docs/notes.txt", "src/users.ts"])
  assert.ok(!("operationCounts" in stored.files[0]))
  // A rerun over the same range writes the same bytes.
  assert.equal(lighttable(["classify", "--dir", reviews, "--target-repo", repo, "--write"]).code, 0)
  assert.equal(readFileSync(structuralPath, "utf8"), structural)

  // The loader derives each hunk's and tree node's structure from it, clamped to the hunk's current lines.
  const pack = () => ({ core: JSON.parse(readFileSync(corePath, "utf8")), fileTree: JSON.parse(readFileSync(treePath, "utf8")), structural: stored })
  const loaded = fromDataPack(pack())
  assert.deepEqual(loaded.hunks![0]!.structuralTags, ["moved"])
  assert.deepEqual(loaded.hunks![0]!.structuralSpans, [{ startLine: 1, endLine: 3, tag: "moved" }])
  assert.deepEqual(loaded.fileTree!.children.map((node) => node.structuralTags), [["moved"], ["edited"]])
  assert.equal(loaded.fileTree!.children[1]!.semJiffSupported, false)
  assert.equal(loaded.meta.structuralSummary?.supportedFiles, 1)
  const narrowed = pack()
  narrowed.core.hunks![0]!.anchor = `${head}:src/users.ts:2-7`
  assert.deepEqual(fromDataPack(narrowed).hunks![0]!.structuralSpans, [{ startLine: 2, endLine: 3, tag: "moved" }], "a narrowed anchor clamps its spans, with nothing stale left over")

  // A generator that rewrites review-core.json whole leaves structural.json, and verify, where they were.
  writeFileSync(corePath, JSON.stringify({ ...JSON.parse(readFileSync(corePath, "utf8")), unchecked: ["The helpers were not run in a browser."] }))
  assert.equal(readFileSync(structuralPath, "utf8"), structural)
  const verifyRun = lighttable(["verify", "--dir", reviews, "--target-repo", repo, "--sem-jiff"])
  assert.equal(verifyRun.code, 0, verifyRun.output)
  assert.match(verifyRun.stdout, /^PASS structural diff: data\/structural\.json classifies the pinned range, 2 files$/m)
  assert.match(verifyRun.stdout, /PASS structural diff \(sem-jiff\): .*1 grammar-parsed file, 1 plain-diff fallback/)

  // A structural.json edited by hand is stale against the range, and one for another range fails without git.
  writeFileSync(structuralPath, structural.replace('"moved"', '"inlined"'))
  const stale = lighttable(["verify", "--dir", reviews, "--target-repo", repo, "--sem-jiff"])
  assert.equal(stale.code, 1, stale.output)
  assert.match(stale.stdout, /^FAIL data\/structural\.json differs from what sem-jiff finds in the pinned range now; rerun lighttable classify --write$/m)
  writeFileSync(structuralPath, JSON.stringify({ ...stored, base: head }))
  const moved = lighttable(["verify", "--dir", reviews])
  assert.equal(moved.code, 1, moved.output)
  assert.match(moved.stdout, new RegExp(`^FAIL data/structural\\.json classifies ${head.slice(0, 9)}\\.\\.${head.slice(0, 9)}, but meta pins ${base.slice(0, 9)}\\.\\.${head.slice(0, 9)}; rerun lighttable classify --write$`, "m"))
  assert.equal(git(["rev-parse", "HEAD"]), head)
  assert.equal(git(["status", "--short"]), "")
})

test("FileTreeDiff and CodeViewer render structural tags when present and stay clean when absent", async () => {
  const { CodeViewer, FileTreeDiff } = (await import(pathToFileURL(path.join(ROOT, "dist", "index.js")).href)) as {
    CodeViewer: (props: { hunk: CodeHunk }) => ReturnType<typeof createElement>
    FileTreeDiff: (props: { root: FileTreeNode }) => ReturnType<typeof createElement>
  }
  const plainTree: FileTreeNode = {
    path: ".",
    kind: "modified-shared",
    summary: "Root",
    fileCount: 1,
    additions: 3,
    deletions: 1,
    children: [{ path: "src/a.ts", kind: "modified-shared", summary: "Edited", status: "M", fileCount: 1, additions: 3, deletions: 1, children: [] }],
  }
  const plainTreeHtml = renderToStaticMarkup(createElement(FileTreeDiff, { root: plainTree }))
  assert.doesNotMatch(plainTreeHtml, /data-structural-panel/)

  const taggedTree: FileTreeNode = {
    ...plainTree,
    fileCount: 2,
    structuralBreakdown: { mechanicalLines: 12, behavioralLines: 4, mechanicalRatio: 0.75, supportedFiles: 2, unsupportedFiles: 0 },
    children: [
      { path: "src/moved.ts", kind: "refactor-move", summary: "Relocated", status: "R100", oldPath: "src/old.ts", fileCount: 1, additions: 0, deletions: 0, structuralTags: ["moved"], children: [] },
      { path: "src/logic.ts", kind: "modified-shared", summary: "Updated guard", status: "M", fileCount: 1, additions: 3, deletions: 1, structuralTags: ["edited"], children: [] },
    ],
  }
  const taggedTreeHtml = renderToStaticMarkup(createElement(FileTreeDiff, { root: taggedTree }))
  assert.match(taggedTreeHtml, /75% mechanical motion/)
  assert.match(taggedTreeHtml, /Focus: Edited \(1\)/)
  assert.match(taggedTreeHtml, /data-struct-tag="moved"/)

  const hunk: CodeHunk = {
    id: "h1",
    title: "Extracted helper",
    anchor: "111111111:src/cart.ts:1-3",
    code: "function sum(a: number, b: number) {\n  return a + b\n}",
    structuralTags: ["extracted", "reformatted"],
    structuralSpans: [{ startLine: 1, endLine: 3, tag: "extracted" }],
  }
  const codeHtml = renderToStaticMarkup(createElement(CodeViewer, { hunk }))
  assert.match(codeHtml, /data-hunk-structural/)
  assert.match(codeHtml, /Extracted L1-3/)
  assert.match(codeHtml, />Reformatted</)
})
