import { Check, FileCode2, ShieldCheck } from "lucide-react"
import type { ReactNode } from "react"
import type { CodeAnchor, ToneName } from "../types/review"
import { Cite } from "./Cite"
import { ConceptPrimer, type ConceptPrimerProps } from "./ConceptPrimer"
import { FeedbackNotePin } from "./FeedbackNotePin"
import { useOptionalReview } from "./ReviewContext"
import { Tone } from "./Typography"
import "./SubsystemExplainer.css"

export interface ExplainerRef {
  label: string
  hunkId?: string
  line?: number
  anchors?: CodeAnchor[]
}

export interface ExplainerPoint {
  label?: string
  detail: ReactNode
}

export interface ExplainerSection {
  id?: string
  title: string
  /** Optional primary symbol or file path shown quietly beside the heading. */
  symbol?: string
  body: ReactNode
  points?: ExplainerPoint[]
  refs?: ExplainerRef[]
}

export interface ExplainerEdgeCase {
  condition: string
  outcome: ReactNode
  tone?: ToneName
  refs?: ExplainerRef[]
}

export interface SubsystemExplainerProps {
  /** Optional owning subsystem id for reviewed marks and note pinning. */
  subsystemId?: string
  /** Concrete Before -> After behavioral shift. */
  shift?: {
    before: ReactNode
    after: ReactNode
    beforeLabel?: string
    afterLabel?: string
  }
  /** Explicit blast-radius boundary: what this subsystem deliberately leaves untouched. */
  doesNotTouch?: {
    title?: string
    summary: ReactNode
    paths?: string[]
  }
  /** Optional plain-English primer for unfamiliar or complex domains. */
  primer?: ConceptPrimerProps
  /** Numbered architectural walkthrough sections. */
  sections?: ExplainerSection[]
  /** Honest failure modes, concurrency races, and edge cases. */
  edgeCases?: ExplainerEdgeCase[]
}

function renderProse(value: ReactNode) {
  if (typeof value === "string") return <p>{value}</p>
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value.map((paragraph, index) => <p key={index}>{paragraph}</p>)
  }
  return value
}

function RefBar({ refs }: { refs?: ExplainerRef[] }) {
  const review = useOptionalReview()
  if (!refs || refs.length === 0) return null
  return (
    <div className="se-refs">
      {refs.map((ref) => {
        if (ref.hunkId) {
          return (
            <Cite key={`${ref.hunkId}-${ref.line ?? ""}-${ref.label}`} hunk={ref.hunkId} line={ref.line}>
              {ref.label}
            </Cite>
          )
        }
        if (ref.anchors && ref.anchors.length > 0 && review) {
          return (
            <button
              key={ref.label}
              type="button"
              className="lt-link-button se-ref-button"
              onClick={() => review.openEvidence({ kind: "anchors", title: ref.label, anchors: ref.anchors ?? [] })}
            >
              <FileCode2 aria-hidden="true" />
              {ref.label}
            </button>
          )
        }
        return null
      })}
    </div>
  )
}

/**
 * Structured architectural walkthrough for a subsystem page: Before -> After shift,
 * untouched blast-radius boundary, optional ConceptPrimer, numbered How It Works
 * sections with EvidenceDrawer links, and explicit edge cases & failure modes.
 */
export function SubsystemExplainer({ subsystemId, shift, doesNotTouch, primer, sections, edgeCases }: SubsystemExplainerProps) {
  const reviewCtx = useOptionalReview()
  const activeSubsystemId = subsystemId ?? (reviewCtx?.route.page === "subsystem" ? reviewCtx.route.id : undefined)
  return (
    <div className="se" data-subsystem-explainer="">
      {shift && (
        <section className="se-shift" aria-label="The big shift">
          <div className="se-shift-col" data-shift="before">
            <p className="se-shift-label">{shift.beforeLabel ?? "Before this PR"}</p>
            <div className="se-shift-body">{renderProse(shift.before)}</div>
          </div>
          <div className="se-shift-col" data-shift="after">
            <p className="se-shift-label">{shift.afterLabel ?? "After this PR"}</p>
            <div className="se-shift-body">{renderProse(shift.after)}</div>
          </div>
        </section>
      )}

      {doesNotTouch && (
        <aside className="se-untouched" aria-label={doesNotTouch.title ?? "What this subsystem does not touch"}>
          <div className="se-untouched-head">
            <ShieldCheck className="se-untouched-icon" aria-hidden="true" />
            <p className="se-untouched-title">{doesNotTouch.title ?? "What this subsystem does not touch"}</p>
          </div>
          <div className="se-untouched-body">{renderProse(doesNotTouch.summary)}</div>
          {doesNotTouch.paths && doesNotTouch.paths.length > 0 && (
            <ul className="se-untouched-paths">
              {doesNotTouch.paths.map((item) => (
                <li key={item} className="lt-mono">
                  {item}
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}

      {primer && <ConceptPrimer {...primer} />}

      {sections && sections.length > 0 && (
        <section className="se-mechanics" aria-label="How it works">
          <div className="lt-section-head">
            <h2>How it works</h2>
          </div>
          <ol className="se-sections">
            {sections.map((section, index) => {
              const sectionKey = `${activeSubsystemId ?? "sub"}:${section.id ?? index}`
              const sectionReviewed = reviewCtx ? reviewCtx.isSectionReviewed(sectionKey) : false
              const firstRef = section.refs?.[0]
              const firstHunk = firstRef?.hunkId ? reviewCtx?.index.hunks.get(firstRef.hunkId) : undefined
              const anchor = firstHunk?.anchor ?? firstRef?.anchors?.[0]
              return (
                <li key={section.id ?? section.title} className="se-section" id={section.id}>
                  {reviewCtx ? (
                    <button
                      type="button"
                      className="se-section-num se-section-num-btn lt-mono"
                      aria-pressed={sectionReviewed}
                      data-section-reviewed-toggle={sectionKey}
                      title={sectionReviewed ? "Section marked reviewed" : "Mark section reviewed"}
                      aria-label={sectionReviewed ? `Unmark ${section.title} reviewed` : `Mark ${section.title} reviewed`}
                      onClick={() => reviewCtx.toggleSectionReviewed(sectionKey)}
                    >
                      {sectionReviewed ? <Check size={14} aria-hidden="true" /> : String(index + 1).padStart(2, "0")}
                    </button>
                  ) : (
                    <span className="se-section-num lt-mono">{String(index + 1).padStart(2, "0")}</span>
                  )}
                  <div className="se-section-main">
                    <div className="se-section-head">
                      <div className="se-section-title-group">
                        <h3 className="se-section-title">{section.title}</h3>
                        {section.symbol && <span className="se-section-symbol lt-mono">{section.symbol}</span>}
                      </div>
                      <FeedbackNotePin
                        iconOnly
                        target={{
                          targetKey: `explainer-section:${sectionKey}`,
                          kind: "explainer-section",
                          label: section.title,
                          subsystemId: activeSubsystemId,
                          itemId: section.id,
                          anchor,
                          line: firstRef?.line,
                          routePath: activeSubsystemId ? `subsystem/${activeSubsystemId}` : undefined,
                        }}
                      />
                    </div>
                    <div className="se-prose">{renderProse(section.body)}</div>
                    {section.points && section.points.length > 0 && (
                      <ul className="se-points">
                        {section.points.map((point, pointIndex) => (
                          <li key={point.label ?? pointIndex} className="se-point">
                            {point.label && <strong className="se-point-label">{point.label}: </strong>}
                            <span>{point.detail}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <RefBar refs={section.refs} />
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {edgeCases && edgeCases.length > 0 && (
        <section className="se-edges" aria-label="Edge cases and failure modes">
          <div className="lt-section-head">
            <h2>Edge cases and failure modes</h2>
            <p>What happens when inputs, networks, locks, or versions go wrong</p>
          </div>
          <ul className="se-edge-list">
            {edgeCases.map((edge) => (
              <li key={edge.condition} className="se-edge">
                <div className="se-edge-head">
                  {edge.tone ? <Tone tone={edge.tone}>{edge.condition}</Tone> : <span className="se-edge-cond">{edge.condition}</span>}
                </div>
                <div className="se-edge-body">{renderProse(edge.outcome)}</div>
                <RefBar refs={edge.refs} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
