import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { BookOpen, ChevronDown } from "lucide-react"
import type { ReactNode } from "react"
import "./ConceptPrimer.css"

export interface ConceptItem {
  title: string
  /** Quiet context beside the title, e.g. "IT admin <-> identity provider". */
  meta?: string
  body: ReactNode
}

export interface ConceptGroup {
  title: string
  lead?: ReactNode
  items: ConceptItem[]
}

export interface ConceptWalkthrough {
  title: string
  lead?: ReactNode
  steps: ConceptItem[]
}

export interface ConceptPrimerProps {
  /** Short label above the title on the toggle bar. */
  eyebrow?: string
  /** Specific topic summary shown on the collapsed header. */
  title: string
  /** Open by default when the domain is unfamiliar or foundational to the page. */
  defaultOpen?: boolean
  /** One or two plain-English sentences framing the concept without jargon. */
  intro: ReactNode
  /** Optional single invariant that unlocks the rest of the subsystem. */
  goldenRule?: {
    label?: string
    text: ReactNode
  }
  /** Numbered editorial rows for players, permission layers, or core abstractions. */
  groups?: ConceptGroup[]
  /** Optional concrete step-by-step scenario following one fictional actor. */
  walkthrough?: ConceptWalkthrough
}

function renderProse(value: ReactNode) {
  if (typeof value === "string") return <p>{value}</p>
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value.map((paragraph, index) => <p key={index}>{paragraph}</p>)
  }
  return value
}

/**
 * Plain-English domain primer built on @ui-sdk Collapsible. Collapsed by default
 * for familiar domains; set defaultOpen for unfamiliar or foundational ones.
 */
export function ConceptPrimer({
  eyebrow = "New to this domain? Start here",
  title,
  defaultOpen = false,
  intro,
  goldenRule,
  groups,
  walkthrough,
}: ConceptPrimerProps) {
  return (
    <aside className="cpr" data-concept-primer="" aria-label={title}>
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger className="cpr-trigger" data-primer-trigger="">
          <span className="cpr-icon" aria-hidden="true">
            <BookOpen />
          </span>
          <span className="cpr-heading">
            <span className="cpr-eyebrow">{eyebrow}</span>
            <span className="cpr-title">{title}</span>
          </span>
          <ChevronDown className="cpr-chevron" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsiblePanel className="cpr-panel" data-primer-panel="">
          <div className="cpr-intro">{renderProse(intro)}</div>

          {goldenRule && (
            <div className="cpr-rule">
              <p className="cpr-rule-label">{goldenRule.label ?? "The golden rule"}</p>
              <div className="cpr-rule-body">{renderProse(goldenRule.text)}</div>
            </div>
          )}

          {groups && groups.length > 0 && (
            <div className="cpr-groups">
              {groups.map((group) => (
                <section key={group.title} className="cpr-group">
                  <h4 className="cpr-group-title">{group.title}</h4>
                  {group.lead && <div className="cpr-group-lead">{renderProse(group.lead)}</div>}
                  <ol className="cpr-rows">
                    {group.items.map((item, index) => (
                      <li key={item.title} className="cpr-row">
                        <span className="cpr-row-num lt-mono">{String(index + 1).padStart(2, "0")}</span>
                        <div className="cpr-row-content">
                          <div className="cpr-row-head">
                            <span className="cpr-row-title">{item.title}</span>
                            {item.meta && <span className="cpr-row-meta">{item.meta}</span>}
                          </div>
                          <div className="cpr-row-body">{renderProse(item.body)}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}

          {walkthrough && walkthrough.steps.length > 0 && (
            <section className="cpr-walkthrough">
              <h4 className="cpr-group-title">{walkthrough.title}</h4>
              {walkthrough.lead && <div className="cpr-group-lead">{renderProse(walkthrough.lead)}</div>}
              <ol className="cpr-steps">
                {walkthrough.steps.map((step, index) => (
                  <li key={step.title} className="cpr-step">
                    <span className="cpr-step-num lt-mono">{index + 1}</span>
                    <div className="cpr-step-content">
                      <div className="cpr-row-head">
                        <span className="cpr-row-title">{step.title}</span>
                        {step.meta && <span className="cpr-row-meta">{step.meta}</span>}
                      </div>
                      <div className="cpr-row-body">{renderProse(step.body)}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  )
}
