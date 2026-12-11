/*
  Makes the Projections fixtures with the real `projections` CLI, so the
  tests read documents Projections wrote rather than documents shaped by
  hand. lighttable itself never runs Projections; only this script does.

    PROJECTIONS=/path/to/projections \
    API_COMPATIBILITY=<projections clone>/packages/comparators/api-compatibility/api-compatibility.comparator.yaml \
    node test/fixtures/make-projections.ts

  It writes test/fixtures/projections/:
    ledger-schema.comparison.json   database/v0, acme/ledger PR #42 at its
                                    pinned base..head, read by the custom
                                    extractor in examples/fixture/projections/
    ledger-enforce-{base,head}.*    projections enforce over those two
                                    extractions: text, --json and --sarif
    pricing-api.comparison.json     api/v0 from typescript-public-api with the
                                    api-compatibility comparator, over a small
                                    package that removes two exports, adds a
                                    required parameter and adds 55 functions
    services.comparison.json        architecture/v0 from two extractions
                                    written below, where one gateway gains
                                    twelve routes
  and then strips the ledger comparison into the acme-ledger-pr42 demo with
  `lighttable extract` (run `npm run build` first). It needs git, node and
  network access for one `npm install typescript`.
*/
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const OUT = path.join(ROOT, "test/fixtures/projections")
const PROJECTIONS = process.env.PROJECTIONS ?? "projections"
/** The comparator ships in the Projections repo, not in its binary. */
const API_COMPATIBILITY = process.env.API_COMPATIBILITY
if (!API_COMPATIBILITY) throw new Error("Set API_COMPATIBILITY to api-compatibility.comparator.yaml from a clone of github.com/githubnext/projections.")
const LEDGER_SOURCES = path.join(ROOT, "examples/fixture/projections")
const PINS = JSON.parse(readFileSync(path.join(ROOT, "examples/fixture/pins.json"), "utf8")).prs["42"] as { base: string; head: string }
const GIT_ENV = { GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example", GIT_AUTHOR_DATE: "2026-12-01T09:00:00Z", GIT_COMMITTER_DATE: "2026-12-01T09:00:00Z" }

/** Runs a command; `allow` lists exit codes that are results rather than failures (enforce exits 1 on a violation). */
function run(command: string, args: string[], cwd: string, allow: number[] = [0]): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV, NO_COLOR: "1" }, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  if (!allow.includes(result.status ?? -1)) throw new Error(`${command} ${args.join(" ")} exited ${result.status}:\n${result.stderr}${result.stdout}`)
  return result.stdout
}

const scratch = mkdtempSync(path.join(tmpdir(), "lighttable-projections-"))
mkdirSync(OUT, { recursive: true })

// database/v0: acme/ledger, with the extractor and its rules copied into the clone's working tree.
const ledger = path.join(scratch, "acme-ledger")
run("node", [path.join(ROOT, "examples/fixture/build.mjs"), ledger], ROOT)
const definitions = path.join(ledger, ".github/projections")
mkdirSync(definitions, { recursive: true })
for (const file of ["ledger-schema.json", "ledger-schema.rules.yaml", "extract-sql-schema.mjs"]) copyFileSync(path.join(LEDGER_SOURCES, file), path.join(definitions, file))
const ledgerComparison = path.join(OUT, "ledger-schema.comparison.json")
writeFileSync(ledgerComparison, run(PROJECTIONS, ["compare", `${PINS.base}..${PINS.head}`, "-p", "ledger-schema", "--definition-revision", "working-tree", "--trust", "--json"], ledger))
const comparison = JSON.parse(readFileSync(ledgerComparison, "utf8"))
for (const side of ["base", "head"] as const) {
  const raw = path.join(scratch, `${side}.raw.json`)
  writeFileSync(raw, JSON.stringify(comparison[side === "base" ? "before" : "after"].extraction))
  const sarif = path.join(scratch, `${side}.sarif`)
  writeFileSync(path.join(OUT, `ledger-enforce-${side}.txt`), run(PROJECTIONS, ["enforce", "-p", "ledger-schema", "--from", raw, "--sarif", sarif], ledger, [0, 1]))
  copyFileSync(sarif, path.join(OUT, `ledger-enforce-${side}.sarif`))
  writeFileSync(path.join(OUT, `ledger-enforce-${side}.json`), run(PROJECTIONS, ["enforce", "-p", "ledger-schema", "--from", raw, "--json"], ledger, [0, 1]))
}

// api/v0: a small TypeScript package, before and after.
const api = path.join(scratch, "acme-pricing")
mkdirSync(path.join(api, "src"), { recursive: true })
mkdirSync(path.join(api, ".github/projections"), { recursive: true })
run("git", ["init", "-q", "-b", "main"], api)
writeFileSync(path.join(api, ".gitignore"), "node_modules\n")
writeFileSync(path.join(api, "package.json"), JSON.stringify({ name: "acme-pricing", version: "1.0.0", type: "module", types: "src/index.ts", exports: { ".": "./src/index.ts" } }) + "\n")
writeFileSync(
  path.join(api, "src/index.ts"),
  "export interface Quote {\n  amountCents: number\n  currency: string\n  note?: string\n}\n\nexport function quote(amountCents: number, currency: string): Quote {\n  return { amountCents, currency }\n}\n\nexport function legacyTotal(quotes: Quote[]): number {\n  return quotes.reduce((sum, q) => sum + q.amountCents, 0)\n}\n",
)
writeFileSync(
  path.join(api, ".github/projections/pricing-api.json"),
  JSON.stringify({ id: "pricing-api", title: "Pricing API", extractor: "typescript-public-api", renderer: "api", comparator: ".github/projections/api-compatibility.comparator.yaml" }) + "\n",
)
copyFileSync(API_COMPATIBILITY, path.join(api, ".github/projections/api-compatibility.comparator.yaml"))
run("git", ["add", "-A"], api)
run("git", ["commit", "-q", "-m", "base"], api)
const rates = Array.from({ length: 55 }, (_, i) => `export function rate${String(i + 1).padStart(2, "0")}(amountCents: number): number {\n  return amountCents * ${i + 1}\n}\n`)
writeFileSync(
  path.join(api, "src/index.ts"),
  ["export interface Quote {\n  amountCents: number\n  currency: string\n}\n", "export function quote(amountCents: number, currency: string, region: string): Quote {\n  return { amountCents, currency }\n}\n", ...rates].join("\n"),
)
run("git", ["commit", "-q", "-am", "head"], api)
run("npm", ["install", "--no-save", "--no-audit", "--no-fund", "typescript@5.9.3"], api)
writeFileSync(path.join(OUT, "pricing-api.comparison.json"), run(PROJECTIONS, ["compare", "HEAD~1..HEAD", "-p", "pricing-api", "--json"], api))

// architecture/v0: two extractions written here, compared as extractor output.
const services = path.join(scratch, "acme-services")
mkdirSync(path.join(services, ".github/projections"), { recursive: true })
run("git", ["init", "-q", "-b", "main"], services)
writeFileSync(
  path.join(services, ".github/projections/services.json"),
  JSON.stringify({ id: "services", title: "Services", extractor: { command: ["node", "extract.mjs"], access: "files" }, renderer: "architecture" }) + "\n",
)
run("git", ["add", "-A"], services)
run("git", ["commit", "-q", "-m", "definition"], services)
const at = (source: string, line: number) => [{ kind: "file", source, location: { line } }]
const service = (id: string, label: string, data: Record<string, unknown>, source: string) => ({ id: `service:${id}`, kind: "service", label, data, evidence: at(source, 1) })
const calls = (from: string, to: string) => ({ id: `calls:${from}->${to}`, kind: "calls", from: `service:${from}`, to: `service:${to}` })
const routes = Array.from({ length: 12 }, (_, i) => `/v1/quotes/${["create", "read", "list", "cancel", "renew", "split", "merge", "price", "tax", "export", "import", "audit"][i]}`)
const before = {
  protocolVersion: 0,
  schema: "architecture/v0",
  entities: [
    service("gateway", "Gateway", { runtime: "node22", replicas: 2 }, "services/gateway/main.ts"),
    service("quotes", "Quotes", { runtime: "node22" }, "services/quotes/main.ts"),
    service("ledger", "Ledger", { runtime: "node22" }, "services/ledger/main.ts"),
    service("fax", "Fax bridge", { runtime: "node18" }, "services/fax/main.ts"),
  ],
  relationships: [calls("gateway", "quotes"), calls("quotes", "ledger"), calls("gateway", "fax")],
}
const after = {
  protocolVersion: 0,
  schema: "architecture/v0",
  entities: [
    service("gateway", "Gateway", { runtime: "node22", replicas: 3 }, "services/gateway/main.ts"),
    service("quotes", "Quotes", { runtime: "node22" }, "services/quotes/main.ts"),
    service("ledger", "Ledger", { runtime: "node22" }, "services/ledger/main.ts"),
    ...routes.map((route, i) => ({ id: `route:${route}`, kind: "route", label: route, data: { method: i % 2 ? "GET" : "POST" }, evidence: at("services/gateway/routes.ts", 10 + i) })),
  ],
  relationships: [calls("gateway", "quotes"), calls("quotes", "ledger"), ...routes.map((route) => ({ id: `serves:${route}`, kind: "serves", from: "service:gateway", to: `route:${route}` }))],
}
writeFileSync(path.join(services, "before.json"), JSON.stringify(before))
writeFileSync(path.join(services, "after.json"), JSON.stringify(after))
writeFileSync(path.join(OUT, "services.comparison.json"), run(PROJECTIONS, ["compare", "-p", "services", "--before-extraction", "before.json", "--after-extraction", "after.json", "--json"], services))

// The demo: strip the ledger comparison into acme-ledger-pr42 with head's enforce result, whose --json form describes each rule.
console.log(
  run(
    process.execPath,
    [path.join(ROOT, "dist/cli.js"), "extract", "--dir", path.join(ROOT, "examples/demo"), "--review", "acme-ledger-pr42", "--from", ledgerComparison, "--id", "ledger-schema", "--enforce", path.join(OUT, "ledger-enforce-head.json")],
    ROOT,
  ),
)
console.log(`Wrote ${OUT}`)
