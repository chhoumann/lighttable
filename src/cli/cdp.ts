import { writeFile } from "node:fs/promises"

/*
  A minimal Chrome DevTools protocol client over Node's own WebSocket, with
  flattened sessions: one browser connection, one session per tab.
*/

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function waitFor<T>(check: () => Promise<T>, { timeout = 15000, interval = 100, what }: { timeout?: number; interval?: number; what: string }): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check().catch(() => undefined)
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(interval)
  }
}

// DevTools messages are external JSON; each caller reads the fields its method returns.
type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message: string }; sessionId?: string }

export class Cdp {
  #ws: WebSocket
  #id = 0
  #pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; method: string }>()
  #listeners = new Set<(message: Message) => void>()

  private constructor(ws: WebSocket) {
    this.#ws = ws
  }

  static async connect(url: string): Promise<Cdp> {
    const cdp = new Cdp(new WebSocket(url))
    await new Promise((resolve, reject) => {
      cdp.#ws.addEventListener("open", resolve, { once: true })
      cdp.#ws.addEventListener("error", () => reject(new Error(`Could not connect to ${url}`)), { once: true })
    })
    cdp.#ws.addEventListener("message", (event) => cdp.#onMessage(JSON.parse(String(event.data))))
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
    const id = ++this.#id
    this.#ws.send(JSON.stringify({ id, method, params, sessionId }))
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject, method }))
  }

  on(listener: (message: Message) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  close() {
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

  readonly cdp: Cdp
  readonly sessionId: string
  readonly targetId: string

  private constructor(cdp: Cdp, sessionId: string, targetId: string) {
    this.cdp = cdp
    this.sessionId = sessionId
    this.targetId = targetId
    cdp.on((message) => {
      if (message.sessionId !== sessionId) return
      const { method, params } = message
      if (method === "Runtime.consoleAPICalled" && params.type === "error") {
        this.problems.consoleErrors.push(params.args.map((arg: any) => arg.value ?? arg.description ?? "").join(" "))
      } else if (method === "Runtime.exceptionThrown") {
        this.problems.exceptions.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
      } else if (method === "Log.entryAdded" && params.entry.level === "error") {
        this.problems.consoleErrors.push(`${params.entry.source}: ${params.entry.text} ${params.entry.url ?? ""}`.trim())
      } else if (method === "Network.loadingFailed" && !params.canceled) {
        this.problems.failedRequests.push(`${params.errorText} ${this.#requests.get(params.requestId) ?? params.requestId}`)
      } else if (method === "Network.requestWillBeSent") {
        this.#requests.set(params.requestId, params.request.url)
      } else if (method === "Network.responseReceived" && params.response.status >= 400) {
        this.problems.failedRequests.push(`HTTP ${params.response.status} ${params.response.url}`)
      } else if (method === "Page.loadEventFired") {
        this.loaded = true
      }
    })
  }

  static async open(cdp: Cdp): Promise<Tab> {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" })
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true })
    const tab = new Tab(cdp, sessionId, targetId)
    await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map((method) => tab.send(method)))
    return tab
  }

  send(method: string, params?: object): Promise<any> {
    return this.cdp.send(method, params, this.sessionId)
  }

  takeProblems(): Problems {
    const problems = this.problems
    this.problems = { consoleErrors: [], exceptions: [], failedRequests: [] }
    return problems
  }

  /** Runs `fn` in the page. It may use only its arguments, since it travels as source. */
  async evaluate<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const expression = `(${fn})(...${JSON.stringify(args)})`
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(`Page evaluation failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }

  async configure(viewport: Viewport) {
    await this.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 2, mobile: viewport.mobile })
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: viewport.scheme }] })
  }

  async load(url: string) {
    this.loaded = false
    await this.send("Page.navigate", { url: "about:blank" })
    await sleep(30)
    this.loaded = false
    await this.send("Page.navigate", { url })
    await waitFor(async () => this.loaded, { what: `load of ${url}` })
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
              document.querySelector(".lt-shell, [data-review-hub]") &&
              [...document.images].every((image) => image.complete) &&
              ![...document.querySelectorAll("[data-pele-diagram] .pd-host")].some((host) => !host.querySelector("svg") && !host.parentElement?.querySelector(".pd-error")),
          ),
        ),
      { what: "the page to settle" },
    )
  }

  async screenshot(file: string, { fullPage }: { fullPage: boolean }) {
    let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined
    let truncated = false
    if (fullPage) {
      const { cssContentSize, cssLayoutViewport } = await this.send("Page.getLayoutMetrics")
      const height = Math.min(Math.ceil(cssContentSize.height), MAX_CAPTURE_HEIGHT)
      truncated = cssContentSize.height > MAX_CAPTURE_HEIGHT
      if (height > cssLayoutViewport.clientHeight * 2) {
        // Warm offscreen compositor tiles before full-page rasterization so tall pages never drop white tiles.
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
          Math.max(600, cssLayoutViewport.clientHeight),
        )
      }
      clip = { x: 0, y: 0, width: cssLayoutViewport.clientWidth, height, scale: 1 }
    }
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) })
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
