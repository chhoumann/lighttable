import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { createServer, type AddressInfo, type Socket } from "node:net"
import { test, type TestContext } from "node:test"
import { Cdp, Tab, waitFor, WAIT_MS } from "./browser/chrome.ts"

/* The browser tests' own DevTools client, against a stand-in for Chrome that keeps its socket open and says only what a test tells it to. */

async function standIn(t: TestContext, { upgrade = true } = {}) {
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on("error", () => {})
    socket.once("data", (request) => {
      const key = /sec-websocket-key: (.+)\r\n/i.exec(String(request))![1]
      const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")
      if (upgrade) socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    })
  }).listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return {
    server,
    sockets,
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    /** One unmasked text frame. A length under 126 fits its second byte. */
    say(message: object) {
      const text = Buffer.from(JSON.stringify(message))
      assert.ok(text.length < 126)
      sockets[0]!.write(Buffer.concat([Buffer.from([0x81, text.length]), text]))
    },
  }
}

/** How a promise stands once everything already due has run. */
const outcome = (promise: Promise<unknown>) => Promise.race([
  promise.then((value) => ({ value }), (error: Error) => error.message),
  new Promise((resolve) => setImmediate(resolve, "still waiting")),
])
const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length

test("a command that Chrome never answers fails at the deadline with its name, and the next one still works", async (t) => {
  const chrome = await standIn(t)
  const cdp = await Cdp.connect(chrome.url)
  t.after(() => cdp.close())
  t.mock.timers.enable({ apis: ["setTimeout"] })

  const silent = cdp.send("Runtime.evaluate")
  const polled = waitFor(() => cdp.send("Page.enable"), { what: "a page", timeout: WAIT_MS * 2 })
  t.mock.timers.tick(WAIT_MS - 1)
  assert.equal(await outcome(silent), "still waiting")
  t.mock.timers.tick(1)
  assert.equal(await outcome(silent), "Runtime.evaluate: no answer from Chrome in 15 s")
  assert.equal(await outcome(polled), "Page.enable: no answer from Chrome in 15 s", "a wait does not ask a silent Chrome again")

  const next = cdp.send("Target.getTargets")
  chrome.say({ id: 1, error: { message: "too late" } })
  chrome.say({ id: 3, result: "here" })
  assert.equal(await next, "here")
})

const OPENING = ["Target.createBrowserContext", "Target.createTarget", "Target.attachToTarget", "Browser.setDownloadBehavior", "Page.enable", "Runtime.enable", "Log.enable", "Network.enable"]
for (const { name, until, run, failure } of [
  { name: "while a tab opens", until: "Target.createTarget", run: async () => {}, failure: "Target.createTarget" },
  { name: "once a tab is attached", until: "Browser.setDownloadBehavior", run: async () => {}, failure: "Browser.setDownloadBehavior" },
  { name: "during a test", run: async (tab: Tab) => void await tab.evaluate(() => 1), failure: "Runtime.evaluate" },
  { name: "after a test", run: async () => {}, failure: "Target.closeTarget" },
]) {
  test(`a Chrome that goes silent ${name} fails with the command that found it, not with the cleanup`, async (t) => {
    const chrome = await standIn(t)
    const cdp = await Cdp.connect(chrome.url)
    t.after(() => cdp.close())
    t.mock.timers.enable({ apis: ["setTimeout"] })
    const answers = OPENING.slice(0, until ? OPENING.indexOf(until) : undefined)
    const send = cdp.send.bind(cdp)
    const asked = t.mock.method(cdp, "send", (method: string, ...rest: [object?, string?, number?]) => answers.includes(method) ? Promise.resolve({ browserContextId: "context", targetId: "target", sessionId: "session" }) : send(method, ...rest))

    const using = Tab.use(cdp, run)
    // At most the command itself, closing the tab and disposing its context, each to its deadline.
    for (let silent = 0; silent < 3 && await outcome(using) === "still waiting"; silent++) t.mock.timers.tick(WAIT_MS)
    assert.equal(await outcome(using), `${failure}: no answer from Chrome in 15 s`)
    assert.equal(asked.mock.calls.at(-1)!.arguments[0], "Target.disposeBrowserContext", "the cleanup is still tried to its end")
  })
}

test("no command leaves a timer behind, whether it is answered, refused or cut off", async (t) => {
  const chrome = await standIn(t)
  const cdp = await Cdp.connect(chrome.url)
  const before = timers()
  const [answered, refused, cut] = [cdp.send("One"), cdp.send("Two"), cdp.send("Three")]
  assert.equal(timers(), before + 3)
  chrome.say({ id: 1, result: "here" })
  chrome.say({ id: 2, error: { message: "no" } })
  assert.equal(await answered, "here")
  await assert.rejects(refused, { message: "Two: no" })
  cdp.close()
  await assert.rejects(cut, { message: "CDP WebSocket closed" })
  assert.equal(timers(), before)
})

test("a DevTools port that takes the connection and never answers fails at the deadline, and lets go of its socket", { timeout: WAIT_MS }, async (t) => {
  const chrome = await standIn(t, { upgrade: false })
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const connecting = Cdp.connect(chrome.url)
  const [socket] = await once(chrome.server, "connection") as [Socket]
  const closed = once(socket, "close")
  t.mock.timers.tick(WAIT_MS)
  assert.equal(await outcome(connecting), `Connecting to ${chrome.url}: no answer from Chrome in 15 s`)
  await closed
})
