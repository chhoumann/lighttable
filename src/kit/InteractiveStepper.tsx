import { ArrowLeft, ArrowRight, RotateCcw } from "lucide-react"
import { useState, type KeyboardEvent, type ReactNode } from "react"
import "./InteractiveStepper.css"

export interface StepperStep {
  id: string
  label: string
  /** A short quiet label for the step's phase, e.g. "Deploy" or "Lock". */
  phase?: string
  /** What happens at this step, in prose. */
  content: ReactNode
}

export interface InteractiveStepperProps {
  title: string
  steps: StepperStep[]
  /** Shown before step 1. */
  intro?: ReactNode
  /** A picture that every step redraws, e.g. two transactions and their locks. -1 is the start. */
  stage?: (index: number) => ReactNode
}

/**
 * A step-through frame for bespoke simulations: lock schedules, rolling
 * deploys, retry ladders. The review supplies the stage and the narration;
 * the frame supplies the controls, the progress and the keyboard.
 */
export function InteractiveStepper({ title, steps, intro, stage }: InteractiveStepperProps) {
  const [index, setIndex] = useState(-1)
  const step = steps[index]
  const go = (next: number) => setIndex(Math.max(-1, Math.min(steps.length - 1, next)))

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea, select")) return
    if (event.key === "ArrowRight") go(index + 1)
    else if (event.key === "ArrowLeft") go(index - 1)
    else if (event.key === "Home") go(-1)
    else return
    event.preventDefault()
  }

  return (
    <section className="st" aria-label={title} tabIndex={0} onKeyDown={onKeyDown} data-stepper="">
      <header className="st-head">
        <h3 className="st-title">{title}</h3>
        <span className="st-position lt-mono">{index === -1 ? "Start" : `Step ${index + 1} of ${steps.length}`}</span>
      </header>

      {stage && <div className="st-stage">{stage(index)}</div>}

      <div className="st-narration" aria-live="polite">
        {step ? (
          <>
            <p className="st-step-label">
              {step.phase && <span className="st-phase">{step.phase}</span>}
              {step.label}
            </p>
            <div className="st-step-body">{step.content}</div>
          </>
        ) : (
          <div className="st-step-body">{intro ?? <p>Click Start or press the right arrow key to step through.</p>}</div>
        )}
      </div>

      <StepControls atStart={index === -1} atEnd={index === steps.length - 1} onReset={() => go(-1)} onPrevious={() => go(index - 1)} onNext={() => go(index + 1)} nextLabel={index === -1 ? "Start" : "Next"}>
        <ol className="st-track" aria-label="Steps">
          {steps.map((item, itemIndex) => (
            <li key={item.id}>
              <button
                type="button"
                className="st-dot"
                data-done={itemIndex < index ? "" : undefined}
                aria-current={itemIndex === index ? "step" : undefined}
                aria-label={`Step ${itemIndex + 1}: ${item.label}`}
                title={item.label}
                onClick={() => go(itemIndex)}
              />
            </li>
          ))}
        </ol>
      </StepControls>
    </section>
  )
}

export interface StepControlsProps {
  atStart: boolean
  atEnd: boolean
  onReset: () => void
  onPrevious: () => void
  onNext: () => void
  nextLabel?: string
  /** The track between Reset and Previous: dots, or a slider. */
  children: ReactNode
}

/** Reset, Previous and Next around a track of the steps, for the stepper and the codepath player alike. */
export function StepControls({ atStart, atEnd, onReset, onPrevious, onNext, nextLabel = "Next", children }: StepControlsProps) {
  return (
    <footer className="st-controls">
      <button type="button" className="lt-button" onClick={onReset} disabled={atStart} data-step-reset="">
        <RotateCcw aria-hidden="true" />
        Reset
      </button>
      {children}
      <button type="button" className="lt-button" data-icon-only="" onClick={onPrevious} disabled={atStart} aria-label="Previous step" data-step-previous="">
        <ArrowLeft aria-hidden="true" />
      </button>
      <button type="button" className="lt-button" data-variant="solid" onClick={onNext} disabled={atEnd} data-step-next="">
        {nextLabel}
        <ArrowRight aria-hidden="true" />
      </button>
    </footer>
  )
}
