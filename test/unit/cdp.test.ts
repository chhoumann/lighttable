import assert from "node:assert/strict"
import { test } from "node:test"
import { Cdp, Tab } from "../../src/cli/cdp.ts"

// Deliver socket events explicitly so a pending call can be checked in the
// very same turn, without racing a wall-clock timeout or starting Chrome.
async function connect() {
  const Native = globalThis.WebSocket
  let socket!: EventTarget
  const sent: string[] = []
  class Socket extends EventTarget {
    readyState = Native.OPEN
    constructor() {
      super()
      socket = this
      queueMicrotask(() => this.dispatchEvent(new Event("open")))
    }
    send(data: string) {
      sent.push(data)
    }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  try {
    const cdp = await Cdp.connect("ws://localhost")
    return { cdp, socket, sent }
  } finally {
    globalThis.WebSocket = Native
  }
}

for (const event of ["close", "error"]) {
  test(`CDP ${event} rejects every in-flight call immediately and prevents later sends`, async () => {
    const { cdp, socket, sent } = await connect()
    const failures: string[] = []
    const calls = ["Page.navigate", "Runtime.evaluate"].map((method) => cdp.send(method).catch((error: Error) => failures.push(error.message)))
    socket.dispatchEvent(new Event(event))
    await Promise.resolve()
    assert.equal(failures.length, calls.length, `WebSocket ${event} left calls pending`)
    for (const message of failures) assert.match(message, /CDP.*closed/i)
    await assert.rejects(cdp.send("Page.enable"), /CDP.*closed/i)
    assert.equal(sent.length, calls.length)
  })
}

test("closing a tab unsubscribes its session even when Chrome rejects the close", async () => {
  const { cdp, socket } = await connect()
  const send = async (method: string) => {
    if (method === "Target.closeTarget") throw new Error("target already gone")
    return { sessionId: "session", targetId: "target" }
  }
  cdp.send = send
  const tab = await Tab.open(cdp)
  const load = () => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ sessionId: "session", method: "Page.loadEventFired" }) }))
  load()
  assert.equal(tab.loaded, true)
  tab.loaded = false
  await assert.rejects(tab.close(), /target already gone/)
  load()
  assert.equal(tab.loaded, false, "closed tab still listens to CDP")
})

/** A CDP that records each call as `method`, or `method context`, and answers the ones Tab.open waits on. */
function recorder(cdp: Cdp, refuse: string[] = []) {
  const calls: string[] = []
  cdp.send = async (method: string, params?: { browserContextId?: string }) => {
    calls.push(params?.browserContextId ? `${method} ${params.browserContextId}` : method)
    if (refuse.includes(method)) throw new Error(`${method} refused`)
    return { browserContextId: "own-context", targetId: "target", sessionId: "session" }
  }
  return calls
}

test("a tab given no context opens in one of its own, denies downloads there, and disposes it even when Chrome refuses the close", async () => {
  const { cdp } = await connect()
  const calls = recorder(cdp, ["Target.closeTarget"])
  const tab = await Tab.open(cdp)
  assert.equal(tab.browserContextId, "own-context")
  assert.deepEqual(calls.slice(0, 4), ["Target.createBrowserContext", "Target.createTarget own-context", "Target.attachToTarget", "Browser.setDownloadBehavior own-context"])
  await assert.rejects(tab.close(), /Target.closeTarget refused/)
  assert.equal(calls.at(-1), "Target.disposeBrowserContext own-context")
})

test("a tab given a context, as qa gives each viewport, opens there and leaves the context to its owner", async () => {
  const { cdp } = await connect()
  const calls = recorder(cdp)
  const tab = await Tab.open(cdp, "qa-context")
  await tab.close()
  assert.deepEqual(calls.filter((call) => /BrowserContext|createTarget|DownloadBehavior/.test(call)), ["Target.createTarget qa-context", "Browser.setDownloadBehavior qa-context"])
})

test("a tab that fails to open disposes the context it made", async () => {
  const { cdp } = await connect()
  const calls = recorder(cdp, ["Target.createTarget"])
  await assert.rejects(Tab.open(cdp), /Target.createTarget refused/)
  assert.deepEqual(calls, ["Target.createBrowserContext", "Target.createTarget own-context", "Target.disposeBrowserContext own-context"])
})
