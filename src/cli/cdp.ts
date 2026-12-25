import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"

/*
  A minimal Chrome DevTools protocol client over Node's own WebSocket, with
  flattened sessions: one browser connection, one session per tab.
*/

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

class Disconnected extends Error {}

export async function waitFor<T>(check: () => Promise<T>, { timeout = 15000, interval = 100, what, signal }: { timeout?: number; interval?: number; what: string; signal?: AbortSignal }): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    signal?.throwIfAborted()
    const value = await check().catch((error) => {
      // A navigation can replace an execution context. A lost socket never recovers.
      if (error instanceof Disconnected) throw error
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
    await new Promise((resolve, reject) => {
      cdp.#ws.addEventListener("open", resolve, { once: true })
      const failed = () => reject(new Error(`Could not connect to ${url}`))
      cdp.#ws.addEventListener("error", failed, { once: true })
      cdp.#ws.addEventListener("close", failed, { once: true })
    })
    return cdp
  }

  #onMessage(message: Message) {
    if (message.id !== undefined) {
      const pending = this.#pending.get(message.id)
      this.#pending.delete(message.id)
      if (message.error) pending?.reject(new Error(`${pending.method}: ${message.error.message}`))
      else pending?.resolve(message.result)
      return
    }
    for (const listener of this.#listeners) listener(message)
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    if (this.#ws.readyState !== WebSocket.OPEN) this.#disconnect()
    if (this.#closed) return Promise.reject(this.#closed)
    const id = ++this.#id
    return new Promise((resolve, reject) => {
      this.#ws.send(JSON.stringify({ id, method, params, sessionId }))
      this.#pending.set(id, { resolve, reject, method })
    })
  }

  on(listener: (message: Message) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  async withBrowserContext<T>(run: (browserContextId: string) => Promise<T>): Promise<T> {
    const { browserContextId } = await this.send("Target.createBrowserContext")
    try {
      return await run(browserContextId)
    } finally {
      await this.send("Target.disposeBrowserContext", { browserContextId })
    }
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

/** Chrome rasterizes a capture as one GPU texture; 16384 device px at 2x is 8192 CSS px. */
const MAX_CAPTURE_HEIGHT = 8192
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 250))))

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
      // An exported feedback bundle is a download; a check never writes one into the user's own Downloads folder.
      await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: context })
      await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map((method) => tab!.send(method)))
      return tab
    } catch (error) {
      if (tab) await tab.close()
      else if (own) await cdp.send("Target.disposeBrowserContext", { browserContextId: own })
      throw error
    }
  }

  send(method: string, params?: object): Promise<any> {
    return this.cdp.send(method, params, this.sessionId)
  }

  /** Closes the tab, and disposes the context it made for itself even when Chrome refuses the close. */
  async close() {
    this.#unsubscribe()
    try {
      await this.cdp.send("Target.closeTarget", { targetId: this.targetId })
    } finally {
      if (this.#ownContext) await this.cdp.send("Target.disposeBrowserContext", { browserContextId: this.#ownContext })
    }
  }

  takeProblems(): Problems {
    const problems = this.problems
    this.problems = { consoleErrors: [], exceptions: [], failedRequests: [] }
    return problems
  }

  async evaluate<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const expression = `(${fn})(...${JSON.stringify(args)})`
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(`Page evaluation failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }

  async configure(viewport: Viewport) {
    await this.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 2, mobile: viewport.mobile })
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

  /** Fonts loaded, the app mounted, images decoded and diagrams drawn, then two frames and a beat for transitions. A page that never settles fails with what it logged. */
  async settle() {
    await this.#settled().catch((error: Error) => {
      const reported = [...this.problems.exceptions, ...this.problems.consoleErrors].slice(0, 3)
      throw new Error(reported.length ? `${error.message}. The page reported: ${reported.join(" | ")}` : error.message)
    })
    await this.evaluate(frames)
  }

  #settled() {
    return waitFor(
      () =>
        this.evaluate(() =>
          Boolean(
            document.fonts.status === "loaded" &&
              document.querySelector(".lt-shell, [data-review-hub], [data-repo-map]") &&
              // The journey view mounts its contents only after ResizeObserver reports a width.
              !document.querySelector("[data-journey-canvas]:empty") &&
              [...document.images].every((image) => image.complete) &&
              ![...document.querySelectorAll("[data-pele-diagram] .pd-host")].some((host) => !host.querySelector("svg") && !host.parentElement?.querySelector(".pd-error")),
          ),
        ),
      { interval: 25, what: "the page to settle" },
    )
  }

  async screenshot(file: string, { fullPage }: { fullPage: boolean }) {
    let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined
    let truncated = false
    if (fullPage) {
      const { cssContentSize, cssLayoutViewport } = await this.send("Page.getLayoutMetrics")
      const height = Math.min(Math.ceil(cssContentSize.height), MAX_CAPTURE_HEIGHT)
      truncated = cssContentSize.height > MAX_CAPTURE_HEIGHT
      if (height > cssLayoutViewport.clientHeight) {
        // Paint every offscreen tile, including the last partial viewport, before full-page rasterization.
        await this.evaluate(
          async (maxY: number, step: number) => {
            for (let y = step; y < maxY; y += step) {
              window.scrollTo(0, y)
              await new Promise((resolve) => requestAnimationFrame(resolve))
            }
            window.scrollTo(0, 0)
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          },
          height,
          cssLayoutViewport.clientHeight,
        )
      }
      clip = { x: 0, y: 0, width: cssLayoutViewport.clientWidth, height, scale: 1 }
    }
    // The same pixels, compressed less: a third more disk for a quarter less time in Chrome.
    const { data } = await this.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) })
    await writeFile(file, Buffer.from(data, "base64"))
    return { file, truncated }
  }

  async click(selector: string) {
    const point = await this.evaluate((sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return null
      el.scrollIntoView({ block: "center", inline: "nearest" })
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }, selector)
    if (!point) throw new Error(`Nothing matches ${selector}`)
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y })
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 })
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 })
    await this.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 220)))))
  }

  async hover(selector: string) {
    const point = await this.evaluate((sel: string) => {
      const rect = document.querySelector(sel)?.getBoundingClientRect()
      return rect ? { x: rect.left + Math.min(rect.width / 2, 120), y: rect.top + rect.height / 2 } : null
    }, selector)
    if (!point) throw new Error(`Nothing matches ${selector}`)
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y })
    await sleep(120)
  }

  /**
   * Moves each finger in a straight line across a touchscreen, one step a
   * frame, rests them, then lifts them all. The rest leaves no speed to fling
   * with, so no scroll is still running when the next touch lands.
   */
  async touch(fingers: { from: { x: number; y: number }; to: { x: number; y: number } }[], steps = 12) {
    const at = (t: number) => fingers.map(({ from, to }, id) => ({ id, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }))
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) })
    for (let step = 1; step <= steps; step++) {
      await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step / steps) })
      await sleep(16)
    }
    await sleep(150)
    await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(1) })
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await this.evaluate(frames)
  }

  async key(key: string, code: string, keyCode: number, modifiers = 0) {
    for (const type of ["rawKeyDown", "keyUp"]) {
      await this.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers })
    }
    await sleep(200)
  }
}
