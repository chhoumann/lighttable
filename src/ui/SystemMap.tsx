import { useState, type ReactNode } from "react"
import { captureJson, type Json } from "../model.ts"
import { ChangeTag, claimsOf, Inspector, listOf, Part, Prose, Refs, SIGNS, useInspected, type Change, type Claim, type RefsProp } from "./atlas"
import { asRef, Figure, FilePath, fail, rowsOf, useClaim, useLt } from "./context"
import { Graph } from "./Graph"
import { useWidth } from "./scale"

interface MapNode {
  id: string
  label?: string
  /** A quieter line under the label, such as the runtime or the team. */
  group?: string
  /** The band it stands in. */
  zone?: string
  /** What it does. */
  what?: ReactNode
  /** What it did before, and what it does after the change. */
  before?: ReactNode
  after?: ReactNode
  /** What moved since the last update of the document. */
  update?: ReactNode
  files?: string[]
  refs?: RefsProp
  change?: Change
  since?: Change
  /** Its own row, when a capture holds the map. It shows what was written, and proves nothing. */
  record?: string
}

interface MapEdge {
  from: string
  to: string
  label?: string
  /** What it carried before the change, when that was something else. */
  before?: string
  detail?: ReactNode
  refs?: RefsProp
  change?: Change
  since?: Change
  record?: string
}

const VIEWS = { before: "Before", after: "After", changed: "Changed", since: "Since last update" }
type View = keyof typeof VIEWS
/** What the panel beside a map takes with the gap before it, as in the stylesheet. Both follow from one width, so a map is never drawn for a room it has for a frame. */
const PANEL = 288
const GROUPS: Record<Change, string> = { added: "New", modified: "Changed", removed: "Removed" }

// The two sources below are called and not mounted, so what they find wrong still carries the document's line. See `located`.

/** What a view makes of a part, from how it changed and how it changed since the last update. */
function seen(view: View, { change, since }: { change?: Change; since?: Change }): { hidden: boolean; dim: boolean; change?: Change } {
  if (view === "before") return { hidden: change === "added", dim: false }
  // The system as it now is. What the change did to it is for the next view to say.
  if (view === "after") return { hidden: change === "removed", dim: false }
  if (view === "changed") return { hidden: false, dim: !change, change }
  return { hidden: change === "removed" && since !== "removed", dim: !since, change: since }
}

/** The parts of a system, in bands, before and after a change. Data comes from the document or from a capture's { nodes, edges }. */
export function SystemMap({ capture: name, title, zones, nodes: givenNodes, edges: givenEdges, view: first }: { capture?: string; title?: string; zones?: string[]; nodes?: MapNode[]; edges?: MapEdge[]; view?: View }) {
  if (name !== undefined) return CapturedMap({ name, title, zones, view: first })
  if (givenNodes === undefined) fail("SystemMap", 'needs nodes and edges, or capture="<id>"')
  return DrawnMap({ title, zones, nodes: givenNodes, edges: givenEdges ?? [], view: first })
}

/** A tool can print a map. Its rows cite evidence in `ref`, and a row without any opens itself. */
function CapturedMap({ name, title, zones, view }: { name: string; title?: string; zones?: string[]; view?: View }) {
  const { capture, status } = useClaim(asRef(name))
  const json = captureJson(capture)
  if (!json || typeof json !== "object" || Array.isArray(json) || !Array.isArray(json.nodes) || !json.nodes.length) fail("SystemMap", `capture "${capture.id}" must hold { nodes: [...], edges: [...] }`)
  const rows = <T,>(key: string) => (json[key] === undefined ? [] : rowsOf("SystemMap", capture, key, `/${key}`).rows).map((row: Record<string, Json>, i) => ({ ...row, refs: row.refs ?? row.ref, record: `lt:${capture.id}#/${key}/${i}` }) as T)
  return DrawnMap({ title: title ?? capture.label ?? "System map", zones, nodes: rows<MapNode>("nodes"), edges: rows<MapEdge>("edges"), view, source: `lt:${capture.id}`, status })
}

function DrawnMap({ title, zones: order, nodes: givenNodes, edges: givenEdges, view: first, source, status }: { title?: string; zones?: string[]; nodes: MapNode[]; edges: MapEdge[]; view?: View; source?: string; status?: Claim["status"] }) {
  const { bundle, open } = useLt()
  const name = title ?? "System map"
  const [box, width] = useWidth<HTMLDivElement>(1200)
  const nodes = listOf("SystemMap", "nodes", givenNodes, ["id"]).map((node) => ({ ...node, id: String(node.id), label: String(node.label ?? node.id), claims: claimsOf(bundle, "SystemMap", `node "${node.id}"`, node.refs ?? node.record) }))
  if (!nodes.length) fail("SystemMap", "needs at least one node")
  if (new Set(nodes.map((node) => node.id)).size < nodes.length) fail("SystemMap", "two nodes share an id")
  const edges = listOf("SystemMap", "edges", givenEdges, ["from", "to"]).map((edge, i) => {
    for (const end of [edge.from, edge.to]) if (!nodes.some((node) => node.id === end)) fail("SystemMap", `edge ${i} names "${end}", which is not a node`)
    const claims = claimsOf(bundle, "SystemMap", `edge ${i}`, edge.refs ?? edge.record)
    // The evidence decides how an edge is drawn, never the author: a file the author wrote proves nothing.
    return { ...edge, claims, proven: edge.refs !== undefined && claims.some((claim) => claim.capture.kind !== "file") }
  })
  const zoned = nodes.filter((node) => node.zone !== undefined)
  if (zoned.length && zoned.length < nodes.length) fail("SystemMap", `node "${nodes.find((node) => node.zone === undefined)!.id}" needs a zone, since others have one`)
  const zones = [...new Set([...(order ?? []), ...zoned.map((node) => node.zone!)])].filter((zone) => zoned.some((node) => node.zone === zone))

  const parts = [...nodes, ...edges]
  const views = (parts.some((part) => part.change) ? ["before", "after", "changed"] : parts.some((part) => part.since) ? ["after"] : []).concat(parts.some((part) => part.since) ? ["since"] : []) as View[]
  if (first !== undefined && !views.includes(first)) fail("SystemMap", `view must be ${views.join(", ") || "left out, since nothing here has a change"}, not "${first}"`)
  const [view, setView] = useState<View>(first ?? (views.includes("changed") ? "changed" : "after"))
  const { picked, pick, close, trigger } = useInspected<string>()
  const node = nodes.find((item) => item.id === picked && !seen(view, item).hidden)
  // Below this the map would have to shrink to make room for the panel.
  const beside = width >= 1120
  const labelOf = (id: string) => nodes.find((item) => item.id === id)!.label
  const shown = nodes.map((item) => ({ ...item, now: seen(view, item) })).filter(({ now }) => !now.hidden)
  const groups = shown.some(({ now }) => now.change)
    ? (["added", "modified", "removed"] as const).map((change) => ({ name: view === "since" ? `${GROUPS[change]} since last update` : GROUPS[change], items: shown.filter(({ now }) => now.change === change) })).filter(({ items }) => items.length)
    : [{ name: "Components", items: shown }]
  const drawn = edges.filter((edge) => !seenEdge(view, edge, nodes).hidden)
  const proven = drawn.filter((edge) => edge.proven).length
  const marks = (["added", "modified", "removed"] as const).filter((change) => parts.some((part) => { const now = seen(view, part); return !now.hidden && now.change === change }))

  return (
    <Figure
      kind="map" title={title} source={source} status={status} wide="canvas"
      tools={views.length > 0 && <span className="lt-segments" role="group" aria-label="Map view">{views.map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{VIEWS[item]}</button>)}</span>}
    >
      <div ref={box} className="lt-map-body" data-beside={beside || undefined}>
        <div>
        <Graph
          name={name} zones={zones} signed={views.length > 0} width={beside ? width - PANEL : width} picked={node?.id}
          nodes={nodes.map((item) => ({ id: item.id, label: item.label, sub: item.group, zone: item.zone, status: item.claims[0]?.status, ...seen(view, item) }))}
          links={edges.map((edge) => ({ from: edge.from, to: edge.to, marked: Boolean(edge.change || edge.since), label: saysIn(view, edge), other: edge.before === undefined ? undefined : view === "before" ? edge.label : edge.before, name: edge.proven ? "verified" : "author-drawn", proven: edge.proven, status: edge.claims[0]?.status, ...seenEdge(view, edge, nodes) }))}
          onNode={(id, from) => pick(id, from)}
          onLink={(i) => (edges[i]!.claims.length ? (from) => open(edges[i]!.claims[0]!.ref, from) : undefined)}
        />
      <ul className="lt-legend">
        {marks.map((change) => <li key={change} data-change={change}><b aria-hidden="true">{SIGNS[change]}</b>{GROUPS[change]}</li>)}
        {proven > 0 && <li><span><u>Underlined</u> arrows open the capture that backs them ({proven})</span></li>}
        {proven < drawn.length && <li>{proven ? "The rest are drawn by the author" : "Arrows are drawn by the author"} ({drawn.length - proven})</li>}
      </ul>
        </div>
        {node ? (
          <Inspector title={node.label} docked={!beside} trigger={trigger} close={close} meta={<>{[node.zone, node.group].filter(Boolean).join(", ")}{view !== "before" && node.change && <ChangeTag change={node.change} />}</>}>
            {node.what && <p><Prose>{node.what}</Prose></p>}
            {node.before && <Part name="Before"><p><Prose>{node.before}</Prose></p></Part>}
            {node.after && <Part name="After"><p><Prose>{node.after}</Prose></p></Part>}
            {node.update && <Part name="Since last update"><p><Prose>{node.update}</Prose></p></Part>}
            {node.claims.length > 0 && <Part name="Evidence"><Refs claims={node.claims} /></Part>}
            <Connections edges={edges.filter((edge) => !seenEdge(view, edge, nodes).hidden && (edge.from === node.id || edge.to === node.id))} view={view} id={node.id} labelOf={labelOf} />
            {node.files && node.files.length > 0 && <Part name="Files"><ul className="lt-paths">{node.files.map((file) => <li key={file}><FilePath path={file} /></li>)}</ul></Part>}
          </Inspector>
        ) : beside && (
          <nav className="lt-inspector" aria-label={`Parts of ${name}`}>
            {groups.map(({ name, items }) => <div key={name}><h4>{name}</h4><ul className="lt-parts">{items.map((item) => <li key={item.id}><button type="button" onClick={(event) => pick(item.id, box.current?.querySelector(`[data-node="${CSS.escape(item.id)}"]`) ?? event.currentTarget)}>{item.label}</button></li>)}</ul></div>)}
          </nav>
        )}
      </div>
    </Figure>
  )
}

/** An arrow goes where its ends go: it cannot outlive a box the view leaves out. */
function seenEdge(view: View, edge: MapEdge, nodes: MapNode[]) {
  const now = seen(view, edge)
  return { ...now, hidden: now.hidden || nodes.some((node) => (node.id === edge.from || node.id === edge.to) && seen(view, node).hidden) }
}

/** What an arrow carries in a view. */
const saysIn = (view: View, edge: MapEdge) => (view === "before" ? edge.before ?? edge.label : edge.label)

/** The arrows of a part. What one carries is itself the way to its evidence. */
function Connections({ edges, id, view, labelOf }: { edges: (MapEdge & { claims: Claim[] })[]; id: string; view: View; labelOf: (id: string) => string }) {
  if (!edges.length) return null
  return (
    <Part name="Connections">
      <ul className="lt-connections">{edges.map((edge, i) => {
        const says = saysIn(view, edge)
        const [first, ...rest] = edge.claims
        return (
          <li key={i}><span>{edge.from === id ? "To" : "From"} <b>{labelOf(edge.from === id ? edge.to : edge.from)}</b> </span><Refs claims={first ? [{ ...first, label: says ?? first.label }, ...rest] : []} />{!first && says}{edge.detail && view !== "before" && <p><Prose>{edge.detail}</Prose></p>}</li>
        )
      })}</ul>
    </Part>
  )
}
