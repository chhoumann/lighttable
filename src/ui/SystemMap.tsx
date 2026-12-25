import { Maximize2, Minus, Plus } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { captureJson, claimStatus, resolveRef, type Json, type Status } from "../model.ts"
import { act, asRef, Figure, fail, rowsOf, useLt, useSource } from "./context"
import { layoutGraph, pathOf } from "./graph.ts"
import { useWidth } from "./scale"

type Fields = Record<string, Json>
const text = (row: Fields, key: string) => (typeof row[key] === "string" || typeof row[key] === "number" ? String(row[key]) : undefined)

const cut = (label: string, most: number) => (label.length > most ? `${label.slice(0, most - 2)}..` : label)
/** A label as at most two lines, broken between words. */
function twoLines(label: string, most: number): string[] {
  if (label.length <= most) return [label]
  const at = label.lastIndexOf(" ", most)
  return at <= 0 ? [cut(label, most)] : [label.slice(0, at), cut(label.slice(at + 1), most)]
}

const LABEL_LINE = 18
const NODE = 156
/** How many letters fit on a line of a node. */
const LETTERS = 18
const PAD = 28
const labelWidth = (label: string) => label.length * 6.5 + 12

/**
 * A graph of { nodes, edges } from a capture. The evidence decides how an edge is drawn, never the author: solid only
 * when its `ref` names a command, diff or code capture. Anything else is the author's word, and dashed.
 */
export function SystemMap({ capture: name, title }: { capture: string; title?: string }) {
  const { open, bundle } = useLt()
  const [frame, width] = useWidth<HTMLDivElement>(720)
  const { capture, status } = useSource("SystemMap", name)
  const json = captureJson(capture)
  if (!json || typeof json !== "object" || Array.isArray(json) || !Array.isArray(json.nodes) || !json.nodes.length) fail("SystemMap", `capture "${capture.id}" must hold { nodes: [...], edges: [...] }`)
  const evidence = (row: Fields, own: string): { ref: string; proven: boolean; status?: Status } => {
    const ref = text(row, "ref")
    if (ref === undefined) return { ref: own, proven: false }
    const found = resolveRef(bundle.captures, asRef(ref))
    return { ref: asRef(ref), proven: found.capture.kind !== "file", ...claimStatus(found.ref, bundle.replay[found.ref.id], found.value) }
  }

  const nodes = rowsOf("SystemMap", capture, "nodes", "/nodes").rows.map((row, i) => {
    const id = text(row, "id") ?? fail("SystemMap", `node ${i} of "${capture.id}" has no id`)
    return { id, lines: twoLines(text(row, "label") ?? id, LETTERS), group: text(row, "group"), ...evidence(row, `lt:${capture.id}#/nodes/${i}`) }
  })
  if (new Set(nodes.map((node) => node.id)).size < nodes.length) fail("SystemMap", `two nodes of "${capture.id}" share an id`)
  const edges = (json.edges === undefined ? [] : rowsOf("SystemMap", capture, "edges", "/edges").rows).map((row, i) => {
    const [from, to] = [text(row, "from") ?? "", text(row, "to") ?? ""]
    for (const end of [from, to]) if (!nodes.some((node) => node.id === end)) fail("SystemMap", `edge ${i} of "${capture.id}" names "${end}", which is not a node`)
    const label = text(row, "label")
    return { from, to, label: label && cut(label, 28), ...evidence(row, `lt:${capture.id}#/edges/${i}`) }
  })

  const tall = Math.max(...nodes.map((node) => 20 + node.lines.length * 18 + (node.group ? 16 : 0)))
  // The flow runs across the page while the names stay readable, and down it when that would shrink them.
  const { layout, down } = useMemo(() => {
    const lay = (down: boolean) => layoutGraph(
      nodes.map((node) => ({ id: node.id, breadth: down ? NODE : tall })),
      edges.map(({ from, to, label }) => ({ from, to, ...(label && { label: down ? { main: LABEL_LINE, cross: labelWidth(label) } : { main: labelWidth(label), cross: LABEL_LINE } }) })),
      down ? tall : NODE,
      down ? 68 : 84,
    )
    const flat = lay(false)
    return (width - 2 * PAD) / flat.length >= 0.86 ? { layout: flat, down: false } : { layout: lay(true), down: true }
  }, [capture, width])
  const size = down ? { w: layout.breadth, h: layout.length } : { w: layout.length, h: layout.breadth }
  const pad = width < 480 ? 12 : PAD
  const fit = Math.max(0.6, Math.min(1, (width - 2 * pad) / size.w))
  const height = Math.max(180, Math.min(860, size.h * fit + 2 * PAD + 22))
  const across = size.w * fit
  const home = { k: fit, x: across > width - 2 * pad ? pad : (width - across) / 2, y: Math.max(PAD, (height + 22 - size.h * fit) / 2) }
  const [moved, setView] = useState<typeof home>()
  const view = moved ?? home
  useEffect(() => setView(undefined), [width])
  const zoom = (by: number) => {
    const k = Math.min(2.5, Math.max(0.3, view.k * by))
    setView({ k, x: width / 2 - ((width / 2 - view.x) * k) / view.k, y: height / 2 - ((height / 2 - view.y) * k) / view.k })
  }
  const drag = useRef<{ x: number; y: number; view: typeof home; far: boolean }>(undefined)
  const [over, setOver] = useState<string>()
  const near = (edge: { from: string; to: string }) => over === undefined || edge.from === over || edge.to === over
  const lit = (id: string) => over === undefined || id === over || edges.some((edge) => near(edge) && (edge.from === id || edge.to === id))
  const proven = edges.filter((edge) => edge.proven).length
  const arrow = `lt-arrow-${capture.id}`

  return (
    <Figure
      kind="map" title={title ?? capture.label ?? "System map"} source={`lt:${capture.id}`} status={status}
    >
      <div ref={frame} className="lt-map" style={{ height }}>
        <svg
          width={width} height={height} role="group" aria-label={title ?? "System map"} data-moved={moved ? "" : undefined}
          onPointerDown={(event) => { drag.current = { x: event.clientX, y: event.clientY, view, far: false } }}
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
            {edges.map((edge, i) => {
              const route = layout.routes[i]!
              const box = layout.nodes.get(edge.from)!
              const corner = down ? [box.cross + box.breadth, box.main] : [box.main + box.length, box.cross]
              const d = route.hops.length ? pathOf(route.hops, down) : `M${corner[0]! - 26},${corner[1]!} c0,-30 46,-20 26,20`
              const end = `url(#${arrow})`
              const at = route.label && (down ? { x: route.label.cross, y: route.label.main } : { x: route.label.main, y: route.label.cross })
              return (
                <g
                  key={i} className="lt-edge" data-edge={edge.proven ? "verified" : "author-drawn"} data-claim={edge.status} data-dim={!near(edge) || undefined}
                  aria-label={`${edge.from} to ${edge.to}${edge.label ? `, ${edge.label}` : ""}, ${edge.proven ? "verified" : "author-drawn"}`} {...act((from) => open(edge.ref, from))}
                >
                  <path className="lt-hit" d={d} />
                  <path className="lt-line" d={d} markerStart={route.reversed ? end : undefined} markerEnd={route.reversed ? undefined : end} />
                  {at && edge.label && <><rect x={at.x - labelWidth(edge.label) / 2} y={at.y - LABEL_LINE / 2} width={labelWidth(edge.label)} height={LABEL_LINE} rx="4" /><text x={at.x} y={at.y + 4} textAnchor="middle">{edge.label}</text></>}
                </g>
              )
            })}
            {nodes.map((node) => {
              const box = layout.nodes.get(node.id)!
              const [w, h] = down ? [box.breadth, box.length] : [box.length, box.breadth]
              const top = (h - node.lines.length * 18 - (node.group ? 16 : 0)) / 2 + 13
              return (
                <g
                  key={node.id} className="lt-node" data-node={node.id} data-claim={node.status} data-dim={!lit(node.id) || undefined} transform={down ? `translate(${box.cross},${box.main})` : `translate(${box.main},${box.cross})`}
                  aria-label={`${node.lines.join(" ")}${node.group ? `, ${node.group}` : ""}`} onPointerEnter={() => setOver(node.id)} onPointerLeave={() => setOver(undefined)} {...act((from) => open(node.ref, from))}
                >
                  <rect width={w} height={h} rx="8" />
                  {node.lines.map((line, i) => <text key={i} x="14" y={top + i * 18}>{line}</text>)}
                  {node.group && <text className="lt-sub" x="14" y={top + node.lines.length * 18 - 1}>{cut(node.group, 24)}</text>}
                </g>
              )
            })}
          </g>
        </svg>
        <div className="lt-map-tools">
          <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}><Minus aria-hidden="true" /></button>
          <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus aria-hidden="true" /></button>
          <button type="button" aria-label="Reset the view" disabled={!moved} onClick={() => setView(undefined)}><Maximize2 aria-hidden="true" /></button>
        </div>
      </div>
      <ul className="lt-legend">
        <li><svg width="22" height="8" aria-hidden="true"><line x2="22" y1="4" y2="4" /></svg>Verified by a capture ({proven})</li>
        <li><svg width="22" height="8" aria-hidden="true"><line x2="22" y1="4" y2="4" data-drawn="" /></svg>Drawn by the author ({edges.length - proven})</li>
      </ul>
    </Figure>
  )
}
