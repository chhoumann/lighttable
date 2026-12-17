import assert from "node:assert/strict"
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { ROOT, tempDir } from "../helpers.ts"

test("the built website shows the packaged version and opens the demo hub and PR 42", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website")
  const chrome = startChrome(profile)
  t.after(() => { chrome.kill() })
  for (const flag of ["--use-mock-keychain", "--mute-audio", "--password-store=basic"]) {
    assert.ok(chrome.spawnargs.includes(flag), `disposable Chrome missing ${flag}`)
  }
  const [port, endpoint] = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n"), { what: "Chrome DevTools" })
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${endpoint}`)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)
  // The tab disposes the browser context it made before the hooks above close CDP and Chrome.
  try {
    const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))
    for (const mobile of [false, true]) {
      const id = mobile ? "mobile" : "desktop"
      await tab.configure({ id, mobile, width: mobile ? 390 : 1440, height: mobile ? 844 : 900, scheme: mobile ? "dark" : "light" })
      tab.loaded = false
      await tab.send("Page.navigate", { url: base })
      await waitFor(async () => tab.loaded, { what: "landing page" })
      await tab.evaluate(async () => {
        await document.fonts.ready
        await Promise.all([...document.images].map((image) => {
          image.loading = "eager"
          return image.decode()
        }))
      })
      if (process.env.LIGHTTABLE_QA_OUT) {
        mkdirSync(process.env.LIGHTTABLE_QA_OUT, { recursive: true })
        await tab.screenshot(path.join(process.env.LIGHTTABLE_QA_OUT, `website-${id}.png`), { fullPage: true })
      }
      assert.equal(await tab.evaluate(() => document.querySelector(".version")?.textContent), `v${version}`)
      assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} landing page overflows`)
      const [hub, review] = await tab.evaluate(() => ["a.nav-link", "a[data-tab-link]"].map((selector) => document.querySelector<HTMLAnchorElement>(selector)!.href))
      assert.equal(hub, `${base}demo/`)
      assert.equal(review, `${hub}#/r/acme-ledger-pr42/`)
      await tab.load(hub)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector("[data-review-hub]"))))
      await tab.load(review)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector('[data-question="signing-key-default"]') && document.querySelector('[data-decision="mirror-entry"]'))))
      assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
    }
  } finally {
    await tab.close()
  }
})
