import { Cite, PageHeader, Section, StatusMark, type ImplicationsAssessment, type ReviewMeta, type SubsystemEntry } from "lighttable"
import { ArrowRight } from "lucide-react"
import "./pr42.css"

/*
  Hand-written overview for PR #42. Surfaces the four concrete merge blockers
  with inline code citations, links directly to the ERD and both interactive
  instruments, and keeps links working in both hub (#/r/<slug>/) and standalone (#/) builds.
*/

function reviewHref(subpath: string): string {
  const hash = typeof window !== "undefined" ? window.location.hash : ""
  const match = /^#\/r\/([^/]+)/.exec(hash)
  const prefix = match ? `#/r/${match[1]}` : "#"
  return subpath ? `${prefix}/${subpath}` : `${prefix}/`
}

const DIMENSIONS: { key: keyof Omit<ImplicationsAssessment, "frameworkUrl">; label: string }[] = [
  { key: "alignment", label: "Alignment" },
  { key: "impact", label: "Impact" },
  { key: "verification", label: "Verification" },
  { key: "rollbackCost", label: "Rollback cost" },
  { key: "errorDetection", label: "Error detection" },
]

export function Pr42Overview({
  meta,
  subsystems,
  implications,
}: {
  meta: ReviewMeta
  subsystems: SubsystemEntry[]
  implications: ImplicationsAssessment
}) {
  const verdict = meta.verdict!

  return (
    <div className="lt-page">
      <PageHeader
        eyebrow={`${meta.repository} #${meta.pullRequest}`}
        title={meta.title}
        lead="Adds append-only journal entry reversals, client-scoped idempotency, transactional outbox events, HMAC-signed post-commit webhooks, and a 7-state Treasury Console. Core bookkeeping passes 22/22 tests, but four concrete defects hold merge."
      >
        <dl className="pr42-facts">
          <div>
            <dt>Range</dt>
            <dd className="lt-mono">
              {meta.baseShort}..{meta.headShort}
            </dd>
          </div>
          <div>
            <dt>Diff</dt>
            <dd>
              {meta.fileCount} files (<span className="lt-num-add">+{meta.additions.toLocaleString("en-US")}</span>{" "}
              <span className="lt-num-del">-{meta.deletions}</span>)
            </dd>
          </div>
          <div>
            <dt>Migrations</dt>
            <dd>004-006</dd>
          </div>
          <div>
            <dt>Tests</dt>
            <dd>22/22 pass</dd>
          </div>
        </dl>
      </PageHeader>

      <aside className="pr42-verdict" aria-label="Review verdict">
        <StatusMark status="modified">Hold merge</StatusMark>
        <p className="pr42-verdict-title">{verdict.title}</p>
        <p className="pr42-verdict-summary">{verdict.summary}</p>
        <ol className="pr42-cond-list">
          <li className="pr42-cond-item">
            <span className="pr42-cond-code">C1</span>
            <div className="pr42-cond-body">
              <span className="pr42-cond-head">Description mismatch: migration 006 drops journal_entries.status immediately</span>
              <span className="pr42-cond-detail">
                PR #42 promises <code>status</code> stays for safe rolling deploys, yet{" "}
                <Cite hunk="mig-006" line={17}>
                  006_enforce_lifecycle_and_webhook_index.sql:14-18
                </Cite>{" "}
                drops it now and turns rollback into a one-way schema door.
              </span>
            </div>
          </li>
          <li className="pr42-cond-item">
            <span className="pr42-cond-code">C2</span>
            <div className="pr42-cond-body">
              <span className="pr42-cond-head">Missing deferred-webhook index and blocking DDL locks</span>
              <span className="pr42-cond-detail">
                <Cite hunk="mig-006" line={23}>
                  Migration 006
                </Cite>{" "}
                omits any index on <code>webhook_status</code> needed by{" "}
                <Cite hunk="store-tx-reversals" line={291}>
                  listDeferredReversals()
                </Cite>
                , while{" "}
                <Cite hunk="mig-004" line={45}>
                  004
                </Cite>
                ,{" "}
                <Cite hunk="mig-005" line={5}>
                  005
                </Cite>
                , and 006 run blocking locks without <code>NOT VALID</code>, batching, or <code>CONCURRENTLY</code>.
              </span>
            </div>
          </li>
          <li className="pr42-cond-item">
            <span className="pr42-cond-code">C3</span>
            <div className="pr42-cond-body">
              <span className="pr42-cond-head">Hardcoded fallback HMAC secret, unguarded retry-webhook, and unaudited 409 conflicts</span>
              <span className="pr42-cond-detail">
                <Cite hunk="webhook-dispatcher" line={4}>
                  DEFAULT_SIGNING_KEY
                </Cite>{" "}
                ships active via <code>src/server.js</code>,{" "}
                <Cite hunk="reversal-post-commit" line={191}>
                  retryWebhook()
                </Cite>{" "}
                re-sends already-delivered webhooks across clients, and{" "}
                <Cite hunk="reversal-tx" line={127}>
                  reversalService.js:127
                </Cite>{" "}
                skips audit logging on <code>IDEMPOTENCY_CONFLICT</code>.
              </span>
            </div>
          </li>
          <li className="pr42-cond-item">
            <span className="pr42-cond-code">C4</span>
            <div className="pr42-cond-body">
              <span className="pr42-cond-head">Post-commit crash strands webhook_status = &apos;pending&apos; and SQL is untested live</span>
              <span className="pr42-cond-detail">
                A crash between{" "}
                <Cite hunk="reversal-tx" line={101}>
                  transaction commit
                </Cite>{" "}
                and status update hides the reversal from deferred sweeps; SQL 004-006 have only run regex tests.
              </span>
            </div>
          </li>
        </ol>
      </aside>

      <div className="pr42-callout-strip">
        <div className="pr42-callout-copy">
          <strong>Database diff: 3 SQL migrations across 7 ERD tables (1 table added, 2 modified, 1 column dropped)</strong>
          <span>Inspect the Before → After ERD, lock timeline, and verbatim SQL before looking at application code.</span>
        </div>
        <div className="pr42-callout-actions">
          <a className="lt-button" data-variant="solid" href={reviewHref("architecture/database")}>
            Open ERD &amp; migrations
          </a>
          <a className="lt-button" href={reviewHref("journeys")}>
            View 9 UI captures
          </a>
        </div>
      </div>

      <Section title="Merge risk" aside="Five dimensions assessed before merge">
        <div className="pr42-risk-strip">
          {DIMENSIONS.map(({ key, label }) => {
            const dim = implications[key]
            const status = dim.rating === "high" ? "removed" : dim.rating === "medium" ? "modified" : "added"
            return (
              <a key={key} className="pr42-risk-card" href={reviewHref(`implications/${key}`)}>
                <span className="pr42-risk-card-head">
                  <span className="pr42-risk-name">{label}</span>
                  <StatusMark status={status}>{dim.rating}</StatusMark>
                </span>
                <span className="pr42-risk-note">{dim.verdict}</span>
              </a>
            )
          })}
        </div>
      </Section>

      <Section title="Interactive review instruments" aside="Probe the two hardest behaviors directly">
        <div className="pr42-instruments">
          <a className="pr42-instrument-card" href={reviewHref("subsystem/reversals-core")}>
            <span className="lt-eyebrow">Subsystem: Reversal rules, service &amp; store</span>
            <span className="pr42-instrument-title">Idempotency &amp; Double-Entry Lab</span>
            <span className="pr42-instrument-desc">
              Send real reversal sequences to test 200 replay, 409 fingerprint conflicts (and the missing audit row), frozen/closed account gates, and $0.00 trial balance invariance.
            </span>
            <span className="pr42-instrument-cta">
              Open lab <ArrowRight aria-hidden="true" />
            </span>
          </a>
          <a className="pr42-instrument-card" href={reviewHref("subsystem/http-webhooks")}>
            <span className="lt-eyebrow">Subsystem: HTTP API &amp; signed webhooks</span>
            <span className="pr42-instrument-title">Commit-to-Webhook Fault Simulator</span>
            <span className="pr42-instrument-desc">
              Step across the transaction commit boundary under HTTP 200, HTTP 504 retry, a post-commit process crash (stranded pending row), and duplicate cross-client retry.
            </span>
            <span className="pr42-instrument-cta">
              Open simulator <ArrowRight aria-hidden="true" />
            </span>
          </a>
        </div>
      </Section>

      <Section title="Subsystems" aside="27 files partitioned into 4 review areas">
        <ul className="pr42-subsystems">
          {subsystems.map((sub) => (
            <li key={sub.id}>
              <a className="pr42-sub-row" href={reviewHref(`subsystem/${sub.id}`)}>
                <span className="pr42-sub-name">{sub.label}</span>
                <span className="pr42-sub-summary">{sub.summary}</span>
                <span className="pr42-sub-stats">
                  {sub.fileCount} files · <span className="lt-num-add">+{sub.additions}</span>{" "}
                  <span className="lt-num-del">-{sub.deletions}</span>
                </span>
                <ArrowRight className="pr42-sub-arrow" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}
