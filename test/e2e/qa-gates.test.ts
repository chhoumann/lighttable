import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { waitFor } from "../../src/cli/cdp.ts"
import { CLI, ROOT, qaFailure, run, runAsync, tempDir, type Run } from "../helpers.ts"

/*
  Packets that each trip one lighttable qa gate, beside a full brief and an
  extracted system map that must pass, all in one qa run in Google Chrome. Then
  runs where pages or states alone fail, and runs interrupted.
*/

const BROKEN_DIAGRAM = { sections: [{ id: "flow", title: "Flow", blocks: [{ kind: "diagram", source: "flowchart LR\n  A[Client] -->", caption: "A broken diagram." }] }] }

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

const WIDE_INDEX = `import { definePacket } from "@chhoumann/lighttable"

function Wide() {
  return <p className="lt-prose">See keyedItems/createDropRecovery/moveByKeyboard/handleDrop for the path.</p>
}

export const packet = definePacket({ visuals: [{ id: "wide", component: Wide }] })
`
const WIDE_WALKTHROUGH = { sections: [{ id: "wide", title: "Wide", blocks: [{ kind: "visual", slot: "wide", caption: "Wide." }] }] }

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  problems: string[]
  pass: boolean
  overflow: { pass: boolean; scrollWidth: number; innerWidth: number }
}
type Page = Capture
type Fold = { briefLine: number; briefLimit: number; judgmentLine: number; judgmentLimit: number | null; exampleTop: number; exampleLimit: number }
const CONFIGS = ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"]

/** One build and one Chrome for every packet below: each trips its own gate or passes, and no capture depends on another. */
const reviews = tempDir("qa-gates")
let qa: Run
let report: { pages: Page[]; interactions: Capture[]; summary: Record<string, number> & { failed: string[] } }
const pages = (slug: string) => report.pages.filter((page) => page.review === slug)
const captures = (slug: string) => [...pages(slug), ...report.interactions.filter((item) => item.review === slug)]

before(async () => {
  const init = async (slug: string) => {
    const made = await runAsync(process.execPath, [CLI, "init", slug, "--dir", reviews, "--repo", "acme/ledger", "--pr", slug.slice(-1), "--base", "1".repeat(40), "--head", "2".repeat(40)])
    assert.equal(made.code, 0, made.output)
  }
  const write = (slug: string, file: string, value: unknown) => writeFileSync(path.join(reviews, slug, file), typeof value === "string" ? value : JSON.stringify(value))
  const amendCore = (slug: string, fields: object) => write(slug, "data/review-core.json", { ...JSON.parse(readFileSync(path.join(reviews, slug, "data", "review-core.json"), "utf8")), ...fields })

  // No index.tsx: lighttable loads the walkthrough from data/ itself.
  await init("acme-flow-pr1")
  write("acme-flow-pr1", "data/walkthrough.json", BROKEN_DIAGRAM)

  // A brief whose first field alone is a 240-word wall: on a phone it pushes what was broken off the first screen, and on a desktop the call.
  const wall = { ...FULL_BRIEF, touches: Array(40).fill("The ledger service records every payment.").join(" "), before: "Clerks could not undo an entry.", after: "Clerks now can." }
  for (const [slug, brief] of [["acme-fold-pr1", FULL_BRIEF], ["acme-fold-pr2", wall]] as const) {
    await init(slug)
    amendCore(slug, { brief, unchecked: ["The notice was not sent to a live subscriber."] })
  }

  await init("acme-wide-pr1")
  write("acme-wide-pr1", "index.tsx", WIDE_INDEX)
  write("acme-wide-pr1", "data/walkthrough.json", WIDE_WALKTHROUGH)

  await init("acme-map-pr1")
  const projections = path.join(ROOT, "test", "fixtures", "projections")
  const extract = await runAsync(process.execPath, [CLI, "extract", "--dir", reviews, "--review", "acme-map-pr1", "--from", path.join(projections, "services.comparison.json"), "--write-map", "--enforce", path.join(projections, "ledger-enforce-base.json")])
  assert.equal(extract.code, 0, extract.output)
  // As an author would: cite the map, which lighttable loads from data/ itself, and the comparison, from an open question.
  amendCore("acme-map-pr1", {
    openQuestions: [
      {
        id: "services-map",
        title: "The gateway drops its fax bridge and serves twelve new routes",
        summary: "Projections extracted the services at base and head, and one structural rule fails at head.",
        question: "Is retiring the fax bridge intended?",
        proof: { kind: "ci-check", name: "ci", url: "https://ci.acme.example/1", conclusion: "success", headSha: "2".repeat(40) },
        see: [{ kind: "view", view: "system" }, { kind: "projection", id: "services" }],
      },
    ],
  })

  const out = tempDir("qa-gates-out")
  qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--all", "--out", out])
  assert.equal(qa.code, 1, qaFailure(qa))
  report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
})

test("the verdict lists every failed page and state, and nothing that passed", () => {
  const wide = /^mobile-(?:light|dark) acme-wide-pr1 state:/
  assert.deepEqual(report.summary.failed.filter((name) => !wide.test(name)).sort(), [
    ...CONFIGS.flatMap((config) => [`${config} #/r/acme-fold-pr2`, `${config} acme-flow-pr1 state:walkthrough-diagrams`]),
    "mobile-dark #/r/acme-wide-pr1",
    "mobile-light #/r/acme-wide-pr1",
  ].sort())
})

// The shared run fails on pages and states together, so each kind must also fail a run by itself.
for (const [what, slug, name, passes] of [
  ["pages fail and every state passes", "acme-fold-pr2", "#/", { pages: false, states: true }],
  ["a state fails and every page passes", "acme-flow-pr1", "acme-flow-pr1 state:walkthrough-diagrams", { pages: true, states: false }],
] as const) {
  test(`qa exits 1 when ${what}`, async () => {
    const out = tempDir("qa-alone-out")
    const alone = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", slug, "--out", out])
    const { pages, interactions, pass, summary } = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8")) as typeof report & { pass: boolean }
    assert.deepEqual({ pages: pages.every((item) => item.pass), states: interactions.every((item) => item.pass) }, passes, qaFailure(alone))
    assert.deepEqual(summary.failed, CONFIGS.map((config) => `${config} ${name}`))
    assert.deepEqual([pass, alone.code], [false, 1])
  })
}

test("a diagram pele cannot draw fails verify with its line, and with verify skipped, fails qa with its render error", async () => {
  const verify = await runAsync(process.execPath, [CLI, "verify", "--dir", reviews, "--review", "acme-flow-pr1"])
  assert.equal(verify.code, 1, verify.output)
  assert.match(verify.stdout, /^FAIL walkthrough section flow blocks\[0\]\.source: pele cannot draw it \(syntax\): line 2, column \d+: "A\[Client\] -->"; Expecting /m)

  assert.match(qa.stdout, /FAIL\s+desktop-light acme-flow-pr1 state:walkthrough-diagrams .*diagram flow-0 shows a render error/)
  assert.equal(report.summary.diagramsChecked, 4)
  assert.equal(report.summary.diagramsBroken, 4)
  const broken = report.interactions.filter((capture) => capture.id === "walkthrough-diagrams")
  assert.deepEqual(broken.map((capture) => capture.config), CONFIGS)
  for (const capture of broken) {
    assert.equal(capture.pass, false)
    assert.ok(capture.problems.includes("diagram flow-0 shows a render error"))
  }
})

test("the fold gate takes a full brief on a phone, and fails one whose opening or call starts below the first screen", () => {
  const words = (text: string) => text.split(/\s+/).length
  const briefWords = ["touches", "before", "after", "judgment"].reduce((sum, key) => sum + words(FULL_BRIEF[key as keyof typeof FULL_BRIEF] as string), 0)
  assert.ok(briefWords > 115 && briefWords <= 130, `the full brief is ${briefWords} words, near its cap`)
  const briefs = (slug: string) => pages(slug).filter((page) => page.route === `#/r/${slug}`) as (Page & { fold: Fold })[]

  // This brief fits its call on the first screen even on phones, where only the opening is required.
  const full = briefs("acme-fold-pr1")
  assert.deepEqual(full.map((page) => page.config), CONFIGS)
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
})

test("qa fails a phone page that Chrome widens its viewport to fit", () => {
  const failed = pages("acme-wide-pr1").filter((page) => !page.overflow.pass)
  assert.deepEqual(failed.map((page) => `${page.config} ${page.route}`), ["mobile-light #/r/acme-wide-pr1", "mobile-dark #/r/acme-wide-pr1"])
  // An unbreakable line makes a phone's layout viewport grow to fit it, so the page is no wider than innerWidth and only the configured 390 px shows the overflow.
  for (const page of failed) assert.ok(page.overflow.scrollWidth > 390 && page.overflow.innerWidth === page.overflow.scrollWidth, JSON.stringify(page.overflow))
  assert.match(qa.stdout, /FAIL\s+mobile-light\s+#\/r\/acme-wide-pr1\s+overflow: page \d+px wide in a 390px viewport, which Chrome widened to \d+px/)
  // The states captured on that brief overflow with it, and only on a phone.
  const overflowed = [...report.pages, ...report.interactions].filter((capture) => !capture.overflow.pass)
  assert.ok(overflowed.length > failed.length, "the brief's states overflow too")
  assert.equal(report.summary.overflowFailures, overflowed.length)
  for (const { review, config } of overflowed) assert.ok(review === "acme-wide-pr1" && config.startsWith("mobile-"), `${config} ${review} overflows`)
})

test("qa over a system map written by extract --write-map: its source opens the comparison and its rules in all four viewports", () => {
  for (const capture of captures("acme-map-pr1")) assert.deepEqual(capture.problems, [], `${capture.config} ${capture.route ?? capture.id}`)
  const source = report.interactions.filter((item) => item.id === "architecture-system-source") as (Capture & { result?: { rules?: number } })[]
  assert.deepEqual(source.map((item) => item.config), CONFIGS)
  for (const item of source) assert.equal(item.result?.rules, 1, `${item.config} lists the failing rule`)
})

/** What qa left in its temp folder: its build, and the Chrome profile inside it once one exists. */
const builds = (temp: string) => readdirSync(temp).filter((name) => name.startsWith("lighttable-qa-"))
const profileFiles = (temp: string) => builds(temp).map((name) => path.join(temp, name, "chrome")).flatMap((profile) => (existsSync(profile) ? readdirSync(profile) : []))
function chromes(temp: string): number {
  const ps = run("ps", ["-eo", "args"])
  assert.equal(ps.code, 0, ps.output)
  return ps.stdout.split("\n").filter((args) => args.includes(`--user-data-dir=${temp}`)).length
}

/** Under the 15 s qa allows Chrome to write its port, so a run that waits that out fails. */
const EXIT_MS = 10000

for (const [what, reached, signal, code, group] of [
  ["from the start of its build", (temp: string) => builds(temp).length > 0, "SIGTERM", 143, false],
  // As Ctrl+C in a terminal does, which ends Chrome before it writes its port.
  ["with its process group while Chrome starts", (temp: string) => profileFiles(temp).length > 0, "SIGINT", 130, true],
  ["while it captures", (temp: string, out: string) => readdirSync(out).length > 0 && chromes(temp) > 0, "SIGTERM", 143, false],
] as const) {
  test(`qa interrupted repeatedly ${what} closes its Chrome and removes its build`, async () => {
    const out = tempDir("qa-interrupted-out")
    const temp = tempDir("qa-interrupted-tmp")
    // A process group of its own, so its signals never reach the tests and the teardown can end all of it.
    // Deliver one last real signal during process.exit(), a window the polling loop can miss.
    const lastSignal = `data:text/javascript,process.once('exit', () => process.kill(process.pid, '${signal}'))`
    const child = spawn(process.execPath, ["--import", lastSignal, CLI, "qa", "--dir", reviews, "--review", "acme-fold-pr1", "--out", out], { env: { ...process.env, TMPDIR: temp }, stdio: "ignore", detached: true })
    const pid = child.pid!
    try {
      await waitFor(async () => reached(temp, out), { what: `qa ${what}`, timeout: 30000, interval: 5 })
      await waitFor(async () => {
        if (child.exitCode !== null || child.signalCode !== null) return true
        process.kill(group ? -pid : pid, signal)
      }, { what: "qa to exit", timeout: EXIT_MS, interval: 50 })
      assert.deepEqual([child.exitCode, child.signalCode], [code, null])
      // Chrome's helper processes end a moment after the browser process qa waits for.
      await waitFor(async () => chromes(temp) === 0, { what: "every Chrome process qa started to end" })
      assert.deepEqual(builds(temp), [])
    } finally {
      try {
        process.kill(-pid, "SIGKILL")
      } catch {
        // Nothing of qa is left to end, as it should be.
      }
    }
  })
}
