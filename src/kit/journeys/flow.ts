import type { Journey, JourneyGraph, JourneyPin, JourneyScreen, JourneyTransition } from "../../types/review"
import { intersects, type Box } from "../canvas/geometry"

/*
  Journey layout and callout placement. Screens flow left to right in the
  order a person meets them (shortest path from the first screen), and wrap
  into as many columns as the canvas fits at full size, so the canvas stays
  legible on any width instead of shrinking one long row to a strip of
  thumbnails. Branches stack under their sibling; exits sit in the column
  after the screen they leave from.
*/

export const NODE = { w: 400, h: 296 }
const ENDPOINT = { w: 260, h: 72 }
export const GAP_X = 170
const GAP_STACK = 96
const GAP_ROW = 132
const PADDING = 24
export const LABEL_MAX_WIDTH = 150

export interface JourneyLayout {
  boxes: Map<string, Box>
  screens: JourneyScreen[]
  transitions: JourneyTransition[]
  endpoints: { id: string; label: string }[]
  columns: number
}

/** How many screen columns fit in `width` px at full size, at least one. */
export function columnsFor(width: number): number {
  return Math.max(1, Math.floor((width - 2 * PADDING + GAP_X) / (NODE.w + GAP_X)))
}

export function layoutJourney(graph: JourneyGraph, journey: Journey, maxColumns: number): JourneyLayout {
  const screenIds = new Set(journey.screenIds)
  const screens = journey.screenIds.flatMap((id) => graph.screens.find((screen) => screen.id === id) ?? [])
  const transitions = graph.transitions.filter((transition) => screenIds.has(transition.source))
  const endpoints = (graph.endpoints ?? []).filter((endpoint) => transitions.some((transition) => transition.target === endpoint.id))

  const depth = new Map<string, number>()
  const first = journey.screenIds[0]
  if (first) {
    depth.set(first, 0)
    const queue = [first]
    while (queue.length) {
      const id = queue.shift() as string
      for (const transition of transitions) {
        if (transition.source !== id || !screenIds.has(transition.target) || depth.has(transition.target)) continue
        depth.set(transition.target, (depth.get(id) ?? 0) + 1)
        queue.push(transition.target)
      }
    }
  }
  const unreached = Math.max(0, ...depth.values()) + 1
  const stacks = new Map<number, { id: string; w: number; h: number }[]>()
  const push = (column: number, item: { id: string; w: number; h: number }) => stacks.set(column, [...(stacks.get(column) ?? []), item])
  for (const screen of screens) push(depth.get(screen.id) ?? unreached, { id: screen.id, ...NODE })
  for (const endpoint of endpoints) {
    const source = transitions.find((transition) => transition.target === endpoint.id)?.source ?? ""
    push((depth.get(source) ?? unreached) + 1, { id: endpoint.id, ...ENDPOINT })
  }

  const lastColumn = Math.max(0, ...stacks.keys())
  const columns = Math.min(maxColumns, lastColumn + 1)
  const boxes = new Map<string, Box>()
  let rowTop = PADDING
  for (let row = 0; row * columns <= lastColumn; row++) {
    let rowHeight = 0
    for (let slot = 0; slot < columns; slot++) {
      let y = rowTop
      for (const item of stacks.get(row * columns + slot) ?? []) {
        boxes.set(item.id, { x: PADDING + slot * (NODE.w + GAP_X) + (NODE.w - item.w) / 2, y, w: item.w, h: item.h })
        y += item.h + GAP_STACK
      }
      rowHeight = Math.max(rowHeight, y - GAP_STACK - rowTop)
    }
    rowTop += rowHeight + GAP_ROW
  }
  return { boxes, screens, transitions, endpoints, columns }
}

export interface PlacedCallout {
  pin: JourneyPin
  number: number
  /** Badge center, in px of the rendered screenshot. */
  badge: { x: number; y: number }
  /** The exact point the callout is about, when the badge sits away from it. A leader line joins them. */
  point?: { x: number; y: number }
}

export const BADGE = 18
const POINT_CLEARANCE = 10
const OFFSETS: [number, number][] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [0, -1.4],
  [-1.4, 0],
  [1.4, 0],
  [0, 1.4],
]

/**
 * A pin with a region already has its marker placed clear of the text (the
 * Track 2 packs do this), so its badge sits where the data says. A bare point
 * gets nothing drawn on it: its badge sits a short way off, on the first side
 * that stays inside the image and clear of every other badge and point, and
 * a leader line points back at it.
 */
export function placeCallouts(pins: readonly JourneyPin[], width: number, height: number): PlacedCallout[] {
  const at = (x: number, y: number) => ({ x: (x / 100) * width, y: (y / 100) * height })
  const square = (point: { x: number; y: number }, size: number): Box => ({ x: point.x - size / 2, y: point.y - size / 2, w: size, h: size })
  const taken: Box[] = pins.filter((pin) => !pin.region).map((pin) => square(at(pin.x, pin.y), POINT_CLEARANCE))
  return pins.map((pin, index) => {
    if (pin.region) {
      const badge = at(pin.x, pin.y)
      taken.push(square(badge, BADGE))
      return { pin, number: index + 1, badge, point: pin.target ? at(pin.target.x, pin.target.y) : undefined }
    }
    const point = at(pin.x, pin.y)
    const distance = BADGE * 1.35
    const candidates = OFFSETS.map(([dx, dy]) => ({ x: point.x + dx * distance, y: point.y + dy * distance }))
    const inside = (spot: { x: number; y: number }) =>
      spot.x >= BADGE / 2 && spot.y >= BADGE / 2 && spot.x <= width - BADGE / 2 && spot.y <= height - BADGE / 2
    const clear = (spot: { x: number; y: number }) => !taken.some((box) => intersects(square(spot, BADGE), box, 2))
    const badge = candidates.find((spot) => inside(spot) && clear(spot)) ?? candidates.find(inside) ?? candidates[0] ?? point
    taken.push(square(badge, BADGE))
    return { pin, number: index + 1, badge, point }
  })
}
