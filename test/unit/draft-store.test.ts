import assert from "node:assert/strict"
import { test } from "node:test"
import { draftKey, storeDraft, storedDraft } from "../../src/kit/draftStore.ts"
import type { FeedbackDraftItem } from "../../src/types/feedback.ts"

const item: FeedbackDraftItem = {
  id: "d1",
  kind: "decision",
  optionId: "row-lock",
  note: "Keep the lock.",
  anchor: { ltAnchor: "decision:one-refund-wins:option:row-lock", domSelector: '[data-lt-anchor="decision:one-refund-wins:option:row-lock"]' },
  createdAt: "2026-12-17T10:00:00.000Z",
}
const key = draftKey("acme-shop-pr42", "2".repeat(40))

/** Runs `run` with `storage` as the global sessionStorage, or with none at all, as on a server. */
function withStorage(storage: Partial<Storage> | undefined, run: () => void) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage")
  if (storage) Object.defineProperty(globalThis, "sessionStorage", { value: storage, configurable: true })
  else delete (globalThis as { sessionStorage?: Storage }).sessionStorage
  try {
    run()
  } finally {
    if (had) Object.defineProperty(globalThis, "sessionStorage", had)
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage
  }
}

function memory() {
  const values = new Map<string, string>()
  return { values, storage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) } }
}

test("a draft is keyed by its review and head", () => {
  assert.equal(key, `lighttable-draft:acme-shop-pr42:${"2".repeat(40)}`)
})

test("a draft survives a reload, and an emptied draft clears its key", () => {
  const { values, storage } = memory()
  withStorage(storage, () => {
    storeDraft(key, [item])
    assert.deepEqual(storedDraft(key), [item])
    storeDraft(key, [])
    assert.equal(values.has(key), false)
    assert.deepEqual(storedDraft(key), [])
  })
})

test("with no storage, as on a server, a draft loads empty and saves without throwing", () => {
  withStorage(undefined, () => {
    assert.deepEqual(storedDraft(key), [])
    assert.doesNotThrow(() => storeDraft(key, [item]))
  })
})

test("blocked or full storage never throws, and a stored value that is not a draft loads as none", () => {
  const refuse = () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError")
  }
  withStorage({ getItem: refuse, setItem: refuse, removeItem: refuse }, () => {
    assert.deepEqual(storedDraft(key), [])
    assert.doesNotThrow(() => storeDraft(key, [item]))
    assert.doesNotThrow(() => storeDraft(key, []))
  })
  for (const stored of ["not json", '{"items":[]}']) {
    withStorage({ getItem: () => stored }, () => assert.deepEqual(storedDraft(key), []))
  }
})
