import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, inParallel, lighttable, ROOT, runAsync, tempDir } from "../helpers.ts"

/*
  `lighttable extract` and the verify gates for projection proofs, run as a
  user runs them, over the real comparisons in test/fixtures/projections.
  The gate mutants start from the acme-ledger-pr42 demo packet, which cites
  its stripped schema comparison, with an open question that carries the
  comparison as its projection proof; each mutant changes one thing, so
  verify must fail with exactly the failures it names.
*/

const FIXTURES = path.join(ROOT, "test/fixtures/projections")
const DEMO = path.join(ROOT, "examples/demo")
const PINS = { base: "921bd6616305c7dd315a339c96a2728ab68d6158", head: "5ead607745f5f81875622f77ef5593122ab12bc2" }
const fixture = (name: string) => path.join(FIXTURES, name)
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"))
const writeJson = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

/** A fresh reviews dir holding a packet scaffolded by `lighttable init`. */
function initPacket(): { reviews: string; dir: string } {
  const reviews = tempDir("extract")
  const result = lighttable(["init", "acme-ledger-pr42", "--dir", reviews, "--repo", "acme/ledger", "--pr", "42", "--base", PINS.base, "--head", PINS.head])
  assert.equal(result.code, 0, result.output)
  return { reviews, dir: path.join(reviews, "acme-ledger-pr42") }
}

/** The proof `lighttable extract` printed for an open question to cite. */
const printedProof = (stdout: string) => JSON.parse(stdout.slice(stdout.indexOf('"proof": ') + '"proof": '.length))

test("extract strips a comparison into the packet, records enforce, and prints the proof to cite", () => {
  const { reviews, dir } = initPacket()
  const result = lighttable(["extract", "--dir", reviews, "--review", "acme-ledger-pr42", "--from", fixture("ledger-schema.comparison.json"), "--enforce", fixture("ledger-enforce-base.sarif")])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^Extracted Ledger schema \(database\/v0, comparator default, projections 0\.4\.0\) into acme-ledger-pr42\/projections\/ledger-schema\.json$/m)
  assert.match(result.stdout, /^ {2}129\.4 KB -> \d+\.\d KB: 77 changes kept \(72 added, 4 removed, 1 modified\)$/m)
  assert.match(result.stdout, /^ {2}enforce: fail, 1 violation of ledger-schema\/no-cascading-deletes$/m)
  const stored = path.join(dir, "projections/ledger-schema.json")
  const bytes = readFileSync(stored)
  assert.ok(bytes.length < readFileSync(fixture("ledger-schema.comparison.json")).length / 2, "the stored file is less than half the whole comparison")
  const proof = printedProof(result.stdout)
  assert.deepEqual(proof, {
    kind: "projection",
    id: "ledger-schema",
    projectionId: "ledger-schema",
    schema: "database/v0",
    comparator: "default",
    file: "projections/ledger-schema.json",
    sha256: sha256(bytes),
    toolchain: "0.4.0",
    counts: { added: 72, removed: 4, modified: 1 },
    enforce: { status: "fail", rulesChecked: 1, violations: 1, summary: "1 violation of ledger-schema/no-cascading-deletes" },
  })
  assert.equal(readJson(stored).lighttable.source.sha256, sha256(readFileSync(fixture("ledger-schema.comparison.json"))))
})

test("extract refuses what it cannot read, each with the reason", () => {
  const { reviews, dir } = initPacket()
  const extract = (...args: string[]) => lighttable(["extract", "--dir", reviews, "--review", "acme-ledger-pr42", ...args])
  const single = path.join(reviews, "single.json")
  writeJson(single, readJson(fixture("ledger-schema.comparison.json")).after)
  let result = extract("--from", single)
  assert.equal(result.code, 1, result.output)
  assert.match(result.stderr, /single-revision projections\.extraction, not a comparison\. Compare two revisions first/)
  const v1 = path.join(reviews, "v1.json")
  writeJson(v1, { ...readJson(fixture("ledger-schema.comparison.json")), version: 1 })
  result = extract("--from", v1)
  assert.equal(result.code, 1, result.output)
  assert.match(result.stderr, /projections\.comparison version 1 is not supported; lighttable reads version 0/)
  result = extract("--from", fixture("pricing-api.comparison.json"), "--write-db")
  assert.equal(result.code, 2, result.output)
  assert.match(result.stderr, /--write-db maps database\/v0; this comparison is api\/v0\./)
  assert.equal(extract("--from", fixture("ledger-schema.comparison.json")).code, 0)
  result = extract("--from", path.join(dir, "projections/ledger-schema.json"))
  assert.equal(result.code, 1, result.output)
  assert.match(result.stderr, /a comparison lighttable already stripped\. Pass the document projections compare wrote\./)
  result = extract("--from", fixture("ledger-schema.comparison.json"), "--enforce", fixture("ledger-schema.comparison.json"))
  assert.equal(result.code, 1, result.output)
  assert.match(result.stderr, /neither SARIF 2\.1\.0 nor a projections\.enforce document/)
  assert.match(lighttable(["extract", "--dir", reviews, "--from", single]).stderr, /lighttable extract needs --review <slug>\./)
})

test("extract --write-db maps tables into database-schema.json and keeps what its author wrote", () => {
  const { reviews, dir } = initPacket()
  const target = path.join(dir, "data/database-schema.json")
  writeJson(target, {
    engine: "PostgreSQL 16",
    summary: "Authored summary.",
    tables: [{ id: "entries", name: "journal_entries", status: "unchanged", summary: "Authored table words.", touchedByMigrations: ["m4"], columns: [{ name: "status", type: "TEXT", status: "unchanged", note: "Authored note." }] }],
    relations: [],
    migrations: [{ id: "m4", order: 1, title: "Reversals", path: "db/migrations/004.sql", summary: "Adds reversals.", touchedTables: ["entries"], operations: [], lockLevel: "none", lockRisk: "low", rollback: { door: "two-way", note: "Drop it." } }],
  })
  const result = lighttable(["extract", "--dir", reviews, "--review", "acme-ledger-pr42", "--from", fixture("ledger-schema.comparison.json"), "--write-db"])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /wrote acme-ledger-pr42\/data\/database-schema\.json \(sourceProjection "ledger-schema"\)/)
  const schema = readJson(target)
  assert.equal(schema.sourceProjection, "ledger-schema")
  assert.equal(schema.summary, "Authored summary.")
  assert.deepEqual(schema.migrations.map((migration: { id: string }) => migration.id), ["m4"])
  const entries = schema.tables.find((table: { name: string }) => table.name === "journal_entries")
  assert.deepEqual([entries.id, entries.status, entries.summary, entries.touchedByMigrations], ["entries", "modified", "Authored table words.", ["m4"]])
  assert.deepEqual(entries.columns.find((column: { name: string }) => column.name === "status"), { name: "status", type: "TEXT", status: "removed", note: "Authored note." })
  assert.ok(entries.columns.some((column: { name: string; status: string }) => column.name === "lifecycle_state" && column.status === "added"))
  assert.deepEqual(schema.tables.map((table: { name: string }) => table.name).sort(), ["api_clients", "entry_lines", "journal_entries", "journal_reversals"])
  const cascade = schema.relations.find((relation: { constraintName?: string }) => relation.constraintName === "fk_entry_lines_entry")
  assert.deepEqual([cascade.toTable, cascade.status, cascade.onDeleteBefore, cascade.onDeleteAfter], ["entries", "modified", "CASCADE", "RESTRICT"])
})

test("extract --write-map maps an architecture comparison into architecture-diff.json, with the fan-out folded and the unchanged neighbors kept", () => {
  const { reviews, dir } = initPacket()
  const result = lighttable(["extract", "--dir", reviews, "--review", "acme-ledger-pr42", "--from", fixture("services.comparison.json"), "--write-map"])
  assert.equal(result.code, 0, result.output)
  const map = readJson(path.join(dir, "data/architecture-diff.json"))
  assert.equal(map.sourceProjection, "services")
  assert.deepEqual(
    map.nodes.map((node: { label: string; status: string }) => [node.label, node.status]),
    [
      ["Fax bridge", "removed"],
      ["Gateway", "modified"],
      ["Quotes", "unchanged"],
      ["12 routes added", "added"],
    ],
  )
})

/* The verify gates, over a copy of the demo packet */

interface Copy {
  reviews: string
  dir: string
  core: () => any
  setCore: (core: unknown) => void
  stored: string
}

/** The proof the stored schema comparison earns, as `lighttable extract` printed it for the demo. */
const SCHEMA_PROOF = {
  kind: "projection", id: "ledger-schema", projectionId: "ledger-schema", schema: "database/v0", comparator: "default", file: "projections/ledger-schema.json",
  sha256: "a603b42f18dcf563e8f3664564c6a9955b25cff209eb1cc72f9061490fe6a6a3", toolchain: "0.4.0", counts: { added: 72, removed: 4, modified: 1 },
  enforce: { status: "pass", rulesChecked: 1, violations: 0, summary: "1 rule passed" },
}

function copyDemo(slug: string, { proof = slug === "acme-ledger-pr42" } = {}): Copy {
  const reviews = tempDir("verify-projection")
  cpSync(path.join(DEMO, slug), path.join(reviews, slug), { recursive: true })
  const dir = path.join(reviews, slug)
  const coreFile = path.join(dir, "data/review-core.json")
  if (proof) {
    const core = readJson(coreFile)
    core.openQuestions.push({ id: "schema-extracted", title: "The schema extraction agrees with the drawn tables", summary: "Projections replayed the migrations at both commits.", proof: SCHEMA_PROOF })
    writeJson(coreFile, core)
  }
  return { reviews, dir, core: () => readJson(coreFile), setCore: (core) => writeJson(coreFile, core), stored: path.join(dir, "projections/ledger-schema.json") }
}

const verifyArgs = (copy: Copy, slug = "acme-ledger-pr42") => ["verify", "--dir", copy.reviews, "--review", slug]
const verifyCopy = (copy: Copy, slug?: string) => lighttable(verifyArgs(copy, slug))
const proofOf = (core: any) => core.openQuestions.find((question: { id: string }) => question.id === "schema-extracted").proof

/** Rewrites the stored comparison and the digest its proof pins, so only the edit itself is wrong. */
function editStored(copy: Copy, edit: (doc: any) => unknown) {
  const doc = readJson(copy.stored)
  const text = `${JSON.stringify(edit(doc) ?? doc)}\n`
  writeFileSync(copy.stored, text)
  const core = copy.core()
  proofOf(core).sha256 = sha256(text)
  copy.setCore(core)
}

const editSchema = (copy: Copy, edit: (schema: any) => void) => {
  const file = path.join(copy.dir, "data/database-schema.json")
  const schema = readJson(file)
  edit(schema)
  writeJson(file, schema)
}
const editWalkthrough = (copy: Copy, edit: (text: string) => string) => {
  const file = path.join(copy.dir, "data/walkthrough.json")
  writeFileSync(file, edit(readFileSync(file, "utf8")))
}
const table = (schema: any, name: string) => schema.tables.find((item: { name: string }) => item.name === name)

interface Mutant {
  defect: string
  mutate: (copy: Copy) => void
  expect: RegExp[]
}

const MUTANTS: Mutant[] = [
  {
    defect: "a proof whose digest is not the file's",
    mutate: (copy) => {
      const core = copy.core()
      proofOf(core).sha256 = "0".repeat(64)
      copy.setCore(core)
    },
    expect: [/FAIL open question schema-extracted: projections\/ledger-schema\.json does not match its sha256/],
  },
  {
    defect: "a stored file edited after its proof was written",
    mutate: (copy) => writeFileSync(copy.stored, readFileSync(copy.stored, "utf8").replace('"RESTRICT"', '"NO ACTION"')),
    expect: [/FAIL open question schema-extracted: projections\/ledger-schema\.json does not match its sha256/],
  },
  {
    defect: "a changed table the authored schema leaves out",
    // Renamed wherever the schema names it, so only the table's identity is wrong.
    mutate: (copy) => {
      const file = path.join(copy.dir, "data/database-schema.json")
      writeFileSync(file, readFileSync(file, "utf8").replaceAll('"journal_reversals"', '"reversal_log"'))
    },
    expect: [/FAIL projection ledger-schema adds table journal_reversals, but database-schema\.json does not show it/, /FAIL database-schema\.json marks table reversal_log added, but projection ledger-schema does not change it/],
  },
  {
    defect: "a changed table the authored schema draws as unchanged",
    mutate: (copy) => editSchema(copy, (schema) => (table(schema, "entry_lines").status = "unchanged")),
    expect: [/FAIL database-schema\.json marks table entry_lines unchanged, but projection ledger-schema extracted it modified/],
  },
  {
    defect: "a hallucinated changed table",
    mutate: (copy) => editSchema(copy, (schema) => (table(schema, "accounts").status = "modified")),
    expect: [/FAIL database-schema\.json marks table accounts modified, but projection ledger-schema does not change it/],
  },
  {
    defect: "change counts the file does not hold",
    mutate: (copy) => {
      const core = copy.core()
      proofOf(core).counts.added = 71
      copy.setCore(core)
    },
    expect: [/FAIL open question schema-extracted: counts is \{"added":71,"removed":4,"modified":1\}, but projections\/ledger-schema\.json says \{"added":72,"removed":4,"modified":1\}/],
  },
  {
    defect: "a proof that drops the rules verdict its file recorded",
    mutate: (copy) => {
      const core = copy.core()
      delete proofOf(core).enforce
      copy.setCore(core)
    },
    expect: [/FAIL open question schema-extracted: enforce is null, but projections\/ledger-schema\.json recorded \{"status":"pass","rulesChecked":1,"violations":0\}/],
  },
  {
    defect: "a comparison extracted at another head",
    mutate: (copy) =>
      editStored(copy, (doc) => {
        doc.after.provenance.revision.commit = "f".repeat(40)
      }),
    expect: [/FAIL open question schema-extracted: projections\/ledger-schema\.json extracted head at ffffffffffff, not the pinned meta\.head/],
  },
  {
    defect: "a whole comparison stored without lighttable extract",
    mutate: (copy) => editStored(copy, () => readJson(fixture("ledger-schema.comparison.json"))),
    expect: [/FAIL open question schema-extracted: projections\/ledger-schema\.json is a whole comparison; store it with lighttable extract, which strips it/],
  },
  {
    defect: "a stored comparison in an untested format version",
    mutate: (copy) => editStored(copy, (doc) => ({ ...doc, version: 1 })),
    expect: [/FAIL open question schema-extracted: projections\/ledger-schema\.json: projections\.comparison version 1 is not supported/],
  },
  {
    defect: "a stored comparison nothing cites",
    mutate: (copy) => writeFileSync(path.join(copy.dir, "projections/extra.json"), readFileSync(copy.stored)),
    expect: [/FAIL nothing cites projections\/extra\.json; cite it as \[label\]\(projection:extra\) or from an open question's projection proof, or delete it/],
  },
  {
    defect: "a proof whose file is not projections/<id>.json",
    mutate: (copy) => {
      const core = copy.core()
      proofOf(core).file = "projections/other.json"
      copy.setCore(core)
    },
    // The walkthrough and the drawn schema still cite the file by id.
    expect: [/FAIL open question schema-extracted: a projection proof needs an id, file projections\/<id>\.json, a sha256/],
  },
  {
    defect: "a walkthrough citation of a comparison that is not stored",
    mutate: (copy) => editWalkthrough(copy, (text) => text.replace("(projection:ledger-schema)", "(projection:ledger-shema)")),
    expect: [/FAIL walkthrough section one-reversal blocks\[\d+\]\.text points at projection "ledger-shema", but projections\/ledger-shema\.json does not exist; run lighttable extract/],
  },
  {
    defect: "an open question that sends the reader to a comparison that is not stored",
    mutate: (copy) => {
      const core = copy.core()
      const question = core.openQuestions.find((item: { id: string }) => item.id === "schema-extracted")
      question.see = [...(question.see ?? []), { kind: "projection", id: "services" }]
      copy.setCore(core)
    },
    expect: [/FAIL open question schema-extracted see\[\d+\] points at projection "services", but projections\/services\.json does not exist/],
  },
  {
    defect: "a drawing mapped from a comparison that is not stored",
    mutate: (copy) => editSchema(copy, (schema) => (schema.sourceProjection = "ledger-schema-v2")),
    expect: [/FAIL database-schema\.json sourceProjection is "ledger-schema-v2", but projections\/ledger-schema-v2\.json does not exist; run lighttable extract/],
  },
  {
    defect: "a comparison only a citation names, extracted at another head",
    mutate: (copy) => {
      const doc = readJson(copy.stored)
      doc.after.provenance.revision.commit = "f".repeat(40)
      writeFileSync(path.join(copy.dir, "projections/extra.json"), `${JSON.stringify(doc)}\n`)
      editWalkthrough(copy, (text) => text.replace("(projection:ledger-schema)", "(projection:extra)"))
    },
    expect: [/FAIL walkthrough section one-reversal blocks\[\d+\]\.text: projections\/extra\.json extracted head at ffffffffffff, not the pinned meta\.head/],
  },
]

test("the demo packet's projection proof passes verify, and its stored file may keep the em dashes Projections wrote", () => {
  const copy = copyDemo("acme-ledger-pr42")
  let result = verifyCopy(copy)
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS 1 projection proof and 1 stored comparison in projections\/ match their digests, pinned revisions, counts and rules verdict$/m)
  assert.match(result.stdout, /^PASS database-schema\.json agrees with the tables projection ledger-schema extracted$/m)
  editStored(copy, (doc) => {
    doc.notices = [`Both revisions ${String.fromCharCode(0x2014)} base and head ${String.fromCharCode(0x2014)} used one definition.`]
  })
  result = verifyCopy(copy)
  assert.equal(result.code, 0, result.output)
})

test("a stored comparison that only a walkthrough citation or a drawing names counts as cited", () => {
  const copy = copyDemo("acme-ledger-pr42")
  writeFileSync(path.join(copy.dir, "projections/extra.json"), readFileSync(copy.stored))
  let result = verifyCopy(copy)
  assert.match(result.stdout, /^FAIL nothing cites projections\/extra\.json/m)
  assert.match(result.stdout, /verify acme-ledger-pr42: 1 failure$/m)

  editWalkthrough(copy, (text) => text.replace("(projection:ledger-schema)", "(projection:extra)"))
  result = verifyCopy(copy)
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /^PASS 1 projection proof and 2 stored comparisons in projections\//m)

  editWalkthrough(copy, (text) => text.replace("(projection:extra)", "(projection:ledger-schema)"))
  editSchema(copy, (schema) => (schema.sourceProjection = "extra"))
  result = verifyCopy(copy)
  assert.equal(result.code, 0, result.output)
  // The drawing is checked against the comparison it names, too.
  assert.match(result.stdout, /^PASS database-schema\.json agrees with the tables projection extra extracted$/m)
})

test("each projection mutant fails verify with exactly the failures that name its defect", async () => {
  await inParallel(MUTANTS, async (mutant) => {
    const copy = copyDemo("acme-ledger-pr42")
    mutant.mutate(copy)
    const result = await runAsync(process.execPath, [CLI, ...verifyArgs(copy)])
    assert.equal(result.code, 1, `${mutant.defect}: expected exit 1\n${result.output}`)
    for (const expected of mutant.expect) assert.match(result.stdout, expected, `${mutant.defect}: the failure does not name the defect\n${result.output}`)
    const failures = mutant.expect.length
    assert.match(result.stdout, new RegExp(`verify acme-ledger-pr42: ${failures} failures?$`, "m"), `${mutant.defect}: expected exactly ${failures}\n${result.output}`)
  })
})

test("failing structural rules must reach the reader as a judgment call or an open question", () => {
  // The services comparison as graph/v0, so no drawn structure is compared with it, cited from the refactor demo.
  const copy = copyDemo("acme-ledger-pr57")
  const graph = path.join(copy.reviews, "services-graph.json")
  const doc = readJson(fixture("services.comparison.json"))
  doc.before.extraction.schema = doc.after.extraction.schema = "graph/v0"
  writeJson(graph, doc)
  const walkthrough = path.join(copy.dir, "data/walkthrough.json")
  const decisions = path.join(copy.dir, "data/decisions.json")
  const original = { walkthrough: readFileSync(walkthrough, "utf8"), decisions: readFileSync(decisions, "utf8") }
  /** Extracts with the enforce output, then cites the stored file from where `cite` puts it. */
  const cite = (enforce: string, cite: "walkthrough" | "judgment" | "question") => {
    const extracted = lighttable(["extract", "--dir", copy.reviews, "--review", "acme-ledger-pr57", "--from", graph, "--enforce", fixture(enforce)])
    assert.equal(extracted.code, 0, extracted.output)
    writeFileSync(walkthrough, original.walkthrough)
    writeFileSync(decisions, original.decisions)
    const core = copy.core()
    core.openQuestions = core.openQuestions.filter((question: { id: string }) => question.id !== "services-rules")
    if (cite === "walkthrough") {
      const doc = readJson(walkthrough)
      doc.sections[0].blocks.push({ kind: "prose", text: "The [service rules](projection:services) hold at head." })
      writeJson(walkthrough, doc)
    } else if (cite === "judgment") {
      const doc = readJson(decisions)
      doc.decisions[0].evidence.push({ kind: "projection", id: "services" })
      writeJson(decisions, doc)
    } else {
      core.openQuestions.push({ id: "services-rules", title: "A service rule fails at head", summary: "Projections enforced the rules at head.", proof: printedProof(extracted.stdout) })
    }
    copy.setCore(core)
    return verifyCopy(copy, "acme-ledger-pr57")
  }

  let result = cite("ledger-enforce-head.txt", "walkthrough")
  assert.equal(result.code, 0, result.output)
  result = cite("ledger-enforce-base.txt", "walkthrough")
  assert.equal(result.code, 1, result.output)
  assert.match(result.stdout, /^FAIL projections\/services\.json records failing structural rules \(1 rule failed: no-cascading-deletes\); cite it from a judgment decision that defends the exception or an open question that asks about it$/m)
  assert.match(result.stdout, /verify acme-ledger-pr57: 1 failure$/m)
  result = cite("ledger-enforce-base.txt", "judgment")
  assert.equal(result.code, 0, result.output)
  result = cite("ledger-enforce-base.txt", "question")
  assert.equal(result.code, 0, result.output)
  assert.ok(existsSync(path.join(copy.dir, "projections/services.json")))
})
