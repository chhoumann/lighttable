import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before } from "node:test"
import { pathToFileURL } from "node:url"
import { lighttable, ok } from "../fixture.ts"
import { Cdp, startChrome, stopProcess, Tab } from "./chrome.ts"

/* What every browser suite shares: one muted Chrome per file, the four viewports, and the keyboard. */

export const CASES = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
] as const
export const SHOTS = process.env.LIGHTTABLE_SHOTS

/** Starts Chrome before this file's tests and stops it after them. */
export function browser(): { cdp: Cdp } {
  const session = {} as { cdp: Cdp }
  let chrome: ReturnType<typeof startChrome>
  let profile: string
  before(async () => {
    if (SHOTS) mkdirSync(SHOTS, { recursive: true })
    profile = mkdtempSync(path.join(tmpdir(), "lighttable-chrome-"))
    chrome = startChrome(profile)
    assert.ok(chrome.spawnargs.includes("--mute-audio"))
    session.cdp = await Cdp.connectToProfile(profile)
  })
  after(async () => {
    session.cdp?.close()
    await stopProcess(chrome)
    rmSync(profile, { recursive: true, force: true })
  })
  return session
}

const KEYS = { Tab: 9, Enter: 13, Escape: 27, " ": 32 }
export const SHIFT = 8
export async function press(tab: Tab, key: keyof typeof KEYS, modifiers = 0) {
  // A real button acts on the character, not the key.
  const text = { Enter: "\r", " ": " " }[key as string]
  for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key, ...(type === "keyDown" && text && { text }), code: key === " " ? "Space" : key, windowsVirtualKeyCode: KEYS[key], modifiers })
}

/** A click aims only once nothing is moving. Making room for the drawer draws every figure again, which a busy machine takes its time over. An edge fade follows its scroller, not the clock, and never finishes. */
export const still = (tab: Tab) => tab.evaluate(async () => {
  const place = () => [scrollY, ...Object.values(document.querySelector(".lt-article")?.getBoundingClientRect().toJSON() ?? {})].join()
  for (let quiet = 0, last = ""; quiet < 8; last = place()) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    quiet = place() === last ? quiet + 1 : 0
  }
  await Promise.allSettled(document.getAnimations().filter((item) => item.timeline === document.timeline).map((item) => item.finished))
})

/** Builds a document, opens it from disk, and holds the page to having had no problem. */
export async function opened(session: { cdp: Cdp }, doc: string, run: (tab: Tab, address: string) => Promise<void>, viewport: (typeof CASES)[number] = CASES[0]) {
  ok(await lighttable(["build", "--dir", doc]))
  const address = pathToFileURL(path.join(doc, "dist/index.html")).href
  const tab = await Tab.open(session.cdp)
  try {
    await tab.configure(viewport)
    await tab.load(address)
    await run(tab, address)
    assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
  } finally {
    await tab.close()
  }
}
