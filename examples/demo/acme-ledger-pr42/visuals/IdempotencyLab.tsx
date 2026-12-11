import { Cite, StatusMark, useReview } from "@chhoumann/lighttable"
import { ScrollText } from "lucide-react"
import { useMemo, useState } from "react"
import "./pr42.css"

/*
  Interactive Double-Entry & Idempotency Reversal Lab.
  Models PR #42's logic from src/domain/reversalRules.js and
  src/services/reversalService.js, its real SHA-256 request fingerprint
  included, so a reviewer can probe replay,
  parameter fingerprint conflict (and its missing audit log), double-reversal,
  frozen/closed account gating, readonly callers, and trial balance invariance.
*/

type AccountStatus = "active" | "frozen" | "closed"
type Lifecycle = "posted" | "reversed" | "reversal"
type WebhookStatus = "delivered" | "skipped"
type ClientId = "cli_treasury_01" | "cli_admin_01" | "cli_auditor_01"
type ReasonCode = "duplicate_posting" | "wrong_account" | "customer_refund" | "settlement_failed" | "manual_adjustment"

interface LedgerLine {
  accountId: string
  direction: "debit" | "credit"
  amountCents: number
}

interface EntryRow {
  id: string
  reference: string
  lifecycleState: Lifecycle
  reversedByEntryId: string | null
  lines: LedgerLine[]
}

interface ReversalRow {
  id: string
  originalEntryId: string
  reversalEntryId: string
  clientId: ClientId
  idempotencyKey: string
  reasonCode: ReasonCode
  reasonNote: string
  fingerprint: string
  webhookStatus: WebhookStatus
}

interface AuditRow {
  id: string
  action: string
  resourceType: string
  resourceId: string
  actorClientId: ClientId
}

interface Outcome {
  httpStatus: number
  code: string
  tone: "good" | "info" | "warn" | "bad"
  replayed: boolean
  message: string
  ledgerWrite: string
  outboxWrite: string
  auditWrite: string
  webhookAction: string
  blindSpot?: string
}

const CLIENTS: Record<ClientId, { label: string; role: "operator" | "admin" | "readonly"; webhookUrl: string | null }> = {
  cli_treasury_01: { label: "cli_treasury_01 (operator, webhook)", role: "operator", webhookUrl: "https://hooks.acme.example/treasury/ledger" },
  cli_admin_01: { label: "cli_admin_01 (admin, no webhook)", role: "admin", webhookUrl: null },
  cli_auditor_01: { label: "cli_auditor_01 (readonly)", role: "readonly", webhookUrl: null },
}

const REASONS: ReasonCode[] = ["duplicate_posting", "wrong_account", "customer_refund", "settlement_failed", "manual_adjustment"]

const INITIAL_ENTRIES: EntryRow[] = [
  {
    id: "je_1001",
    reference: "CAP-2026-0001",
    lifecycleState: "posted",
    reversedByEntryId: null,
    lines: [
      { accountId: "acct_1010", direction: "debit", amountCents: 100000000 },
      { accountId: "acct_3010", direction: "credit", amountCents: 100000000 },
    ],
  },
  {
    id: "je_1002",
    reference: "SET-2026-0412",
    lifecycleState: "posted",
    reversedByEntryId: null,
    lines: [
      { accountId: "acct_1010", direction: "debit", amountCents: 4820000 },
      { accountId: "acct_5010", direction: "debit", amountCents: 180000 },
      { accountId: "acct_2010", direction: "credit", amountCents: 4650000 },
      { accountId: "acct_4010", direction: "credit", amountCents: 350000 },
    ],
  },
  {
    id: "je_1003",
    reference: "INV-2026-0884",
    lifecycleState: "posted",
    reversedByEntryId: null,
    lines: [
      { accountId: "acct_1020", direction: "debit", amountCents: 2400000 },
      { accountId: "acct_4010", direction: "credit", amountCents: 2400000 },
    ],
  },
  {
    id: "je_1004",
    reference: "INV-2026-0891",
    lifecycleState: "posted",
    reversedByEntryId: null,
    lines: [
      { accountId: "acct_1010", direction: "debit", amountCents: 1425000 },
      { accountId: "acct_1020", direction: "credit", amountCents: 1425000 },
    ],
  },
  {
    id: "je_1005",
    reference: "CLR-2026-0118",
    lifecycleState: "posted",
    reversedByEntryId: null,
    lines: [
      { accountId: "acct_1050", direction: "debit", amountCents: 615000 },
      { accountId: "acct_1010", direction: "credit", amountCents: 615000 },
    ],
  },
]

/** SHA-256's round constants (FIPS 180-4, 4.2.2). */
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]

/** SHA-256 of a UTF-8 string, as hex. Synchronous, and unlike crypto.subtle it needs no secure context. */
function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text)
  // The message, a 1 bit, zeros, and its length in bits, in whole 64-byte blocks.
  const words = new Uint32Array(Math.ceil((bytes.length + 9) / 64) * 16)
  bytes.forEach((byte, i) => (words[i >> 2] = words[i >> 2]! | (byte << (24 - (i % 4) * 8))))
  words[bytes.length >> 2] = words[bytes.length >> 2]! | (0x80 << (24 - (bytes.length % 4) * 8))
  words[words.length - 1] = bytes.length * 8
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
  const w = new Uint32Array(64)
  for (let block = 0; block < words.length; block += 16) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = words[block + i]!
      else {
        const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3)
        const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10)
        w[i] = w[i - 16]! + s0 + w[i - 7]! + s1
      }
    }
    let [a, b, c, d, e, f, g, h] = hash as [number, number, number, number, number, number, number, number]
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0]
    }
    ;[a, b, c, d, e, f, g, h].forEach((value, i) => (hash[i] = (hash[i]! + value) | 0))
  }
  return hash.map((value) => (value >>> 0).toString(16).padStart(8, "0")).join("")
}

/** computeRequestFingerprint() at the head: SHA-256 of the canonical parameters, with the note trimmed as validateReversalInput() leaves it. */
function fingerprintHex(clientId: string, entryId: string, reasonCode: string, reasonNote: string): string {
  return sha256Hex(JSON.stringify({ clientId, entryId, reasonCode, reasonNote: reasonNote.trim() }))
}

function usd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function entryAmount(entry: EntryRow): number {
  return entry.lines.filter((l) => l.direction === "debit").reduce((sum, l) => sum + l.amountCents, 0)
}

/** Each scenario, and the run that recorded its outcome at the head. A scenario without one is modelled from the code. */
const PRESETS: { id: string; label: string; receiptId?: string; request: { clientId: ClientId; entryId: string; idempotencyKey: string; reasonCode: ReasonCode; reasonNote: string } }[] = [
  { id: "commit", label: "1. Reverse je_1004 (201)", receiptId: "wire-replay-head", request: { clientId: "cli_treasury_01", entryId: "je_1004", idempotencyKey: "idem-rev-je1004-01", reasonCode: "duplicate_posting", reasonNote: "Duplicate batch capture #891" } },
  { id: "replay", label: "2. Exact retry (200 replay)", receiptId: "wire-replay-head", request: { clientId: "cli_treasury_01", entryId: "je_1004", idempotencyKey: "idem-rev-je1004-01", reasonCode: "duplicate_posting", reasonNote: "Duplicate batch capture #891" } },
  { id: "conflict", label: "3. Same key, new reason (409)", receiptId: "conflict-audit-head", request: { clientId: "cli_treasury_01", entryId: "je_1004", idempotencyKey: "idem-rev-je1004-01", reasonCode: "wrong_account", reasonNote: "Altered reason on same key" } },
  { id: "frozen", label: "4. Frozen account je_1005 (422)", request: { clientId: "cli_treasury_01", entryId: "je_1005", idempotencyKey: "idem-rev-je1005-01", reasonCode: "settlement_failed", reasonNote: "Clear frozen holding entry" } },
  { id: "readonly", label: "5. Readonly client (403)", request: { clientId: "cli_auditor_01", entryId: "je_1003", idempotencyKey: "idem-rev-ro-01", reasonCode: "customer_refund", reasonNote: "Readonly check" } },
]

export function IdempotencyLab() {
  const [entries, setEntries] = useState<EntryRow[]>(INITIAL_ENTRIES)
  const [reversals, setReversals] = useState<ReversalRow[]>([])
  const [audits, setAudits] = useState<AuditRow[]>([])
  const [acct1050Status, setAcct1050Status] = useState<AccountStatus>("frozen")
  const [seq, setSeq] = useState(1010)

  const [clientId, setClientId] = useState<ClientId>("cli_treasury_01")
  const [entryId, setEntryId] = useState("je_1004")
  const [idempotencyKey, setIdempotencyKey] = useState("idem-rev-je1004-01")
  const [reasonCode, setReasonCode] = useState<ReasonCode>("duplicate_posting")
  const [reasonNote, setReasonNote] = useState("Duplicate batch capture #891")
  const [activePreset, setActivePreset] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  const previewFp = useMemo(() => fingerprintHex(clientId, entryId, reasonCode, reasonNote).slice(0, 16), [clientId, entryId, reasonCode, reasonNote])
  const { openEvidence } = useReview()
  const recorded = PRESETS.find((preset) => preset.id === activePreset)?.receiptId

  const totals = useMemo(() => {
    let debits = 0
    let credits = 0
    let cash = 0
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (line.direction === "debit") debits += line.amountCents
        else credits += line.amountCents
        if (line.accountId === "acct_1010") cash += line.direction === "debit" ? line.amountCents : -line.amountCents
      }
    }
    return { debits, credits, delta: debits - credits, cash }
  }, [entries])

  function submitRequest(params?: {
    preset?: string | null
    clientId?: ClientId
    entryId?: string
    idempotencyKey?: string
    reasonCode?: ReasonCode
    reasonNote?: string
  }) {
    setActivePreset(params?.preset ?? null)
    const reqClient = params?.clientId ?? clientId
    const reqEntry = params?.entryId ?? entryId
    const reqKey = (params?.idempotencyKey ?? idempotencyKey).trim()
    const reqReason = params?.reasonCode ?? reasonCode
    const reqNote = (params?.reasonNote ?? reasonNote).trim()

    if (params) {
      if (params.clientId !== undefined) setClientId(params.clientId)
      if (params.entryId !== undefined) setEntryId(params.entryId)
      if (params.idempotencyKey !== undefined) setIdempotencyKey(params.idempotencyKey)
      if (params.reasonCode !== undefined) setReasonCode(params.reasonCode)
      if (params.reasonNote !== undefined) setReasonNote(params.reasonNote)
    }

    const client = CLIENTS[reqClient]
    let nextSeq = seq

    if (client.role === "readonly") {
      nextSeq += 1
      setSeq(nextSeq)
      setAudits((prev) => [{ id: `aud_${nextSeq}`, action: "entry.reversal_denied", resourceType: "journal_entry", resourceId: reqEntry, actorClientId: reqClient }, ...prev])
      setOutcome({
        httpStatus: 403,
        code: "FORBIDDEN",
        tone: "bad",
        replayed: false,
        message: "Readonly clients cannot reverse journal entries.",
        ledgerWrite: "None",
        outboxWrite: "None",
        auditWrite: "entry.reversal_denied (on journal_entry)",
        webhookAction: "None",
      })
      return
    }

    if (reqKey.length < 8 || reqKey.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(reqKey)) {
      setOutcome({
        httpStatus: 400,
        code: "INVALID_IDEMPOTENCY_KEY",
        tone: "warn",
        replayed: false,
        message: "Idempotency-Key must be 8 to 128 URL-safe characters.",
        ledgerWrite: "None",
        outboxWrite: "None",
        auditWrite: "None",
        webhookAction: "None",
      })
      return
    }

    const fp = fingerprintHex(reqClient, reqEntry, reqReason, reqNote)
    const existing = reversals.find((r) => r.clientId === reqClient && r.idempotencyKey === reqKey)
    if (existing) {
      if (existing.fingerprint === fp) {
        setOutcome({
          httpStatus: 200,
          code: "REPLAY",
          tone: "info",
          replayed: true,
          message: `Matched (${reqClient}, ${reqKey}). Returned stored ${existing.id} with X-Idempotent-Replay: true and outboxEventId: null.`,
          ledgerWrite: "Skipped (replayed)",
          outboxWrite: "Skipped (response returns null)",
          auditWrite: "None",
          webhookAction: "Suppressed (replayed: true)",
        })
        return
      }
      setOutcome({
        httpStatus: 409,
        code: "IDEMPOTENCY_CONFLICT",
        tone: "bad",
        replayed: false,
        message: `Key ${reqKey} is already bound to ${existing.id} (${existing.originalEntryId}, ${existing.reasonCode}), not (${reqEntry}, ${reqReason}).`,
        ledgerWrite: "Rolled back",
        outboxWrite: "None",
        auditWrite: "None (audit blind spot)",
        webhookAction: "None",
        blindSpot: "The catch block in reversalService.js:126-137 audits ALREADY_REVERSED but skips IDEMPOTENCY_CONFLICT.",
      })
      return
    }

    const target = entries.find((e) => e.id === reqEntry)
    if (!target) {
      setOutcome({
        httpStatus: 404,
        code: "ENTRY_NOT_FOUND",
        tone: "bad",
        replayed: false,
        message: `Journal entry ${reqEntry} was not found.`,
        ledgerWrite: "None",
        outboxWrite: "None",
        auditWrite: "None",
        webhookAction: "None",
      })
      return
    }

    if (target.lifecycleState === "reversed") {
      nextSeq += 1
      setSeq(nextSeq)
      setAudits((prev) => [{ id: `aud_${nextSeq}`, action: "entry.reversal_conflict", resourceType: "journal_entry", resourceId: target.id, actorClientId: reqClient }, ...prev])
      setOutcome({
        httpStatus: 409,
        code: "ALREADY_REVERSED",
        tone: "bad",
        replayed: false,
        message: `Entry ${target.id} was already reversed by ${target.reversedByEntryId}.`,
        ledgerWrite: "Rolled back",
        outboxWrite: "None",
        auditWrite: `entry.reversal_conflict (on ${target.id})`,
        webhookAction: "None",
      })
      return
    }

    if (target.lifecycleState === "reversal") {
      setOutcome({
        httpStatus: 422,
        code: "CANNOT_REVERSE_REVERSAL",
        tone: "bad",
        replayed: false,
        message: `Entry ${target.id} is already a mirror entry and cannot be reversed.`,
        ledgerWrite: "Rolled back",
        outboxWrite: "None",
        auditWrite: "None",
        webhookAction: "None",
      })
      return
    }

    if (target.lines.some((line) => line.accountId === "acct_1050") && acct1050Status !== "active") {
      const errCode = acct1050Status === "closed" ? "ACCOUNT_CLOSED" : "ACCOUNT_FROZEN"
      setOutcome({
        httpStatus: 422,
        code: errCode,
        tone: "bad",
        replayed: false,
        message: `Account 1050 (Settlement Clearing) is ${acct1050Status}; transaction rolled back before any write.`,
        ledgerWrite: "Rolled back",
        outboxWrite: "None",
        auditWrite: "None",
        webhookAction: "None",
      })
      return
    }

    const revEntryId = `je_${nextSeq + 1}`
    const revId = `rev_${nextSeq + 2}`
    const evtId = `evt_${nextSeq + 3}`
    const audId = `aud_${nextSeq + 4}`
    setSeq(nextSeq + 4)

    const compEntry: EntryRow = {
      id: revEntryId,
      reference: `REV-${target.reference}`,
      lifecycleState: "reversal",
      reversedByEntryId: null,
      lines: target.lines.map((l) => ({ ...l, direction: l.direction === "debit" ? "credit" : "debit" })),
    }
    const webhookStatus: WebhookStatus = client.webhookUrl ? "delivered" : "skipped"
    const newRev: ReversalRow = {
      id: revId,
      originalEntryId: target.id,
      reversalEntryId: revEntryId,
      clientId: reqClient,
      idempotencyKey: reqKey,
      reasonCode: reqReason,
      reasonNote: reqNote,
      fingerprint: fp,
      webhookStatus,
    }

    setEntries((prev) => [compEntry, ...prev.map((e) => (e.id === target.id ? { ...e, lifecycleState: "reversed" as const, reversedByEntryId: revEntryId } : e))])
    setReversals((prev) => [newRev, ...prev])
    setAudits((prev) => [{ id: audId, action: "entry.reversed", resourceType: "journal_reversal", resourceId: revId, actorClientId: reqClient }, ...prev])
    setOutcome({
      httpStatus: 201,
      code: "CREATED",
      tone: "good",
      replayed: false,
      message: `Committed ${revId} and mirror entry ${revEntryId} (${compEntry.reference}) for ${usd(entryAmount(target))}. Marked ${target.id} reversed.`,
      ledgerWrite: `${revEntryId} + ${target.id} -> reversed`,
      outboxWrite: `${evtId} (journal.entry.reversed)`,
      auditWrite: `entry.reversed (on ${revId}, not ${target.id})`,
      webhookAction: webhookStatus === "delivered" ? "Signed POST delivered (200)" : "Skipped (webhookUrl is null)",
    })
  }

  function resetAll() {
    setEntries(INITIAL_ENTRIES)
    setReversals([])
    setAudits([])
    setAcct1050Status("frozen")
    setSeq(1010)
    setClientId("cli_treasury_01")
    setEntryId("je_1004")
    setIdempotencyKey("idem-rev-je1004-01")
    setReasonCode("duplicate_posting")
    setReasonNote("Duplicate batch capture #891")
    setActivePreset(null)
    setOutcome(null)
  }

  return (
    <section className="pr42-lab" aria-label="Idempotency and double-entry reversal lab" data-pr42-idem-lab="">
      <div className="pr42-lab-head">
        <h3>
          Reversal endpoint simulator{" "}
          <Cite hunk="reversal-tx" line={42}>
            reversalService.js
          </Cite>
        </h3>
        <button type="button" className="lt-button" onClick={resetAll} data-pr42-lab-reset="">
          Reset ledger
        </button>
      </div>

      <div className="lt-segmented" role="group" aria-label="Quick scenarios">
        {PRESETS.map((preset) => (
          <button key={preset.id} type="button" aria-pressed={activePreset === preset.id} data-pr42-preset={preset.id} onClick={() => submitRequest({ preset: preset.id, ...preset.request })}>
            {preset.label}
          </button>
        ))}
      </div>

      {outcome ? (
        <div className="pr42-response" data-tone={outcome.tone} data-pr42-lab-outcome={`${outcome.httpStatus}-${outcome.code}`}>
          <p className="pr42-response-head">
            <span className="pr42-http-code" data-tone={outcome.tone}>
              HTTP {outcome.httpStatus} {outcome.code}
            </span>
            {outcome.replayed && <span className="pr42-replay-header lt-mono">X-Idempotent-Replay: true</span>}
            {recorded ? (
              <button type="button" className="lt-cite pr42-provenance" onClick={() => openEvidence({ kind: "receipt", id: recorded })} data-pr42-provenance="recorded">
                Recorded
                <ScrollText aria-hidden="true" />
              </button>
            ) : (
              <span className="pr42-provenance" data-pr42-provenance="modelled">
                Modelled
              </span>
            )}
          </p>
          <p className="pr42-response-msg">{outcome.message}</p>
          <dl className="pr42-effects">
            <div>
              <dt>Ledger</dt>
              <dd>{outcome.ledgerWrite}</dd>
            </div>
            <div>
              <dt>Outbox</dt>
              <dd>{outcome.outboxWrite}</dd>
            </div>
            <div>
              <dt>Audit</dt>
              <dd>{outcome.auditWrite}</dd>
            </div>
            <div>
              <dt>Webhook</dt>
              <dd>{outcome.webhookAction}</dd>
            </div>
          </dl>
          {outcome.blindSpot && (
            <p className="pr42-response-msg">
              <StatusMark status="removed">Review finding</StatusMark> {outcome.blindSpot}{" "}
              <Cite hunk="reversal-tx" line={127}>
                Inspect catch block
              </Cite>
            </p>
          )}
        </div>
      ) : (
        <p className="pr42-hint">Pick a scenario, or write your own request below. The ledger, outbox and audit tables update as each request lands.</p>
      )}

      <dl className="pr42-stats">
        <div>
          <dt>Operating Cash (1010)</dt>
          <dd data-pr42-cash="">{usd(totals.cash)}</dd>
        </div>
        <div>
          <dt>Trial balance delta</dt>
          <dd data-tone="good">{usd(totals.delta)}</dd>
        </div>
        <div>
          <dt>Debits = credits</dt>
          <dd>{usd(totals.debits)}</dd>
        </div>
        <div>
          <dt>Reversals / audit rows</dt>
          <dd>
            {reversals.length} / {audits.length}
          </dd>
        </div>
      </dl>

      <div className="pr42-tables">
        <div className="pr42-table-block">
          <p className="pr42-table-title">journal_entries ({entries.length})</p>
          <div className="pr42-table-scroll">
            <table className="pr42-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Reference</th>
                  <th>Lifecycle</th>
                  <th className="pr42-num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="lt-mono">{entry.id}</td>
                    <td className="lt-mono">{entry.reference}</td>
                    <td>
                      <StatusMark status={entry.lifecycleState === "reversal" ? "added" : entry.lifecycleState === "reversed" ? "modified" : "unchanged"}>{entry.lifecycleState}</StatusMark>
                    </td>
                    <td className="pr42-num">{usd(entryAmount(entry))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="pr42-table-block">
          <p className="pr42-table-title">
            journal_reversals ({reversals.length}) and audit_logs ({audits.length})
          </p>
          {reversals.length === 0 && audits.length === 0 ? (
            <p className="pr42-hint">No reversals or audit rows yet. Run scenario 1 to reverse je_1004, then try 2 (replay) and 3 (conflict).</p>
          ) : (
            <div className="pr42-table-scroll">
              <table className="pr42-table">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th>ID or action</th>
                    <th>Key or target</th>
                  </tr>
                </thead>
                <tbody>
                  {reversals.map((rev) => (
                    <tr key={rev.id}>
                      <td className="lt-mono">reversals</td>
                      <td className="lt-mono">
                        {rev.id} ({rev.webhookStatus})
                      </td>
                      <td className="lt-mono">
                        {rev.clientId}::{rev.idempotencyKey}
                      </td>
                    </tr>
                  ))}
                  {audits.map((aud) => (
                    <tr key={aud.id}>
                      <td className="lt-mono">audit</td>
                      <td className="lt-mono">{aud.action}</td>
                      <td className="lt-mono">
                        {aud.resourceType}:{aud.resourceId}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="pr42-composer">
        <p className="pr42-table-title">Write your own request</p>
        <div className="pr42-fields">
          <div className="pr42-field">
            <label htmlFor="pr42-client">X-Client-Id</label>
            <select id="pr42-client" value={clientId} onChange={(e) => setClientId(e.target.value as ClientId)}>
              {(Object.keys(CLIENTS) as ClientId[]).map((id) => (
                <option key={id} value={id}>
                  {CLIENTS[id].label}
                </option>
              ))}
            </select>
          </div>
          <div className="pr42-field">
            <label htmlFor="pr42-entry">Target entry</label>
            <select id="pr42-entry" value={entryId} onChange={(e) => setEntryId(e.target.value)}>
              {entries.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.id} ({entry.reference} - {entry.lifecycleState})
                </option>
              ))}
            </select>
          </div>
          <div className="pr42-field">
            <label htmlFor="pr42-key">Idempotency-Key</label>
            <input id="pr42-key" className="pr42-mono-in" type="text" value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} />
          </div>
          <div className="pr42-field">
            <label htmlFor="pr42-reason">reasonCode</label>
            <select id="pr42-reason" value={reasonCode} onChange={(e) => setReasonCode(e.target.value as ReasonCode)}>
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="pr42-field">
            <label htmlFor="pr42-note">reasonNote</label>
            <input id="pr42-note" type="text" value={reasonNote} onChange={(e) => setReasonNote(e.target.value)} />
          </div>
          <div className="pr42-field">
            <label htmlFor="pr42-acct1050">Acct 1050 status (je_1005)</label>
            <select id="pr42-acct1050" value={acct1050Status} onChange={(e) => setAcct1050Status(e.target.value as AccountStatus)}>
              <option value="frozen">frozen (422 ACCOUNT_FROZEN)</option>
              <option value="closed">closed (422 ACCOUNT_CLOSED)</option>
              <option value="active">active (unfrozen - allows reversal)</option>
            </select>
          </div>
        </div>
        <div className="pr42-send">
          <span className="pr42-fp">
            Fingerprint prefix <span className="lt-mono">{previewFp}</span>
          </span>
          <button type="button" className="lt-button" data-variant="solid" onClick={() => submitRequest()} data-pr42-lab-send="">
            Send POST /v1/entries/{entryId}/reverse
          </button>
        </div>
      </div>
    </section>
  )
}
