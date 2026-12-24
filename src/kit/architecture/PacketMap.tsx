import { Route } from "lucide-react"
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { ArchitectureGraph } from "../../types/review"
import { ArchitectureMap, type ArchitectureMapProps } from "../ArchitectureMap"
import { MapText } from "./NodeFacts"
import { walkOf } from "./flow"
import { FlowBar, FlowPanel, type FlowPosition } from "./FlowPlayer"

/*
  A packet's system map with its trace flows: their names over the map, and
  the running one's steps beside it on the Architecture page, or above it
  in a walkthrough block and on a narrow screen, where a panel beside the
  map would shrink its names past reading. Each map keeps its own flow.
*/

/** The stage width at which PanZoomCanvas.css sets an inspector beside its canvas rather than under it. */
const BESIDE = 820

function useBeside(ref: RefObject<HTMLElement | null>): boolean {
  const [beside, setBeside] = useState(false)
  // Measured before the first paint, so a flow open from the start never jumps from above the map to beside it.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setBeside(el.clientWidth > BESIDE)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return beside
}

interface PacketMapProps extends Pick<ArchitectureMapProps, "selectedId" | "onSelect" | "inline" | "focus" | "height"> {
  graph: ArchitectureGraph
  /** The flow to open at its first step. */
  openFlow?: string
}

export function PacketMap({ graph, openFlow, selectedId, onSelect, ...map }: PacketMapProps) {
  const scope = useRef<HTMLDivElement>(null)
  const beside = useBeside(scope) && !map.inline
  const [position, setPosition] = useState<FlowPosition | undefined>(openFlow === undefined ? undefined : { id: openFlow, step: 0, auto: true })
  const [ownSelection, setOwnSelection] = useState<string>()
  const select = onSelect ?? setOwnSelection
  const walks = useMemo(() => (graph.flows ?? []).map((flow) => walkOf(graph, flow)), [graph])
  const walk = walks.find((item) => item.id === position?.id)
  const step = position?.step ?? 0
  const trace = useMemo(() => walk && { id: walk.id, steps: walk.steps.slice(0, step + 1), pictures: walk.pictures }, [walk, step])
  const move = (next: FlowPosition | undefined) => {
    // An open inspector stands where the flow's steps go, and can name a node the flow's picture does not hold.
    if (next && next.id !== position?.id) select(undefined)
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
      {player && !beside && <FlowBar {...player} />}
      <ArchitectureMap graph={graph} selectedId={onSelect ? selectedId : ownSelection} onSelect={select} trace={trace} panel={player && beside && <FlowPanel {...player} />} {...map} />
    </div>
  )
}
