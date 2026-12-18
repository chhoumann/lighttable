import { Terminal } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import type { CodepathBlock, CodepathStep } from "../types/review"
import { ltAnchor } from "./anchors"
import { MediaAnnotator } from "./AnchorPopover"
import { parseAnchor } from "./code/anchors"
import { CodeViewer } from "./CodeViewer"
import { DataSpecimen } from "./DataSpecimen"
import { StepControls } from "./InteractiveStepper"
import { useNav, usePacket } from "./ReviewContext"
import { mediaKindOf, ScreenLightbox, ScreenShot } from "./UserJourneyCanvas"
import "./CodepathPlayer.css"

/*
  A UI journey or a backend sequence, one step at a time, with the code
  behind each step beside it. One index picks the step, its screen or
  payload, its run and its lines together, and stepping moves the code only
  inside its own scrollport, never the page. A recording plays natively:
  only a step command seeks it, and while it plays or the reader seeks it,
  the step follows the last marker the playhead has passed.
*/

/** Keys a focused player answers; the slider keeps its own, and fields, recordings, dialogs and open popovers keep theirs. */
const STEP_KEYS: Record<string, (current: number, count: number) => number> = {
  ArrowRight: (current) => current + 1,
  j: (current) => current + 1,
  ArrowLeft: (current) => current - 1,
  k: (current) => current - 1,
  Home: () => 0,
  End: (_, count) => count - 1,
}
const OWN_KEYS = "input, textarea, select, [contenteditable], video, [role=dialog], [data-open], .cv-scroll"

/** The steps of one recording that mark a moment, in order. */
function markers(steps: readonly CodepathStep[], screenId: string) {
  return steps.flatMap((step, index) => (step.kind === "screen" && step.screenId === screenId && step.atMs !== undefined ? [{ index, ms: step.atMs }] : []))
}

function RunButton({ id }: { id: string }) {
  const { index } = usePacket()
  const nav = useNav()
  const receipt = index.receipts.get(id)
  if (!receipt) return null
  return (
    <button type="button" className="lt-button cdp-run" onClick={(event) => nav.openEvidence({ kind: "receipt", id }, event.currentTarget)} data-step-receipt={id}>
      <Terminal aria-hidden="true" />
      {receipt.label ?? "Run log"}
    </button>
  )
}

export function CodepathPlayer({ block }: { block: CodepathBlock }) {
  const { review, index } = usePacket()
  const [current, setCurrent] = useState(0)
  // Bumped by every step command, so choosing the step already shown reveals its lines again.
  const [command, setCommand] = useState(0)
  const [zoomed, setZoomed] = useState(false)
  const [activePin, setActivePin] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  // The moment the latest command seeks to, until the recording reports it got there; native time updates wait for it.
  const seeking = useRef<number | null>(null)
  const count = block.steps.length
  const step = block.steps[current]!
  const hunk = index.hunks.get(step.hunkId)
  const screen = step.kind === "screen" ? index.screens.get(step.screenId) : undefined
  const recording = screen && mediaKindOf(screen.assetFile, screen.mediaKind) === "video" ? screen : undefined

  const select = (next: number) => {
    setCurrent(Math.max(0, Math.min(count - 1, next)))
    setCommand((n) => n + 1)
  }

  // A command onto a timed step pauses the recording and seeks it, once its metadata is in; a newer command wins.
  useEffect(() => {
    const player = video.current
    if (!player || step.kind !== "screen" || step.atMs === undefined || command === 0) return
    const ms = step.atMs
    player.pause()
    const seek = () => {
      // Already there: no seek, so no seeked event to wait for.
      if (Math.abs(player.currentTime * 1000 - ms) < 1) return void (seeking.current = null)
      seeking.current = ms
      player.currentTime = ms / 1000
    }
    if (player.readyState >= HTMLMediaElement.HAVE_METADATA) {
      seek()
      return
    }
    player.addEventListener("loadedmetadata", seek, { once: true })
    return () => player.removeEventListener("loadedmetadata", seek)
  }, [command])

  // While the recording plays or the reader seeks it, the step follows the last marker at or before the playhead.
  useEffect(() => {
    const player = video.current
    if (!player || !recording) return
    const marks = markers(block.steps, recording.id)
    if (!marks.length) return
    const follow = (event: Event) => {
      const ms = player.currentTime * 1000
      if (seeking.current !== null) {
        if (event.type === "seeked" && Math.abs(ms - seeking.current) < 1) seeking.current = null
        return
      }
      const passed = marks.findLast((mark) => mark.ms <= ms + 1) ?? marks[0]!
      setCurrent((now) => (now === passed.index ? now : passed.index))
    }
    player.addEventListener("timeupdate", follow)
    player.addEventListener("seeked", follow)
    return () => {
      player.removeEventListener("timeupdate", follow)
      player.removeEventListener("seeked", follow)
    }
  }, [recording?.id, block.steps])

  useEffect(() => setActivePin(null), [screen?.id])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement
    if (target.closest(OWN_KEYS) || target.closest("[data-codepath]") !== root.current) return
    const to = STEP_KEYS[event.key]
    if (!to) return
    event.preventDefault()
    select(to(current, count))
  }

  const graph = review.journeys
  const path = hunk ? parseAnchor(hunk.anchor).path : ""
  let stage = null
  if (step.kind === "screen" && screen && graph) {
    stage = (
      <>
        <MediaAnnotator key={screen.id} name={ltAnchor.media(screen.id)} path={`screens/${screen.assetFile}`} video={Boolean(recording)}>
          <ScreenShot graph={graph} screen={screen} markers activePin={activePin} onActivePin={setActivePin} onZoom={() => setZoomed(true)} anchor={false} videoRef={video} />
        </MediaAnnotator>
        {!recording && <ScreenLightbox graph={graph} screen={screen} open={zoomed} onOpenChange={setZoomed} />}
      </>
    )
  } else if (step.kind === "payload") {
    const specimen = index.specimens.get(step.specimenId)
    const scenario = specimen?.scenarios.find((item) => item.id === step.scenarioId)
    if (specimen && scenario) {
      stage = (
        <div className="cdp-payload" data-lt-anchor={ltAnchor.scenario(specimen.id, scenario.id)} data-scenario={scenario.id}>
          <DataSpecimen key={`${specimen.id}:${scenario.id}`} specimen={{ ...specimen, scenarios: [scenario] }} />
        </div>
      )
    }
  }

  return (
    <div ref={root} className="cdp" data-codepath="" data-step-index={current} role="group" aria-label={block.title} tabIndex={0} onKeyDown={onKeyDown}>
      <header className="cdp-head">
        <p className="cdp-title">{block.title}</p>
        <p className="cdp-count lt-mono" data-step-count="">
          {current + 1}/{count}
        </p>
      </header>
      {count > 1 && (
        <StepControls atStart={current === 0} atEnd={current === count - 1} onReset={() => select(0)} onPrevious={() => select(current - 1)} onNext={() => select(current + 1)}>
          <input
            type="range"
            className="cdp-range"
            min={1}
            max={count}
            step={1}
            value={current + 1}
            onChange={(event) => select(Number(event.currentTarget.value) - 1)}
            aria-label="Step"
            aria-valuetext={`${current + 1} of ${count}: ${step.label}`}
            data-step-range=""
          />
        </StepControls>
      )}
      <div className="cdp-step" data-step={step.id} data-lt-anchor={ltAnchor.step(step.id)}>
        <div className="cdp-step-head">
          <p className="cdp-label">{step.label}</p>
          {step.receiptId && <RunButton id={step.receiptId} />}
        </div>
        <div className="cdp-split">
          <div className="cdp-stage" data-stage={step.kind}>
            {stage}
          </div>
          <div className="cdp-code">{hunk && <CodeViewer key={hunk.id} hunk={hunk} focusRange={step.lineRange} revealKey={`${step.id}:${command}`} />}</div>
        </div>
      </div>
      <p className="lt-visually-hidden" aria-live="polite">
        Step {current + 1} of {count}: {step.label}. {path}
      </p>
    </div>
  )
}
