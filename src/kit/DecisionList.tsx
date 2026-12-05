import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { ChevronDown, FileCode2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { AuditStatus, DecisionEntry } from "../types/review"
import { useOptionalReview } from "./ReviewContext"
import { AUDIT_LABEL, AuditMark, countOf } from "./Typography"
import "./DecisionList.css"

/** Where a decision was made, as the data names it: "design_doc" reads as "Design doc". */
function originLabel(kind: string): string {
  const words = kind.replace(/[_-]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const AUDIT_ORDER: AuditStatus[] = ["CONFIRMED_IN_CODE", "PARTIALLY_MATCHES", "CONTRADICTED_IN_CODE", "UNVERIFIED_LIVE"]
const ALL = "all"

export interface DecisionListProps {
  decisions: DecisionEntry[]
  /** Fix the list to one subsystem and hide the subsystem filter. */
  subsystemId?: string
  /** Open and scroll to this decision, e.g. from #/decisions/<id>. */
  openId?: string
}

function DecisionItem({ decision, number, defaultOpen }: { decision: DecisionEntry; number: number; defaultOpen: boolean }) {
  const review = useOptionalReview()
  const subsystem = review?.index.subsystems.get(decision.subsystemId)
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (defaultOpen) ref.current?.scrollIntoView({ block: "start" })
  }, [defaultOpen])

  return (
    <li ref={ref} className="dl-item" id={`decision-${decision.id}`} data-decision={decision.id}>
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger className="dl-trigger">
          <span className="dl-number lt-mono">{String(number).padStart(2, "0")}</span>
          <span className="dl-heading">
            <span className="dl-title">{decision.title}</span>
            <span className="dl-meta">
              <AuditMark status={decision.auditStatus} />
              {subsystem && <span className="dl-subsystem">{subsystem.label}</span>}
            </span>
          </span>
          <ChevronDown className="dl-chevron" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsiblePanel className="dl-panel">
          <dl className="dl-fields">
            <div>
              <dt>What ships</dt>
              <dd>{decision.whatShips}</dd>
            </div>
            <div>
              <dt>Stated rationale</dt>
              <dd>{decision.statedRationale}</dd>
            </div>
            {decision.alternativesExplored && (
              <div>
                <dt>Alternatives explored</dt>
                <dd>{decision.alternativesExplored}</dd>
              </div>
            )}
            {decision.auditNote && (
              <div>
                <dt>Independent audit</dt>
                <dd>{decision.auditNote}</dd>
              </div>
            )}
            {decision.origin && (
              <div>
                <dt>Origin</dt>
                <dd>
                  <p className="dl-origin-kind">{originLabel(decision.origin.kind)}</p>
                  {decision.origin.references && decision.origin.references.length > 0 && (
                    <ul className="dl-origin-refs">
                      {decision.origin.references.map((reference) => (
                        <li key={reference}>
                          {/^https?:\/\//.test(reference) ? (
                            <a href={reference} target="_blank" rel="noreferrer">
                              {reference}
                            </a>
                          ) : (
                            reference
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {decision.anchors && decision.anchors.length > 0 && review && (
            <button
              type="button"
              className="lt-link-button"
              onClick={() => review.openEvidence({ kind: "anchors", title: decision.title, anchors: decision.anchors ?? [] })}
            >
              <FileCode2 aria-hidden="true" />
              Code behind this decision ({decision.anchors.length})
            </button>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </li>
  )
}

export function DecisionList({ decisions, subsystemId, openId }: DecisionListProps) {
  const review = useOptionalReview()
  const [audit, setAudit] = useState<string>(ALL)
  const [subsystem, setSubsystem] = useState<string>(subsystemId ?? ALL)
  const statuses = AUDIT_ORDER.filter((status) => decisions.some((decision) => decision.auditStatus === status))
  const subsystemIds = [...new Set(decisions.map((decision) => decision.subsystemId))]
  const shown = decisions.filter(
    (decision) => (audit === ALL || decision.auditStatus === audit) && (subsystem === ALL || decision.subsystemId === subsystem),
  )
  const count = (status: AuditStatus) =>
    decisions.filter((decision) => decision.auditStatus === status && (subsystem === ALL || decision.subsystemId === subsystem)).length

  return (
    <div className="dl" data-decision-list="">
      <div className="dl-filters">
        <SegmentedControl value={audit} onValueChange={(value) => setAudit(value ?? ALL)} aria-label="Audit verdict">
          <SegmentedControlIndicator />
          <SegmentedControlItem value={ALL}>All</SegmentedControlItem>
          {statuses.map((status) => (
            <SegmentedControlItem key={status} value={status}>
              {AUDIT_LABEL[status]} <span className="dl-count">{count(status)}</span>
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        {!subsystemId && subsystemIds.length > 1 && (
          <Select value={subsystem} onValueChange={(value) => setSubsystem((value as string | null) ?? ALL)}>
            <SelectLabel className="lt-visually-hidden">Subsystem</SelectLabel>
            <SelectTrigger className="dl-select">
              <SelectValue />
              <ChevronDown aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className="dl-select-content">
              <SelectItem value={ALL} className="dl-select-item">
                All subsystems
              </SelectItem>
              {subsystemIds.map((id) => (
                <SelectItem key={id} value={id} className="dl-select-item">
                  {review?.index.subsystems.get(id)?.label ?? id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <p className="dl-summary">
        {shown.length} of {countOf(decisions.length, "decision")}
      </p>
      <ol className="dl-list">
        {shown.map((decision) => (
          <DecisionItem key={decision.id} decision={decision} number={decisions.indexOf(decision) + 1} defaultOpen={decision.id === openId} />
        ))}
      </ol>
    </div>
  )
}
