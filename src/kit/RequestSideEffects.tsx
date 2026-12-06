import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { CornerDownRight, FileCode2 } from "lucide-react"
import { useState } from "react"
import type { BackendFailureExit, BackendSideEffectPath, KindStyle } from "../types/review"
import { useOptionalReview } from "./ReviewContext"
import { countOf, kindStyle, Tone } from "./Typography"
import "./RequestSideEffects.css"

/** The filter's groups of step kinds, named for any codebase: a server, a CLI or a plugin. */
const STEP_GROUPS = [
  { id: "guards", label: "Input & guards", kinds: /auth|input|guard|policy|valid/i },
  { id: "state", label: "State & storage", kinds: /db-|sqlite|storage|filesystem|lock|state|write/i },
  { id: "external", label: "External & output", kinds: /external|http|telemetry|publication|response|output/i },
] as const

const STEP_KINDS: Record<string, KindStyle> = {
  request: { label: "Request", tone: "unchanged" },
  "auth-check": { label: "Auth check", tone: "good" },
  "input-check": { label: "Input check", tone: "good" },
  "db-lock": { label: "DB lock", tone: "warn" },
  "db-write": { label: "DB write", tone: "info" },
  "external-http": { label: "External HTTP", tone: "bad" },
  telemetry: { label: "Telemetry", tone: "unchanged" },
  response: { label: "Response", tone: "good" },
}

function SideEffectPipeline({ path }: { path: BackendSideEffectPath }) {
  const review = useOptionalReview()
  const [filter, setFilter] = useState("all")

  const orderedSteps = [...path.steps].sort((a, b) => a.sequence - b.sequence)
  const exitsByStep = new Map<string, BackendFailureExit[]>()
  for (const exit of path.failureExits) {
    exitsByStep.set(exit.afterStepId, [...(exitsByStep.get(exit.afterStepId) ?? []), exit])
  }

  // A group no step of this path falls in would only filter to nothing, so it gets no chip.
  const groups = STEP_GROUPS.filter((group) => orderedSteps.some((step) => group.kinds.test(step.kind)))
  const active = STEP_GROUPS.find((group) => group.id === filter)
  const visibleSteps = orderedSteps.filter((step) => (filter === "exits" ? exitsByStep.has(step.id) : !active || active.kinds.test(step.kind)))

  return (
    <div className="rse-panel" data-side-effect-path={path.id}>
      <div className="rse-head">
        <div className="rse-entry">
          <span className="rse-entry-label">Entrypoint</span>
          <code className="rse-entrypoint">{path.entrypoint}</code>
        </div>
        <p className="lt-meta">
          <span>{countOf(orderedSteps.length, "ordered step")}</span>
          <span>{countOf(path.failureExits.length, "explicit failure exit")}</span>
        </p>
      </div>

      <div className="rse-controls">
        <SegmentedControl
          value={filter}
          onValueChange={(value) => value && setFilter(value)}
          aria-label="Filter pipeline steps"
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="all">All steps</SegmentedControlItem>
          {groups.map((group) => (
            <SegmentedControlItem key={group.id} value={group.id}>
              {group.label}
            </SegmentedControlItem>
          ))}
          <SegmentedControlItem value="exits">Failure exits ({path.failureExits.length})</SegmentedControlItem>
        </SegmentedControl>
      </div>

      {visibleSteps.length === 0 ? (
        <p className="rse-empty">No steps in this path match that filter.</p>
      ) : (
        <ol className="rse-pipeline">
          {visibleSteps.map((step) => {
            const meta = kindStyle(step.kind, STEP_KINDS, review?.review.kinds)
            const exits = exitsByStep.get(step.id) ?? []
            return (
              <li key={step.id} className="rse-row" data-has-exits={exits.length > 0 ? "" : undefined}>
                <div className="rse-step-col">
                  <div className="rse-spine" aria-hidden="true">
                    <span className="rse-seq lt-mono">{String(step.sequence).padStart(2, "0")}</span>
                    <span className="rse-line" />
                  </div>
                  <article className="rse-step" data-kind={step.kind} data-tone={meta.tone}>
                    <header className="rse-step-head">
                      <Tone tone={meta.tone}>{meta.label}</Tone>
                      <span className="rse-step-id lt-mono">{step.id}</span>
                    </header>
                    <p className="rse-step-summary">{step.summary}</p>
                    {step.anchors && step.anchors.length > 0 && review && (
                      <div className="rse-step-foot">
                        <button
                          type="button"
                          className="lt-link-button"
                          onClick={() =>
                            review.openEvidence({
                              kind: "anchors",
                              title: `Step ${step.sequence}: ${meta.label}`,
                              anchors: step.anchors ?? [],
                            })
                          }
                        >
                          <FileCode2 aria-hidden="true" />
                          Code ({step.anchors.length})
                        </button>
                      </div>
                    )}
                  </article>
                </div>

                {exits.length > 0 && (
                  <div className="rse-exits" aria-label={`Failure exits after step ${step.sequence}`}>
                    {exits.map((exit) => (
                      <aside key={exit.id} className="rse-exit">
                        <div className="rse-exit-head">
                          <CornerDownRight aria-hidden="true" />
                          <span className="rse-exit-tag">Early exit</span>
                        </div>
                        <p className="rse-exit-cond">{exit.condition}</p>
                        <p className="rse-exit-outcome">{exit.outcome}</p>
                        {exit.anchors && exit.anchors.length > 0 && review && (
                          <button
                            type="button"
                            className="lt-link-button"
                            onClick={() =>
                              review.openEvidence({
                                kind: "anchors",
                                title: exit.condition,
                                anchors: exit.anchors ?? [],
                              })
                            }
                          >
                            <FileCode2 aria-hidden="true" />
                            Code ({exit.anchors.length})
                          </button>
                        )}
                      </aside>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

export interface RequestSideEffectsProps {
  paths: BackendSideEffectPath[]
}

/** Interactive backend request-to-side-effects pipeline with explicit failure exits. */
export function RequestSideEffects({ paths }: RequestSideEffectsProps) {
  const [pathId, setPathId] = useState(paths[0]?.id ?? "")
  const active = paths.find((p) => p.id === pathId) ?? paths[0]
  if (!active) return null

  if (paths.length === 1) {
    return <SideEffectPipeline path={active} />
  }

  return (
    <div className="rse" data-request-side-effects="">
      <Tabs value={active.id} onValueChange={(value) => value && setPathId(value)}>
        <TabsList aria-label="Side-effect paths">
          {paths.map((item) => (
            <TabsTab key={item.id} value={item.id} data-path-tab={item.id}>
              {item.title}
            </TabsTab>
          ))}
        </TabsList>
        {paths.map((item) => (
          <TabsPanel key={item.id} value={item.id} className="rse-tab-panel">
            <SideEffectPipeline path={item} />
          </TabsPanel>
        ))}
      </Tabs>
    </div>
  )
}
