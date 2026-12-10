import { Cite, InteractiveStepper, type StepperStep } from "@chhoumann/lighttable"
import { useState } from "react"
import "./pr57.css"

/*
  How the unit of work rolls back: it copies the whole state, and on a throw
  points ctx at the copy. Step through it with a repository that asks ctx
  for the state on every call (as every repository in this PR does) or one
  that kept the object it saw first. The outcome is the one the kept-state
  run printed.
*/

type Reader = "asks" | "kept"

/** What each state object holds beyond the seed (null before it exists), and which one ctx and the repository read, after each step (-1 is the start). */
function frame(index: number, reader: Reader) {
  const ctxOn = index >= 2 ? "snapshot" : "live"
  return {
    live: index >= 1 ? 1 : 0,
    snapshot: index >= 0 ? 0 : null,
    ctxOn,
    repoOn: reader === "asks" ? ctxOn : "live",
  }
}

function Stage({ index, reader }: { index: number; reader: Reader }) {
  const now = frame(index, reader)
  const box = (id: "live" | "snapshot", title: string, entries: number | null) => (
    <div className="pr57-box" data-pr57-box={id} data-ctx={now.ctxOn === id ? "" : undefined} data-repo={now.repoOn === id ? "" : undefined}>
      <p className="pr57-box-title">{title}</p>
      <p className="pr57-box-count lt-mono">{entries === null ? "not made yet" : entries === 0 ? "seed entries" : "seed entries + ROLLBACK-1"}</p>
      <p className="pr57-box-tags">
        {now.ctxOn === id && <span className="pr57-tag">ctx.getState()</span>}
        {now.repoOn === id && <span className="pr57-tag" data-kind="repo">repository reads</span>}
      </p>
    </div>
  )
  const added = now.repoOn === "live" ? now.live : (now.snapshot ?? 0)
  return (
    <div className="pr57-stage">
      <div className="pr57-boxes">
        {box("live", "State object A", now.live)}
        {box("snapshot", "Copy B", now.snapshot)}
      </div>
      {index === 2 && (
        <p className="pr57-result" data-pr57-result={reader} data-tone={added === 0 ? "good" : "bad"}>
          The repository lists {added === 1 ? "1 new entry" : `${added} new entries`} after the rollback.
        </p>
      )}
    </div>
  )
}

const STEPS: StepperStep[] = [
  { id: "snapshot", label: "Copy the state", phase: "Begin", content: <p>The transaction deep-copies state object A into copy B before running any work.</p> },
  {
    id: "write",
    label: "Write inside the transaction",
    phase: "Work",
    content: (
      <p>
        The repository posts <code>ROLLBACK-1</code> into A, the object <code>ctx</code> points at.
      </p>
    ),
  },
  {
    id: "restore",
    label: "Throw, then point ctx at the copy",
    phase: "Rollback",
    content: (
      <p>
        The callback throws. Rollback does not undo the write in A; it points <code>ctx</code> at copy B from now on.{" "}
        <Cite hunk="h57-uow" line={33}>
          unitOfWork.js:33
        </Cite>
      </p>
    ),
  },
]

export function RollbackLab() {
  const [reader, setReader] = useState<Reader>("asks")
  return (
    <div className="pr57-lab" data-pr57-rollback={reader}>
      <div className="pr57-modes" role="group" aria-label="How the repository reaches the state">
        {(
          [
            ["asks", "Asks ctx on every call"],
            ["kept", "Kept the first object"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className="lt-button" data-variant={reader === id ? "solid" : undefined} aria-pressed={reader === id} data-pr57-reader={id} onClick={() => setReader(id)}>
            {label}
          </button>
        ))}
      </div>
      <InteractiveStepper key={reader} title={reader === "asks" ? "Rollback, as this PR's repositories read state" : "Rollback, with a repository that kept its state object"} steps={STEPS} stage={(index) => <Stage index={index} reader={reader} />} />
    </div>
  )
}
