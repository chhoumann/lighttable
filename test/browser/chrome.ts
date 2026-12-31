import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"

/* Headless Chrome over Node's own WebSocket: one browser, one session per tab. */

const STOP_MS = 3000
/**
 * How long Chrome gets to reach a state, and so to answer one command, which is at most one step towards a state.
 * The shortest timeout of a test is 60 s. A silent command and the two that close its tab end within 45 s, so the test
 * fails with the name of a command and not with a bare timeout.
 */
export const WAIT_MS = 15_000

export function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (process.platform === "win32") return path.join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((file) => existsSync(file)) ?? "/usr/bin/google-chrome"
}

/** Test profiles must stay silent and independent of the host keychain, even with an empty HOME. */
export function startChrome(profile: string, binary = chromePath()) {
  const chrome = spawn(binary, [
    "--headless=new",
    // Concurrent viewport windows overlap. Keep their compositors painting
    // even when a sibling window completely covers them.
    "--disable-backgrounding-occluded-windows",
    // Nothing here goes back in history, and the cache keeps a renderer process alive for each page a tab has left.
    "--disable-back-forward-cache",
    "--mute-audio",
    "--use-mock-keychain",
    "--password-store=basic",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--force-color-profile=srgb",
    // A real 2x screen. An emulated one does not reach a sandboxed frame, which then lays out at half its width.
    "--force-device-scale-factor=2",
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] })
  // Chrome's startup helpers inherit stderr. Drain it and use EOF to know when they have gone.
  chrome.stderr.resume()
  return chrome
}

/** Wait for exit before removing the profile, even when Chrome needs a hard stop. */
export async function stopProcess(child: ChildProcess | null) {
  // A failed spawn has no pid, and a process that died by signal has no exit code.
  if (!child?.pid) return
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child.once("exit", resolve))
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), STOP_MS)
    await exited
    clearTimeout(force)
  }
  // A zygote can still create the profile after Chrome exits. A stuck helper
  // can also hold the pipe forever, so close our end after the same grace period.
  const { stderr } = child
  if (stderr && !stderr.closed) {
    const force = setTimeout(() => stderr.destroy(), STOP_MS)
    await once(stderr, "close").finally(() => clearTimeout(force))
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

class Disconnected extends Error {}
class Unanswered extends Error {}

/** Holds Chrome to a deadline: a stuck page or a frozen browser keeps its socket open and says nothing. */
async function answered<T>(what: string, answer: Promise<T>, timeout = WAIT_MS): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<true>((resolve) => (timer = setTimeout(resolve, timeout, true)))
  const silent = await Promise.race([answer.then(() => false), late]).finally(() => clearTimeout(timer))
  // Thrown here and not in the timer, so the stack leads to the test.
  if (silent) throw new Unanswered(`${what}: no answer from Chrome in ${timeout / 1000} s`)
  return answer
}

export async function waitFor<T>(check: () => Promise<T>, { timeout = WAIT_MS, interval = 25, what, signal }: { timeout?: number; interval?: number; what: string; signal?: AbortSignal }): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    signal?.throwIfAborted()
    const value = await check().catch((error) => {
      // A navigation can replace an execution context. A lost socket never recovers, and a silent Chrome has had its time.
      if (error instanceof Disconnected || error instanceof Unanswered) throw error
    })
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(interval)
  }
}

// DevTools messages are external JSON; each caller reads the fields its method returns.
type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message: string }; sessionId?: string }

export class Cdp {
  #ws: WebSocket
  #closed?: Disconnected
  #id = 0
  #pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; method: string }>()
  #listeners = new Set<(message: Message) => void>()

  private constructor(ws: WebSocket) {
    this.#ws = ws
    ws.addEventListener("close", () => this.#disconnect())
    ws.addEventListener("error", () => this.#disconnect())
    ws.addEventListener("message", (event) => this.#onMessage(JSON.parse(String(event.data))))
  }

  #disconnect() {
    this.#closed ??= new Disconnected("CDP WebSocket closed")
    for (const { reject } of this.#pending.values()) reject(this.#closed)
    this.#pending.clear()
    this.#listeners.clear()
  }

  static async connectToProfile(profile: string, signal?: AbortSignal): Promise<Cdp> {
    const file = path.join(profile, "DevToolsActivePort")
    const url = await waitFor(async () => {
      // Chrome can create the file before either line is readable.
      const [port, endpoint] = (await readFile(file, "utf8")).split(/\r?\n/)
      if (!port || !/^\d+$/.test(port) || !endpoint?.startsWith("/")) return undefined
      return `ws://127.0.0.1:${port}${endpoint}`
    }, { what: "Chrome's DevTools port", signal })
    return Cdp.connect(url!)
  }

  static async connect(url: string): Promise<Cdp> {
    const cdp = new Cdp(new WebSocket(url))
    try {
      await answered(`Connecting to ${url}`, new Promise((resolve, reject) => {
        cdp.#ws.addEventListener("open", resolve, { once: true })
        const failed = () => reject(new Error(`Could not connect to ${url}`))
        cdp.#ws.addEventListener("error", failed, { once: true })
        cdp.#ws.addEventListener("close", failed, { once: true })
      }))
      return cdp
    } catch (error) {
      cdp.close()
      throw error
    }
  }

  #onMessage(message: Message) {
    if (message.id !== undefined) {
      const pending = this.#pending.get(message.id)
      if (message.error) pending?.reject(new Error(`${pending.method}: ${message.error.message}`))
      else pending?.resolve(message.result)
      return
    }
    for (const listener of this.#listeners) listener(message)
  }

  async send(method: string, params: object = {}, sessionId?: string, timeout?: number): Promise<any> {
    if (this.#ws.readyState !== WebSocket.OPEN) this.#disconnect()
    if (this.#closed) throw this.#closed
    const id = ++this.#id
    try {
      return await answered(method, new Promise((resolve, reject) => {
        this.#ws.send(JSON.stringify({ id, method, params, sessionId }))
        this.#pending.set(id, { resolve, reject, method })
      }), timeout)
    } finally {
      this.#pending.delete(id)
    }
  }

  on(listener: (message: Message) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }


  close() {
    this.#disconnect()
    this.#ws.close()
  }
}

export interface Viewport {
  id: string
  width: number
  height: number
  mobile: boolean
  scheme: "light" | "dark"
}

export interface Problems {
  consoleErrors: string[]
  exceptions: string[]
  failedRequests: string[]
}

/** Cleans up after `work`, however it ends. A dead Chrome fails the cleanup too, so when both fail the first is the one to read. */
async function cleaned<T>(work: () => Promise<T>, cleanup: () => Promise<unknown>): Promise<T> {
  let result: T
  try {
    result = await work()
  } catch (error) {
    await cleanup().catch(() => {})
    throw error
  }
  await cleanup()
  return result
}

export class Tab {
  problems: Problems = { consoleErrors: [], exceptions: [], failedRequests: [] }
  loaded = false
  #requests = new Map<string, string>()
  #unsubscribe: () => void

  readonly cdp: Cdp
  readonly sessionId: string
  readonly targetId: string
  /** The browser context the tab runs in, so a caller can scope a setting such as downloads to it. */
  readonly browserContextId: string
  /** The context the tab made for itself, which closing the tab disposes. */
  readonly #ownContext: string | undefined

  private constructor(cdp: Cdp, sessionId: string, targetId: string, browserContextId: string, ownContext: string | undefined) {
    this.cdp = cdp
    this.sessionId = sessionId
    this.targetId = targetId
    this.browserContextId = browserContextId
    this.#ownContext = ownContext
    this.#unsubscribe = cdp.on((message) => {
      if (message.sessionId !== sessionId) return
      const { method, params } = message
      if (method === "Runtime.consoleAPICalled" && params.type === "error") {
        this.problems.consoleErrors.push(params.args.map((arg: any) => arg.value ?? arg.description ?? "").join(" "))
      } else if (method === "Runtime.exceptionThrown") {
        this.problems.exceptions.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
      } else if (method === "Log.entryAdded" && params.entry.level === "error") {
        this.problems.consoleErrors.push(`${params.entry.source}: ${params.entry.text} ${params.entry.url ?? ""}`.trim())
      } else if (method === "Network.loadingFailed" || method === "Network.loadingFinished") {
        if (method === "Network.loadingFailed" && !params.canceled) this.problems.failedRequests.push(`${params.errorText} ${this.#requests.get(params.requestId) ?? params.requestId}`)
        this.#requests.delete(params.requestId)
      } else if (method === "Network.requestWillBeSent") {
        this.#requests.set(params.requestId, params.request.url)
      } else if (method === "Network.responseReceived" && params.response.status >= 400) {
        this.problems.failedRequests.push(`HTTP ${params.response.status} ${params.response.url}`)
      } else if (method === "Page.loadEventFired") {
        this.loaded = true
      }
    })
  }

  /**
   * Opens a tab in `browserContextId`, or with none given, in a context of its own that closing the tab disposes.
   * Chrome can open a page of its own in the default context, such as chrome://settings/help after an update; it comes
   * to the front, hides every other tab there and stops their animation frames, so a click waiting on them stalls.
   */
  static async open(cdp: Cdp, browserContextId?: string): Promise<Tab> {
    const own: string | undefined = browserContextId === undefined ? (await cdp.send("Target.createBrowserContext")).browserContextId : undefined
    const context = (browserContextId ?? own)!
    let tab: Tab | undefined
    try {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId: context })
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true })
      tab = new Tab(cdp, sessionId, targetId, context, own)
      // A check never writes a download into the user's own folder.
      await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: context })
      await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map((method) => tab!.send(method)))
      return tab
    } catch (error) {
      const cleanup = tab ? tab.close() : own && cdp.send("Target.disposeBrowserContext", { browserContextId: own })
      await Promise.resolve(cleanup).catch(() => {})
      throw error
    }
  }

  /** Opens a tab for `run`, and closes it after. */
  static async use<T>(cdp: Cdp, run: (tab: Tab) => Promise<T>): Promise<T> {
    const tab = await Tab.open(cdp)
    return cleaned(() => run(tab), () => tab.close())
  }

  send(method: string, params?: object): Promise<any> {
    return this.cdp.send(method, params, this.sessionId)
  }

  /** Closes the tab, and disposes the context it made for itself even when Chrome refuses the close. */
  async close() {
    this.#unsubscribe()
    await cleaned(
      () => this.cdp.send("Target.closeTarget", { targetId: this.targetId }),
      async () => this.#ownContext && this.cdp.send("Target.disposeBrowserContext", { browserContextId: this.#ownContext }),
    )
  }

  takeProblems(): Problems {
    const problems = this.problems
    this.problems = { consoleErrors: [], exceptions: [], failedRequests: [] }
    return problems
  }

  async evaluate<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    return this.evaluateWithin(WAIT_MS, fn, ...args)
  }

  /** For a function that is a long walk by itself, and not one step. */
  async evaluateWithin<A extends unknown[], R>(timeout: number, fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const expression = `(${fn})(...${JSON.stringify(args)})`
    const { result, exceptionDetails } = await this.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, this.sessionId, timeout)
    if (exceptionDetails) throw new Error(`Page evaluation failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }

  async configure(viewport: Viewport) {
    await this.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 0, mobile: viewport.mobile })
    // A phone has a touchscreen: its coarse pointer and lack of hover are what the page's touch styles answer to. An iPhone reports 5 touch points.
    await this.send("Emulation.setTouchEmulationEnabled", viewport.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: viewport.scheme }] })
  }

  async load(url: string) {
    // Force a new document even for hash-only changes. Wait for the blank
    // document so its delayed load event cannot stand in for the app's.
    for (const destination of ["about:blank", url]) {
      this.loaded = false
      const { errorText } = await this.send("Page.navigate", { url: destination })
      if (errorText) throw new Error(`Navigation to ${destination} failed: ${errorText}`)
      await waitFor(async () => this.loaded, { interval: 10, what: `load of ${destination}` })
    }
    await this.settle()
  }

  async reload() {
    this.loaded = false
    await this.send("Page.reload")
    await waitFor(async () => this.loaded, { interval: 10, what: "the reload" })
    await this.settle()
  }

  /** Fonts loaded and the app mounted, then two frames and a beat for transitions. */
  async settle() {
    await waitFor(() => this.evaluate(() => document.fonts.status === "loaded" && document.querySelector(".lt-article") !== null), { interval: 25, what: "the page to settle" })
    await this.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 250)))))
  }

  async screenshot(file: string) {
    // The same pixels in a larger file, for about 60% of the CPU time.
    const { data } = await this.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })
    await writeFile(file, Buffer.from(data, "base64"))
  }

  /** Until nothing moves. Making room for the drawer draws every figure again, which a busy machine takes its time over. An edge fade follows its scroller, not the clock, and never finishes. */
  async still() {
    await this.evaluate(async () => {
      const place = () => [scrollY, ...Object.values(document.querySelector(".lt-article")?.getBoundingClientRect().toJSON() ?? {})].join()
      for (let quiet = 0, last = ""; quiet < 8; last = place()) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        quiet = place() === last ? quiet + 1 : 0
      }
      await Promise.allSettled(document.getAnimations().filter((item) => item.timeline === document.timeline).map((item) => item.finished))
    })
  }

  /** A click aims only once nothing is moving, or it lands on what has come to be there. */
  async click(selector: string) {
    await this.still()
    const point = await this.evaluate((sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return null
      el.scrollIntoView({ block: "center", inline: "nearest" })
      // An arrow turns corners, so the middle of its box can be beside it.
      const line = el.matches(".lt-edge, .lt-hit") ? el.closest(".lt-edge")!.querySelector<SVGPathElement>("path.lt-hit") : null
      if (line) {
        const { x, y } = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!)
        return { x, y }
      }
      // The first line of text that wraps: the middle of its whole box can fall between its lines.
      const rect = el.getClientRects()[0] ?? el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }, selector)
    if (!point) throw new Error(`Nothing matches ${selector}`)
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y })
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 })
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 })
    await this.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 220)))))
  }
}
