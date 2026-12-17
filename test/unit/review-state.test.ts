import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildFeedbackPayload,
  deleteReviewerNote,
  formatFeedbackMarkdown,
  loadReviewedState,
  loadReviewerNotes,
  notesStorageKey,
  resolveFeedbackEndpoint,
  reviewedStorageKey,
  reviewStores,
  saveReviewedState,
  saveReviewerNotes,
  upsertReviewerNote,
  type StorageLike,
} from "../../src/kit/reviewState.ts"

test("feedback links can target only this origin or a loopback server", () => {
  const resolve = (url: string) => resolveFeedbackEndpoint(undefined, { origin: "https://review.example", search: "?feedbackEndpoint=" + encodeURIComponent(url) })
  assert.equal(resolve("https://evil.example/hook"), null)
  assert.equal(resolve("https://review.example/notes"), "https://review.example/notes")
  assert.equal(resolve("http://127.0.0.1:9999/feedback"), "http://127.0.0.1:9999/feedback")
  assert.equal(resolve("http://[::1]:9999/feedback"), "http://[::1]:9999/feedback")
  assert.equal(resolve("http://localhost:9999/feedback"), "http://localhost:9999/feedback")
  assert.equal(resolve("http://localhost.example/hook"), null)
  assert.equal(resolve("http://%"), null)
})

test("a configured feedback endpoint wins over the query", () => {
  const here = { origin: "https://review.example", search: "?feedbackEndpoint=http://localhost:9999/feedback" }
  assert.equal(resolveFeedbackEndpoint("https://agent.example/hook", here), "https://agent.example/hook")
})

function memoryStorage(): StorageLike & { keys: () => string[] } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    keys: () => [...map.keys()],
  }
}

test("reviewed marks on findings and reviewer notes are strictly scoped by slug + headSha", () => {
  const storage = memoryStorage()
  const sha1 = "1111111111111111111111111111111111111111"
  const sha2 = "2222222222222222222222222222222222222222"

  saveReviewedState(
    "acme-ledger-pr57",
    sha1,
    { findings: ["rollback-holds"], updatedAt: "2026-12-06T12:00:00Z" },
    storage,
  )
  const notesV1 = upsertReviewerNote(
    [],
    {
      targetKey: "code-line:h57-uow:new:22",
      kind: "code-line",
      label: "src/storage/unitOfWork.js:22",
      findingId: "rollback-holds",
      file: "src/storage/unitOfWork.js",
      line: 22,
      itemId: "h57-uow",
      anchor: "111111111:src/storage/unitOfWork.js:1-52",
      text: "Check rollback under nested transactions.",
    },
    "2026-12-06T12:01:00Z",
  )
  saveReviewerNotes("acme-ledger-pr57", sha1, notesV1, storage)

  // Reloading at the same slug + headSha restores both reviewed marks and notes.
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha1, storage).findings, ["rollback-holds"])
  assert.equal(loadReviewerNotes("acme-ledger-pr57", sha1, storage).length, 1)

  // Advancing to a new head SHA does not carry over stale reviewed marks or stale line notes.
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha2, storage).findings, [])
  assert.deepEqual(loadReviewerNotes("acme-ledger-pr57", sha2, storage), [])

  // Another review packet at the same SHA stays isolated too.
  assert.deepEqual(loadReviewedState("acme-ledger-pr42", sha1, storage).findings, [])
  assert.deepEqual(loadReviewerNotes("acme-ledger-pr42", sha1, storage), [])

  // Clearing everything removes the storage keys cleanly.
  saveReviewedState("acme-ledger-pr57", sha1, { findings: [], updatedAt: "" }, storage)
  saveReviewerNotes("acme-ledger-pr57", sha1, [], storage)
  assert.ok(!storage.keys().includes(reviewedStorageKey("acme-ledger-pr57", sha1)))
  assert.ok(!storage.keys().includes(notesStorageKey("acme-ledger-pr57", sha1)))
})

test("reviewer notes support create, edit, delete and structured Markdown export with zero em dashes", () => {
  let notes = upsertReviewerNote(
    [],
    {
      targetKey: "code-line:h57-uow:new:22",
      kind: "code-line",
      label: "src/storage/unitOfWork.js:22",
      findingId: "rollback-holds",
      file: "src/storage/unitOfWork.js",
      line: 22,
      itemId: "h57-uow",
      anchor: "53270279f:src/storage/unitOfWork.js:1-52",
      text: "  Initial note on ctx.getState().  ",
    },
    "2026-12-06T12:00:00Z",
  )
  notes = upsertReviewerNote(
    notes,
    {
      targetKey: "architecture-node:n-uow",
      kind: "architecture-node",
      label: "Node: Unit of Work",
      itemId: "n-uow",
      anchor: "53270279f:src/storage/unitOfWork.js:5-52",
      text: "Document shallow facade behavior.",
    },
    "2026-12-06T12:01:00Z",
  )
  assert.equal(notes.length, 2)
  assert.equal(notes[0]!.text, "Initial note on ctx.getState().")

  // Editing by targetKey updates in place and preserves id + createdAt.
  const firstId = notes[0]!.id
  notes = upsertReviewerNote(
    notes,
    {
      targetKey: "code-line:h57-uow:new:22",
      kind: "code-line",
      label: "src/storage/unitOfWork.js:22",
      findingId: "rollback-holds",
      file: "src/storage/unitOfWork.js",
      line: 22,
      itemId: "h57-uow",
      anchor: "53270279f:src/storage/unitOfWork.js:1-52",
      text: "Confirm nested ctx.transaction() calls preserve outer savedSeq.",
    },
    "2026-12-06T12:05:00Z",
  )
  assert.equal(notes.length, 2)
  assert.equal(notes[0]!.id, firstId)
  assert.equal(notes[0]!.createdAt, "2026-12-06T12:00:00Z")
  assert.equal(notes[0]!.updatedAt, "2026-12-06T12:05:00Z")

  const review = {
    id: "acme-ledger-pr57",
    meta: {
      repository: "acme/ledger",
      pullRequest: 57,
      title: "Split ledger store into repositories",
      base: "921bd6616305c7dd315a339c96a2728ab68d6158",
      head: "53270279f17bfafcb93397050b49d51dcfb61e6c",
      fileCount: 19,
      additions: 424,
      deletions: 396,
      verdict: { status: "APPROVE" as const, title: "Ship it." },
    },
    findings: [
      {
        id: "rollback-holds",
        severity: "confirmed" as const,
        title: "A failed write inside a transaction still leaves nothing behind",
        claim: "After the transaction throws, the ledger holds no new entry.",
        proof: { kind: "executed" as const, receiptId: "rollback-head" },
      },
    ],
  }

  const md = formatFeedbackMarkdown(review, notes)
  assert.ok(!md.includes(String.fromCharCode(0x2014)), "exported markdown must contain zero em dashes")
  assert.match(md, /^# Review Feedback: acme\/ledger #57 - Split ledger store into repositories/m)
  assert.match(md, /- Range: `921bd6616\.\.53270279f` \(`head`: `53270279f17bfafcb93397050b49d51dcfb61e6c`\)/)
  assert.match(md, /## A failed write inside a transaction still leaves nothing behind \(`rollback-holds`\)/)
  assert.match(md, /### 1\. `src\/storage\/unitOfWork\.js:22` \(hunk `h57-uow`, `53270279f:src\/storage\/unitOfWork\.js:1-52`\)/)
  assert.match(md, /Confirm nested ctx\.transaction\(\) calls preserve outer savedSeq\./)
  assert.match(md, /## Code and views/)
  assert.match(md, /### 2\. Node: Unit of Work \(`n-uow`, `53270279f:src\/storage\/unitOfWork\.js:5-52`\)/)

  const payload = buildFeedbackPayload(review, notes, "2026-12-06T12:10:00Z")
  assert.equal(payload.noteCount, 2)
  assert.equal(payload.head, "53270279f17bfafcb93397050b49d51dcfb61e6c")
  assert.equal(payload.markdown, md)

  const afterDelete = deleteReviewerNote(notes, firstId)
  assert.equal(afterDelete.length, 1)
  assert.equal(afterDelete[0]!.itemId, "n-uow")
})

test("reviewed and note subscribers observe only their own writes, scoped to the pinned head", () => {
  const storage = memoryStorage()
  const { reviewed, notes } = reviewStores("shop", "head", storage)
  const changes: string[] = []
  const stop = reviewed.subscribe(() => changes.push("reviewed"))
  notes.subscribe(() => changes.push("notes"))
  const original = notes.getSnapshot()
  reviewed.toggleFindingReviewed("refund")
  assert.equal(notes.getSnapshot(), original)
  assert.deepEqual(changes, ["reviewed"])
  const marks = reviewed.getSnapshot()
  notes.saveNote({ targetKey: "finding:refund", kind: "finding", label: "Refund", text: "Check retries" })
  assert.equal(reviewed.getSnapshot(), marks)
  assert.deepEqual(changes, ["reviewed", "notes"])
  const reopened = reviewStores("shop", "head", storage)
  assert.deepEqual(reopened.reviewed.getSnapshot().findings, ["refund"])
  assert.equal(reopened.notes.getSnapshot()[0]?.text, "Check retries")
  const next = reviewStores("shop", "next", storage)
  assert.deepEqual(next.reviewed.getSnapshot().findings, [])
  assert.deepEqual(next.notes.getSnapshot(), [])
  stop()
  reviewed.toggleFindingReviewed("refund")
  notes.clearNotes()
  assert.deepEqual(changes, ["reviewed", "notes", "notes"])
  assert.deepEqual(storage.keys(), [])
})
