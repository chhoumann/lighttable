/*
  Lane routing for a map of boxes in rows. An edge leaves its box into the gap
  under or over its row, runs along that gap, passes each row between its ends
  through a clear lane, and enters its target from the gap beside it. Lines
  never run behind a box, and lines that share a gap or a lane keep a track
  each. The gaps are strips, so whether two edges cross in one is known from
  the order of their ends around it: each edge takes the way that costs the
  least distance, turns and crossings, and is asked again once all the others
  are down. Edges drawn only on request are asked after every other, so each
  has a lane waiting for it and showing them moves nothing.
*/

import { boundsOf, inside, intersects, type Box, type EdgeInput, type Point, type RoutedEdge } from "./geometry.ts"

/** Clear space between two lines side by side, in canvas units. */
const TRACK = 12
/** Clear space between a lane and the box it passes. */
const MARGIN = 18
/** Lanes tried on each side of a box. */
const LANES = 9
/** Room a line keeps from a box's corner, and two lines keep between their ends on one side. */
const PORT_INSET = 28
const PORT_GAP = 22
const CORNER = 9
/** A gap's room above its first track, and under its last, where an arrowhead points. */
const GAP_TOP = 16
const GAP_BOTTOM = 24
/** What a turn and a crossing cost, in the canvas units a line would sooner travel. */
const TURN = 60
const CROSSING = 420
const SAMPLE = 3
const LABEL_TRACK = 32
const LABEL_HEIGHT = 22
const LABEL_PADDING_X = 18

interface Row {
  y: number
  h: number
  boxes: [string, Box][]
}

/** An edge's way down the rows: the sides it uses, the gaps it enters, and the lane it takes through each row between. Always told from the upper end. */
interface Way {
  edge: EdgeInput
  /** The upper end's id and the lower one's; `flipped` when the edge points up. */
  upper: string
  lower: string
  flipped: boolean
  /** Same row, nothing between: one straight line from side to side. */
  level?: boolean
  from: "top" | "bottom"
  to: "top" | "bottom"
  /** The first gap it is in. Gap `i` lies over row `i`. */
  gap: number
  /** The x it passes each row after that gap at. */
  lanes: number[]
}

/** One line's stretch along a gap, between two points of the gap's edge. */
interface Chord {
  way: Way
  a: { x: number; top: boolean }
  b: { x: number; top: boolean }
}

function rowsOf(boxes: ReadonlyMap<string, Box>): Row[] {
  const rows = new Map<number, Row>()
  for (const [id, box] of boxes) {
    const row = rows.get(box.y) ?? { y: box.y, h: 0, boxes: [] }
    row.h = Math.max(row.h, box.h)
    row.boxes.push([id, box])
    rows.set(box.y, row)
  }
  return [...rows.values()].sort((a, b) => a.y - b.y)
}

const middle = (box: Box) => box.x + box.w / 2

/** A point's place around a gap: along its top from the left, then back along its bottom. */
const around = (point: { x: number; top: boolean }) => (point.top ? point.x : 1e6 - point.x)

/** A gap's lines as the places of their ends around it, two numbers a line, so counting what a new line crosses is one pass. */
type Ends = Float64Array

/** How many of a gap's lines a line between two places must cross: those whose ends alternate with its own. */
function crossed(ends: Ends, a: number, b: number): number {
  const low = a < b ? a : b
  const high = a < b ? b : a
  let count = 0
  for (let i = 0; i < ends.length; i += 2) {
    const [p, q] = [ends[i]!, ends[i + 1]!]
    if (p === low || p === high || q === low || q === high) continue
    if ((p > low && p < high) !== (q > low && q < high)) count++
  }
  return count
}

/** The gap an edge's line starts in, then the one under each row it passes. */
function chordsOf(way: Way, center: (id: string) => number): { gap: number; chord: Chord }[] {
  if (way.level) return []
  const stops = [{ x: center(way.upper), top: way.from === "bottom" }, ...way.lanes.flatMap((x) => [{ x, top: false }, { x, top: true }]), { x: center(way.lower), top: way.to === "bottom" }]
  return Array.from({ length: stops.length / 2 }, (_, i) => ({ gap: way.gap + i, chord: { way, a: stops[2 * i]!, b: stops[2 * i + 1]! } }))
}

function plan(rows: readonly Row[], edges: readonly EdgeInput[], waiting: readonly EdgeInput[]): Way[] {
  const at = new Map(rows.flatMap((row, index) => row.boxes.map(([id, box]) => [id, { row: index, box }] as const)))
  const center = (id: string) => middle(at.get(id)!.box)
  const lanes = [...new Set(rows.flatMap((row) => row.boxes.flatMap(([, box]) => Array.from({ length: LANES }, (_, i) => [box.x - MARGIN - i * TRACK, box.x + box.w + MARGIN + i * TRACK]).flat())))].sort((a, b) => a - b)
  const open = rows.map((row) => lanes.filter((x) => row.boxes.every(([, box]) => x <= box.x - MARGIN || x >= box.x + box.w + MARGIN)))
  /** The lanes past a row no line has taken, and outside them all one more a side, so a line always has a way past. */
  const free = (row: number) => {
    const used = taken[row]!
    const clear = (x: number) => used.every((item) => Math.abs(item.x - x) >= TRACK)
    const beyond = (from: number, step: number) => {
      let x = from + step
      while (!clear(x)) x += step
      return x
    }
    return [beyond(lanes[0]!, -TRACK), ...open[row]!.filter(clear), beyond(lanes.at(-1)!, TRACK)]
  }

  const chords: Chord[][] = Array.from({ length: rows.length + 1 }, () => [])
  const taken: { x: number; way: Way }[][] = rows.map(() => [])
  const levels: { row: number; left: number; right: number; way: Way }[] = []
  const place = (way: Way) => {
    for (const { gap, chord } of chordsOf(way, center)) chords[gap]!.push(chord)
    way.lanes.forEach((x, i) => taken[way.gap + i]!.push({ x, way }))
  }
  const lift = (way: Way) => {
    for (const { gap } of chordsOf(way, center)) chords[gap] = chords[gap]!.filter((chord) => chord.way !== way)
    way.lanes.forEach((_, i) => (taken[way.gap + i] = taken[way.gap + i]!.filter((item) => item.way !== way)))
  }

  /** The cheapest way for one edge past the lines already down: row by row, each open lane reached from the best of the lanes before it. */
  const best = (edge: EdgeInput): Way => {
    const [s, t] = [at.get(edge.source)!, at.get(edge.target)!]
    const flipped = s.row > t.row
    const [upper, lower] = flipped ? [edge.target, edge.source] : [edge.source, edge.target]
    const [u, l] = [at.get(upper)!, at.get(lower)!]
    if (u.row === l.row) {
      const [left, right] = u.box.x < l.box.x ? [u.box, l.box] : [l.box, u.box]
      const between = rows[u.row]!.boxes.some(([, box]) => box.x > left.x && box.x < right.x)
      if (!between && u.box !== l.box) return { edge, upper, lower, flipped, level: true, from: "bottom", to: "top", gap: u.row, lanes: [] }
    }
    const ends = chords.map((list): Ends => Float64Array.from(list.flatMap(({ a, b }) => [around(a), around(b)])))
    const along = (a: { x: number }, b: { x: number }) => Math.abs(a.x - b.x) + (Math.abs(a.x - b.x) > 1 ? TURN : 0)
    let found: { way: Way; cost: number } | undefined
    for (const from of ["bottom", "top"] as const) {
      for (const to of ["top", "bottom"] as const) {
        const first = from === "bottom" ? u.row + 1 : u.row
        const last = to === "top" ? l.row : l.row + 1
        if (last < first) continue
        // Leaving by the far side, or coming in by it, is a way round, not the way there.
        const extra = (from === "top" && u.row !== l.row ? 2 * TURN : 0) + (to === "bottom" && u.row !== l.row ? 2 * TURN : 0)
        let reached = [{ x: center(upper), top: from === "bottom", cost: extra, lanes: [] as number[] }]
        for (let gap = first; gap < last; gap++) {
          const height = rows[gap]!.h
          reached.sort((a, b) => a.cost - b.cost)
          reached = free(gap).map((x) => {
            const through = levels.filter((level) => level.row === gap && x > level.left && x < level.right).length
            const place = around({ x, top: false })
            let least = reached[0]!
            let cost = Infinity
            for (const state of reached) {
              if (state.cost >= cost) break
              const reach = state.cost + along(state, { x })
              // Crossings only add to a way that already costs more than the best.
              if (reach >= cost) continue
              const total = reach + CROSSING * crossed(ends[gap]!, around(state), place)
              if (total < cost) [least, cost] = [state, total]
            }
            return { x, top: true, cost: cost + height / 4 + through * CROSSING, lanes: [...least.lanes, x] }
          })
        }
        for (const state of reached) {
          const end = { x: center(lower), top: to === "bottom" }
          const cost = state.cost + along(state, end) + CROSSING * crossed(ends[last]!, around(state), around(end))
          if (!found || cost < found.cost) found = { cost, way: { edge, upper, lower, flipped, from, to, gap: first, lanes: state.lanes } }
        }
      }
    }
    return found!.way
  }

  const span = (edge: EdgeInput) => Math.abs(at.get(edge.source)!.row - at.get(edge.target)!.row) * 1e4 + Math.abs(center(edge.source) - center(edge.target))
  const ways: Way[] = []
  for (const group of [edges, waiting]) {
    const order = group.filter((edge) => at.has(edge.source) && at.has(edge.target) && edge.source !== edge.target).sort((a, b) => span(a) - span(b))
    const mine = order.map((edge) => {
      const way = best(edge)
      if (way.level) {
        const [a, b] = [at.get(way.upper)!, at.get(way.lower)!].sort((x, y) => x.box.x - y.box.x) as [{ row: number; box: Box }, { row: number; box: Box }]
        levels.push({ row: a.row, left: a.box.x + a.box.w, right: b.box.x, way })
      }
      place(way)
      return way
    })
    for (let pass = 0; pass < 2; pass++) {
      mine.forEach((old, i) => {
        if (old.level) return
        lift(old)
        place((mine[i] = best(old.edge)))
      })
    }
    ways.push(...mine)
  }
  return ways
}

/** One line's run along a gap once its ends are set: which way it leaves at each end, and the track it takes. */
interface Run {
  way: Way
  index: number
  a: Chord["a"]
  b: Chord["a"]
  track: number
}

/** Each end's x on its box: under the lane or box it heads for where it can be, in the order that keeps lines from crossing at the box. */
function portsOf(ways: readonly Way[], boxes: ReadonlyMap<string, Box>): Map<string, number> {
  const sides = new Map<string, { key: string; box: Box; want: number; rank: number }[]>()
  const attach = (id: string, side: string, key: string, next: number | Box, sign: number) => {
    const box = boxes.get(id)!
    const low = box.x + PORT_INSET
    const high = box.x + box.w - PORT_INSET
    // Two boxes that overlap from above meet halfway along what they share; any other end leans toward where its line goes.
    const target = typeof next === "number" ? next : Math.max(box.x, next.x) < Math.min(box.x + box.w, next.x + next.w) ? (Math.max(box.x, next.x) + Math.min(box.x + box.w, next.x + next.w)) / 2 : middle(next)
    const want = Math.min(high, Math.max(low, target))
    const list = sides.get(`${id}:${side}`) ?? []
    list.push({ key, box, want, rank: typeof next === "number" ? next + sign * 0.1 : middle(next) })
    sides.set(`${id}:${side}`, list)
  }
  for (const way of ways) {
    if (way.level) continue
    attach(way.upper, way.from, `${way.edge.id}:upper`, way.lanes[0] ?? boxes.get(way.lower)!, 1)
    attach(way.lower, way.to, `${way.edge.id}:lower`, way.lanes.at(-1) ?? boxes.get(way.upper)!, -1)
  }
  const ports = new Map<string, number>()
  for (const list of sides.values()) {
    list.sort((a, b) => a.want - b.want || a.rank - b.rank)
    const { box } = list[0]!
    const room = box.w - 2 * PORT_INSET
    const gap = Math.min(PORT_GAP, list.length > 1 ? room / (list.length - 1) : 0)
    const xs = list.map((item) => item.want)
    for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i]!, xs[i - 1]! + gap)
    const over = Math.max(0, xs.at(-1)! - (box.x + box.w - PORT_INSET))
    if (over) for (let i = xs.length - 1, limit = xs.at(-1)! - over; i >= 0; i--, limit -= gap) xs[i] = Math.min(xs[i]!, limit)
    // Ends pushed apart from one wish sit around it, not to its right.
    const drift = xs.reduce((sum, x, i) => sum + x - list[i]!.want, 0) / xs.length
    const shift = Math.max(box.x + PORT_INSET - xs[0]!, -drift)
    list.forEach((item, i) => ports.set(item.key, drift > 0 ? xs[i]! + Math.min(0, shift) : xs[i]!))
  }
  return ports
}

/** How badly run `i` reads drawn over run `j`: the crossings between them, and any stretch their ends would share. */
function over(i: Run, j: Run): number {
  const span = (run: Run) => [Math.min(run.a.x, run.b.x), Math.max(run.a.x, run.b.x)] as const
  const [iLow, iHigh] = span(i)
  const [jLow, jHigh] = span(j)
  let cost = 0
  for (const end of [i.a, i.b]) if (!end.top && end.x > jLow && end.x < jHigh) cost += 1
  for (const end of [j.a, j.b]) if (end.top && end.x > iLow && end.x < iHigh) cost += 1
  for (const a of [i.a, i.b]) for (const b of [j.a, j.b]) if (!a.top && b.top && Math.abs(a.x - b.x) < TRACK / 2) cost += 3
  return cost
}

/** The runs along each gap, each on the track that keeps it clear of the runs it overlaps with the fewest crossings. */
function runsOf(rows: readonly Row[], ways: readonly Way[], boxes: ReadonlyMap<string, Box>): { runs: Run[][]; tracks: number[] } {
  const ports = portsOf(ways, boxes)
  const runs: Run[][] = Array.from({ length: rows.length + 1 }, () => [])
  for (const way of ways) {
    chordsOf(way, () => 0).forEach(({ gap, chord }, index, all) => {
      const a = index === 0 ? { ...chord.a, x: ports.get(`${way.edge.id}:upper`)! } : chord.a
      const b = index === all.length - 1 ? { ...chord.b, x: ports.get(`${way.edge.id}:lower`)! } : chord.b
      runs[gap]!.push({ way, index, a, b, track: 0 })
    })
  }
  const tracks = runs.map((list) => {
    const level = list.filter((run) => Math.abs(run.a.x - run.b.x) > 1)
    // Each run in turn goes to the place in the order where it crosses least, until none has a better one.
    const worse = new Map(level.map((run) => [run, new Map(level.map((other) => [other, over(run, other) - over(other, run)]))]))
    for (let round = 0, moved = true; moved && round < level.length; round++) {
      moved = false
      for (const run of [...level]) {
        const at = level.indexOf(run)
        const rest = level.filter((other) => other !== run)
        // What the run costs above every other, then as each one goes above it instead.
        let cost = 0
        const costs = [0, ...rest.map((other) => (cost -= worse.get(run)!.get(other)!))]
        const best = Math.min(...costs)
        if (costs[at]! <= best) continue
        rest.splice(costs.indexOf(best), 0, run)
        level.splice(0, level.length, ...rest)
        moved = true
      }
    }
    const apart = (i: Run, j: Run) => Math.max(i.a.x, i.b.x) + TRACK < Math.min(j.a.x, j.b.x) || Math.max(j.a.x, j.b.x) + TRACK < Math.min(i.a.x, i.b.x)
    level.forEach((run, i) => (run.track = Math.max(0, ...level.slice(0, i).map((other) => (apart(run, other) ? 0 : other.track + 1)))))
    return level.length ? Math.max(...level.map((run) => run.track)) + 1 : 0
  })
  return { runs, tracks }
}

/** The room each gap needs for its tracks, over the first row, between rows and under the last. */
export function laneGaps(boxes: ReadonlyMap<string, Box>, edges: readonly EdgeInput[], waiting: readonly EdgeInput[] = []): number[] {
  const rows = rowsOf(boxes)
  const pitch = edges.some((edge) => edge.label) ? LABEL_TRACK : TRACK
  return runsOf(rows, plan(rows, edges, waiting), boxes).tracks.map((count) => (count ? GAP_TOP + (count - 1) * pitch + GAP_BOTTOM : 0))
}

/** A path through the corners with each one rounded. */
function rounded(corners: readonly Point[]): string {
  return corners
    .map((point, i) => {
      if (i === 0) return `M${point.x},${point.y}`
      const next = corners[i + 1]
      if (!next) return `L${point.x},${point.y}`
      const before = corners[i - 1]!
      const toward = (to: Point) => {
        const length = Math.hypot(to.x - point.x, to.y - point.y) || 1
        const r = Math.min(CORNER, length / 2)
        return `${point.x + ((to.x - point.x) / length) * r},${point.y + ((to.y - point.y) / length) * r}`
      }
      return `L${toward(before)} Q${point.x},${point.y} ${toward(next)}`
    })
    .join(" ")
}

function sample(corners: readonly Point[]): Point[] {
  return corners.slice(1).flatMap((to, i) => {
    const from = corners[i]!
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / SAMPLE))
    return Array.from({ length: steps }, (_, k) => ({ x: from.x + ((to.x - from.x) * (k + 0.5)) / steps, y: from.y + ((to.y - from.y) * (k + 0.5)) / steps }))
  })
}

/** Routes every edge through the lanes and gaps between rows of boxes, `waiting` ones around the rest. `obstacles` are boxes no edge label covers, such as a band's label. */
export function routeLanes(boxes: ReadonlyMap<string, Box>, edges: readonly EdgeInput[], measure: (text: string) => number, { obstacles = [], waiting = [] }: { obstacles?: readonly Box[]; waiting?: readonly EdgeInput[] } = {}): RoutedEdge[] {
  const rows = rowsOf(boxes)
  if (!rows.length) return []
  const ways = plan(rows, edges, waiting)
  const { runs, tracks } = runsOf(rows, ways, boxes)
  const pitch = edges.some((edge) => edge.label) ? LABEL_TRACK : TRACK
  const trackY = (gap: number, track: number) => {
    const count = tracks[gap]!
    if (gap === 0) return rows[0]!.y - GAP_BOTTOM - (count - 1 - track) * pitch
    const top = rows[gap - 1]!.y + rows[gap - 1]!.h
    if (gap === rows.length) return top + GAP_TOP + track * pitch
    const room = rows[gap]!.y - top - GAP_TOP - GAP_BOTTOM
    const step = count > 1 ? Math.min(pitch, room / (count - 1)) : 0
    return top + GAP_TOP + (room - step * (count - 1)) / 2 + track * step
  }
  const levels = new Map<string, number>()
  const cornersOf = (way: Way): Point[] => {
    const [upper, lower] = [boxes.get(way.upper)!, boxes.get(way.lower)!]
    if (way.level) {
      const key = [way.upper, way.lower].sort().join(" ")
      const nth = levels.get(key) ?? 0
      levels.set(key, nth + 1)
      const y = upper.y + upper.h / 2 + nth * TRACK * 1.5
      return upper.x < lower.x ? [{ x: upper.x + upper.w, y }, { x: lower.x, y }] : [{ x: upper.x, y }, { x: lower.x + lower.w, y }]
    }
    const mine = runs.flatMap((list, gap) => list.filter((run) => run.way === way).map((run) => ({ gap, run })))
    const corners: Point[] = [{ x: mine[0]!.run.a.x, y: way.from === "bottom" ? upper.y + upper.h : upper.y }]
    for (const { gap, run } of mine) {
      if (Math.abs(run.a.x - run.b.x) <= 1) continue
      const y = trackY(gap, run.track)
      corners.push({ x: run.a.x, y }, { x: run.b.x, y })
    }
    corners.push({ x: mine.at(-1)!.run.b.x, y: way.to === "top" ? lower.y : lower.y + lower.h })
    return way.flipped ? corners.reverse() : corners
  }
  const drawn = ways.map((way) => {
    const corners = cornersOf(way)
    return { edge: way.edge, corners, points: sample(corners) }
  })

  const nodeBoxes = [...boxes.values()]
  const placed: Box[] = []
  return drawn.map(({ edge, corners, points }, at) => {
    const bounds = boundsOf([...corners.map((point) => ({ ...point, w: 0, h: 0 }))])
    const route = { id: edge.id, path: rounded(corners), points }
    const extent = { x: bounds.left, y: bounds.top, w: bounds.right - bounds.left, h: bounds.bottom - bounds.top }
    if (!edge.label) return { ...route, extent }
    const w = Math.ceil(measure(edge.label)) + LABEL_PADDING_X
    const h = LABEL_HEIGHT
    // Halfway along the longest straight stretch first, where a label reads as that line's name.
    const stretches = corners
      .slice(1)
      .map((to, i) => ({ from: corners[i]!, to, length: Math.hypot(to.x - corners[i]!.x, to.y - corners[i]!.y) }))
      .sort((a, b) => b.length - a.length)
    const stops = [0.5, 0.35, 0.65, 0.2, 0.8].flatMap((t) => stretches.map(({ from, to }) => ({ x: from.x + (to.x - from.x) * t - w / 2, y: from.y + (to.y - from.y) * t - h / 2, w, h })))
    const clear = stops.filter((stop) => !placed.some((other) => intersects(stop, other, 6)) && !nodeBoxes.some((box) => intersects(stop, box, 6)) && !obstacles.some((box) => intersects(stop, box, 6)))
    const box = clear.find((stop) => !drawn.some((other, i) => i !== at && other.points.some((point) => inside(point, stop)))) ?? clear[0] ?? stops[0]!
    placed.push(box)
    const all = boundsOf([extent, box])
    return { ...route, extent: { x: all.left, y: all.top, w: all.right - all.left, h: all.bottom - all.top }, label: { x: box.x + w / 2, y: box.y + h / 2, w, h, lines: [edge.label] } }
  })
}

/** How many times the drawn lines cross each other: each stretch where one meets another counts once. */
export function lineCrossings(routes: readonly RoutedEdge[]): number {
  // Squares of 4 units, numbered across a plane no map reaches the edge of.
  const cell = (point: Point) => Math.floor(point.x / 4) + 5000 + (Math.floor(point.y / 4) + 5000) * 100000
  const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => dx + dy * 100000))
  // Each line's own squares and those beside them.
  const reach = routes.map((route) => {
    const cells = new Set<number>()
    for (const point of route.points) for (const step of near) cells.add(cell(point) + step)
    return cells
  })
  const cells = routes.map((route) => route.points.map(cell))
  let count = 0
  routes.forEach((a, i) => {
    for (let j = i + 1; j < routes.length; j++) {
      if (!intersects(a.extent, routes[j]!.extent)) continue
      let touching = false
      for (const at of cells[i]!) {
        const now = reach[j]!.has(at)
        if (now && !touching) count++
        touching = now
      }
    }
  })
  return count
}
