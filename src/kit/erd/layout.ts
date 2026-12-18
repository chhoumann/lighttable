import type { ChangeStatus, DatabaseSchemaDiff, ErdColumn, ErdRelation, ErdTable } from "../../types/review"
import type { Box, Point } from "../canvas/geometry"

/*
  The ERD's layout and edge routing, as pure functions of the schema.

  Tables stand in columns by foreign-key depth: a table sits one column right
  of the deepest table it references, so most edges join neighbouring
  columns. The space left of each column is a channel, wide enough for the
  edge labels that sit in it: each label hugs the table its foreign key
  belongs to, and the lines turn in a lane zone between the labels, so no
  line runs under another edge's label. Edges run vertically only inside
  channels and cross a column only through a gap between its tables, so no
  edge passes through a table. Positions come from the Before -> After
  picture, which is the tallest, so switching views never moves a table.

  When the depth columns are wider than the frame can show, neighbouring
  depths share a column, deeper tables stacked under shallower ones, until
  the drawing fits. On a phone that is one column of tables, with every edge
  in the channel to its right.

  A schema with no foreign key between two tables, common in SQLite, has
  one depth: every table is a root. Its tables stand in two columns instead
  of one tall stack, split in reading order where the two heights come
  closest.
*/

export type ErdMode = "diff" | "after" | "before"

/** Which statuses exist in each picture of the schema. */
export const VISIBLE: Record<ErdMode, ReadonlySet<ChangeStatus>> = {
  diff: new Set(["unchanged", "modified", "added", "removed"]),
  after: new Set(["unchanged", "modified", "added"]),
  before: new Set(["unchanged", "modified", "removed"]),
}

export const TABLE_WIDTH = 324
export const HEADER_HEIGHT = 40
export const ROW_HEIGHT = 24
export const FOOT_HEIGHT = 28
const BOTTOM_PAD = 6
const STACK_GAP = 48
const OUTER_MARGIN = 24
const LABEL_HEIGHT = 20
const LABEL_PAD_X = 18
const LABEL_GAP = 4
/** Room between a table and the labels beside it, which the crow's feet use. */
const SIDE_ROOM = 22
/** Room between the labels and the lanes. */
const ZONE_GAP = 14
const LANE = 12
const MIN_CHANNEL = 96
/** How far a line crossing a column keeps from its tables. */
const CLEARANCE = 14
/** Over this many columns a card folds its unchanged, unlinked columns into one line. */
const FOLD_OVER = 8

export interface CardRows {
  columns: ErdColumn[]
  /** How many unchanged columns fold into the "N unchanged columns" line. */
  folded: number
  /** Index and trigger changes, for the footer of a Before -> After card. */
  footer: { status: ChangeStatus; noun: "index" | "trigger"; count: number }[]
}

/** Split a single or composite column reference ("projectId, userId, executionId") into trimmed column names. */
function columnParts(name: string): string[] {
  return name
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
}

/** Column names that are an end of some relation, per table. Those always get their own row, since an edge attaches there. */
export function linkedColumns(schema: DatabaseSchemaDiff): Map<string, Set<string>> {
  const linked = new Map(schema.tables.map((table) => [table.id, new Set<string>()]))
  for (const relation of schema.relations) {
    for (const part of columnParts(relation.fromColumn)) linked.get(relation.fromTable)?.add(part)
    for (const part of columnParts(relation.toColumn)) linked.get(relation.toTable)?.add(part)
  }
  return linked
}

/**
 * The rows a card lists. Folding depends on the table, not the view, and
 * only ever hides unchanged columns, so a card is never taller in another
 * view than in Before -> After.
 */
export function cardRows(table: ErdTable, mode: ErdMode, linked: ReadonlySet<string>): CardRows {
  const keep = (column: ErdColumn) => column.status !== "unchanged" || column.isPrimaryKey || column.isForeignKey || linked.has(column.name)
  const visible = table.columns.filter((column) => VISIBLE[mode].has(column.status))
  const foldable = table.columns.filter((column) => !keep(column)).length
  const fold = table.columns.length > FOLD_OVER && foldable > 1
  const footer: CardRows["footer"] = []
  if (mode === "diff") {
    for (const [noun, items] of [
      ["index", table.indexes ?? []],
      ["trigger", table.triggers ?? []],
    ] as const) {
      for (const status of ["added", "modified", "removed"] as const) {
        const count = items.filter((item) => item.status === status).length
        if (count) footer.push({ status, noun, count })
      }
    }
  }
  return { columns: fold ? visible.filter(keep) : visible, folded: fold ? foldable : 0, footer }
}

export function cardHeight(rows: CardRows): number {
  return HEADER_HEIGHT + (rows.columns.length + (rows.folded ? 1 : 0)) * ROW_HEIGHT + (rows.footer.length ? FOOT_HEIGHT : 0) + BOTTOM_PAD
}

/** What an edge's label says: cardinality, then the ON DELETE rule of this picture. */
export function relationLabel(relation: ErdRelation, mode: ErdMode): string {
  const { onDeleteBefore: before, onDeleteAfter: after } = relation
  const rule = mode === "before" ? before : mode === "after" ? after : before && after && before !== after ? `${before} → ${after}` : (after ?? before)
  return rule ? `${relation.cardinality}, ${rule}` : relation.cardinality
}

export function ruleChanged(relation: ErdRelation): boolean {
  return Boolean(relation.onDeleteBefore && relation.onDeleteAfter && relation.onDeleteBefore !== relation.onDeleteAfter)
}

/** Table ids per column, left to right. */
function tableColumns(schema: DatabaseSchemaDiff): string[][] {
  const { tables } = schema
  if (tables.length > 0 && tables.every((table) => table.position)) {
    const xs = [...new Set(tables.map((table) => table.position!.x))].sort((a, b) => a - b)
    return xs.map((x) =>
      tables
        .filter((table) => table.position!.x === x)
        .sort((a, b) => a.position!.y - b.position!.y)
        .map((table) => table.id),
    )
  }

  const parents = new Map(tables.map((table) => [table.id, [] as string[]]))
  for (const relation of schema.relations) {
    if (relation.fromTable !== relation.toTable && parents.has(relation.toTable)) parents.get(relation.fromTable)?.push(relation.toTable)
  }
  const rank = new Map<string, number>()
  const visiting = new Set<string>()
  const rankOf = (id: string): number => {
    const known = rank.get(id)
    if (known !== undefined) return known
    // A foreign-key cycle: the relation that closes it is drawn back to the left.
    if (visiting.has(id)) return 0
    visiting.add(id)
    const value = Math.max(-1, ...(parents.get(id) ?? []).map(rankOf)) + 1
    visiting.delete(id)
    rank.set(id, value)
    return value
  }
  tables.forEach((table) => rankOf(table.id))

  const groups = [...new Set(tables.map((table) => table.group ?? ""))]
  const order = new Map<string, number>()
  const columns: string[][] = []
  for (let k = 0; k <= Math.max(0, ...rank.values()); k++) {
    const placed = (id: string) => order.get(id) ?? 0
    const barycenter = (table: ErdTable) => {
      const known = (parents.get(table.id) ?? []).filter((id) => order.has(id))
      return known.length ? known.reduce((sum, id) => sum + placed(id), 0) / known.length : 0
    }
    const column = tables
      .map((table, index) => ({ table, index }))
      .filter(({ table }) => rank.get(table.id) === k)
      .sort(
        (a, b) =>
          groups.indexOf(a.table.group ?? "") - groups.indexOf(b.table.group ?? "") ||
          barycenter(a.table) - barycenter(b.table) ||
          a.index - b.index,
      )
      .map(({ table }) => table.id)
    column.forEach((id, index) => order.set(id, index))
    columns.push(column)
  }
  return columns.length === 1 ? balancedPair(schema, columns[0]!) : columns
}

/** Disconnected tables in two columns, the first k in reading order left and the rest right, for the k that keeps the taller column shortest. */
function balancedPair(schema: DatabaseSchemaDiff, ids: string[]): string[][] {
  if (ids.length < 2) return [ids]
  const linked = linkedColumns(schema)
  const tableById = new Map(schema.tables.map((table) => [table.id, table]))
  const heights = ids.map((id) => cardHeight(cardRows(tableById.get(id)!, "diff", linked.get(id) ?? new Set())) + STACK_GAP)
  const total = heights.reduce((sum, height) => sum + height, 0)
  let split = 1
  let tallest = Infinity
  let left = 0
  for (let k = 1; k < ids.length; k++) {
    left += heights[k - 1]!
    const taller = Math.max(left, total - left)
    if (taller < tallest) [split, tallest] = [k, taller]
  }
  return [ids.slice(0, split), ids.slice(split)]
}

type Side = "left" | "right"

/** Which sides an edge leaves its child and enters its parent by, and the channels its two ends use. */
function sidesOf(fromColumn: number, toColumn: number) {
  const start: Side = fromColumn > toColumn ? "left" : "right"
  const end: Side = fromColumn < toColumn ? "left" : "right"
  return { start, end, startChannel: start === "left" ? fromColumn : fromColumn + 1, endChannel: end === "left" ? toColumn : toColumn + 1 }
}

export interface Channel {
  left: number
  right: number
  /** Where vertical lines run, between the labels of the tables on either side. */
  lanes: { left: number; right: number }
}

export interface ErdLayout {
  /** Card boxes in the Before -> After picture. Other pictures keep each top left corner and are never taller. */
  boxes: Map<string, Box>
  column: Map<string, number>
  /** Channel i runs left of column i; the last runs right of the last column. */
  channels: Channel[]
  linked: Map<string, Set<string>>
}

/**
 * Lays the schema out in as many depth columns as fit `maxWidth` canvas
 * units, down to one. Fewer columns merge neighbouring depths, so a parent
 * still stands left of or above its children.
 */
export function layoutSchema(schema: DatabaseSchemaDiff, measure: (text: string) => number, maxWidth = Infinity): ErdLayout {
  const depths = tableColumns(schema)
  for (let count = depths.length; ; count--) {
    const columns = Array.from({ length: count }, (_, k) => depths.slice(Math.floor((k * depths.length) / count), Math.floor(((k + 1) * depths.length) / count)).flat())
    const layout = placeColumns(schema, columns, measure)
    if (count <= 1 || layout.channels.at(-1)!.right <= maxWidth) return layout
  }
}

function placeColumns(schema: DatabaseSchemaDiff, columns: string[][], measure: (text: string) => number): ErdLayout {
  const linked = linkedColumns(schema)
  const column = new Map(columns.flatMap((ids, k) => ids.map((id) => [id, k] as const)))
  const tableById = new Map(schema.tables.map((table) => [table.id, table]))

  // Labels of tables left of a channel sit in its left zone, labels of tables right of it in its right zone.
  const zones = Array.from({ length: columns.length + 1 }, () => ({ left: 0, right: 0, uses: 0 }))
  for (const relation of schema.relations) {
    const a = column.get(relation.fromTable)
    const b = column.get(relation.toTable)
    if (a === undefined || b === undefined) continue
    const { start, startChannel, endChannel } = sidesOf(a, b)
    const zone = zones[startChannel]!
    const width = Math.ceil(measure(relationLabel(relation, "diff"))) + LABEL_PAD_X
    if (start === "right") zone.left = Math.max(zone.left, width)
    else zone.right = Math.max(zone.right, width)
    zone.uses++
    if (endChannel !== startChannel) zones[endChannel]!.uses++
  }
  const zoneWidth = (label: number) => (label ? label + ZONE_GAP : 0)
  const widths = zones.map((zone, i) => {
    const outer = i === 0 || i === columns.length
    if (!zone.uses) return outer ? OUTER_MARGIN : MIN_CHANNEL
    return Math.max(MIN_CHANNEL, 2 * SIDE_ROOM + zoneWidth(zone.left) + zoneWidth(zone.right) + zone.uses * LANE)
  })

  const boxes = new Map<string, Box>()
  const channels: ErdLayout["channels"] = []
  let x = 0
  const channel = (k: number, left: number): Channel => {
    const right = left + widths[k]!
    const lanes = { left: left + SIDE_ROOM + zoneWidth(zones[k]!.left), right: right - SIDE_ROOM - zoneWidth(zones[k]!.right) }
    return { left, right, lanes }
  }
  columns.forEach((ids, k) => {
    channels.push(channel(k, x))
    x += widths[k]!
    let y = 0
    for (const id of ids) {
      const table = tableById.get(id)!
      const h = cardHeight(cardRows(table, "diff", linked.get(id) ?? new Set()))
      boxes.set(id, { x, y, w: TABLE_WIDTH, h })
      y += h + STACK_GAP
    }
    x += TABLE_WIDTH
  })
  channels.push(channel(columns.length, x))
  return { boxes, column, channels, linked }
}

export interface RoutedRelation {
  id: string
  path: string
  /** Crow's foot or bar at each end. */
  glyphs: string
  /** Centered on `x`/`y`. */
  label: { x: number; y: number; w: number; h: number; text: string }
  extent: Box
}

type Span = [number, number]

/** The y ranges a horizontal line can cross a column through. */
function freeSpans(boxes: Box[]): Span[] {
  const spans: Span[] = []
  let from = -Infinity
  for (const box of [...boxes].sort((a, b) => a.y - b.y)) {
    spans.push([from, box.y - CLEARANCE])
    from = box.y + box.h + CLEARANCE
  }
  spans.push([from, Infinity])
  return spans.filter(([lo, hi]) => hi >= lo)
}

function intersectSpans(a: Span[], b: Span[]): Span[] {
  return a.flatMap(([alo, ahi]) => b.flatMap(([blo, bhi]): Span[] => (Math.max(alo, blo) <= Math.min(ahi, bhi) ? [[Math.max(alo, blo), Math.min(ahi, bhi)]] : [])))
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value))

/** An orthogonal polyline with rounded corners. */
function roundedPath(points: Point[]): string {
  const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y)
  let d = `M${pts[0]!.x},${pts[0]!.y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [prev, at, next] = [pts[i - 1]!, pts[i]!, pts[i + 1]!]
    const r = Math.min(8, Math.hypot(at.x - prev.x, at.y - prev.y) / 2, Math.hypot(next.x - at.x, next.y - at.y) / 2)
    const toward = (from: Point, to: Point, by: number) => {
      const len = Math.hypot(to.x - from.x, to.y - from.y) || 1
      return { x: from.x + ((to.x - from.x) / len) * by, y: from.y + ((to.y - from.y) / len) * by }
    }
    const a = toward(at, prev, r)
    const b = toward(at, next, r)
    d += ` L${a.x},${a.y} Q${at.x},${at.y} ${b.x},${b.y}`
  }
  const last = pts[pts.length - 1]!
  return `${d} L${last.x},${last.y}`
}

/** A crow's foot ("many") or a bar ("one") where an edge meets a table at `at`, opening away from it along `out`. */
function endGlyph(at: Point, out: -1 | 1, many: boolean): string {
  if (many) {
    const toe = at.x + out * 12
    return `M${toe},${at.y} L${at.x},${at.y - 6} M${toe},${at.y} L${at.x},${at.y + 6}`
  }
  const x = at.x + out * 8
  return `M${x},${at.y - 6} L${x},${at.y + 6}`
}

export function routeRelations(
  schema: DatabaseSchemaDiff,
  layout: ErdLayout,
  mode: ErdMode,
  measure: (text: string) => number,
): RoutedRelation[] {
  const tables = new Map(schema.tables.filter((table) => VISIBLE[mode].has(table.status)).map((table) => [table.id, table]))
  const rowsOf = new Map([...tables].map(([id, table]) => [id, cardRows(table, mode, layout.linked.get(id) ?? new Set())]))
  const portY = (tableId: string, name: string) => {
    const box = layout.boxes.get(tableId)!
    const cols = rowsOf.get(tableId)?.columns ?? []
    const parts = columnParts(name)
    // For a composite key like (projectId, userId, executionId), attach to the final discriminating column when present.
    let index = -1
    for (let i = parts.length - 1; i >= 0; i--) {
      const found = cols.findIndex((column) => column.name === parts[i])
      if (found >= 0) {
        index = found
        break
      }
    }
    return index >= 0 ? box.y + HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2 : box.y + HEADER_HEIGHT / 2
  }
  const columnBoxes = (k: number) => [...layout.boxes].filter(([id]) => layout.column.get(id) === k).map(([, box]) => box)
  const laneCenter = (channel: number) => (layout.channels[channel]!.lanes.left + layout.channels[channel]!.lanes.right) / 2

  const plans = schema.relations
    .filter((relation) => VISIBLE[mode].has(relation.status) && tables.has(relation.fromTable) && tables.has(relation.toTable))
    .map((relation) => {
      const a = layout.column.get(relation.fromTable)!
      const b = layout.column.get(relation.toTable)!
      const sides = sidesOf(a, b)
      const from = layout.boxes.get(relation.fromTable)!
      const to = layout.boxes.get(relation.toTable)!
      const start = { x: sides.start === "left" ? from.x : from.x + from.w, y: portY(relation.fromTable, relation.fromColumn) }
      const end = { x: sides.end === "left" ? to.x : to.x + to.w, y: portY(relation.toTable, relation.toColumn) }
      return { relation, sides, start, end, corridor: undefined as number | undefined }
    })

  // A line from one channel to another crosses the columns between them through a gap they share, nearest the line's middle.
  const corridors: { y: number; lo: number; hi: number }[] = []
  for (const plan of plans) {
    const { startChannel, endChannel } = plan.sides
    if (startChannel === endChannel) continue
    const lo = Math.min(startChannel, endChannel)
    const hi = Math.max(startChannel, endChannel)
    let spans: Span[] = [[-Infinity, Infinity]]
    for (let k = lo; k < hi; k++) spans = intersectSpans(spans, freeSpans(columnBoxes(k)))
    const target = (plan.start.y + plan.end.y) / 2
    const [span] = spans
      .map((s) => ({ s, y: clamp(target, s[0], s[1]) }))
      .sort((p, q) => Math.abs(p.y - target) - Math.abs(q.y - target))
      .map(({ s }) => s)
    if (!span) continue
    const base = clamp(target, span[0], span[1])
    const xlo = laneCenter(lo)
    const xhi = laneCenter(hi)
    const offsets = [0, 1, -1, 2, -2, 3, -3].map((n) => base + n * LANE).filter((y) => y >= span[0] && y <= span[1])
    plan.corridor = offsets.find((y) => !corridors.some((c) => c.lo < xhi && xlo < c.hi && Math.abs(c.y - y) < LANE)) ?? base
    corridors.push({ y: plan.corridor, lo: xlo, hi: xhi })
  }

  // Vertical runs in one channel take separate lanes whenever their y ranges come within a lane of each other.
  const runs = new Map<number, { key: string; lo: number; hi: number }[]>()
  const addRun = (channel: number, key: string, y1: number, y2: number) => {
    runs.set(channel, [...(runs.get(channel) ?? []), { key, lo: Math.min(y1, y2), hi: Math.max(y1, y2) }])
  }
  for (const { relation, sides, start, end, corridor } of plans) {
    if (corridor === undefined) addRun(sides.startChannel, `${relation.id}:start`, start.y, end.y)
    else {
      addRun(sides.startChannel, `${relation.id}:start`, start.y, corridor)
      addRun(sides.endChannel, `${relation.id}:end`, corridor, end.y)
    }
  }
  const laneX = new Map<string, number>()
  for (const [channel, list] of runs) {
    const ends: number[] = []
    const lane = new Map<string, number>()
    for (const run of [...list].sort((p, q) => p.lo - q.lo || p.hi - q.hi)) {
      let index = ends.findIndex((bottom) => bottom + LANE <= run.lo)
      if (index === -1) index = ends.push(run.hi) - 1
      else ends[index] = run.hi
      lane.set(run.key, index)
    }
    for (const [key, index] of lane) laneX.set(key, laneCenter(channel) + (index - (ends.length - 1) / 2) * LANE)
  }

  // Each label hugs its child table on the row of the foreign key it describes, nudged down past the labels above it.
  const labels = new Map<string, RoutedRelation["label"]>()
  const byZone = new Map<string, typeof plans>()
  for (const plan of plans) {
    const key = `${plan.sides.startChannel}:${plan.sides.start}`
    byZone.set(key, [...(byZone.get(key) ?? []), plan])
  }
  for (const list of byZone.values()) {
    let floor = -Infinity
    for (const plan of [...list].sort((p, q) => p.start.y - q.start.y)) {
      const text = relationLabel(plan.relation, mode)
      const w = Math.ceil(measure(text)) + LABEL_PAD_X
      const y = Math.max(plan.start.y, floor)
      const x = plan.sides.start === "left" ? plan.start.x - SIDE_ROOM - w / 2 : plan.start.x + SIDE_ROOM + w / 2
      labels.set(plan.relation.id, { x, y, w, h: LABEL_HEIGHT, text })
      floor = y + LABEL_HEIGHT + LABEL_GAP
    }
  }

  return plans.map(({ relation, sides, start, end, corridor }) => {
    const x1 = laneX.get(`${relation.id}:start`)!
    const points: Point[] =
      corridor === undefined
        ? [start, { x: x1, y: start.y }, { x: x1, y: end.y }, end]
        : [start, { x: x1, y: start.y }, { x: x1, y: corridor }, { x: laneX.get(`${relation.id}:end`)!, y: corridor }, { x: laneX.get(`${relation.id}:end`)!, y: end.y }, end]
    const [fromMany, , toMany] = relation.cardinality
    const glyphs = `${endGlyph(start, sides.start === "left" ? -1 : 1, fromMany === "N")} ${endGlyph(end, sides.end === "left" ? -1 : 1, toMany === "N")}`
    const label = labels.get(relation.id)!
    const extent = [...points, { x: label.x - label.w / 2, y: label.y - label.h / 2 }, { x: label.x + label.w / 2, y: label.y + label.h / 2 }]
    const xs = extent.map((p) => p.x)
    const ys = extent.map((p) => p.y)
    return {
      id: relation.id,
      path: roundedPath(points),
      glyphs,
      label,
      extent: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) },
    }
  })
}
