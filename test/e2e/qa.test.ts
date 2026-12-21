import assert from "node:assert/strict"
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, FIXTURES, ROOT, qaFailure, runAsync, tempDir } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, over both fixture packets and
  over the flagship demo, from this checkout. The screenshots stay in OUT
  and DEMO_OUT for a person to look at.
*/
const OUT = process.env.LIGHTTABLE_QA_OUT ?? "/tmp/lighttable-qa-engineering"
const DEMO_OUT = process.env.LIGHTTABLE_QA_DEMO_OUT ?? "/tmp/lighttable-qa-demo"
const DEMO = path.join(ROOT, "examples", "demo")

/** Every gate SKILL.md documents, each a total in report.json's summary. */
const GATES = [
  "consoleErrors",
  "exceptions",
  "failedRequests",
  "brokenImages",
  "overflowFailures",
  "stripsCut",
  "pluralCounts",
  "contrastViolations",
  "contrastSkipped",
  "codeViewerMaxShiftPx",
  "edgeLabelOverlaps",
  "labelsOnNodes",
  "unmaskedLabels",
  "markerOverlaps",
  "nodeOverlaps",
  "edgesThroughNodes",
  "canvasesOpenClipped",
  "canvasesOpenEmpty",
  "selectionsPushOut",
  "touchTraps",
  "briefBelowFold",
  "judgmentBelowFold",
  "exampleBelowFold",
  "visualsBroken",
  "diagramsBroken",
]

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  problems: string[]
  pass: boolean
}

test("qa passes every gate in all four viewports over the fixture packets", async () => {
  rmSync(OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", FIXTURES, "--all", "--out", OUT])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.diagramsChecked, 16, "the shop's three diagrams and the billing one are drawn and checked in all four viewports")
  assert.equal(summary.briefsChecked, 12, "every fixture's brief is checked for the fold in all four viewports")
  assert.deepEqual(summary.reviews, ["acme-billing-pr7", "acme-library-pr12", "acme-shop-pr42"])

  const captures: Capture[] = [...report.pages, ...report.interactions]
  assert.equal(captures.length, summary.screenshots)
  const configs = ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"]
  for (const group of [report.pages, report.interactions] as Capture[][]) {
    const order = group.map((item) => item.config).filter((config, i) => config !== group[i - 1]?.config)
    assert.deepEqual(order, configs)
  }
  assert.equal(new Set(captures.map((capture) => capture.screenshot)).size, captures.length)
  for (const capture of captures) {
    assert.deepEqual(capture.problems, [], "a passing capture must have an empty list of problems")
    assert.ok(existsSync(capture.screenshot), `${capture.screenshot} is missing`)
    assert.deepEqual([...readFileSync(capture.screenshot).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${capture.screenshot} is not a PNG`)
  }

  const routes = (review: string) => report.pages.filter((page: Capture) => page.review === review).map((page: Capture) => page.route)
  const states = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)

  // The full packet cites every kind of view, so the rail and the captures reach each one.
  for (const route of ["#/r/acme-shop-pr42", "#/r/acme-shop-pr42/architecture", "#/r/acme-shop-pr42/journeys"]) {
    assert.ok(routes("acme-shop-pr42").includes(route), `the shop packet lacks ${route}`)
  }
  for (const state of ["architecture-database", "architecture-file-tree", "journey-canvas", "code-note", "walkthrough-visuals", "walkthrough-diagrams", "race-locked-outcome", "race-unlocked", "specimen-takeaway", "structural-filter-chips", "question-proof-static", "brief-areas-open", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "model-checks-revealed", "decision-options", "feedback-draft", "feedback-receipt", "anchor-popover"]) {
    assert.ok(states("acme-shop-pr42").includes(state), `the shop packet lacks state ${state}`)
  }
  // The sparse packet: one module and one table before, a note of every kind in the hunk the code-note state opens.
  for (const state of ["code-note", "architecture-before", "architecture-database-before", "architecture-database-table", "architecture-node", "question-proof-static", "decisions-routine-open"]) {
    assert.ok(states("acme-library-pr12").includes(state), `the sparse packet lacks state ${state}`)
  }
  const nodes = report.interactions.filter((item: Capture) => item.id === "architecture-node")
  assert.deepEqual([...new Set(nodes.map((item: Capture) => item.config))].sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const node of nodes) {
    assert.equal(node.result.inspector, "node")
    assert.ok(node.contrast?.checked > 0, `${node.review} ${node.config} checks contrast with the node inspector open`)
    assert.equal(node.contrast.violationCount, 0)
  }
  const notes = report.interactions.filter((item: Capture & { result?: { markers?: number } }) => item.review === "acme-library-pr12" && item.id === "code-note")
  assert.ok(notes.length === 4 && notes.every((item: { result?: { markers?: number } }) => item.result?.markers === 6), "the code-note state opens all six note markers")
  // The backend-only packet drops what it has no data for.
  assert.ok(!routes("acme-billing-pr7").some((route: string) => /journeys/.test(route)), "the backend-only packet shows journeys")
  assert.ok(!states("acme-billing-pr7").some((state: string) => /database|journey|file-tree|architecture-diff/.test(state)), "the backend-only packet shows a map it has no data for")
  for (const state of ["walkthrough-visuals", "backoff-exhausted", "decision-link", "trace-excerpt", "decisions"]) assert.ok(states("acme-billing-pr7").includes(state), `the billing packet lacks state ${state}`)
  // The shop's three inline maps each draw something in every viewport, and the trace excerpts open with their quote marked.
  for (const item of report.interactions.filter((capture: Capture) => capture.review === "acme-shop-pr42" && capture.id === "inline-maps")) {
    assert.deepEqual(item.result.maps.map((map: { kind: string }) => map.kind), ["system-map", "schema", "journey"], item.config)
    assert.ok(item.result.maps.every((map: { drawn: number }) => map.drawn > 0), item.config)
  }
  for (const item of report.interactions.filter((capture: Capture) => capture.id === "trace-excerpt")) assert.equal(item.result.excerptMarked, true, `${item.review} ${item.config}`)

  // Its linked node opened the code it cites, in every viewport.
  const diagrams = report.interactions.filter((item: Capture) => item.review === "acme-shop-pr42" && item.id === "walkthrough-diagrams")
  assert.equal(diagrams.length, 4)
  for (const item of diagrams) assert.deepEqual(item.result.nodeLink, { diagram: "one-refund-1", node: "D", opened: true }, item.config)

  console.log(`qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${OUT}`)
})

const BROKEN_DIAGRAM = { sections: [{ id: "flow", title: "Flow", blocks: [{ kind: "diagram", source: "flowchart LR\n  A[Client] -->", caption: "A broken diagram." }] }] }

test("a diagram pele cannot draw fails verify with its line, and with verify skipped, fails qa with its render error", async () => {
  const reviews = tempDir("qa-diagram")
  const out = tempDir("qa-diagram-out")
  const init = await runAsync(process.execPath, [CLI, "init", "acme-flow-pr1", "--dir", reviews, "--repo", "acme/flow", "--pr", "1", "--base", "1".repeat(40), "--head", "2".repeat(40)])
  assert.equal(init.code, 0, init.output)
  const packet = path.join(reviews, "acme-flow-pr1")
  // No index.tsx: lighttable loads the walkthrough from data/ itself.
  writeFileSync(path.join(packet, "data", "walkthrough.json"), JSON.stringify(BROKEN_DIAGRAM))

  const verify = await runAsync(process.execPath, [CLI, "verify", "--dir", reviews])
  assert.equal(verify.code, 1, verify.output)
  assert.match(verify.stdout, /^FAIL walkthrough section flow blocks\[0\]\.source: pele cannot draw it \(syntax\): line 2, column \d+: "A\[Client\] -->"; Expecting /m)

  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", "acme-flow-pr1", "--out", out])
  assert.equal(qa.code, 1, qaFailure(qa))
  assert.match(qa.stdout, /FAIL\s+desktop-light acme-flow-pr1 state:walkthrough-diagrams .*diagram flow-0 shows a render error/)
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  assert.equal(report.summary.diagramsChecked, 4)
  assert.equal(report.summary.diagramsBroken, 4)
  const broken = report.interactions.filter((capture: Capture) => capture.id === "walkthrough-diagrams")
  assert.deepEqual(broken.map((capture: Capture) => capture.config), ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"])
  for (const capture of broken) {
    assert.equal(capture.pass, false)
    assert.ok(capture.problems.includes("diagram flow-0 shows a render error"))
  }
  rmSync(reviews, { recursive: true, force: true })
})

/** A brief near its 130-word cap, in whole sentences. */
const FULL_BRIEF = {
  touches:
    "Acme's ledger records the money a business receives and pays out. This change lets treasury clerks correct a mistaken journal entry from the console.",
  before:
    "A clerk had to type the opposite lines by hand as a new entry. Auditors saw two unrelated entries, and systems that copied the ledger kept showing the original mistake.",
  after:
    "The ledger swaps the debits and credits in a new entry, links it to the original and sends a signed notice to subscribers. A retry with the same key returns the first reversal.",
  example: {
    kind: "story",
    setup: "Dana, a treasury clerk, booked a payment of 14,250 dollars to the wrong account.",
    before: "She typed the opposite entry by hand, and the reporting system kept showing the payment in the wrong account.",
    after: "She reverses the entry once, and the reporting system hears about it within a second.",
  },
  judgment:
    "Decide whether to send the notice during the request or use a background worker that retries until each subscriber answers. Sending it immediately is simpler, but a server restart can interrupt delivery.",
}

test("the fold gate takes a full brief on a phone, and fails one whose opening or call starts below the first screen", async () => {
  const reviews = tempDir("qa-fold")
  const out = tempDir("qa-fold-out")
  const words = (text: string) => text.split(/\s+/).length
  const briefWords = ["touches", "before", "after", "judgment"].reduce((sum, key) => sum + words(FULL_BRIEF[key as keyof typeof FULL_BRIEF] as string), 0)
  assert.ok(briefWords > 115 && briefWords <= 130, `the full brief is ${briefWords} words, near its cap`)
  // A brief whose first field alone is a 240-word wall: on a phone it pushes what was broken off the first screen, and on a desktop the call.
  const wall = { ...FULL_BRIEF, touches: Array(40).fill("The ledger service records every payment.").join(" "), before: "Clerks could not undo an entry.", after: "Clerks now can." }
  for (const [slug, brief] of [["acme-fold-pr1", FULL_BRIEF], ["acme-fold-pr2", wall]] as const) {
    const init = await runAsync(process.execPath, [CLI, "init", slug, "--dir", reviews, "--repo", "acme/ledger", "--pr", slug.slice(-1), "--base", "1".repeat(40), "--head", "2".repeat(40)])
    assert.equal(init.code, 0, init.output)
    const corePath = path.join(reviews, slug, "data", "review-core.json")
    writeFileSync(corePath, JSON.stringify({ ...JSON.parse(readFileSync(corePath, "utf8")), brief, unchecked: ["The notice was not sent to a live subscriber."] }))
  }

  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--out", out])
  assert.equal(qa.code, 1, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  type Fold = { briefLine: number; briefLimit: number; judgmentLine: number; judgmentLimit: number | null; exampleTop: number; exampleLimit: number }
  const briefs = (slug: string) => report.pages.filter((page: Capture & { fold?: Fold }) => page.route === `#/r/${slug}`) as (Capture & { fold: Fold })[]

  // This brief fits its call on the first screen even on phones, where only the opening is required.
  const full = briefs("acme-fold-pr1")
  assert.deepEqual(full.map((page) => page.config), ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"])
  for (const page of full) {
    assert.deepEqual(page.problems, [], `${page.config}: ${page.problems.join("; ")}`)
    assert.ok(page.fold.briefLine <= page.fold.briefLimit && page.fold.exampleTop <= page.fold.exampleLimit, `${page.config} ${JSON.stringify(page.fold)}`)
  }
  for (const page of full.filter((item) => item.config.startsWith("mobile-"))) assert.ok(page.fold.judgmentLimit === null && page.fold.judgmentLine <= 844, `${page.config} ${JSON.stringify(page.fold)}`)
  for (const page of full.filter((item) => item.config.startsWith("desktop-"))) assert.ok(page.fold.judgmentLimit === 900 && page.fold.judgmentLine <= 900, `${page.config} ${JSON.stringify(page.fold)}`)

  // The wall fails: its opening on a phone, and its call on a desktop.
  const fails = briefs("acme-fold-pr2").map((page) => `${page.config} ${page.problems.map((problem) => problem.replace(/\d+px down/, "Npx down")).join("; ")}`)
  assert.deepEqual(fails, [
    "desktop-light fold: the judgment's first line ends Npx down the page, past the 900px a reader sees before scrolling",
    "desktop-dark fold: the judgment's first line ends Npx down the page, past the 900px a reader sees before scrolling",
    "mobile-light fold: the brief's first line of what was broken ends Npx down the page, past the 844px a reader sees before scrolling",
    "mobile-dark fold: the brief's first line of what was broken ends Npx down the page, past the 844px a reader sees before scrolling",
  ])
  assert.equal(report.summary.briefBelowFold, 2)
  assert.equal(report.summary.judgmentBelowFold, 2)
  assert.equal(report.summary.exampleBelowFold, 0)
  rmSync(reviews, { recursive: true, force: true })
})

const WIDE_INDEX = `import { definePacket } from "@chhoumann/lighttable"

function Wide() {
  return <p className="lt-prose">See keyedItems/createDropRecovery/moveByKeyboard/handleDrop for the path.</p>
}

export const packet = definePacket({ visuals: [{ id: "wide", component: Wide }] })
`
const WIDE_WALKTHROUGH = { sections: [{ id: "wide", title: "Wide", blocks: [{ kind: "visual", slot: "wide", caption: "Wide." }] }] }

test("qa fails a phone page that Chrome widens its viewport to fit", async () => {
  const reviews = tempDir("qa-wide")
  const out = tempDir("qa-wide-out")
  const init = await runAsync(process.execPath, [CLI, "init", "acme-wide-pr1", "--dir", reviews, "--repo", "acme/wide", "--pr", "1", "--base", "1".repeat(40), "--head", "2".repeat(40)])
  assert.equal(init.code, 0, init.output)
  writeFileSync(path.join(reviews, "acme-wide-pr1", "index.tsx"), WIDE_INDEX)
  writeFileSync(path.join(reviews, "acme-wide-pr1", "data", "walkthrough.json"), JSON.stringify(WIDE_WALKTHROUGH))

  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", "acme-wide-pr1", "--out", out])
  assert.equal(qa.code, 1, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const failed = report.pages.filter((page: Capture & { overflow: { pass: boolean } }) => !page.overflow.pass)
  assert.deepEqual(
    failed.map((page: Capture) => `${page.config} ${page.route}`),
    ["mobile-light #/", "mobile-dark #/"],
  )
  // An unbreakable line makes a phone's layout viewport grow to fit it, so the page is no wider than innerWidth and only the configured 390 px shows the overflow.
  for (const page of failed) assert.ok(page.overflow.scrollWidth > 390 && page.overflow.innerWidth === page.overflow.scrollWidth, JSON.stringify(page.overflow))
  assert.match(qa.stdout, /FAIL\s+mobile-light\s+#\/\s+overflow: page \d+px wide in a 390px viewport, which Chrome widened to \d+px/)
  // The states captured on the brief overflow with it, and only on a phone.
  const overflowed = [...report.pages, ...report.interactions].filter((capture: Capture & { overflow: { pass: boolean } }) => !capture.overflow.pass)
  assert.ok(report.summary.overflowFailures >= 2 && overflowed.every((capture: Capture) => capture.config.startsWith("mobile-")), JSON.stringify(overflowed.map((capture: Capture) => capture.config)))
  rmSync(reviews, { recursive: true, force: true })
})

test("qa passes every gate in all four viewports over both demo reviews", async () => {
  rmSync(DEMO_OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", DEMO, "--all", "--out", DEMO_OUT])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(DEMO_OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.deepEqual(summary.reviews, ["acme-ledger-pr42", "acme-ledger-pr57"])
  assert.equal(summary.passed, summary.screenshots)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, 8, "both briefs are checked for the fold in all four viewports")
  const statesOf = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)
  for (const state of ["structural-filter-chips", "question-proof-static", "brief-areas-open", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "anchor-popover"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  for (const state of ["question-proof-executed", "question-proof-static", "lab-replay-200", "sim-crash-pending", "architecture-database", "walkthrough-visuals", "model-checks-revealed", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "decision-options", "feedback-draft", "feedback-receipt", "anchor-popover"]) {
    assert.ok(statesOf("acme-ledger-pr42").includes(state), `acme-ledger-pr42 lacks state ${state}`)
  }
  for (const state of ["walkthrough-visuals", "model-checks-revealed", "rollback-kept-object", "map-changed-only"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  // Three inline visuals in four viewports, each with a size and nothing past its frame; every model check answered; both trace excerpts opened.
  assert.equal(summary.visualsChecked, 12)
  assert.equal(summary.modelCheckStates, 8)
  assert.equal(summary.traceStates, 8)
  // The walkthrough's citation of the schema extraction opens its drawer, with the extracted changes open, in all four viewports: capped at the preview's 50 rows.
  const projection = report.interactions.filter((item: Capture & { result?: { rows?: number } }) => item.id === "walkthrough-projection-cite")
  assert.deepEqual(projection.map((item: Capture) => item.config).sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const item of projection) assert.equal(item.result?.rows, 50, `${item.config} shows ${item.result?.rows} change rows`)
  // The drawer lists the one rule enforce judged, whether an inline citation or the drawn schema's source opened it.
  for (const id of ["walkthrough-projection-cite", "architecture-database-source"]) {
    const opened = report.interactions.filter((item: Capture) => item.review === "acme-ledger-pr42" && item.id === id)
    assert.equal(opened.length, 4, `${id} runs in all four viewports`)
    for (const item of opened as (Capture & { result?: { rules?: number } })[]) assert.equal(item.result?.rules, 1, `${item.config} ${id} lists ${item.result?.rules} rules`)
  }
  console.log(`demo qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${DEMO_OUT}`)
})

test("qa opens, selects and returns to a hub the system map folds into its Foundation Bar, in all four viewports", async () => {
  // PR #42 with its webhook dispatcher used by three modules, so it folds: listed first, it is the node qa zooms into and selects.
  const reviews = tempDir("qa-folded-hub")
  const out = tempDir("qa-folded-hub-out")
  const packet = path.join(reviews, "acme-ledger-pr42")
  cpSync(path.join(DEMO, "acme-ledger-pr42"), packet, { recursive: true })
  const file = path.join(packet, "data", "architecture-diff.json")
  const map = JSON.parse(readFileSync(file, "utf8"))
  const webhook = map.nodes.find((node: { id: string }) => node.id === "n-webhook")
  map.nodes = [webhook, ...map.nodes.filter((node: unknown) => node !== webhook)]
  map.edges.push(
    { id: "e-http-webhook", source: "n-http", target: "n-webhook", label: "Retry endpoint", status: "added" },
    { id: "e-tx-webhook", source: "n-tx", target: "n-webhook", label: "Outbox row", status: "added" },
  )
  map.edges.find((edge: { id: string }) => edge.id === "e-post-webhook").specimenId = "wire-replay-responses"
  writeFileSync(file, JSON.stringify(map, null, 2) + "\n")
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", "acme-ledger-pr42", "--out", out])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const states = (id: string) => report.interactions.filter((item: Capture) => item.id === id)
  for (const id of ["architecture-node", "system-zoom", "system-zoom-changed", "zoom-back"]) assert.equal(states(id).length, 4, `${id} runs in all four viewports`)
  for (const item of states("architecture-node") as (Capture & { result?: { selection?: { selected?: string } } })[]) assert.equal(item.result?.selection?.selected, "n-webhook", `${item.config} selects the folded hub`)
  rmSync(reviews, { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})

test("qa over a system map written by extract --write-map: its source opens the comparison and its rules in all four viewports", async () => {
  const reviews = tempDir("qa-map")
  const out = tempDir("qa-map-out")
  const slug = "acme-map-pr1"
  const init = await runAsync(process.execPath, [CLI, "init", slug, "--dir", reviews, "--repo", "acme/map", "--pr", "1", "--base", "1".repeat(40), "--head", "2".repeat(40)])
  assert.equal(init.code, 0, init.output)
  const projections = path.join(ROOT, "test", "fixtures", "projections")
  const extract = await runAsync(process.execPath, [CLI, "extract", "--dir", reviews, "--review", slug, "--from", path.join(projections, "services.comparison.json"), "--write-map", "--enforce", path.join(projections, "ledger-enforce-base.json")])
  assert.equal(extract.code, 0, extract.output)
  // As an author would: cite the map, which lighttable loads from data/ itself, and the comparison, from an open question.
  const corePath = path.join(reviews, slug, "data", "review-core.json")
  const core = JSON.parse(readFileSync(corePath, "utf8"))
  core.openQuestions = [
    {
      id: "services-map",
      title: "The gateway drops its fax bridge and serves twelve new routes",
      summary: "Projections extracted the services at base and head, and one structural rule fails at head.",
      question: "Is retiring the fax bridge intended?",
      proof: { kind: "ci-check", name: "ci", url: "https://ci.acme.example/1", conclusion: "success", headSha: "2".repeat(40) },
      see: [{ kind: "view", view: "system" }, { kind: "projection", id: "services" }],
    },
  ]
  writeFileSync(corePath, JSON.stringify(core))

  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", slug, "--out", out])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  // A packet with no code hunks measures no code viewer shift, so the report's own verdict covers every gate it ran.
  assert.equal(report.pass, true)
  assert.deepEqual(report.summary.failed, [])
  const source = report.interactions.filter((item: Capture) => item.id === "architecture-system-source")
  assert.deepEqual(source.map((item: Capture) => item.config).sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const item of source) assert.equal((item as Capture & { result?: { rules?: number } }).result?.rules, 1, `${item.config} lists the failing rule`)
  rmSync(reviews, { recursive: true, force: true })
})
