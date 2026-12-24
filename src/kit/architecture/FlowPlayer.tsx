import { ArrowLeft, ArrowRight, X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"
import type { PacketTraceFlow } from "../../types/review"
import { afterLayout, reveal } from "../behaviors/reveal"
import { StepControls } from "../InteractiveStepper"
import { MapText } from "./NodeFacts"
import "./flow.css"

/*
  A flow running on a map, in a review or over a whole repo: its steps, the
  current one's words and the controls that move it, docked beside a map that
  fills the window (FlowPanel) or stuck above any other (FlowBar). A page can
  hold several maps, so each player answers only the keys that belong to its
  own map, and scrolls only its own steps and nodes into view.
*/

/** Which flow is walked, and its step, from 0. */
export interface FlowPosition {
  id: string
  step: number
  /** The page opened it, not the reader: nothing scrolls, and no key belongs to it, until they act. */
  auto?: true
}

export interface FlowProps {
  flows: readonly PacketTraceFlow[]
  label: (id: string) => string
  value: FlowPosition | undefined
  onChange: (next: FlowPosition | undefined) => void
  /** The element around the map and all its controls, marked data-flow-scope. */
  scope: RefObject<HTMLElement | null>
}

/** Controls whose own arrow keys a flow leaves alone. */
const OWN_ARROWS = "input, textarea, select, [contenteditable], [role=tab], [role=radio], [role=slider]"

/** A running flow: the arrow keys step it and Escape puts it away while the keyboard is on its map, or on nothing after the reader last used its map. */
function useFlow({ flows, value, onChange, scope }: Omit<FlowProps, "label">) {
  const flow = flows.find((item) => item.id === value?.id)
  const index = value?.step ?? 0
  const auto = Boolean(value?.auto)
  // Exit takes the button that holds focus with it, so the keyboard goes back to the one that started the flow, or on a phone the menu that lists it.
  const exit = () => {
    const launcher = scope.current?.querySelector<HTMLElement>(`[data-flow="${CSS.escape(flow?.id ?? "")}"], [data-map-menu]`)
    if (document.activeElement?.closest("[data-trace-player]")) launcher?.focus({ preventScroll: true })
    onChange(undefined)
  }
  const go = (next: number) => flow && onChange({ id: flow.id, step: Math.max(0, Math.min(flow.steps.length - 1, next)) })

  const used = useRef(!auto)
  useEffect(() => {
    const onUse = (event: Event) => (used.current = Boolean(scope.current?.contains(event.target as Node)))
    window.addEventListener("pointerdown", onUse, true)
    window.addEventListener("focusin", onUse, true)
    return () => {
      window.removeEventListener("pointerdown", onUse, true)
      window.removeEventListener("focusin", onUse, true)
    }
  }, [scope])

  useEffect(() => {
    if (!flow) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target as Element
      if (target === document.body ? !used.current : !scope.current?.contains(target)) return
      // A node opened over the map has the keys until it closes, and then the flow is where it was.
      if (scope.current?.querySelector("[data-node-diff]")) return
      // An open edge tip closes first, whichever of the two hears the key first.
      if (event.key === "Escape" && document.querySelector("[data-edge-tip]")) return
      const arrows = !target.closest(OWN_ARROWS)
      if (event.key === "Escape") exit()
      else if (event.key === "ArrowRight" && arrows) go(index + 1)
      else if (event.key === "ArrowLeft" && arrows) go(index - 1)
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [flow, index, scope])

  // The page scrolls just far enough to show the step's node, when the map is taller than the screen.
  const at = flow?.steps[index]?.nodeId
  useEffect(() => {
    if (!at || auto) return
    return afterLayout(() => {
      const node = scope.current?.querySelector(`[data-architecture-map] [data-node-id="${CSS.escape(at)}"]`)
      if (node) reveal(node, undefined, { nearest: true })
    })
  }, [flow?.id, index, at, auto, scope])

  return { flow, index, step: flow?.steps[index], go, exit }
}

/** The room a step keeps from the end of its list, so its round edge is never cut flat. */
const LIST_ROOM = 4

/** Scrolls a player's own list just far enough to show its current step whole, and never the page around it. */
function showCurrent(list: HTMLElement | null) {
  const current = list?.querySelector("[aria-current]")?.closest("li")?.getBoundingClientRect()
  const frame = list?.getBoundingClientRect()
  if (!list || !current || !frame) return
  if (current.left < frame.left + LIST_ROOM) list.scrollLeft -= frame.left + LIST_ROOM - current.left
  else if (current.right > frame.right - LIST_ROOM) list.scrollLeft += current.right - frame.right + LIST_ROOM
  if (current.top < frame.top) list.scrollTop -= frame.top - current.top
  else if (current.bottom > frame.bottom) list.scrollTop += current.bottom - frame.bottom
}

/** What a step does, and what it carries. */
function StepWords({ step }: { step: PacketTraceFlow["steps"][number] }) {
  return (
    <>
      <p className="tf-step-label">
        <MapText text={step.label} />
      </p>
      {step.data && (
        <p className="am-data">
          <span className="am-data-label">Data</span> <MapText text={step.data} />
        </p>
      )}
    </>
  )
}

/**
 * A running flow docked beside the map: its steps in order, the current one
 * with its words. The steps scroll; the controls under them never leave the
 * window.
 */
export function FlowPanel(props: FlowProps) {
  const { label } = props
  const { flow, index, go, exit } = useFlow(props)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => afterLayout(() => showCurrent(list.current)), [flow?.id, index])
  if (!flow) return null
  return (
    <section className="lt-canvas-inspector" data-trace-player="" aria-label={flow.title}>
      <div className="lt-canvas-inspector-scroll tf-panel">
      <header className="tf-panel-head">
        <h2>{flow.title}</h2>
        <button type="button" className="lt-button" data-variant="ghost" data-flow-exit="" title="Exit (Esc)" onClick={exit}>
          Exit
        </button>
      </header>
      <ol ref={list} className="tf-stops" aria-label="Steps">
        {flow.steps.map((stop, i) => (
          <li key={i} data-current={i === index ? "" : undefined}>
            <button type="button" className="tf-stop" data-flow-step={i + 1} data-done={i < index ? "" : undefined} aria-current={i === index ? "step" : undefined} onClick={() => go(i)}>
              <span className="tf-number">{i + 1}</span>
              {label(stop.nodeId)}
            </button>
            {i === index && (
              <div className="tf-words" aria-live="polite" data-flow-caption="">
                <StepWords step={stop} />
              </div>
            )}
          </li>
        ))}
      </ol>
      <footer className="tf-panel-foot">
        <span className="tf-position">
          {index + 1} of {flow.steps.length}
        </span>
        <button type="button" className="lt-button" onClick={() => go(index - 1)} disabled={index === 0} data-step-previous="">
          <ArrowLeft aria-hidden="true" />
          Previous
        </button>
        <button type="button" className="lt-button" data-variant="solid" onClick={() => go(index + 1)} disabled={index === flow.steps.length - 1} data-step-next="">
          Next
          <ArrowRight aria-hidden="true" />
        </button>
      </footer>
      </div>
    </section>
  )
}

/**
 * A running flow above its map: its steps and words stuck under the page's
 * top bar while the map is on screen. The page scrolls just far enough to
 * show each step's node under them.
 */
export function FlowBar(props: FlowProps) {
  const { label, scope } = props
  const { flow, index, step, go, exit } = useFlow(props)
  const bar = useRef<HTMLElement>(null)
  const running = Boolean(flow)
  // An inspector docked beside the map sticks under these controls, however tall a step's words make them.
  useLayoutEffect(() => {
    const [el, map] = [bar.current, scope.current]
    if (!el || !map) return
    const observer = new ResizeObserver(() => map.style.setProperty("--flow-height", `${el.offsetHeight}px`))
    observer.observe(el)
    return () => {
      observer.disconnect()
      map.style.removeProperty("--flow-height")
    }
  }, [running, scope])
  const track = useRef<HTMLOListElement>(null)
  useEffect(() => afterLayout(() => showCurrent(track.current)), [flow?.id, index])

  if (!flow || !step) return null
  return (
    <section ref={bar} className="tf-player" data-trace-player="" aria-label={flow.title}>
      <div className="tf-controls">
        <StepControls atStart={index === 0} atEnd={index === flow.steps.length - 1} onReset={() => go(0)} onPrevious={() => go(index - 1)} onNext={() => go(index + 1)}>
          <ol ref={track} className="st-track tf-steps" aria-label="Steps">
            {flow.steps.map((item, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="tf-step"
                  data-flow-step={i + 1}
                  data-done={i < index ? "" : undefined}
                  aria-current={i === index ? "step" : undefined}
                  aria-label={`Step ${i + 1}: ${label(item.nodeId)}`}
                  title={label(item.nodeId)}
                  onClick={() => go(i)}
                >
                  {i + 1}
                </button>
              </li>
            ))}
          </ol>
        </StepControls>
        <button type="button" className="lt-button tf-exit" data-variant="ghost" data-flow-exit="" title="Exit (Esc)" onClick={exit}>
          <X aria-hidden="true" />
          Exit
        </button>
      </div>
      <div className="tf-caption" aria-live="polite" data-flow-caption="">
        <p className="tf-where">
          <span className="tf-position">
            Step {index + 1} of {flow.steps.length}
          </span>
          <span className="tf-node">{label(step.nodeId)}</span>
        </p>
        <StepWords step={step} />
      </div>
    </section>
  )
}
