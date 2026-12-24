import { Route } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import type { ArchitectureGraph } from "../../types/review"
import { ArchitectureMap, type ArchitectureMapProps } from "../ArchitectureMap"
import { MapText } from "./NodeFacts"
import { walkOf } from "./flow"
import { FlowBar, type FlowPosition } from "./FlowPlayer"

/*
  A packet's system map with its trace flows: their names over the map, and
  the running one's steps and controls under them. They never stand beside
  it: a review's column is too narrow for both, so a panel would shrink the
  map's names past reading, or cut a card off. A walkthrough block and the
  Architecture page both draw it, and each map keeps its own flow.
*/

interface PacketMapProps extends Pick<ArchitectureMapProps, "selectedId" | "onSelect" | "inline" | "focus" | "height"> {
  graph: ArchitectureGraph
  /** The flow to open at its first step. */
  openFlow?: string
}

export function PacketMap({ graph, openFlow, selectedId, onSelect, ...map }: PacketMapProps) {
  const scope = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<FlowPosition | undefined>(openFlow === undefined ? undefined : { id: openFlow, step: 0, auto: true })
  const [ownSelection, setOwnSelection] = useState<string>()
  const select = onSelect ?? setOwnSelection
  const walks = useMemo(() => (graph.flows ?? []).map((flow) => walkOf(graph, flow)), [graph])
  const walk = walks.find((item) => item.id === position?.id)
  const step = position?.step ?? 0
  const trace = useMemo(() => walk && { id: walk.id, steps: walk.steps.slice(0, step + 1), pictures: walk.pictures }, [walk, step])
  const move = (next: FlowPosition | undefined) => {
    // A flow draws the map in a picture of its own, so what is selected can be missing from the view on the other side of its start or its end.
    if (next?.id !== position?.id) select(undefined)
    setPosition(next)
  }
  const player = walk && { flows: walks, label: (id: string) => graph.nodes.find((node) => node.id === id)?.label ?? id, value: position, onChange: move, scope }

  return (
    <div ref={scope} className="pm" data-flow-scope="">
      {walks.length > 0 && (
        <div className="pm-flows" data-trace-flows="">
          <div className="pm-picks" role="group" aria-label="Flows">
            <span className="pm-label" aria-hidden="true">
              Flows
            </span>
            {walks.map((item) => (
              <button key={item.id} type="button" className="am-toggle pm-pick" data-flow={item.id} aria-pressed={item === walk} onClick={() => move(item === walk ? undefined : { id: item.id, step: 0 })}>
                <Route aria-hidden="true" />
                {item.title}
              </button>
            ))}
          </div>
          {walk?.summary && (
            <p className="pm-summary" data-flow-summary="">
              <MapText text={walk.summary} />
            </p>
          )}
        </div>
      )}
      {player && <FlowBar {...player} />}
      <ArchitectureMap graph={graph} selectedId={onSelect ? selectedId : ownSelection} onSelect={select} trace={trace} {...map} />
    </div>
  )
}
