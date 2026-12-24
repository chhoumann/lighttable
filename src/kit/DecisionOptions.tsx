import { Check, ChevronRight, Plus } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import type { DecisionItem, DecisionOption } from "../types/review"
import { ltAnchor } from "./anchors"
import { DataSpecimen } from "./DataSpecimen"
import { useFeedback } from "./feedback"
import { plainText } from "./narrative/inline"
import { usePacket } from "./ReviewContext"
import { mediaKindOf } from "./media"
import { ScreenMedia } from "./UserJourneyCanvas"

/*
  A judgment call's options side by side, for the reviewer to pick one. A
  pick goes into the draft at once; a note on it opens only on the picked
  option. Inside the group, 1 to 9 or the arrow keys pick, and N writes the
  note.
*/

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

/** A recording plays muted and looped while it is on screen, unless the reader asked for less motion; then it waits for them. */
function OptionVideo({ src, alt }: { src: string; alt: string }) {
  const video = useRef<HTMLVideoElement>(null)
  const [still] = useState(() => typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION).matches)
  useEffect(() => {
    const el = video.current
    if (!el || still || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) el.play().catch(() => {})
      else el.pause()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [still])
  return <video ref={video} src={src} muted playsInline loop preload="metadata" controls={still} aria-label={alt} />
}

function OptionMedia({ media }: { media: NonNullable<DecisionOption["media"]> }) {
  const { review } = usePacket()
  const src = review.screenFiles[media.src]
  if (!src) return null
  return (
    <div className="dco-media" data-lt-anchor={ltAnchor.media(media.src)}>
      {mediaKindOf(media.src, media.mediaKind) === "video" ? <OptionVideo src={src} alt={media.alt} /> : <ScreenMedia files={review.screenFiles} file={media.src} kind="image" alt={media.alt} />}
    </div>
  )
}

/** One row that grows with what is written, so a short note never shows an empty box. */
function NoteField({ value, onChange, label, autoFocus }: { value: string; onChange: (note: string) => void; label: string; autoFocus: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  useEffect(() => {
    if (autoFocus) field.current?.focus()
  }, [autoFocus])
  return <textarea ref={field} className="dco-note" rows={1} value={value} placeholder="Add a note..." aria-label={label} onChange={(event) => onChange(event.target.value)} data-option-note="" />
}

function Option({ decision, option, picked, tabbable, onPick, noteFocus }: { decision: DecisionItem; option: DecisionOption; picked: boolean; tabbable: boolean; onPick: (el: Element) => void; noteFocus: number }) {
  const { index } = usePacket()
  const feedback = useFeedback()
  const note = feedback.pickOf(decision.id)?.note ?? ""
  const [writing, setWriting] = useState(false)
  const specimen = option.specimenId ? index.specimens.get(option.specimenId) : undefined
  const shown = specimen && { ...specimen, scenarios: specimen.scenarios.slice(0, 1) }
  const open = picked && (writing || note !== "" || noteFocus > 0)
  // A click on the card's surface picks it; a click on a control inside does what that control does.
  const pickFromSurface = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest("button, a, summary, textarea, video, input, [role=tab]")) return
    onPick(event.currentTarget)
  }
  return (
    <div className="dco" data-option={option.id} data-picked={picked ? "" : undefined} data-lt-anchor={ltAnchor.option(decision.id, option.id)} onClick={pickFromSurface}>
      <button type="button" role="radio" aria-checked={picked} tabIndex={tabbable ? 0 : -1} className="dco-pick" onClick={(event) => onPick(event.currentTarget.parentElement!)} data-option-pick={option.id}>
        <span className="dco-head">
          <span className="dco-label">{option.label}</span>
        </span>
        <span className="dco-summary">{plainText(option.summary)}</span>
        <span className="dco-indicator" aria-hidden="true">
          {picked && <Check />}
        </span>
      </button>
      {option.media && <OptionMedia media={option.media} />}
      {shown && (
        <div className="dco-specimen">
          <DataSpecimen specimen={shown} showHeader={false} />
        </div>
      )}
      {/* Trade-offs, the recommendation and the note sit at the foot, so sibling cards start and end on the same lines. */}
      <div className="dco-foot">
        {(option.pros?.length ?? 0) + (option.cons?.length ?? 0) > 0 && (
          <details className="dco-tradeoffs">
            <summary>
              <ChevronRight className="dco-chevron" aria-hidden="true" />
              Trade-offs
            </summary>
            <ul className="dco-tradeoff-list">
              {option.pros?.map((pro, i) => (
                <li key={`pro-${i}`} data-tradeoff="pro">
                  <span className="dco-tradeoff-sign" aria-label="Pro">
                    +
                  </span>
                  {plainText(pro)}
                </li>
              ))}
              {option.cons?.map((con, i) => (
                <li key={`con-${i}`} data-tradeoff="con">
                  <span className="dco-tradeoff-sign" aria-label="Con">
                    −
                  </span>
                  {plainText(con)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {option.recommended && <span className="dco-pill">Recommended</span>}
        {picked &&
          (open ? (
            <NoteField key={noteFocus} value={note} onChange={(text) => feedback.notePick(decision.id, text)} label={`Note on ${option.label}`} autoFocus={writing || noteFocus > 0} />
          ) : (
            <button type="button" className="dco-add-note" onClick={() => setWriting(true)} data-option-add-note="">
              <Plus aria-hidden="true" />
              Note
            </button>
          ))}
      </div>
    </div>
  )
}

export function DecisionOptions({ decision }: { decision: DecisionItem }) {
  const feedback = useFeedback()
  const options = decision.options ?? []
  const pickedId = feedback.pickOf(decision.id)?.optionId
  const group = useRef<HTMLDivElement>(null)
  const [noteFocus, setNoteFocus] = useState(0)
  const pick = (option: DecisionOption, el: Element) => feedback.pick(decision.id, option.id, el)
  const pickAt = (i: number) => {
    const option = options[i]
    const card = option && group.current?.querySelector(`[data-option="${option.id}"]`)
    if (!option || !card) return
    pick(option, card)
    card.querySelector<HTMLElement>("[data-option-pick]")?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || (event.target as Element).closest("textarea, input")) return
    const at = options.findIndex((option) => option.id === pickedId)
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0
    if (/^[1-9]$/.test(event.key) && Number(event.key) <= options.length) pickAt(Number(event.key) - 1)
    else if (step) pickAt(at < 0 ? (step > 0 ? 0 : options.length - 1) : (at + step + options.length) % options.length)
    else if (event.key.toLowerCase() === "n" && pickedId) setNoteFocus((count) => count + 1)
    else return
    event.preventDefault()
  }
  return (
    <div ref={group} className="dco-group" role="radiogroup" aria-label={`Options for ${decision.title}`} onKeyDown={onKeyDown} data-decision-options={decision.id} data-wide={options.length > 2 ? "" : undefined}>
      {options.map((option, i) => (
        <Option
          key={option.id}
          decision={decision}
          option={option}
          picked={option.id === pickedId}
          tabbable={pickedId ? option.id === pickedId : i === 0}
          onPick={(el) => pick(option, el)}
          noteFocus={option.id === pickedId ? noteFocus : 0}
        />
      ))}
    </div>
  )
}
