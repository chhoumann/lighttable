import type { FeedbackTransport } from "../types/feedback"

/*
  Where a feedback bundle goes. A host that serves the build injects its
  transport as window.__LIGHTTABLE_TRANSPORT__ before the app loads, which
  wins over one a packet passes to definePacket. With neither, the bundle
  is saved as a JSON file and reported as exported, never as stored or
  delivered, because nobody received it.
*/

/** A random id. crypto.randomUUID needs a secure context, and a review is often opened over plain HTTP on a private network. */
export function randomId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The name the static export goes by, so the dock can say Export rather than Send. */
export const EXPORT_TRANSPORT = "export"

export const exportTransport: FeedbackTransport = {
  name: EXPORT_TRANSPORT,
  async submitBundle(bundle) {
    const file = `lighttable-feedback-${bundle.reviewId}-${bundle.bundleId.slice(0, 8)}.json`
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }))
    link.download = file
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href))
    return { status: "exported", transport: EXPORT_TRANSPORT, payload: bundle, note: `Saved ${file}` }
  },
}

/** The host's transport, else the packet's, else the export. Read at each use, so a host may inject it late. */
export function resolveTransport(packet: FeedbackTransport | undefined): FeedbackTransport {
  return (typeof window !== "undefined" && window.__LIGHTTABLE_TRANSPORT__) || packet || exportTransport
}
