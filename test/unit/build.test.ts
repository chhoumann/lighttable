import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { CLI, FIXTURES, lighttable, ROOT, tempDir } from "../helpers.ts"

/*
  The fixture packets, run from this checkout with the reviews dir inside
  the repo: the layout where "@chhoumann/lighttable" must resolve to this package.
*/

function builtText(dir: string): string {
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(at, entry.name)) : [path.join(at, entry.name)]))
  return walk(dir)
    .filter((file) => /\.(?:html|js|css)$/.test(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n")
}

function assets(dir: string): string[] {
  return readdirSync(path.join(dir, "assets"))
}

const SHOP = ["Refund part or all of a paid order", "acme/shop", "refund-walkthrough", "Two refunds of one order"]
const BILLING = ["Retry failed invoice emails with backoff", "acme/billing", "Fail every attempt"]

test("every fixture packet passes verify", () => {
  const result = lighttable(["verify", "--dir", FIXTURES])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /verify acme-billing-pr7: PASS/)
  assert.match(result.stdout, /verify acme-library-pr12: PASS/)
  assert.match(result.stdout, /verify acme-shop-pr42: PASS/)
  assert.match(result.stdout, /All 3 packets pass/)
})

test("build makes the hub of every packet, and --review one review that holds no other packet", () => {
  const out = tempDir("build")
  const hub = lighttable(["build", "--dir", FIXTURES, "--out", path.join(out, "hub")])
  assert.equal(hub.code, 0, hub.output)
  const hubText = builtText(path.join(out, "hub"))
  for (const text of [...SHOP, ...BILLING]) assert.ok(hubText.includes(text), `the hub lacks "${text}"`)
  assert.match(readFileSync(path.join(out, "hub", "index.html"), "utf8"), /src="\.\/assets\/index-[\w-]+\.js"/, "the hub's base must be relative")

  const billing = lighttable(["build", "--dir", FIXTURES, "--review", "acme-billing-pr7", "--out", path.join(out, "billing")])
  assert.equal(billing.code, 0, billing.output)
  const billingText = builtText(path.join(out, "billing"))
  for (const text of BILLING) assert.ok(billingText.includes(text), `the billing build lacks "${text}"`)
  for (const text of SHOP) assert.ok(!billingText.includes(text), `the billing build holds the shop packet's "${text}"`)
  assert.deepEqual(
    assets(path.join(out, "billing")).filter((file) => file.endsWith(".png")),
    [],
  )

  const shop = lighttable(["build", "--dir", FIXTURES, "--review", "acme-shop-pr42", "--out", path.join(out, "shop")])
  assert.equal(shop.code, 0, shop.output)
  const shopText = builtText(path.join(out, "shop"))
  for (const text of BILLING) assert.ok(!shopText.includes(text), `the shop build holds the billing packet's "${text}"`)
  // Every screen is keyed by its file name; Vite inlines the small 1x ones as data URLs and emits the 2x ones as files.
  for (const screen of ["j1-01-order-page", "j1-02-refund-dialog", "j1-03-refund-sent", "j1-04-refund-declined"]) {
    assert.ok(shopText.includes(`"${screen}.png"`) && shopText.includes(`"${screen}@2x.png"`), `the shop build lacks screen ${screen}`)
    assert.ok(assets(path.join(out, "shop")).some((file) => file.startsWith(`${screen}@2x-`) && file.endsWith(".png")), `the shop build lacks ${screen}@2x as a file`)
  }
  assert.ok(!billingText.includes("j1-01-order-page"), "the billing build holds the shop packet's screens")
  rmSync(out, { recursive: true, force: true })
})

test("an index.tsx that loads data itself and leaves a file out fails verify, which the build would otherwise drop without a word", () => {
  // The reproduction: demo pr42 with an index.tsx that imports every data file but its database schema.
  const reviews = tempDir("drift")
  const packet = path.join(reviews, "acme-ledger-pr42")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr42"), packet, { recursive: true })
  const definePacketEntry = readFileSync(path.join(packet, "index.tsx"), "utf8")
  const loaded = ["data-specimens", "journey-graph", "receipts", "review-core", "walkthrough"]
  writeFileSync(
    path.join(packet, "index.tsx"),
    definePacketEntry
      .replace('import { definePacket } from "@chhoumann/lighttable"', `import { defineReview, fromDataPack } from "@chhoumann/lighttable"\n${loaded.map((file, i) => `import d${i} from "./data/${file}.json"`).join("\n")}`)
      .replace("export const packet = definePacket({", "export const review = defineReview({\n  ...fromDataPack({ specimens: d0, journeys: d1, receipts: d2, core: d3, walkthrough: d4 }),"),
  )
  const schema = JSON.parse(readFileSync(path.join(packet, "data", "database-schema.json"), "utf8")).summary as string
  const built = (out: string) => {
    const result = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr42", "--out", out])
    assert.equal(result.code, 0, result.output)
    return builtText(out)
  }

  const drifted = lighttable(["verify", "--dir", reviews])
  assert.equal(drifted.code, 1, drifted.output)
  assert.match(drifted.stdout, /^FAIL data\/database-schema\.json exists but index\.tsx does not import it, so the built review never shows it; pass it to fromDataPack as databaseSchema, or switch index\.tsx to definePacket and let lighttable load data\/ itself$/m)
  assert.match(drifted.stdout, /^verify acme-ledger-pr42: 1 failure$/m)
  assert.ok(!built(path.join(reviews, "out-drifted")).includes(schema), "the drifted build still shows the schema, so the gate guards nothing")

  // With definePacket, lighttable loads every data file itself, and the schema is back.
  writeFileSync(path.join(packet, "index.tsx"), definePacketEntry)
  assert.doesNotMatch(lighttable(["verify", "--dir", reviews]).stdout, /does not import it/)
  assert.ok(built(path.join(reviews, "out-loaded")).includes(schema), "the definePacket build lacks the database schema")
  rmSync(reviews, { recursive: true, force: true })
})

test("a build carries Shiki's JSON grammar and JavaScript engine, and none of the grammars, themes or engines it never loads", () => {
  const out = tempDir("build-shiki")
  const result = lighttable(["build", "--dir", FIXTURES, "--out", out])
  assert.equal(result.code, 0, result.output)
  const chunks = assets(out).filter((file) => file.endsWith(".js"))
  const named = (name: string) => chunks.filter((file) => file.startsWith(`${name}-`))
  for (const kept of ["json", "engine-javascript"]) assert.equal(named(kept).length, 1, `the build lacks Shiki's ${kept} chunk`)
  // A sample of what @pierre/diffs would otherwise pull in: other grammars, stock themes, its Highlights backend, the WASM engine.
  const dropped = ["typescript", "python", "cpp", "emacs-lisp", "github-dark", "andromeeda", "highlights", "wasm"].flatMap(named)
  assert.deepEqual(dropped, [], "the build ships highlighter chunks no review loads")
  rmSync(out, { recursive: true, force: true })
})

test("no build holds Agentation, which only dev mounts", () => {
  // The package ships the dev-only module, so a build that bundled it would carry its code or its name.
  assert.ok(existsSync(path.join(ROOT, "dist", "app", "dev-annotations.js")), "dist/app/dev-annotations.js is missing")
  const out = tempDir("build-dev-only")
  const result = lighttable(["build", "--dir", FIXTURES, "--out", out])
  assert.equal(result.code, 0, result.output)
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(at, entry.name)) : [path.join(at, entry.name)]))
  const files = walk(out)
  assert.ok(files.length > 10, `the build wrote ${files.length} files`)
  const leaks = files.filter((file) => /agentation|dev-annotations/i.test(path.relative(out, file)) || /agentation|dev-annotations/i.test(readFileSync(file, "latin1")))
  assert.deepEqual(leaks, [], "these built files mention Agentation")
  rmSync(out, { recursive: true, force: true })
})

test("a build preloads the Latin fonts its stylesheet loads, and no font swaps in after first paint", () => {
  const out = tempDir("build-fonts")
  const result = lighttable(["build", "--dir", FIXTURES, "--review", "acme-billing-pr7", "--out", out])
  assert.equal(result.code, 0, result.output)
  const html = readFileSync(path.join(out, "index.html"), "utf8")
  const css = assets(out)
    .filter((file) => file.endsWith(".css"))
    .map((file) => readFileSync(path.join(out, "assets", file), "utf8"))
    .join("\n")
  const preloads = [...html.matchAll(/<link rel="preload" href="\.\/assets\/([^"]+\.woff2)" as="font" type="font\/woff2" crossorigin>/g)].map((match) => match[1])
  assert.deepEqual(
    preloads.map((file) => file?.replace(/-[\w-]{8}\.woff2$/, "")),
    ["inter-latin-opsz-normal", "jetbrains-mono-latin-wght-normal"],
    "index.html must preload the Latin Inter and JetBrains Mono files",
  )
  for (const file of preloads) assert.ok(css.includes(`url(./${file})`) || css.includes(`url("./${file}")`), `the stylesheet never loads the preloaded ${file}`)
  const displays = [...css.matchAll(/font-display:\s*(\w+)/g)].map((match) => match[1])
  assert.ok(displays.length > 0 && displays.every((display) => display === "optional"), `every font face must be font-display: optional, got ${displays.join(", ")}`)
  rmSync(out, { recursive: true, force: true })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })
}

async function waitFor<T>(what: string, check: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 30_000
  for (;;) {
    const value = await check().catch(() => undefined)
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

test("build points at preview, which serves the site over HTTP without a Vite warning", async () => {
  const out = path.join(tempDir("preview"), "review-dist")
  const built = lighttable(["build", "--dir", FIXTURES, "--review", "acme-billing-pr7", "--out", out])
  assert.equal(built.code, 0, built.output)
  // Browsers refuse a module script from file://, so opening index.html directly shows an empty page.
  assert.doesNotMatch(built.stdout, /Open .*index\.html/)
  assert.match(built.stdout, new RegExp(`lighttable preview --out ${out.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))

  const port = await freePort()
  const server = spawn(process.execPath, [CLI, "preview", "--out", out, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  server.stdout.on("data", (chunk) => (log += chunk))
  server.stderr.on("data", (chunk) => (log += chunk))
  try {
    const html = await waitFor("the preview server", async () => {
      const response = await fetch(`http://localhost:${port}/`)
      return response.ok ? response.text() : undefined
    })
    const script = /src="\.\/(assets\/index-[\w-]+\.js)"/.exec(html)?.[1]
    assert.ok(script, html)
    const module = await fetch(`http://localhost:${port}/${script}`)
    assert.equal(module.status, 200)
    assert.match(module.headers.get("content-type") ?? "", /javascript/)
  } finally {
    server.kill("SIGINT")
    await new Promise((resolve) => server.once("exit", resolve))
  }
  assert.doesNotMatch(log, /build\.outDir|\(!\)/, log)
})

test("dev serves the packets and picks up a packet added or removed while it runs", async () => {
  const reviews = tempDir("dev")
  cpSync(path.join(FIXTURES, "acme-billing-pr7"), path.join(reviews, "acme-billing-pr7"), { recursive: true })
  const port = await freePort()
  const dev = spawn(process.execPath, [CLI, "dev", "--dir", reviews, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  dev.stdout.on("data", (chunk) => (log += chunk))
  dev.stderr.on("data", (chunk) => (log += chunk))
  const base = `http://localhost:${port}/`
  /** The packet slugs the dev server's virtual module lists right now. */
  const listed = async () => {
    const source = await (await fetch(`${base}@id/__x00__virtual:lighttable/packets`)).text()
    return [...source.matchAll(/\bid: "([^"]+)"/g)].map((match) => match[1]).sort()
  }
  try {
    const html = await waitFor("the dev server", async () => {
      const response = await fetch(base)
      return response.ok ? response.text() : undefined
    })
    assert.match(html, /<title>lighttable<\/title>/)
    assert.deepEqual(await listed(), ["acme-billing-pr7"])

    const init = lighttable(["init", "acme-api-pr5", "--dir", reviews])
    assert.equal(init.code, 0, init.output)
    await waitFor("the new packet", async () => ((await listed()).includes("acme-api-pr5") ? true : undefined))
    assert.deepEqual(await listed(), ["acme-api-pr5", "acme-billing-pr7"])
    // A packet with no index.tsx is its data: the module imports each data file, and picks up one written later.
    assert.match(await (await fetch(`${base}@id/__x00__virtual:lighttable/packets`)).text(), /acme-api-pr5\/data\/review-core\.json/)
    writeFileSync(path.join(reviews, "acme-api-pr5", "data", "walkthrough.json"), JSON.stringify({ sections: [] }))
    await waitFor("the new data file", async () => ((await (await fetch(`${base}@id/__x00__virtual:lighttable/packets`)).text()).includes("acme-api-pr5/data/walkthrough.json") ? true : undefined))

    rmSync(path.join(reviews, "acme-api-pr5"), { recursive: true })
    await waitFor("the removed packet to drop out", async () => ((await listed()).includes("acme-api-pr5") ? undefined : true))
    assert.deepEqual(await listed(), ["acme-billing-pr7"])
  } finally {
    dev.kill("SIGINT")
    await new Promise((resolve) => dev.once("exit", resolve))
  }
  assert.ok(!existsSync(path.join(reviews, "node_modules")), `dev wrote into the reviews dir\n${log}`)
})
