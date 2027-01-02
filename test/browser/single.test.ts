import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { readFileSync } from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { pathToFileURL } from "node:url"
import { demo as newDemo, document as page, lighttable, ok, write } from "../fixture.ts"
import { svg } from "../images.ts"
import { Tab } from "./chrome.ts"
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

/** Runs copies of them, and leaves the ones it inserted where they are. */
const COPIES = `for (const inert of scripts) {
  const script = document.createElement("script")
  for (const { name, value } of inert.attributes) script.setAttribute(name, value)
  script.text = inert.text
  document.body.append(script)
}`
const FOUND = 'const scripts = [...document.body.getElementsByTagName("script")]'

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
    "inserted in a sandbox that runs copies": serve("copies", host(html, `${FOUND}; ${COPIES}`), POLICY),
    "inserted in a sandbox that runs copies late": serve("late-copies", host(html, `${FOUND}; setTimeout(() => { ${COPIES} }, 600)`), POLICY),
  }
}

/** Opens a page that counts how often its theme is set up, and its app starts and mounts, and holds it to having had no problem. */
async function visit(address: string, run: (tab: Tab) => Promise<void>, viewport: (typeof CASES)[number] = CASES[0]) {
  await Tab.use(session.cdp, async (tab) => {
    await tab.configure(viewport)
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
      let app
      window.themes = window.starts = window.mounts = 0
      const media = window.matchMedia
      // Only the theme script asks this.
      window.matchMedia = (query) => (query.includes("prefers-color-scheme") && window.themes++, media(query))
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
      const { themes, starts, mounts } = window as unknown as { themes: number; starts: number; mounts: number }
      return { themes, starts, mounts, shells: document.querySelectorAll(".lt-shell").length, left: document.querySelectorAll("script[data-lighttable], body > img").length }
    }), { themes: 1, starts: 1, mounts: 1, shells: 1, left: 0 })
    assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
  })
}

const WAYS = ["from disk", "from a server", "inserted in a sandbox", "inserted in a sandbox that runs scripts", "inserted in a sandbox that runs scripts late", "inserted in a sandbox that runs copies", "inserted in a sandbox that runs copies late"]

describe("a page in one file", { concurrency: 4 }, () => {
  let demo: Record<string, string>
  let framed: Record<string, string>
  let nasty: Record<string, string>
  const drawing = svg('viewBox="0 0 480 160"', '<path d="M0 0h480v160H0z"/>')
  // And the name of an image of the page, which is no image where evidence says it.
  const code = `<!-- <script> --> </script> </style> <~/script> pub/media/${createHash("sha256").update(drawing).digest("hex").slice(0, 10)}.svg`
  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const doc = page(`# Nasty\n\n<p id="raw">{String.raw\`${code}\`}</p>\n\n<Code capture="nasty" />\n\n<Html>\n<p id="p">frame</p><script>p.textContent = "</scr" + "ipt>"</script>\n</Html>\n\n![Ink](ink.svg)\n`)
    write(doc, { "ink.svg": drawing })
    ok(await lighttable(["capture", "--dir", doc, "--id", "nasty", "--", process.execPath, "-e", `console.log(${JSON.stringify(code)})`]))
    const frame = page(`# Framed\n\n<Html>\n<p>frame</p><script>setInterval(() => parent.postMessage({ fonts: [...document.fonts].map((face) => face.family.replaceAll('"', "") + " " + face.status).sort().join() || "none" }, "*"), 100)</script>\n</Html>\n`)
    ;[demo, framed, nasty] = await Promise.all([ways("demo", newDemo()), ways("framed", frame), ways("nasty", doc)])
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
      assert.deepEqual(await tab.evaluate(() => [document.querySelector("#raw")!.textContent, document.querySelector(".lt-figure")!.textContent!.includes(document.querySelector("#raw")!.textContent!)]), [code, true])
    }))
  }

  test("a drawing it holds opens as large as the window lets it", () => visit(nasty["inserted in a sandbox"]!, async (tab) => {
    await tab.click('.lt-zoom[aria-label="Enlarge: Ink"]')
    await until("the lightbox", () => tab.evaluate(() => (document.querySelector("dialog[open] img")?.getBoundingClientRect().width ?? 0) > 1300))
  }))

  for (const way of ["from a server", "inserted in a sandbox"]) {
    test(`its frames have the fonts of the page, which follows the system's theme: ${way}`, () => visit(framed[way]!, async (tab) => {
      assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), "dark")
      // The frame tells, because Chrome gives one inside a sandbox no target of its own to ask.
      await until("the fonts of the frame", () => tab.evaluate(() => new Promise<boolean>((resolve) => {
        addEventListener("message", ({ data }) => { if (data?.fonts) resolve(data.fonts === "Inter Variable loaded,JetBrains Mono Variable loaded") })
      })))
    }, CASES[1]))
  }
})
