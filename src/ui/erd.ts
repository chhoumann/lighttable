import type { Change } from "./atlas"
import { textWidth, wrapText } from "./measure.ts"

/*
  What a schema diagram shows in each view, and where. Tables stand in
  columns by foreign-key depth, a table right of the ones it references, or
  on both sides of them where that is shorter. The room between two columns
  is a channel: a label stands beside the table whose foreign key it is, and
  lines turn only in the lanes between the labels, so none runs under
  another one's words. Lines to one column of one table join on the way
  there. A line that has to get past a column takes a gap between its
  tables. Places come from the Combined view, which has the most to show, so
  switching views moves nothing.
*/

export type View = "before" | "after" | "combined"

/** Whether something is there in a view. */
export const isIn = (view: View, change: Change | undefined) => !(view === "before" ? change === "added" : view === "after" && change === "removed")

/** A value in a view, and in the combined one what it was when that differs. */
export function valueIn<T>(view: View, now: T, was: T | undefined): { value: T; from?: T } {
  if (was === undefined || was === now || view === "after") return { value: now }
  return view === "before" ? { value: was } : { value: now, from: was }
}

interface Column {
  name: string
  type: string
  isKey?: boolean
  change?: Change
  before?: { type?: string }
}

interface Table {
  name: string
  columns: Column[]
  rules: { name: string; change?: Change }[]
  change?: Change
}

export interface Relation {
  from: Spot
  to: Spot
  cardinality: string
  onDelete?: string
  /** Set to false for a link that only the code keeps. */
  enforced?: boolean
  before?: { cardinality?: string; onDelete?: string }
  change?: Change
}

/** A table and some of its columns, written as SQL does: orders(id). A name alone is the whole table. */
export interface Spot {
  table: string
  columns: string[]
}

export function spotOf(text: string): Spot {
  const [, table, columns] = /^([^()]+?)\s*(?:\(([^()]+)\))?$/.exec(text.trim()) ?? []
  return { table: table ?? "", columns: columns?.split(",").map((name) => name.trim()).filter(Boolean) ?? [] }
}

/**
 * Settles how each part changed. A foreign key comes and goes with its ends, one whose rule moved changes the column it is
 * on, and a table with a changed part is an altered table, whether or not the document says so.
 */
export function settle<T extends Table, R extends Relation>(given: T[], links: R[]): { tables: T[]; relations: R[] } {
  const moved = <P extends { change?: Change; before?: object }>(part: P): P => ({ ...part, change: part.change ?? (part.before ? "modified" : undefined) })
  const plain = given.map((table) => ({ ...table, columns: table.columns.map(moved) }))
  const relations = links.map((link) => {
    const ends = [link.from, link.to].flatMap((end) => {
      const table = plain.find((item) => item.name === end.table)!
      return [table.change, ...table.columns.filter((column) => end.columns.includes(column.name)).map((column) => column.change)]
    })
    return { ...link, change: ends.find((change) => change === "added" || change === "removed") ?? moved(link).change }
  })
  const tables = plain.map((table) => {
    // Every part of a new table is new, so nothing in it changed.
    const own = relations.filter((relation) => relation.change && relation.from.table === table.name && table.change !== "added" && table.change !== "removed")
    const columns = table.columns.map((column) => (own.some(({ from }) => from.columns.includes(column.name)) ? { ...column, change: column.change ?? "modified" as const } : column))
    return { ...table, columns, change: table.change ?? ([...columns, ...table.rules].some((part) => part.change) ? "modified" as const : undefined) }
  })
  return { tables, relations }
}

/** What the label of a relation says: how many rows meet how many, and what a delete does. `from` is what it said before. */
export function labelOf(view: View, { cardinality, onDelete, enforced, before }: Relation): { value: string; from?: string }[] {
  const { value, from } = enforced === false ? { value: "not enforced" } : valueIn(view, onDelete ?? "", before?.onDelete)
  // A rule that is gone is still what changed.
  const rule = from === undefined ? { value } : { value: value || "none", from: from || "none" }
  return [valueIn(view, cardinality, before?.cardinality), ...(rule.value ? [rule] : [])]
}

/**
 * What one of several migrations touches: the columns and rules of each table it reaches. A table named without columns stands
 * for those that no other migration names, so the one that made a table does not claim what a later one added to it.
 */
export function touchedBy(steps: Spot[][], at: number, tables: Table[]): Map<string, Set<string>> {
  const touched = new Map<string, Set<string>>()
  for (const { table: name, columns } of steps[at]!) {
    const table = tables.find((item) => item.name === name)!
    const others = new Set(steps.flatMap((step, i) => (i === at ? [] : step)).filter((spot) => spot.table === name).flatMap((spot) => spot.columns))
    const reached = columns.length ? columns : [...table.columns, ...table.rules].map((part) => part.name).filter((part) => !others.has(part))
    touched.set(name, new Set([...(touched.get(name) ?? []), ...reached]))
  }
  return touched
}

/** The arrow of a label is drawn, not typed. */
const ARROW = 20
export const LABEL = { height: 20, size: 12, pad: 7 }
const sayOf = (parts: ReturnType<typeof labelOf>) => parts.map(({ value, from }) => (from === undefined ? value : `${from} \u2192 ${value}`)).join(", ")
export const labelWidth = (parts: ReturnType<typeof labelOf>) => Math.ceil(textWidth(parts.map(({ value, from }) => `${from ?? ""}${value}`).join(", "), LABEL.size)) + parts.filter(({ from }) => from !== undefined).length * ARROW + 2 * LABEL.pad

interface Row {
  name: string
  kind: "column" | "rule"
  type?: { value: string; from?: string }
  key?: string
  change?: Change
  /** Where the type has lines of its own, since both do not fit on one: how many characters each holds. */
  wraps?: number
  /** Relations whose labels stand in the row, where there is no room beside the box, and the lines each takes. */
  ties: { at: number; lines: number }[]
  height: number
}

/** Boxes in one column, each this wide. Where lines have no room beside them, a label says which table it is about. */
export interface Stack {
  width: number
  isLined: boolean
}

export interface Card {
  rows: Row[]
  /** The columns it only counts. */
  more: string[]
  /** The room for its key marks. */
  keys: number
  /** The height of its name. */
  head: number
  height: number
}

/** A letter of the code font is 7.2 pixels wide in a row and 7.8 in a name. Some builds of Chrome round that to a whole one. */
const LETTER = { row: 7.5, name: 8 }
const HEAD = 40
const ROW = 22
export const SUB = 18
const FOOT = 7
/** What a row holds beside its words and its keys: its sign and the air between. */
const FRAME = 50
/** The same for a row whose parts stand one below the other. */
const EDGE = 44
/** How far a label in a row may run into the air at its end, as in the stylesheet. */
const SPILL = 8
/** Beside less than this, a box in a stack has no room for a name and its type, and gets it from the lines. */
const LEAST = 220
/** Past this many columns the ones that did not change are only counted. Eight already take a quarter of a laptop's window. */
const FOLD_OVER = 8

const typeText = ({ value, from }: { value: string; from?: string }) => (from === undefined ? value : `${value} (from ${from})`)
const rowWidth = (row: Pick<Row, "name" | "type">, keys: number) => FRAME + keys + (row.name.length + (row.type ? typeText(row.type).length : 0)) * LETTER.row

/**
 * What the box of a table lists. A column that did not change, joins nothing and is in no migration may only be counted, and
 * that is up to the table and never to the view. In a stack, labels stand in the rows.
 */
export function cardOf(table: Table, view: View, relations: Relation[], named: ReadonlySet<string>, stack?: Stack): Card {
  const width = stack?.width
  // In a new or a dropped table every part is, and marking each would say nothing.
  const isWhole = table.change === "added" || table.change === "removed"
  const joined = new Set(relations.flatMap(({ from, to }) => [from, to]).filter((end) => end.table === table.name).flatMap((end) => end.columns))
  const keeps = (column: Column) => column.isKey || joined.has(column.name) || named.has(column.name) || (!isWhole && column.change !== undefined)
  const spare = table.columns.filter((column) => !keeps(column)).map((column) => column.name)
  const folds = spare.length > 1 && (width !== undefined || (!isWhole && table.columns.length > FOLD_OVER))
  const marked = (change: Change | undefined) => (view === "combined" && !isWhole ? change : undefined)
  const foreign = relations.flatMap((relation, at) => (isIn(view, relation.change) && relation.from.table === table.name ? [{ relation, at }] : []))
  const keys = table.columns.some((column) => column.isKey && foreign.some(({ relation: { from, enforced } }) => enforced !== false && from.columns.includes(column.name))) ? 36 : 18
  const plain = table.columns.filter((column) => isIn(view, column.change) && (!folds || keeps(column))).map((column): Omit<Row, "height"> => {
    const isForeign = foreign.some(({ relation: { from, enforced } }) => enforced !== false && from.columns.includes(column.name))
    const ties = stack ? foreign.filter(({ relation }) => relation.from.columns.at(-1) === column.name).map(({ relation, at }) => ({ at, lines: wrapText(`${stack.isLined ? "" : `\u2192 ${relation.to.table}, `}${sayOf(labelOf(view, relation))}`, stack.width - EDGE - keys + SPILL, LABEL.size).length })) : []
    return { name: column.name, kind: "column", type: valueIn(view, column.type, column.before?.type), key: [column.isKey && "PK", isForeign && "FK"].filter(Boolean).join(" "), change: marked(column.change), ties }
  })
  // An index or a trigger is worth a line where it is what changed.
  const rules = view === "combined" && !isWhole ? table.rules.filter((rule) => rule.change).map((rule): Omit<Row, "height"> => ({ name: rule.name, kind: "rule", type: { value: "rule" }, change: rule.change, ties: [] })) : []
  const all = [...plain, ...rules].map((row): Row => {
    const said = row.ties.reduce((sum, { lines }) => sum + lines, 0) * SUB
    if (width === undefined || rowWidth(row, keys) <= width) return { ...row, height: ROW + said }
    const wraps = Math.max(1, Math.floor((width - EDGE - keys) / LETTER.row))
    const lines = (text: string) => Math.ceil(text.length / wraps)
    const type = typeText(row.type!).length <= wraps ? 1 : lines(row.type!.value) + (row.type!.from === undefined ? 0 : lines(`(from ${row.type!.from})`))
    return { ...row, wraps, height: ROW + (lines(row.name) - 1 + type) * SUB + said }
  })
  const head = HEAD + (width === undefined ? 0 : (Math.ceil(table.name.length / Math.max(1, Math.floor((width - EDGE) / LETTER.name))) - 1) * SUB)
  return { rows: all, more: folds ? spare : [], keys, head, height: head + all.reduce((sum, row) => sum + row.height, 0) + (folds ? ROW : 0) + FOOT }
}

/** How wide a table's box has to be for each of its lines to be whole. */
const cardWidth = (table: Table, { rows, keys }: Card) => Math.ceil(Math.max(EDGE + table.name.length * LETTER.name, ...rows.map((row) => rowWidth(row, keys))))

/** The middle of the line a foreign key leaves a box on, or comes in on. */
function portOf(card: Card, end: Spot): number {
  let y = card.head
  for (const row of card.rows) {
    if (row.kind === "column" && row.name === end.columns.at(-1)) return y + ROW / 2
    y += row.height
  }
  return card.head / 2
}

/** With a box's name and foot it is a whole number of rows, so the rows of all tables are on one grid. */
const STACK = 41
const LANE = 12
/** What the sign of "many" or "one" takes at the end of a line. */
const SIDE = 18
/** Between a label and the first lane. */
const AIR = 10
/** Closer than this, two lines read as one. */
const NEAR = 5
/** How far a line past a column stays from its tables. */
const CLEAR = 12

/** One relation to lay out: its two boxes, where on them it starts and ends, and the width of its label. */
interface Tie {
  from: string
  to: string
  start: number
  end: number
  label: number
  /** Lines of another kind keep a lane of their own, so none covers another's color. */
  kind?: string
}

interface Box { x: number; y: number; w: number; h: number }

/** Where one relation runs. It leaves and comes in on a side, turns in a lane, and past a column takes a second one. */
interface Route {
  start: "left" | "right"
  end: "left" | "right"
  lane: number
  past?: { y: number; lane: number }
  /** The middle of its label, along the line. */
  label: number
}

export interface Plan {
  width: number
  height: number
  boxes: Map<string, Box>
  routes: Route[]
}

/** Each table one column right of the furthest it references. What closes a ring is drawn back to the left. */
function depthsOf(ids: string[], ties: Tie[]): string[][] {
  const depth = new Map<string, number>()
  const open = new Set<string>()
  const depthOf = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!
    if (open.has(id)) return 0
    open.add(id)
    const value = Math.max(-1, ...ties.filter((tie) => tie.from === id && tie.to !== id).map((tie) => depthOf(tie.to))) + 1
    open.delete(id)
    depth.set(id, value)
    return value
  }
  ids.forEach(depthOf)
  const at = new Map<string, number>()
  return Array.from({ length: Math.max(0, ...depth.values()) + 1 }, (_, k) => {
    // Beside what they reference, and otherwise as the document has them.
    const near = (id: string) => {
      const known = ties.filter((tie) => tie.from === id && at.has(tie.to)).map((tie) => at.get(tie.to)!)
      return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0
    }
    const column = ids.filter((id) => depth.get(id) === k)
    const order = new Map(column.map((id) => [id, near(id)]))
    column.sort((a, b) => order.get(a)! - order.get(b)!)
    column.forEach((id, i) => at.set(id, i))
    return column
  })
}

/** Every way worth trying to stand the tables in columns. A table that nothing joins goes where there is most room. */
function columnsOf(cards: { id: string; h: number }[], ties: Tie[]): string[][][] {
  const linked = cards.map(({ id }) => id).filter((id) => ties.some((tie) => tie.from === id || tie.to === id))
  const loose = cards.filter(({ id }) => !linked.includes(id))
  const high = new Map(cards.map(({ id, h }) => [id, h + STACK]))
  const depths = linked.length ? depthsOf(linked, ties) : []
  const ways = depths.map((_, i) => {
    const count = depths.length - i
    return Array.from({ length: count }, (_, k) => depths.slice(Math.floor((k * depths.length) / count), Math.floor(((k + 1) * depths.length) / count)).flat())
  })
  // Tables that only lean on the first column can stand on its other side.
  const free = (depths[1] ?? []).filter((id) => !ties.some((tie) => tie.to === id) && ties.every((tie) => tie.from !== id || depths[0]!.includes(tie.to)))
  for (let k = 1; k <= free.length; k++) {
    const left = free.slice(0, k)
    ways.push([left, ...depths.map((column) => column.filter((id) => !left.includes(id)))].filter((column) => column.length))
  }
  // Or from any table outwards, turning back where there is no more room, so that the ends of every line stand side by side.
  for (const root of linked) {
    const walk = new Map<string, number>()
    for (const start of [root, ...linked]) {
      if (walk.has(start)) continue
      walk.set(start, 0)
      const queue = [start]
      for (const id of queue) for (const next of linked) {
        if (walk.has(next) || !ties.some((tie) => (tie.from === id && tie.to === next) || (tie.from === next && tie.to === id))) continue
        walk.set(next, walk.get(id)! + 1)
        queue.push(next)
      }
    }
    const far = Math.max(...walk.values())
    for (let count = 2; count <= far; count++) {
      const turn = 2 * (count - 1)
      ways.push(Array.from({ length: count }, (_, k) => [...walk].filter(([, steps]) => Math.min(steps % turn, turn - (steps % turn)) === k).map(([id]) => id)))
    }
  }
  if (!linked.length) for (let count = loose.length; count > 0; count--) ways.push(Array.from({ length: count }, () => []))
  return ways.map((way) => {
    const columns = way.map((column) => [...column])
    const height = (column: string[]) => column.reduce((sum, id) => sum + high.get(id)!, 0)
    for (const { id } of loose) columns.reduce((least, column) => (height(column) < height(least) ? column : least)).push(id)
    return columns
  })
}

/** Which sides a line leaves and comes in on, and the channels it turns in. Channel k is left of column k. */
function sidesOf(from: number, to: number) {
  const [start, end] = [from > to ? "left" as const : "right" as const, from < to ? "left" as const : "right" as const]
  return { start, end, first: start === "left" ? from : from + 1, last: end === "left" ? to : to + 1 }
}

const laneRoom = (lanes: number) => (lanes ? (lanes + 1) * LANE : 0)

/** What a stack of boxes leaves for the lines beside it. */
const stackRoom = (ties: Pick<Tie, "to" | "end" | "kind">[]) => (ties.length ? SIDE + laneRoom(new Set(ties.map(({ to, end, kind }) => `${to} ${end} ${kind ?? ""}`)).size) : 0)

/** The drawing that is quickest to take in, short and with short lines, of those no wider than `room`. When all are wider, the narrowest. */
function layoutErd(cards: { id: string; w: number; h: number }[], ties: Tie[], room: number, shift = 0): Plan {
  const card = new Map(cards.map((item) => [item.id, item]))
  /** Lines to one place share it. */
  const goal = (tie: Tie) => `${tie.to} ${tie.end} ${tie.kind ?? ""}`
  const placed = columnsOf(cards, ties).map((columns) => {
    const column = new Map(columns.flatMap((ids, k) => ids.map((id) => [id, k] as const)))
    const sides = ties.map((tie) => sidesOf(column.get(tie.from)!, column.get(tie.to)!))
    const channels = Array.from({ length: columns.length + 1 }, (_, k) => {
      const labels = (side: "left" | "right") => {
        // Two relations of one column have their labels one after the other.
        const rows = new Map<string, number>()
        ties.forEach((tie, i) => { if (sides[i]!.first === k && sides[i]!.start === side && tie.label) rows.set(`${tie.from} ${tie.start}`, (rows.get(`${tie.from} ${tie.start}`) ?? 0) + tie.label + AIR) })
        return Math.max(0, ...rows.values())
      }
      const goals = new Set(ties.filter((_, i) => sides[i]!.first === k || sides[i]!.last === k).map(goal))
      const [left, right] = [labels("right"), labels("left")]
      const isOuter = k === 0 || k === columns.length
      return { left, right, width: goals.size ? (k ? SIDE : 0) + left + laneRoom(goals.size) + right + (k < columns.length ? SIDE : 0) : isOuter ? 0 : STACK, goals: goals.size }
    })
    const boxes = new Map<string, Box>()
    const starts: number[] = []
    let [x, height] = [0, 0]
    columns.forEach((ids, k) => {
      starts.push(x)
      x += channels[k]!.width
      const w = Math.max(...ids.map((id) => card.get(id)!.w), 0)
      let y = (k % 2) * shift
      for (const id of ids) {
        const { h } = card.get(id)!
        boxes.set(id, { x, y, w, h })
        y += h + STACK
      }
      height = Math.max(height, y - STACK)
      x += w
    })
    starts.push(x)
    const runs = ties.reduce((sum, tie) => sum + Math.abs(boxes.get(tie.from)!.y + tie.start - boxes.get(tie.to)!.y - tie.end), 0)
    return { columns, sides, channels, boxes, starts, width: x + channels.at(-1)!.width, height, effort: height + runs / Math.max(1, ties.length) }
  })
  const best = placed.sort((a, b) => Math.max(a.width, room) - Math.max(b.width, room) || a.effort - b.effort || a.columns.length - b.columns.length)[0]!
  const { columns, sides, channels, boxes, starts } = best
  const at = (id: string, offset: number) => boxes.get(id)!.y + offset

  // Past a column, a line takes the gap between two of its tables that is nearest to its way.
  const passes = new Map<string, { y: number; low: number; high: number }>()
  const passOf = (i: number) => `${sides[i]!.first} ${sides[i]!.last} ${goal(ties[i]!)}`
  const ports = ties.flatMap((tie) => [at(tie.from, tie.start), at(tie.to, tie.end)])
  ties.forEach((tie, i) => {
    const [low, high] = [Math.min(sides[i]!.first, sides[i]!.last), Math.max(sides[i]!.first, sides[i]!.last)]
    if (low === high || passes.has(passOf(i))) return
    const inWay = columns.slice(low, high).flat().map((id) => boxes.get(id)!)
    const wish = (at(tie.from, tie.start) + at(tie.to, tie.end)) / 2
    const clear = (y: number) => ports.every((port) => Math.abs(port - y) >= NEAR) && inWay.every((box) => y <= box.y - CLEAR || y >= box.y + box.h + CLEAR) && [...passes.values()].every((other) => other.high <= low || other.low >= high || Math.abs(other.y - y) >= LANE)
    let away = 0
    while (!clear(wish - away) && !clear(wish + away)) away++
    passes.set(passOf(i), { y: clear(wish - away) ? wish - away : wish + away, low, high })
  })

  // In each channel, the lines to one place are one trunk with a stub for every line that joins or leaves it.
  const lanes = new Map<string, number>()
  let isMerged = false
  channels.forEach((channel, k) => {
    const trunks = new Map<string, { left: number[]; right: number[] }>()
    ties.forEach((tie, i) => {
      const { start, end, first, last } = sides[i]!
      if (first !== k && last !== k) return
      const trunk = trunks.get(goal(tie)) ?? { left: [], right: [] }
      trunks.set(goal(tie), trunk)
      const pass = passes.get(passOf(i))?.y
      if (first === k) trunk[start === "left" ? "right" : "left"].push(at(tie.from, tie.start))
      if (last === k) trunk[end === "left" ? "right" : "left"].push(at(tie.to, tie.end))
      if (pass !== undefined && first === k) trunk[last > first ? "right" : "left"].push(pass)
      if (pass !== undefined && last === k) trunk[last > first ? "left" : "right"].push(pass)
    })
    const span = ({ left, right }: { left: number[]; right: number[] }) => [Math.min(...left, ...right), Math.max(...left, ...right)] as const
    const order = [...trunks]
    /** How many stubs of two trunks would run as one. */
    const meet = ([, a]: (typeof order)[number], [, b]: (typeof order)[number]) => a.right.filter((y) => b.left.some((near) => Math.abs(near - y) < NEAR)).length
    /** What it costs to have one trunk left of another: every crossing, and far more for every such stub. */
    const cost = (left: (typeof order)[number], right: (typeof order)[number]) => {
      const [[, a], [, b]] = [left, right]
      const crossed = (ys: number[], other: typeof a) => ys.filter((y) => y > span(other)[0] && y < span(other)[1]).length
      return crossed(b.left, a) + crossed(a.right, b) + 20 * meet(left, right)
    }
    for (let moved = true; moved;) {
      moved = false
      for (let i = 1; i < order.length; i++) if (cost(order[i]!, order[i - 1]!) < cost(order[i - 1]!, order[i]!)) {
        [order[i - 1], order[i]] = [order[i]!, order[i - 1]!]
        moved = true
      }
    }
    isMerged ||= order.some((left, i) => order.slice(i + 1).some((right) => meet(left, right)))
    const lane = new Map<string, number>()
    order.forEach(([key, trunk], i) => {
      const [top, foot] = span(trunk)
      lane.set(key, Math.max(0, ...order.slice(0, i).flatMap(([other, near]) => (span(near)[0] < foot + LANE && top < span(near)[1] + LANE ? [lane.get(other)! + 1] : []))))
    })
    const used = Math.max(0, ...lane.values())
    const from = starts[k]! + (k ? SIDE : 0) + channel.left + LANE + (channel.goals - 1 - used) * LANE / 2
    for (const [key, n] of lane) lanes.set(`${k} ${key}`, from + n * LANE)
  })

  // Where no order keeps two rows that face each other apart, every other column stands half a row lower.
  if (isMerged && !shift) return layoutErd(cards, ties, room, ROW / 2)

  const beside = new Map<string, number>()
  const routes = ties.map((tie, i): Route => {
    const { start, end, first, last } = sides[i]!
    const [box, key] = [boxes.get(tie.from)!, `${tie.from} ${tie.start} ${start}`]
    const off = SIDE + (beside.get(key) ?? 0)
    beside.set(key, off - SIDE + tie.label + AIR)
    const pass = passes.get(passOf(i))
    return {
      start, end, lane: lanes.get(`${first} ${goal(tie)}`)!, ...(pass && { past: { y: pass.y, lane: lanes.get(`${last} ${goal(tie)}`)! } }),
      label: start === "left" ? box.x - off - tie.label / 2 : box.x + box.w + off + tie.label / 2,
    }
  })
  // A line above or below every table makes the drawing taller.
  const ys = [...passes.values()].map(({ y }) => y)
  const top = Math.min(0, ...ys.map((y) => y - LANE))
  for (const box of boxes.values()) box.y -= top
  for (const route of routes) if (route.past) route.past.y -= top
  return { width: best.width, height: Math.max(best.height, ...ys.map((y) => y + LANE)) - top, boxes, routes }
}

/** The columns of a table that some migration names. */
export const namedIn = (named: Spot[], table: string) => new Set(named.filter((spot) => spot.table === table).flatMap((spot) => spot.columns))

/** Where on its two boxes a relation starts and ends. */
export const endsOf = ({ from, to }: Relation, cards: ReadonlyMap<string, Card>) => ({ from: from.table, to: to.table, start: portOf(cards.get(from.table)!, from), end: portOf(cards.get(to.table)!, to) })

/** Around a drawing, and around a stack, on both sides together. */
const PAD = { wide: 32, stack: 24 }

/** The drawing of a schema for a page this wide. Every schema has one: side by side, else in a stack with lines beside it, else in one without. */
export function planErd(tables: Table[], relations: Relation[], named: Spot[], width: number): { plan: Plan; stack?: Stack } {
  const lay = (stack?: Stack) => {
    const cards = new Map(tables.map((table) => [table.name, cardOf(table, "combined", relations, namedIn(named, table.name), stack)]))
    const ties = stack?.isLined === false ? [] : relations.map((relation) => ({ ...endsOf(relation, cards), label: stack ? 0 : labelWidth(labelOf("combined", relation)), kind: relation.change }))
    return { ties, boxes: tables.map((table) => { const card = cards.get(table.name)!; return { id: table.name, w: stack?.width ?? cardWidth(table, card), h: card.height } }) }
  }
  const wide = lay()
  const plan = layoutErd(wide.boxes, wide.ties, width - PAD.wide)
  if (plan.width <= width - PAD.wide) return { plan }
  const room = width - PAD.stack
  const beside = room - stackRoom(lay({ width: room, isLined: true }).ties)
  const stack = beside >= LEAST ? { width: beside, isLined: true } : { width: room, isLined: false }
  const { ties, boxes } = lay(stack)
  return { plan: layoutErd(boxes, ties, room), stack }
}

/** The corners of a relation in a view, where its two columns can stand higher than in the combined one. */
export function wayOf(plan: Plan, i: number, { from, to, start, end }: Omit<Tie, "label">): [x: number, y: number][] {
  const { lane, past, ...route } = plan.routes[i]!
  const edge = (id: string, side: "left" | "right") => { const { x, w } = plan.boxes.get(id)!; return side === "left" ? x : x + w }
  const [y1, y2] = [plan.boxes.get(from)!.y + start, plan.boxes.get(to)!.y + end]
  return [[edge(from, route.start), y1], [lane, y1], ...(past ? [[lane, past.y], [past.lane, past.y], [past.lane, y2]] as [number, number][] : [[lane, y2]] as [number, number][]), [edge(to, route.end), y2]]
}

/** Where a line meets a box: three toes for "many", a bar for "one". */
export function footOf([x, y]: [number, number], side: "left" | "right", isMany: boolean): string {
  const out = side === "left" ? -1 : 1
  return isMany ? `M${x + out * 11},${y} L${x},${y - 6} M${x + out * 11},${y} L${x},${y + 6}` : `M${x + out * 8},${y - 6} V${y + 6}`
}
