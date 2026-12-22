import { ArrowLeft, ArrowRight, Route, X } from "lucide-react"
import { useEffect, useRef } from "react"
import type { AnnotatedFlow } from "../../types/map"
import { StepControls } from "../InteractiveStepper"
import { afterLayout, reveal } from "./reveal"

/** Which flow is walked, and its step, from 0. */
export interface FlowPosition {
  id: string
  step: number
}

interface FlowProps {
  flows: readonly AnnotatedFlow[]
  label: (id: string) => string
  value: FlowPosition | undefined
  onChange: (next: FlowPosition | undefined) => void
}

/** A running flow: the arrow keys step it and Escape puts it away, wherever the keyboard is but in a control with arrows of its own. */
function useFlow({ flows, value, onChange }: Omit<FlowProps, "label">) {
  const flow = flows.find((item) => item.id === value?.id)
  const index = value?.step ?? 0
  const go = (next: number) => flow && onChange({ id: flow.id, step: Math.max(0, Math.min(flow.steps.length - 1, next)) })

  useEffect(() => {
    if (!flow) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      // Tabs, segmented controls and fields keep their own arrow keys.
      if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable], [role=tab], [role=radio], [role=slider]")) return
      if (event.key === "ArrowRight") go(index + 1)
      else if (event.key === "ArrowLeft") go(index - 1)
      else if (event.key === "Escape") onChange(undefined)
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [flow, index])

  // The page scrolls just far enough to show the step's node, when the map is taller than the screen.
  const at = flow?.steps[index]?.nodeId
  useEffect(() => {
    if (!at) return
    return afterLayout(() => {
      const node = document.querySelector(`[data-architecture-map] [data-node-id="${CSS.escape(at)}"]`)
      if (node) reveal(node, undefined, { nearest: true })
    })
  }, [flow?.id, index, at])

  return { flow, index, step: flow?.steps[index], go }
}

/** What a step does, and what it carries. */
function StepWords({ step }: { step: AnnotatedFlow["steps"][number] }) {
  return (
    <>
      <p className="tf-step-label">{step.label}</p>
      {step.data && (
        <p className="tf-data">
          <span className="tf-data-label">Data</span> {step.data}
        </p>
      )}
    </>
  )
}

/** The flows an enrichment file walks through the map, by name, the running one marked. */
export function FlowList({ flows, value, onChange }: Omit<FlowProps, "label">) {
  return (
    <section className="rm-section" data-trace-flows="" aria-labelledby="tf-label">
      <h2 className="lt-nav-heading" id="tf-label">
        Flows
      </h2>
      <ul>
        {flows.map((item) => (
          <li key={item.id}>
            <button type="button" className="lt-nav-link tf-pick" data-flow={item.id} aria-pressed={item.id === value?.id} title={item.summary} onClick={() => onChange(item.id === value?.id ? undefined : { id: item.id, step: 0 })}>
              <Route aria-hidden="true" />
              <span className="lt-nav-label">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * A running flow docked beside the map: its steps in order, the current one
 * with its words. The steps scroll; the controls under them never leave the
 * window.
 */
export function FlowPanel(props: FlowProps) {
  const { label, onChange } = props
  const { flow, index, go } = useFlow(props)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.closest("li")?.scrollIntoView({ block: "nearest" })
  }, [flow?.id, index])
  if (!flow) return null
  return (
    <section className="lt-canvas-inspector" data-trace-player="" aria-label={flow.title}>
      <div className="lt-canvas-inspector-scroll tf-panel">
      <header className="tf-panel-head">
        <h2>{flow.title}</h2>
        <button type="button" className="lt-button" data-variant="ghost" data-flow-exit="" title="Exit (Esc)" onClick={() => onChange(undefined)}>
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
 * A running flow on a narrow screen, where the rail is put away: its steps
 * and words stuck under the top bar. The page scrolls just far enough to show
 * each step's node under them.
 */
export function TraceFlowBar(props: FlowProps) {
  const { label, onChange } = props
  const { flow, index, step, go } = useFlow(props)
  const track = useRef<HTMLOListElement>(null)
  // A flow with more steps than fit scrolls its strip sideways, only as far as brings the active step in, and never the page.
  useEffect(() => {
    if (!flow) return
    return afterLayout(() => {
      const list = track.current
      const current = list?.querySelector("[aria-current]")?.getBoundingClientRect()
      const frame = list?.getBoundingClientRect()
      if (!list || !current || !frame) return
      if (current.left < frame.left) list.scrollLeft -= frame.left - current.left
      else if (current.right > frame.right) list.scrollLeft += current.right - frame.right
    })
  }, [flow?.id, index])

  if (!flow || !step) return null
  return (
    <section className="tf-player" data-trace-player="" aria-label={flow.title}>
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
        <button type="button" className="lt-button tf-exit" data-variant="ghost" data-flow-exit="" title="Exit (Esc)" onClick={() => onChange(undefined)}>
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
