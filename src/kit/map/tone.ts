/** How a dependency matrix cell reads: a reference that points down the layers, one back up a runtime cycle, or a type-only import either way. */
export type CellTone = "forward" | "cycle" | "type" | "type-back"

/**
 * The tone of the cell at `row`, `col` for the reference `edge`. Red is for a runtime reference below the diagonal
 * that is one of a runtime cycle's own edges, never for position alone: a module listed after what it uses, such as
 * a foundation folded by hand, is no cycle.
 */
export function cellTone(edge: string, row: number, col: number, typeOnly: ReadonlySet<string>, cycleEdges: ReadonlySet<string>): CellTone {
  if (typeOnly.has(edge)) return row > col ? "type-back" : "type"
  return row > col && cycleEdges.has(edge) ? "cycle" : "forward"
}
