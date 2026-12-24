import { ArrowLeft, ArrowRight, RotateCcw, Terminal } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import type { CodepathBlock, CodepathStep, JourneyScreen } from "../types/review"
import { ltAnchor } from "./anchors"
import { MediaAnnotator } from "./AnchorPopover"
import { parseAnchor } from "./code/anchors"
import { CodeViewer } from "./CodeViewer"
import { DataSpecimen } from "./DataSpecimen"
import { mediaKindOf } from "./media"
import { useNav, usePacket } from "./ReviewContext"
import { ScreenLightbox, ScreenShot, useSize } from "./UserJourneyCanvas"
import "./CodepathPlayer.css"

/*
  A UI journey or a backend sequence, one step at a time, with the code
  behind each step beside it. One index picks the step, its screen or
  payload, its run and its lines together, and stepping moves the code only
  inside its own scrollport, never the page. Two screenshots
  are a comparison: one switch over one full-width picture, with the code
  under it. A recording plays natively:
  only a step command seeks it, and while it plays or the reader seeks it,
  the step follows the last marker the playhead has passed.
*/

/** Keys a focused player answers, its slider among them; and fields, recordings, dialogs and open popovers keep theirs. */
const STEP_KEYS: Record<string, (current: number, count: number) => number> = {
  ArrowRight: (current) => current + 1,
  j: (current) => current + 1,
  ArrowLeft: (current) => current - 1,
  k: (current) => current - 1,
  Home: () => 0,
  End: (_, count) => count - 1,
}
/** The least width a desktop's picture reads at, in px; under it the picture made for a narrow column shows, where the packet has one. */
const WIDE_PICTURE = 640
const OWN_KEYS = "input:not([data-step-range]), textarea, select, [contenteditable], video, [role=dialog], [data-open], .cv-scroll"

type ScreenStep = Extract<CodepathStep, { kind: "screen" }>

/** Whether a codepath is two different screenshots, which a switch compares better than a walk. */
function isCompare(block: CodepathBlock, screens: ReadonlyMap<string, JourneyScreen>): boolean {
  const shots = block.steps.map((step) => (step.kind === "screen" ? screens.get(step.screenId) : undefined))
  return shots.length === 2 && shots.every((shot) => shot && mediaKindOf(shot.assetFile, shot.mediaKind) === "image") && shots[0] !== shots[1]
}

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
  const { width } = useSize(root)
  const narrow = width > 0 && width < WIDE_PICTURE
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
      if (Math.abs(player.currentTime * 1000 - ms) >= 1) player.currentTime = ms / 1000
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
    const follow = () => {
      // A native seek can supersede a command. Only the final position gets a seeked event.
      if (player.seeking) return
      const ms = player.currentTime * 1000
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
  const compare = isCompare(block, index.screens)

  const shot = (item: JourneyScreen, shown: boolean) => (
    <MediaAnnotator key={item.id} name={ltAnchor.media(item.id)} path={`screens/${item.assetFile}`} video={item === recording}>
      <ScreenShot graph={graph!} screen={item} markers activePin={activePin} onActivePin={setActivePin} onZoom={() => setZoomed(true)} anchor={false} narrow={narrow} videoRef={shown ? video : undefined} />
    </MediaAnnotator>
  )
  let stage = null
  if (compare && graph) {
    // Both pictures are in place from the start, so the switch changes the picture and nothing else.
    stage = block.steps.map((item, i) => (
      <div key={item.id} className="cdp-picture" inert={i !== current}>
        {shot(index.screens.get((item as ScreenStep).screenId)!, i === current)}
      </div>
    ))
  } else if (screen && graph) {
    stage = shot(screen, true)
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

  // The one keyboard stop for the steps; the buttons beside it are the pointer's.
  const slider = count > 1 && (
    <input
      type="range"
      className="cdp-range lt-visually-hidden"
      min={1}
      max={count}
      step={1}
      value={current + 1}
      onChange={(event) => select(Number(event.currentTarget.value) - 1)}
      aria-label="Step"
      aria-valuetext={`${current + 1} of ${count}: ${step.label}`}
      data-step-range=""
    />
  )

  return (
    <div ref={root} className="cdp" data-codepath="" data-compare={compare ? "" : undefined} data-step-index={current} role="group" aria-label={block.title} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="cdp-step" data-step={step.id} data-lt-anchor={ltAnchor.step(step.id)}>
        <header className="cdp-head">
          <p className="cdp-title">{block.title}</p>
          <p className={compare ? "lt-visually-hidden" : "cdp-count"} data-step-count="">
            {current + 1}/{count}
          </p>
          {count > 1 && !compare && (
            <div className="cdp-transport">
              <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={() => select(0)} disabled={current === 0} aria-label="First step" data-step-reset="">
                <RotateCcw aria-hidden="true" />
              </button>
              <button type="button" className="lt-button" data-icon-only="" onClick={() => select(current - 1)} disabled={current === 0} aria-label="Previous step" data-step-previous="">
                <ArrowLeft aria-hidden="true" />
              </button>
              <button type="button" className="lt-button" data-variant="solid" data-icon-only="" onClick={() => select(current + 1)} disabled={current === count - 1} aria-label="Next step" data-step-next="">
                <ArrowRight aria-hidden="true" />
              </button>
            </div>
          )}
        </header>
        {compare ? (
          <div className="cdp-switch">
            {slider}
            {block.steps.map((item, i) => (
              <button key={item.id} type="button" className="cdp-side" tabIndex={-1} aria-pressed={i === current} onClick={() => select(i)} {...(i === 0 ? { "data-step-previous": "", "data-step-reset": "" } : { "data-step-next": "" })}>
                <span className={i === current ? "cdp-label" : undefined}>{item.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {count > 1 && (
              <div className="cdp-track">
                {slider}
                {block.steps.map((item, i) => (
                  <button key={item.id} type="button" tabIndex={-1} aria-label={`Step ${i + 1}: ${item.label}`} title={item.label} data-done={i <= current ? "" : undefined} aria-current={i === current ? "step" : undefined} onClick={() => select(i)} />
                ))}
              </div>
            )}
            <div className="cdp-step-head">
              <p className="cdp-label">{step.label}</p>
              {step.receiptId && <RunButton id={step.receiptId} />}
            </div>
          </>
        )}
        <div className="cdp-split">
          <div className="cdp-stage" data-stage={step.kind}>
            {stage}
          </div>
          <div className="cdp-code">
            {hunk && <CodeViewer key={hunk.id} hunk={hunk} focusRange={step.lineRange} revealKey={`${step.id}:${command}`} />}
            {compare && step.receiptId && <RunButton id={step.receiptId} />}
          </div>
        </div>
      </div>
      {screen && graph && !recording && <ScreenLightbox graph={graph} screen={screen} open={zoomed} onOpenChange={setZoomed} />}
      <p className="lt-visually-hidden" aria-live="polite">
        Step {current + 1} of {count}: {step.label}. {path}
      </p>
    </div>
  )
}
