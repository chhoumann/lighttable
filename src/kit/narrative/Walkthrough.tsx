import { Info, Lightbulb } from "lucide-react"
import { useState } from "react"
import type { ModelCheck, ModelCheckKind, Tradeoff, TradeoffKind, WalkthroughBlock, WalkthroughSection } from "../../types/review"
import { DataSpecimen, isWideSpecimen } from "../DataSpecimen"
import { useReview } from "../ReviewContext"
import { RefLinks, RichText } from "./RichText"
import "./walkthrough.css"

/*
  The walkthrough: the change explained in order, right under the brief's
  first screen. Sections hold prose, analogies, data, tables and the
  packet's own interactive visuals where the reader needs them; a tradeoffs
  section names the shortcuts, deliberate choices and unverified
  assumptions; and skippable model checks let a reader test what they took
  in before moving on.
*/

export const sectionAnchor = (id: string) => `wt-${id}`

const TRADEOFF_LABEL: Record<TradeoffKind, { badge: string; second: string }> = {
  shortcut: { badge: "Shortcut", second: "Standard practice" },
  "nonstandard-better": { badge: "Deliberate choice", second: "Why this instead" },
  unverified: { badge: "Unverified", second: "What is unknown" },
}

const CHECK_LABEL: Record<ModelCheckKind, string> = {
  predict: "Predict",
  "spot-flaw": "Spot the flaw",
  "devils-advocate": "Devil's advocate",
}

function Block({ block, at }: { block: WalkthroughBlock; at: string }) {
  const { review, index } = useReview()
  switch (block.kind) {
    case "prose":
      return (
        <p className="wt-p">
          <RichText text={block.text} />
        </p>
      )
    case "analogy":
    case "callout":
      return (
        <aside className="wt-aside" data-block={block.kind}>
          <p className="wt-aside-label">
            {block.kind === "analogy" ? <Lightbulb aria-hidden="true" /> : <Info aria-hidden="true" />}
            {block.title ?? "In everyday terms"}
          </p>
          <p className="wt-aside-text">
            <RichText text={block.text} />
          </p>
        </aside>
      )
    case "specimen":
    case "payload": {
      const specimen =
        block.kind === "payload"
          ? { id: at, title: block.title, scenarios: [{ id: "payload", label: block.title, view: block.view }] }
          : index.specimens.get(block.specimenId)
      if (!specimen) return null
      const scenario = block.kind === "specimen" && block.scenarioId ? specimen.scenarios.find((item) => item.id === block.scenarioId) : undefined
      const shown = scenario ? { ...specimen, scenarios: [scenario] } : specimen
      return (
        <figure className="wt-figure" data-block={block.kind} data-wide={isWideSpecimen(shown) ? "" : undefined}>
          <DataSpecimen specimen={shown} />
          {block.caption && (
            <figcaption className="wt-caption">
              <RichText text={block.caption} />
            </figcaption>
          )}
        </figure>
      )
    }
    case "table":
      return (
        <figure className="wt-figure" data-block="table">
          <div className="wt-table-scroll">
            <table className="wt-table">
              <thead>
                <tr>
                  {block.columns.map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) =>
                      c === 0 ? (
                        <th key={c} scope="row">
                          <RichText text={cell} />
                        </th>
                      ) : (
                        <td key={c}>
                          <RichText text={cell} />
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.caption && (
            <figcaption className="wt-caption">
              <RichText text={block.caption} />
            </figcaption>
          )}
        </figure>
      )
    case "visual": {
      const Visual = review.visuals?.find((visual) => visual.id === block.slot)?.component
      if (!Visual) return null
      return (
        <figure className="wt-figure wt-visual" data-visual={block.slot}>
          <div className="wt-visual-frame" style={block.heightHint ? { minHeight: block.heightHint } : undefined}>
            <Visual />
          </div>
          <figcaption className="wt-caption">
            <RichText text={block.caption} />
          </figcaption>
        </figure>
      )
    }
  }
}

function TradeoffCard({ tradeoff }: { tradeoff: Tradeoff }) {
  const label = TRADEOFF_LABEL[tradeoff.kind]
  return (
    <li className="wt-tradeoff" data-tradeoff={tradeoff.id} data-tradeoff-kind={tradeoff.kind}>
      <p className="wt-tradeoff-head">
        <span className="wt-badge" data-tradeoff-kind={tradeoff.kind}>
          {label.badge}
        </span>
        <span className="wt-tradeoff-title">{tradeoff.title}</span>
      </p>
      <dl className="wt-facts">
        <div>
          <dt>What it does</dt>
          <dd>
            <RichText text={tradeoff.whatWeDid} />
          </dd>
        </div>
        <div>
          <dt>{label.second}</dt>
          <dd>
            <RichText text={tradeoff.standardOrWhy} />
          </dd>
        </div>
        <div>
          <dt>Impact</dt>
          <dd>
            <RichText text={tradeoff.impact} />
          </dd>
        </div>
        {tradeoff.howToVerify && (
          <div>
            <dt>How to verify</dt>
            <dd>
              <RichText text={tradeoff.howToVerify} />
            </dd>
          </div>
        )}
      </dl>
      {tradeoff.evidence && <RefLinks refs={tradeoff.evidence} label={`Evidence for ${tradeoff.title}`} />}
    </li>
  )
}

/** A skippable card: pick an answer or reveal it, then read what the code does and why. */
function ModelCheckCard({ check }: { check: ModelCheck }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const choice = check.choices?.find((item) => item.id === picked)
  const shown = revealed || choice !== undefined
  return (
    <aside className="wt-check" data-model-check={check.id} data-check-kind={check.kind} data-check-revealed={shown ? "" : undefined} aria-label={`Check your model: ${check.title ?? CHECK_LABEL[check.kind]}`}>
      <p className="wt-check-kicker">
        <span>Check your model</span>
        <span className="wt-check-tag">{CHECK_LABEL[check.kind]}</span>
      </p>
      {check.title && <p className="wt-check-title">{check.title}</p>}
      <p className="wt-check-prompt">
        <RichText text={check.prompt} />
      </p>
      {check.choices && (
        <div className="wt-choices" role="group" aria-label="Your answer">
          {check.choices.map((item) => (
            <button
              key={item.id}
              type="button"
              className="wt-choice"
              aria-pressed={picked === item.id}
              data-check-choice={item.id}
              data-answer={shown && item.correct ? "" : undefined}
              onClick={() => setPicked(item.id)}
            >
              <RichText text={item.label} />
            </button>
          ))}
        </div>
      )}
      {shown ? (
        <div className="wt-check-answer" data-check-result={choice ? (choice.correct ? "match" : "miss") : "revealed"}>
          {choice && (
            <p className="wt-check-verdict">
              <span className="wt-check-mark" data-tone={choice.correct ? "good" : "warn"}>
                {choice.correct ? "Matches the code." : "Not quite."}
              </span>{" "}
              {choice.feedback && <RichText text={choice.feedback} />}
            </p>
          )}
          <p className="wt-check-reveal">
            <RichText text={check.reveal} />
          </p>
          {check.evidence && <RefLinks refs={check.evidence} label="Evidence" />}
        </div>
      ) : (
        <button type="button" className="lt-link-button wt-check-reveal-button" onClick={() => setRevealed(true)} data-check-reveal="">
          Reveal answer
        </button>
      )}
    </aside>
  )
}

function Section({ section }: { section: WalkthroughSection }) {
  const titleId = `${sectionAnchor(section.id)}-title`
  return (
    <section className="wt-section" id={sectionAnchor(section.id)} data-walkthrough-section={section.id} data-kind={section.kind} aria-labelledby={titleId}>
      <h2 className="wt-title" id={titleId}>
        {section.title}
      </h2>
      {section.lead && (
        <p className="wt-lead">
          <RichText text={section.lead} />
        </p>
      )}
      {section.blocks?.map((block, i) => <Block key={i} block={block} at={`${section.id}-${i}`} />)}
      {section.kind === "tradeoffs" && (
        <ul className="wt-tradeoffs">
          {section.tradeoffs.map((tradeoff) => (
            <TradeoffCard key={tradeoff.id} tradeoff={tradeoff} />
          ))}
        </ul>
      )}
      {section.checks?.map((check) => (
        <ModelCheckCard key={check.id} check={check} />
      ))}
    </section>
  )
}

export function Walkthrough({ sections }: { sections: WalkthroughSection[] }) {
  return (
    <div className="wt" data-walkthrough="">
      {sections.map((section) => (
        <Section key={section.id} section={section} />
      ))}
    </div>
  )
}
