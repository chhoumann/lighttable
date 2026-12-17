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
