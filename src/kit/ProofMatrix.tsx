import { ExternalLink, FileCode2 } from "lucide-react"
import type { CSSProperties, ReactNode } from "react"
import type { AuditFinding, CodeAnchor, ExecutionProof, OperationalRule, ProofSummary, RolloutCell, RolloutSection } from "../types/review"
import { useOptionalReview } from "./ReviewContext"
import { Section } from "./Typography"
import "./ProofMatrix.css"

function AnchorsButton({ title, anchors, label }: { title: string; anchors?: CodeAnchor[]; label?: string }) {
  const review = useOptionalReview()
  if (!review || !anchors || anchors.length === 0) return null
  return (
    <button type="button" className="lt-link-button" onClick={() => review.openEvidence({ kind: "anchors", title, anchors })}>
      <FileCode2 aria-hidden="true" />
      {label ?? "Code"} ({anchors.length})
    </button>
  )
}

function Column({ tone, title, count, children }: { tone: "good" | "info" | "unchanged"; title: string; count: number; children: ReactNode }) {
  return (
    <section className="pm-column" data-tone={tone}>
      <header className="pm-head">
        <h3 className="lt-status" data-tone={tone}>
          {title}
        </h3>
        <span className="pm-count">{count}</span>
      </header>
      <ul className="pm-items">{children}</ul>
    </section>
  )
}

function formatWhereUrl(raw: string): string {
  const actionsJob = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(raw)
  if (actionsJob) return `CI run ${actionsJob[1]} · job ${actionsJob[2]}`
  const actionsRun = /\/actions\/runs\/(\d+)/.exec(raw)
  if (actionsRun) return `CI run ${actionsRun[1]}`
  try {
    const url = new URL(raw)
    const clean = url.pathname.replace(/\/$/, "")
    return clean.length > 36 ? `${url.host}/…${clean.slice(-26)}` : `${url.host}${clean}`
  } catch {
    return raw
  }
}

function Execution({ item, focused }: { item: ExecutionProof; focused: boolean }) {
  const isUrl = /^https?:\/\//.test(item.where)
  return (
    <li className="pm-item" data-proof={item.id} data-focused={focused ? "" : undefined}>
      {item.code && <p className="pm-id lt-mono">{item.code}</p>}
      <p className="pm-result">{item.result}</p>
      {isUrl ? (
        <p className="pm-where">
          <a className="lt-link-button" href={item.where} title={item.where} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
            {formatWhereUrl(item.where)}
          </a>
        </p>
      ) : (
        <p className="pm-where">{item.where}</p>
      )}
      {item.observed_output && <p className="pm-output lt-mono">{item.observed_output}</p>}
      <div className="pm-foot">
        {item.executed_head && <span className="lt-mono pm-sha">ran at {item.executed_head.slice(0, 9)}</span>}
        <AnchorsButton title={item.code ?? item.result} anchors={item.anchors} />
      </div>
    </li>
  )
}

function Finding({ item, focused }: { item: AuditFinding; focused: boolean }) {
  return (
    <li className="pm-item" data-proof={item.id} data-focused={focused ? "" : undefined}>
      {item.code && <p className="pm-id lt-mono">{item.code}</p>}
      <p className="pm-title">{item.title}</p>
      <p className="pm-summary">{item.summary}</p>
      {item.next_step && (
        <p className="pm-next">
          <span>Next step</span> {item.next_step}
        </p>
      )}
      <div className="pm-foot">
        <AnchorsButton title={item.title} anchors={item.anchors} />
      </div>
    </li>
  )
}

/**
 * What is proven by running it, what an independent audit read in the code,
 * and what nobody has run live yet. A column with nothing in it drops out.
 */
export function ProofMatrix({ proof, focusId }: { proof: ProofSummary; focusId?: string }) {
  const executed = proof.provenByExecution ?? []
  const audited = proof.independentAudit ?? []
  const untested = proof.notTestedLiveYet ?? []
  const columns = [executed, audited, untested].filter((items) => items.length > 0).length
  if (columns === 0) return null
  return (
    <div className="pm-wrap">
      <div className="pm" data-proof-matrix="" style={{ "--pm-columns": columns } as CSSProperties}>
        {executed.length > 0 && (
          <Column tone="good" title="Proven by execution" count={executed.length}>
            {executed.map((item) => (
              <Execution key={item.id} item={item} focused={item.id === focusId} />
            ))}
          </Column>
        )}
        {audited.length > 0 && (
          <Column tone="info" title="Independent audit" count={audited.length}>
            {audited.map((item) => (
              <Finding key={item.id} item={item} focused={item.id === focusId} />
            ))}
          </Column>
        )}
        {untested.length > 0 && (
          <Column tone="unchanged" title="Not tested live yet" count={untested.length}>
            {untested.map((item) => (
              <Finding key={item.id} item={item} focused={item.id === focusId} />
            ))}
          </Column>
        )}
      </div>
    </div>
  )
}

function Cell({ cell }: { cell: RolloutCell }) {
  const { text, eyebrow, detail, mono } = typeof cell === "string" ? { text: cell } : cell
  return (
    <>
      {eyebrow && <p className="lt-rollout-eyebrow">{eyebrow}</p>}
      <p className="lt-rollout-text" data-mono={mono ? "" : undefined}>
        {text}
      </p>
      {detail && <p className="lt-rollout-detail">{detail}</p>}
    </>
  )
}

/** A list of findings or rules; the short-code column shows only when an item has a code. */
export function PlainList({ items }: { items: (Pick<OperationalRule, "id" | "code" | "title" | "summary" | "anchors"> & { tone?: ReactNode })[] }) {
  const coded = items.some((item) => item.code || item.tone)
  return (
    <ul className="lt-plain-list" data-uncoded={coded ? undefined : ""}>
      {items.map((item) => (
        <li key={item.id} data-proof={item.id}>
          {coded && (item.tone ?? <span className="lt-mono lt-plain-id">{item.code}</span>)}
          <div className="lt-plain-stack">
            {item.title && <p className="lt-plain-title">{item.title}</p>}
            <p className="lt-plain-body">{item.summary}</p>
            <AnchorsButton title={item.code ? `${item.code}: ${item.title}` : item.title} anchors={item.anchors} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** One rollout section: a table, a list of rules, or a list of notes, all from data. */
export function RolloutSectionView({ section }: { section: RolloutSection }) {
  switch (section.kind) {
    case "table":
      return (
        <Section title={section.title} aside={section.aside} id={`rollout-${section.id}`}>
          <div className="lt-rollout-wrap" tabIndex={0} role="region" aria-label={section.title}>
            <table className="lt-rollout-table">
              <thead>
                <tr>
                  {section.columns.map((column) => (
                    <th key={column.id} scope="col">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row.id}>
                    {section.columns.map((column) => (
                      <td key={column.id}>{row.cells[column.id] !== undefined && <Cell cell={row.cells[column.id]!} />}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {section.anchors && section.anchors.length > 0 && (
            <div>
              <AnchorsButton title={section.title} anchors={section.anchors} label={section.anchorsLabel} />
            </div>
          )}
        </Section>
      )
    case "rules":
      return (
        <Section title={section.title} aside={section.aside} id={`rollout-${section.id}`}>
          <PlainList items={section.rules} />
        </Section>
      )
    case "notes":
      return (
        <Section title={section.title} aside={section.aside} id={`rollout-${section.id}`}>
          <PlainList items={section.notes.map((note, i) => ({ id: String(i), title: "", summary: note }))} />
        </Section>
      )
  }
}
