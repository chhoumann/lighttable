import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { changeCounts, changeRows, fieldDiff, parseComparison, referencedIds, stripComparison, type ComparisonDocument } from "../../src/projections/comparison.ts"
import { parseEnforce } from "../../src/projections/enforce.ts"
import { FOLD_LEAVES_OVER, mapApiComparisonToTable, mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd } from "../../src/projections/mappers.ts"
import { ROOT } from "../helpers.ts"

/*
  The Projections importer against documents the real `projections` CLI
  wrote (test/fixtures/make-projections.ts): acme/ledger PR #42's schema,
  a small TypeScript package's public API under the api-compatibility
  comparator, and a services map where one gateway gains twelve routes.
*/

const FIXTURES = path.join(ROOT, "test/fixtures/projections")
const text = (name: string) => readFileSync(path.join(FIXTURES, name), "utf8")
const load = (name: string): ComparisonDocument => parseComparison(JSON.parse(text(name)))
const strip = (doc: ComparisonDocument) => stripComparison(doc, { bytes: 0, sha256: "0".repeat(64) })
const ids = (doc: ComparisonDocument, side: "before" | "after") => new Set([...doc[side].extraction.entities, ...doc[side].extraction.relationships].map((item) => item.id))

test("the parser refuses a single-revision extraction, an unknown format and an untested version, each saying what to do", () => {
  const ledger = JSON.parse(text("ledger-schema.comparison.json"))
  assert.throws(() => parseComparison(ledger.after), /single-revision projections\.extraction, not a comparison\. Compare two revisions first: projections compare <base>\.\.<head>/)
  assert.throws(() => parseComparison({ ...ledger, version: 1 }), /projections\.comparison version 1 is not supported; lighttable reads version 0/)
  assert.throws(() => parseComparison({ ...ledger, format: "projections.verification" }), /Unknown format "projections\.verification"/)
  assert.throws(() => parseComparison({ ...ledger, after: { ...ledger.after, version: 1 } }), /after is projections\.extraction version 1; lighttable reads projections\.extraction version 0/)
  const badStatus = structuredClone(ledger)
  badStatus.comparison.changes[0].status = "renamed"
  assert.throws(() => parseComparison(badStatus), /comparison\.changes\[0\] \(.+\) has status "renamed"/)
  assert.throws(() => parseComparison([]), /expected a JSON object/)
})

test("stripping keeps every changed item and its context, and drops everything else", () => {
  const whole = load("ledger-schema.comparison.json")
  const stripped = strip(whole)
  const keep = referencedIds(whole)
  for (const side of ["before", "after"] as const) {
    const kept = ids(stripped, side)
    assert.deepEqual([...kept].sort(), [...ids(whole, side)].filter((id) => keep[side].has(id)).sort(), `${side}: kept exactly the referenced items`)
    for (const change of whole.comparison.changes) for (const id of [...change[side], ...(change.context?.[side] ?? [])]) assert.ok(kept.has(id), `${side} keeps ${id}`)
  }
  // Tables no change touches, and their columns, are gone; a changed table's container context stays.
  assert.ok(ids(whole, "after").has("table:outbox_events"))
  assert.ok(!ids(stripped, "after").has("table:outbox_events"))
  assert.ok(!ids(stripped, "after").has("column:accounts/code"))
  assert.ok(ids(stripped, "after").has("table:entry_lines"), "the modified foreign key's table is its context")
  assert.equal(stripped.after.extraction.entities.length, 33)
  assert.equal(whole.after.extraction.entities.length, 99)
  assert.deepEqual(stripped.comparison, whole.comparison, "steps, changes and metadata stay whole")
  // What a kept table points at and lost is counted, by relationship and target kind.
  assert.deepEqual(stripped.lighttable!.hidden.after["table:journal_entries"], { "contains:constraint": 5, "contains:column": 4 })
})

test("a modified item's field diff names each field that moved, before and after", () => {
  const doc = load("ledger-schema.comparison.json")
  const id = "constraint:entry_lines/fk_entry_lines_entry"
  const before = doc.before.extraction.entities.find((item) => item.id === id)!
  const after = doc.after.extraction.entities.find((item) => item.id === id)!
  assert.deepEqual(fieldDiff(before.data, after.data), [{ path: "onDelete", before: "CASCADE", after: "RESTRICT" }])
  assert.deepEqual(fieldDiff({ a: { b: 1, c: [1, 2] } }, { a: { b: 1, c: [2, 1] }, d: true }), [
    { path: "a.c", before: [1, 2], after: [2, 1] },
    { path: "d", before: undefined, after: true },
  ])
  const row = changeRows(doc).find((item) => item.id === id)!
  assert.equal(row.status, "modified")
  assert.deepEqual(row.fields, [{ path: "onDelete", before: "CASCADE", after: "RESTRICT" }])
})

test("change counts cover entities and relationships, with the comparator's breaking count when it writes one", () => {
  assert.deepEqual(changeCounts(load("ledger-schema.comparison.json")), { added: 72, removed: 4, modified: 1 })
  assert.deepEqual(changeCounts(load("pricing-api.comparison.json")), { added: 55, removed: 3, modified: 1, breaking: 3 })
})

test("database/v0 maps to the ERD: changed tables with their statuses, kept columns, and the foreign key whose delete rule changed", () => {
  const erd = mapDatabaseComparisonToErd(strip(load("ledger-schema.comparison.json")))
  const table = (name: string) => erd.tables.find((item) => item.name === name)!
  assert.deepEqual(
    erd.tables.map((item) => [item.name, item.status]).sort(),
    [
      ["api_clients", "unchanged"],
      ["entry_lines", "modified"],
      ["journal_entries", "modified"],
      ["journal_reversals", "added"],
    ],
  )
  const entries = table("journal_entries")
  assert.deepEqual(
    entries.columns.filter((column) => column.status !== "unchanged").map((column) => [column.name, column.status]),
    [
      ["status", "removed"],
      ["lifecycle_state", "added"],
      ["reversed_by_entry_id", "added"],
    ],
  )
  assert.match(entries.summary, /4 unchanged columns and 5 unchanged constraints not shown/)
  assert.deepEqual(entries.indexes, [{ name: "idx_journal_entries_lifecycle_posted", columns: ["lifecycle_state", "posted_at"], status: "added" }])
  const cascade = erd.relations.find((relation) => relation.fromTable === table("entry_lines").id)!
  assert.deepEqual(
    { to: cascade.toTable, from: cascade.fromColumn, status: cascade.status, before: cascade.onDeleteBefore, after: cascade.onDeleteAfter, name: cascade.constraintName },
    { to: entries.id, from: "entry_id", status: "modified", before: "CASCADE", after: "RESTRICT", name: "fk_entry_lines_entry" },
  )
  // entry_lines kept no column entity, so its key column is listed, unchanged, without a type.
  assert.deepEqual(table("entry_lines").columns.map((column) => [column.name, column.type, column.status, column.isForeignKey]), [["entry_id", "unknown", "unchanged", true]])
  assert.equal(table("journal_reversals").columns.filter((column) => column.status === "added").length, 10)
  assert.deepEqual(erd.migrations, [])
  assert.equal(erd.summary, "3 tables changed: 1 added, 2 modified, 0 removed.")
})

test("a modified database/v0 column reports its old type and every other field that changed", () => {
  const doc = load("ledger-schema.comparison.json")
  // The ledger PR changes no column in place, so make one: entries' posted_at becomes a nullable INTEGER at head.
  const id = "column:journal_entries/posted_at"
  const column = doc.after.extraction.entities.find((item) => item.id === id)!
  column.data = { ...column.data, type: "INTEGER", nullable: true }
  doc.comparison.changes.push({ id, collection: "entities", status: "modified", correspondence: "exact", before: [id], after: [id] })
  const posted = mapDatabaseComparisonToErd(strip(doc))
    .tables.find((table) => table.name === "journal_entries")!
    .columns.find((item) => item.name === "posted_at")!
  assert.deepEqual(
    { type: posted.type, beforeType: posted.beforeType, status: posted.status, nullable: posted.nullable, note: posted.note },
    { type: "INTEGER", beforeType: "TEXT", status: "modified", nullable: true, note: "nullable: false to true" },
  )
})

test("architecture/v0 maps to the system map, folding a fan-out of more than eight alike leaves into one count node", () => {
  const graph = mapArchitectureComparisonToGraph(strip(load("services.comparison.json")))
  assert.deepEqual(
    graph.nodes.map((node) => [node.label, node.layer, node.status]),
    [
      ["Fax bridge", "service", "removed"],
      ["Gateway", "service", "modified"],
      ["Quotes", "service", "unchanged"],
      ["12 routes added", "route", "added"],
    ],
  )
  const gateway = graph.nodes.find((node) => node.label === "Gateway")!
  assert.deepEqual([gateway.beforeSummary, gateway.afterSummary, gateway.subtitle], ["replicas: 2", "replicas: 3", "main.ts:1"])
  const routes = graph.nodes.find((node) => node.layer === "route")!
  const quotes = graph.nodes.find((node) => node.label === "Quotes")!
  assert.deepEqual(
    graph.edges.map((edge) => [edge.source, edge.target, edge.label, edge.status]),
    [
      [gateway.id, graph.nodes[0]!.id, "calls", "removed"],
      [gateway.id, quotes.id, "calls", "unchanged"],
      [gateway.id, routes.id, "serves", "added"],
    ],
  )
  assert.deepEqual(graph.layers, [
    { id: "service", label: "Service" },
    { id: "route", label: "Route" },
  ])

  // At the threshold the leaves stay, one node each.
  const doc = load("services.comparison.json")
  const dropped = new Set(doc.after.extraction.entities.filter((item) => item.kind === "route").slice(FOLD_LEAVES_OVER).flatMap((item) => [item.id, `serves:${item.label}`]))
  doc.after.extraction.entities = doc.after.extraction.entities.filter((item) => !dropped.has(item.id))
  doc.after.extraction.relationships = doc.after.extraction.relationships.filter((item) => !dropped.has(item.id))
  doc.comparison.changes = doc.comparison.changes.filter((change) => !dropped.has(change.id))
  const unfolded = mapArchitectureComparisonToGraph(strip(doc))
  assert.equal(unfolded.nodes.filter((node) => node.layer === "route").length, FOLD_LEAVES_OVER)
  assert.ok(unfolded.nodes.every((node) => !/^\d+ route/.test(node.label)))
})

test("a map's strip keeps the unchanged system one hop around the change, and no further", () => {
  const stripped = strip(load("services.comparison.json"))
  for (const side of ["before", "after"] as const) {
    assert.ok(ids(stripped, side).has("service:quotes"), `${side}: the modified gateway's callee is its context`)
    assert.ok(ids(stripped, side).has("calls:gateway->quotes"), `${side}: so is the call between them`)
    assert.ok(!ids(stripped, side).has("service:ledger"), `${side}: the callee's own callee is a second hop`)
    assert.ok(!ids(stripped, side).has("calls:quotes->ledger"), `${side}: and so is its call`)
  }
  // The gateway lost nothing it points at to the strip, so a map can draw its whole neighborhood.
  assert.deepEqual(stripped.lighttable!.hidden.after["service:gateway"], undefined)
})

test("a mapped node's subtitle is its file name and line, which fits a map card, while its anchor keeps the repo path", () => {
  const doc = load("services.comparison.json")
  const commit = "a".repeat(40)
  for (const side of ["before", "after"] as const) doc[side].provenance.revision = { kind: "commit", commit }
  const gateway = mapArchitectureComparisonToGraph(strip(doc)).nodes.find((node) => node.label === "Gateway")!
  assert.equal(gateway.subtitle, "main.ts:1")
  assert.deepEqual(gateway.anchors, [`${commit}:services/gateway/main.ts:1`])
})

test("a folded count node names its kind in the plural", () => {
  for (const [kind, plural] of [
    ["api-root", "api-roots"],
    ["class", "classes"],
    ["route", "routes"],
  ]) {
    const doc = load("services.comparison.json")
    for (const item of doc.after.extraction.entities) if (item.kind === "route") item.kind = kind!
    const folded = mapArchitectureComparisonToGraph(strip(doc)).nodes.find((node) => node.layer === kind)!
    assert.equal(folded.label, `12 ${plural} added`)
  }
})

test("api/v0 maps to a compatibility table: the comparator's counts, and every change with its level and signatures, breaking first", () => {
  const table = mapApiComparisonToTable(strip(load("pricing-api.comparison.json")))
  assert.deepEqual(table.counts, { additive: 55, breaking: 3, compatible: 0, unknown: 0 })
  assert.equal(table.rows.length, 59)
  assert.deepEqual(
    table.rows.slice(0, 3).map((row) => [row.level, row.status, row.label]),
    [
      ["breaking", "removed", "note"],
      ["breaking", "removed", "legacyTotal"],
      ["breaking", "modified", "quote"],
    ],
  )
  const quote = table.rows[2]!
  assert.equal(quote.signatureBefore, "quote(amountCents: number, currency: string): Quote")
  assert.equal(quote.signatureAfter, "quote(amountCents: number, currency: string, region: string): Quote")
  assert.equal(quote.summary, "Breaking: Parameter `region` is now required.")
  assert.ok(table.rows.slice(3).every((row) => row.level === "additive" || row.level === undefined))
})

test("enforce output parses from its text, its --json document and its SARIF file alike", () => {
  const failing = { status: "fail", rulesChecked: 1, violations: 1 }
  for (const name of ["ledger-enforce-base.txt", "ledger-enforce-base.json", "ledger-enforce-base.sarif"]) {
    const result = parseEnforce(text(name))
    assert.deepEqual({ status: result.status, rulesChecked: result.rulesChecked, violations: result.violations }, failing, name)
    assert.match(result.failedRules!.join(), /no-cascading-deletes/, name)
  }
  for (const name of ["ledger-enforce-head.txt", "ledger-enforce-head.json", "ledger-enforce-head.sarif"]) {
    const result = parseEnforce(text(name))
    assert.deepEqual({ status: result.status, rulesChecked: result.rulesChecked, violations: result.violations, failedRules: result.failedRules }, { status: "pass", rulesChecked: 1, violations: 0, failedRules: undefined }, name)
  }
  assert.throws(() => parseEnforce("all good\n"), /no projection or rule lines/)
})

test("enforce output keeps each rule's id and verdict, the same in all three forms", () => {
  const rule = "ledger-schema/no-cascading-deletes"
  for (const [side, status] of [
    ["base", "fail"],
    ["head", "pass"],
  ]) {
    for (const form of ["txt", "json", "sarif"]) {
      const rules = parseEnforce(text(`ledger-enforce-${side}.${form}`)).rules
      assert.deepEqual(rules?.map(({ id, status }) => ({ id, status })), [{ id: rule, status }], `ledger-enforce-${side}.${form}`)
    }
  }
  assert.equal(parseEnforce(text("ledger-enforce-base.json")).summary, "1 of 1 rule failed")
  assert.equal(parseEnforce(text("ledger-enforce-head.json")).rules![0]!.message, "Deleting a row never deletes the journal rows that point at it.")

  // A violated advisory rule warns: in the text its line says [advisory], in the JSON its enforcement is warn, in SARIF its result is a warning.
  const advisory = text("ledger-enforce-base.txt").replace("[required]", "[advisory]")
  assert.deepEqual(parseEnforce(advisory).rules?.map((item) => item.status), ["warn"])
  const json = JSON.parse(text("ledger-enforce-base.json"))
  json.projections[0].results[0].enforcement = "warn"
  assert.deepEqual(parseEnforce(JSON.stringify(json)).rules?.map((item) => item.status), ["warn"])
  const sarif = JSON.parse(text("ledger-enforce-base.sarif"))
  for (const run of sarif.runs) for (const result of run.results) result.level = "warning"
  assert.deepEqual(parseEnforce(JSON.stringify(sarif)).rules?.map((item) => item.status), ["warn"])
  assert.throws(() => parseEnforce('{"format":"projections.comparison"}'), /neither SARIF 2\.1\.0 nor a projections\.enforce document/)
  assert.throws(() => parseEnforce('{"format":"projections.enforce","version":1}'), /projections\.enforce version 1 is not supported/)
})
