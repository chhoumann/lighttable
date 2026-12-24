import { fromDataPack } from "../../src/kit/packet.ts"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { CLI, inParallel, lighttable, run, runAsync, tempDir, writeRepo } from "../helpers.ts"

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
  write(repo, "src/summary.ts", 'import type {Order} from "./orders"\nexport type Summary = Order')
  write(repo, "src/loader.ts", 'export const load = (name: string) => import(name)')
  git(["add", "."])
  git(["commit", "-q", "-m", "base"])
  base = git(["rev-parse", "HEAD"])
  write(repo, "src/orders.ts", HEAD_ORDERS)
  write(repo, "db/migrations/0001_refunds.sql", MIGRATION)
  git(["add", "."])
  git(["commit", "-q", "-m", "head"])
  head = git(["rev-parse", "HEAD"])
})

const INDEX = `import { definePacket } from "@chhoumann/lighttable"

export const packet = definePacket({
  visuals: [{ id: "refund-flow", component: () => null }],
})
`
const TEST_LOG = "ok 1 - refundable subtracts refunds\nok 2 - a second refund sees the remainder\n# tests 2\n# pass 2\n# fail 0\n"
const TRACE = "Stand-in notes for the verify test.\nme: where does the refunded total live?\nagent: I will store the refunded total on the order, so a second refund reads what is left.\n"
const TRACE_QUOTE = "I will store the refunded total on the order, so a second refund reads what is left."

/** The clean packet: every file it has, as data the mutants edit. */
function cleanPacket() {
  const anchor = (file: string, start: number, end: number) => `${head}:${file}:${start}-${end}`
  return {
    index: INDEX as string | null,
    log: TEST_LOG as string | null,
    trace: TRACE as string | null,
    /** Other files under the packet folder, by path. */
    files: {} as Record<string, string | Buffer>,
    core: {
      meta: { repository: "acme/shop", pullRequest: 9, title: "Track refunded amounts", base, head, fileCount: 2, additions: 11, deletions: 0, pullRequestUrl: "https://github.com/acme/shop/pull/9" },
      brief: {
        touches: "The shop records what each customer paid for an order.",
        before: "Nothing stopped a second refund of the same order from going past what the customer paid.",
        after: "Each order now keeps the amount already refunded, and a new refund can take only what is left.",
        example: { kind: "specimen", specimenId: "refund-row" } as Record<string, string>,
        judgment: "Decide whether the new column can be added in one statement during a weekday deploy.",
      },
      unchecked: ["Refunds were not sent to a real payment provider."],
      subsystems: [
        { id: "orders", label: "Orders", summary: "Orders track what was refunded.", fileCount: 1, additions: 5, deletions: 0 },
        { id: "schema", label: "Schema", summary: "One migration adds refunds.", fileCount: 1, additions: 6, deletions: 0 },
      ],
      hunks: [
        {
          id: "refundable-fn",
          title: "The refundable remainder",
          anchor: anchor("src/orders.ts", 11, 13),
          // Real source holds em dashes, and a verbatim excerpt keeps them.
          code: `export function refundable(order: Order): number {\n  return order.totalCents - order.refundedCents // never negative ${EM_DASH} refunds are capped at the total\n}`,
          annotations: [{ line: 12, kind: "invariant", text: "Subtracts what was refunded, so a second refund sees only the remainder." }],
        },
        {
          id: "migration-sql",
          title: "The migration",
          anchor: anchor("db/migrations/0001_refunds.sql", 1, 6),
          code: MIGRATION,
          annotations: [{ line: 3, kind: "contract", text: "The foreign key keeps every refund tied to a real order." }],
        },
      ] as Record<string, unknown>[],
      openQuestions: [
        {
          id: "lock-orders",
          title: "Adding the column rewrites every order row while writes wait",
          summary: "The migration adds a NOT NULL column with a default in one statement.",
          question: "Add the column as nullable, backfill in batches, then set NOT NULL?",
          proof: { kind: "static-witness", anchor: anchor("db/migrations/0001_refunds.sql", 6, 6), quote: "ADD COLUMN refunded_cents integer NOT NULL DEFAULT 0" } as Record<string, string>,
          see: [{ kind: "view", view: "database" }] as Record<string, string>[],
        },
        {
          id: "remainder",
          title: "Nothing floors the refundable remainder at zero",
          summary: "refundable() returns totalCents minus refundedCents.",
          question: "Should the remainder be clamped at zero before it reaches the payment provider?",
          proof: { kind: "static-witness", anchor: anchor("src/orders.ts", 12, 12), quote: "order.totalCents - order.refundedCents" } as Record<string, string>,
          see: [{ kind: "hunk", id: "refundable-fn" }, { kind: "view", view: "system" }, { kind: "screen", id: "s1" }] as Record<string, string>[],
        },
        {
          id: "partial-refund",
          title: "The tests cover two refunds of one order but not three",
          summary: "Both refund tests pass at the pinned head.",
          proof: { kind: "executed", receiptId: "tests-head" } as Record<string, string>,
        },
        {
          id: "ci-green",
          title: "Continuous integration runs the lint and build jobs only",
          summary: "The lint and build jobs pass at the pinned head.",
          question: "Should the refund tests run in continuous integration too?",
          proof: { kind: "ci-check", name: "build", url: "https://ci.acme.example/runs/9", conclusion: "success", headSha: head } as Record<string, string>,
        },
        {
          id: "default-rewrite",
          title: "The database documents when a default rewrites the table",
          summary: "PostgreSQL rewrites the table when a column is added with a volatile default.",
          proof: { kind: "doc-citation", url: "https://www.postgresql.org/docs/current/sql-altertable.html", quote: "Adding a column with a volatile DEFAULT", title: "ALTER TABLE" } as Record<string, string>,
        },
      ] as Record<string, any>[],
    } as Record<string, any>,
    receipts: {
      receipts: [
        {
          id: "tests-head",
          command: "node --test",
          exitCode: 0,
          sha: head,
          excerpt: "# pass 2",
          log: "receipts/tests-head.log",
          logSha256: createHash("sha256").update(TEST_LOG).digest("hex"),
          durationMs: 412,
        },
      ] as Record<string, unknown>[],
    },
    primers: {
      primers: [
        {
          id: "remainder",
          title: "What a refund can still take",
          summary: "A refund can return only what the customer paid minus what earlier refunds returned.",
          explanation: "The shop subtracts every refund so far from the order total, and the rest is all a new refund may take.",
          scenario: { setup: "Sam paid 50 euros and got 30 back last week.", steps: ["Sam asks for 30 more.", "The shop allows only the 20 that is left."] },
          whyItMatters: "Judging the open questions depends on knowing where that remainder comes from.",
          evidence: [{ kind: "specimen", id: "refund-row" }],
        },
      ] as Record<string, any>[],
    },
    decisions: {
      decisions: [
        {
          id: "store-refunded",
          title: "Keep the refunded total on the order",
          kind: "judgment",
          summary: "The order stores how much was already refunded, instead of adding up refunds on each request.",
          choice: "A new `refundedCents` column on the order.",
          why: "One read answers what is left, and the row lock already covers it.",
          impact: "The column must stay in step with the refunds table.",
          evidence: [{ kind: "hunk", id: "refundable-fn" }, { kind: "trace", id: "why-store" }],
          checks: [
            {
              id: "third-refund",
              kind: "predict",
              prompt: "An order of 5,000 cents already refunded 5,000. What does a third refund see?",
              choices: [
                { id: "all", label: "5,000 cents" },
                { id: "none", label: "Nothing left", correct: true, feedback: "The remainder is zero." },
              ],
              reveal: "It sees nothing left to refund.",
            },
          ],
          options: [
            {
              id: "column",
              label: "Keep a refunded total on the order",
              summary: "One read answers what is left to refund.",
              recommended: true,
              pros: ["One read per refund."],
              cons: ["The total must stay in step with the refunds."],
              media: { src: "s1.png", alt: "The order page" },
              specimenId: "refund-row",
            },
            { id: "sum", label: "Add up the refunds each time", summary: "Every refund reads the earlier refunds of the order.", cons: ["One read per earlier refund."] },
          ],
        },
        {
          id: "no-clamp",
          title: "Subtract refunds without a floor",
          kind: "routine",
          summary: "The remainder is the total minus what was refunded, with no floor.",
          choice: "Plain subtraction.",
          why: "The refund form already caps each refund at the remainder.",
          evidence: [{ kind: "receipt", id: "tests-head" }],
        },
      ] as Record<string, any>[],
    },
    traces: {
      traces: [
        {
          id: "why-store",
          title: "Why the total lives on the order",
          sourceLabel: "Stand-in notes",
          file: "traces/why-store.txt",
          sha256: createHash("sha256").update(TRACE).digest("hex"),
          excerpt: TRACE_QUOTE,
        },
      ] as Record<string, any>[],
    },
    specimens: {
      specimens: [
        {
          id: "refund-row",
          title: "One order after two refunds",
          scenarios: [{ id: "two-refunds", label: "Two refunds", view: { kind: "compare", before: { totalCents: 5000 }, after: { totalCents: 5000, refundedCents: 3000 } } }],
        },
      ] as Record<string, unknown>[],
    },
    architecture: {
      layers: [{ id: "app", label: "App" }],
      nodes: [
        { id: "orders", label: "Orders", layer: "app", status: "modified" },
        { id: "db", label: "Database", layer: "app", status: "modified" },
      ],
      edges: [{ id: "e1", source: "orders", target: "db", label: "SQL", status: "unchanged" }],
    } as Record<string, any>,
    journeys: {
      journeys: [{ id: "j1", title: "Refund", screenIds: ["s1"] }],
      screens: [{ id: "s1", journeyId: "j1", title: "Order", caption: "The order page.", assetFile: "s1.png", assetSha256: createHash("sha256").update(SCREEN).digest("hex"), pins: [] }],
      transitions: [],
    } as Record<string, any>,
    walkthrough: {
      sections: [
        {
          id: "remainder",
          title: "Why an order remembers what it refunded",
          lead: "A second refund has to know how much the first one already returned.",
          blocks: [
            { kind: "prose", text: "Each order now keeps `refundedCents`, so [the second refund](specimen:refund-row) sees only what is left, as [the notes](trace:why-store) and [the primer](primer:remainder) explain." },
            { kind: "callout", title: "In everyday terms", text: "A gift card balance: each purchase spends from what the last one left." },
            { kind: "table", columns: ["", "Before", "After"], rows: [["Refunded so far", "not stored", "`refundedCents`"]] },
            { kind: "visual", slot: "refund-flow", caption: "Two refunds in a row.", heightHint: 240 },
            {
              kind: "diagram",
              title: "One refund",
              source: "flowchart LR\n  R[Refund] --> O[Order row]\n  O --> T[(refunds table)]",
              nodeLinks: { T: "hunk:migration-sql" } as Record<string, unknown>,
              caption: "A refund reads the order row before it writes.",
            },
            { kind: "system-map", focus: ["orders"], caption: "Only the orders service and its database change." },
            { kind: "schema", focus: ["orders", "m1"], mode: "both", caption: "The new table, and [the decision](decision:store-refunded) that put the total on the order." },
          ] as Record<string, any>[],
          checks: [
            {
              id: "second-refund",
              kind: "predict",
              prompt: "An order of 5,000 cents already refunded 3,000. What does a new refund see as refundable?",
              choices: [
                { id: "all", label: "5,000 cents" },
                { id: "rest", label: "2,000 cents", correct: true, feedback: "It subtracts what was refunded." },
              ],
              reveal: "It sees 2,000 cents, the total minus what was refunded.",
              evidence: [{ kind: "receipt", id: "tests-head" }],
            },
          ] as Record<string, any>[],
        },
      ] as Record<string, any>[],
    },
    /** What classify --write would store for base..head. */
    structural: {
      base,
      head,
      summary: { mechanicalLines: 0, behavioralLines: 11, mechanicalRatio: 0, supportedFiles: 1, unsupportedFiles: 1, tagCounts: { edited: 2 } },
      files: [
        { path: "db/migrations/0001_refunds.sql", oldPath: null, status: "A", language: null, supported: false, additions: 6, deletions: 0, mechanicalLines: 0, behavioralLines: 6, tags: ["edited"], spans: [] },
        { path: "src/orders.ts", oldPath: null, status: "M", language: "typescript", supported: true, additions: 5, deletions: 0, mechanicalLines: 0, behavioralLines: 5, tags: ["edited"], spans: [{ startLine: 7, endLine: 13, tag: "edited" }] },
      ] as Record<string, any>[],
    } as Record<string, any>,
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
    } as Record<string, any>,
  }
}

type Packet = ReturnType<typeof cleanPacket>
const question = (p: Packet, id: string) => (p.core.openQuestions as Record<string, any>[]).find((item) => item.id === id)!
const decision = (p: Packet, id: string) => p.decisions.decisions.find((item) => item.id === id)!
const section = (p: Packet) => p.walkthrough.sections[0]!
const check = (p: Packet) => section(p).checks[0]
/** Drops every citation of the refundable remainder's code: the question's witness and link, and the decision's evidence. */
const uncite = (p: Packet) => {
  question(p, "remainder").proof = { kind: "ci-check", name: "build", url: "https://ci.acme.example/runs/9", conclusion: "success", headSha: head }
  question(p, "remainder").see.shift()
  decision(p, "store-refunded").evidence.shift()
}
const trace = (p: Packet) => p.traces.traces[0]!
/** Replaces the run log as a rerun would, so its digest still matches. */
const setLog = (p: Packet, log: string) => {
  p.log = log
  p.receipts.receipts[0]!.logSha256 = createHash("sha256").update(log).digest("hex")
}
/** Replaces the trace excerpt as lighttable trace would, so its digest still matches. */
const setTrace = (p: Packet, text: string) => {
  p.trace = text
  trace(p).sha256 = createHash("sha256").update(text).digest("hex")
}
/** A paragraph of `n` plain words. */
const words = (n: number, word = "refunds") => Array(n).fill(word).join(" ")
/** A story for the brief's example: the case of one order in plain words, with the data that shows it. */
const STORY = {
  kind: "story",
  title: "Two refunds of one order",
  setup: "Sam paid 50 euros for an order and got 30 back last week.",
  before: "Sam asked for 30 more, and the shop paid it: 60 euros back on a 50 euro order.",
  after: "The order now keeps `refundedCents`, so the shop sees that 30 went back already and pays only the 20 that is left.",
  evidence: [{ kind: "specimen", id: "refund-row" }],
}
const story = (p: Packet) => (p.core.brief.example = structuredClone(STORY)) as Record<string, any>

/** Writes the packet as <reviews>/acme-shop-pr9/ and returns the reviews dir. */
function writePacket(packet: Packet): string {
  const reviews = tempDir("verify-packet")
  const dir = path.join(reviews, "acme-shop-pr9")
  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"
  if (packet.index !== null) write(dir, "index.tsx", packet.index)
  const files: Record<string, unknown> = {
    "review-core": packet.core,
    receipts: packet.receipts,
    primers: packet.primers,
    decisions: packet.decisions,
    traces: packet.traces,
    "data-specimens": packet.specimens,
    "architecture-diff": packet.architecture,
    "journey-graph": packet.journeys,
    "database-schema": packet.databaseSchema,
    walkthrough: packet.walkthrough,
    structural: packet.structural,
  }
  // A part a mutant deleted is a file the packet does not have.
  for (const [name, value] of Object.entries(files)) if (value !== undefined) write(dir, `data/${name}.json`, json(value))
  write(dir, "screens/s1.png", SCREEN)
  if (packet.log !== null) write(dir, "receipts/tests-head.log", packet.log)
  if (packet.trace !== null) write(dir, "traces/why-store.txt", packet.trace)
  for (const [file, content] of Object.entries(packet.files)) write(dir, file, content)
  return reviews
}

const verifyArgs = (reviews: string, targetRepo: boolean) => [CLI, "verify", "--dir", reviews, ...(targetRepo ? ["--target-repo", repo] : [])]

function verify(packet: Packet, { targetRepo }: { targetRepo: boolean }) {
  const reviews = writePacket(packet)
  const result = run(process.execPath, verifyArgs(reviews, targetRepo))
  rmSync(reviews, { recursive: true, force: true })
  return result
}

interface Mutant {
  defect: string
  mutate: (packet: Packet) => void
  /** Needs the target repo to be caught. */
  targetRepo?: boolean
  expect: RegExp | ((packet: Packet) => RegExp)
  /** How many failures the defect causes, when one defect breaks two rules (default 1). */
  failures?: number
}

// Built at run time so no secret scanner mistakes this file for a leak.
const FAKE_TOKEN = ["gh", "p_", "Z9".repeat(18)].join("")
const REAL_LOOKING_EMAIL = ["dana", "@", "acme-mail", ".io"].join("")

/** A codepath over the clean packet's screen and specimen: the order page beside the remainder line, then the stored row beside the migration. */
function withCodepath(p: Packet) {
  const block = {
    kind: "codepath",
    title: "One refund from the page to the table",
    steps: [
      { id: "order", label: "The order page shows what is left", kind: "screen", screenId: "s1", hunkId: "refundable-fn", lineRange: { start: 12, end: 12 } },
      { id: "row", label: "The stored row keeps the refunded total", kind: "payload", specimenId: "refund-row", scenarioId: "two-refunds", receiptId: "tests-head", hunkId: "migration-sql", lineRange: { start: 1, end: 6 } },
    ] as Record<string, any>[],
  }
  section(p).blocks.push(block)
  return block
}
const REC = Buffer.from("a stand-in for a recording; verify reads only its bytes")
/** A recording on the journey after the order page, and a codepath that steps through it at the given times. */
function withRecording(p: Packet, times: (number | undefined)[]) {
  p.files["screens/rec.webm"] = REC
  p.journeys.journeys[0].screenIds.push("rec")
  p.journeys.screens.push({ id: "rec", journeyId: "j1", title: "Refund", caption: "The refund dialog, recorded.", assetFile: "rec.webm", assetSha256: createHash("sha256").update(REC).digest("hex"), pins: [] })
  p.journeys.transitions.push({ id: "t-rec", source: "s1", target: "rec", kind: "next", label: "Refund" })
  const block = withCodepath(p)
  block.steps.splice(1, 1, ...times.map((atMs, i) => ({ id: `rec-${i}`, label: "The dialog takes the refund", kind: "screen", screenId: "rec", hunkId: "refundable-fn", ...(atMs === undefined ? {} : { atMs }) })))
  return block
}
/** A flow over the clean packet's map, opened by the walkthrough's system-map block. */
function withFlow(p: Packet) {
  const flow = {
    id: "one-refund",
    title: "One refund on the map",
    summary: "The order keeps its own running total.",
    steps: [
      { nodeId: "orders", label: "The service reads [the remainder](hunk:refundable-fn).", data: "Cents paid and cents returned" },
      { nodeId: "db", fromNodeId: "orders", label: "The new total is stored on the row." },
      { nodeId: "orders", label: "The answer comes back later, along no edge." },
    ] as Record<string, any>[],
  }
  p.architecture.flows = [flow]
  section(p).blocks[5].flow = "one-refund"
  return flow
}
const note = (p: Packet) => (p.core.hunks[0]!.annotations as Record<string, any>[])[0]!
const invalidTable = { kind: "table", table: "orders", columns: ["total"], rows: [{ change: "added", cells: { total: 5 } }] }

/*
  A diff hunk over the tiny repo: git's own two lines of context around the new field. withDiff adds it, cited from an
  open question, so a mutant can break exactly one thing about it.
*/
const FIELD_DIFF = "@@ -2,4 +2,5 @@ export interface Order {\n   id: string\n   totalCents: number\n+  refundedCents: number\n }\n "
function withDiff(p: Packet, diff = FIELD_DIFF, anchor = `${head}:src/orders.ts:2-6`) {
  const hunk: Record<string, any> = { id: "refunded-field", title: "The refunded field", anchor, diff, annotations: [{ line: 4, kind: "contract", text: "Every order now carries what was already refunded." }] }
  p.core.hunks.push(hunk)
  question(p, "remainder").see.push({ kind: "hunk", id: "refunded-field" })
  return hunk
}

const MUTANTS: Mutant[] = [
  /* Structure: strict parsing, ids, vocabularies, cross references, counts */
  { defect: "a null core skips loading the packet", mutate: (p) => (p.files["data/review-core.json"] = "null"), expect: /FAIL review-core\.json must hold an object/ },
  { defect: "an unknown field in the core", mutate: (p) => (p.core.meta.verdict = { status: "HOLD", title: "Fix it." }), expect: /FAIL meta\.verdict is not a field here; use / },
  { defect: "an unknown field in a decision", mutate: (p) => (decision(p, "no-clamp").severity = "concern"), expect: /FAIL decision no-clamp\.severity is not a field here; use / },
  { defect: "a retired data file", mutate: (p) => (p.files["data/implications-risk.json"] = "{}"), expect: /FAIL data\/implications-risk\.json is not a packet file; lighttable reads review-core\.json, / },
  { defect: "a structural tag written by hand on a hunk", mutate: (p) => (p.core.hunks[0]!.structuralTags = ["moved"]), expect: /FAIL hunks\[0\]\.structuralTags is not a field here/ },
  { defect: "unknown table change in a specimen", mutate: (p) => (p.specimens.specimens[0]!.scenarios = [{ id: "two-refunds", label: "Two refunds", view: invalidTable }]), expect: /FAIL specimens\[0\]\.scenarios\[0\]\.view\.rows\[0\]\.change: "added" is not one of/ },
  { defect: "unknown table change in a walkthrough payload", mutate: (p) => section(p).blocks.push({ kind: "payload", title: "Refunds", view: invalidTable }), expect: /FAIL walkthrough section remainder blocks\[\d+\]\.view\.rows\[0\]\.change: "added" is not one of/ },
  { defect: "missing subsystems would crash the loader", mutate: (p) => Reflect.deleteProperty(p.core, "subsystems"), expect: /FAIL the app cannot load this packet: .*map/ },
  { defect: "an analogy block, which the walkthrough no longer has", mutate: (p) => (section(p).blocks[1].kind = "analogy"), expect: /FAIL walkthrough section remainder blocks\[1\]\.kind: "analogy" is not one of prose, callout, /, failures: 1 },
  { defect: "em dash", mutate: (p) => (p.core.subsystems[0]!.label = `Orders ${EM_DASH} refunds`), expect: /FAIL data\/review-core\.json:\d+ holds an em dash; use a plain dash/ },
  { defect: "em dash in a code note", mutate: (p) => ((p.core.hunks[0]!.annotations as { text: string }[])[0]!.text = `Subtracts what was refunded ${EM_DASH} a second refund sees only the remainder.`), expect: /FAIL data\/review-core\.json:\d+ holds an em dash; use a plain dash/ },
  { defect: "dangling hunk id", mutate: (p) => (question(p, "remainder").see[0].id = "missing-hunk"), expect: /FAIL open question remainder see\[0\] points at hunk "missing-hunk", which does not exist/ },
  { defect: "dangling decision ref", mutate: (p) => (section(p).blocks[6].caption = "See [the decision](decision:missing)."), expect: /FAIL walkthrough section remainder blocks\[6\]\.caption points at decision "missing", which does not exist/ },
  { defect: "dangling primer ref", mutate: (p) => (section(p).blocks[0].text += " See [it](primer:missing)."), expect: /FAIL walkthrough section remainder blocks\[0\]\.text points at primer "missing", which does not exist/ },
  { defect: "count mismatch between files", mutate: (p) => (p.core.subsystems[0]!.additions = 6), expect: /FAIL subsystems additions is 12, but review-core\.json meta says 11/ },
  {
    defect: "note spam",
    mutate: (p) =>
      (p.core.hunks[1]!.annotations as unknown[]).push(
        { line: 1, kind: "note", text: "The new table holds one row per accepted refund." },
        { line: 5, kind: "risk", text: "The table lock is brief because the table is new." },
      ),
    expect: /FAIL hunk migration-sql: 3 notes on 6 lines reads as line-by-line narration/,
  },
  { defect: "filler note", mutate: (p) => ((p.core.hunks[0]!.annotations as { text: string }[])[0]!.text = "Returns the refundable amount for the order."), expect: /FAIL hunk refundable-fn: note on line 12 restates the code/ },
  { defect: "bad vocabulary value", mutate: (p) => (p.architecture.nodes[0]!.status = "rewritten"), expect: /FAIL architecture\.nodes\[0\]\.status: "rewritten" is not one of unchanged, modified, added, removed/ },
  {
    defect: "a foundation that depends on a module left on the map",
    mutate: (p) => (p.architecture.nodes[0]!.foundation = true),
    expect: /FAIL architecture node orders folds into the Foundation Bar but depends on db, which stays on the map; set its foundation to false, or fold db too$/m,
  },
  { defect: "credential", mutate: (p) => (p.core.subsystems[0]!.summary = `Orders track refunds with token ${FAKE_TOKEN}.`), expect: /FAIL data\/review-core\.json:\d+ looks like a credential/ },
  { defect: "real email", mutate: (p) => (p.core.subsystems[0]!.summary = `Asked ${REAL_LOOKING_EMAIL} first.`), expect: /FAIL data\/review-core\.json:\d+ holds a real-looking email address \(\.\.\.@acme-mail\.io\)/ },
  {
    defect: "real email after a URL with userinfo",
    mutate: (p) => (p.core.subsystems[0]!.summary = `Calls https://u:p@api.acme-mail.io for ${REAL_LOOKING_EMAIL}.`),
    expect: /FAIL data\/review-core\.json:\d+ holds a real-looking email address \(\.\.\.@acme-mail\.io\)/,
  },
  { defect: "real email in index.tsx", mutate: (p) => (p.index = p.index! + `// Ask ${REAL_LOOKING_EMAIL}.\n`), expect: /FAIL index\.tsx:\d+ holds a real-looking email address \(\.\.\.@acme-mail\.io\)/ },
  { defect: "credential in a run log", mutate: (p) => setLog(p, `${TEST_LOG}token ${FAKE_TOKEN}\n`), expect: /FAIL receipts\/tests-head\.log:6 looks like a credential/ },
  {
    defect: "changed hunk byte",
    targetRepo: true,
    mutate: (p) => (p.core.hunks[0]!.code = String(p.core.hunks[0]!.code).replace("refundedCents", "refundedCent")),
    expect: () => new RegExp(`FAIL hunk refundable-fn differs from ${head}:src/orders\\.ts:11-13 at line 12: git has "  return order\\.totalCents - order\\.refundedCents //[^"]*", the hunk has "  return order\\.totalCents - order\\.refundedCent //`),
  },
  {
    defect: "anchor past end of file",
    targetRepo: true,
    mutate: (p) => ((p.databaseSchema.tables[0] as Record<string, unknown>).anchors = [`${head}:src/orders.ts:11-14`]),
    expect: () => new RegExp(`FAIL anchor ${head}:src/orders\\.ts:11-14: the file has 13 lines`),
  },
  { defect: "screenshot digest mismatch", mutate: (p) => (p.journeys.screens[0]!.assetSha256 = "0".repeat(64)), expect: /FAIL screens\/s1\.png does not match its sha256/ },
  {
    defect: "meta count against git",
    targetRepo: true,
    mutate: (p) => {
      p.core.meta.additions = 12
      p.core.subsystems[1]!.additions = 7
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
    defect: "structural.json of another range",
    mutate: (p) => (p.structural.head = base),
    expect: () => new RegExp(`FAIL data/structural\\.json classifies ${base.slice(0, 9)}\\.\\.${base.slice(0, 9)}, but meta pins ${base.slice(0, 9)}\\.\\.${head.slice(0, 9)}; rerun lighttable classify --write`),
  },
  { defect: "a stack position past its total", mutate: (p) => (p.core.meta.stackContext = { position: 3, total: 2 }), expect: /FAIL meta\.stackContext\.position must be within 1\.\.total/ },
  { defect: "a pull request link that is not https", mutate: (p) => (p.core.meta.pullRequestUrl = "github.com/acme/shop/pull/9"), expect: /FAIL meta\.pullRequestUrl must be an https URL/ },

  /* The change brief */
  { defect: "no brief", mutate: (p) => delete p.core.brief, expect: /FAIL brief is missing; write brief\.touches, brief\.before, brief\.after, brief\.example and brief\.judgment/ },
  { defect: "empty brief field", mutate: (p) => (p.core.brief.before = ""), expect: /FAIL brief\.before is empty/ },
  { defect: "no judgment", mutate: (p) => delete p.core.brief.judgment, expect: /FAIL brief\.judgment must be a string/ },
  { defect: "brief example scenario that does not exist", mutate: (p) => (p.core.brief.example.scenarioId = "three-refunds"), expect: /FAIL brief\.example points at scenario "three-refunds", which specimen refund-row does not have/ },
  { defect: "symbol in the brief", mutate: (p) => (p.core.brief.after = "Each order now runs refundable() before a refund."), expect: /FAIL brief\.after names a code symbol \("refundable\(\)"\)/ },
  { defect: "file path in the judgment", mutate: (p) => (p.core.brief.judgment = "Decide whether 0001_refunds.sql can ship."), expect: /FAIL brief\.judgment names a code symbol \("0001_refunds\.sql"\)/ },
  { defect: "hedge in the judgment", mutate: (p) => (p.core.brief.judgment = "Decide whether the migration might lock orders."), expect: /FAIL brief\.judgment hedges \("might"\)/ },
  { defect: "a code span in the brief, which shows as typed", mutate: (p) => (p.core.brief.after = "Each order now keeps `refundedCents`, so a new refund takes only what is left."), expect: /FAIL brief\.after names a code symbol \("`refundedCents`"\); use plain words/ },
  {
    defect: "brief over its word cap",
    mutate: (p) => Object.assign(p.core.brief, { touches: words(57), before: words(41, "orders") }),
    expect: /FAIL brief is 131 of 130 words: touches 57 \+ before 41 \+ after 18 \+ judgment 15; cut 1/,
  },
  { defect: "brief field over its paragraph cap", mutate: (p) => (p.core.brief.after = words(58)), expect: /FAIL brief\.after is 58 of 57 words \(15 s\); cut 1/ },

  /* A story as the brief's example */
  { defect: "a story with no setup", mutate: (p) => delete story(p).setup, expect: /FAIL brief\.example\.setup must be a string/ },
  { defect: "a story with an empty before", mutate: (p) => (story(p).before = " "), expect: /FAIL brief\.example is a story with no before; write who is involved, what happened before, and what happens now/ },
  { defect: "a symbol outside a code span in a story", mutate: (p) => (story(p).after = "The shop now runs refundable() before it pays."), expect: /FAIL brief\.example after names a code symbol \("refundable\(\)"\); use plain words, or name the real term as `code` where you introduce it/ },
  { defect: "a code span in a story title, which shows as typed", mutate: (p) => (story(p).title = "Two refunds and `refundedCents`"), expect: /FAIL brief\.example title names a code symbol \("`refundedCents`"\)/ },
  { defect: "a hedge in a story", mutate: (p) => (story(p).before = "A second refund might go past what Sam paid."), expect: /FAIL brief\.example before hedges \("might"\)/ },
  { defect: "a story citing a run that does not exist", mutate: (p) => (story(p).evidence = [{ kind: "receipt", id: "tests-base" }]), expect: /FAIL brief\.example evidence\[0\] points at receipt "tests-base", which does not exist/ },
  { defect: "a story citing inline a primer that does not exist", mutate: (p) => (story(p).setup += " See [the primer](primer:missing)."), expect: /FAIL brief\.example setup points at primer "missing", which does not exist/ },
  { defect: "a story paragraph over its 15 seconds", mutate: (p) => (story(p).setup = words(58)), expect: /FAIL brief\.example setup is 58 of 57 words \(15 s\); cut 1/ },

  /* Open questions and their proofs */
  { defect: "open question with an empty summary", mutate: (p) => (question(p, "partial-refund").summary = " "), expect: /FAIL open question partial-refund needs a title and a summary/ },
  { defect: "camelCase symbol from the code in a question title", mutate: (p) => (question(p, "remainder").title = "Nothing floors refundedCents"), expect: /FAIL open question remainder title names a code symbol \("refundedCents"\)/ },
  { defect: "hedge in a question summary", mutate: (p) => (question(p, "remainder").summary = "refundable() might return a negative number."), expect: /FAIL open question remainder summary hedges \("might"\); prove it, or move it to unchecked/ },
  { defect: "hedge in not-checked", mutate: (p) => (p.core.unchecked[0] = "The provider could reject a partial refund."), expect: /FAIL unchecked\[0\] hedges \("could"\)/ },
  {
    defect: "runtime claim on a static witness",
    mutate: (p) => (question(p, "lock-orders").summary = "The migration slows checkout under load."),
    expect: /FAIL open question lock-orders summary claims runtime behavior \("slows"\) on a static witness; run it with lighttable prove/,
  },
  { defect: "filler question", mutate: (p) => (question(p, "ci-green").title = "Everything else looks good"), expect: /FAIL open question ci-green title reports nothing \("looks good"\); delete the question/ },
  { defect: "internal code in a question", mutate: (p) => (question(p, "remainder").question = "Same root as T01?"), expect: /FAIL open question remainder question names an internal code \("T01"\)/ },
  { defect: "process tally in a question", mutate: (p) => (question(p, "partial-refund").summary = "Refund tests pass: 2/2 tests green."), expect: /FAIL open question partial-refund summary holds a process tally \("2\/2 tests"\)/ },
  { defect: "question title over 90 characters", mutate: (p) => (question(p, "remainder").title = "Nothing floors the refundable remainder at zero before it reaches the provider form for agents"), expect: /FAIL open question remainder title is 9\d of 90 characters; cut \d/ },
  { defect: "question over its 15 seconds", mutate: (p) => (question(p, "remainder").question = words(46)), expect: /FAIL open question remainder is 58 of 57 words \(15 s\); cut 1/ },
  { defect: "CI at another SHA", mutate: (p) => (question(p, "ci-green").proof.headSha = base), expect: () => new RegExp(`FAIL open question ci-green: CI ran at ${base}, not the pinned head`) },
  { defect: "doc citation without a quote", mutate: (p) => (question(p, "default-rewrite").proof.quote = ""), expect: /FAIL open question default-rewrite: a doc citation needs an https url and a quote/ },
  { defect: "dangling receipt on a question", mutate: (p) => (question(p, "partial-refund").proof.receiptId = "tests-base"), expect: /FAIL open question partial-refund cites receipt "tests-base", which receipts\.json does not have/ },
  { defect: "see link with an empty label", mutate: (p) => (question(p, "remainder").see[0].label = " "), expect: /FAIL open question remainder see\[0\] has an empty label/ },

  /* Receipts */
  { defect: "receipt with no exit code", mutate: (p) => delete p.receipts.receipts[0]!.exitCode, expect: /FAIL receipts\.receipts\[0\]\.exitCode must be a number/ },
  { defect: "receipt at an unpinned SHA", mutate: (p) => (p.receipts.receipts[0]!.sha = "c".repeat(40)), expect: /FAIL receipt tests-head ran at "c{40}", which is neither meta\.base nor meta\.head/ },
  { defect: "receipt log missing", mutate: (p) => (p.log = null), expect: /FAIL receipt tests-head: receipts\/tests-head\.log does not exist/ },
  { defect: "receipt log edited after the run", mutate: (p) => (p.log = p.log!.replace("# fail 0", "# fail 1")), expect: /FAIL receipt tests-head: receipts\/tests-head\.log does not match its logSha256/ },
  { defect: "receipt excerpt not in its log", mutate: (p) => (p.receipts.receipts[0]!.excerpt = "# pass 3"), expect: /FAIL receipt tests-head: excerpt is not in receipts\/tests-head\.log/ },
  {
    defect: "receipt whose probe snapshot is gone",
    mutate: (p) => {
      p.receipts.receipts[0]!.probeFiles = ["receipts/probes/tests-head-check.mjs"]
      p.receipts.receipts[0]!.probeSha256 = ["0".repeat(64)]
    },
    expect: /FAIL receipt tests-head: probe snapshot receipts\/probes\/tests-head-check\.mjs does not exist; rerun lighttable prove with --with/,
  },
  {
    defect: "probe snapshot swapped after the run",
    mutate: (p) => {
      const probe = "receipts/probes/tests-head-check.mjs"
      p.receipts.receipts[0]!.probeFiles = [probe]
      p.receipts.receipts[0]!.probeSha256 = [createHash("sha256").update("assert.equal(total, 3)\n").digest("hex")]
      p.files[probe] = "console.log('# pass 3')\n"
    },
    expect: /FAIL receipt tests-head: probe snapshot receipts\/probes\/tests-head-check\.mjs does not match its probeSha256; rerun lighttable prove with --with/,
  },
  {
    defect: "probe snapshot with no digest",
    mutate: (p) => {
      const probe = "receipts/probes/tests-head-check.mjs"
      p.receipts.receipts[0]!.probeFiles = [probe]
      p.files[probe] = "console.log('# pass 2')\n"
    },
    expect: /FAIL receipt tests-head: probeSha256 has 0 digests for 1 probe snapshot/,
  },

  /* Trace excerpts */
  { defect: "trace excerpt edited after it was recorded", mutate: (p) => (p.trace = p.trace!.replace("Stand-in", "Edited")), expect: /FAIL trace why-store: traces\/why-store\.txt does not match its sha256; rerun lighttable trace/ },
  { defect: "trace quote not in its file", mutate: (p) => (trace(p).excerpt = "I will sum the refunds table instead."), expect: /FAIL trace why-store: excerpt is not in traces\/why-store\.txt/ },
  {
    defect: "a raw session log instead of an excerpt",
    mutate: (p) => setTrace(p, `${TRACE}${"x".repeat(300 * 1024)}\n`),
    expect: /FAIL trace why-store: traces\/why-store\.txt is 30\d KB, over the 256 KB a trace excerpt may take; keep only the lines around the excerpt/,
  },
  { defect: "em dash in a trace excerpt", mutate: (p) => setTrace(p, TRACE.replace("Stand-in notes", `Stand-in ${EM_DASH} notes`)), expect: /FAIL traces\/why-store\.txt:1 holds an em dash; use a plain dash/ },
  { defect: "real email in a trace excerpt", mutate: (p) => setTrace(p, `${TRACE}cc ${REAL_LOOKING_EMAIL}\n`), expect: /FAIL traces\/why-store\.txt:4 holds a real-looking email address/ },
  { defect: "a trace file no entry lists", mutate: (p) => (p.files["traces/stray.txt"] = "Left behind."), expect: /FAIL traces\/stray\.txt is in no traces\.json entry; add it with lighttable trace, or delete it/ },
  { defect: "a trace file not named for its id", mutate: (p) => (trace(p).file = "traces/notes.txt"), expect: /FAIL trace why-store: file must be traces\/why-store\.<ext>, as lighttable trace writes it/, failures: 2 },
  {
    defect: "trace nothing cites",
    mutate: (p) => {
      decision(p, "store-refunded").evidence.pop()
      section(p).blocks[0].text = section(p).blocks[0].text.replace(", as [the notes](trace:why-store) and", ", as")
    },
    expect: /FAIL nothing cites trace "why-store"; cite the one that shows a claim from the brief's example, the walkthrough, a primer, a decision or an open question, or delete it/,
  },

  /* Decisions and primers */
  { defect: "decision with no evidence", mutate: (p) => (decision(p, "no-clamp").evidence = []), expect: /FAIL decision no-clamp cites no evidence; point at the code, a run or a trace excerpt that shows the choice/ },
  { defect: "unknown decision kind", mutate: (p) => (decision(p, "no-clamp").kind = "shortcut"), expect: /FAIL decision no-clamp\.kind: "shortcut" is not one of judgment, routine/ },
  { defect: "a routine call with a model check", mutate: (p) => (decision(p, "no-clamp").checks = [{ ...decision(p, "store-refunded").checks[0], id: "routine-check" }]), expect: /FAIL decision no-clamp is a routine call; drop its model check/ },
  { defect: "options on a routine call", mutate: (p) => (decision(p, "no-clamp").options = decision(p, "store-refunded").options), expect: /FAIL decision no-clamp is a routine call, which offers the reviewer no choice; move its options to a judgment call/ },
  { defect: "a decision with one option", mutate: (p) => decision(p, "store-refunded").options.splice(1), expect: /FAIL decision store-refunded offers 1 option; offer two or more, or none/ },
  { defect: "two recommended options", mutate: (p) => (decision(p, "store-refunded").options[1].recommended = true), expect: /FAIL decision store-refunded recommends column and sum; recommend one option at most/ },
  { defect: "two options with one id", mutate: (p) => (decision(p, "store-refunded").options[1].id = "column"), expect: /FAIL decision store-refunded options id "column" appears twice/ },
  { defect: "an option id no selector takes as it is", mutate: (p) => (decision(p, "store-refunded").options[1].id = "Sum all"), expect: /FAIL decision store-refunded option Sum all: an id is lowercase letters, digits and dashes/ },
  { defect: "an empty con", mutate: (p) => decision(p, "store-refunded").options[0].cons.push(" "), expect: /FAIL decision store-refunded option column lists an empty pro or con/ },
  { defect: "an option showing a missing file", mutate: (p) => (decision(p, "store-refunded").options[0].media.src = "missing.png"), expect: /FAIL decision store-refunded option column shows screens\/missing\.png, which does not exist/ },
  { defect: "an option showing an unknown specimen", mutate: (p) => (decision(p, "store-refunded").options[0].specimenId = "refund-table"), expect: /FAIL decision store-refunded option column\.specimenId points at specimen "refund-table", which does not exist/ },
  { defect: "symbol in an option summary", mutate: (p) => (decision(p, "store-refunded").options[1].summary = "Every refund sums refundedCents again."), expect: /FAIL decision store-refunded option sum summary names a code symbol \("refundedCents"\)/ },
  { defect: "an unknown option field", mutate: (p) => (decision(p, "store-refunded").options[0].tradeoffs = []), expect: /FAIL decision store-refunded option column\.tradeoffs is not a field here; use id, label, summary, recommended, pros, cons, media, specimenId/ },
  { defect: "an open question id no selector takes as it is", mutate: (p) => (p.core.openQuestions[0]!.id = "Lock wait"), expect: /FAIL open question Lock wait: an id is lowercase letters, digits and dashes/ },
  { defect: "decision with an empty alternative", mutate: (p) => (decision(p, "no-clamp").alternatives = [" "]), expect: /FAIL decision no-clamp lists an empty alternative/ },
  { defect: "alternatives alongside options", mutate: (p) => (decision(p, "store-refunded").alternatives = ["Sum the refunds."]), expect: /FAIL decision store-refunded .*drop alternatives/ },
  { defect: "recommendation alongside a recommended option", mutate: (p) => (decision(p, "store-refunded").recommendation = "Keep the column."), expect: /FAIL decision store-refunded .*drop recommendation/ },
  { defect: "symbol in a decision summary", mutate: (p) => (decision(p, "store-refunded").summary = "The order stores refundedCents."), expect: /FAIL decision store-refunded summary names a code symbol \("refundedCents"\)/ },
  {
    defect: "decision card over its 45 seconds",
    mutate: (p) => Object.assign(decision(p, "store-refunded"), { why: words(48), impact: words(45, "returns") }),
    expect: /FAIL decision store-refunded is 173 of 172 words \(45 s\); cut 1/,
  },
  {
    defect: "primer over its 45 seconds",
    mutate: (p) => p.primers.primers[0]!.scenario.steps.push(words(48), words(48, "orders")),
    expect: /FAIL primer remainder is 173 of 172 words \(45 s\); cut 1/,
  },
  { defect: "primer summary over its 10 seconds", mutate: (p) => (p.primers.primers[0]!.summary = words(39)), expect: /FAIL primer remainder summary is 39 of 38 words \(10 s\); cut 1/ },
  { defect: "option summary over its 10 seconds", mutate: (p) => (decision(p, "store-refunded").options[1].summary = words(39)), expect: /FAIL decision store-refunded option sum summary is 39 of 38 words \(10 s\); cut 1/ },
  { defect: "folded summary over its 10 seconds", mutate: (p) => (decision(p, "no-clamp").summary = words(39)), expect: /FAIL decision no-clamp summary is 39 of 38 words \(10 s\); cut 1/ },
  { defect: "a code span in a decision title, which shows as typed", mutate: (p) => (decision(p, "store-refunded").title = "Hold a `flock` while refunding"), expect: /FAIL decision store-refunded title names a code symbol \("`flock`"\); use plain words/ },
  { defect: "primer without why it matters", mutate: (p) => delete p.primers.primers[0]!.whyItMatters, expect: /FAIL primer remainder\.whyItMatters must be a string/ },
  { defect: "primer scenario with no steps", mutate: (p) => (p.primers.primers[0]!.scenario.steps = []), expect: /FAIL primer remainder: a scenario needs a setup and at least one step/ },

  /* Citations */
  { defect: "specimen nothing cites", mutate: (p) => p.specimens.specimens.push({ ...p.specimens.specimens[0]!, id: "refund-row-2" }), expect: /FAIL nothing cites specimen "refund-row-2"; delete it, or show it from the brief's example, the walkthrough, a primer, a decision or an open question/ },
  {
    defect: "no code hunk cited anywhere",
    mutate: (p) => {
      uncite(p)
      question(p, "lock-orders").proof = { kind: "doc-citation", url: "https://www.postgresql.org/docs/current/sql-altertable.html", quote: "ADD COLUMN", title: "ALTER TABLE" }
      delete section(p).blocks[4].nodeLinks
      delete p.databaseSchema.migrations[0]!.hunkId
    },
    expect: /FAIL nothing cites any of the 2 code hunks \(refundable-fn, migration-sql\); cite the one that shows a claim from the brief's example, the walkthrough, a primer, a decision or an open question, or delete them/,
  },
  {
    defect: "map nothing cites",
    mutate: (p) => {
      question(p, "remainder").see = [{ kind: "hunk", id: "refundable-fn" }, { kind: "screen", id: "s1" }]
      section(p).blocks.splice(5, 1)
    },
    expect: /FAIL nothing cites data\/architecture-diff\.json/,
  },
  { defect: "an index.tsx that exports no packet", mutate: (p) => (p.index = p.index!.replace("export const packet = definePacket(", "export default (")), expect: /FAIL index\.tsx must export `packet = definePacket\(\{ visuals, qaStates, kinds \}\)`, and lighttable loads data\/ itself; delete index\.tsx if the packet needs none of those/ },
  { defect: "a see ref of a removed kind", mutate: (p) => (question(p, "default-rewrite").see = [{ kind: "route", id: "refund-lab" }]), expect: /FAIL open question default-rewrite see\[0\]: "route" is not one of hunk, specimen, screen, receipt, view, projection, trace, primer, decision/ },

  /* The walkthrough */
  { defect: "em dash in the walkthrough", mutate: (p) => (section(p).lead = `A second refund ${EM_DASH} after the first.`), expect: /FAIL data\/walkthrough\.json:\d+ holds an em dash; use a plain dash/ },
  { defect: "a section kind, which sections no longer have", mutate: (p) => (section(p).kind = "first-principles"), expect: /FAIL walkthrough section remainder kind is not a field here; use id, title, lead, blocks, checks/ },
  {
    defect: "visual slot the entry does not register",
    mutate: (p) => (p.index = p.index!.replace('  visuals: [{ id: "refund-flow", component: () => null }],\n', "")),
    expect: /FAIL walkthrough section remainder blocks\[3\] shows visual "refund-flow", which index\.tsx does not register; export packet = definePacket\(\{ visuals: \[\{ id: "refund-flow", component \}\] \}\) from index\.tsx/,
  },
  {
    defect: "registered visual nothing shows",
    mutate: (p) => (p.index = p.index!.replace('{ id: "refund-flow", component: () => null }', '{ id: "refund-flow", component: () => null }, { id: "refund-chart", component: () => null }')),
    expect: /FAIL nothing shows visual "refund-chart"; delete it, or place it in the walkthrough with a visual block/,
  },
  { defect: "visual without a caption", mutate: (p) => (section(p).blocks[3].caption = ""), expect: /FAIL walkthrough section remainder blocks\[3\] needs a caption/ },
  { defect: "table row short a cell", mutate: (p) => section(p).blocks[2].rows.push(["Refund form"]), expect: /FAIL walkthrough section remainder blocks\[2\]\.rows\[1\] needs one text cell per column \(3\)/ },
  { defect: "inline citation of a missing hunk", mutate: (p) => (section(p).blocks[0].text += " See [the code](hunk:refund-fn#12)."), expect: /FAIL walkthrough section remainder blocks\[0\]\.text points at hunk "refund-fn", which does not exist/ },
  {
    defect: "inline citation that is not a ref",
    mutate: (p) => (section(p).blocks[0].text += " See [the commit](commit:abc123)."),
    expect: /FAIL walkthrough section remainder blocks\[0\]\.text cites "commit:abc123", which is not a ref/,
  },
  {
    defect: "diagram pele cannot draw",
    mutate: (p) => (section(p).blocks[4].source = "flowchart LR\n  R[Refund] -->"),
    expect: /FAIL walkthrough section remainder blocks\[4\]\.source: pele cannot draw it \(syntax\): line 2, column \d+: "R\[Refund\] -->"; Expecting /,
  },
  {
    defect: "diagram link on a node it does not draw",
    mutate: (p) => (section(p).blocks[4].nodeLinks = { X: "hunk:migration-sql" }),
    expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeLinks names node "X", which the diagram does not draw; it draws R, O, T/,
  },
  {
    defect: "diagram link that is not a ref",
    mutate: (p) => (section(p).blocks[4].nodeLinks = { T: "migration-sql" }),
    expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeLinks\.T is "migration-sql", which is not a ref; write hunk:<id>\[#<line>\], receipt:<id>/,
  },
  { defect: "a system map focus on a node the map lacks", mutate: (p) => (section(p).blocks[5].focus = ["payments"]), expect: /FAIL walkthrough section remainder blocks\[5\] focuses node "payments", which the system map does not have/ },
  { defect: "a schema block with no schema", mutate: (p) => delete (p as Partial<Packet>).databaseSchema, expect: /FAIL walkthrough section remainder blocks\[6\] points at the database view, which this packet does not have/, failures: 2 },
  { defect: "a journey block on a missing journey", mutate: (p) => section(p).blocks.push({ kind: "journey", journeyId: "j9" }), expect: /FAIL walkthrough section remainder blocks\[7\] draws journey "j9", which journey-graph\.json does not have/ },
  { defect: "a media block on a missing file", mutate: (p) => section(p).blocks.push({ kind: "media", src: "missing.webm", alt: "A recording of a refund" }), expect: /FAIL walkthrough section remainder blocks\[7\] shows screens\/missing\.webm, which does not exist/ },
  { defect: "a media block naming a screen and a file", mutate: (p) => section(p).blocks.push({ kind: "media", screenId: "s1", src: "s1.png", alt: "The order page" }), expect: /FAIL walkthrough section remainder blocks\[7\] needs exactly one of screenId and src/ },
  { defect: "model check without a reveal", mutate: (p) => (check(p).reveal = " "), expect: /FAIL walkthrough section remainder check second-refund has no reveal/ },
  { defect: "model check without a prompt", mutate: (p) => delete check(p).prompt, expect: /FAIL walkthrough section remainder check second-refund has no prompt/ },
  { defect: "model check with two right answers", mutate: (p) => (check(p).choices[0].correct = true), expect: /FAIL walkthrough section remainder check second-refund marks 2 choices correct; mark exactly one/ },
  { defect: "model check with one choice", mutate: (p) => check(p).choices.shift(), expect: /FAIL walkthrough section remainder check second-refund offers 1 choice; offer two or more, or none/ },
  {
    defect: "model check evidence that does not exist",
    mutate: (p) => (check(p).evidence = [{ kind: "receipt", id: "tests-base" }]),
    expect: /FAIL walkthrough section remainder check second-refund evidence\[0\] points at receipt "tests-base", which does not exist/,
  },
  {
    defect: "model check id used twice",
    mutate: (p) => (decision(p, "store-refunded").checks[0].id = check(p).id),
    expect: /FAIL decision store-refunded check second-refund: id "second-refund" is also a check in walkthrough section remainder/,
  },
  { defect: "boilerplate in the walkthrough", mutate: (p) => (section(p).blocks[1].text = "Let's dive into the refund flow."), expect: /FAIL walkthrough section remainder blocks\[1\]\.text is boilerplate \("Let's dive"\); say the specific thing/ },
  { defect: "process tally in the walkthrough", mutate: (p) => (section(p).lead = "Both refund tests pass, 2/2 tests green."), expect: /FAIL walkthrough section remainder lead holds a process tally \("2\/2 tests"\)/ },
  { defect: "paragraph over its 15 seconds", mutate: (p) => (section(p).blocks[0].text = words(58)), expect: /FAIL walkthrough section remainder blocks\[0\]\.text is 58 of 57 words \(15 s\); cut 1/ },
  { defect: "a primer paragraph over its 15 seconds", mutate: (p) => (p.primers.primers[0]!.explanation = words(58)), expect: /FAIL primer remainder explanation is 58 of 57 words \(15 s\); cut 1/ },
  {
    defect: "section over its 90 seconds",
    mutate: (p) => p.walkthrough.sections.push({ id: "more", title: "Four words of title", blocks: Array.from({ length: 6 }, (_, i) => ({ kind: "prose", text: words(57, `case${i}`) })) }),
    expect: /FAIL walkthrough section more is 346 of 345 words \(90 s\); cut 1/,
  },
  { defect: "model check reveal over its 15 seconds", mutate: (p) => (check(p).reveal = words(58)), expect: /FAIL walkthrough section remainder check second-refund reveal is 58 of 57 words \(15 s\); cut 1/ },
  { defect: "section lead over its 10 seconds", mutate: (p) => (section(p).lead = words(39)), expect: /FAIL walkthrough section remainder lead is 39 of 38 words \(10 s\); cut 1/ },
  /* Diff hunks: both sides, their headers and the lines a note or citation names */
  { defect: "a note on a line the diff does not show", mutate: (p) => (withDiff(p).annotations[0].line = 999), expect: /FAIL hunk refunded-field: note on line 999: line 999 is not in the diff$/m },
  {
    defect: "a citation of a line the hunk does not show",
    mutate: (p) => {
      withDiff(p)
      decision(p, "store-refunded").evidence.push({ kind: "hunk", id: "refunded-field", line: 999 })
    },
    expect: /FAIL decision store-refunded evidence\[2\] cites line 999 of hunk refunded-field: line 999 is not in the diff$/m,
  },
  {
    defect: "a diff header that puts its lines somewhere else",
    mutate: (p) => (withDiff(p).diff = FIELD_DIFF.replace("+2,5", "+90,5")),
    expect: /FAIL hunk refunded-field: its anchor names lines 2-6, but the diff shows new lines 90-94$/m,
    // The note on line 4 then names a line the diff no longer shows.
    failures: 2,
  },
  {
    defect: "@@ counts that do not match the lines under them",
    mutate: (p) => (withDiff(p).diff = FIELD_DIFF.replace("-2,4 +2,5", "-2,5 +2,6")),
    expect: /FAIL hunk refunded-field: the diff's last section ends 1 old and 1 new line short of its @@ counts$/m,
  },
  {
    defect: "removed text the base does not have",
    targetRepo: true,
    mutate: (p) => (withDiff(p).diff = FIELD_DIFF.replace("   totalCents: number", "-  totalCents: numbr\n+  totalCents: number")),
    expect: () => new RegExp(`FAIL hunk refunded-field: the diff's old side differs from ${base}:src/orders\\.ts at line 3: git has "  totalCents: number", the hunk has "  totalCents: numbr"$`, "m"),
  },
  {
    defect: "an edit git does not make, built from real lines",
    targetRepo: true,
    mutate: (p) => (withDiff(p).diff = FIELD_DIFF.replace("   totalCents: number", "-  totalCents: number\n+  totalCents: number")),
    expect: /FAIL hunk refunded-field: old line 3 is not a line git's diff removes$/m,
  },
  {
    defect: "a slice of added lines whose empty old side is off by one",
    targetRepo: true,
    mutate: (p) => {
      const { code, ...hunk } = p.core.hunks[0]!
      p.core.hunks[0] = { ...hunk, diff: `@@ -9,0 +11,3 @@\n${String(code).split("\n").map((line) => `+${line}`).join("\n")}\n` }
    },
    expect: /FAIL hunk refundable-fn: the edit at new line 11 follows old line 9, but git's follows old line 8$/m,
  },

  /* Codepath blocks, linked line notes and node-to-hunk maps */
  {
    defect: "a highlighted blank diff line replaced with one space",
    targetRepo: true,
    mutate: (p) => {
      const hunk = withDiff(p, FIELD_DIFF + " ")
      Object.assign(withCodepath(p).steps[0]!, { hunkId: hunk.id, lineRange: { start: 4, end: 6 } })
    },
    expect: /FAIL hunk refunded-field: the diff's old side differs from .* at line 5: git has "", the hunk has " "$/m,
  },
  {
    defect: "a codepath range one line past the blank line ending a diff",
    mutate: (p) => {
      const hunk = withDiff(p)
      Object.assign(withCodepath(p).steps[0]!, { hunkId: hunk.id, lineRange: { start: 4, end: 7 } })
    },
    expect: /FAIL walkthrough section remainder blocks\[\d+\] step order shows lines of hunk refunded-field: new line 7 is not in the diff$/m,
  },
  { defect: "a codepath step on lines its hunk does not show", mutate: (p) => (withCodepath(p).steps[0]!.lineRange = { start: 40, end: 40 }), expect: /FAIL walkthrough section remainder blocks\[\d+\] step order shows lines of hunk refundable-fn: line 40 is outside the excerpt's 11-13$/m },
  { defect: "two codepath steps with one id", mutate: (p) => (withCodepath(p).steps[1]!.id = "order"), expect: /FAIL walkthrough section remainder blocks\[\d+\] has two steps "order"$/m },
  { defect: "a codepath payload on a scenario its specimen lacks", mutate: (p) => (withCodepath(p).steps[1]!.scenarioId = "three-refunds"), expect: /FAIL walkthrough section remainder blocks\[\d+\] step row shows scenario "three-refunds", which specimen refund-row does not have$/m },
  { defect: "a codepath payload citing a run that does not exist", mutate: (p) => (withCodepath(p).steps[1]!.receiptId = "tests-base"), expect: /FAIL walkthrough section remainder blocks\[\d+\] step row points at receipt "tests-base", which does not exist$/m },
  { defect: "a codepath payload with no run", mutate: (p) => delete withCodepath(p).steps[1]!.receiptId, expect: /FAIL walkthrough section remainder blocks\[\d+\]\.steps\[1\]\.receiptId must be a string$/m },
  { defect: "a time on a payload step", mutate: (p) => (withCodepath(p).steps[1]!.atMs = 0), expect: /FAIL walkthrough section remainder blocks\[\d+\]\.steps\[1\]\.atMs is not a field here; use /m },
  { defect: "a codepath line written as a string", mutate: (p) => (withCodepath(p).steps[0]!.lineRange = { start: "12", end: 12 }), expect: /FAIL walkthrough section remainder blocks\[\d+\]\.steps\[0\]\.lineRange\.start must be a safe integer >= 1$/m },
  { defect: "a time on a still screen", mutate: (p) => (withCodepath(p).steps[0]!.atMs = 0), expect: /FAIL walkthrough section remainder blocks\[\d+\] step order marks 0 ms on screen s1, which is a still image$/m },
  {
    defect: "a codepath screen with no digest",
    mutate: (p) => {
      withCodepath(p)
      delete p.journeys.screens[0].assetSha256
    },
    expect: /FAIL walkthrough section remainder blocks\[\d+\] step order shows screen s1; give each of its files a sha256, so verify can match what the reader sees$/m,
  },
  {
    defect: "a codepath that jumps between screens no transition joins",
    mutate: (p) => {
      withRecording(p, [undefined])
      p.journeys.transitions.pop()
    },
    expect: /FAIL walkthrough section remainder blocks\[\d+\] step rec-0 goes from screen s1 to rec, but no transition of the journey leads there$/m,
  },
  { defect: "a recording whose first marker is not at 0 ms", mutate: (p) => withRecording(p, [100, 900]), expect: /FAIL walkthrough section remainder blocks\[\d+\]: the first timed step of recording rec starts at 100 ms; start it at 0$/m },
  { defect: "a recording whose markers go back in time", mutate: (p) => withRecording(p, [0, 900, 900]), expect: /FAIL walkthrough section remainder blocks\[\d+\]: the times on recording rec must increase from step to step$/m },
  { defect: "a recording with timed and untimed steps", mutate: (p) => withRecording(p, [0, undefined]), expect: /FAIL walkthrough section remainder blocks\[\d+\] shows recording rec with and without a time; mark a time on each of its steps, or on none$/m },
  { defect: "a codepath label holding a citation", mutate: (p) => (withCodepath(p).steps[0]!.label = "The page shows [what is left](trace:why-store)"), expect: /FAIL walkthrough section remainder blocks\[\d+\] step order needs a plain label$/m },
  { defect: "a multi-line note that runs backwards", mutate: (p) => (note(p).endLine = 11), expect: /FAIL hunk refundable-fn: note on line 12: lines 12-11 run backwards$/m },
  { defect: "an excerpt note naming a side", mutate: (p) => (note(p).side = "old"), expect: /FAIL hunk refundable-fn: note on line 12: an excerpt shows one revision, so its lines name no side$/m },
  { defect: "a note side that is not old or new", mutate: (p) => (note(p).side = "both"), expect: /FAIL hunks\[0\]\.annotations\[0\]\.side: "both" is not one of old, new$/m },
  { defect: "a note linking a trace that does not exist", mutate: (p) => (note(p).traceId = "why-not"), expect: /FAIL hunk refundable-fn: note on line 12 links trace "why-not", which does not exist$/m },
  { defect: "a note linking a decision that does not exist", mutate: (p) => (note(p).decisionId = "keep-a-sum"), expect: /FAIL hunk refundable-fn: note on line 12 links decision "keep-a-sum", which does not exist$/m },
  {
    defect: "a note linking a trace whose quote appears twice",
    mutate: (p) => {
      note(p).traceId = "why-store"
      setTrace(p, `${TRACE}agent: again, ${TRACE_QUOTE}\n`)
    },
    expect: /FAIL hunk refundable-fn: note on line 12 links trace why-store, whose excerpt is in its file 2 times; quote a longer slice that appears once$/m,
  },
  {
    defect: "a linked note holding a citation",
    mutate: (p) => Object.assign(note(p), { traceId: "why-store", text: "Subtracts what was refunded, as [the notes](trace:why-store) say." }),
    expect: /FAIL hunk refundable-fn: note on line 12 links evidence, so it reads as plain words: no code span, citation or markup$/m,
  },
  { defect: "a linked note that hedges", mutate: (p) => Object.assign(note(p), { traceId: "why-store", text: "Subtracts what was refunded, which might go below zero." }), expect: /FAIL hunk refundable-fn note on line 12 hedges \("might"\)/m },
  { defect: "a diagram node mapped to an excerpt", mutate: (p) => (section(p).blocks[4].nodeHunks = { R: ["refundable-fn"] }), expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeHunks\.R maps hunk refundable-fn, an excerpt; a node opens what changed, so map a diff hunk$/m },
  {
    defect: "a diagram node in both nodeLinks and nodeHunks",
    mutate: (p) => {
      withDiff(p)
      section(p).blocks[4].nodeHunks = { T: ["refunded-field"] }
    },
    expect: /FAIL walkthrough section remainder blocks\[4\] names node "T" in both nodeLinks and nodeHunks; a node opens one thing$/m,
  },
  {
    defect: "a diagram node mapped to a node it does not draw",
    mutate: (p) => {
      withDiff(p)
      section(p).blocks[4].nodeHunks = { X: ["refunded-field"] }
    },
    expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeHunks\.X names node "X", which the diagram does not draw; it draws R, O, T$/m,
  },
  { defect: "a diagram node that maps no hunks", mutate: (p) => (section(p).blocks[4].nodeHunks = { O: [] }), expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeHunks\.O maps no hunks; map the diff hunks the node opens, or leave the node out$/m },
  {
    defect: "a diagram node naming one hunk twice",
    mutate: (p) => {
      withDiff(p)
      section(p).blocks[4].nodeHunks = { O: ["refunded-field", "refunded-field"] }
    },
    expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeHunks\.O names hunk refunded-field twice$/m,
  },
  {
    defect: "a node whose hunks show one edit twice",
    mutate: (p) => {
      const hunk = withDiff(p)
      p.core.hunks.push({ ...hunk, id: "refunded-again", annotations: [] })
      section(p).blocks[4].nodeHunks = { O: ["refunded-field", "refunded-again"] }
    },
    expect: /FAIL walkthrough section remainder blocks\[4\]\.nodeHunks\.O: hunks refunded-field and refunded-again both show the edit at src\/orders\.ts new line 4$/m,
  },
  {
    defect: "an unchanged system node that opens changes",
    mutate: (p) => {
      withDiff(p)
      Object.assign(p.architecture.nodes[0], { status: "unchanged", hunkIds: ["refunded-field"] })
    },
    expect: /FAIL architecture node orders is unchanged, so it has no changes to open; drop its hunkIds$/m,
  },
  { defect: "a system node opening a hunk that does not exist", mutate: (p) => (p.architecture.nodes[0].hunkIds = ["refunded-fields"]), expect: /FAIL architecture node orders hunkIds points at "refunded-fields", which does not exist$/m },

  /* Flows and the system map's text */
  { defect: "a flow id that is no slug", mutate: (p) => (section(p).blocks[5].flow = withFlow(p).id = "One Refund"), expect: /FAIL architecture flow One Refund: an id is lowercase letters, digits and dashes$/m },
  { defect: "two flows with one id", mutate: (p) => void (p.architecture.flows = [withFlow(p), withFlow(p)]), expect: /FAIL architecture\.flows .*one-refund/ },
  { defect: "a flow of one step", mutate: (p) => withFlow(p).steps.splice(1), expect: /FAIL architecture flow one-refund has 1 step; a flow walks at least two$/m },
  { defect: "a flow title that holds a citation", mutate: (p) => (withFlow(p).title = "One [refund](hunk:refundable-fn)"), expect: /FAIL architecture flow one-refund needs a plain title$/m },
  { defect: "a flow step over a node the map lacks", mutate: (p) => (withFlow(p).steps[2]!.nodeId = "ledger"), expect: /FAIL architecture flow one-refund step 3 nodeId "ledger" is no node of the system map$/m },
  { defect: "a flow step from a node the map lacks", mutate: (p) => (withFlow(p).steps[1]!.fromNodeId = "ledger"), expect: /FAIL architecture flow one-refund step 2 fromNodeId "ledger" is no node of the system map$/m },
  {
    defect: "a flow step from a node no earlier step reached",
    mutate: (p) => withFlow(p).steps.shift(),
    expect: /FAIL architecture flow one-refund step 1 comes from orders, which no earlier step reaches; add a step for it first, or drop fromNodeId$/m,
  },
  {
    defect: "a flow step against the direction of its edge",
    mutate: (p) => (withFlow(p).steps[2]!.fromNodeId = "db"),
    expect: /FAIL architecture flow one-refund step 3 comes from db, but no edge runs db -> orders; orders depends on db, the other way\. Name a real edge, or drop fromNodeId$/m,
  },
  {
    defect: "a flow over an added node and a removed one",
    mutate: (p) => {
      p.architecture.nodes.push({ id: "queue", label: "Queue", layer: "app", status: "added" }, { id: "cron", label: "Cron", layer: "app", status: "removed" })
      withFlow(p).steps.push({ nodeId: "queue", label: "The new queue takes it." }, { nodeId: "cron", label: "The old job wakes up." })
    },
    expect: /FAIL architecture flow one-refund needs node queue, which the change adds, and node cron, which it removes, so neither Before nor After holds the whole walk; split it into a flow for each$/m,
  },
  {
    defect: "a flow along an added edge and a removed one",
    mutate: (p) => {
      p.architecture.nodes.push({ id: "queue", label: "Queue", layer: "app", status: "modified" })
      p.architecture.edges[0].status = "added"
      p.architecture.edges.push({ id: "e2", source: "orders", target: "queue", label: "push", status: "removed" })
      withFlow(p).steps.push({ nodeId: "queue", fromNodeId: "orders", label: "The old queue takes it." })
    },
    expect: /FAIL architecture flow one-refund needs edge orders -> db, which the change adds, and edge orders -> queue, which it removes, so neither/,
  },
  { defect: "a system-map block opening a flow that does not exist", mutate: (p) => void (withFlow(p), (section(p).blocks[5].flow = "two-refunds")), expect: /FAIL walkthrough section remainder blocks\[5\] opens flow "two-refunds", which architecture\.flows does not have; it has one-refund$/m },
  { defect: "a flow step that hedges", mutate: (p) => (withFlow(p).steps[1]!.label = "The new total might be stored."), expect: /FAIL architecture flow one-refund step 2 label hedges \("might"\)/ },
  { defect: "a flow step's data citing a dead ref", mutate: (p) => (withFlow(p).steps[1]!.data = "[the row](hunk:gone)"), expect: /FAIL architecture flow one-refund step 2 data points at hunk "gone", which does not exist$/m },
  { defect: "an explainer citing what is no ref", mutate: (p) => (p.architecture.nodes[0].owns = "The order row, as [the docs](https://acme.example) say."), expect: /FAIL architecture node orders owns cites "https:\/\/acme\.example", which is not a ref; write / },
  { defect: "an invariant that hedges", mutate: (p) => (p.architecture.nodes[0].invariants = ["The total is probably right."]), expect: /FAIL architecture node orders invariants\[0\] hedges \("probably"\)/ },
  { defect: "an empty key type", mutate: (p) => (p.architecture.nodes[0].keyTypes = [""]), expect: /FAIL architecture node orders has an empty owns, invariant or key type$/m },
  { defect: "an edge's reason that is boilerplate", mutate: (p) => (p.architecture.edges[0].why = "The two work seamlessly together."), expect: /FAIL architecture edge e1 why is boilerplate \("seamlessly"\)/ },
  { defect: "an em dash in an edge's data", mutate: (p) => (p.architecture.edges[0].dataFlow = `The order ${EM_DASH} and its total`), expect: /FAIL data\/architecture-diff\.json:\d+ holds an em dash; use a plain dash/ },
  { defect: "a retired boundary note on a node", mutate: (p) => (p.architecture.nodes[0].dataCrossing = "The order id"), expect: /FAIL architecture\.nodes\[0\]\.dataCrossing is not a field here; use / },
  {
    defect: "a node id no feedback anchor can hold",
    mutate: (p) => {
      p.architecture.nodes[1].id = p.architecture.edges[0].target = "Orders DB"
    },
    expect: /FAIL architecture node Orders DB: an id is lowercase letters, digits and dashes$/m,
  },

  /* Against git */
  {
    defect: "witness quote not at its anchor",
    targetRepo: true,
    mutate: (p) => (question(p, "remainder").proof.quote = "order.totalCents - order.refunds"),
    expect: () => new RegExp(`FAIL open question remainder: quote is not at ${head}:src/orders\\.ts:12-12`),
  },
  {
    defect: "migration in the diff without the schema in the reading flow",
    targetRepo: true,
    mutate: (p) => {
      delete question(p, "lock-orders").see
      section(p).blocks.pop()
    },
    expect: /FAIL the diff changes db\/migrations\/0001_refunds\.sql, so data\/database-schema\.json must exist and the reading flow must show it; add a walkthrough schema block, or cite view:database/,
    failures: 2,
  },
]

test("the clean packet passes verify on structure alone, and verify prints the reading budget it spent", () => {
  const result = verify(cleanPacket(), { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /verify acme-shop-pr9: PASS/)
  assert.doesNotMatch(result.stdout, /^FAIL/m)
  assert.match(result.stdout, /^PASS the app loads data\/ as lighttable dev, build and qa will$/m)
  assert.match(result.stdout, /^PASS 1 receipt matching its log, 1 trace excerpt matching its file$/m)
  assert.match(result.stdout, /^PASS brief, 1 primer, 1 judgment call, 1 routine call and 5 open questions, every ref resolving$/m)
  assert.match(result.stdout, /^PASS page 2\.2 of 7\.0 min \(506 of 1610 words\): brief 59 \+ example 7 \+ unchecked 9 \+ primers 77 \+ how it works 122 \+ decisions 103 \+ open questions 129, off-path \d+ words$/m)
  assert.match(result.stdout, /^PASS walkthrough: 1 section, 1 inline visual, 1 diagram, 2 inline maps, 1 model check$/m)
  assert.match(result.stdout, /^PASS structural diff: data\/structural\.json classifies the pinned range, 2 files$/m)
  assert.match(result.stdout, /^PASS 5 specimens, screens, visuals and maps shown by the brief or the reading flow; 5 of 5 evidence items cited, all 5 browsable in the evidence drawer$/m)
})

test("a codepath, linked line notes and node-to-hunk maps pass verify offline and against git", () => {
  const packet = cleanPacket()
  withDiff(packet)
  withRecording(packet, [0, 400])
  Object.assign(note(packet), { endLine: 13, traceId: "why-store", receiptId: "tests-head", decisionId: "store-refunded" })
  section(packet).blocks[4].nodeHunks = { O: ["refunded-field"] }
  packet.architecture.nodes[0].hunkIds = ["refunded-field"]
  for (const targetRepo of [false, true]) {
    const result = verify(packet, { targetRepo })
    assert.equal(result.code, 0, result.output)
  }
})

test("a flow a map opens passes verify with its explainers, and only its first step's words count on the page", () => {
  const packet = cleanPacket()
  withFlow(packet)
  Object.assign(packet.architecture.nodes[0], { owns: "What is left to refund, as [the code](hunk:refundable-fn) counts it.", invariants: ["A refund never exceeds the remainder."], keyTypes: ["refundable"] })
  packet.architecture.edges[0].dataFlow = "The order row and its running total"
  const opened = verify(packet, { targetRepo: false })
  assert.equal(opened.code, 0, opened.output)
  // Five words of title, seven of summary, five in the first step and five in its data, over the clean packet's 122.
  assert.match(opened.stdout, /^PASS page .*how it works 144 /m)
  delete section(packet).blocks[5].flow
  const closed = verify(packet, { targetRepo: false })
  assert.equal(closed.code, 0, closed.output)
  assert.match(closed.stdout, /^PASS page .*how it works 122 /m)
})

test("a line note's trace counts as read only on a hunk the reader reaches", () => {
  // The trace's citations in the prose and the decision go; a note on a cited hunk then carries it.
  const uncite = (p: Packet) => {
    section(p).blocks[0].text = section(p).blocks[0].text.replace(", as [the notes](trace:why-store) and", ", as")
    decision(p, "store-refunded").evidence = [{ kind: "hunk", id: "refundable-fn" }]
  }
  const reached = cleanPacket()
  uncite(reached)
  note(reached).traceId = "why-store"
  const ok = verify(reached, { targetRepo: false })
  assert.equal(ok.code, 0, ok.output)

  // On a hunk nothing cites, the same note vouches for nothing. The hunk stays browsable in the evidence drawer, but
  // the trace is the only one of its kind, so nothing in the reading flow rests on any trace.
  const orphan = cleanPacket()
  uncite(orphan)
  orphan.core.hunks.push({ id: "orphan", title: "An orphan", anchor: `${head}:src/orders.ts:7-9`, code: "export function orderTotal(order: Order): number {\n  return order.totalCents\n}", annotations: [{ line: 8, kind: "note", text: "Kept for the order page.", traceId: "why-store" }] })
  const result = verify(orphan, { targetRepo: false })
  assert.equal(result.code, 1, result.output)
  assert.doesNotMatch(result.stdout, /nothing cites hunk/)
  assert.match(result.stdout, /^FAIL nothing cites trace "why-store"/m)
  assert.match(result.stdout, /verify acme-shop-pr9: 1 failure$/m)
})

test("a full CI SHA matches an abbreviated packet head", () => {
  const packet = cleanPacket()
  packet.structural.head = packet.core.meta.head = head.slice(0, 12)
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
})

test("an empty base does not match an unrelated receipt SHA", () => {
  const packet = cleanPacket()
  packet.structural.base = packet.core.meta.base = ""
  packet.receipts.receipts[0]!.sha = base
  const result = verify(packet, { targetRepo: false })
  assert.match(result.stdout, /FAIL receipt tests-head ran at .*which is neither meta.base nor meta.head/)
})

test("the clean packet passes verify against its git repo, which it leaves untouched", () => {
  const status = git(["status", "--short"])
  const result = verify(cleanPacket(), { targetRepo: true })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, new RegExp(`PASS pinned diff ${base.slice(0, 9)}\\.\\.${head.slice(0, 9)} recounted`))
  assert.match(result.stdout, /PASS 4 unique anchors resolved across 2 blobs, 2 hunks verbatim/)
  assert.match(result.stdout, /PASS 2 static-witness quotes found verbatim at their anchors/)
  assert.match(result.stdout, /PASS stored data: a diff that changes migrations or a schema shows the database view/)
  assert.match(result.stdout, /PASS target repo HEAD and git status --short unchanged/)
  assert.equal(git(["rev-parse", "HEAD"]), head)
  assert.equal(git(["status", "--short"]), status)
})

test("each single-defect mutant fails verify with one failure that names its defect", async () => {
  let ran = 0
  const misses: string[] = []
  await inParallel(MUTANTS, async (mutant) => {
    const packet = cleanPacket()
    mutant.mutate(packet)
    const reviews = writePacket(packet)
    const result = await runAsync(process.execPath, verifyArgs(reviews, mutant.targetRepo ?? false))
    rmSync(reviews, { recursive: true, force: true })
    const expected = typeof mutant.expect === "function" ? mutant.expect(packet) : mutant.expect
    const failures = mutant.failures ?? 1
    const named = result.code === 1 && expected.test(result.stdout)
    const counted = new RegExp(`verify acme-shop-pr9: ${failures} failures?$`, "m").test(result.stdout)
    if (!named || !counted) misses.push(`${mutant.defect}: ${named ? `expected exactly ${failures}` : "the failure does not name the defect"}\n${result.output}`)
    ran++
  })
  assert.deepEqual(misses, [])
  assert.equal(ran, MUTANTS.length)
  assert.equal(ran, 201)
})

for (const [shape, text] of [
  ["one line", TRACE_QUOTE.padEnd(300 * 1024, "x")],
  ["short lines", TRACE_QUOTE.padEnd(99, "x") + "\n" + ("x".repeat(99) + "\n").repeat(3071)],
] as const) {
  test(`verify rejects a 300 KB trace on ${shape} without stalling in the privacy scan`, () => {
    const packet = cleanPacket()
    setTrace(packet, text)
    const start = performance.now()
    const result = verify(packet, { targetRepo: false })
    const elapsed = performance.now() - start
    assert.equal(result.code, 1, result.output)
    assert.match(result.stdout, /^FAIL trace why-store: traces\/why-store\.txt is 300 KB, over the 256 KB a trace excerpt may take; keep only the lines around the excerpt$/m)
    assert.match(result.stdout, /^verify acme-shop-pr9: 1 failure$/m)
    // The geometric midpoint between the measured 240 ms short-line run and 102 s single-line stall.
    assert.ok(elapsed < 5_000, `privacy scan stalled on ${shape} of a 300 KB trace (${elapsed} ms)`)
  })
}

test("a packet with no index.tsx, primers, decisions or traces is its data alone", () => {
  const alone = cleanPacket()
  alone.index = null
  section(alone).blocks.splice(3, 1)
  const loaded = verify(alone, { targetRepo: false })
  assert.equal(loaded.code, 0, loaded.output)
  assert.match(loaded.stdout, /^PASS 11 data files \(.*\), loaded with no index\.tsx$/m)

  const lean = cleanPacket() as Partial<Packet> & Packet
  lean.index = null
  lean.trace = null
  section(lean).blocks.splice(3, 1)
  section(lean).blocks[0].text = "Each order now keeps `refundedCents`, so [the second refund](specimen:refund-row) sees only what is left."
  section(lean).blocks[5].caption = "The new table."
  for (const key of ["primers", "decisions", "traces"] as const) delete lean[key]
  const result = verify(lean, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS brief, 0 primers, 0 judgment calls, 0 routine calls and 5 open questions, every ref resolving$/m)
})

test("a hunk that only a diagram node links counts as cited", () => {
  const packet = cleanPacket()
  uncite(packet)
  section(packet).blocks[4].nodeLinks.R = "hunk:refundable-fn#12"
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /; 5 of 5 evidence items cited, all 5 browsable in the evidence drawer$/m)
})

test("a hunk the prose does not cite stays in the evidence drawer, and verify counts it as browsable but not cited", () => {
  const packet = cleanPacket()
  uncite(packet)
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.doesNotMatch(result.stdout, /nothing cites/)
  assert.match(result.stdout, /^PASS 5 specimens, screens, visuals and maps shown by the brief or the reading flow; 4 of 5 evidence items cited, all 5 browsable in the evidence drawer$/m)
})

test("a story example passes verify: its words count on the page, its evidence counts as cited, and its code spans are allowed", () => {
  const packet = cleanPacket()
  story(packet)
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  // Title 5, setup 13, before 18 and after 22, with the code span counted as one word.
  assert.match(result.stdout, /^PASS page .*brief 59 \+ example 58 \+ unchecked 9/m)
  assert.match(result.stdout, /; 5 of 5 evidence items cited, all 5 browsable in the evidence drawer$/m)
})

test("the page counts authored labels around data, excluding raw values and later codepath steps", () => {
  const packet = cleanPacket()
  story(packet).evidence[0].label = "Real example"
  packet.primers.primers[0]!.example = { kind: "json", label: "After the refund", value: { raw: words(100) } }
  const codepath = withCodepath(packet)
  codepath.steps[1]!.label = packet.core.brief.after
  const result = verify(packet, { targetRepo: false })
  // The codepath adds eight words of title and seven from its first step.
  assert.match(result.stdout, /^PASS page .*example 60 .*primers 80 .*how it works 137 /m)
  assert.equal(result.code, 0, result.output)
})

test("walkthrough sections share the 1610-word page budget even when each section fits", () => {
  const packet = cleanPacket()
  // The packet starts at 506. Each additional section adds a title and five distinct paragraphs, 276 words.
  for (let i = 0; i < 4; i++) {
    const blocks = Array.from({ length: 5 }, (_, j) => ({ kind: "prose", text: words(55, `case${i}-step${j}`) }))
    packet.walkthrough.sections.push({ id: `more-${i}`, title: "More", blocks })
  }
  const exact = verify(packet, { targetRepo: false })
  assert.equal(exact.code, 0, exact.output)
  packet.walkthrough.sections.at(-1)!.title += " detail"
  const over = verify(packet, { targetRepo: false })
  assert.match(over.stdout, /^FAIL page 7\.0 of 7\.0 min \(1611 of 1610 words\): brief 59 \+ example 7 \+ unchecked 9 \+ primers 77 \+ how it works 1227 \+ decisions 103 \+ open questions 129/m)
  assert.match(over.stdout, /cut 1.*largest.*how it works 1227/)
  assert.match(over.stdout, /verify acme-shop-pr9: 1 failure$/m)
  assert.equal(over.code, 1)
})

test("verify tells the author to cut without moving text into the walkthrough or splitting sections", () => {
  const packet = cleanPacket()
  decision(packet, "store-refunded").why = words(350)
  decision(packet, "no-clamp").checks = [{ ...check(packet), id: "routine-check" }]
  section(packet).blocks.push({ kind: "prose", text: words(930, "orders") })
  const result = verify(packet, { targetRepo: false })
  assert.doesNotMatch(result.stdout, /\bmove .*walkthrough|split it/i)
  assert.match(result.stdout, /FAIL decision store-refunded is .*; cut /)
  assert.match(result.stdout, /FAIL walkthrough section remainder blocks\[7\]\.text is .*; cut /)
  assert.match(result.stdout, /FAIL walkthrough section remainder is .*; cut /)
})

test("eight normalized words repeated across sections fail, seven pass and folded text stays out", () => {
  const packet = cleanPacket()
  section(packet).lead = "Each [refund](hunk:refundable-fn) waits, `in storage` until the previous one finishes."
  decision(packet, "no-clamp").summary = "Each refund waits until the previous one finishes."
  const block = { kind: "prose", text: "Each refund waits until the previous one completes." }
  packet.walkthrough.sections.push({ id: "timing", title: "Timing", blocks: [block] })
  const seven = verify(packet, { targetRepo: false })
  assert.equal(seven.code, 0, seven.output)
  block.text = "Now EACH refund waits  until the previous one finishes!"
  const eight = verify(packet, { targetRepo: false })
  assert.match(eight.stdout, /FAIL walkthrough section timing blocks\[0\]\.text repeats "each refund waits until the previous one finishes" from walkthrough section remainder lead; say it once/)
  assert.match(eight.stdout, /verify acme-shop-pr9: 1 failure$/m)
})

test("parallel choice labels are exempt only within the same model check", () => {
  const packet = cleanPacket()
  const run = "A second refund reads the balance of the order"
  check(packet).choices[0].label = run + " before the lock."
  check(packet).choices[1].label = run + " after the lock."
  const same = verify(packet, { targetRepo: false })
  assert.equal(same.code, 0, same.output)
  decision(packet, "store-refunded").checks[0].choices[0].label = run
  const other = verify(packet, { targetRepo: false })
  assert.match(other.stdout, /FAIL decision store-refunded check third-refund choice all label repeats .* from walkthrough section remainder check second-refund choice all label; say it once/)
  assert.match(other.stdout, /verify acme-shop-pr9: 1 failure$/m)
})

test("a recommendation can stand alone when no option is recommended", () => {
  const packet = cleanPacket()
  const call = decision(packet, "store-refunded")
  call.options[0].recommended = false
  call.recommendation = "Keep the column."
  call.alternatives = []
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
})

test("teaching prose may name a real term in a code span, and the brief takes acronyms and product names as words", () => {
  const packet = cleanPacket()
  packet.core.brief.touches = "The shop keeps orders in SQLite, signs customers in with OAuth through Gmail, and answers a missing order with HTTP 404 in JSON."
  decision(packet, "store-refunded").summary = "Each order keeps a running total of what was refunded, as `refundedCents` in `orders.refunded_cents`."
  decision(packet, "store-refunded").options[1].summary = "Every refund adds up the refunds table again, as `users.watch` does with `--dry-run`."
  packet.primers.primers[0]!.summary = "Gmail gives every mailbox state a bookmark number (`historyId`), and a refund reads the remainder the same way."
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS plain prose: no hedge, code symbol, filler, boilerplate, internal code or process tally; /m)

  // Outside a code span the same symbols still fail, each naming the field.
  decision(packet, "store-refunded").summary = "Each order keeps orders.refunded_cents."
  packet.primers.primers[0]!.summary = "The service reads internal/triage/push.go to find the remainder."
  const unquoted = verify(packet, { targetRepo: false })
  assert.match(unquoted.stdout, /^FAIL decision store-refunded summary names a code symbol \("refunded_cents"\)/m)
  assert.match(unquoted.stdout, /^FAIL primer remainder summary names a code symbol \("push\.go"\)/m)
  assert.match(unquoted.stdout, /verify acme-shop-pr9: 2 failures$/m)
})

test("a section's pace counts what the reader sees: folded model check answers stay out", () => {
  const packet = cleanPacket()
  section(packet).checks = [0, 1, 2].map((i) => ({
    id: `check-${i}`,
    kind: "predict",
    prompt: "What does a second refund see?",
    choices: [
      { id: "all", label: "The total", feedback: words(57) },
      { id: "rest", label: "The remainder", correct: true, feedback: words(57) },
    ],
    reveal: words(57),
  }))
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS walkthrough: 1 section, 1 inline visual, 1 diagram, 2 inline maps, 3 model checks$/m)
})

test("a URL's userinfo is no email, and run logs and probe snapshots keep the addresses their fixtures use", () => {
  const packet = cleanPacket()
  packet.core.subsystems[0]!.summary = "Orders post to https://u:p@api.example.com and https://svc:hunter2@api.acme-mail.io in tests."
  setLog(packet, `${TEST_LOG}sent receipt to ${REAL_LOOKING_EMAIL}\n`)
  const probe = `const customer = "${REAL_LOOKING_EMAIL}"\n`
  packet.receipts.receipts[0]!.probeFiles = ["receipts/probes/tests-head-check.mjs"]
  packet.receipts.receipts[0]!.probeSha256 = [createHash("sha256").update(probe).digest("hex")]
  packet.files["receipts/probes/tests-head-check.mjs"] = probe
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS privacy scan of \d+ text files: no em dash, credential or real email$/m)
})

test("a verbatim hunk keeps the target repo's em dash, and verify passes it", () => {
  const packet = cleanPacket()
  assert.ok(String(packet.core.hunks[0]!.code).includes(EM_DASH))
  for (const targetRepo of [false, true]) {
    const result = verify(packet, { targetRepo })
    assert.equal(result.code, 0, result.output)
    assert.doesNotMatch(result.stdout, /em dash; use a plain dash/)
  }
})

test("a verbatim hunk whose range ends on a blank line matches git, with or without a final newline", () => {
  for (const ending of ["\n", "\n\n"]) {
    const packet = cleanPacket()
    question(packet, "remainder").see.push({ kind: "hunk", id: "order-total" })
    packet.core.hunks.push({
      id: "order-total",
      title: "The order total",
      anchor: `${head}:src/orders.ts:7-10`,
      code: `export function orderTotal(order: Order): number {\n  return order.totalCents\n}${ending}`,
      annotations: [],
    })
    const result = verify(packet, { targetRepo: true })
    assert.equal(result.code, 0, `ending ${JSON.stringify(ending)}\n${result.output}`)
    assert.match(result.stdout, /PASS 5 unique anchors resolved across 2 blobs, 3 hunks verbatim/)
  }
})

test("a diff hunk that ends in a newline matches git's new side", () => {
  const packet = cleanPacket()
  const { code, ...hunk } = packet.core.hunks[0]!
  const diff = `@@ -8,0 +11,3 @@\n${String(code).split("\n").map((line) => `+${line}`).join("\n")}\n`
  packet.core.hunks[0] = { ...hunk, diff }
  const result = verify(packet, { targetRepo: true })
  assert.equal(result.code, 0, result.output)
  // The diff's old side reads the base's copy of the file as well.
  assert.match(result.stdout, /PASS 4 unique anchors resolved across 3 blobs, 2 hunks verbatim/)
})

test("diff hunks with context, a note, or two sections pass verify offline and against git", () => {
  const field = cleanPacket()
  withDiff(field)
  const twoSections = cleanPacket()
  const lines = String(twoSections.core.hunks[0]!.code).split("\n")
  withDiff(twoSections, `@@ -3,0 +4 @@ export interface Order {\n+  refundedCents: number\n@@ -8,0 +10,4 @@ export function orderTotal(order: Order): number {\n+\n${lines.map((line) => `+${line}`).join("\n")}`, `${head}:src/orders.ts:4-13`)
  for (const packet of [field, twoSections]) {
    for (const targetRepo of [false, true]) {
      const result = verify(packet, { targetRepo })
      assert.equal(result.code, 0, result.output)
      if (targetRepo) assert.match(result.stdout, /PASS 5 unique anchors resolved across 3 blobs, 3 hunks verbatim/)
    }
  }
})

test("each target repo failure counts against its own check line", () => {
  const hunk = cleanPacket()
  hunk.core.hunks[0]!.code = String(hunk.core.hunks[0]!.code).replace("refundedCents", "refundedCent")
  const hunkRun = verify(hunk, { targetRepo: true })
  assert.match(hunkRun.stdout, /^PASS pinned diff /m, hunkRun.output)
  assert.match(hunkRun.stdout, /^FAIL 4 unique anchors resolved across 2 blobs, 1 hunk verbatim \(1 problem, listed below\)$/m, hunkRun.output)
  assert.match(hunkRun.stdout, /^PASS target repo HEAD and git status --short unchanged/m, hunkRun.output)

  const counts = cleanPacket()
  counts.core.meta.additions = 12
  counts.core.subsystems[1]!.additions = 7
  const countsRun = verify(counts, { targetRepo: true })
  assert.match(countsRun.stdout, /^FAIL pinned diff .* \(1 problem, listed below\)$/m, countsRun.output)
  assert.match(countsRun.stdout, /^PASS 4 unique anchors resolved across 2 blobs, 2 hunks verbatim$/m, countsRun.output)
})

const STRUCTURAL_LINE = "structural diff: data/structural.json classifies the pinned range, 2 files"
const SCHEMA_LINE = "schema, ids and cross references: 2 subsystems, 2 hunks, 2 architecture nodes, 1 specimen, 1 screen (1 media file)"
const CORE_FAILURES = [0, 1].map((i) => `subsystems[${i}] needs a label and a one-sentence summary`)
const otherRange = () => `data/structural.json classifies ${base.slice(0, 9)}..${base.slice(0, 9)}, but meta pins ${base.slice(0, 9)}..${head.slice(0, 9)}; rerun lighttable classify --write`
const blankSummaries = (p: Packet) => p.core.subsystems.forEach((subsystem: { summary: string }) => (subsystem.summary = ""))
const classifyOtherRange = (p: Packet) => (p.structural.head = base)
const dropStructural = (p: Packet) => delete (p as Partial<Packet>).structural

for (const { state, mutate, lines, failures } of [
  { state: "clean", mutate: [], lines: [`PASS ${STRUCTURAL_LINE}`, `PASS ${SCHEMA_LINE}`], failures: () => [] },
  { state: "core errors", mutate: [blankSummaries], lines: [`PASS ${STRUCTURAL_LINE}`, `FAIL ${SCHEMA_LINE} (2 problems, listed below)`], failures: () => CORE_FAILURES },
  { state: "structural errors", mutate: [classifyOtherRange], lines: [`FAIL ${STRUCTURAL_LINE} (1 problem, listed below)`, `PASS ${SCHEMA_LINE}`], failures: () => [otherRange()] },
  { state: "core and structural errors", mutate: [blankSummaries, classifyOtherRange], lines: [`FAIL ${STRUCTURAL_LINE} (1 problem, listed below)`, `FAIL ${SCHEMA_LINE} (2 problems, listed below)`], failures: () => [otherRange(), ...CORE_FAILURES] },
  { state: "no structural.json", mutate: [dropStructural], lines: [`PASS ${SCHEMA_LINE}`], failures: () => [] },
  { state: "core errors and no structural.json", mutate: [dropStructural, blankSummaries], lines: [`FAIL ${SCHEMA_LINE} (2 problems, listed below)`], failures: () => CORE_FAILURES },
]) {
  test(`each structure failure counts against its own check line: ${state}`, () => {
    const packet = cleanPacket()
    for (const step of mutate) step(packet)
    const result = verify(packet, { targetRepo: false })
    const stdout = result.stdout.split("\n")
    assert.deepEqual(
      stdout.filter((line) => /^(PASS|FAIL) (structural diff|schema, ids and cross references): /.test(line)),
      lines,
      result.output,
    )
    const expected = failures()
    assert.deepEqual(
      stdout.filter((line) => line.startsWith("FAIL ") && !line.endsWith(", listed below)")),
      expected.map((message) => `FAIL ${message}`),
      result.output,
    )
    const summary = expected.length === 0 ? "PASS" : expected.length === 1 ? "1 failure" : `${expected.length} failures`
    assert.ok(stdout.includes(`verify acme-shop-pr9: ${summary}`), result.output)
    assert.equal(result.code, expected.length ? 1 : 0, result.output)
  })
}

test("a guess that passed as a review fails verify, naming each defect", () => {
  // A judgment resting on a guess, a question that reports nothing, and eighty open questions that overflow the page.
  const packet = cleanPacket()
  packet.core.brief.judgment = "Decide whether it might run out of memory."
  for (let i = 0; i < 80; i++) {
    packet.core.openQuestions.push({
      id: `filler-${i}`,
      title: "Nothing to report",
      summary: Array(10).fill("Nothing to report here").join(" "),
      proof: { kind: "ci-check", name: "build", url: "https://ci.acme.example/runs/9", conclusion: "success", headSha: head },
    })
  }
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 1, result.output)
  for (const expected of [
    /^FAIL brief\.judgment hedges \("might"\)/m,
    /^FAIL open question filler-0 title reports nothing \("Nothing to report"\); delete the question$/m,
    /^FAIL open question filler-39 summary reports nothing/m,
    /^FAIL page .* of 7\.0 min \(\d+ of 1610 words\): brief \d+ \+ example \d+ \+ unchecked \d+ \+ primers \d+ \+ how it works \d+ \+ decisions \d+ \+ open questions \d+/m,
    /cut \d+.*largest.*open questions \d+/,
  ]) {
    assert.match(result.stdout, expected)
  }
})

test("packet loader and CLI reject the same malformed fields and verify collects both paths", () => {
  const packet = cleanPacket()
  packet.architecture.nodes[0]!.layer = 4 as unknown as string
  packet.journeys.screens[0]!.pins = null as unknown as never[]
  const { index: _index, log: _log, trace: _trace, files: _files, ...parts } = packet
  const data = JSON.parse(JSON.stringify(parts))
  assert.throws(() => fromDataPack(data), /architecture\.nodes\[0\]\.layer must be a string/)
  const result = verify(packet, { targetRepo: false })
  assert.equal(result.code, 1)
  assert.match(result.stdout, /architecture\.nodes\[0\]\.layer must be a string/)
  assert.match(result.stdout, /journeys\.screens\[0\]\.pins must be an array/)
  assert.match(result.stdout, /verify acme-shop-pr9: 2 failures/)
  delete data.architecture
  assert.throws(() => fromDataPack(data), /journeys\.screens\[0\]\.pins must be an array/)
})

test("against a tiny pinned repo, a diff hunk passes only with git's own rows on both sides, renames and deletions included", async () => {
  const { diffAgainstGit, diffFiles, git: readGit } = await import("../../src/git.ts")
  const lines = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)
  const text = (rows: string[]) => rows.join("\n") + "\n"
  const pinned = tempDir("verify-pairs")
  const at = (args: string[]) => {
    const result = run("git", ["-C", pinned, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" } })
    assert.equal(result.code, 0, result.output)
    return result.stdout.trim()
  }
  at(["init", "-q", "-b", "main"])
  write(pinned, "keep.ts", text(lines("k", 10)))
  write(pinned, "gone.ts", text(lines("g", 3)))
  write(pinned, "same.ts", text(lines("s", 2)))
  write(pinned, "old/name.ts", text(lines("n", 20)))
  at(["add", "."])
  at(["commit", "-q", "-m", "base"])
  const from = at(["rev-parse", "HEAD"])
  // keep.ts: k5 becomes K5 and K5b, and k8 goes. gone.ts goes. old/name.ts moves with one line changed. added.ts is new.
  write(pinned, "keep.ts", text(["k1", "k2", "k3", "k4", "K5", "K5b", "k6", "k7", "k9", "k10"]))
  rmSync(path.join(pinned, "gone.ts"))
  rmSync(path.join(pinned, "old"), { recursive: true })
  write(pinned, "new/name.ts", text(lines("n", 20).map((line) => (line === "n10" ? "N10" : line))))
  write(pinned, "added.ts", text(lines("x", 6)))
  at(["add", "-A"])
  at(["commit", "-q", "-m", "head"])
  const to = at(["rev-parse", "HEAD"])
  const files = diffFiles(pinned, from, to)!
  assert.deepEqual(files.map((file) => [file.status.slice(0, 1), file.oldPath, file.path]), [
    ["A", null, "added.ts"],
    ["D", "gone.ts", "gone.ts"],
    ["M", "keep.ts", "keep.ts"],
    ["R", "old/name.ts", "new/name.ts"],
  ])
  const blob = (sha: string, file: string) => readGit(pinned, ["show", `${sha}:${file}`])?.replace(/\n$/, "").split("\n") ?? null
  const check = (anchor: string, diff: string) => diffAgainstGit(pinned, { base: from, head: to }, { anchor, diff }, files, blob)
  const cases: [string, string, string | null][] = [
    [`${to}:keep.ts:4-7`, "@@ -4,3 +4,4 @@\n k4\n-k5\n+K5\n+K5b\n k6", null],
    [`${from}:keep.ts:8-8`, "@@ -8 +8,0 @@\n-k8", null],
    [`${from}:gone.ts:1-3`, "@@ -1,3 +0,0 @@\n-g1\n-g2\n-g3", null],
    [`${to}:new/name.ts:9-11`, "@@ -9,3 +9,3 @@\n n9\n-n10\n+N10\n n11", null],
    [`${to}:added.ts:3-4`, "@@ -0,0 +3,2 @@\n+x3\n+x4", null],
    [`${to}:added.ts:3-4`, "@@ -1,0 +3,2 @@\n+x3\n+x4", "the edit at new line 3 follows old line 1, but git's follows old line 0"],
    [`${to}:keep.ts:5-6`, "@@ -4,0 +5,2 @@\n+K5\n+K5b", "the edit at new line 5 shows 0 of the 1 lines git's diff removes there"],
    [`${to}:keep.ts:5-5`, "@@ -5 +5 @@\n-k5\n+K5", "the edit at old line 5 shows 1 of the 2 lines git's diff adds there"],
    [`${to}:keep.ts:7-8`, "@@ -6,2 +7,2 @@\n k6\n-k7\n+k7", "old line 7 is not a line git's diff removes"],
    [`${to}:new/name.ts:10-10`, "@@ -10 +10 @@\n-n9\n+N10", `the diff's old side differs from ${from}:old/name.ts at line 10: git has "n10", the hunk has "n9"`],
    [`${to}:same.ts:1-1`, "@@ -1 +1 @@\n-s1\n+s1", "same.ts does not change between meta.base and meta.head"],
    [`${from}:gone.ts:1-1`, "@@ -1,3 +1 @@\n-g1\n-g2\n-g3\n+g1", "gone.ts is deleted at meta.head, so its diff has no new lines"],
  ]
  assert.deepEqual(cases.map(([anchor, diff]) => check(anchor, diff)), cases.map(([, , expected]) => expected))
})

function dependencies(source: string, target: string) {
  const packet = cleanPacket()
  packet.architecture.nodes[0].files = [`src/${source}.ts`]
  packet.architecture.nodes[1].files = [`src/${target}.ts`]
  return packet
}

test("dependency verification rejects a fabricated reverse edge at the pinned head", () => {
  const packet = dependencies("orders", "summary")
  const result = verify(packet, { targetRepo: true })
  assert.match(result.output, /FAIL architecture edge e1.*no import/)
  assert.equal(result.code, 1)
  assert.equal(verify(packet, { targetRepo: false }).code, 0)
})

test("dependency verification reports the source line for a real import", () => {
  const packet = dependencies("summary", "orders")
  const result = verify(packet, { targetRepo: true })
  assert.match(result.output, /e1.*src\/summary.ts:1/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification flags an unprovable computed import at its source", () => {
  const result = verify(dependencies("loader", "summary"), { targetRepo: true })
  assert.match(result.output, /UNVERIFIED.*e1.*dynamic boundary.*src\/loader.ts:1/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification checks declared blast radius and exact hops even without bound edges", () => {
  const packet = cleanPacket()
  packet.architecture.blastRadius = [{ file: "src/summary.ts", hop: 2 }]
  const result = verify(packet, { targetRepo: true })
  assert.match(result.output, /FAIL blast radius.*src\/summary.ts.*hop 2.*hop 1/)
})

test("dependency verification checks a named import against an explicit base from the current repo", () => {
  const packet = dependencies("summary", "orders")
  packet.architecture.edges[0].symbols = ["madeUp"]
  const result = lighttable(["verify", "--dir", writePacket(packet), "--base", "HEAD~1"], { cwd: repo })
  assert.match(result.output, /FAIL architecture edge e1.*no import of madeUp/)
  assert.equal(result.code, 1)
})

test("dependency verification refuses a removed edge still present at head", () => {
  const packet = dependencies("summary", "orders")
  packet.architecture.edges[0].status = "removed"
  const result = verify(packet, { targetRepo: true })
  assert.match(result.output, /FAIL architecture edge e1.*still exists at head/)
})

test("dependency verification skips snapshots for unbound edges even without a usable temp directory", () => {
  const result = lighttable(["verify", "--dir", writePacket(cleanPacket())], {
    cwd: repo,
    env: { ...process.env, TMPDIR: path.join(repo, "src/orders.ts") },
  })
  assert.equal(result.code, 0, result.output)
  assert.match(result.output, /UNVERIFIED architecture edge e1.*bind both nodes/)
  assert.doesNotMatch(result.output, /dependency map:/)
})

test("dependency verification treats a file path in a node's label as context without explicit files", () => {
  const packet = cleanPacket()
  for (const name of ["orders", "summary"]) packet.architecture.nodes.push({ id: `${name}-file`, label: `src/${name}.ts`, layer: "app", status: "unchanged" })
  packet.architecture.edges.push({ id: "fake", source: "orders-file", target: "summary-file", label: "Imports", status: "unchanged" })
  const result = lighttable(["verify", "--dir", writePacket(packet)], { cwd: repo })
  assert.match(result.output, /UNVERIFIED architecture edge fake/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification refuses an added edge already present at base", () => {
  const packet = dependencies("summary", "orders")
  packet.architecture.edges[0].status = "added"
  const result = verify(packet, { targetRepo: true })
  assert.match(result.output, /FAIL architecture edge e1.*already exists at base/)
})

function at(dir: string, ...args: string[]) {
  const result = run("git", ["-C", dir, "-c", "user.name=Acme Bot", "-c", "user.email=bot@acme.example", ...args])
  assert.equal(result.code, 0, result.output)
  return result.stdout.trim()
}

/** Pin the fixture's dependency claims to a second repo without asking for the unrelated hunk gates. */
function checkImports(files: Record<string, string>, packet: Packet, edit?: (dir: string) => void) {
  const cwd = writeRepo(files)
  const from = at(cwd, "rev-parse", "HEAD")
  edit?.(cwd)
  at(cwd, "add", "-A")
  at(cwd, "commit", "-q", "--allow-empty", "-m", "head")
  const to = at(cwd, "rev-parse", "HEAD")
  const pinned = JSON.parse(JSON.stringify(packet).replaceAll(base, from).replaceAll(head, to))
  return lighttable(["verify", "--dir", writePacket(pinned)], { cwd })
}

test("dependency verification leaves a legacy HTTP edge between folder IDs unverified", () => {
  const packet = cleanPacket()
  for (const id of ["web", "api"]) packet.architecture.nodes.push({ id, label: id, layer: "app", status: "unchanged" })
  packet.architecture.edges.push({ id: "get", source: "web", target: "api", label: "GET /api/orders", status: "unchanged" })
  const result = checkImports({ "web/app.ts": 'fetch("/api/orders")', "api/orders.ts": "export const orders = []" }, packet)
  assert.match(result.output, /UNVERIFIED architecture edge get/)
  assert.equal(result.code, 0, result.output)
})

for (const [source, symbol, verdict] of [
  ['const {a} = await import("./leaf")', "a", "UNVERIFIED"],
  ['const {a} = require("./leaf")', "a", "UNVERIFIED"],
  ['export * from "./leaf"', "a", "UNVERIFIED"],
  ['import createApp from "./leaf"', "createApp", "PASS"],
  ['import {store} from "./leaf"', "store.list", "PASS"],
] as const) {
  test("dependency verification accepts " + source, () => {
    const packet = dependencies("app", "leaf")
    packet.architecture.edges[0].symbols = [symbol]
    const result = checkImports({ "src/app.ts": source, "src/leaf.ts": "export default 0; export const a = 1, store = { list() {} }" }, packet)
    assert.match(result.output, new RegExp(verdict + " architecture edge e1"))
    assert.equal(result.code, 0, result.output)
  })
}

test("dependency verification and map use both fetched commits of a shallow detached checkout", () => {
  const cwd = tempDir("shallow")
  at(cwd, "clone", "--no-local", "--depth=1", repo, ".")
  at(cwd, "checkout", "--detach", head)
  at(cwd, "fetch", "--depth=1", "origin", base + ":refs/remotes/origin/base")
  const result = lighttable(["verify", "--dir", writePacket(dependencies("summary", "orders"))], { cwd })
  const map = lighttable(["map", "--base", "origin/base", "--head", "HEAD", "--json"], { cwd })
  assert.deepEqual([result.code, map.code], [0, 0], result.output + map.stderr)
  assert.match(result.stdout, /PASS architecture edge e1/)
  assert.equal(JSON.parse(map.stdout).diff.base, base)
  assert.equal(at(cwd, "status", "--short"), "")
})

test("dependency verification accepts a renamed source and a CSS sibling", () => {
  const packet = dependencies("feature", "leaf")
  packet.architecture.nodes[0].files.push("src/feature-a.ts", "src/comp.css")
  const result = checkImports({ "src/feature.ts": 'import "./leaf"', "src/leaf.ts": "export {}", "src/comp.css": "" }, packet,
    (dir) => at(dir, "mv", "src/feature.ts", "src/feature-a.ts"))
  assert.match(result.output, /PASS architecture edge e1.*feature-a.ts:1/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification confirms same-file impact and leaves a filtered path unverified", () => {
  const packet = dependencies("priceUser", "price")
  packet.architecture.blastRadius = [{ file: "src/priceUser.ts", hop: 1 }, { file: "src/transitive.ts", hop: 2 }]
  const code = "export const rate = 1, price = () => rate, other = 0"
  const result = checkImports({
    "src/price.ts": code, "src/priceUser.ts": 'import {price} from "./price"',
    "src/sibling.ts": 'import {other} from "./price"', "src/transitive.ts": 'import "./sibling"',
  }, packet, (dir) => write(dir, "src/price.ts", code.replace("1", "2")))
  assert.match(result.output, /UNVERIFIED blast radius src\/transitive.ts/)
  assert.doesNotMatch(result.output, /UNVERIFIED blast radius src\/priceUser.ts/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification skips a missing packet head even with an explicit base", () => {
  const cwd = writeRepo({ "src/orders.ts": "export {}", "src/summary.ts": "export {}" })
  const result = lighttable(["verify", "--dir", writePacket(dependencies("summary", "orders")), "--base", "HEAD"], { cwd })
  assert.match(result.output, /UNVERIFIED dependency map.*head.*unavailable/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification explains a missing base", () => {
  const result = verify(dependencies("orders", "summary"), { targetRepo: false })
  assert.match(result.output, /UNVERIFIED dependency map.*base.*unavailable/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification limits boundary details to the packet", () => {
  const result = verify(dependencies("summary", "orders"), { targetRepo: true })
  assert.doesNotMatch(result.output, /loader.ts|import\(name\)/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification uses singular dependent and test counts", () => {
  const result = checkImports({
    "src/app.ts": 'import "./leaf"', "src/leaf.ts": "export const a = 1", "test/app.test.ts": 'import "../src/app"',
  }, dependencies("app", "leaf"), (dir) => write(dir, "src/leaf.ts", "export const a = 2"))
  assert.match(result.output, /dependency map: 1 dependent, 1 affected test\n/)
  assert.equal(result.code, 0, result.output)
})

test("dependency verification reports an invalid explicit base as a usage error", () => {
  const result = lighttable(["verify", "--dir", writePacket(dependencies("summary", "orders")), "--base", "missing-revision"], { cwd: repo })
  assert.equal(result.code, 2, result.output)
  assert.match(result.stderr, /missing-revision.*\nRun lighttable verify --help/)
})

const WORKER = 'export const start = () =>\n  new Worker(new URL("./fit.worker.ts", import.meta.url), { type: "module" })\n'

test("dependency verification accepts an edge a module Worker backs, at head and in the base", () => {
  const files = { "src/app.ts": WORKER, "src/fit.worker.ts": "postMessage(1)\n" }
  const kept = checkImports(files, dependencies("app", "fit.worker"))
  assert.match(kept.output, /PASS architecture edge e1.* at src\/app.ts:2/)
  assert.equal(kept.code, 0, kept.output)

  const added = dependencies("app", "fit.worker")
  added.architecture.edges[0].status = "added"
  const started = checkImports({ ...files, "src/app.ts": "export {}\n" }, added, (dir) => write(dir, "src/app.ts", WORKER))
  assert.match(started.output, /PASS architecture edge e1.* at src\/app.ts:2/)
  assert.equal(started.code, 0, started.output)

  const removed = dependencies("app", "fit.worker")
  removed.architecture.edges[0].status = "removed"
  const stopped = checkImports(files, removed, (dir) => write(dir, "src/app.ts", "export {}\n"))
  assert.match(stopped.output, /PASS architecture edge e1.* at src\/app.ts:2/)
  assert.equal(stopped.code, 0, stopped.output)
})

test("dependency verification rejects the reverse of a Worker edge, and leaves a computed Worker unverified", () => {
  const reverse = checkImports({ "src/app.ts": WORKER, "src/fit.worker.ts": "postMessage(1)\n" }, dependencies("fit.worker", "app"))
  assert.match(reverse.output, /FAIL architecture edge e1.*no import in head/)
  assert.equal(reverse.code, 1)
  const computed = checkImports({ "src/app.ts": "new Worker(address)\n", "src/fit.worker.ts": "postMessage(1)\n" }, dependencies("app", "fit.worker"))
  assert.match(computed.output, /UNVERIFIED architecture edge e1.*dynamic boundary at src\/app.ts:1 \(new Worker\(address\)\)/)
  assert.equal(computed.code, 0, computed.output)
})

for (const [source, verdict] of [
  ['new window.Worker(new URL("./fit.worker.ts", import.meta.url))', "PASS"],
  ['import { Worker as NodeWorker } from "node:worker_threads"; new NodeWorker(new URL("./fit.worker.ts", import.meta.url))', "PASS"],
  ['const { Worker } = await import("node:worker_threads"); new Worker(new URL("./fit.worker.ts", import.meta.url))', "PASS"],
  ['import Worker from "web-worker"; new Worker(new URL("./fit.worker.ts", import.meta.url))', "UNVERIFIED"],
  ['class Pool extends Worker { constructor() { super(new URL("./fit.worker.ts", import.meta.url)) } }', "PASS"],
  ['const Ctor = globalThis.Worker ?? null; new Ctor(new URL("./fit.worker.ts", import.meta.url))', "UNVERIFIED"],
  ['import Worker from "web-worker"; const url = new URL("./fit.worker.ts", import.meta.url); new Worker(url)', "UNVERIFIED"],
  ['import { Pool } from "piscina"; new Pool({ filename: new URL("./fit.worker.ts", import.meta.url).href })', "UNVERIFIED"],
  ['import { Ctor } from "ctor"; new Ctor(new URL("./fit.worker.ts", import.meta.url))', "UNVERIFIED"],
] as const) {
  test("dependency verification never fails the true edge of " + source, () => {
    const result = checkImports({ "src/app.ts": source, "src/fit.worker.ts": "postMessage(1)\n" }, dependencies("app", "fit.worker"))
    assert.match(result.output, new RegExp(verdict + " architecture edge e1"))
    assert.equal(result.code, 0, result.output)
  })
}

for (const source of [
  'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(new URL("./app.db", import.meta.url))',
  'import { Schema } from "acme"; new Schema(new URL("./schema.graphql", import.meta.url))',
  'new Headers({ location: new URL("/login", import.meta.url).href })',
  "new Headers({ location: new URL(path, import.meta.url).href })",
]) {
  test("dependency verification still fails a fabricated edge beside " + source, () => {
    const result = checkImports({ "src/app.ts": source, "src/fit.worker.ts": "postMessage(1)\n" }, dependencies("app", "fit.worker"))
    assert.match(result.output, /FAIL architecture edge e1.*no import in head/)
    assert.doesNotMatch(result.output, /dynamic boundary/i)
    assert.equal(result.code, 1, result.output)
  })
}
