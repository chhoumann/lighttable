import { ChevronRight } from "lucide-react"
import { useEffect, useState } from "react"
import { changeRows, parseComparison, revisionCommit, showValue, type ComparisonDocument } from "../projections/comparison"
import { mapApiComparisonToTable, type ApiChangeRow } from "../projections/mappers"
import type { ProjectionProof } from "../types/review"
import { inlineCode } from "./inlineCode"
import { useReview } from "./ReviewContext"
import { StatusMark } from "./Typography"

/*
  A projection proof in the evidence drawer: what Projections extracted,
  with which schema, comparator and release, the stored file's digest, the
  structural rules' verdict, and the changes themselves, read from the
  stripped comparison the packet ships.
*/

/**
 * The changes the preview lists. The stored file keeps every one; the drawer
 * is a preview beside the page, and the phone sheet shows about eight rows a
 * screen, so fifty is several screens: enough to read the shape of a change
 * without scrolling past a 570-change API diff.
 */
export const PREVIEW_ROWS = 50

export function countsText(counts: NonNullable<ProjectionProof["counts"]>): string {
  return `${counts.added} added, ${counts.removed} removed, ${counts.modified} modified${counts.breaking !== undefined ? `, ${counts.breaking} breaking` : ""}`
}

/** A path that wraps after a slash, not inside a name, on a narrow sheet. */
function breakAtSlashes(file: string) {
  const parts = file.split("/")
  return parts.flatMap((part, i) => (i < parts.length - 1 ? [`${part}/`, <wbr key={i} />] : [part]))
}

/** Entities first, then relationships, each in the comparator's order; API rows breaking first. */
function previewRows(doc: ComparisonDocument): ApiChangeRow[] {
  const rows: ApiChangeRow[] = doc.after.extraction.schema === "api/v0" ? mapApiComparisonToTable(doc).rows : changeRows(doc)
  return [...rows.filter((row) => row.collection === "entities"), ...rows.filter((row) => row.collection === "relationships")]
}

function ChangeList({ proof, doc }: { proof: ProjectionProof; doc: ComparisonDocument }) {
  const [open, setOpen] = useState(false)
  const rows = previewRows(doc)
  const listId = `ev-changes-${proof.id}`
  return (
    <div className="ev-setup" data-projection-changes={proof.id} data-open={open ? "" : undefined}>
      <button type="button" className="lt-link-button ev-disclosure" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)} data-projection-toggle="">
        <ChevronRight className="ev-setup-chevron" aria-hidden="true" />
        {open ? "Hide" : "Show"} the {rows.length} extracted {rows.length === 1 ? "change" : "changes"}
      </button>
      {open && (
      <ol className="ev-changes" id={listId}>
        {rows.slice(0, PREVIEW_ROWS).map((row) => (
          <li key={row.id} className="ev-change" data-change-status={row.status}>
            <p className="ev-change-head">
              <StatusMark status={row.status} />
              {row.level && (
                <span className="ev-badge" data-level={row.level}>
                  {row.level}
                </span>
              )}
              <span className="ev-change-kind">{row.kind}</span>
              <code className="ev-change-label">{row.label}</code>
            </p>
            {row.summary && <p className="ev-change-text">{inlineCode(row.summary)}</p>}
            {row.signatureBefore && row.signatureAfter && row.signatureBefore !== row.signatureAfter ? (
              <p className="ev-change-field">
                <del>{row.signatureBefore}</del> <ins>{row.signatureAfter}</ins>
              </p>
            ) : null}
            {row.fields.map((field) => (
              <p key={field.path} className="ev-change-field">
                {field.path}: <del>{showValue(field.before)}</del> <ins>{showValue(field.after)}</ins>
              </p>
            ))}
            {row.evidence && <p className="ev-change-where">{breakAtSlashes(row.evidence)}</p>}
          </li>
        ))}
      </ol>
      )}
      {open && rows.length > PREVIEW_ROWS && (
        <p className="ev-anchor-note" data-projection-more="">
          And {rows.length - PREVIEW_ROWS} more in <span className="lt-mono">{proof.file}</span>.
        </p>
      )}
    </div>
  )
}

export function ProjectionEvidence({ proof }: { proof: ProjectionProof }) {
  const { review } = useReview()
  const url = review.projectionFiles?.[proof.id]
  const [doc, setDoc] = useState<ComparisonDocument | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!url) return
    let live = true
    fetch(url)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((json) => live && setDoc(parseComparison(json)))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [url])
  const commits = doc && ([revisionCommit(doc, "before"), revisionCommit(doc, "after")] as const)
  return (
    <div className="ev-receipt" data-projection-evidence={proof.id}>
      <dl className="ev-receipt-facts">
        <div>
          <dt>Schema</dt>
          <dd className="lt-mono">{proof.schema}</dd>
        </div>
        <div>
          <dt>Comparator</dt>
          <dd className="lt-mono">{proof.comparator}</dd>
        </div>
        {proof.toolchain && (
          <div>
            <dt>Projections</dt>
            <dd className="lt-mono">{proof.toolchain}</dd>
          </div>
        )}
        {proof.counts && (
          <div>
            <dt>Changes</dt>
            <dd>{countsText(proof.counts)}</dd>
          </div>
        )}
      </dl>
      <p className="ev-badges">
        <span className="ev-badge lt-mono" title={`sha256 ${proof.sha256}`} data-projection-sha="">
          sha256 {proof.sha256.slice(0, 12)}
        </span>
        {proof.enforce && (
          <span className="ev-badge" data-enforce={proof.enforce.status}>
            {proof.enforce.status === "pass" ? "Rules pass" : "Rules fail"}
            {proof.enforce.rulesChecked !== undefined && ` (${proof.enforce.rulesChecked} checked)`}
          </span>
        )}
      </p>
      {proof.enforce?.status === "fail" && proof.enforce.summary && <p className="ev-anchor-note">{proof.enforce.summary}</p>}
      {commits?.[0] && commits[1] && (
        <p className="ev-anchor-note">
          Extracted at base <span className="lt-mono">{commits[0].slice(0, 9)}</span> and head <span className="lt-mono">{commits[1].slice(0, 9)}</span>.
        </p>
      )}
      {doc ? <ChangeList proof={proof} doc={doc} /> : <p className="ev-missing">{failed || !url ? "The comparison could not be loaded." : "Loading the comparison..."}</p>}
    </div>
  )
}
