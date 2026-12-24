import assert from "node:assert/strict"
import { rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { buildRepoMap } from "../../src/map/build.ts"
import { EnrichmentError, parseEnrichment } from "../../src/map/enrich.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { lighttable, writeRepo } from "../helpers.ts"

/*
  An enrichment file names concepts, notes and flows; lighttable grounds
  each in the imports. The fixture is a tiny app whose folders hold a
  runtime cycle (app/run.ts and store/db.ts call each other through
  app/audit.ts) and a type-only cycle through types/config.ts. The concepts
  split src/app in two and move app/audit.ts in with store/db.ts, so the
  numbers below are worked out by hand from the imports, not read back
  from the code under test.
*/

const FIXTURE = {
  "src/cli/main.ts": 'import { run } from "../app/run"\nimport { parse } from "./args"\nexport const main = () => run(parse())\n',
  "src/cli/args.ts": "export const parse = () => 1\n",
  "src/app/run.ts": 'import { open } from "../store/db"\nimport type { Config } from "../types/config"\nexport const run = (n: number, config?: Config) => open(n + (config ? 1 : 0))\n',
  "src/app/view.ts": 'import { open } from "../store/db"\nexport type View = number\nexport const view = (): View => open(0)\n',
  "src/app/audit.ts": 'import type { Db } from "../store/types"\nexport const audit = (n: number, _db?: Db) => n\n',
  "src/store/db.ts": 'import { audit } from "../app/audit"\nexport const open = (n: number) => audit(n)\n',
  "src/store/types.ts": 'import type { Config } from "../types/config"\nexport interface Db {\n  config?: Config\n}\n',
  "src/types/config.ts": 'import type { Db } from "../store/types"\nimport type { View } from "../app/view"\nexport interface Config {\n  db?: Db\n  view?: View\n}\n',
}

const CONCEPTS = [
  { id: "entry", label: "Entry", summary: "Where a run starts.", files: ["src/cli/**"] },
  { id: "flow", label: "Flow", group: "Core", summary: "What a run does.", files: ["src/app/run.ts", "src/app/view.ts"] },
  { id: "storage", label: "Storage", group: "Core", summary: "Where it keeps things.", files: ["src/store/db.ts", "src/app/*t.ts"] },
  { id: "model", label: "Model", summary: "The shapes both share.", owns: "Every type.", invariants: ["No runtime code."], keyTypes: ["Config", "Db"], files: ["src/store/types.ts"], modules: ["src/types"] },
]

const id = (source: string, target: string) => JSON.stringify([source, target])

let repo: string | undefined
const fixture = () => (repo ??= writeRepo(FIXTURE))

/** The map with `raw` as its enrichment file, parsed and grounded as the CLI does. */
const build = (raw: Record<string, unknown>) => buildRepoMap(fixture(), 24, parseEnrichment({ schemaVersion: 1, ...raw }, fixture()))

/** Every problem the enrichment fails with, or none. */
function problems(run: () => unknown): string[] {
  try {
    run()
  } catch (error) {
    if (error instanceof EnrichmentError) return error.problems
    throw error
  }
  return []
}

test("concepts split a folder and cross folders, and every edge, count and cycle comes from the imports", () => {
  const map = build({ concepts: CONCEPTS })
  const concepts = map.conceptual!
  assert.deepEqual(
    concepts.graph.nodes.map((node) => [node.id, node.label, node.fileCount, node.loc]),
    [
      ["entry", "Entry", 2, 4],
      ["flow", "Flow", 2, 6],
      ["storage", "Storage", 2, 4],
      ["model", "Model", 2, 10],
    ],
  )
  assert.deepEqual(
    concepts.graph.edges.map((edge) => [edge.source, edge.target, edge.fileCount, edge.symbols]),
    [
      ["entry", "flow", 1, ["run"]],
      ["flow", "model", 1, ["Config"]],
      ["flow", "storage", 2, ["open"]],
      ["model", "flow", 1, ["View"]],
      ["storage", "model", 1, ["Db"]],
    ],
  )
  assert.deepEqual(
    concepts.edgeDetails.filter((edge) => edge.typeOnly).map((edge) => edge.id),
    [id("flow", "model"), id("model", "flow"), id("storage", "model")],
  )
  // audit.ts now sits with db.ts, so the folders' runtime cycle is inside one concept, and only type imports still loop.
  assert.deepEqual(concepts.checks.cycles.runtime, [])
  assert.deepEqual(concepts.checks.cycles.typeOnly, [
    { modules: ["flow", "model", "storage"], edges: [id("flow", "model"), id("flow", "storage"), id("model", "flow"), id("storage", "model")], breakEdges: [id("model", "flow")] },
  ])
  assert.deepEqual(concepts.checks.chain, [["entry"], ["flow"], ["storage"]])
  assert.deepEqual(concepts.groups, [
    { id: "Entry", label: "Entry" },
    { id: "Core", label: "Core" },
    { id: "Model", label: "Model" },
  ])
  assert.deepEqual(concepts.unmappedFiles, [])
  assert.deepEqual(
    concepts.files.filter((file) => file.moduleId === "storage").map((file) => [file.path, file.group]),
    [
      ["src/app/audit.ts", "Core"],
      ["src/store/db.ts", "Core"],
    ],
  )

  // The folder projection is the one lighttable map draws with no --enrich, cycles and all.
  assert.deepEqual(map.modules.map((module) => module.id), ["src/app", "src/cli", "src/store", "src/types"])
  assert.deepEqual(map.checks.cycles.runtime.map((cycle) => cycle.modules), [["src/app", "src/store"]])
  assert.deepEqual(map.checks.cycles.typeOnly.map((cycle) => cycle.modules), [["src/app", "src/store", "src/types"]])
  const { conceptual: _, ...folders } = map
  assert.deepEqual(folders, buildRepoMap(fixture(), 24))
})

test("a file no concept claims is listed with its lines and folder, and its imports leave the concepts", () => {
  const concepts = build({ concepts: CONCEPTS.slice(1) }).conceptual!
  assert.deepEqual(concepts.unmappedFiles, [
    { path: "src/cli/args.ts", loc: 1, moduleId: "src/cli" },
    { path: "src/cli/main.ts", loc: 3, moduleId: "src/cli" },
  ])
  assert.equal(concepts.files.length, 6)
  // main.ts's import of run.ts goes with main.ts: no edge reaches flow at runtime.
  assert.deepEqual(
    concepts.graph.edges.map((edge) => edge.id),
    [id("flow", "model"), id("flow", "storage"), id("model", "flow"), id("storage", "model")],
  )
})

test("notes and flows land on the projection they name, and a step lights only an edge the imports make", () => {
  const map = build({
    concepts: CONCEPTS,
    modules: { "src/store": { summary: "The store folder." } },
    edges: [
      { source: "flow", target: "storage", why: "A run opens the store.", dataFlow: "a number" },
      { view: "folders", source: "src/store", target: "src/app", why: "The store audits through app." },
    ],
    flows: [
      {
        id: "a-run",
        title: "A run",
        steps: [
          { nodeId: "entry", label: "Start." },
          { nodeId: "flow", label: "Run.", data: "n" },
          { nodeId: "storage", label: "Open." },
          { nodeId: "entry", label: "Back to the start, along no import." },
          { nodeId: "model", fromNodeId: "storage", label: "Typed." },
        ],
      },
    ],
  })
  assert.deepEqual(map.conceptual!.annotations, {
    nodes: [
      { id: "entry", summary: "Where a run starts." },
      { id: "flow", summary: "What a run does." },
      { id: "storage", summary: "Where it keeps things." },
      { id: "model", summary: "The shapes both share.", owns: "Every type.", invariants: ["No runtime code."], keyTypes: ["Config", "Db"] },
    ],
    edges: [{ edge: id("flow", "storage"), why: "A run opens the store.", dataFlow: "a number" }],
    flows: [
      {
        id: "a-run",
        title: "A run",
        steps: [
          { nodeId: "entry", label: "Start." },
          { nodeId: "flow", edge: id("entry", "flow"), label: "Run.", data: "n" },
          { nodeId: "storage", edge: id("flow", "storage"), label: "Open." },
          { nodeId: "entry", label: "Back to the start, along no import." },
          { nodeId: "model", edge: id("storage", "model"), label: "Typed." },
        ],
      },
    ],
  })
  assert.deepEqual(map.annotations, { nodes: [{ id: "src/store", summary: "The store folder." }], edges: [{ edge: id("src/store", "src/app"), why: "The store audits through app." }], flows: [] })
  // An enrichment never touches a number: the projections match the ones built with no notes at all.
  const plain = build({ concepts: CONCEPTS })
  assert.deepEqual({ ...map.conceptual!, annotations: undefined }, { ...plain.conceptual!, annotations: undefined })
  assert.deepEqual({ ...map, conceptual: undefined, annotations: undefined }, { ...plain, conceptual: undefined, annotations: undefined })
})

test("a map with concepts and notes parses back whole", () => {
  const map = build({ concepts: CONCEPTS, edges: [{ source: "flow", target: "storage", why: "A run opens the store." }] })
  const issues: string[] = []
  assert.deepEqual(parseRepoMap(JSON.parse(JSON.stringify(map)), (issue) => issues.push(issue)), map)
  assert.deepEqual(issues, [])
})

test("foundation keeps a concept on the map or folds it, whatever the usual rule says", () => {
  const folding = (foundation: Record<string, boolean>) => build({ concepts: CONCEPTS.map((concept) => (concept.id in foundation ? { ...concept, foundation: foundation[concept.id] } : concept)) }).conceptual!.graph.nodes
  const node = (nodes: ReturnType<typeof folding>, id: string) => nodes.find((item) => item.id === id)!
  // Two concepts use model, one short of the three a fold needs; it imports nothing at runtime, so it stands on the bottom layer with storage.
  assert.equal(node(folding({}), "model").foundation, undefined)
  assert.equal(node(folding({}), "model").layer, "layer-3")
  // flow, storage and model import only one another, so all three fold and entry alone stays on the map; the bar lists the most used first (flow and model by two, storage by one).
  const folded = folding({ flow: true, storage: true, model: true })
  assert.deepEqual(folded.map((item) => [item.id, item.layer]), [["entry", "layer-1"], ["flow", "foundation"], ["model", "foundation"], ["storage", "foundation"]])
  // Kept off the bar in so many words, so the map folding again from the drawing keeps it off too.
  assert.equal(node(folding({ model: false }), "model").foundation, false)
})

test("a concept folded by hand that imports one left on the map fails, as lighttable verify refuses it in a packet", () => {
  // model imports a type from flow, and flow stays on the map: the Foundation Bar would hide that import.
  assert.deepEqual(problems(() => build({ concepts: CONCEPTS.map((concept) => (concept.id === "model" ? { ...concept, foundation: true } : concept)) })), [
    'concepts[3].foundation: "model" imports "flow", which stays on the map, and the Foundation Bar draws no lines out of a hub; fold it too, or drop foundation',
  ])
  assert.deepEqual(problems(() => build({ concepts: CONCEPTS.map((concept) => (concept.id === "flow" ? { ...concept, foundation: true } : concept)) })), [
    'concepts[1].foundation: "flow" imports "model", "storage", which stay on the map, and the Foundation Bar draws no lines out of a hub; fold them too, or drop foundation',
  ])
})

test("a lone concept folded by hand touches nothing, so it is no hotspot, and the map parses back whole", () => {
  const map = build({ concepts: [{ id: "all", label: "All", summary: "Everything.", files: ["src/**"], foundation: true }] })
  const concepts = map.conceptual!
  assert.deepEqual(concepts.graph.nodes.map((item) => [item.id, item.layer]), [["all", "foundation"]])
  assert.deepEqual(concepts.graph.edges, [])
  // 0 of 0 references is no instability at all; as NaN it printed as null, which the parser refuses, and the page drew nothing.
  assert.deepEqual(concepts.checks.hotspots, [])
  const issues: string[] = []
  assert.deepEqual(parseRepoMap(JSON.parse(JSON.stringify(map)), (issue) => issues.push(issue)), map)
  assert.deepEqual(issues, [])
})

test("an empty concepts list defines no concepts: the notes fall back to the folders", () => {
  const map = build({ concepts: [], edges: [{ source: "src/cli", target: "src/app", why: "The CLI starts a run." }] })
  assert.equal(map.conceptual, undefined)
  assert.deepEqual(map.annotations?.edges, [{ edge: id("src/cli", "src/app"), why: "The CLI starts a run." }])
  assert.deepEqual(problems(() => build({ concepts: [], edges: [{ view: "conceptual", source: "entry", target: "flow", why: "No concepts." }] })), ["edges[0].view is conceptual, but the file defines no concepts"])
})

test("a route folder's brackets are plain characters, in an exact path and in a glob", () => {
  const routes = writeRepo({
    "src/routes/[id]/page.ts": 'import { b } from "../../lib/b"\nexport const page = b\n',
    "src/routes/[id]/load.ts": "export const load = 1\n",
    "src/routes/i/page.ts": "export const other = 1\n",
    "src/lib/b.ts": "export const b = 1\n",
  })
  const ground = (concepts: unknown[]) => buildRepoMap(routes, 24, parseEnrichment({ schemaVersion: 1, concepts }, routes))
  const exact = ground([
    { id: "page", label: "Page", summary: "The page.", files: ["src/routes/[id]/page.ts"] },
    { id: "rest", label: "Rest", summary: "The rest.", files: ["src/routes/[id]/load.ts", "src/routes/i/page.ts", "src/lib/**"] },
  ])
  assert.deepEqual(exact.conceptual!.graph.edges.map((edge) => edge.id), [id("page", "rest")])
  // [id] is the folder's name, not a character class: the glob takes the two files in it and leaves src/routes/i alone.
  const glob = ground([
    { id: "routes", label: "Routes", summary: "The route.", files: ["src/routes/[id]/*.ts"] },
    { id: "lib", label: "Lib", summary: "The rest.", files: ["src/lib/**", "src/routes/i/page.ts"] },
  ])
  assert.deepEqual(
    glob.conceptual!.files.filter((file) => file.moduleId === "routes").map((file) => file.path),
    ["src/routes/[id]/load.ts", "src/routes/[id]/page.ts"],
  )
  assert.deepEqual(problems(() => ground([{ id: "routes", label: "Routes", summary: "The route.", files: ["src/routes/?d/*.ts", "src/{lib,routes}/**"] }])), [
    'concepts[0].files[0]: "src/routes/?d/*.ts" uses glob syntax beyond * and **',
    'concepts[0].files[1]: "src/{lib,routes}/**" uses glob syntax beyond * and **',
  ])
})

test("a claim the code does not back fails loudly, every one at once", () => {
  const [entry, flow, storage, model] = CONCEPTS as [(typeof CONCEPTS)[number], (typeof CONCEPTS)[number], (typeof CONCEPTS)[number], (typeof CONCEPTS)[number]]
  assert.deepEqual(
    problems(() =>
      build({
        concepts: [
          { ...entry, files: ["src/cli/**", "src/cli/missing.ts", "src/nowhere/**"] },
          { ...flow, files: ["src/app/run.ts", "src/app/view.ts", "src/cli/args.ts"] },
          storage,
          { ...model, modules: ["src/types", "src/models"] },
        ],
      }),
    ),
    [
      'concepts[0].files[1]: "src/cli/missing.ts" is no source file lighttable maps (it reads TypeScript and JavaScript, and leaves out tests, declarations and stories)',
      'concepts[0].files[2]: "src/nowhere/**" matches no source file',
      'concepts[3].modules[1]: "src/models" is no folder module; use one of "src/app", "src/cli", "src/store", "src/types"',
      '"entry" and "flow" both claim src/cli/args.ts; give each file to one concept',
    ],
  )
  assert.deepEqual(problems(() => build({ concepts: [entry, { ...flow, id: "entry" }, storage, { ...model, files: [], modules: [] }] })), [
    'concepts[1].id "entry" repeats concepts[0]',
    'concepts[3] ("model") claims no files; give it files, modules or both',
  ])
  assert.deepEqual(problems(() => build({ concepts: [{ ...entry, files: ["/src/cli/**", "src/cli/{main,args}.ts"] }] })), [
    'concepts[0].files[0]: "/src/cli/**" is not a repo-relative POSIX path, such as src/cli/main.ts',
    'concepts[0].files[1]: "src/cli/{main,args}.ts" uses glob syntax beyond * and **',
  ])
})

test("an edge note or a flow step on an edge no import makes fails, and names the edge that does exist", () => {
  assert.deepEqual(
    problems(() =>
      build({
        concepts: CONCEPTS,
        modules: { "src/nowhere": { summary: "Nothing." } },
        edges: [
          { source: "storage", target: "flow", why: "A phantom arrow." },
          { source: "entry", target: "model", why: "Another phantom." },
          { source: "flow", target: "ghost", why: "To a concept that is not there." },
          { view: "folders", source: "src/cli", target: "src/app", why: "Real." },
          { view: "folders", source: "src/cli", target: "src/app", why: "Twice." },
        ],
        flows: [
          { id: "walk", title: "Walk", steps: [{ nodeId: "entry", label: "Start." }, { nodeId: "nowhere", label: "Lost." }] },
          { id: "jump", title: "Jump", steps: [{ nodeId: "entry", label: "Start." }, { nodeId: "storage", fromNodeId: "entry", label: "Skip a concept." }] },
          { id: "walk", title: "Again", steps: [{ nodeId: "entry", label: "Only one step." }] },
        ],
      }),
    ),
    [
      'modules.src/nowhere: "src/nowhere" is no node of the folders view; use one of "src/app", "src/cli", "src/store", "src/types"',
      'edges[0]: nothing in "storage" imports "flow" in the conceptual view, so there is no edge to annotate; "flow" imports "storage", the other way',
      'edges[1]: nothing in "entry" imports "model" in the conceptual view, so there is no edge to annotate',
      'edges[2].target: "ghost" is no node of the conceptual view; use one of "entry", "flow", "model", "storage"',
      "edges[4] annotates src/cli -> src/app again, after edges[3]",
      'flows[0].steps[1].nodeId: "nowhere" is no node of the conceptual view; use one of "entry", "flow", "model", "storage"',
      'flows[1].steps[1]: nothing in "entry" imports "storage" in the conceptual view, so the step cannot arrive from it',
      'flows[2].id "walk" repeats flows[0]',
      "flows[2].steps holds one step; a flow walks at least two",
    ],
  )
  // With no concepts there is no conceptual view, so a note can only name the folders, which it does by default.
  assert.deepEqual(problems(() => build({ edges: [{ view: "conceptual", source: "entry", target: "flow", why: "No concepts." }] })), ["edges[0].view is conceptual, but the file defines no concepts"])
  assert.deepEqual(build({ edges: [{ source: "src/cli", target: "src/app", why: "Folders by default." }] }).annotations?.edges, [{ edge: id("src/cli", "src/app"), why: "Folders by default." }])
})

test("the file is strict: an unknown field, an overlong line, a local path or private text fails at its path", () => {
  const dash = String.fromCharCode(0x2014)
  assert.deepEqual(
    problems(() =>
      parseEnrichment(
        {
          schemaVersion: 2,
          concepts: [{ id: "Entry Point", label: "Entry", summary: "x".repeat(161), files: ["src/cli/**"], color: "red" }],
          edges: [{ source: "a", target: "b", why: `Reads ${fixture()}/src/cli/main.ts` }],
          flows: [{ id: "f", title: "F", steps: [{ nodeId: "a", label: `One ${dash} two`, data: "mail jane.doe@gmail.com" }, { nodeId: "b", label: "Files in /Users/someone/repo." }] }],
          modules: { "src/cli": { summary: "Loaded from /opt/work/reviewdemo/my-enrich.json", owns: "Any absolute file, such as /srv/app/config.ts." } },
        },
        fixture(),
      ),
    ),
    [
      "schemaVersion must be 1",
      "concepts[0].color is not a field here; use id, label, group, summary, owns, invariants, keyTypes, foundation, files, modules",
      'concepts[0].id must be a lowercase slug, such as "map-shell"',
      "concepts[0].summary is 161 characters; keep it within 160",
      "edges[0].why names a local path; keep paths relative to the repo",
      "flows[0].steps[0].label holds an em dash; use a plain dash",
      "flows[0].steps[0].data holds a real-looking email address (...@gmail.com)",
      "flows[0].steps[1].label names a local path; keep paths relative to the repo",
      "modules.src/cli.summary names a local path; keep paths relative to the repo",
      "modules.src/cli.owns names a local path; keep paths relative to the repo",
    ],
  )
  // An absolute path to a file under any folder: one with route folders, one quoted with a space in it, one at the root, and each at the end of a sentence.
  const paths = [
    "Built from /app/src/routes/[id]/page.ts",
    "Built from /app/src/(dashboard)/index.tsx",
    'Read "/repo/My Project/notes.json" first',
    "Reads /config.json",
    "Reads /repo/config/build.json.",
    "Reads /config.json...",
    'Read "/repo/My Project/notes.json."',
  ]
  assert.deepEqual(
    problems(() => parseEnrichment({ schemaVersion: 1, edges: paths.map((why) => ({ source: "a", target: "b", why })) }, fixture())),
    paths.map((_, i) => `edges[${i}].why names a local path; keep paths relative to the repo`),
  )
  // A repo-relative path, route folders in one too, a web route with no extension and a path inside a URL name nothing on a machine.
  assert.deepEqual(
    problems(() =>
      parseEnrichment(
        {
          schemaVersion: 1,
          edges: [
            { source: "a", target: "b", why: "src/cli/map.ts serves /map and calls GET /api/v1/entries, documented at https://example.com/opt/docs/map.html." },
            { source: "a", target: "b", why: "src/routes/[id]/page.ts and src/app/(dashboard)/index.tsx answer /api/users and /api/v1.2/users." },
          ],
        },
        fixture(),
      ),
    ),
    [],
  )
})

/** The fixture against its commit, after `gone` is deleted and `edits` are written. */
function compared(concepts: unknown[], gone: string[], edits: Record<string, string> = {}, files: Record<string, string> = FIXTURE, raw: Record<string, unknown> = {}) {
  const dir = writeRepo(files)
  for (const file of gone) rmSync(path.join(dir, file))
  for (const [file, text] of Object.entries(edits)) writeFileSync(path.join(dir, file), text)
  const enrichment = parseEnrichment({ schemaVersion: 1, concepts, ...raw }, dir)
  return { dir, map: (range: { base?: string } = { base: "HEAD" }) => buildRepoMap(dir, 24, enrichment, range) }
}

const statuses = (map: ReturnType<typeof buildRepoMap>) => Object.fromEntries(map.conceptual!.graph.nodes.map((node) => [node.id, node.status]))

test("against a base, a concept that only loses a file is modified, however it claims the file", () => {
  const [entry, flow, storage, model] = CONCEPTS
  const flows = { id: "flow", label: "Flow", summary: "What a run does." }
  for (const claim of [{ files: ["src/app/run.ts", "src/app/view.ts"] }, { files: ["src/app/run.ts", "src/app/v*.ts"] }]) {
    // Nothing but view.ts changes, so only the loss itself can mark flow.
    const { map } = compared([entry, { ...flow, ...claim }, storage, { ...model, files: ["src/store/types.ts", "src/types/config.ts"], modules: [] }], ["src/app/view.ts"])
    assert.deepEqual(statuses(map()), { entry: "unchanged", flow: "modified", storage: "unchanged", model: "unchanged" })
    assert.equal(map().conceptual!.graph.nodes.find((node) => node.id === "flow")?.fileCount, 1, "counts stay at head")
  }
  const { map } = compared([entry, { ...flows, modules: ["src/app"] }, { id: "rest", label: "Rest", summary: "The rest.", modules: ["src/store", "src/types"] }], ["src/app/view.ts"])
  assert.deepEqual(statuses(map()), { entry: "unchanged", flow: "modified", rest: "unchanged" })
})

test("a concept whose files are all deleted is drawn removed, with the edges it had, and counts nowhere at head", () => {
  const [entry, flow, storage, model] = CONCEPTS
  const { dir, map } = compared([entry, flow, storage, model], ["src/cli/main.ts", "src/cli/args.ts"])
  const { conceptual } = map()
  assert.deepEqual(statuses(map()), { flow: "unchanged", storage: "unchanged", model: "unchanged", entry: "removed" })
  assert.deepEqual(conceptual!.graph.edges.filter((edge) => edge.status !== "unchanged").map((edge) => [edge.id, edge.status]), [[id("entry", "flow"), "removed"]])
  assert.deepEqual(conceptual!.modules.map((module) => module.id), ["flow", "model", "storage"])
  assert.deepEqual(conceptual!.groups.map((group) => group.id), ["Core", "Model"])
  assert.ok(!JSON.stringify(conceptual!.checks).includes('"entry"'))
  // Through the CLI, which parses what it prints as the map app does.
  writeFileSync(path.join(dir, "enrich.json"), JSON.stringify({ schemaVersion: 1, concepts: [entry, flow, storage, model] }))
  const result = lighttable(["map", dir, "--base", "HEAD", "--enrich", path.join(dir, "enrich.json"), "--json"])
  assert.equal(result.code, 0, result.output)
  assert.deepEqual(statuses(parseRepoMap(JSON.parse(result.stdout), assert.fail)!), statuses(map()))
})

test("a concept can claim deleted files by exact path or by a folder module only the base has", () => {
  const rest = { id: "rest", label: "Rest", summary: "The rest.", files: ["src/app/**", "src/store/**", "src/types/**"] }
  const gone = ["src/cli/main.ts", "src/cli/args.ts"]
  for (const claim of [{ files: gone }, { modules: ["src/cli"] }]) {
    assert.deepEqual(statuses(compared([{ id: "entry", label: "Entry", summary: "Gone.", ...claim }, rest], gone).map()), { rest: "unchanged", entry: "removed" })
  }
  // Every concept can go at once.
  const all = compared([{ id: "all", label: "All", summary: "Gone.", files: ["src/**"] }], Object.keys(FIXTURE))
  assert.deepEqual(statuses(all.map()), { all: "removed" })
  assert.ok(parseRepoMap(JSON.parse(JSON.stringify(all.map())), assert.fail))
})

test("a deleted file stays with its concept when the loss folds its folder module into another", () => {
  const { map } = compared(
    [
      { id: "server", label: "Server", summary: "The server.", modules: ["src/server"] },
      { id: "web", label: "Web", summary: "The web.", modules: ["src/web"] },
    ],
    ["src/server/auth/b.ts"],
    {},
    {
      "src/server/auth/a.ts": "export const a = 1\n",
      "src/server/auth/b.ts": "export const b = 1\n",
      "src/server/main.ts": "export const main = 1\n",
      "src/web/x.ts": "export const x = 1\n",
    },
  )
  // At the base src/server splits into src/server/auth and src/server/core. At head it is one module again.
  assert.deepEqual(statuses(map()), { server: "modified", web: "unchanged" })
})

test("a wholly deleted folder belongs to no concept that claims only its siblings", () => {
  const api = { id: "api", label: "API", summary: "The API." }
  const web = { id: "web", label: "Web", summary: "The web.", modules: ["web"] }
  const packages = compared([{ ...api, modules: ["packages/api"] }, web], ["packages/old/x.ts"], { "web/app.ts": "export const app = 1\n" }, {
    "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
    "packages/api/package.json": '{ "name": "@acme/api" }',
    "packages/api/a.ts": "export const a = 1\n",
    "packages/old/package.json": '{ "name": "@acme/old" }',
    "packages/old/x.ts": "export const x = 1\n",
    "web/app.ts": 'import { x } from "../packages/old/x"\nexport const app = x\n',
  }).map()
  assert.deepEqual(statuses(packages), { api: "unchanged", web: "modified" })
  // The web imported old, never api, so no removed edge may say it did.
  assert.deepEqual(packages.conceptual!.graph.edges, [])

  const server = { "src/web/w.ts": "export const w = 1\n", ...Object.fromEntries(["auth/a", "auth/b", "jobs/a", "jobs/b", "main"].map((name) => [`src/server/${name}.ts`, "export const x = 1\n"])) }
  const auth = ["src/server/auth/a.ts", "src/server/auth/b.ts"]
  // The files beside auth are src/server/core at both ends, and none of auth's is left to join them.
  assert.deepEqual(statuses(compared([{ ...api, modules: ["src/server/core"] }], auth, {}, server).map()), { api: "unchanged" })
  // A concept that claims the folder around auth did lose it.
  assert.deepEqual(statuses(compared([{ ...api, modules: ["src/server"] }], [...auth, "src/server/jobs/a.ts", "src/server/jobs/b.ts"], {}, server).map()), { api: "modified" })

  // The limit keeps src/lib whole at the base. At head it is only b, split in two, so what is left of the old module sits in a folder a never did.
  const dir = writeRepo(Object.fromEntries(["a/1", "a/2", "b/x/1", "b/x/2", "b/y/1", "b/y/2", "c/1", "c/2"].map((name) => [`src/lib/${name}.ts`, "export const x = 1\n"])))
  for (const name of ["a/1", "a/2", "c/1", "c/2"]) rmSync(path.join(dir, `src/lib/${name}.ts`))
  const split = buildRepoMap(dir, 2, parseEnrichment({ schemaVersion: 1, concepts: [{ ...api, modules: ["src/lib/b/x", "src/lib/b/y"] }] }, dir), { base: "HEAD" })
  assert.deepEqual(statuses(split), { api: "unchanged" })
})

/** One line of code per path, with `text` for those that need their own. */
const sources = (paths: string[], text: Record<string, string> = {}) => ({ ...Object.fromEntries(paths.map((file) => [file, "export const x = 1\n"])), ...text })
const claims = (modules: Record<string, string>) => Object.entries(modules).map(([id, module]) => ({ id, label: id, summary: "One module.", modules: [module] }))

test("the source root's own module holds only the files directly in it, so a deleted folder is not its loss", () => {
  const files = sources(["src/index.ts", "src/old/x.ts"], { "src/web/w.ts": 'import { x } from "../old/x"\nexport const w = x\n' })
  const map = compared(claims({ entry: "src", web: "src/web" }), ["src/old/x.ts"], { "src/web/w.ts": "export const w = 1\n" }, files).map()
  assert.deepEqual(statuses(map), { entry: "unchanged", web: "modified" })
  assert.deepEqual(map.conceptual!.graph.edges, [], "the web never imported the entry")
  // A file directly in it is.
  assert.deepEqual(statuses(compared(claims({ entry: "src", web: "src/web" }), ["src/index.ts"], {}, sources(["src/index.ts", "src/main.ts", "src/web/w.ts"])).map()), { entry: "modified", web: "unchanged" })
})

test("a folder deleted from a module that is whole at head is that module's loss, whatever sits at the source root", () => {
  const files = sources(["src/index.ts", "src/server/main.ts", "src/server/auth/a.ts", "src/server/auth/b.ts", "src/web/w.ts"])
  const map = compared(claims({ entry: "src", server: "src/server", web: "src/web" }), ["src/server/auth/a.ts", "src/server/auth/b.ts"], {}, files).map()
  assert.deepEqual(statuses(map), { entry: "unchanged", server: "modified", web: "unchanged" })
})

test("a deleted file belongs to the innermost package, even one deleted whole", () => {
  const files = {
    "pnpm-workspace.yaml": "packages:\n  - 'packages/**'\n",
    "packages/a/package.json": '{ "name": "a" }',
    "packages/a/sub/package.json": '{ "name": "sub" }',
    ...sources(["packages/a/a.ts", "packages/a/sub/main.ts", "packages/a/sub/lib/1.ts", "packages/a/sub/lib/2.ts"]),
  }
  const part = compared(claims({ outer: "packages/a", inner: "packages/a/sub" }), ["packages/a/sub/lib/1.ts", "packages/a/sub/lib/2.ts"], {}, files).map()
  assert.deepEqual(statuses(part), { outer: "unchanged", inner: "modified" })
  const whole = compared(claims({ outer: "packages/a" }), Object.keys(files).filter((file) => file.startsWith("packages/a/sub/")), {}, files).map()
  assert.deepEqual(statuses(whole), { outer: "unchanged" })
})

test("a package that stops being a workspace still loses the file deleted from it, and the edge into it", () => {
  const files = {
    "package.json": '{ "workspaces": ["packages/*"] }',
    "packages/api/package.json": '{ "name": "api" }',
    "packages/web/package.json": '{ "name": "web" }',
    ...sources(["packages/api/a.ts", "packages/api/b.ts", "packages/api/old.ts", "packages/web/x.ts"], { "packages/web/w.ts": 'import { x } from "../api/old"\nexport const w = x\n' }),
  }
  const map = compared(claims({ api: "packages/api", web: "packages/web" }), ["packages/api/old.ts"], { "package.json": "{}", "packages/web/w.ts": "export const w = 1\n" }, files).map()
  assert.deepEqual(statuses(map), { api: "modified", web: "modified" })
  assert.deepEqual(map.conceptual!.graph.edges.map((edge) => [edge.id, edge.status]), [[id("web", "api"), "removed"]])
})

test("a module that keeps its name but narrows to the source root's own files takes no deleted folder", () => {
  // At the base src holds under 70% of the files, so it is one folder like tools. Without tools, it is the source root.
  const files = sources(["src/index.ts", "src/old/x.ts", "src/web/w.ts", "tools/1.ts", "tools/2.ts"])
  const { dir } = compared([], ["src/old/x.ts", "tools/1.ts", "tools/2.ts"], {}, files)
  // Two modules at most keep src whole at the base.
  const map = buildRepoMap(dir, 2, parseEnrichment({ schemaVersion: 1, concepts: claims({ entry: "src", web: "src/web" }) }, dir), { base: "HEAD" })
  assert.deepEqual(statuses(map), { entry: "unchanged", web: "unchanged" })
})

test("an unknown module's hint names the modules only the base has", () => {
  const { map } = compared(claims({ typo: "src/ol" }), ["src/old/x.ts"], {}, sources(["src/index.ts", "src/old/x.ts"]))
  assert.deepEqual(problems(map), ['concepts[0].modules[0]: "src/ol" is no folder module; use one of "src", "src/old"'])
  assert.deepEqual(problems(() => map({})), ['concepts[0].modules[0]: "src/ol" is no folder module; use one of "src"'])
})

test("a base keeps every claim strict: a name neither commit has, or a deleted file in two concepts, fails", () => {
  const { map } = compared(
    [
      { id: "entry", label: "Entry", summary: "Gone.", files: ["src/cli/main.ts", "src/cli/missing.ts", "src/nowhere/**"], modules: ["src/models"] },
      { id: "twice", label: "Twice", summary: "Gone too.", files: ["src/cli/m*.ts"] },
    ],
    ["src/cli/main.ts"],
  )
  const never = [
    'concepts[0].files[1]: "src/cli/missing.ts" is no source file lighttable maps (it reads TypeScript and JavaScript, and leaves out tests, declarations and stories)',
    'concepts[0].files[2]: "src/nowhere/**" matches no source file',
    'concepts[0].modules[0]: "src/models" is no folder module; use one of "src/app", "src/cli", "src/store", "src/types"',
  ]
  assert.deepEqual(problems(map), [...never, '"entry" and "twice" both claim src/cli/main.ts (deleted since the base); give each file to one concept'])
  // Without a base, a deleted file is as unknown as it ever was.
  assert.deepEqual(problems(() => map({})), [
    'concepts[0].files[0]: "src/cli/main.ts" is no source file lighttable maps (it reads TypeScript and JavaScript, and leaves out tests, declarations and stories)',
    ...never,
    'concepts[1].files[0]: "src/cli/m*.ts" matches no source file',
  ])
})
