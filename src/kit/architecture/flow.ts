import type { ArchitectureGraph, PacketTraceFlow, TraceFlowStep } from "../../types/review"
import { PICTURES, type Picture } from "./graph.ts"

/*
  A packet's trace flow against its system map: which picture of the change
  holds the whole walk, and which edge each step arrives along. The map opens
  a flow in that picture and `lighttable verify` fails a flow no picture
  holds, so both read it from here.
*/

type Graph = Pick<ArchitectureGraph, "nodes" | "edges">

/** The edge from one node to another in `picture`. A change that replaces a dependency draws one before and another after. */
function edgeIn(graph: Graph, picture: Picture, from: string, to: string): string | undefined {
  return graph.edges.find((edge) => edge.source === from && edge.target === to && PICTURES[picture].has(edge.status))?.id
}

/** The pictures that hold every node the flow visits and an edge for every step that names where it comes from, After first. */
export function flowPictures(graph: Graph, flow: PacketTraceFlow): Picture[] {
  return (["after", "before"] as const).filter((picture) => {
    const shown = new Set(graph.nodes.filter((node) => PICTURES[picture].has(node.status)).map((node) => node.id))
    return flow.steps.every(({ nodeId, fromNodeId }) => shown.has(nodeId) && (fromNodeId === undefined || (shown.has(fromNodeId) && edgeIn(graph, picture, fromNodeId, nodeId) !== undefined)))
  })
}

/** A flow ready to walk, with the pictures that hold it whole. */
interface PacketWalk extends Omit<PacketTraceFlow, "steps"> {
  /** Each step with the edges it arrives along: the one in each of the walk's pictures, so Before lights the old, After the new, and Compare both. */
  steps: (TraceFlowStep & { edges: string[] })[]
  pictures: Picture[]
}

export function walkOf(graph: Graph, flow: PacketTraceFlow): PacketWalk {
  const pictures = flowPictures(graph, flow)
  const steps = flow.steps.map((step, i) => {
    const from = step.fromNodeId ?? flow.steps[i - 1]?.nodeId
    return { ...step, edges: from === undefined ? [] : [...new Set(pictures.flatMap((picture) => edgeIn(graph, picture, from, step.nodeId) ?? []))] }
  })
  return { ...flow, steps, pictures }
}
