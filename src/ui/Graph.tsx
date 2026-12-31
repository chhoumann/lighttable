import { ArrowRight, Maximize2, Minus, Plus } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react"
import type { Status } from "../model.ts"
import { SIGNS, type Change } from "./atlas"
import { act } from "./context"
import { cornersOf, layoutGraph, pathOf, PORT, rankByZone, type Layout, type LayoutOptions } from "./graph.ts"
import { textWidth, wrapText } from "./measure.ts"
import { useWidth } from "./scale"

/*
  Draws boxes and the arrows between them. What a figure hides or dims still
  takes its place in the layout, so switching between two views of one
  system moves nothing. Where a drawing would be too small to read, the same
  parts are a list: each box with the arrows that leave it.
*/

interface GraphNode {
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
  /** It carries a change's sign in some view, which its label keeps room for. */
  marked?: boolean
  /** What it says in another view. Room is kept for the longer of the two. */
  other?: string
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
/** The most a label takes before it wraps, for an arrow that runs down the page and one that runs across it. */
const ACROSS = 132
const ALONG = 200
const SUB_LINE = 16
const LABEL_LINE = 16
const PAD = 28
const BAND = { head: 32, foot: 18, gap: 48 }
const LOOP = 30
/** How far a drawing may shrink with its smallest text still over 10px. */
const READABLE = 0.86
/** Narrower than this, one row holds a box and little else. */
const NARROW = 560

/** What a replay says of the evidence behind a part, in the words a citation has for it. A change has the colors to itself, so there it says nothing. */
const replayed = ({ status }: { status?: Status }, signed: boolean) => (signed || !status || status === "fresh" ? "" : `(${status})`)

/** An arrow's label with its size, or none. One without words still has its change to say. */
function labelOf(link: GraphLink, most: number) {
  const [lines, other] = [link.label, link.other].map((text) => (text ? wrapText(text, most, 12) : []))
  if (!lines!.length && !other!.length && !link.marked) return undefined
  return { lines: lines!.length || !link.change ? lines! : [""], width: Math.max(0, ...[...lines!, ...other!].map((line) => textWidth(line, 12))) + (link.marked ? 24 : 12), height: Math.max(1, lines!.length, other!.length) * LABEL_LINE + 2 }
}

/** How wide the plate behind a label is, for what the label says now. */
const wordsOf = (link: GraphLink, lines: string[]) => Math.max(...lines.map((line, i) => textWidth(line, 12) + (!i && link.change ? 12 : 0))) + 10

interface GraphProps {
  name: string
  shape?: "box" | "state"
  nodes: GraphNode[]
  links: GraphLink[]
  /** The bands, top to bottom. Every node is then in one. */
  zones?: string[]
  /** Keeps room for a change's sign everywhere, since which parts have one depends on the view. */
  signed: boolean
  /** Its width, when what holds it knows. Else it measures itself. */
  width?: number
  picked?: string
  onNode: (id: string, from: Element) => void
  /** Undefined for an arrow with nothing more to say. */
  onLink: (index: number) => ((from: Element) => void) | undefined
}

export function Graph(given: GraphProps) {
  const props = {
    ...given,
    nodes: given.nodes.map((node) => ({ ...node, sub: [node.sub, replayed(node, given.signed)].filter(Boolean).join(" ") })),
    links: given.links.map((link) => ({ ...link, label: [link.label, replayed(link, given.signed)].filter(Boolean).join(" ") })),
  }
  const { name, shape = "box", nodes, links, zones = [], signed, picked, onNode, onLink } = props
  const [frame, own] = useWidth<HTMLDivElement>(900)
  const width = props.width ?? own
  const arrow = useId()
  // A band already keeps its boxes off the edge.
  const pad = zones.length ? 20 : PAD
  const room = width - 2 * pad
  // A box is never narrower than its longest word, up to what a path or a name in code can take.
  const words = nodes.flatMap((node) => node.label.split(/\s+/)).map((word) => textWidth(word, 13) + 28 + (signed ? 16 : 0))
  const box = Math.max(shape === "state" ? 156 : 180, Math.min(220, Math.ceil(Math.max(...words))))
  const inner = box - 28
  const drawn = nodes.map((node) => ({ ...node, lines: wrapText(node.label, inner - (signed ? 16 : 0), 13), subs: node.sub ? wrapText(node.sub, inner, 12) : [] }))
  const tall = Math.max(...drawn.map((node) => 22 + node.lines.length * LINE + node.subs.length * SUB_LINE))
  const loops = new Map(nodes.map((node) => [node.id, links.flatMap((link, i) => (link.from === node.id && link.to === node.id ? [i] : []))]))
  const key = JSON.stringify([drawn.map((node) => [node.id, node.zone, node.lines, node.subs]), links.map((link) => [link.from, link.to, [link.label, link.other].sort(), link.marked]), zones, signed])

  const { layout, down, bands } = useMemo(() => {
    const across = links.map((link) => labelOf(link, ACROSS))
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
        const gap = Math.max(56, ...own.map((width) => width + 14))
        return own.length <= 2 && (left.length + right.length) * box + (left.length + right.length - 2) * 56 + gap <= room ? gap : undefined
      }
      // As many boxes to a row as stay readable. Fewer make a taller map, never a smaller one.
      for (let most = Math.max(...zones.map((zone) => placed.filter((node) => node.zone === zone).length)); most > 0; most--) {
        const { rank, blocks, bands } = rankByZone(placed, links, zones, most, roomFor)
        const gap = (layer: number) => (bands.some(({ last }) => last === layer) ? BAND.foot + BAND.gap + BAND.head : 58)
        // Edges turn in the white between two bands, and pass straight through the bands' own edges.
        const clear = (layer: number) => (bands.some(({ last }) => last === layer) ? [BAND.foot, BAND.head] as const : [14, 20] as const)
        for (const apart of [72, 26]) {
          const layout = lay(true, across, { gap, clear, apart, rank, blocks })
          if (!best || (best.layout.breadth * READABLE > room && layout.breadth < best.layout.breadth)) best = { layout, bands }
        }
        if (best!.layout.breadth * READABLE <= room) break
      }
      return { ...best!, down: true }
    }
    // The flow runs across the page while the names stay readable, and down it when that would shrink them. Across it, a label has all its words on one line, and its arrow a line of that height to itself.
    const flat = lay(false, links.map((link) => labelOf(link, ALONG)), { labels: "along", port: links.some((link) => link.label) ? LABEL_LINE + 8 : PORT })
    return room / flat.length >= READABLE ? { layout: flat, down: false, bands: [] } : { layout: lay(true, across, {}), down: true, bands: [] }
  }, [key, width])

  const labels = links.map((link) => labelOf(link, down ? ACROSS : ALONG))
  const size = down ? { w: layout.breadth, h: layout.length } : { w: layout.length, h: layout.breadth }
  const fit = Math.max(0.6, Math.min(1, room / size.w))
  const [head, foot] = zones.length ? [BAND.head, BAND.foot] : [PAD, PAD]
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
  // Undefined unless a finger or the mouse is down, or was until this click.
  const drag = useRef<{ x: number; y: number; view: typeof home; far: boolean }>(undefined)

  // A map in bands always shows whole, at a size to read. Any other may be too large for that, and then moves and zooms.
  const movable = !zones.length && fit < READABLE

  const [over, setOver] = useState<string>()
  const [overLink, setOverLink] = useState<number>()
  const focus = over ?? (nodes.some((node) => node.id === picked && !node.hidden) ? picked : undefined)
  // One part in focus decides what steps back: its neighbors are lit even where the view alone would dim them.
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
  /** The surface a label stands on, which its plate has to match. */
  const inBand = (y: number) => bands.some(({ zone }) => y > span(zone)[0] - BAND.head && y < span(zone)[1] + BAND.foot)
  /** A band's name stands at its left, or at its right when an arrow comes down where it would be. */
  const nameAt = (zone: string) => {
    const y = span(zone)[0] - BAND.head + 20
    const wide = textWidth(zone, 12)
    const [left, right] = [-home.x / fit + 10, (width - home.x) / fit - 10 - wide]
    const passed = (x: number) => layout.routes.some(({ hops }) => cornersOf(hops).some(([main, cross], i, all) => i > 0 && cross > x - 8 && cross < x + wide + 8 && Math.min(main, all[i - 1]![0]) < y + 5 && Math.max(main, all[i - 1]![0]) > y - 14))
    return { x: passed(left) && !passed(right) ? right : left, y }
  }
  /** What an arrow's line and its label both show. */
  const marks = (link: (typeof links)[number], i: number) => ({
    "data-edge": link.proven ? "verified" : "author-drawn", "data-status": link.status, "data-change": link.change, "data-dim": (focus === undefined ? link.dim : !near(link)) || undefined, "data-near": (focus !== undefined && near(link)) || undefined, "data-picked": picked === `${i}` || undefined, "data-over": (overLink === i && onLink(i) !== undefined) || undefined,
  })

  // Too small to read, or with words that would have to cover an arrow, it is no use as a drawing.
  if (width < NARROW || layout.crowded || (zones.length > 0 && fit < READABLE)) return <div ref={frame} className="lt-cards">{Listed(props)}</div>
  return (
    <div ref={frame} className="lt-drawing">
    <div className="lt-map" data-zoned={zones.length > 0 || undefined} data-changes={signed || undefined} data-shape={shape} style={{ height }}>
      <svg
        width={width} height={height} style={{ "--width": `${width}px` } as CSSProperties} role="group" aria-label={name} data-moved={moved ? "" : undefined} data-still={!movable || undefined}
        onPointerDown={(event) => {
          if (!movable || !event.isPrimary || event.button) return
          drag.current = { x: event.clientX, y: event.clientY, view, far: false }
          // The part under the pointer holds it, so that a drag goes on outside the drawing and a click still reaches the part. A script can send a pointer that is not there to hold.
          if (event.isTrusted) (event.target as Element).setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const from = drag.current
          if (!from || !event.isPrimary || !event.buttons) return
          const [dx, dy] = [event.clientX - from.x, event.clientY - from.y]
          // A finger that sets off up or down is on its way through the page, which the browser is about to notice.
          if (!from.far && (Math.hypot(dx, dy) < 5 || (event.pointerType === "touch" && Math.abs(dy) > Math.abs(dx)))) return
          from.far = true
          setView({ ...from.view, x: from.view.x + dx, y: from.view.y + dy })
        }}
        // The click of a drag comes before anything else does. After a finger's there is none, and the next click is one of its own.
        onPointerUp={() => {
          const done = drag.current
          setTimeout(() => { if (drag.current === done) drag.current = undefined })
        }}
        // The browser took the finger to scroll the page, or to zoom it.
        onPointerCancel={() => (drag.current = undefined)}
        // A drag that ends on a node pans; it does not open the node.
        onClickCapture={(event) => { if (drag.current?.far) event.stopPropagation(); drag.current = undefined }}
      >
        <defs><marker id={arrow} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0.8 L7.5,4 L0,7.2 z" fill="context-stroke" /></marker></defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {bands.map(({ zone }) => {
            const [top, foot] = span(zone)
            return <rect key={zone} className="lt-band" data-zone={zone} x={-home.x / fit} y={top - BAND.head} width={width / fit} height={foot + BAND.foot + BAND.head - top} rx="12" />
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
            const run = onLink(i)
            return (
              <g
                key={i} className="lt-edge" {...marks(link, i)} data-claim={link.status} onPointerEnter={() => setOverLink(i)} onPointerLeave={() => setOverLink(undefined)}
                aria-label={`${link.from} to ${link.to}${link.label ? `, ${link.label}` : ""}${link.name ? `, ${link.name}` : ""}`} {...(run ? act(run) : { role: "img" })}
              >
                <path className="lt-hit" d={d} />
                {label && label.lines.length > 0 && at && <g className="lt-edge-label" data-in-band={inBand(at.y) || undefined}>
                  <rect x={at.x - wordsOf(link, label.lines) / 2} y={at.y - label.lines.length * LABEL_LINE / 2 - 1} width={wordsOf(link, label.lines)} height={label.lines.length * LABEL_LINE + 2} rx="5" />
                  <text textAnchor="middle">{label.lines.map((line, k) => <tspan key={k} x={at.x} y={at.y + 4 + (k - (label.lines.length - 1) / 2) * LABEL_LINE}>{k || !link.change ? line : `${SIGNS[link.change]} ${line}`.trim()}</tspan>)}</text>
                </g>}
              </g>
            )
          })}
          {bands.map(({ zone }) => {
            const { x, y } = nameAt(zone)
            return <text key={zone} className="lt-band-name" x={x} y={y}>{zone}</text>
          })}
          {drawn.map((node) => {
            if (node.hidden) return null
            const { x, y, w, h } = place(node.id)
            const top = (h - node.lines.length * LINE - node.subs.length * SUB_LINE) / 2 + 13
            const radius = shape === "state" ? Math.min(18, h / 2) : 8
            return (
              <g
                key={node.id} className="lt-node" data-node={node.id} data-claim={node.status} data-change={node.change} data-dim={(focus === undefined ? node.dim : !lit(node.id)) || undefined} data-picked={picked === node.id || undefined} transform={`translate(${x},${y})`}
                aria-label={`${node.label}${node.sub ? `, ${node.sub}` : ""}${node.start ? ", start" : ""}${node.end ? ", end" : ""}${node.change ? `, ${node.change}` : ""}`} aria-pressed={picked === node.id}
                onPointerEnter={() => setOver(node.id)} onPointerLeave={() => setOver(undefined)} {...act((from) => onNode(node.id, from))}
              >
                <rect width={w} height={h} rx={radius} />
                {node.end && <rect className="lt-inset" x="3.5" y="3.5" width={w - 7} height={h - 7} rx={radius - 3} />}
                {node.lines.map((line, i) => <text key={i} x={shape === "state" ? w / 2 : 14} y={top + i * LINE} textAnchor={shape === "state" ? "middle" : undefined}>{line}</text>)}
                {node.subs.map((line, i) => <text key={i} className="lt-sub" x={shape === "state" ? w / 2 : 14} y={top + node.lines.length * LINE + i * SUB_LINE - 1} textAnchor={shape === "state" ? "middle" : undefined}>{line}</text>)}
                {node.start && <circle className="lt-start" cx={14} cy={h / 2} r="4" />}
                {node.change && <text className="lt-sign" x={w - 13} y={top} textAnchor="end" aria-hidden="true">{SIGNS[node.change]}</text>}
              </g>
            )
          })}
        </g>
      </svg>
    </div>
      {movable && <div className="lt-map-tools">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}><Minus aria-hidden="true" /></button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus aria-hidden="true" /></button>
        <button type="button" aria-label="Reset the view" disabled={!moved} onClick={() => setView(undefined)}><Maximize2 aria-hidden="true" /></button>
      </div>}
    </div>
  )
}

/** Every box with the arrows that leave it, for a screen with no room to draw them. */
function Listed({ name, shape = "box", nodes, links, zones = [], picked, onNode, onLink }: GraphProps) {
  const labelOf = (id: string) => nodes.find((node) => node.id === id)!.label
  const sign = (change: Change | undefined) => change && <b className="lt-card-sign" aria-label={change}>{SIGNS[change]}</b>
  const card = (node: GraphNode) => {
    const leaving = links.map((link, index) => ({ ...link, index })).filter((link) => link.from === node.id && !link.hidden)
    const from = links.filter((link) => link.to === node.id && link.from !== node.id && !link.hidden)
    return (
      <li key={node.id} className="lt-card" data-shape={shape} data-change={node.change} data-dim={node.dim || undefined} data-picked={picked === node.id || undefined}>
        <button type="button" data-node={node.id} data-claim={node.status} aria-pressed={picked === node.id} onClick={(event) => onNode(node.id, event.currentTarget)}>
          <strong>{node.label}</strong>{node.sub && <small>{node.sub}</small>}{!leaving.length && from.length > 0 && <small className="lt-card-from">From {[...new Set(from.map((link) => labelOf(link.from)))].join(", ")}</small>}{(node.start || node.end) && <small>{node.start ? "Start" : "End"}</small>}{sign(node.change)}
        </button>
        {leaving.length > 0 && <ul>{leaving.map((link) => {
          const run = onLink(link.index)
          const words = <><ArrowRight aria-label="to" /><span>{labelOf(link.to)}{link.label && <span className="lt-card-label">{link.label}</span>}</span>{sign(link.change)}</>
          const marks = { className: "lt-card-link", "data-edge": link.proven ? "verified" : "author-drawn", "data-claim": link.status, "data-change": link.change, "data-dim": link.dim || undefined, "data-picked": picked === `${link.index}` || undefined }
          return <li key={link.index}>{run ? <button type="button" {...marks} onClick={(event) => run(event.currentTarget)}>{words}</button> : <div {...marks}>{words}</div>}</li>
        })}</ul>}
      </li>
    )
  }
  const shown = nodes.filter((node) => !node.hidden)
  if (!zones.length) return <ul aria-label={name}>{shown.map(card)}</ul>
  return zones.filter((zone) => shown.some((node) => node.zone === zone)).map((zone) => <section key={zone} data-zone={zone}><h5>{zone}</h5><ul aria-label={zone}>{shown.filter((node) => node.zone === zone).map(card)}</ul></section>)
}
