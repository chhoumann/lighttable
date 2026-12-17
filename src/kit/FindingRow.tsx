import { Check, ChevronRight, ExternalLink, FileCode2, Network, ScrollText } from "lucide-react"
import { useEffect, useRef } from "react"
import type { Finding, Proof, Receipt, Recommendation } from "../types/review"
import { anchorLabel, parseAnchor, matchesCommit, shortSha } from "./code/anchors"
import { FeedbackNotePin } from "./FeedbackNotePin"
import { inlineCode } from "./inlineCode"
import { RefLinks } from "./narrative/RichText"
import { countsText } from "./ProjectionEvidence"
import { useReview } from "./ReviewContext"

/*
  One finding as a row of the brief's decision table: its title, how it was
  proven, and what to do about it. Opening the row shows the claim, who it
  hurts, the ask, the skeptic's check and the proof itself, with links to
  the views it cites. Code and logs open in the evidence drawer, never
  inline, so the brief stays prose.
*/

export const PROOF_LABEL: Record<Proof["kind"], string> = {
  executed: "Ran it",
  "static-witness": "Read in code",
  "ci-check": "CI",
  "doc-citation": "Docs",
  projection: "Extracted",
}

export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  "fix-now": "Fix now",
  "known-limit": "Known limit",
  drop: "Drop",
}

/** The command's first line, cut where an inline script begins, so a preview names the tool and not the script. */
export function commandHead(command: string): string {
  const line = command.split("\n")[0]!
  const script = line.search(/ -e '| -e "| <<|'/)
  return script > 0 ? `${line.slice(0, script)} ...` : line
}

/** A run's name for a reader: its plain-words label, or the head of its command. */
export function RunName({ receipt }: { receipt: Receipt }) {
  return receipt.label ? (
    <span className="br-run-label" title={receipt.command}>
      {receipt.label}
    </span>
  ) : (
    <code className="br-command" title={receipt.command}>
      $ {commandHead(receipt.command)}
    </code>
  )
}

function sideOf(receipt: Receipt, base: string): string {
  return matchesCommit(receipt.sha, base) ? "base" : "head"
}

function ProofView({ finding }: { finding: Finding }) {
  const { review, index, openEvidence } = useReview()
  const proof = finding.proof
  switch (proof.kind) {
    case "executed": {
      const receipt = index.receipts.get(proof.receiptId)
      if (!receipt) return null
      return (
        <div className="br-proof" data-receipt={receipt.id}>
          <p className="br-proof-head">
            <RunName receipt={receipt} />
            <span className="br-proof-meta">
              exit {receipt.exitCode} at {sideOf(receipt, review.meta.base)} {shortSha(receipt.sha)}
            </span>
          </p>
          <pre className="br-excerpt">{receipt.excerpt}</pre>
          <button type="button" className="lt-link-button" onClick={() => openEvidence({ kind: "receipt", id: receipt.id })} data-open-receipt={receipt.id}>
            <ScrollText aria-hidden="true" />
            Full log
          </button>
        </div>
      )
    }
    case "static-witness":
      return (
        <div className="br-proof" data-witness="">
          <p className="br-proof-head">
            <span className="br-proof-meta">{anchorLabel(parseAnchor(proof.anchor))}</span>
          </p>
          <pre className="br-excerpt">{proof.quote}</pre>
          <button type="button" className="lt-link-button" onClick={() => openEvidence({ kind: "anchors", title: finding.title, anchors: [proof.anchor] })} data-open-witness="">
            <FileCode2 aria-hidden="true" />
            Open the code
          </button>
        </div>
      )
    case "ci-check":
      return (
        <div className="br-proof" data-ci-check="">
          <p className="br-proof-head">
            <span>
              {proof.name}: {proof.conclusion === "success" ? "passed" : "failed"}
            </span>
            <span className="br-proof-meta">at head {shortSha(proof.headSha)}</span>
          </p>
          <a className="lt-link-button" href={proof.url} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
            Open the run
          </a>
        </div>
      )
    case "doc-citation":
      return (
        <div className="br-proof" data-doc-citation="">
          <blockquote className="br-quote">{proof.quote}</blockquote>
          <a className="lt-link-button" href={proof.url} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
            {proof.title ?? "Open the documentation"}
          </a>
        </div>
      )
    case "projection":
      return (
        <div className="br-proof" data-projection={proof.id}>
          <p className="br-proof-head">
            <span>{proof.counts ? countsText(proof.counts) : proof.projectionId}</span>
            <span className="br-proof-meta">
              {proof.projectionId}, {proof.schema}
              {proof.toolchain ? `, projections ${proof.toolchain}` : ""}
            </span>
          </p>
          {proof.enforce && (
            <p className="br-proof-head">
              <span className="ev-badge" data-enforce={proof.enforce.status}>
                {proof.enforce.status === "pass" ? "Rules pass" : "Rules fail"}
              </span>
              {proof.enforce.status === "fail" && proof.enforce.summary && <span className="br-proof-meta">{proof.enforce.summary}</span>}
            </p>
          )}
          <button type="button" className="lt-link-button" onClick={() => openEvidence({ kind: "projection", id: proof.id })} data-open-projection={proof.id}>
            <Network aria-hidden="true" />
            Extracted changes
          </button>
        </div>
      )
    default:
      proof satisfies never
      return null
  }
}

/** `focused` scrolls the row into view, as when a #/finding/<id> link opens it. */
export function FindingRow({ finding, open, focused, onToggle }: { finding: Finding; open: boolean; focused: boolean; onToggle: () => void }) {
  const { isFindingReviewed, toggleFindingReviewed } = useReview()
  const row = useRef<HTMLLIElement>(null)
  const reviewed = isFindingReviewed(finding.id)
  const bodyId = `br-finding-${finding.id}`

  useEffect(() => {
    if (focused) row.current?.scrollIntoView({ block: "start" })
  }, [focused])

  return (
    <li ref={row} className="br-finding" data-finding={finding.id} data-severity={finding.severity} data-open={open ? "" : undefined} data-reviewed={reviewed ? "" : undefined}>
      <div className="br-finding-row">
        <button type="button" className="br-finding-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} data-finding-toggle={finding.id}>
          <ChevronRight className="br-chevron" aria-hidden="true" />
          <span className="br-finding-title">{finding.title}</span>
        </button>
        <span className="br-finding-tags">
          <span className="br-tag" data-proof={finding.proof.kind}>
            {PROOF_LABEL[finding.proof.kind]}
          </span>
          {finding.recommendation && (
            <span className="br-tag" data-recommendation={finding.recommendation}>
              {RECOMMENDATION_LABEL[finding.recommendation]}
            </span>
          )}
          <button
            type="button"
            className="br-reviewed"
            aria-pressed={reviewed}
            aria-label={reviewed ? `Reviewed: ${finding.title}` : `Mark reviewed: ${finding.title}`}
            title={reviewed ? "Reviewed" : "Mark reviewed"}
            onClick={() => toggleFindingReviewed(finding.id)}
            data-reviewed-toggle={finding.id}
          >
            <Check aria-hidden="true" />
          </button>
        </span>
      </div>
      {open && (
        <div className="br-finding-body" id={bodyId}>
          <p className="br-claim">{inlineCode(finding.claim)}</p>
          {finding.impact && (
            <dl className="br-facts">
              <div>
                <dt>Who is hurt</dt>
                <dd>{inlineCode(finding.impact.whoIsHurt)}</dd>
              </div>
              <div>
                <dt>How</dt>
                <dd>{inlineCode(finding.impact.how)}</dd>
              </div>
              <div>
                <dt>How likely</dt>
                <dd>{inlineCode(finding.impact.likelihood)}</dd>
              </div>
              {finding.productionEngineerCheck && (
                <div>
                  <dt>Worth changing?</dt>
                  <dd>{inlineCode(finding.productionEngineerCheck)}</dd>
                </div>
              )}
            </dl>
          )}
          {(finding.ask || finding.recommendation) && (
            <dl className="br-facts">
              {finding.ask && (
                <div>
                  <dt>Change</dt>
                  <dd>{inlineCode(finding.ask)}</dd>
                </div>
              )}
              {finding.recommendation && finding.reason && (
                <div>
                  <dt>{RECOMMENDATION_LABEL[finding.recommendation]}</dt>
                  <dd>{inlineCode(finding.reason)}</dd>
                </div>
              )}
            </dl>
          )}
          {finding.disproveNote && (
            <p className="br-skeptic">
              <span className="br-skeptic-label">Skeptic check</span> {inlineCode(finding.disproveNote)}
            </p>
          )}
          <ProofView finding={finding} />
          <div className="br-finding-foot">
            {finding.see && <RefLinks refs={finding.see} label="Go deeper" finding={finding} />}
            <FeedbackNotePin
              iconOnly
              target={{ targetKey: `finding:${finding.id}`, kind: "finding", label: `Finding: ${finding.title}`, findingId: finding.id, itemId: finding.id, routePath: `finding/${finding.id}` }}
            />
          </div>
        </div>
      )}
    </li>
  )
}
