import type { AnnotatedFlow } from "../../types/map"
import type { ArchitectureEdge, ArchitectureGraph, PacketTraceFlow } from "../../types/review"
import { PICTURES, type Picture } from "./graph.ts"

/*
  A packet's trace flow against its system map: which picture of the change
  holds the whole walk, and which edge each step arrives along. The map opens
  a flow in that picture and `lighttable verify` fails a flow no picture
  holds, so both read it from here.
*/

type Graph = Pick<ArchitectureGraph, "nodes" | "edges">

/** The edges from one node to another that `picture` holds, or every one without a picture. A change can draw two between the same ends, one removed and one added. */
function edgesBetween(graph: Graph, from: string, to: string, picture?: Picture): ArchitectureEdge[] {
  return graph.edges.filter((edge) => edge.source === from && edge.target === to && (!picture || PICTURES[picture].has(edge.status)))
}

/** The pictures that hold every node the flow visits and an edge for every step that names where it comes from, After first. */
export function flowPictures(graph: Graph, flow: PacketTraceFlow): Picture[] {
  return (["after", "before"] as const).filter((picture) => {
    const shown = new Set(graph.nodes.filter((node) => PICTURES[picture].has(node.status)).map((node) => node.id))
    return flow.steps.every(({ nodeId, fromNodeId }) => shown.has(nodeId) && (fromNodeId === undefined || (shown.has(fromNodeId) && edgesBetween(graph, fromNodeId, nodeId, picture).length > 0)))
  })
}

/** A flow ready to walk: the edge each step arrives along in the flow's own picture, and the pictures that hold it whole. */
export interface PacketWalk extends AnnotatedFlow {
  pictures: Picture[]
}

export function walkOf(graph: Graph, flow: PacketTraceFlow): PacketWalk {
  const pictures = flowPictures(graph, flow)
  const steps = flow.steps.map(({ nodeId, fromNodeId, label, data }, i) => {
    const from = fromNodeId ?? flow.steps[i - 1]?.nodeId
    return { nodeId, edge: from === undefined ? undefined : edgesBetween(graph, from, nodeId, pictures[0])[0]?.id, label, data }
  })
  return { id: flow.id, title: flow.title, summary: flow.summary, steps, pictures }
}
