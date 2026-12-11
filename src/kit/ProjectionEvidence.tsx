import { ChevronRight, Layers } from "lucide-react"
import { useEffect, useState } from "react"
import { changeRows, comparisonFacts, parseComparison, revisionCommit, showValue, type ComparisonDocument, type EnforceRule } from "../projections/comparison"
import { mapApiComparisonToTable, type ApiChangeRow } from "../projections/mappers"
import type { ProjectionProof } from "../types/review"
import { inlineCode } from "./inlineCode"
import { useOptionalReview, useReview } from "./ReviewContext"
import { StatusMark } from "./Typography"
import { shortSha } from "./code/anchors"

/*
  A stored comparison in the evidence drawer: what Projections extracted,
  with which schema, comparator and release, the stored file's digest, the
  structural rules' verdict and each rule's, and the changes themselves,
  read from the stripped comparison the packet ships. A finding's proof
  states the facts and the digest; a comparison only a citation or a
  drawing names shows the facts its file holds once it loads.
*/

/**
 * The changes the preview lists. The stored file keeps every one; the drawer
 * is a preview beside the page, and the phone sheet shows about eight rows a
 * screen, so fifty is several screens: enough to read the shape of a change
 * without scrolling past a 570-change API diff.
 */
export const PREVIEW_ROWS = 50

/** A drawing's link to the stored comparison `lighttable extract` mapped it from. Outside a review there is no drawer, so it shows nothing. */
export function ProjectionSource({ id }: { id: string | undefined }) {
  const review = useOptionalReview()
  if (!id || !review) return null
  return (
    <button type="button" className="lt-link-button" onClick={() => review.openEvidence({ kind: "projection", id })} data-source-projection={id}>
      <Layers aria-hidden="true" />
      Extracted from <span className="lt-mono">{id}</span>
    </button>
  )
}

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

/** Each rule `projections enforce` judged, with its own verdict. */
function RuleList({ rules }: { rules: EnforceRule[] }) {
  return (
    <ul className="ev-badges ev-rules" aria-label="Structural rules">
      {rules.map((rule) => (
        <li key={rule.id} className="ev-badge" data-rule-status={rule.status} title={rule.message}>
          <span className="lt-mono">{rule.id}</span>
          {"\u00a0"}
          {rule.status}
        </li>
      ))}
    </ul>
  )
}

function ChangeList({ id, file, doc }: { id: string; file: string; doc: ComparisonDocument }) {
  const [open, setOpen] = useState(false)
  const rows = previewRows(doc)
  const listId = `ev-changes-${id}`
  return (
    <div className="ev-setup" data-projection-changes={id} data-open={open ? "" : undefined}>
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
          And {rows.length - PREVIEW_ROWS} more in <span className="lt-mono">{file}</span>.
        </p>
      )}
    </div>
  )
}

export function ProjectionEvidence({ id, proof }: { id: string; proof?: ProjectionProof }) {
  const { review } = useReview()
  const url = review.projectionFiles?.[id]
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
  const facts = proof ?? (doc && comparisonFacts(doc))
  const rules = doc?.lighttable?.enforce?.rules
  const file = `projections/${id}.json`
  return (
    <div className="ev-receipt" data-projection-evidence={id}>
      {facts && (
        <dl className="ev-receipt-facts">
          <div>
            <dt>Schema</dt>
            <dd className="lt-mono">{facts.schema}</dd>
          </div>
          <div>
            <dt>Comparator</dt>
            <dd className="lt-mono">{facts.comparator}</dd>
          </div>
          {facts.toolchain && (
            <div>
              <dt>Projections</dt>
              <dd className="lt-mono">{facts.toolchain}</dd>
            </div>
          )}
          {facts.counts && (
            <div>
              <dt>Changes</dt>
              <dd>{countsText(facts.counts)}</dd>
            </div>
          )}
        </dl>
      )}
      {(proof || facts?.enforce) && (
        <p className="ev-badges">
          {proof && (
            <span className="ev-badge lt-mono" title={`sha256 ${proof.sha256}`} data-projection-sha="">
              sha256 {proof.sha256.slice(0, 12)}
            </span>
          )}
          {facts?.enforce && (
            <span className="ev-badge" data-enforce={facts.enforce.status}>
              {facts.enforce.status === "pass" ? "Rules pass" : "Rules fail"}
              {facts.enforce.rulesChecked !== undefined && ` (${facts.enforce.rulesChecked} checked)`}
            </span>
          )}
        </p>
      )}
      {rules?.length ? <RuleList rules={rules} /> : null}
      {facts?.enforce?.status === "fail" && facts.enforce.summary && <p className="ev-anchor-note">{facts.enforce.summary}</p>}
      {commits?.[0] && commits[1] && (
        <p className="ev-anchor-note">
          Extracted at base <span className="lt-mono">{shortSha(commits[0])}</span> and head <span className="lt-mono">{shortSha(commits[1])}</span>.
        </p>
      )}
      {doc ? <ChangeList id={id} file={file} doc={doc} /> : <p className="ev-missing">{failed || !url ? "The comparison could not be loaded." : "Loading the comparison..."}</p>}
    </div>
  )
}
