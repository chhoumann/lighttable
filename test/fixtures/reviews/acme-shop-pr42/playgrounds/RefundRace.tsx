import { Cite, InteractiveStepper, StatusMark, type StepperStep } from "@chhoumann/lighttable"
import { useState } from "react"
import "./playgrounds.css"

/*
  Two agents refund the last 20 euros of one order at the same moment. With
  the row lock the second waits and is refused; without it both read the
  same balance and the order is refunded twice.
*/

type Mode = "locked" | "unlocked"

interface Frame {
  first: string
  second: string
  balance: number
}

const FRAMES: Record<Mode, Frame[]> = {
  locked: [
    { first: "Locks order ord_51", second: "Waits for the lock", balance: 20 },
    { first: "Reads 20 euros left, refunds 20", second: "Waits for the lock", balance: 0 },
    { first: "Commits", second: "Locks, reads 0 euros left", balance: 0 },
    { first: "Done", second: "Refused with 409", balance: 0 },
  ],
  unlocked: [
    { first: "Reads 20 euros left", second: "Reads 20 euros left", balance: 20 },
    { first: "Refunds 20", second: "Refunds 20", balance: -20 },
    { first: "Commits", second: "Commits", balance: -20 },
    { first: "Done", second: "Done", balance: -20 },
  ],
}

const LABELS = ["Both agents click Refund", "The balance is read", "The first commits", "The outcome"]

export function RefundRace() {
  const [mode, setMode] = useState<Mode>("locked")
  const frames = FRAMES[mode]
  const steps: StepperStep[] = frames.map((frame, i) => ({
    id: `${mode}-${i}`,
    label: LABELS[i] ?? "",
    phase: mode === "locked" ? "With the lock" : "Without the lock",
    content: (
      <p>
        Agent A: {frame.first}. Agent B: {frame.second}.
      </p>
    ),
  }))
  const outcome = mode === "locked" ? "safe" : "double"

  return (
    <div className="acme-race" data-race-outcome={outcome}>
      <div className="acme-race-modes" role="group" aria-label="Lock">
        <button type="button" className="lt-button" data-variant={mode === "locked" ? "solid" : undefined} aria-pressed={mode === "locked"} onClick={() => setMode("locked")} data-race-mode="locked">
          With the row lock
        </button>
        <button type="button" className="lt-button" data-variant={mode === "unlocked" ? "solid" : undefined} aria-pressed={mode === "unlocked"} onClick={() => setMode("unlocked")} data-race-mode="unlocked">
          Without it
        </button>
      </div>
      <InteractiveStepper
        key={mode}
        title="Two refunds of one order"
        steps={steps}
        intro={
          <p>
            Step through two agents refunding the last 20 euros at once. The lock is taken in <Cite hunk="refund-service" line={33}>refundOrder</Cite>.
          </p>
        }
        stage={(index) => {
          const frame = frames[Math.max(0, index)]!
          return (
            <dl className="acme-race-stage">
              <div>
                <dt>Agent A</dt>
                <dd>{index === -1 ? "Idle" : frame.first}</dd>
              </div>
              <div>
                <dt>Agent B</dt>
                <dd>{index === -1 ? "Idle" : frame.second}</dd>
              </div>
              <div>
                <dt>Refundable</dt>
                <dd>
                  <StatusMark status={frame.balance < 0 ? "removed" : frame.balance === 0 ? "unchanged" : "added"}>{index === -1 ? "20" : String(frame.balance)} euros</StatusMark>
                </dd>
              </div>
            </dl>
          )
        }}
      />
    </div>
  )
}
