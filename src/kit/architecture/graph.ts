/*
  Structure the system map computes from its own nodes and edges, never from
  what an author writes about them: which references another path already
  implies, which modules depend on each other in a loop, the longest chain of
  dependencies, which shared modules fold into the Foundation Bar, and each
  module's mass. An edge reads "source depends on target".
*/

export interface GraphEdge {
  id: string
  source: string
  target: string
}

type ChangeStatus = "unchanged" | "modified" | "added" | "removed"

interface StatusEdge extends GraphEdge {
  status: ChangeStatus
}

/** Strongly connected components (Tarjan), each in input order, listed so a component comes after every component it reaches. */
function components(ids: readonly string[], edges: readonly GraphEdge[]): string[][] {
  const out = new Map(ids.map((id) => [id, [] as string[]]))
  for (const edge of edges) if (out.has(edge.target)) out.get(edge.source)?.push(edge.target)
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const found: string[][] = []
  const order = new Map(ids.map((id, i) => [id, i]))
  const visit = (id: string) => {
    index.set(id, index.size)
    low.set(id, index.get(id)!)
    stack.push(id)
    onStack.add(id)
    for (const next of out.get(id)!) {
      if (!index.has(next)) {
        visit(next)
        low.set(id, Math.min(low.get(id)!, low.get(next)!))
      } else if (onStack.has(next)) {
        low.set(id, Math.min(low.get(id)!, index.get(next)!))
      }
    }
    if (low.get(id) !== index.get(id)) return
    const component: string[] = []
    let member: string
    do {
      member = stack.pop()!
      onStack.delete(member)
      component.push(member)
    } while (member !== id)
    found.push(component.sort((a, b) => order.get(a)! - order.get(b)!))
  }
  for (const id of ids) if (!index.has(id)) visit(id)
  return found
}

interface Condensed {
  /** Components, each listed after every component it reaches. */
  groups: string[][]
  groupOf: Map<string, number>
  /** Each component's successor components, never itself. */
  next: Set<number>[]
}

export function condense(ids: readonly string[], edges: readonly GraphEdge[]): Condensed {
  const groups = components(ids, edges)
  const groupOf = new Map<string, number>()
  groups.forEach((group, i) => group.forEach((id) => groupOf.set(id, i)))
  const next = groups.map(() => new Set<number>())
  for (const edge of edges) {
    const from = groupOf.get(edge.source)
    const to = groupOf.get(edge.target)
    if (from !== undefined && to !== undefined && from !== to) next[from]!.add(to)
  }
  return { groups, groupOf, next }
}

/** The path that implies an edge: its nodes, source first, and the exact edges between them. */
export interface Witness {
  nodes: string[]
  edges: string[]
}

/** The shortest path from `from` to `to` over `edges`, with the exact edge taken at each hop. */
function shortestPath(from: string, to: string, edges: readonly GraphEdge[]): Witness | undefined {
  const out = new Map<string, GraphEdge[]>()
  for (const edge of edges) out.set(edge.source, [...(out.get(edge.source) ?? []), edge])
  const previous = new Map<string, GraphEdge | null>([[from, null]])
  const queue = [from]
  for (let head = 0; head < queue.length; head++) {
    for (const edge of out.get(queue[head]!) ?? []) {
      if (previous.has(edge.target)) continue
      previous.set(edge.target, edge)
      if (edge.target !== to) {
        queue.push(edge.target)
        continue
      }
      const witness: Witness = { nodes: [to], edges: [] }
      for (let step = previous.get(to); step; step = previous.get(step.source)) {
        witness.nodes.unshift(step.source)
        witness.edges.unshift(step.id)
      }
      return witness
    }
  }
  return undefined
}

/**
 * The edges another path of two or more hops already implies, each with the
 * shortest such path. Only an edge between two different components can be
 * implied, and only by a path through a third component: an edge inside a
 * dependency cycle, or one parallel to it, always stays. A path runs only over
 * the edges that stay, so two hidden edges never explain each other.
 *
 * With `typeOnly`, an edge in it can be implied by any path, but any other
 * edge only by a path of runtime edges: a type import reaches a module no code
 * reaches at runtime, so it never stands in for a runtime dependency.
 */
export function transitiveReduction(ids: readonly string[], edges: readonly GraphEdge[], typeOnly?: ReadonlySet<string>): Map<string, Witness> {
  if (!typeOnly?.size) return reduce(ids, edges)
  const viaRuntime = reduce(
    ids,
    edges.filter((edge) => !typeOnly.has(edge.id)),
  )
  const typesImplied = [...reduce(ids, edges).keys()].filter((id) => typeOnly.has(id))
  // The edges that stay reach all they did: a runtime edge hidden here is implied by runtime edges that stay, and a type import by a path the full reduction keeps, whose hidden runtime edges these runtime paths replace.
  const hidden = new Set([...viaRuntime.keys(), ...typesImplied])
  const kept = edges.filter((edge) => !hidden.has(edge.id))
  const implied = new Map(viaRuntime)
  for (const id of typesImplied) {
    const edge = edges.find((item) => item.id === id)!
    implied.set(id, shortestPath(edge.source, edge.target, kept)!)
  }
  return new Map(edges.flatMap((edge) => (implied.has(edge.id) ? [[edge.id, implied.get(edge.id)!] as const] : [])))
}

function reduce(ids: readonly string[], edges: readonly GraphEdge[]): Map<string, Witness> {
  const known = new Set(ids)
  const inside = edges.filter((edge) => known.has(edge.source) && known.has(edge.target))
  const { groups, groupOf, next } = condense(ids, inside)
  // Components come after everything they reach, so each one's reach is ready when it is computed.
  const reach: Set<number>[] = []
  groups.forEach((_, group) => {
    const set = new Set<number>()
    for (const to of next[group]!) {
      set.add(to)
      for (const far of reach[to]!) set.add(far)
    }
    reach[group] = set
  })
  const hidden = new Set(
    inside
      .filter((edge) => {
        const from = groupOf.get(edge.source)!
        const to = groupOf.get(edge.target)!
        return from !== to && [...next[from]!].some((via) => via !== to && reach[via]!.has(to))
      })
      .map((edge) => edge.id),
  )
  // The kept edges reach everything the hidden ones did: within a component every edge stays, and between components the reduction keeps reachability.
  const kept = inside.filter((edge) => !hidden.has(edge.id))
  const implied = new Map<string, Witness>()
  for (const edge of inside) if (hidden.has(edge.id)) implied.set(edge.id, shortestPath(edge.source, edge.target, kept)!)
  return implied
}

/** Which statuses each picture of the system holds: the head (after) and the base (before). */
export const PICTURES = {
  after: new Set<ChangeStatus>(["unchanged", "modified", "added"]),
  before: new Set<ChangeStatus>(["unchanged", "modified", "removed"]),
}
export type Picture = keyof typeof PICTURES

/**
 * The files and lines a card may state in one view. A modified module's are counted at head, so Before, which draws
 * the base, leaves them out; an unchanged module has the same at both ends, and a removed one's are the base's own.
 */
export function countsIn<T extends { status: ChangeStatus; fileCount?: number; loc?: number }>(view: "diff" | Picture, { status, fileCount, loc }: T): { fileCount?: number; loc?: number } {
  return view === "before" && status === "modified" ? {} : { fileCount, loc }
}

/**
 * The edges the map hides as implied among the nodes it shows, with the path
 * that implies each. A picture holds the nodes and edges whose status it has,
 * and After and Before each reduce their own. Before -> After keeps every
 * changed edge, since the change is the point, and hides an unchanged one
 * only when every picture holding both its ends implies it.
 */
export function impliedEdges(mode: "diff" | "after" | "before", nodes: readonly { id: string; status: ChangeStatus }[], edges: readonly StatusEdge[], typeOnly?: ReadonlySet<string>): Map<string, Witness> {
  const pictures = (["after", "before"] as const).map((picture) => {
    const ids = nodes.filter((node) => PICTURES[picture].has(node.status)).map((node) => node.id)
    return { picture, ids: new Set(ids), implied: transitiveReduction(ids, edges.filter((edge) => PICTURES[picture].has(edge.status)), typeOnly) }
  })
  if (mode !== "diff") return pictures.find(({ picture }) => picture === mode)!.implied
  const implied = new Map<string, Witness>()
  for (const edge of edges) {
    if (edge.status !== "unchanged") continue
    const holding = pictures.filter(({ ids }) => ids.has(edge.source) && ids.has(edge.target))
    if (holding.length && holding.every(({ implied }) => implied.has(edge.id))) implied.set(edge.id, holding[0]!.implied.get(edge.id)!)
  }
  return implied
}

export interface Structure {
  /** Modules that depend on each other in a loop: a component of two or more, or one module that depends on itself. */
  cycles: string[][]
  /** The longest chain of dependencies, one step per component, so a cycle counts once. */
  chain: string[][]
}

export function structureOf(ids: readonly string[], edges: readonly GraphEdge[]): Structure {
  const known = new Set(ids)
  const inside = edges.filter((edge) => known.has(edge.source) && known.has(edge.target))
  const { groups, next } = condense(ids, inside)
  // Ties go to the component whose first module comes first in `ids`, so the answer never depends on edge order.
  const order = new Map(ids.map((id, i) => [id, i]))
  const rank = groups.map((group) => order.get(group[0]!)!)
  const length: number[] = []
  const after: (number | undefined)[] = []
  const longer = (a: number, b: number | undefined) => b === undefined || length[a]! > length[b]! || (length[a] === length[b] && rank[a]! < rank[b]!)
  groups.forEach((_, group) => {
    let best: number | undefined
    for (const to of next[group]!) if (longer(to, best)) best = to
    length[group] = 1 + (best === undefined ? 0 : length[best]!)
    after[group] = best
  })
  let start: number | undefined
  groups.forEach((_, group) => {
    if (longer(group, start)) start = group
  })
  const chain: string[][] = []
  for (let group = start; group !== undefined; group = after[group]) chain.push(groups[group]!)
  const selfLoops = new Set(inside.filter((edge) => edge.source === edge.target).map((edge) => edge.source))
  const cycles = groups.filter((group) => group.length > 1 || selfLoops.has(group[0]!)).sort((a, b) => order.get(a[0]!)! - order.get(b[0]!)!)
  return { cycles, chain }
}

/** A share of the map: past it, a module's lines come from across the drawing, not from a corner of it. */
export const FOUNDATION_SHARE = 1 / 3
/** Two lines into one box never tangle; a third is where a fan-in starts to cross. */
export const FOUNDATION_CALLERS = 3

/**
 * The shared modules the map folds into its Foundation Bar. A node with
 * `foundation: true` folds and one with `false` stays. Any other node at head
 * folds when at least three modules, and at least a third of the other
 * modules at head, depend on it there, and it depends, at base or at head,
 * only on folded nodes, so the bar never hides a line it cannot draw.
 */
export function foundationIds(nodes: readonly { id: string; status: ChangeStatus; foundation?: boolean }[], edges: readonly StatusEdge[]): Set<string> {
  const head = nodes.filter((node) => PICTURES.after.has(node.status))
  const atHead = new Set(head.map((node) => node.id))
  const known = new Set(nodes.map((node) => node.id))
  const callers = new Map<string, Set<string>>()
  const targets = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (edge.source === edge.target || !known.has(edge.source) || !known.has(edge.target)) continue
    targets.set(edge.source, (targets.get(edge.source) ?? new Set()).add(edge.target))
    if (PICTURES.after.has(edge.status) && atHead.has(edge.source) && atHead.has(edge.target)) callers.set(edge.target, (callers.get(edge.target) ?? new Set()).add(edge.source))
  }
  const needed = Math.max(FOUNDATION_CALLERS, Math.ceil((head.length - 1) * FOUNDATION_SHARE))
  const folded = new Set(nodes.filter((node) => node.foundation === true).map((node) => node.id))
  const candidates = head.filter((node) => node.foundation === undefined && (callers.get(node.id)?.size ?? 0) >= needed)
  // Folding a module can let the modules that depend only on it fold too, so repeat until nothing changes.
  for (let changed = true; changed; ) {
    changed = false
    for (const node of candidates) {
      if (folded.has(node.id) || ![...(targets.get(node.id) ?? [])].every((id) => folded.has(id))) continue
      folded.add(node.id)
      changed = true
    }
  }
  return folded
}

/** A node with its direct callers and callees, and the edges between them and it: what a hover on the node keeps lit. */
export function neighborhood(id: string, edges: readonly GraphEdge[]): { nodes: Set<string>; edges: Set<string> } {
  const touching = edges.filter((edge) => edge.source === id || edge.target === id)
  return { nodes: new Set([id, ...touching.flatMap((edge) => [edge.source, edge.target])]), edges: new Set(touching.map((edge) => edge.id)) }
}

/** A module's size: its lines of code, or the lines a change adds to and takes from it. */
type Metric = "loc" | "churn"

/** Each module's size and its share of the largest on the map, for the modules that have one. */
export function massOf(nodes: readonly { id: string; loc?: number; additions?: number; deletions?: number }[], metric: Metric): Map<string, { value: number; share: number }> {
  const values = nodes.map((node) => [node.id, metric === "loc" ? (node.loc ?? 0) : (node.additions ?? 0) + (node.deletions ?? 0)] as const).filter(([, value]) => value > 0)
  const largest = Math.max(0, ...values.map(([, value]) => value))
  return new Map(values.map(([id, value]) => [id, { value, share: value / largest }]))
}
