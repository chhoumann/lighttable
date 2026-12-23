import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { waitFor } from "../../src/cli/cdp.ts"
import { CLI, qaFailure, ROOT, run, runAsync, tempDir } from "../helpers.ts"
import type { Capture } from "./qa-shared.ts"

/*
  lighttable qa over packets scaffolded here, most with one planted defect its gate must name.
*/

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

test("an interrupted qa closes its Chrome and removes its build", async () => {
  const reviews = tempDir("qa-interrupted")
  const out = tempDir("qa-interrupted-out")
  const temp = tempDir("qa-interrupted-tmp")
  const init = await runAsync(process.execPath, [CLI, "init", "acme-stop-pr1", "--dir", reviews, "--repo", "acme/stop", "--pr", "1", "--base", "1".repeat(40), "--head", "2".repeat(40)])
  assert.equal(init.code, 0, init.output)
  const qa = spawn(process.execPath, [CLI, "qa", "--dir", reviews, "--out", out], { env: { ...process.env, TMPDIR: temp }, stdio: "ignore" })
  const exited = new Promise<number | null>((resolve) => qa.once("exit", resolve))
  await waitFor(async () => readdirSync(out).length > 0, { what: "the first capture", timeout: 60000 })
  const chromes = () => run("ps", ["-eo", "args"]).stdout.split("\n").filter((args) => args.includes(`--user-data-dir=${temp}`)).length
  assert.ok(chromes() > 0, "qa's Chrome runs under its own temp folder")
  qa.kill("SIGTERM")
  assert.equal(await exited, 143)
  // Chrome's helper processes end a moment after the browser process qa waits for.
  await waitFor(async () => chromes() === 0, { what: "every Chrome process qa started to end" })
  assert.deepEqual(readdirSync(temp).filter((name) => name.startsWith("lighttable-qa-")), [])
})
