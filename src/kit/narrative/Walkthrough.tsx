import { Check, Eye, EyeOff, Info, Lightbulb, X } from "lucide-react"
import { useId, useState } from "react"
import type { ModelCheck, ModelCheckKind, Tradeoff, TradeoffKind, WalkthroughBlock, WalkthroughSection } from "../../types/review"
import { DataSpecimen, isWideSpecimen } from "../DataSpecimen"
import { PeleDiagram } from "../PeleDiagram"
import { useReview } from "../ReviewContext"
import { refTarget } from "../viewRefs"
import { RefLinks, RichText } from "./RichText"
import "./walkthrough.css"

/*
  The walkthrough: the change explained in order, right under the brief's
  first screen. Sections hold prose, analogies, data, tables, diagrams and
  the packet's own interactive visuals where the reader needs them; a tradeoffs
  section names the shortcuts, deliberate choices and unverified
  assumptions; and skippable model checks let a reader test what they took
  in before moving on.
*/

export const sectionAnchor = (id: string) => `wt-${id}`

/** A block's key, unique in the review: its section's id and its place there. A diagram's figure carries it as data-diagram. */
export const blockKey = (sectionId: string, index: number) => `${sectionId}-${index}`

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
  const { review, index, navigate, openEvidence } = useReview()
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
    case "diagram": {
      const links = block.nodeLinks ?? {}
      // A node opens what its ref cites, the way an inline citation does.
      const open = (id: string) => {
        const ref = links[id]
        const target = ref && refTarget(ref, review, index)
        if (!target) return
        if ("route" in target) navigate(target.route)
        else openEvidence(target.evidence)
      }
      return (
        <figure className="wt-figure" data-block="diagram" data-diagram={at}>
          <PeleDiagram source={block.source} title={block.title} linked={Object.keys(links)} onNodeClick={open} />
          {block.caption && (
            <figcaption className="wt-caption">
              <RichText text={block.caption} />
            </figcaption>
          )}
        </figure>
      )
    }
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
    default:
      block satisfies never
      return null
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

/**
 * A skippable card: pick an answer or reveal it, then read what the code does
 * and why. Picking reveals; hiding keeps the pick, so a reader can try again.
 */
function ModelCheckCard({ check }: { check: ModelCheck }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const answerId = useId()
  const choice = check.choices?.find((item) => item.id === picked)
  const pick = (id: string) => {
    setPicked(id)
    setShown(true)
  }
  return (
    <aside className="wt-check" data-model-check={check.id} data-check-kind={check.kind} data-check-revealed={shown ? "" : undefined} aria-label={`Check your model: ${check.title ?? CHECK_LABEL[check.kind]}`}>
      <div className="wt-check-body">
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
            {check.choices.map((item, i) => {
              const mark = !shown ? undefined : item.correct ? "correct" : picked === item.id ? "wrong" : undefined
              return (
                <button
                  key={item.id}
                  type="button"
                  className="wt-choice"
                  aria-pressed={picked === item.id}
                  data-check-choice={item.id}
                  data-answer={shown && item.correct ? "" : undefined}
                  data-mark={mark}
                  onClick={() => pick(item.id)}
                >
                  <span className="wt-choice-key" aria-hidden="true">
                    {mark === "correct" ? <Check /> : mark === "wrong" ? <X /> : String.fromCharCode(65 + i)}
                  </span>
                  <span className="wt-choice-text">
                    <RichText text={item.label} />
                    {mark && <span className="lt-visually-hidden">{mark === "correct" ? " (the answer)" : " (not the answer)"}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      {shown && (
        <div className="wt-check-answer" id={answerId} data-check-result={choice ? (choice.correct ? "match" : "miss") : "revealed"}>
          {choice ? (
            <p className="wt-check-verdict">
              <span className="wt-check-mark" data-tone={choice.correct ? "good" : "bad"}>
                {choice.correct ? "Matches the code." : "Not quite."}
              </span>{" "}
              {choice.feedback && <RichText text={choice.feedback} />}
            </p>
          ) : (
            <p className="wt-check-verdict">
              <span className="wt-check-mark">Answer</span>
            </p>
          )}
          <p className="wt-check-reveal">
            <RichText text={check.reveal} />
          </p>
          {check.evidence && <RefLinks refs={check.evidence} label="Evidence" />}
        </div>
      )}
      <div className="wt-check-foot">
        <button type="button" className="lt-button" aria-expanded={shown} aria-controls={shown ? answerId : undefined} onClick={() => setShown(!shown)} data-check-reveal="">
          {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          {shown ? "Hide answer" : "Reveal answer"}
        </button>
      </div>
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
      {section.blocks?.map((block, i) => <Block key={i} block={block} at={blockKey(section.id, i)} />)}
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
