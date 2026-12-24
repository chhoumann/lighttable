import { detectType, mount, mountAsync, registered, type MountOptions, type Mounted } from "pele/lazy"
import { useLayoutEffect, useRef, useState } from "react"
import type { DiagramNodeAnchor } from "../types/feedback"
import { ltAnchor, nodeLine } from "./anchors"
import "./PeleDiagram.css"

export interface PeleDiagramProps {
  /** Mermaid source. Pele renders it to SVG with no runtime dependencies. */
  source: string
  title?: string
  caption?: string
  /** Called with a node's Mermaid id when it is clicked, or focused and Enter or Space is pressed. */
  onNodeClick?: (id: string, anchor: Element) => void
  /** The node ids onNodeClick serves. Only they act as links; without it, every node does. */
  linked?: readonly string[]
  /** The diagram's id in its review. Each node then carries `data-lt-anchor="diagram:<id>:node:<nodeId>"`. */
  anchorId?: string
  /**
   * Called to pin a note to a node: on a plain click of a node that links nowhere, or an Alt- or Shift-click (or
   * Alt- or Shift-Enter) of one that does, so a citation still opens on a plain click. Needs anchorId.
   */
  onNodeAnnotate?: (node: DiagramNodeAnchor, anchor: Element) => void
}

function rendererReady(source: string): boolean {
  try {
    const type = detectType(source)
    return type !== null && registered(type)
  } catch {
    return false
  }
}

/*
  pele/lazy loads each diagram type's renderer on first use, so pages without
  a diagram download only its small core. A build of a packet with diagrams
  registers their renderers up front (packetsModule in src/cli/app.ts), so they
  draw before the first paint: one drawn later grows from an empty box and pushes
  down everything under it, the whole screen on a reload further down. Colors
  and fonts come from the --pele-* tokens in tokens.css, so a theme switch
  repaints a diagram without laying it out again.
*/
export function PeleDiagram({ source, title, caption, onNodeClick, linked, anchorId, onNodeAnnotate }: PeleDiagramProps) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const clicks = useRef(onNodeClick)
  clicks.current = onNodeClick
  const annotates = useRef(onNodeAnnotate)
  annotates.current = onNodeAnnotate
  const interactive = Boolean(onNodeClick) && (linked === undefined || linked.length > 0)
  const linkedKey = linked?.join("\n")

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    let alive = true
    let mounted: Mounted | undefined
    const only = linkedKey === undefined ? null : new Set(linkedKey.split("\n"))
    setError(null)
    const options: MountOptions = {
      autoDirection: true,
      directionBreakpoint: 640,
      zoom: false,
      monospace: ["attributes", "messages", "members", "files"],
      onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      onRender: () => {
        for (const node of el.querySelectorAll<SVGGElement>(".pele-node[data-id]")) {
          const id = node.dataset.id ?? ""
          const name = anchorId === undefined ? null : ltAnchor.node(anchorId, id)
          const line = name ? nodeLine(source, id) : undefined
          if (name) {
            node.setAttribute("data-lt-anchor", name)
            node.setAttribute("data-lt-node-id", id)
            if (line !== undefined) node.setAttribute("data-lt-line", String(line))
          }
          const links = Boolean(clicks.current) && (!only || only.has(id))
          const annotate = (event: { altKey: boolean; shiftKey: boolean }) => {
            if (!name || !annotates.current || (links && !event.altKey && !event.shiftKey)) return false
            annotates.current({ diagramId: anchorId!, nodeId: id, ...(line !== undefined && { line }) }, node)
            return true
          }
          if (links) {
            node.style.cursor = "pointer"
            node.setAttribute("tabindex", "0")
            node.setAttribute("role", "link")
            node.setAttribute("aria-label", node.textContent?.trim() || id)
          } else if (name && annotates.current) node.classList.add("pd-annotatable")
          if (!links && !(name && annotates.current)) continue
          node.addEventListener("click", (event) => {
            if (!annotate(event) && links) clicks.current?.(id, node)
          })
          node.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return
            event.preventDefault()
            if (!annotate(event) && links) clicks.current?.(id, node)
          })
        }
      },
    }
    if (rendererReady(source)) mounted = mount(el, source, options)
    else {
      mountAsync(el, source, options)
        .then((result) => {
          if (alive) mounted = result
          else result.destroy()
        })
        .catch((cause: unknown) => alive && setError(String(cause)))
    }
    return () => {
      alive = false
      mounted?.destroy()
    }
  }, [source, linkedKey, anchorId])

  const label = title ?? caption ?? "Diagram"
  return (
    <figure className="pd" data-pele-diagram="">
      {title && <figcaption className="pd-title">{title}</figcaption>}
      {/* An image to assistive tech, unless its nodes are links, which an image would hide. */}
      <div ref={host} className="pd-host" role={interactive ? "group" : "img"} aria-label={label} />
      {error && <p className="pd-error">Diagram failed to render: {error}</p>}
      {caption && <p className="pd-caption">{caption}</p>}
    </figure>
  )
}
