import { Cite, StatusMark } from "@chhoumann/lighttable"
import { useMemo, useState } from "react"
import "./pr42.css"

/*
  Interactive Double-Entry & Idempotency Reversal Lab.
  Models PR #42's exact logic from src/domain/reversalRules.js and
  src/services/reversalService.js so a reviewer can probe replay,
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

/** Deterministic 64-bit hex fingerprint matching canonical parameter tuples from computeRequestFingerprint(). */
function fingerprintHex(clientId: string, entryId: string, reasonCode: string, reasonNote: string): string {
  const canonical = JSON.stringify({ clientId, entryId, reasonCode, reasonNote: reasonNote.trim() })
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`
}

function usd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function entryAmount(entry: EntryRow): number {
  return entry.lines.filter((l) => l.direction === "debit").reduce((sum, l) => sum + l.amountCents, 0)
}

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

  const previewFp = useMemo(() => fingerprintHex(clientId, entryId, reasonCode, reasonNote), [clientId, entryId, reasonCode, reasonNote])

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
          message: `Exact match for (${reqClient}, ${reqKey}). Returns stored ${existing.id} with X-Idempotent-Replay: true and outboxEventId: null.`,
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
        message: `Key ${reqKey} is bound to ${existing.id} (${existing.originalEntryId}, ${existing.reasonCode}), not (${reqEntry}, ${reqReason}).`,
        ledgerWrite: "Rolled back",
        outboxWrite: "None",
        auditWrite: "NONE (audit blind spot)",
        webhookAction: "None",
        blindSpot: "reversalService.js:126-137 only audits ALREADY_REVERSED and skips IDEMPOTENCY_CONFLICT.",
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
        message: `Entry ${target.id} is itself a compensating reversal and cannot be reversed.`,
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
      message: `Committed ${revId} and compensating ${revEntryId} (${compEntry.reference}) for ${usd(entryAmount(target))}. Original ${target.id} moved to reversed.`,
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
        <div>
          <h3>Interactive lab: scoped idempotency, account gates &amp; trial balance</h3>
          <p className="pr42-lab-sub">
            Send sequences of <code>POST /v1/entries/:id/reverse</code> requests against PR #42&apos;s exact{" "}
            <Cite hunk="reversal-tx" line={42}>
              reversalService
            </Cite>{" "}
            and{" "}
            <Cite hunk="reversal-rules" line={50}>
              reversalRules
            </Cite>{" "}
            rules. Watch trial balance stay $0.00 while testing replays, 409 fingerprint conflicts, frozen/closed accounts, and audit log coverage.
          </p>
        </div>
        <button type="button" className="lt-button" onClick={resetAll} data-pr42-lab-reset="">
          Reset ledger
        </button>
      </div>

      <div className="pr42-presets" role="group" aria-label="Quick scenarios">
        <button
          type="button"
          className="lt-button"
          data-variant={activePreset === "commit" ? "solid" : undefined}
          aria-pressed={activePreset === "commit"}
          data-pr42-preset="commit"
          onClick={() =>
            submitRequest({
              preset: "commit",
              clientId: "cli_treasury_01",
              entryId: "je_1004",
              idempotencyKey: "idem-rev-je1004-01",
              reasonCode: "duplicate_posting",
              reasonNote: "Duplicate batch capture #891",
            })
          }
        >
          1. Reverse je_1004 (201)
        </button>
        <button
          type="button"
          className="lt-button"
          data-variant={activePreset === "replay" ? "solid" : undefined}
          aria-pressed={activePreset === "replay"}
          data-pr42-preset="replay"
          onClick={() =>
            submitRequest({
              preset: "replay",
              clientId: "cli_treasury_01",
              entryId: "je_1004",
              idempotencyKey: "idem-rev-je1004-01",
              reasonCode: "duplicate_posting",
              reasonNote: "Duplicate batch capture #891",
            })
          }
        >
          2. Exact retry (200 replay)
        </button>
        <button
          type="button"
          className="lt-button"
          data-variant={activePreset === "conflict" ? "solid" : undefined}
          aria-pressed={activePreset === "conflict"}
          data-pr42-preset="conflict"
          onClick={() =>
            submitRequest({
              preset: "conflict",
              clientId: "cli_treasury_01",
              entryId: "je_1004",
              idempotencyKey: "idem-rev-je1004-01",
              reasonCode: "wrong_account",
              reasonNote: "Altered reason on same key",
            })
          }
        >
          3. Same key, altered reason (409)
        </button>
        <button
          type="button"
          className="lt-button"
          data-variant={activePreset === "frozen" ? "solid" : undefined}
          aria-pressed={activePreset === "frozen"}
          data-pr42-preset="frozen"
          onClick={() =>
            submitRequest({
              preset: "frozen",
              clientId: "cli_treasury_01",
              entryId: "je_1005",
              idempotencyKey: "idem-rev-je1005-01",
              reasonCode: "settlement_failed",
              reasonNote: "Clear frozen holding entry",
            })
          }
        >
          4. Frozen acct je_1005 (422)
        </button>
        <button
          type="button"
          className="lt-button"
          data-variant={activePreset === "readonly" ? "solid" : undefined}
          aria-pressed={activePreset === "readonly"}
          data-pr42-preset="readonly"
          onClick={() =>
            submitRequest({
              preset: "readonly",
              clientId: "cli_auditor_01",
              entryId: "je_1003",
              idempotencyKey: "idem-rev-ro-01",
              reasonCode: "customer_refund",
              reasonNote: "Readonly check",
            })
          }
        >
          5. Readonly caller (403)
        </button>
      </div>

      <div className="pr42-kpi-bar">
        <div className="pr42-kpi">
          <span className="pr42-kpi-label">Operating Cash (1010)</span>
          <span className="pr42-kpi-val" data-pr42-cash="">
            {usd(totals.cash)}
          </span>
        </div>
        <div className="pr42-kpi">
          <span className="pr42-kpi-label">Trial Balance Delta</span>
          <span className="pr42-kpi-val" data-tone="good">
            {usd(totals.delta)}
          </span>
        </div>
        <div className="pr42-kpi">
          <span className="pr42-kpi-label">Total Debits = Credits</span>
          <span className="pr42-kpi-val">{usd(totals.debits)}</span>
        </div>
        <div className="pr42-kpi">
          <span className="pr42-kpi-label">Reversals / Audit Rows</span>
          <span className="pr42-kpi-val">
            {reversals.length} / {audits.length}
          </span>
        </div>
      </div>

      {outcome && (
        <div className="pr42-response" data-tone={outcome.tone} data-pr42-lab-outcome={`${outcome.httpStatus}-${outcome.code}`}>
          <div className="pr42-response-head">
            <span className="pr42-http-code">
              HTTP {outcome.httpStatus} {outcome.code}
            </span>
            {outcome.replayed && <span className="lt-mono">X-Idempotent-Replay: true</span>}
          </div>
          <p className="pr42-response-msg">{outcome.message}</p>
          <div className="pr42-effects">
            <span>
              <strong>Ledger:</strong> {outcome.ledgerWrite}
            </span>
            <span>
              <strong>Outbox:</strong> {outcome.outboxWrite}
            </span>
            <span>
              <strong>Audit:</strong> {outcome.auditWrite}
            </span>
            <span>
              <strong>Webhook:</strong> {outcome.webhookAction}
            </span>
          </div>
          {outcome.blindSpot && (
            <p className="pr42-response-msg">
              <strong>Review finding:</strong> {outcome.blindSpot}{" "}
              <Cite hunk="reversal-tx" line={127}>
                Inspect catch block
              </Cite>
            </p>
          )}
        </div>
      )}

      <div className="pr42-composer">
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

      <div className="pr42-fp-bar">
        <span>
          Request fingerprint prefix: <span className="pr42-fp-hash">{previewFp}</span>
        </span>
        <button type="button" className="lt-button" data-variant="solid" onClick={() => submitRequest()} data-pr42-lab-send="">
          Send POST /v1/entries/{entryId}/reverse
        </button>
      </div>

      <div className="pr42-split">
        <div className="pr42-panel">
          <div className="pr42-panel-title">journal_entries ({entries.length})</div>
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
                    <StatusMark status={entry.lifecycleState === "reversal" ? "added" : entry.lifecycleState === "reversed" ? "modified" : "unchanged"}>
                      {entry.lifecycleState}
                    </StatusMark>
                  </td>
                  <td className="pr42-num">{usd(entryAmount(entry))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="pr42-panel">
          <div className="pr42-panel-title">
            journal_reversals ({reversals.length}) &amp; audit_logs ({audits.length})
          </div>
          {reversals.length === 0 && audits.length === 0 ? (
            <p className="pr42-sim-note">No reversals or audit events yet. Click scenario 1 above to reverse je_1004, then run 2 (replay) and 3 (conflict).</p>
          ) : (
            <table className="pr42-table">
              <thead>
                <tr>
                  <th>Table</th>
                  <th>ID / Action</th>
                  <th>Key / Target</th>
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
          )}
        </div>
      </div>
    </section>
  )
}
