import { Check, Eye, EyeOff, X } from "lucide-react"
import { useId, useState } from "react"
import type { ModelCheck as ModelCheckData, ModelCheckKind } from "../types/review"
import { RefLinks, RichText } from "./narrative/RichText"
import "./ModelCheck.css"

const CHECK_LABEL: Record<ModelCheckKind, string> = {
  predict: "Predict",
  "spot-flaw": "Spot the flaw",
  "devils-advocate": "Devil's advocate",
}

/**
 * A skippable "check your model" card after a primer, a decision or a walkthrough section: pick an answer or reveal
 * it, then read what the code does and why. Picking reveals; hiding keeps the pick, so a reader can try again.
 */
export function ModelCheck({ check }: { check: ModelCheckData }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const answerId = useId()
  const choice = check.choices?.find((item) => item.id === picked)
  const pick = (id: string) => {
    setPicked(id)
    setShown(true)
  }
  return (
    <aside className="mc" data-model-check={check.id} data-check-kind={check.kind} data-check-revealed={shown ? "" : undefined} aria-label={`Check your model: ${check.title ?? CHECK_LABEL[check.kind]}`}>
      <div className="mc-body">
        <p className="mc-kicker">
          <span>Check your model</span>
          <span className="mc-tag">{CHECK_LABEL[check.kind]}</span>
        </p>
        {check.title && <p className="mc-title">{check.title}</p>}
        <p className="mc-prompt">
          <RichText text={check.prompt} />
        </p>
        {check.choices && (
          <div className="mc-choices" role="group" aria-label="Your answer">
            {check.choices.map((item, i) => {
              const mark = !shown ? undefined : item.correct ? "correct" : picked === item.id ? "wrong" : undefined
              return (
                <button
                  key={item.id}
                  type="button"
                  className="mc-choice"
                  aria-pressed={picked === item.id}
                  data-check-choice={item.id}
                  data-answer={shown && item.correct ? "" : undefined}
                  data-mark={mark}
                  onClick={() => pick(item.id)}
                >
                  <span className="mc-choice-key" aria-hidden="true">
                    {mark === "correct" ? <Check /> : mark === "wrong" ? <X /> : String.fromCharCode(65 + i)}
                  </span>
                  <span className="mc-choice-text">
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
        <div className="mc-answer" id={answerId} data-check-result={choice ? (choice.correct ? "match" : "miss") : "revealed"}>
          {/* The status is a label of its own, so feedback that opens with "No." or "Yes." reads as its own sentence. */}
          <p className="mc-status" data-tone={choice ? (choice.correct ? "good" : "bad") : undefined}>
            {choice ? (choice.correct ? "Correct" : "Not quite") : "Answer"}
          </p>
          {choice?.feedback && (
            <p className="mc-feedback">
              <RichText text={choice.feedback} />
            </p>
          )}
          <p className="mc-reveal">
            <RichText text={check.reveal} />
          </p>
          {check.evidence && <RefLinks refs={check.evidence} label="Evidence" />}
        </div>
      )}
      <div className="mc-foot">
        <button type="button" className="lt-button" aria-expanded={shown} aria-controls={shown ? answerId : undefined} onClick={() => setShown(!shown)} data-check-reveal="">
          {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          {shown ? "Hide answer" : "Reveal answer"}
        </button>
      </div>
    </aside>
  )
}
