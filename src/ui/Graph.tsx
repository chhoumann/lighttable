import { Maximize2, Minus, Plus } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import type { Status } from "../model.ts"
import { SIGNS, type Change } from "./atlas"
import { act } from "./context"
import { layoutGraph, pathOf, PORT, rankByZone, type Layout, type LayoutOptions } from "./graph.ts"
import { textWidth, wrapText } from "./measure.ts"
import { useWidth } from "./scale"

/*
  Draws boxes and the arrows between them. What a figure hides or dims still
  takes its place in the layout, so switching between two views of one
  system moves nothing.
*/

export interface GraphNode {
  id: string
  label: string
  /** A quieter line under the label. */
  sub?: string
  zone?: string
  change?: Change
  status?: Status
  hidden?: boolean
  dim?: boolean
  /** A state's place in its lifecycle, drawn as a dot before it or a second outline. */
  start?: boolean
  end?: boolean
}

export interface GraphLink {
  from: string
  to: string
  label?: string
  /** What a screen reader hears after the two ends. */
  name?: string
  /** Whether evidence backs it. Drawn in full ink with an underlined label, as a claim in prose is. */
  proven?: boolean
  change?: Change
  status?: Status
  hidden?: boolean
  dim?: boolean
}

const LINE = 18
const SUB_LINE = 16
const LABEL_LINE = 16
const PAD = 28
const BAND = { head: 32, foot: 18, gap: 48 }
/** On a phone an arrow into a band's first box passes under its name, and shows again below it. */
const NARROW_BAND = { ...BAND, head: 42, foot: 26 }
const LOOP = 30
/** How far a drawing may shrink with its smallest text still over 10px. */
const READABLE = 0.86

/** An arrow's label with its size, or none. */
function labelOf(link: GraphLink, most: number, signed: boolean) {
  if (!link.label) return undefined
  const lines = wrapText(link.label, most, 12)
  return { lines, width: Math.max(...lines.map((line) => textWidth(line, 12))) + (signed ? 24 : 12), height: lines.length * LABEL_LINE + 2 }
}

export function Graph({ name, shape = "box", nodes: allNodes, links: allLinks, zones: allZones = [], signed, picked, onNode, onLink }: {
  name: string
  shape?: "box" | "state"
  nodes: GraphNode[]
  links: GraphLink[]
  /** The bands, top to bottom. Every node is then in one. */
  zones?: string[]
  /** Keeps room for a change's sign everywhere, since which parts have one depends on the view. */
  signed: boolean
  picked?: string
  onNode: (id: string, from: Element) => void
  /** Undefined for an arrow with nothing more to say. */
  onLink: (index: number) => ((from: Element) => void) | undefined
}) {
  const [frame, width] = useWidth<HTMLDivElement>(900)
  const arrow = useId()
  const narrow = width < 560
  const pad = narrow ? 12 : PAD
  const room = width - 2 * pad
  // On a phone a hidden part gives up its place: a hole there is most of a screen.
  const nodes = allNodes.filter((node) => !narrow || !node.hidden)
  const links = allLinks.map((link, index) => ({ ...link, index })).filter((link) => !narrow || !link.hidden)
  const zones = allZones.filter((zone) => nodes.some((node) => node.zone === zone))
  const band = narrow ? NARROW_BAND : BAND
  const margin = narrow ? 20 : 28
  // A box is never narrower than its longest word, up to what a path or a name in code can take.
  const words = nodes.flatMap((node) => node.label.split(/\s+/)).map((word) => textWidth(word, 13.5) + margin + (signed ? 16 : 0))
  const box = Math.max(narrow ? (shape === "state" ? 104 : 128) : shape === "state" ? 156 : 180, Math.min(narrow ? 150 : 220, Math.ceil(Math.max(...words))))
  const inner = box - margin
  const drawn = nodes.map((node) => ({ ...node, lines: wrapText(node.label, inner - (signed ? 16 : 0), 13.5), subs: node.sub ? wrapText(node.sub, inner, 12) : [] }))
  const tall = Math.max(...drawn.map((node) => 22 + node.lines.length * LINE + node.subs.length * SUB_LINE))
  const loops = new Map(nodes.map((node) => [node.id, links.flatMap((link, i) => (link.from === node.id && link.to === node.id ? [i] : []))]))
  // A phone lays each view out anew, so only a label with a sign needs the room.
  const signsRoom = (link: GraphLink) => (narrow ? link.change !== undefined : signed)
  const key = JSON.stringify([drawn.map((node) => [node.id, node.zone, node.lines, node.subs]), links.map((link) => [link.from, link.to, link.label, signsRoom(link)]), zones])

  const { layout, down, bands, labels } = useMemo(() => {
    const across = links.map((link) => labelOf(link, narrow ? 84 : 132, signsRoom(link)))
    const beside = (id: string, down: boolean) => {
      const own = loops.get(id)!.map((i) => across[i])
      if (!own.length) return 0
      return LOOP + (down ? Math.max(...own.map((label) => label?.width ?? 0)) : own.reduce((sum, label) => sum + (label?.height ?? 0), 0))
    }
    const lay = (down: boolean, labels: typeof across, options: LayoutOptions) => layoutGraph(
      nodes.map((node) => ({ id: node.id, breadth: down ? box : tall, [down ? "after" : "before"]: beside(node.id, down) })),
      links.map(({ from, to }, i) => ({ from, to, ...(labels[i] && { label: down ? { main: labels[i].height, cross: labels[i].width } : { main: labels[i].width, cross: labels[i].height } }) })),
      down ? tall : box, options,
    )
    if (zones.length) {
      const placed = nodes.map((node) => ({ id: node.id, zone: node.zone! }))
      let best: { layout: Layout; bands: ReturnType<typeof rankByZone>["bands"] } | undefined
      // Two neighbors have a label's width between them, and never more than an arrow each way.
      const roomFor = (left: string[], right: string[]) => {
        const own = links.flatMap((link, i) => ((link.from === left.at(-1) && link.to === right[0]) || (link.to === left.at(-1) && link.from === right[0]) ? [across[i]?.width ?? 0] : []))
        const gap = Math.max(56, ...own.map((width) => width + 18))
        return own.length <= 2 && (left.length + right.length) * box + (left.length + right.length - 2) * 56 + gap <= room ? gap : undefined
      }
      // As many boxes to a row as stay readable. Fewer make a taller map, never a smaller one.
      for (let most = Math.max(...zones.map((zone) => placed.filter((node) => node.zone === zone).length)); most > 0; most--) {
        const { rank, blocks, bands } = rankByZone(placed, links, zones, most, roomFor)
        const between = Math.max(band.gap, ...across.map((label) => (label?.height ?? 0) + 14))
        const gap = (layer: number) => (bands.some(({ last }) => last === layer) ? band.foot + between + band.head : 58)
        const clear = (layer: number) => (bands.some(({ last }) => last === layer) ? [band.foot - 6, band.head - 6] as const : [0, 0] as const)
        for (const { apart, slim } of narrow ? [{ apart: 20, slim: true }] : [{ apart: 72, slim: false }, { apart: 26, slim: false }, { apart: 26, slim: true }]) {
          const layout = lay(true, across, { gap, clear, apart, slim, rank, blocks })
          if (!best || (best.layout.breadth * READABLE > room && layout.breadth < best.layout.breadth)) best = { layout, bands }
        }
        if (best!.layout.breadth * READABLE <= room) break
      }
      return { ...best!, down: true, labels: across }
    }
    // The flow runs across the page while the names stay readable, and down it when that would shrink them. Across it, a label has all its words on one line, and its arrow a line of that height to itself.
    const level = links.map((link) => labelOf(link, 200, signsRoom(link)))
    const flat = lay(false, level, { port: level.some(Boolean) ? LABEL_LINE + 4 : PORT })
    return room / flat.length >= READABLE ? { layout: flat, down: false, bands: [], labels: level } : { layout: lay(true, across, { gap: 62, slim: narrow }), down: true, bands: [], labels: across }
  }, [key, width])

  const size = down ? { w: layout.breadth, h: layout.length } : { w: layout.length, h: layout.breadth }
  const fit = Math.max(0.6, Math.min(1, room / size.w))
  const [head, foot] = zones.length ? [band.head, band.foot] : [PAD + 14, PAD]
  const height = Math.ceil(size.h * fit + (head + foot) * (zones.length ? fit : 1))
  const across = size.w * fit
  const home = { k: fit, x: across > room ? pad : (width - across) / 2, y: head * (zones.length ? fit : 1) }
  const [moved, setView] = useState<typeof home>()
  const view = moved ?? home
  useEffect(() => setView(undefined), [width])
  const zoom = (by: number) => {
    const k = Math.min(2.5, Math.max(0.3, view.k * by))
    setView({ k, x: width / 2 - ((width / 2 - view.x) * k) / view.k, y: height / 2 - ((height / 2 - view.y) * k) / view.k })
  }
  const drag = useRef<{ x: number; y: number; view: typeof home; far: boolean }>(undefined)

  // A map in bands always shows whole, at a size to read. Any other may be too large for that, and then moves and zooms.
  const movable = !zones.length || fit < 0.7

  const [over, setOver] = useState<string>()
  const [overLink, setOverLink] = useState<number>()
  const focus = over ?? (nodes.some((node) => node.id === picked && !node.hidden) ? picked : undefined)
  const near = (link: GraphLink) => focus === undefined || link.from === focus || link.to === focus
  const lit = (id: string) => focus === undefined || id === focus || links.some((link) => !link.hidden && near(link) && (link.from === id || link.to === id))
  /** The box of a node, in the drawing's own x and y. */
  const place = (id: string) => {
    const at = layout.nodes.get(id)!
    return down ? { x: at.cross, y: at.main, w: at.breadth, h: at.length } : { x: at.main, y: at.cross, w: at.length, h: at.breadth }
  }
  /** The top of a band's first row and the foot of its last. */
  const span = (zone: string) => {
    const rows = nodes.filter((node) => node.zone === zone).map((node) => layout.nodes.get(node.id)!.main)
    return [Math.min(...rows), Math.max(...rows) + tall] as const
  }
  /** An arrow's path, and the middle of its label. */
  const trace = (i: number): { d: string; at?: { x: number; y: number } } => {
    const { from: start, to } = links[i]!
    const [route, label, from] = [layout.routes[i]!, labels[i], place(start)]
    if (route.hops.length) return { d: pathOf(route.hops, down), at: route.label && (down ? { x: route.label.cross, y: route.label.main } : { x: route.label.main, y: route.label.cross }) }
    if (route.beside) {
      const target = place(to)
      const right = target.x > from.x
      const pair = links.flatMap((link, k) => ((link.from === start && link.to === to) || (link.from === to && link.to === start) ? [k] : []))
      // One arrow has its label above it. Of two, the second is below the first, and so is its label.
      const second = pair.indexOf(i) === 1
      const y = from.y + from.h / 2 + (pair.length > 1 ? (second ? 7 : -7) : 0)
      const [x1, x2] = [right ? from.x + from.w : from.x, right ? target.x : target.x + target.w]
      return { d: `M${x1},${y} H${x2}`, at: label && { x: (x1 + x2) / 2, y: y + (second ? 1 : -1) * (label.height / 2 + 3) } }
    }
    const own = loops.get(start)!
    const nth = own.indexOf(i)
    if (down) {
      const middle = from.y + from.h / 2
      return { d: `M${from.x + from.w},${middle - 9} c26,-10 26,28 0,18`, at: label && { x: from.x + from.w + LOOP - 6 + label.width / 2, y: middle + (nth - (own.length - 1) / 2) * label.height } }
    }
    const middle = from.x + from.w / 2
    return { d: `M${middle - 9},${from.y} c-10,-26 28,-26 18,0`, at: label && { x: middle, y: from.y - LOOP + 4 - label.height / 2 - nth * label.height } }
  }
  const end = `url(#${arrow})`
  /** What an arrow's line and its label both show. */
  const marks = (link: (typeof links)[number], i: number) => ({
    "data-edge": link.proven ? "verified" : "author-drawn", "data-status": link.status, "data-change": link.change, "data-dim": link.dim || !near(link) || undefined, "data-picked": picked === `${link.index}` || undefined, "data-over": (overLink === i && onLink(link.index) !== undefined) || undefined,
  })

  return (
    <div ref={frame} className="lt-map" data-zoned={zones.length > 0 || undefined} data-changes={signed || undefined} data-shape={shape} style={{ height }}>
      <svg
        width={width} height={height} role="group" aria-label={name} data-moved={moved ? "" : undefined} data-still={!movable || undefined}
        onPointerDown={(event) => { if (movable) drag.current = { x: event.clientX, y: event.clientY, view, far: false } }}
        onPointerMove={(event) => {
          const from = drag.current
          if (!from || !event.buttons) return
          const [dx, dy] = [event.clientX - from.x, event.clientY - from.y]
          if (!from.far && Math.hypot(dx, dy) < 5) return
          if (!from.far) event.currentTarget.setPointerCapture(event.pointerId)
          from.far = true
          setView({ ...from.view, x: from.view.x + dx, y: from.view.y + dy })
        }}
        // A drag that ends on a node pans; it does not open the node.
        onClickCapture={(event) => { if (drag.current?.far) event.stopPropagation(); drag.current = undefined }}
      >
        <defs><marker id={arrow} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0.8 L7.5,4 L0,7.2 z" fill="context-stroke" /></marker></defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {bands.map(({ zone }) => {
            const [top, foot] = span(zone)
            return <rect key={zone} className="lt-band" data-zone={zone} x={-home.x / fit} y={top - band.head} width={width / fit} height={foot + band.foot + band.head - top} rx="12" />
          })}
          {/* Every line before any label, so none runs through a word. */}
          {links.map((link, i) => {
            if (link.hidden) return null
            const reversed = layout.routes[i]!.reversed
            return <path key={i} className="lt-line" {...marks(link, i)} d={trace(i).d} markerStart={reversed ? end : undefined} markerEnd={reversed ? undefined : end} />
          })}
          {links.map((link, i) => {
            if (link.hidden) return null
            const [label, { d, at }] = [labels[i], trace(i)]
            const run = onLink(link.index)
            return (
              <g
                key={i} className="lt-edge" {...marks(link, i)} data-claim={link.status} onPointerEnter={() => setOverLink(i)} onPointerLeave={() => setOverLink(undefined)}
                aria-label={`${link.from} to ${link.to}${link.label ? `, ${link.label}` : ""}${link.name ? `, ${link.name}` : ""}`} {...(run ? act(run) : { role: "img" })}
              >
                <path className="lt-hit" d={d} />
                {label && at && <g className="lt-edge-label">
                  <rect x={at.x - label.width / 2} y={at.y - label.height / 2} width={label.width} height={label.height} rx="5" />
                  <text textAnchor="middle">{label.lines.map((line, k) => <tspan key={k} x={at.x} y={at.y + 4 + (k - (label.lines.length - 1) / 2) * LABEL_LINE}>{k || !link.change ? line : `${SIGNS[link.change]} ${line}`}</tspan>)}</text>
                </g>}
              </g>
            )
          })}
          {bands.map(({ zone }) => {
            const [x, y] = [-home.x / fit + (narrow ? 10 : 14), span(zone)[0] - band.head + 20]
            return <g key={zone} className="lt-band-name"><rect x={x - 4} y={y - 14} width={textWidth(zone, 12.5) + 10} height="19" rx="4" /><text x={x} y={y}>{zone}</text></g>
          })}
          {drawn.map((node) => {
            if (node.hidden) return null
            const { x, y, w, h } = place(node.id)
            const top = (h - node.lines.length * LINE - node.subs.length * SUB_LINE) / 2 + 13
            const left = narrow ? 10 : 14
            const radius = shape === "state" ? Math.min(18, h / 2) : 8
            return (
              <g
                key={node.id} className="lt-node" data-node={node.id} data-claim={node.status} data-change={node.change} data-dim={node.dim || !lit(node.id) || undefined} data-picked={picked === node.id || undefined} transform={`translate(${x},${y})`}
                aria-label={`${node.label}${node.sub ? `, ${node.sub}` : ""}${node.start ? ", start" : ""}${node.end ? ", end" : ""}${node.change ? `, ${node.change}` : ""}`} aria-pressed={picked === node.id}
                onPointerEnter={() => setOver(node.id)} onPointerLeave={() => setOver(undefined)} {...act((from) => onNode(node.id, from))}
              >
                <rect width={w} height={h} rx={radius} />
                {node.end && <rect className="lt-inset" x="3.5" y="3.5" width={w - 7} height={h - 7} rx={radius - 3} />}
                {node.lines.map((line, i) => <text key={i} x={shape === "state" ? w / 2 : left} y={top + i * LINE} textAnchor={shape === "state" ? "middle" : undefined}>{line}</text>)}
                {node.subs.map((line, i) => <text key={i} className="lt-sub" x={shape === "state" ? w / 2 : left} y={top + node.lines.length * LINE + i * SUB_LINE - 1} textAnchor={shape === "state" ? "middle" : undefined}>{line}</text>)}
                {node.start && <circle className="lt-start" cx={14} cy={h / 2} r="4" />}
                {node.change && <text className="lt-sign" x={w - (narrow ? 10 : 13)} y={top} textAnchor="end" aria-hidden="true">{SIGNS[node.change]}</text>}
              </g>
            )
          })}
        </g>
      </svg>
      {movable && <div className="lt-map-tools">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}><Minus aria-hidden="true" /></button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus aria-hidden="true" /></button>
        <button type="button" aria-label="Reset the view" disabled={!moved} onClick={() => setView(undefined)}><Maximize2 aria-hidden="true" /></button>
      </div>}
    </div>
  )
}
