import { X } from "lucide-react"
import { useEffect, useRef } from "react"
import type { AnnotatedFlow } from "../../types/map"
import { StepControls } from "../InteractiveStepper"
import { afterLayout, reveal } from "./reveal"

/** Which flow is walked, and its step, from 0. */
export interface FlowPosition {
  id: string
  step: number
}

/**
 * The flows an enrichment file walks through the map, as pills; a picked
 * flow steps with the arrow keys or the controls, and Escape puts it away.
 * The map lights each step in place, and the page scrolls just far enough
 * to show the step's node under the top bar and these controls, which stay
 * stuck there while a flow runs.
 */
export function TraceFlowBar({ flows, label, value, onChange }: { flows: readonly AnnotatedFlow[]; label: (id: string) => string; value: FlowPosition | undefined; onChange: (next: FlowPosition | undefined) => void }) {
  const flow = flows.find((item) => item.id === value?.id)
  const index = value?.step ?? 0
  const step = flow?.steps[index]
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

  const at = step?.nodeId
  const track = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (!at) return
    return afterLayout(() => {
      const node = document.querySelector(`[data-architecture-map] [data-node-id="${CSS.escape(at)}"]`)
      if (node) reveal(node, undefined, { nearest: true })
      // A flow with more steps than fit scrolls its strip sideways, only as far as brings the active step in, and never the page.
      const list = track.current
      const current = list?.querySelector("[aria-current]")?.getBoundingClientRect()
      const frame = list?.getBoundingClientRect()
      if (!list || !current || !frame) return
      if (current.left < frame.left) list.scrollLeft -= frame.left - current.left
      else if (current.right > frame.right) list.scrollLeft += current.right - frame.right
    })
  }, [flow?.id, index, at])

  return (
    <>
      <div className="tf" data-trace-flows="">
        <span className="tf-label" id="tf-label">
          Flows
        </span>
        <div className="tf-pills" role="group" aria-labelledby="tf-label">
          {flows.map((item) => (
            <button key={item.id} type="button" className="tf-pill" data-flow={item.id} aria-pressed={item.id === flow?.id} title={item.summary} onClick={() => onChange(item.id === flow?.id ? undefined : { id: item.id, step: 0 })}>
              {item.title}
            </button>
          ))}
        </div>
      </div>
      {flow && step && (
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
            <p className="tf-step-label">{step.label}</p>
            {step.data && (
              <p className="tf-data">
                <span className="tf-data-label">Data</span> {step.data}
              </p>
            )}
          </div>
        </section>
      )}
    </>
  )
}
