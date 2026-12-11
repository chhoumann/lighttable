import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { Cdp, Tab, waitFor, type Viewport } from "../../src/cli/cdp.ts"
import { CLI, lighttable, ROOT, tempDir } from "../helpers.ts"

/*
  Data specimens on the built acme-ledger-pr42 brief, in Google Chrome: a
  split diff breaks out of the reading column, centered on it, while an
  HTTP exchange stacks its request over its response at the column's full
  width; on a phone both fit the column with nothing past the screen.
*/

const DEMO = path.join(ROOT, "examples", "demo")

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((file) => existsSync(file)) ?? "/usr/bin/google-chrome"
}

/** Two boxes share their left and right edges, to within the half pixel a centered layout rounds to. */
function sameEdges(a: { left: number; right: number }, b: { left: number; right: number }, what: string) {
  assert.ok(Math.abs(a.left - b.left) <= 1 && Math.abs(a.right - b.right) <= 1, `${what}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`)
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })
}

/** Edges, in CSS pixels, of the reading column, the split diff's figure and the HTTP exchange's parts. */
function layout() {
  const box = (el: Element | null | undefined) => {
    const rect = el!.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top }
  }
  const diff = document.querySelector('.wt-figure[data-block="payload"]:has(.ds-code[data-layout])')
  const http = document.querySelector(".ds-http")
  const messages = [...(http?.querySelectorAll(".ds-http-message") ?? [])]
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    column: box(document.querySelector(".wt-p")),
    diff: box(diff),
    diffHead: box(diff?.querySelector(".ds-head")),
    diffLayout: diff?.querySelector(".ds-code")?.getAttribute("data-layout"),
    http: box(http),
    messages: messages.map((message) => ({ ...box(message), role: message.querySelector(".ds-http-role")?.textContent })),
    valueLefts: [...new Set([...(http?.querySelectorAll(".ds-http-headers dd") ?? [])].map((dd) => Math.round(dd.getBoundingClientRect().left)))],
  }
}

test("a split diff breaks out of the brief's column, centered, and an HTTP exchange stacks its request over its response", async () => {
  const out = tempDir("specimens")
  const built = lighttable(["build", "--dir", DEMO, "--review", "acme-ledger-pr42", "--out", out])
  assert.equal(built.code, 0, built.output)
  const port = await freePort()
  const server: ChildProcess = spawn(process.execPath, [CLI, "preview", "--dir", DEMO, "--out", out, "--port", String(port)], { stdio: "ignore" })
  const base = `http://localhost:${port}/`
  const profile = path.join(out, "..", `${path.basename(out)}-chrome`)
  mkdirSync(profile)
  const chrome: ChildProcess = spawn(chromePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" })
  let cdp: Cdp | null = null
  try {
    await waitFor(async () => ((await fetch(base).catch(() => null))?.ok ? true : undefined), { what: "lighttable preview" })
    const active = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${active[0]}${active[1]}`)
    const tab = await Tab.open(cdp)

    const desktop: Viewport = { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" }
    await tab.configure(desktop)
    await tab.load(base)
    const wide = await tab.evaluate(layout)
    assert.equal(wide.overflow, 0, "nothing runs past the screen")
    assert.equal(wide.diffLayout, "split")
    assert.ok(wide.diff.right - wide.diff.left > wide.column.right - wide.column.left + 200, `the diff (${JSON.stringify(wide.diff)}) is wider than the column (${JSON.stringify(wide.column)})`)
    assert.ok(Math.abs(wide.column.left - wide.diff.left - (wide.diff.right - wide.column.right)) <= 1, "the diff overhangs the column equally on both sides")
    sameEdges(wide.diffHead, wide.diff, "the diff's title and tools span its edges")
    assert.deepEqual(
      wide.messages.map((message) => message.role),
      ["Request", "Response"],
    )
    assert.ok(wide.messages[0]!.top < wide.messages[1]!.top, "the request sits over the response")
    for (const message of wide.messages) sameEdges(message, wide.http, `${message.role} spans the whole frame`)
    sameEdges(wide.http, wide.column, "the exchange keeps the column's edges")
    assert.equal(wide.valueLefts.length, 1, `header values line up across request and response, at ${wide.valueLefts.join(", ")}`)

    const phone: Viewport = { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" }
    await tab.configure(phone)
    await tab.load(base)
    const narrow = await tab.evaluate(layout)
    assert.equal(narrow.overflow, 0, "nothing runs past a phone's screen")
    assert.equal(narrow.diffLayout, "stacked")
    sameEdges(narrow.diff, narrow.column, "on a phone the diff keeps the column's edges")
  } finally {
    cdp?.close()
    chrome.kill()
    server.kill()
  }
})
