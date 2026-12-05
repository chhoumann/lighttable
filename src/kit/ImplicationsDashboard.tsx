import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ArrowRight, ExternalLink, FileCode2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type {
  CodeAnchor,
  ImplicationsAssessment,
  RiskItem,
  RiskRating,
} from "../types/review"
import { useOptionalReview } from "./ReviewContext"
import { Tone } from "./Typography"
import "./ImplicationsDashboard.css"

export type RiskDimensionKey = "alignment" | "impact" | "verification" | "rollback" | "detection"

export const RATING_TONE: Record<RiskRating, "good" | "warn" | "bad"> = {
  low: "good",
  medium: "warn",
  high: "bad",
}

const RATING_SHORT: Record<RiskRating, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
}

export const RATING_LABEL: Record<RiskRating, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
}

export const RISK_DIMENSIONS: { key: RiskDimensionKey; label: string; short: string }[] = [
  { key: "alignment", label: "Alignment", short: "Alignment" },
  { key: "impact", label: "Impact", short: "Impact" },
  { key: "verification", label: "Verification", short: "Verification" },
  { key: "rollback", label: "Rollback cost", short: "Rollback" },
  { key: "detection", label: "Error detection", short: "Detection" },
]

export function ratingOf(implications: ImplicationsAssessment, key: RiskDimensionKey): { rating: RiskRating; verdict: string } {
  switch (key) {
    case "alignment":
      return implications.alignment
    case "impact":
      return implications.impact
    case "verification":
      return implications.verification
    case "rollback":
      return implications.rollbackCost
    case "detection":
      return implications.errorDetection
  }
}

function AnchorsLink({ title, anchors }: { title: string; anchors?: CodeAnchor[] }) {
  const review = useOptionalReview()
  if (!review || !anchors || anchors.length === 0) return null
  return (
    <button
      type="button"
      className="lt-link-button"
      onClick={() => review.openEvidence({ kind: "anchors", title, anchors })}
    >
      <FileCode2 aria-hidden="true" />
      Code ({anchors.length})
    </button>
  )
}

/** Proof item ids as links to their place on the proof page, so a bare `T01` is never left undefined. */
function Receipts({ ids }: { ids: string[] }) {
  const review = useOptionalReview()
  const proof = review?.review.proof
  const items = new Map<string, { code?: string; text: string }>([
    ...(proof?.provenByExecution ?? []).map((item) => [item.id, { code: item.code, text: item.result }] as const),
    ...[...(proof?.independentAudit ?? []), ...(proof?.notTestedLiveYet ?? []), ...(proof?.openFollowUps ?? [])].map(
      (item) => [item.id, { code: item.code, text: item.title }] as const,
    ),
  ])
  return (
    <span className="imp-meta-tag imp-receipts">
      See{" "}
      {ids.map((id, i) => {
        const item = items.get(id)
        const label = item?.code ?? id
        return (
          <span key={id}>
            {i > 0 && ", "}
            {review && item ? (
              <a className="lt-mono" href={review.href({ page: "proof", itemId: id })} title={item.text}>
                {label}
              </a>
            ) : (
              <span className="lt-mono">{label}</span>
            )}
          </span>
        )
      })}
    </span>
  )
}

function RiskRow({ item, tone }: { item: RiskItem; tone?: "good" | "warn" | "bad" | "info" | "unchanged" }) {
  return (
    <li className="imp-item">
      <div className="imp-item-head">
        <div className="imp-item-title-wrap">
          {tone && <span className="imp-dot" data-tone={tone} aria-hidden="true" />}
          <h4 className="imp-item-title">{item.title}</h4>
        </div>
        <div className="imp-item-meta">
          {item.relationship && <span className="imp-meta-tag lt-mono">{item.relationship.replace(/-/g, " ")}</span>}
          {item.status && <span className="imp-meta-tag lt-mono">{item.status.replace(/-/g, " ")}</span>}
          {item.receiptIds && item.receiptIds.length > 0 && <Receipts ids={item.receiptIds} />}
          {item.executionHead && <span className="imp-meta-tag lt-mono">at {item.executionHead.slice(0, 9)}</span>}
        </div>
      </div>
      <p className="imp-item-detail">{item.detail}</p>
      <div className="imp-item-foot">
        <AnchorsLink title={item.title} anchors={item.anchors} />
        {item.sourceUrl && (
          <a className="lt-link-button" href={item.sourceUrl} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
            CI run
          </a>
        )}
      </div>
    </li>
  )
}

type PanelTone = "good" | "warn" | "bad" | "info" | "unchanged"

interface PanelSpec {
  label: string
  tone: PanelTone
  items: RiskItem[]
  /** The panel's top border color, when it should read as a verdict. */
  mark?: PanelTone
}

function Panel({ label, tone, items, mark }: PanelSpec) {
  return (
    <div className="imp-panel" data-panel-tone={mark}>
      <h3 className="imp-panel-title">
        <Tone tone={tone}>
          {label} ({items.length})
        </Tone>
      </h3>
      <ul className="imp-list">
        {items.map((item) => (
          <RiskRow key={item.id} item={item} />
        ))}
      </ul>
    </div>
  )
}

/** Side-by-side panels; an empty one drops out and its partner takes the full width. */
function Panels({ panels, className = "imp-two-col" }: { panels: PanelSpec[]; className?: string }) {
  const shown = panels.filter((panel) => panel.items.length > 0)
  if (shown.length === 0) return null
  return (
    <div className={className} data-single={shown.length === 1 ? "" : undefined}>
      {shown.map((panel) => (
        <Panel key={panel.label} {...panel} />
      ))}
    </div>
  )
}

/**
 * Compact 5-pillar Merge-Risk summary strip for Overview pages. Clicking any
 * pillar jumps directly to that dimension on #/implications.
 */
export function MergeRiskStrip({ implications }: { implications: ImplicationsAssessment }) {
  const review = useOptionalReview()
  return (
    <div className="imp-strip" data-merge-risk-strip="">
      {RISK_DIMENSIONS.map((dim) => {
        const { rating, verdict } = ratingOf(implications, dim.key)
        return (
          <button
            key={dim.key}
            type="button"
            className="imp-strip-card"
            data-rating={rating}
            onClick={() => review?.navigate({ page: "implications", dimension: dim.key })}
          >
            <span className="imp-strip-top">
              <span className="imp-strip-name">{dim.label}</span>
              <Tone tone={RATING_TONE[rating]}>{RATING_SHORT[rating]}</Tone>
            </span>
            <span className="imp-strip-verdict">{verdict}</span>
            <span className="imp-strip-link">
              Inspect <ArrowRight aria-hidden="true" />
            </span>
          </button>
        )
      })}
    </div>
  )
}

export interface ImplicationsDashboardProps {
  implications: ImplicationsAssessment
  /** Optional focused dimension from #/implications/<dimension>. */
  activeDimension?: string
}

export function ImplicationsDashboard({ implications, activeDimension }: ImplicationsDashboardProps) {
  const [filter, setFilter] = useState<"all" | RiskDimensionKey>(
    activeDimension && RISK_DIMENSIONS.some((d) => d.key === activeDimension)
      ? (activeDimension as RiskDimensionKey)
      : "all",
  )
  const sectionRefs = useRef<Partial<Record<RiskDimensionKey, HTMLElement | null>>>({})

  useEffect(() => {
    if (activeDimension && RISK_DIMENSIONS.some((d) => d.key === activeDimension)) {
      const dim = activeDimension as RiskDimensionKey
      setFilter("all")
      requestAnimationFrame(() => {
        sectionRefs.current[dim]?.scrollIntoView({ behavior: "smooth", block: "start" })
      })
    }
  }, [activeDimension])

  const show = (key: RiskDimensionKey) => filter === "all" || filter === key

  const twoWayAreas = implications.rollbackCost.areas.filter((a) => a.classification === "two-way-door")
  const oneWayAreas = implications.rollbackCost.areas.filter((a) => a.classification !== "two-way-door")
  const sortedPlaybook = [...implications.rollbackCost.incidentRecoveryPlaybook].sort((a, b) => a.sequence - b.sequence)

  return (
    <div className="imp" data-implications-dashboard="">
      <div className="imp-scorecard" role="region" aria-label="Merge risk scorecard">
        {RISK_DIMENSIONS.map((dim) => {
          const { rating, verdict } = ratingOf(implications, dim.key)
          const selected = filter === dim.key
          return (
            <button
              key={dim.key}
              type="button"
              className="imp-score-card"
              data-rating={rating}
              data-selected={selected ? "" : undefined}
              onClick={() => setFilter(selected ? "all" : dim.key)}
              aria-pressed={selected}
            >
              <span className="imp-score-head">
                <span className="imp-score-label">{dim.label}</span>
                <Tone tone={RATING_TONE[rating]}>{RATING_LABEL[rating]}</Tone>
              </span>
              <span className="imp-score-verdict">{verdict}</span>
            </button>
          )
        })}
      </div>

      <div className="imp-filter-bar">
        <SegmentedControl
          value={filter}
          onValueChange={(value) => value && setFilter(value as "all" | RiskDimensionKey)}
          aria-label="Filter merge-risk dimension"
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="all">All five</SegmentedControlItem>
          {RISK_DIMENSIONS.map((dim) => (
            <SegmentedControlItem key={dim.key} value={dim.key}>
              {dim.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        {implications.frameworkUrl && (
          <a className="lt-link-button" href={implications.frameworkUrl} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" />
            Merge-risk rubric
          </a>
        )}
      </div>

      {show("alignment") && (
        <section
          className="imp-section"
          id="imp-alignment"
          ref={(el) => {
            sectionRefs.current.alignment = el
          }}
        >
          <header className="imp-section-head">
            <div>
              <p className="lt-eyebrow">01 / Alignment</p>
              <h2>PR description versus pinned diff</h2>
            </div>
            <Tone tone={RATING_TONE[implications.alignment.rating]}>{RATING_LABEL[implications.alignment.rating]}</Tone>
          </header>
          <p className="imp-verdict">{implications.alignment.verdict}</p>

          {implications.alignment.prDescription && (
            <div className="imp-callout" data-tone={implications.alignment.prDescription.matchesPinnedRange === false ? "warn" : "info"}>
              <div className="imp-callout-head">
                <span className="imp-callout-title">Observed pull request description</span>
                {implications.alignment.prDescription.url && (
                  <a className="lt-link-button" href={implications.alignment.prDescription.url} target="_blank" rel="noreferrer">
                    <ExternalLink aria-hidden="true" />
                    GitHub PR
                  </a>
                )}
              </div>
              <p className="imp-callout-body">
                <strong>{implications.alignment.prDescription.title}</strong>
                {implications.alignment.prDescription.comparisonScope && ` ${implications.alignment.prDescription.comparisonScope}`}
              </p>
              <div className="lt-meta">
                {implications.alignment.prDescription.head && (
                  <span className="lt-mono">Live PR head: {implications.alignment.prDescription.head.slice(0, 9)}</span>
                )}
                {implications.alignment.prDescription.matchesPinnedRange === false && (
                  <Tone tone="warn">Live head moved past pinned review snapshot</Tone>
                )}
              </div>
            </div>
          )}

          <Panels
            panels={[
              { label: "Matches description", tone: "good", items: implications.alignment.matchesDescription },
              { label: "Omissions and gaps", tone: "warn", items: implications.alignment.omissionsOrGaps },
            ]}
          />
          <Panels
            panels={[
              { label: "Shared or drive-by changes", tone: "info", items: implications.alignment.unrelatedOrDriveByChanges },
              { label: "Documented assumptions", tone: "unchanged", items: implications.alignment.documentedAssumptions },
            ]}
          />
        </section>
      )}

      {show("impact") && (
        <section
          className="imp-section"
          id="imp-impact"
          ref={(el) => {
            sectionRefs.current.impact = el
          }}
        >
          <header className="imp-section-head">
            <div>
              <p className="lt-eyebrow">02 / Impact</p>
              <h2>Blast radius and sensitive paths</h2>
            </div>
            <Tone tone={RATING_TONE[implications.impact.rating]}>{RATING_LABEL[implications.impact.rating]}</Tone>
          </header>
          <p className="imp-verdict">{implications.impact.verdict}</p>

          <Panels
            panels={[
              { label: "Sensitive paths touched", tone: "bad", mark: "bad", items: implications.impact.sensitivePaths },
              { label: "Isolated views and gated surfaces", tone: "good", mark: "good", items: implications.impact.isolatedViews },
            ]}
          />
        </section>
      )}

      {show("verification") && (
        <section
          className="imp-section"
          id="imp-verification"
          ref={(el) => {
            sectionRefs.current.verification = el
          }}
        >
          <header className="imp-section-head">
            <div>
              <p className="lt-eyebrow">03 / Verification</p>
              <h2>Proof depth by method versus gaps</h2>
            </div>
            <Tone tone={RATING_TONE[implications.verification.rating]}>{RATING_LABEL[implications.verification.rating]}</Tone>
          </header>
          <p className="imp-verdict">{implications.verification.verdict}</p>

          <Panels
            className="imp-verify-grid"
            panels={implications.verification.methods.map((method) => {
              const gap = method.items.every((item) => item.status?.startsWith("not-"))
              return { label: method.label, tone: gap ? "warn" : "good", mark: gap ? "warn" : "good", items: method.items }
            })}
          />
        </section>
      )}

      {show("rollback") && (
        <section
          className="imp-section"
          id="imp-rollback"
          ref={(el) => {
            sectionRefs.current.rollback = el
          }}
        >
          <header className="imp-section-head">
            <div>
              <p className="lt-eyebrow">04 / Rollback cost</p>
              <h2>Two-way vs. one-way doors and 2am recovery</h2>
            </div>
            <Tone tone={RATING_TONE[implications.rollbackCost.rating]}>{RATING_LABEL[implications.rollbackCost.rating]}</Tone>
          </header>
          <p className="imp-verdict">{implications.rollbackCost.verdict}</p>

          <Panels
            panels={[
              { label: "Two-way doors: reversible", tone: "good", mark: "good", items: twoWayAreas },
              { label: "One-way doors: coordinated recovery", tone: "bad", mark: "bad", items: oneWayAreas },
            ]}
          />

          {sortedPlaybook.length > 0 && (
            <div className="imp-playbook">
              <div className="imp-playbook-head">
                <h3>2am incident recovery playbook</h3>
                <p>Ordered response steps when an issue surfaces after deploy.</p>
              </div>
              <ol className="imp-playbook-steps">
                {sortedPlaybook.map((step) => (
                  <li key={step.id} className="imp-playbook-step">
                    <span className="imp-step-num lt-mono">{String(step.sequence).padStart(2, "0")}</span>
                    <div className="imp-step-body">
                      <h4>{step.title}</h4>
                      <p>{step.detail}</p>
                      <AnchorsLink title={step.title} anchors={step.anchors} />
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}

      {show("detection") && (
        <section
          className="imp-section"
          id="imp-detection"
          ref={(el) => {
            sectionRefs.current.detection = el
          }}
        >
          <header className="imp-section-head">
            <div>
              <p className="lt-eyebrow">05 / Error detection</p>
              <h2>Loud signals versus silent blind spots</h2>
            </div>
            <Tone tone={RATING_TONE[implications.errorDetection.rating]}>{RATING_LABEL[implications.errorDetection.rating]}</Tone>
          </header>
          <p className="imp-verdict">{implications.errorDetection.verdict}</p>

          <Panels
            panels={[
              { label: "Loudly observed", tone: "good", mark: "good", items: implications.errorDetection.loudlyObserved },
              { label: "Silent or blind spots", tone: "bad", mark: "bad", items: implications.errorDetection.silentOrBlindSpots },
            ]}
          />
        </section>
      )}
    </div>
  )
}
