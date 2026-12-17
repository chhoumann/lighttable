import assert from "node:assert/strict"
import { readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { tempDir } from "../helpers.ts"

/** A click settles in two animation frames and 220 ms; a stalled one is called after the 15 s every e2e waitFor allows. */
const STALLED_MS = 15000

/*
  Chrome sometimes opens a page of its own in its default browser context,
  such as chrome://settings/help after an update. That page comes to the
  front, every other tab in the context goes hidden, and a hidden tab gets
  no animation frames, so Tab.click, which waits for two, never returns.
  A tab opened with no context given runs in one of its own, out of reach.
*/
test("a page in Chrome's default context neither hides a tab nor stalls its click", async () => {
  const profile = tempDir("browser-context")
  const chrome = startChrome(profile)
  for (const flag of ["--headless=new", "--mute-audio"]) assert.ok(chrome.spawnargs.includes(flag), `disposable Chrome missing ${flag}`)
  let cdp: Cdp | null = null
  const tabs: Tab[] = []
  try {
    const [port, endpoint] = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${port}${endpoint}`)
    const tab = await Tab.open(cdp)
    tabs.push(tab)
    await tab.configure({ id: "desktop-light", width: 800, height: 600, mobile: false, scheme: "light" })
    tab.loaded = false
    await tab.send("Page.navigate", { url: "data:text/html,<button style='margin:120px' onclick='this.dataset.presses=(+this.dataset.presses||0)+1'>Press</button>" })
    await waitFor(async () => tab.loaded, { what: "the page with the button" })
    const competitor = () => cdp!.send("Target.createTarget", { url: "about:blank" })

    // Before any input, a page comes to the front of the default context.
    await competitor()
    assert.equal(await tab.evaluate(() => document.visibilityState), "visible", "a page in Chrome's default context hid the tab")

    // Another comes to the front right after the press is released, while the click waits for its frames.
    const send = tab.send.bind(tab)
    tab.send = async (method: string, params?: object) => {
      const result = await send(method, params)
      if (method === "Input.dispatchMouseEvent" && (params as { type?: string } | undefined)?.type === "mouseReleased") await competitor()
      return result
    }
    const click = tab.click("button").then(() => true)
    click.catch(() => {}) // A stalled click rejects only when the connection closes, after the assertion below names the stall.
    let timer: ReturnType<typeof setTimeout> | undefined
    const stalled = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), STALLED_MS)))
    const finished = await Promise.race([click, stalled])
    clearTimeout(timer)
    assert.equal(finished, true, `the click had not finished after ${STALLED_MS} ms: the tab stopped getting animation frames`)
    assert.deepEqual(await tab.evaluate(() => [document.querySelector("button")!.dataset.presses, document.visibilityState]), ["1", "visible"])
  } finally {
    // The tab disposes the browser context it made; Chrome stops and its profile goes even if that close fails.
    try {
      for (const tab of tabs) await tab.close()
    } finally {
      cdp?.close()
      chrome.kill()
      await new Promise((resolve) => (chrome.exitCode === null ? chrome.once("exit", resolve) : resolve(null)))
      // Chrome's helper processes can still write the profile just after the browser exits; Node retries the removal with backoff.
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    }
  }
})
