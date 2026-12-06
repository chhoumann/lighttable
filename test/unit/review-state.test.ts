import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildFeedbackPayload,
  deleteReviewerNote,
  formatFeedbackMarkdown,
  loadReviewedState,
  loadReviewerNotes,
  notesStorageKey,
  orderSubsystemsByUncertainty,
  reviewedStorageKey,
  saveReviewedState,
  saveReviewerNotes,
  upsertReviewerNote,
  type StorageLike,
} from "../../src/kit/reviewState.ts"
import type { SubsystemEntry } from "../../src/types/review.ts"

function memoryStorage(): StorageLike & { keys: () => string[] } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    keys: () => [...map.keys()],
  }
}

test("reviewed state and reviewer notes are strictly scoped by slug + headSha", () => {
  const storage = memoryStorage()
  const sha1 = "1111111111111111111111111111111111111111"
  const sha2 = "2222222222222222222222222222222222222222"

  saveReviewedState(
    "acme-ledger-pr57",
    sha1,
    { subsystems: ["storage-repos"], sections: ["storage-repos:s57-uow-1"], updatedAt: "2026-12-06T12:00:00Z" },
    storage,
  )
  const notesV1 = upsertReviewerNote(
    [],
    {
      targetKey: "code-line:h57-uow:new:22",
      kind: "code-line",
      label: "src/storage/unitOfWork.js:22",
      subsystemId: "storage-repos",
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
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha1, storage).subsystems, ["storage-repos"])
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha1, storage).sections, ["storage-repos:s57-uow-1"])
  assert.equal(loadReviewerNotes("acme-ledger-pr57", sha1, storage).length, 1)

  // Advancing to a new head SHA does not carry over stale reviewed marks or stale line notes.
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha2, storage).subsystems, [])
  assert.deepEqual(loadReviewedState("acme-ledger-pr57", sha2, storage).sections, [])
  assert.deepEqual(loadReviewerNotes("acme-ledger-pr57", sha2, storage), [])

  // Another review packet at the same SHA stays isolated too.
  assert.deepEqual(loadReviewedState("acme-ledger-pr42", sha1, storage).subsystems, [])
  assert.deepEqual(loadReviewerNotes("acme-ledger-pr42", sha1, storage), [])

  // Clearing everything removes the storage keys cleanly.
  saveReviewedState("acme-ledger-pr57", sha1, { subsystems: [], sections: [], updatedAt: "" }, storage)
  saveReviewerNotes("acme-ledger-pr57", sha1, [], storage)
  assert.ok(!storage.keys().includes(reviewedStorageKey("acme-ledger-pr57", sha1)))
  assert.ok(!storage.keys().includes(notesStorageKey("acme-ledger-pr57", sha1)))
})

test("orderSubsystemsByUncertainty sorts high, medium, low, unset while preserving tie order", () => {
  const base = (id: string, uncertainty?: SubsystemEntry["uncertainty"]): SubsystemEntry => ({
    id,
    label: id,
    fileCount: 1,
    additions: 1,
    deletions: 0,
    uncertainty,
  })
  const input = [base("low-1", "low"), base("med-1", "medium"), base("high-1", "high"), base("unset-1"), base("high-2", "high")]
  assert.deepEqual(
    orderSubsystemsByUncertainty(input).map((item) => item.id),
    ["high-1", "high-2", "med-1", "low-1", "unset-1"],
  )

  const noUncertainty = [base("first"), base("second")]
  assert.deepEqual(
    orderSubsystemsByUncertainty(noUncertainty).map((item) => item.id),
    ["first", "second"],
  )
})

test("reviewer notes support create, edit, delete and structured Markdown export with zero em dashes", () => {
  let notes = upsertReviewerNote(
    [],
    {
      targetKey: "code-line:h57-uow:new:22",
      kind: "code-line",
      label: "src/storage/unitOfWork.js:22",
      subsystemId: "storage-repos",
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
      subsystemId: "storage-repos",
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
      baseShort: "921bd6616",
      headShort: "53270279f",
      fileCount: 19,
      additions: 424,
      deletions: 396,
    },
    subsystems: [{ id: "storage-repos", label: "Storage unit-of-work & repositories", fileCount: 6, additions: 335, deletions: 299 }],
  }

  const md = formatFeedbackMarkdown(review, notes)
  assert.ok(!md.includes(String.fromCharCode(0x2014)), "exported markdown must contain zero em dashes")
  assert.match(md, /^# Review Feedback: acme\/ledger #57 - Split ledger store into repositories/m)
  assert.match(md, /- Range: `921bd6616\.\.53270279f` \(`head`: `53270279f17bfafcb93397050b49d51dcfb61e6c`\)/)
  assert.match(md, /## Storage unit-of-work & repositories \(`storage-repos`\)/)
  assert.match(md, /### 1\. `src\/storage\/unitOfWork\.js:22` \(hunk `h57-uow`, `53270279f:src\/storage\/unitOfWork\.js:1-52`\)/)
  assert.match(md, /Confirm nested ctx\.transaction\(\) calls preserve outer savedSeq\./)
  assert.match(md, /## Architecture & General/)
  assert.match(md, /### 2\. Node: Unit of Work \(`n-uow`, `53270279f:src\/storage\/unitOfWork\.js:5-52`\)/)

  const payload = buildFeedbackPayload(review, notes, "2026-12-06T12:10:00Z")
  assert.equal(payload.noteCount, 2)
  assert.equal(payload.head, "53270279f17bfafcb93397050b49d51dcfb61e6c")
  assert.equal(payload.markdown, md)

  const afterDelete = deleteReviewerNote(notes, firstId)
  assert.equal(afterDelete.length, 1)
  assert.equal(afterDelete[0]!.itemId, "n-uow")
})
