import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import type { DecisionItem } from "../types/review"
import { ltAnchor } from "./anchors"
import { countOf } from "./count"
import { DecisionOptions } from "./DecisionOptions"
import { ModelCheck } from "./ModelCheck"
import { plainText } from "./narrative/inline"
import { RefLinks, RichText } from "./narrative/RichText"
import { BRIEF_ANCHORS, decisionAnchor } from "./viewRefs"
import "./Decisions.css"

/*
  The choices the change made. A judgment call, one a human should weigh,
  is a card a reader scans: the situation, what the change does against
  what it could have done, what to do about it, why, and the impact, with
  the code, run or trace that shows it one click away. A call that offers
  options lays them side by side under its card, for the reviewer to pick.
  Routine calls fold into one list of one-liners, so they are on record
  without competing.
*/

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Judgment({ decision }: { decision: DecisionItem }) {
  return (
    <li className="dc" id={decisionAnchor(decision.id)} data-decision={decision.id} data-decision-kind="judgment" data-lt-anchor={ltAnchor.decision(decision.id)}>
      <article className="dc-card">
        <h3 className="dc-title">{decision.title}</h3>
        <p className="dc-summary">
          <RichText text={decision.summary} />
        </p>
        <dl className="dc-facts">
          {decision.scenario && (
            <Fact label="Situation">
              <RichText text={decision.scenario} />
            </Fact>
          )}
          <Fact label="What it does">
            <RichText text={decision.choice} />
          </Fact>
          {decision.alternatives && decision.alternatives.length > 0 && (
            <Fact label="Instead, it could">
              <ul className="dc-alternatives">
                {decision.alternatives.map((alternative, i) => (
                  <li key={i}>
                    <RichText text={alternative} />
                  </li>
                ))}
              </ul>
            </Fact>
          )}
          <Fact label="Why">
            <RichText text={decision.why} />
          </Fact>
          {decision.impact && (
            <Fact label="Impact">
              <RichText text={decision.impact} />
            </Fact>
          )}
          {decision.recommendation && (
            <Fact label="Suggested call">
              <RichText text={decision.recommendation} />
            </Fact>
          )}
        </dl>
        <RefLinks refs={decision.evidence} label={`Evidence for ${decision.title}`} />
      </article>
      {decision.options && decision.options.length > 0 && <DecisionOptions decision={decision} />}
      {decision.checks?.map((check) => (
        <ModelCheck key={check.id} check={check} />
      ))}
    </li>
  )
}

/** A routine call as one line, opened in place for its reasons. A citation of the call opens it and the list around it. */
function Routine({ decision }: { decision: DecisionItem }) {
  return (
    <li>
      <details className="dc-routine" id={decisionAnchor(decision.id)} data-decision={decision.id} data-decision-kind="routine" data-lt-anchor={ltAnchor.decision(decision.id)}>
        <summary className="dc-routine-toggle" data-routine-toggle={decision.id}>
          <ChevronRight className="br-chevron" aria-hidden="true" />
          <span className="dc-routine-line">
            {/* The toggle cannot hold links, so the line reads as plain text and its citations sit in the body. */}
            <span className="dc-routine-title">{decision.title}</span> {plainText(decision.summary)}
          </span>
        </summary>
        <div className="dc-routine-body">
          <dl className="dc-facts">
            <Fact label="What it does">
              <RichText text={decision.choice} />
            </Fact>
            <Fact label="Why">
              <RichText text={decision.why} />
            </Fact>
          </dl>
          <RefLinks refs={decision.evidence} label={`Evidence for ${decision.title}`} />
        </div>
      </details>
    </li>
  )
}

export function Decisions({ decisions }: { decisions: DecisionItem[] }) {
  const judgments = decisions.filter((decision) => decision.kind === "judgment")
  const routine = decisions.filter((decision) => decision.kind === "routine")
  return (
    <section className="dcs" id={BRIEF_ANCHORS.decisions} data-decisions="" aria-labelledby="dcs-title">
      <h2 className="lt-block-title" id="dcs-title">
        Decisions
      </h2>
      {judgments.length > 0 && (
        <ol className="dcs-list">
          {judgments.map((decision) => (
            <Judgment key={decision.id} decision={decision} />
          ))}
        </ol>
      )}
      {routine.length > 0 && (
        <details className="dcs-routine" data-routine="">
          <summary className="dcs-routine-toggle" data-routine-list="">
            <ChevronRight className="br-chevron" aria-hidden="true" />
            {countOf(routine.length, "routine call")}
          </summary>
          <ul className="dcs-routine-list">
            {routine.map((decision) => (
              <Routine key={decision.id} decision={decision} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
