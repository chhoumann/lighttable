import { useSyncExternalStore } from "react"
import { parseComparison } from "../projections/comparison.ts"
import type { LoadedReview } from "../types/review"
import type { EvidenceTarget } from "./ReviewContext"

type Snapshot<T> = { value: T | null; failed: boolean }

function resource<T>(load: ((signal: AbortSignal) => Promise<T>) | undefined) {
  const listeners = new Set<() => void>()
  const empty: Snapshot<T> = { value: null, failed: !load }
  let snapshot = empty
  let pending: AbortController | undefined

  async function start(read: (signal: AbortSignal) => Promise<T>, signal: AbortSignal) {
    let next: Snapshot<T>
    try {
      next = { value: await read(signal), failed: false }
    } catch {
      next = { value: null, failed: true }
    }
    // Probe imports cannot be cancelled. A late completion must not publish to a new subscriber.
    if (signal.aborted) return
    pending = undefined
    snapshot = next
    for (const listener of listeners) listener()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (load && !pending && snapshot === empty) {
        pending = new AbortController()
        void start(load, pending.signal)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size) return
        pending?.abort()
        pending = undefined
        if (snapshot.failed) snapshot = empty
      }
    },
  }
}

function cache<T>(load: (key: string, signal: AbortSignal) => Promise<T>) {
  const entries = new Map<string | undefined, ReturnType<typeof resource<T>>>()
  return (key?: string) => {
    let entry = entries.get(key)
    if (!entry) {
      entry = resource(key ? (signal) => load(key, signal) : undefined)
      entries.set(key, entry)
    }
    return entry
  }
}

async function request(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(String(response.status))
  return response
}

/** One cache per mounted packet. Reopening an item reuses its successful response. Run logs and trace excerpts are text files. */
export function evidenceStore(review: Pick<LoadedReview, "probeSources">) {
  return {
    text: cache(async (url, signal) => (await request(url, signal)).text()),
    projection: cache(async (url, signal) => parseComparison(await (await request(url, signal)).json())),
    probe: cache(async (path) => review.probeSources[path]!()),
  }
}

export function useEvidence<T>(entry: ReturnType<typeof resource<T>>) {
  return useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot)
}

export function evidenceKey(target: EvidenceTarget) {
  if (target.kind === "index") return "index"
  if (target.kind === "anchors") return "anchors:" + target.anchors.join("\n")
  return target.kind + ":" + target.id
}
