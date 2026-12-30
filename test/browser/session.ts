import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before } from "node:test"
import { pathToFileURL } from "node:url"
import { components as newComponents, demo as newDemo, lighttable, ok } from "../fixture.ts"
import { Cdp, startChrome, stopProcess, Tab, type Viewport } from "./chrome.ts"

/*
  What every browser suite shares: one muted Chrome per file, the four viewports, and the keyboard.

  Chrome paints a 2x screen without a GPU here, so a file with its four tabs keeps more than one CPU busy.
  `npm run test:browser` runs one file for every two CPUs: with more, every frame a test waits for waits for a CPU.
*/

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

/** Waits until nothing on the page moves. */
export const still = (tab: Tab) => tab.still()

const once = <T>(make: () => T) => {
  let made: T | undefined
  return () => (made ??= make())
}
/** The two documents most tests read, one copy of each per file. A test that writes to its document takes a copy from the fixture. */
export const demo = once(newDemo)
export const components = once(newComponents)

// Tests side by side share the build of a document they share: it is up to half a second of CPU that each would take from the others.
const builds = new Map<string, Promise<unknown>>()
const built = (doc: string) => {
  if (!builds.has(doc)) builds.set(doc, lighttable(["build", "--dir", doc]).then(ok))
  return builds.get(doc)
}

/** Builds a document, opens it from disk, and holds the page to having had no problem. */
export async function opened(session: { cdp: Cdp }, doc: string, run: (tab: Tab, address: string) => Promise<void>, viewport: Viewport = CASES[0]) {
  await built(doc)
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
