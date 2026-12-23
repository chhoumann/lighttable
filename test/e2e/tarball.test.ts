import assert from "node:assert/strict"
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { FIXTURES, ROOT, run, runAsync, tempDir, writeRepo } from "../helpers.ts"

/*
  The package as a user gets it: packed, installed from the tarball alone
  into a fresh directory outside this repo, once with npm and once with
  pnpm's strict layout, then driven through npx.
*/

const BASE = "a".repeat(40)
const HEAD = "b".repeat(40)

let tarball = ""

before(() => {
  const dest = tempDir("pack")
  // test:e2e has just built dist/, and prepack would delete it under the test files running beside this one. check:pack runs prepack.
  const pack = run("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dest])
  assert.equal(pack.code, 0, pack.output)
  const report = JSON.parse(pack.stdout)[0]
  const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string }
  assert.equal(report.filename, `chhoumann-lighttable-${version}.tgz`)
  tarball = path.join(dest, report.filename)
  console.log(`packed ${report.filename}: ${report.size} bytes, ${report.unpackedSize} unpacked, ${report.files.length} files`)
})

test("the unpacked tarball passes the clean scan and names no local path", () => {
  const dir = tempDir("unpacked")
  const untar = run("tar", ["xzf", tarball, "-C", dir])
  assert.equal(untar.code, 0, untar.output)
  const scan = run(process.execPath, [path.join(ROOT, "scripts", "check-clean.ts"), "--dir", path.join(dir, "package")])
  assert.equal(scan.code, 0, scan.output)
  const home = path.dirname(path.dirname(ROOT))
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(at, entry.name)) : [path.join(at, entry.name)]))
  for (const file of walk(path.join(dir, "package")).filter((name) => /\.(?:js|ts|css|html|json|md)$/.test(name))) {
    assert.ok(!readFileSync(file, "utf8").includes(home), `${path.relative(dir, file)} names ${home}`)
  }
})

/** Files a user would have had to write for a hand-made Vite app. */
function configLeftovers(dir: string): string[] {
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((entry) =>
      entry.name === "node_modules" ? [] : entry.isDirectory() ? walk(path.join(at, entry.name)) : [path.relative(dir, path.join(at, entry.name))],
    )
  return walk(dir).filter((file) => /(?:^|\/)(?:vite\.config\.[cm]?[jt]s|index\.html|main\.tsx)$/.test(file))
}

function builtText(dir: string): string {
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(at, entry.name)) : [path.join(at, entry.name)]))
  return walk(dir)
    .filter((file) => /\.(?:html|js|css)$/.test(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n")
}

async function consumerFlow(manager: "npm" | "pnpm") {
  const consumer = tempDir(`consumer-${manager}`)
  const out = tempDir(`out-${manager}`)
  assert.ok(!consumer.startsWith(ROOT), "the consumer must sit outside this repo")
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: `consumer-${manager}`, private: true }, null, 2))
  const install = manager === "npm" ? run("npm", ["install", "--no-audit", "--no-fund", tarball], { cwd: consumer }) : run("pnpm", ["add", tarball], { cwd: consumer })
  assert.equal(install.code, 0, install.output)
  const pkg = JSON.parse(readFileSync(path.join(consumer, "package.json"), "utf8"))
  assert.deepEqual(Object.keys(pkg.dependencies), ["@chhoumann/lighttable"])
  if (manager === "pnpm") assert.ok(!existsSync(path.join(consumer, "node_modules", "react")), "pnpm's strict layout must not hoist react next to the consumer")

  const npx = (args: string[]) => run(manager === "npm" ? "npx" : "pnpm", manager === "npm" ? ["lighttable", ...args] : ["exec", "lighttable", ...args], { cwd: consumer })

  const init = npx(["init", "acme-api-pr3", "--repo", "acme/api", "--pr", "3", "--base", BASE, "--head", HEAD])
  assert.equal(init.code, 0, init.output)
  if (manager === "npm") {
    assert.match(init.stdout, /^Next: npx lighttable dev --review acme-api-pr3$/m)
    const readme = readFileSync(path.join(consumer, ".lighttable/acme-api-pr3/README.md"), "utf8")
    assert.match(readme, /^npx lighttable verify --review acme-api-pr3 /m)
  }
  // A fresh packet is held to a written brief before it verifies.
  const empty = npx(["verify"])
  assert.equal(empty.code, 1, empty.output)
  assert.match(empty.stdout, /FAIL brief\.touches is empty/)

  cpSync(path.join(FIXTURES, "acme-billing-pr7"), path.join(consumer, ".lighttable", "acme-billing-pr7"), { recursive: true })
  const verify = npx(["verify", "--review", "acme-billing-pr7"])
  assert.equal(verify.code, 0, verify.output)
  assert.match(verify.stdout, /verify acme-billing-pr7: PASS/)
  const hub = npx(["build", "--out", path.join(out, "hub")])
  assert.equal(hub.code, 0, hub.output)
  assert.ok(existsSync(path.join(out, "hub", "index.html")))
  const hubText = builtText(path.join(out, "hub"))
  assert.ok(hubText.includes("acme/api #3") && hubText.includes("Retry failed invoice emails with backoff"), "the hub lacks a packet")
  assert.ok(!/agentation|dev-annotations/i.test(hubText), "the installed package's build holds the dev-only Agentation toolbar")

  const alone = npx(["build", "--review", "acme-api-pr3", "--out", path.join(out, "alone")])
  assert.equal(alone.code, 0, alone.output)
  const aloneText = builtText(path.join(out, "alone"))
  assert.ok(aloneText.includes("acme/api #3"))
  for (const text of ["Retry failed invoice emails with backoff", "acme/billing", "Fail every attempt"]) assert.ok(!aloneText.includes(text), `the standalone build holds "${text}"`)

  // The map reads a repo with oxc's native parser and resolver, which an installed lighttable brings as dependencies.
  const mapped = writeRepo({ "src/app/main.ts": 'import { store } from "../store/db"\nexport const main = store\n', "src/store/db.ts": "export const store = 1\n" })
  const json = npx(["map", mapped, "--json"])
  assert.equal(json.code, 0, json.output)
  assert.deepEqual(JSON.parse(json.stdout).graph.edges.map((edge: { source: string; target: string }) => [edge.source, edge.target]), [["src/app", "src/store"]])
  const site = npx(["map", mapped, "--out", path.join(out, "map")])
  assert.equal(site.code, 0, site.output)
  assert.ok(existsSync(path.join(out, "map", "index.html")))
  assert.ok(!/agentation|dev-annotations/i.test(builtText(path.join(out, "map"))), "the installed package's map build holds the dev-only Agentation toolbar")

  assert.deepEqual(configLeftovers(consumer), [])

  // npm hoists one React beside the consumer; pnpm's strict layout is the one that can split it, so the browser runs there.
  if (manager === "npm") return
  // A real browser: the billing visual keeps React state and cites code, which fails unless it shares one React and one lighttable with the shell.
  const qa = await runAsync("pnpm", ["exec", "lighttable", "qa", "--review", "acme-billing-pr7", "--out", path.join(out, "qa")], { cwd: consumer })
  assert.equal(qa.code, 0, qa.output)
  const report = JSON.parse(readFileSync(path.join(out, "qa", "report.json"), "utf8"))
  assert.equal(report.pass, true)
  assert.equal(report.summary.consoleErrors, 0)
  // decision-link follows a Cite of a decision, which scrolls the brief in this standalone build with no #/r/<slug> prefix.
  for (const state of ["backoff-exhausted", "decision-link"]) {
    assert.ok(report.interactions.some((item: { id: string; pass: boolean; result?: { expected?: boolean } }) => item.id === state && item.pass && item.result?.expected === true), `${state} did not pass`)
  }
  // The backend-only packet drops the views it has no data for, and keeps the rest.
  assert.ok(!report.pages.some((page: { route: string }) => /journeys|architecture/.test(page.route)), "the backend-only packet shows a page it has no data for")
  const states = report.interactions.map((item: { id: string }) => item.id)
  assert.ok(!states.some((state: string) => /database|journey|file-tree|architecture/.test(state)), "the backend-only packet shows a map it has no data for")
  for (const state of ["walkthrough-visuals", "walkthrough-diagrams", "trace-excerpt", "decisions"]) assert.ok(states.includes(state), `the billing packet lacks state ${state}`)
  // Its one diagram and its brief are measured in all four viewports.
  assert.deepEqual([report.summary.diagramsChecked, report.summary.briefsChecked], [4, 4])
  console.log(`${manager}: qa ${report.summary.passed}/${report.summary.screenshots} captures pass`)
}

test("installed from the tarball with npm, init, verify, build and map work with no config", async () => {
  await consumerFlow("npm")
})

test("installed from the tarball with pnpm's strict layout, init, verify, build and qa work with no config", async () => {
  await consumerFlow("pnpm")
})
