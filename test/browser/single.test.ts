import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { readFileSync } from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { pathToFileURL } from "node:url"
import { components as newComponents, demo as newDemo, document as page, lighttable, ok } from "../fixture.ts"
import { Tab, waitFor } from "./chrome.ts"
import { browser, CASES, press, until } from "./session.ts"

/* A page in one file, where a reader can meet it: on disk, on a server, and in the sandbox of a host that inserts it with innerHTML. */

const session = browser()

/** What GitHub sends with the frame of an HTML artifact, and the sandbox of that frame, which a page can also have without one. */
const POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src 'none'; frame-src 'none'; media-src 'none'; form-action 'none'"

/** Inserts the page as such a host does. `then` is what else the host does with the scripts it inserted. */
const host = (html: string, then = "") => `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
  document.body.innerHTML = ${JSON.stringify(html).replaceAll("<", "\\u003c")}
  ${then}
</script></body></html>`
/** Runs them itself, as GitHub's own code does when its flag for inline scripts is on. */
const RUNS = `for (const inert of [...document.body.getElementsByTagName("script")].filter((item) => !item.type)) {
  const script = document.createElement("script")
  for (const { name, value } of inert.attributes) script.setAttribute(name, value)
  script.text = inert.text
  inert.replaceWith(script)
}`

const pages = new Map<string, { body: string; policy?: string }>()
const server = createServer((request, response) => {
  const found = pages.get(request.url!)
  response.writeHead(found ? 200 : 404, { "content-type": "text/html; charset=utf-8", ...(found?.policy && { "content-security-policy": found.policy }) }).end(found?.body)
})

/** Every way to one document, by name. */
async function ways(name: string, doc: string): Promise<Record<string, string>> {
  const file = path.join(doc, "one.html")
  assert.equal(ok(await lighttable(["build", "--dir", doc, "--single-file", "--out", file])).stderr, "")
  const html = readFileSync(file, "utf8")
  const serve = (way: string, body: string, policy?: string) => {
    pages.set(`/${name}/${way}`, { body, policy })
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}/${way}`
  }
  return {
    "from disk": pathToFileURL(file).href,
    "from a server": serve("server", html),
    "inserted in a sandbox": serve("inserted", host(html), POLICY),
    "inserted in a sandbox that runs scripts": serve("runs", host(html, RUNS), POLICY),
    "inserted in a sandbox that runs scripts late": serve("late", host(html, `setTimeout(() => { ${RUNS} }, 600)`), POLICY),
  }
}

/** Opens a page that counts how often its app starts and mounts, and holds it to having had no problem. */
async function visit(address: string, run: (tab: Tab) => Promise<void>, viewport: (typeof CASES)[number] = CASES[0]) {
  await Tab.use(session.cdp, async (tab) => {
    await tab.configure(viewport)
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
      let app
      window.starts = window.mounts = 0
      Object.defineProperty(window, "Lighttable", { get: () => app, set(next) {
        window.starts++
        app = { ...next, mount: (...args) => { window.mounts++; next.mount(...args) } }
      } })
    }` })
    await tab.load(address)
    await run(tab)
    // Longer than any host or handler here waits before it runs something.
    await tab.evaluate(() => new Promise((resolve) => setTimeout(resolve, 900)))
    assert.deepEqual(await tab.evaluate(() => {
      const { starts, mounts } = window as unknown as { starts: number; mounts: number }
      return { starts, mounts, shells: document.querySelectorAll(".lt-shell").length, left: document.querySelectorAll("script[data-lighttable], body > img").length }
    }), { starts: 1, mounts: 1, shells: 1, left: 0 })
    assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
  })
}

const WAYS = ["from disk", "from a server", "inserted in a sandbox", "inserted in a sandbox that runs scripts", "inserted in a sandbox that runs scripts late"]

describe("a page in one file", { concurrency: 4 }, () => {
  let demo: Record<string, string>
  let components: Record<string, string>
  let nasty: Record<string, string>
  const code = "<!-- <script> --> </script> </style> <~/script>"
  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const doc = page(`# Nasty\n\n<p id="raw">{String.raw\`${code}\`}</p>\n\n<Code capture="nasty" />\n\n<Html>\n<p id="p">frame</p><script>p.textContent = "</scr" + "ipt>"</script>\n</Html>\n`)
    ok(await lighttable(["capture", "--dir", doc, "--id", "nasty", "--", process.execPath, "-e", `console.log(${JSON.stringify(code)})`]))
    ;[demo, components, nasty] = await Promise.all([ways("demo", newDemo()), ways("components", newComponents()), ways("nasty", doc)])
  })
  after(() => void server.close())

  for (const way of WAYS) {
    test(`it starts once and works: ${way}`, { timeout: 60_000 }, () => visit(demo[way]!, async (tab) => {
      assert.ok(await tab.evaluate(() => document.querySelectorAll('.lt-figure[data-kind="map"] [data-node], .lt-figure .lt-node').length) > 5, "the map is drawn")
      assert.deepEqual(await tab.evaluate(() => ["16px 'Inter Variable'", "16px 'JetBrains Mono Variable'"].map((font) => document.fonts.check(font))), [true, true])

      await tab.click(".lt-cite")
      const evidence = () => tab.evaluate(() => document.querySelector<HTMLElement>(".lt-drawer[data-open]")?.innerText ?? "")
      await until("the evidence", async () => /[0-9a-f]{64}/.test(await evidence()))
      await press(tab, "Escape")
      await until("the drawer to close", async () => !(await evidence()))

      const target = await tab.evaluate(() => document.querySelector(".lt-rail li:nth-child(4) a")!.getAttribute("href")!)
      await tab.click(".lt-rail li:nth-child(4) a")
      await until("the section", () => tab.evaluate((id) => Math.abs(document.getElementById(id)!.getBoundingClientRect().top - parseFloat(getComputedStyle(document.getElementById(id)!).scrollMarginTop)) < 2, decodeURIComponent(target.slice(1))))

      const theme = () => tab.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor])
      const [name, color] = await theme()
      assert.equal(name, "light")
      await tab.click("[data-theme-toggle]")
      const [other, otherColor] = await theme()
      assert.equal(other, "dark")
      assert.notEqual(otherColor, color)
    }))

    test(`code that looks like the end of a script is text: ${way}`, () => visit(nasty[way]!, async (tab) => {
      assert.deepEqual(await tab.evaluate(() => [document.querySelector("#raw")!.textContent, document.querySelector(".lt-figure")!.textContent!.includes("<!-- <script> --> </script> </style> <~/script>")]), [code, true])
    }))
  }

  test("a sandbox follows the system's theme, and its frames have the fonts of the page", () => visit(components["inserted in a sandbox"]!, async (tab) => {
    assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), "dark")
    await tab.evaluate(() => document.querySelector("iframe")!.scrollIntoView({ block: "center" }))
    await waitFor(async () => {
      const { targetInfos } = await session.cdp.send("Target.getTargets")
      const { targetId } = targetInfos.find((item: { type: string; browserContextId: string }) => item.type === "iframe" && item.browserContextId === tab.browserContextId)
      const { sessionId } = await session.cdp.send("Target.attachToTarget", { targetId, flatten: true })
      const { result } = await session.cdp.send("Runtime.evaluate", { expression: "[...document.fonts].map((face) => face.family.replaceAll('\"', '') + ' ' + face.status).sort().join()", returnByValue: true }, sessionId)
      await session.cdp.send("Target.detachFromTarget", { sessionId })
      return result.value === "Inter Variable loaded,JetBrains Mono Variable loaded"
    }, { what: "the fonts of a frame" })
  }, CASES[1]))
})
