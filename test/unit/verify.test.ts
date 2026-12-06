import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { lighttable, run, tempDir } from "../helpers.ts"

/*
  A small packet over a tiny git repo built here, then one mutant per
  defect verify must catch. Each mutant changes one thing, so its run must
  fail with exactly one failure, and that failure must name the defect.
*/

const EM_DASH = String.fromCharCode(0x2014)
const BASE_ORDERS = `export interface Order {
  id: string
  totalCents: number
}

export function orderTotal(order: Order): number {
  return order.totalCents
}
`
const HEAD_ORDERS = `export interface Order {
  id: string
  totalCents: number
  refundedCents: number
}

export function orderTotal(order: Order): number {
  return order.totalCents
}

export function refundable(order: Order): number {
  return order.totalCents - order.refundedCents // never negative ${EM_DASH} refunds are capped at the total
}
`
const MIGRATION = `CREATE TABLE refunds (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  amount_cents integer NOT NULL
);
ALTER TABLE orders ADD COLUMN refunded_cents integer NOT NULL DEFAULT 0;
`
const SCREEN = Buffer.from("a stand-in for a screenshot; verify reads only its bytes")

let repo = ""
let base = ""
let head = ""

function git(args: string[]) {
  const result = run("git", ["-C", repo, ...args], {
    env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" },
  })
  assert.equal(result.code, 0, result.output)
  return result.stdout.trim()
}

function write(root: string, file: string, content: string | Buffer) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), content)
}

before(() => {
  repo = tempDir("verify-repo")
  git(["init", "-q", "-b", "main"])
  write(repo, "src/orders.ts", BASE_ORDERS)
  git(["add", "."])
  git(["commit", "-q", "-m", "base"])
  base = git(["rev-parse", "HEAD"])
  write(repo, "src/orders.ts", HEAD_ORDERS)
  write(repo, "db/migrations/0001_refunds.sql", MIGRATION)
  git(["add", "."])
  git(["commit", "-q", "-m", "head"])
  head = git(["rev-parse", "HEAD"])
})

const INDEX = `import { defineReview, fromDataPack } from "lighttable"
import core from "./data/review-core.json"

export const review = defineReview({
  ...fromDataPack({ core }),
})
`

/** The clean packet: every file it has, as data the mutants edit. */
function cleanPacket() {
  const anchor = (file: string, start: number, end: number) => `${head}:${file}:${start}-${end}`
  return {
    index: INDEX,
    core: {
      meta: { repository: "acme/shop", pullRequest: 9, title: "Track refunded amounts", base, head, fileCount: 2, additions: 11, deletions: 0 },
      subsystems: [
        { id: "orders", label: "Orders", fileCount: 1, additions: 5, deletions: 0, hunkIds: ["refundable-fn"], decisionIds: ["d1"] },
        { id: "schema", label: "Schema", fileCount: 1, additions: 6, deletions: 0, hunkIds: ["migration-sql"], screenIds: ["s1"] },
      ],
      decisions: [
        {
          id: "d1",
          title: "Store the refunded amount on the order",
          subsystemId: "orders",
          whatShips: "Order gains refundedCents.",
          statedRationale: "The remainder is read on every refund.",
          auditStatus: "CONFIRMED_IN_CODE",
          anchors: [anchor("src/orders.ts", 11, 13)],
        },
      ],
      hunks: [
        {
          id: "refundable-fn",
          subsystemId: "orders",
          title: "The refundable remainder",
          anchor: anchor("src/orders.ts", 11, 13),
          // Real source holds em dashes, and a verbatim excerpt keeps them.
          code: `export function refundable(order: Order): number {\n  return order.totalCents - order.refundedCents // never negative ${EM_DASH} refunds are capped at the total\n}`,
          annotations: [{ line: 12, kind: "invariant", text: "Subtracts what was refunded, so a second refund sees only the remainder." }],
        },
        {
          id: "migration-sql",
          subsystemId: "schema",
          title: "The migration",
          anchor: anchor("db/migrations/0001_refunds.sql", 1, 6),
          code: MIGRATION,
          annotations: [{ line: 3, kind: "contract", text: "The foreign key keeps every refund tied to a real order." }],
        },
      ],
      proof: { provenByExecution: [{ id: "T01", where: "npm test", result: "4 tests pass." }] },
    },
    architecture: {
      layers: [{ id: "app", label: "App" }],
      nodes: [
        { id: "orders", label: "Orders", layer: "app", status: "modified", subsystemId: "orders" },
        { id: "db", label: "Database", layer: "app", status: "modified", subsystemId: "schema" },
      ],
      edges: [{ id: "e1", source: "orders", target: "db", label: "SQL", status: "unchanged" }],
      totals: { fileCount: 2, additions: 11, deletions: 0 },
    },
    implications: {
      alignment: { rating: "low", verdict: "As described.", matchesDescription: [], omissionsOrGaps: [], unrelatedOrDriveByChanges: [], documentedAssumptions: [] },
      impact: { rating: "low", verdict: "Orders only.", sensitivePaths: [], isolatedViews: [] },
      verification: { rating: "low", verdict: "Tested.", methods: [{ id: "unit", label: "Unit tests", items: [{ id: "v1", title: "Unit tests", detail: "Pass.", receiptIds: ["T01"] }] }] },
      rollbackCost: { rating: "low", verdict: "Reversible.", areas: [], incidentRecoveryPlaybook: [] },
      errorDetection: { rating: "low", verdict: "Loud.", loudlyObserved: [], silentOrBlindSpots: [] },
    },
    journeys: {
      journeys: [{ id: "j1", title: "Refund", screenIds: ["s1"] }],
      screens: [{ id: "s1", journeyId: "j1", title: "Order", caption: "The order page.", assetFile: "s1.png", assetSha256: createHash("sha256").update(SCREEN).digest("hex"), pins: [] }],
      transitions: [],
    },
    databaseSchema: {
      engine: "PostgreSQL 16",
      summary: "A refunds table and a refunded_cents column.",
      tables: [
        { id: "orders", name: "orders", status: "modified", summary: "Orders.", touchedByMigrations: ["m1"], columns: [{ name: "id", type: "uuid", status: "unchanged" }, { name: "refunded_cents", type: "integer", status: "added" }] },
        { id: "refunds", name: "refunds", status: "added", summary: "Refunds.", touchedByMigrations: ["m1"], columns: [{ name: "id", type: "uuid", status: "added" }, { name: "order_id", type: "uuid", status: "added" }] },
      ],
      relations: [{ id: "fk-refunds-order", fromTable: "refunds", fromColumn: "order_id", toTable: "orders", toColumn: "id", cardinality: "N:1", status: "added", touchedByMigrations: ["m1"] }],
      migrations: [
        {
          id: "m1",
          order: 1,
          title: "Add refunds",
          path: "db/migrations/0001_refunds.sql",
          summary: "Creates refunds and adds refunded_cents.",
          touchedTables: ["refunds", "orders"],
          touchedRelations: ["fk-refunds-order"],
          operations: [{ kind: "create-table", target: "refunds", detail: "Four columns." }],
          lockLevel: "ACCESS EXCLUSIVE on orders, briefly",
          lockRisk: "low",
          rollback: { door: "two-way", note: "Drop both." },
          hunkId: "migration-sql",
        },
      ],
    },
  }
}

type Packet = ReturnType<typeof cleanPacket>

/** Writes the packet as <reviews>/acme-shop-pr9/ and returns the reviews dir. */
function writePacket(packet: Packet): string {
  const reviews = tempDir("verify-packet")
  const dir = path.join(reviews, "acme-shop-pr9")
  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"
  write(dir, "index.tsx", packet.index)
  write(dir, "data/review-core.json", json(packet.core))
  write(dir, "data/architecture-diff.json", json(packet.architecture))
  write(dir, "data/implications-risk.json", json(packet.implications))
  write(dir, "data/journey-graph.json", json(packet.journeys))
  write(dir, "data/database-schema.json", json(packet.databaseSchema))
  write(dir, "screens/s1.png", SCREEN)
  return reviews
}

function verify(packet: Packet, { targetRepo }: { targetRepo: boolean }) {
  const reviews = writePacket(packet)
  const result = lighttable(["verify", "--dir", reviews, ...(targetRepo ? ["--target-repo", repo] : [])])
  rmSync(reviews, { recursive: true, force: true })
  return result
}

interface Mutant {
  defect: string
  mutate: (packet: Packet) => void
  /** Needs the target repo to be caught. */
  targetRepo?: boolean
  expect: RegExp | ((packet: Packet) => RegExp)
}

// Built at run time so no secret scanner mistakes this file for a leak.
const FAKE_TOKEN = ["gh", "p_", "Z9".repeat(18)].join("")
const REAL_LOOKING_EMAIL = ["dana", "@", "acme-mail", ".io"].join("")

const MUTANTS: Mutant[] = [
  { defect: "em dash", mutate: (p) => (p.core.subsystems[0]!.label = `Orders ${EM_DASH} refunds`), expect: /FAIL data\/review-core\.json:\d+ holds an em dash; use a plain dash/ },
  {
    defect: "em dash in a code note",
    mutate: (p) => (p.core.hunks[0]!.annotations[0]!.text = `Subtracts what was refunded ${EM_DASH} a second refund sees only the remainder.`),
    expect: /FAIL data\/review-core\.json:\d+ holds an em dash; use a plain dash/,
  },
  { defect: "dangling hunk id", mutate: (p) => p.core.subsystems[0]!.hunkIds.push("missing-hunk"), expect: /FAIL subsystem orders\.hunkIds points at "missing-hunk", which does not exist/ },
  {
    defect: "count mismatch between files",
    mutate: (p) => (p.architecture.totals.additions = 12),
    expect: /FAIL architecture-diff\.json totals additions is 12, but review-core\.json meta says 11/,
  },
  {
    defect: "note spam",
    mutate: (p) =>
      p.core.hunks[1]!.annotations.push(
        { line: 1, kind: "note", text: "The new table holds one row per accepted refund." },
        { line: 5, kind: "risk", text: "The table lock is brief because the table is new." },
      ),
    expect: /FAIL hunk migration-sql: 3 notes on 6 lines reads as line-by-line narration/,
  },
  {
    defect: "filler note",
    mutate: (p) => (p.core.hunks[0]!.annotations[0]!.text = "Returns the refundable amount for the order."),
    expect: /FAIL hunk refundable-fn: note on line 12 restates the code/,
  },
  { defect: "bad vocabulary value", mutate: (p) => (p.core.decisions[0]!.auditStatus = "LOOKS_FINE"), expect: /FAIL decisions\[0\]\.auditStatus: "LOOKS_FINE" is not one of CONFIRMED_IN_CODE/ },
  { defect: "credential", mutate: (p) => (p.core.proof.provenByExecution[0]!.result = `4 tests pass with token ${FAKE_TOKEN}.`), expect: /FAIL data\/review-core\.json:\d+ looks like a credential/ },
  { defect: "real email", mutate: (p) => (p.core.decisions[0]!.statedRationale = `Asked ${REAL_LOOKING_EMAIL} first.`), expect: /FAIL data\/review-core\.json:\d+ holds a real-looking email address \(\.\.\.@acme-mail\.io\)/ },
  {
    defect: "dangling receipt",
    mutate: (p) => (p.implications.verification.methods[0]!.items[0]!.receiptIds = ["T99"]),
    expect: /FAIL verification\.methods\[0\]\.items\[0\]\.receiptIds\[0\] points at "T99", which no proof item has/,
  },
  {
    defect: "reserved route id",
    mutate: (p) => (p.index = p.index.replace("...fromDataPack({ core }),", '...fromDataPack({ core }),\n  extraRoutes: [{ id: "proof", label: "Proof", component: () => null }],')),
    expect: /FAIL extra route "proof" takes a name the core pages use/,
  },
  {
    defect: "changed hunk byte",
    targetRepo: true,
    mutate: (p) => (p.core.hunks[0]!.code = p.core.hunks[0]!.code.replace("refundedCents", "refundedCent")),
    expect: () => new RegExp(`FAIL hunk refundable-fn differs from ${head}:src/orders\\.ts:11-13 at line 12: git has "  return order\\.totalCents - order\\.refundedCents //[^"]*", the hunk has "  return order\\.totalCents - order\\.refundedCent //`),
  },
  {
    defect: "anchor past end of file",
    targetRepo: true,
    mutate: (p) => (p.core.decisions[0]!.anchors = [`${head}:src/orders.ts:11-14`]),
    expect: () => new RegExp(`FAIL anchor ${head}:src/orders\\.ts:11-14: the file has 13 lines`),
  },
  { defect: "screenshot digest mismatch", mutate: (p) => (p.journeys.screens[0]!.assetSha256 = "0".repeat(64)), expect: /FAIL screens\/s1\.png does not match its sha256/ },
  {
    defect: "meta count against git",
    targetRepo: true,
    mutate: (p) => {
      p.core.meta.additions = 12
      p.core.subsystems[1]!.additions = 7
      p.architecture.totals.additions = 12
    },
    expect: /FAIL pinned diff additions is 11, but review-core\.json says 12/,
  },
  {
    defect: "migration touches a table that does not list it",
    mutate: (p) => {
      p.databaseSchema.tables.push({ id: "customers", name: "customers", status: "unchanged", summary: "Customers.", touchedByMigrations: [], columns: [{ name: "id", type: "uuid", status: "unchanged" }] })
      p.databaseSchema.migrations[0]!.touchedTables.push("customers")
    },
    expect: /FAIL database-schema\.json migrations\[0\] \(m1\) touches table customers, but that table's touchedByMigrations leaves it out/,
  },
  {
    defect: "table lists a migration that does not touch it",
    mutate: (p) => {
      p.databaseSchema.migrations.push({ ...p.databaseSchema.migrations[0]!, id: "m2", order: 2, title: "Add an index", touchedTables: [], touchedRelations: [] })
      p.databaseSchema.tables[0]!.touchedByMigrations.push("m2")
    },
    expect: /FAIL database-schema\.json table orders lists migration m2, whose touchedTables leaves it out/,
  },
  {
    defect: "bad structural tag vocabulary",
    mutate: (p) => ((p.core.hunks[0] as Record<string, unknown>).structuralTags = ["rewritten"]),
    expect: /FAIL hunks\[0\]\.structuralTags\[0\]: "rewritten" is not one of moved, renamed, extracted, inlined, reformatted, edited/,
  },
  {
    defect: "structural span outside code hunk range",
    mutate: (p) => ((p.core.hunks[0] as Record<string, unknown>).structuralSpans = [{ startLine: 9, endLine: 12, tag: "moved" }]),
    expect: /FAIL hunks\[0\]\.structuralSpans\[0\] \(9-12\) is outside 11-13/,
  },
  {
    defect: "bad subsystem uncertainty rating",
    mutate: (p) => ((p.core.subsystems[0] as Record<string, unknown>).uncertainty = "urgent"),
    expect: /FAIL subsystems\[0\]\.uncertainty: "urgent" is not one of low, medium, high/,
  },
  {
    defect: "empty safeToSkim reason",
    mutate: (p) => ((p.core as Record<string, unknown>).safeToSkim = [{ label: "Renames", reason: "   " }]),
    expect: /FAIL safeToSkim\[0\]\.reason must be non-empty/,
  },
]

test("the clean packet passes verify on structure alone", () => {
  const result = verify(cleanPacket(), { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /verify acme-shop-pr9: PASS/)
  assert.doesNotMatch(result.stdout, /^FAIL/m)
})

test("the clean packet passes verify against its git repo, which it leaves untouched", () => {
  const status = git(["status", "--short"])
  const result = verify(cleanPacket(), { targetRepo: true })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, new RegExp(`PASS pinned diff ${base.slice(0, 9)}\\.\\.${head.slice(0, 9)} recounted`))
  assert.match(result.stdout, /PASS 2 unique anchors resolved across 2 blobs, 2 hunks verbatim/)
  assert.match(result.stdout, /PASS target repo HEAD and git status --short unchanged/)
  assert.equal(git(["rev-parse", "HEAD"]), head)
  assert.equal(git(["status", "--short"]), status)
})

test("each single-defect mutant fails verify with one failure that names its defect", () => {
  let ran = 0
  for (const mutant of MUTANTS) {
    const packet = cleanPacket()
    mutant.mutate(packet)
    const result = verify(packet, { targetRepo: mutant.targetRepo ?? false })
    const expected = typeof mutant.expect === "function" ? mutant.expect(packet) : mutant.expect
    assert.equal(result.code, 1, `${mutant.defect}: expected exit 1\n${result.output}`)
    assert.match(result.stdout, expected, `${mutant.defect}: the failure does not name the defect\n${result.output}`)
    assert.match(result.stdout, /verify acme-shop-pr9: 1 failure$/m, `${mutant.defect}: expected exactly one failure\n${result.output}`)
    ran++
  }
  assert.equal(ran, 21)
})

test("a verbatim hunk keeps the target repo's em dash, and verify passes it", () => {
  const packet = cleanPacket()
  assert.ok(packet.core.hunks[0]!.code.includes(EM_DASH))
  for (const targetRepo of [false, true]) {
    const result = verify(packet, { targetRepo })
    assert.equal(result.code, 0, result.output)
    assert.doesNotMatch(result.stdout, /em dash; use a plain dash/)
  }
})

test("a verbatim hunk whose range ends on a blank line matches git, with or without a final newline", () => {
  for (const ending of ["\n", "\n\n"]) {
    const packet = cleanPacket()
    packet.core.hunks.push({
      id: "order-total",
      subsystemId: "orders",
      title: "The order total",
      anchor: `${head}:src/orders.ts:7-10`,
      code: `export function orderTotal(order: Order): number {\n  return order.totalCents\n}${ending}`,
      annotations: [],
    })
    const result = verify(packet, { targetRepo: true })
    assert.equal(result.code, 0, `ending ${JSON.stringify(ending)}\n${result.output}`)
    assert.match(result.stdout, /PASS 3 unique anchors resolved across 2 blobs, 3 hunks verbatim/)
  }
})

test("a diff hunk that ends in a newline matches git's new side", () => {
  const packet = cleanPacket()
  const { code, ...hunk } = packet.core.hunks[0]!
  const diff = `@@ -9,0 +11,3 @@\n${code.split("\n").map((line) => `+${line}`).join("\n")}\n`
  packet.core.hunks[0] = { ...hunk, diff } as unknown as (typeof packet.core.hunks)[0]
  const result = verify(packet, { targetRepo: true })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /PASS 2 unique anchors resolved across 2 blobs, 2 hunks verbatim/)
})

test("each target repo failure counts against its own check line", () => {
  const hunk = cleanPacket()
  hunk.core.hunks[0]!.code = hunk.core.hunks[0]!.code.replace("refundedCents", "refundedCent")
  const hunkRun = verify(hunk, { targetRepo: true })
  assert.match(hunkRun.stdout, /^PASS pinned diff /m, hunkRun.output)
  assert.match(hunkRun.stdout, /^FAIL 2 unique anchors resolved across 2 blobs, 1 hunk verbatim \(1 problem, listed below\)$/m, hunkRun.output)
  assert.match(hunkRun.stdout, /^PASS target repo HEAD and git status --short unchanged/m, hunkRun.output)

  const counts = cleanPacket()
  counts.core.meta.additions = 12
  counts.core.subsystems[1]!.additions = 7
  counts.architecture.totals.additions = 12
  const countsRun = verify(counts, { targetRepo: true })
  assert.match(countsRun.stdout, /^FAIL pinned diff .* \(1 problem, listed below\)$/m, countsRun.output)
  assert.match(countsRun.stdout, /^PASS 2 unique anchors resolved across 2 blobs, 2 hunks verbatim$/m, countsRun.output)
})
