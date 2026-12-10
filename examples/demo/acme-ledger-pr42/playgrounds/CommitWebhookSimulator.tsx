import { Cite, InteractiveStepper, StatusMark, type StepperStep } from "@chhoumann/lighttable"
import { useState } from "react"
import "./pr42.css"

/*
  Commit-to-Webhook Fault & Retry Boundary Simulator.
  Shows the exact state of four stores (Ledger DB, Outbox, Audit Log, Webhook
  Receiver) across every step of PR #42's post-commit delivery design,
  exposing the HTTP 504 deferral path, the post-commit crash stranded 'pending'
  gap, and the missing delivered-state & ownership guard in retryWebhook().
*/

type FaultMode = "delivered" | "deferred" | "crash" | "dup-retry"
type CardTone = "neutral" | "good" | "warn" | "bad"

interface SimFrame {
  label: string
  phase: string
  ledger: { tone: CardTone; entryState: string; webhookStatus: string; note: string }
  outbox: { tone: CardTone; row: string; status: string; note: string }
  audit: { tone: CardTone; rows: string; note: string }
  receiver: { tone: CardTone; deliveries: string; lastHttp: string; note: string }
  narration: string
  cite?: { hunk: string; line: number; label: string }
}

const MODES: { id: FaultMode; label: string }[] = [
  { id: "delivered", label: "HTTP 200 happy path" },
  { id: "deferred", label: "HTTP 504 → manual retry" },
  { id: "crash", label: "Process crash after commit" },
  { id: "dup-retry", label: "Duplicate cross-client retry" },
]

const FRAMES: Record<FaultMode, SimFrame[]> = {
  delivered: [
    {
      label: "Atomic store.transaction() commits",
      phase: "Inside tx",
      ledger: { tone: "good", entryState: "je_1004: reversed", webhookStatus: "pending", note: "je_1011 (REV-INV-2026-0891) + rev_1012 committed together." },
      outbox: { tone: "good", row: "evt_1013", status: "pending", note: "journal.entry.reversed enqueued in same snapshot." },
      audit: { tone: "neutral", rows: "0 new", note: "auditLog.record runs after transaction returns." },
      receiver: { tone: "neutral", deliveries: "0", lastHttp: "waiting", note: "No network call inside DB transaction." },
      narration: "store.transaction() commits compensating entry je_1011, flips je_1004 to reversed, inserts rev_1012 with webhookStatus='pending', and enqueues outbox evt_1013.",
      cite: { hunk: "reversal-tx", line: 92, label: "reversalService.js:92-125" },
    },
    {
      label: "Post-commit audit row written",
      phase: "Post-commit",
      ledger: { tone: "good", entryState: "je_1004: reversed", webhookStatus: "pending", note: "Durable in store." },
      outbox: { tone: "good", row: "evt_1013", status: "pending", note: "Ready for outboxDispatcher." },
      audit: { tone: "good", rows: "entry.reversed", note: "Written under resourceId = rev_1012 (journal_reversal)." },
      receiver: { tone: "neutral", deliveries: "0", lastHttp: "signing...", note: "HMAC-SHA256 signed (warning: demo key if server.js default)." },
      narration: "entry.reversed is appended to audit_logs outside the transaction under resourceId = rev_1012.",
      cite: { hunk: "reversal-post-commit", line: 148, label: "reversalService.js:148-159" },
    },
    {
      label: "Signed webhook returns HTTP 200",
      phase: "Webhook I/O",
      ledger: { tone: "good", entryState: "je_1004: reversed", webhookStatus: "delivered", note: "updateReversalWebhookStatus sets 'delivered'." },
      outbox: { tone: "neutral", row: "evt_1013", status: "pending", note: "Outbox row stays pending independently of direct webhook." },
      audit: { tone: "good", rows: "entry.reversed", note: "Clean compliance record." },
      receiver: { tone: "good", deliveries: "1", lastHttp: "200 OK", note: "Signature verified with timingSafeEqual." },
      narration: "hooks.acme.example returns HTTP 200 within the 4000ms AbortSignal window. reversalService updates webhook_status to 'delivered' and replies 201 Created.",
      cite: { hunk: "reversal-post-commit", line: 165, label: "reversalService.js:165-188" },
    },
  ],
  deferred: [
    {
      label: "Atomic transaction commits before HTTP call",
      phase: "Inside tx",
      ledger: { tone: "good", entryState: "je_1003: reversed", webhookStatus: "pending", note: "je_1015 + rev_1016 durable." },
      outbox: { tone: "good", row: "evt_1017", status: "pending", note: "journal.entry.reversed committed." },
      audit: { tone: "good", rows: "entry.reversed", note: "Audit recorded post-commit." },
      receiver: { tone: "neutral", deliveries: "0", lastHttp: "connecting", note: "POST https://hooks.acme.example/treasury/ledger" },
      narration: "The ledger transaction commits first so downstream instability can never roll back valid bookkeeping.",
      cite: { hunk: "reversal-post-commit", line: 165, label: "reversalService.js:165" },
    },
    {
      label: "Downstream endpoint returns HTTP 504",
      phase: "Deferral",
      ledger: { tone: "warn", entryState: "je_1003: reversed", webhookStatus: "deferred", note: "Ledger stays intact; status transitions to 'deferred'." },
      outbox: { tone: "good", row: "evt_1017", status: "pending", note: "Durable outbox unaffected." },
      audit: { tone: "warn", rows: "entry.reversed, webhook.deferred", note: "Deferral audited with deliveryId & HTTP 504 error." },
      receiver: { tone: "warn", deliveries: "0 (failed)", lastHttp: "504 Timeout", note: "HTTP 201 still returned to caller with webhookStatus='deferred'." },
      narration: "webhookDispatcher catches HTTP 504 and returns status='deferred'. The HTTP caller receives 201 Created so it knows not to repost the reversal.",
      cite: { hunk: "webhook-dispatcher", line: 44, label: "webhookDispatcher.js:41-48" },
    },
    {
      label: "Operator sweeps ?webhookStatus=deferred and retries",
      phase: "Recovery",
      ledger: { tone: "good", entryState: "je_1003: reversed", webhookStatus: "delivered", note: "listDeferredReversals() found rev_1016 (full scan in SQL: no index in 006)." },
      outbox: { tone: "neutral", row: "evt_1017", status: "pending", note: "Unchanged." },
      audit: { tone: "good", rows: "+ webhook.retried", note: "Manual retry recorded." },
      receiver: { tone: "good", deliveries: "1", lastHttp: "200 OK", note: "Retry succeeded cleanly." },
      narration: "POST /v1/reversals/rev_1016/retry-webhook delivers the payload and transitions webhook_status to 'delivered'. Note: migration 006 omitted a SQL index on webhook_status.",
      cite: { hunk: "mig-006", line: 23, label: "006_enforce_lifecycle_and_webhook_index.sql:23" },
    },
  ],
  crash: [
    {
      label: "Atomic transaction commits with webhook_status = 'pending'",
      phase: "Inside tx",
      ledger: { tone: "good", entryState: "je_1004: reversed", webhookStatus: "pending", note: "rev_1012 written with webhook_status='pending'." },
      outbox: { tone: "good", row: "evt_1013", status: "pending", note: "journal.entry.reversed committed." },
      audit: { tone: "neutral", rows: "0 new", note: "Crash happens before line 148 audit & line 165 webhook." },
      receiver: { tone: "neutral", deliveries: "0", lastHttp: "none", note: "Not yet contacted." },
      narration: "store.transaction() commits durably. Right at line 125, the Node process dies (OOM kill or pod eviction) before lines 148-170 execute.",
      cite: { hunk: "reversal-tx", line: 101, label: "reversalService.js:101-125" },
    },
    {
      label: "Process restarts; operator queries ?webhookStatus=deferred",
      phase: "Blind spot",
      ledger: { tone: "bad", entryState: "je_1004: reversed", webhookStatus: "pending (stranded)", note: "Row stays 'pending' forever; never transitions to 'deferred'." },
      outbox: { tone: "warn", row: "evt_1013", status: "pending", note: "outboxDispatcher does not send webhooks or update journal_reversals." },
      audit: { tone: "bad", rows: "0 (entry.reversed lost)", note: "Post-commit audit log was also lost in the crash." },
      receiver: { tone: "bad", deliveries: "0 (missed)", lastHttp: "never sent", note: "Downstream treasury system never notified." },
      narration: "listDeferredReversals() filters strictly for webhookStatus === 'deferred'. A row stranded in 'pending' is invisible to deferred retry sweeps, and entry.reversed was never written to audit_logs.",
      cite: { hunk: "store-tx-reversals", line: 291, label: "ledgerStore.js:291-297" },
    },
  ],
  "dup-retry": [
    {
      label: "cli_treasury_01 completes reversal and HTTP 200 webhook",
      phase: "Delivered",
      ledger: { tone: "good", entryState: "je_1004: reversed", webhookStatus: "delivered", note: "rev_1012 already delivered to hooks.acme.example." },
      outbox: { tone: "neutral", row: "evt_1013", status: "pending", note: "Committed." },
      audit: { tone: "good", rows: "entry.reversed", note: "Recorded for cli_treasury_01." },
      receiver: { tone: "good", deliveries: "1", lastHttp: "200 OK", note: "Treasury webhook already processed once." },
      narration: "rev_1012 is fully complete with webhookStatus === 'delivered' and 1 successful delivery at hooks.acme.example.",
      cite: { hunk: "reversal-post-commit", line: 170, label: "reversalService.js:170" },
    },
    {
      label: "Different client (cli_admin_01) calls POST /v1/reversals/rev_1012/retry-webhook",
      phase: "Missing guard",
      ledger: { tone: "bad", entryState: "je_1004: reversed", webhookStatus: "delivered (overwritten)", note: "retryWebhook() checks neither owner match nor delivered state." },
      outbox: { tone: "neutral", row: "evt_1013", status: "pending", note: "Unchanged." },
      audit: { tone: "warn", rows: "+ webhook.retried (cli_admin_01)", note: "Accepted and logged as normal retry." },
      receiver: { tone: "bad", deliveries: "2 (DUPLICATE)", lastHttp: "200 OK", note: "Second signed POST fired to cli_treasury_01's endpoint." },
      narration: "Confirmed by execution at 5ead60774: retryWebhook() only checks requireWriteClient() and owner.webhookUrl, firing a duplicate webhook delivery on an already-delivered reversal.",
      cite: { hunk: "reversal-post-commit", line: 191, label: "reversalService.js:191-214" },
    },
  ],
}

export function CommitWebhookSimulator() {
  const [mode, setMode] = useState<FaultMode>("crash")
  const frames = FRAMES[mode]

  const steps: StepperStep[] = frames.map((frame, i) => ({
    id: `${mode}-${i}`,
    label: frame.label,
    phase: frame.phase,
    content: (
      <p>
        {frame.narration}{" "}
        {frame.cite && (
          <Cite hunk={frame.cite.hunk} line={frame.cite.line}>
            {frame.cite.label}
          </Cite>
        )}
      </p>
    ),
  }))

  return (
    <div className="pr42-lab" data-pr42-sim-mode={mode}>
      <div className="pr42-lab-head">
        <div>
          <h3>Interactive simulator: commit-to-webhook fault boundaries</h3>
          <p className="pr42-lab-sub">
            Pick a failure mode and step through PR #42&apos;s post-commit boundary to compare what stays consistent in the ledger against what gets deferred, stranded in <code>pending</code>, or duplicated on retry.
          </p>
        </div>
      </div>

      <div className="pr42-sim-modes" role="group" aria-label="Webhook fault scenario">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="lt-button"
            data-variant={mode === item.id ? "solid" : undefined}
            aria-pressed={mode === item.id}
            data-pr42-sim-btn={item.id}
            onClick={() => setMode(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <InteractiveStepper
        key={mode}
        title={`Trace: ${MODES.find((m) => m.id === mode)?.label ?? mode}`}
        steps={steps}
        intro={
          <p>
            Step through how <code>reversalService</code> coordinates <code>store.transaction()</code>, <code>outbox_events</code>, <code>audit_logs</code>, and{" "}
            <Cite hunk="webhook-dispatcher" line={20}>
              deliverReversalWebhook
            </Cite>{" "}
            under this scenario.
          </p>
        }
        stage={(index) => {
          const active = index === -1 ? null : frames[index]!
          const ledger = active?.ledger ?? { tone: "neutral" as CardTone, entryState: "je_1004: posted", webhookStatus: "none", note: "No reversal written yet." }
          const outbox = active?.outbox ?? { tone: "neutral" as CardTone, row: "none", status: "idle", note: "4 published, 1 pending (je_1005)." }
          const audit = active?.audit ?? { tone: "neutral" as CardTone, rows: "entry.posted", note: "Baseline audit history only." }
          const receiver = active?.receiver ?? { tone: "neutral" as CardTone, deliveries: "0", lastHttp: "idle", note: "hooks.acme.example listening." }

          return (
            <div className="pr42-sim-grid" data-pr42-sim-step={`${mode}-${index}`}>
              <div className="pr42-sim-card" data-highlight={ledger.tone}>
                <div className="pr42-sim-card-head">
                  <span className="pr42-sim-card-title">Ledger DB</span>
                  <StatusMark status={ledger.tone === "good" ? "added" : ledger.tone === "warn" ? "modified" : ledger.tone === "bad" ? "removed" : "unchanged"}>
                    {ledger.webhookStatus}
                  </StatusMark>
                </div>
                <dl className="pr42-sim-kv">
                  <div>
                    <dt>Entry</dt>
                    <dd>{ledger.entryState}</dd>
                  </div>
                  <div>
                    <dt>webhook_status</dt>
                    <dd>{ledger.webhookStatus}</dd>
                  </div>
                </dl>
                <p className="pr42-sim-note">{ledger.note}</p>
              </div>

              <div className="pr42-sim-card" data-highlight={outbox.tone}>
                <div className="pr42-sim-card-head">
                  <span className="pr42-sim-card-title">outbox_events</span>
                  <StatusMark status={outbox.tone === "good" ? "added" : outbox.tone === "warn" ? "modified" : "unchanged"}>{outbox.status}</StatusMark>
                </div>
                <dl className="pr42-sim-kv">
                  <div>
                    <dt>Event</dt>
                    <dd>{outbox.row}</dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>{outbox.status}</dd>
                  </div>
                </dl>
                <p className="pr42-sim-note">{outbox.note}</p>
              </div>

              <div className="pr42-sim-card" data-highlight={audit.tone}>
                <div className="pr42-sim-card-head">
                  <span className="pr42-sim-card-title">audit_logs</span>
                  <StatusMark status={audit.tone === "good" ? "added" : audit.tone === "warn" ? "modified" : audit.tone === "bad" ? "removed" : "unchanged"}>
                    {audit.tone === "bad" ? "missing" : audit.tone === "neutral" ? "baseline" : "recorded"}
                  </StatusMark>
                </div>
                <dl className="pr42-sim-kv">
                  <div>
                    <dt>Actions</dt>
                    <dd>{audit.rows}</dd>
                  </div>
                </dl>
                <p className="pr42-sim-note">{audit.note}</p>
              </div>

              <div className="pr42-sim-card" data-highlight={receiver.tone}>
                <div className="pr42-sim-card-head">
                  <span className="pr42-sim-card-title">Webhook Receiver</span>
                  <StatusMark status={receiver.tone === "good" ? "added" : receiver.tone === "warn" ? "modified" : receiver.tone === "bad" ? "removed" : "unchanged"}>
                    {receiver.lastHttp}
                  </StatusMark>
                </div>
                <dl className="pr42-sim-kv">
                  <div>
                    <dt>Deliveries</dt>
                    <dd>{receiver.deliveries}</dd>
                  </div>
                  <div>
                    <dt>Last HTTP</dt>
                    <dd>{receiver.lastHttp}</dd>
                  </div>
                </dl>
                <p className="pr42-sim-note">{receiver.note}</p>
              </div>
            </div>
          )
        }}
      />
    </div>
  )
}
