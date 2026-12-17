import { mountAsync, type Mounted } from "pele/lazy"
import { useEffect, useRef, useState } from "react"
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
}

/*
  pele/lazy loads each diagram type's renderer on first use, so pages without
  a diagram download only its small core. Colors and fonts come from the
  --pele-* tokens in tokens.css, so a theme switch repaints a diagram without
  laying it out again.
*/
export function PeleDiagram({ source, title, caption, onNodeClick, linked }: PeleDiagramProps) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const clicks = useRef(onNodeClick)
  clicks.current = onNodeClick
  const interactive = Boolean(onNodeClick) && (linked === undefined || linked.length > 0)
  const linkedKey = linked?.join("\n")

  useEffect(() => {
    const el = host.current
    if (!el) return
    let alive = true
    let mounted: Mounted | undefined
    const only = linkedKey === undefined ? null : new Set(linkedKey.split("\n"))
    setError(null)
    mountAsync(el, source, {
      autoDirection: true,
      directionBreakpoint: 640,
      zoom: false,
      monospace: ["attributes", "messages", "members", "files"],
      onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      onRender: () => {
        if (!clicks.current) return
        for (const node of el.querySelectorAll<SVGGElement>(".pele-node[data-id]")) {
          const id = node.dataset.id ?? ""
          if (only && !only.has(id)) continue
          node.style.cursor = "pointer"
          node.setAttribute("tabindex", "0")
          node.setAttribute("role", "link")
          node.setAttribute("aria-label", node.textContent?.trim() || id)
          node.addEventListener("click", () => clicks.current?.(id, node))
          node.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return
            event.preventDefault()
            clicks.current?.(id, node)
          })
        }
      },
    })
      .then((result) => {
        if (alive) mounted = result
        else result.destroy()
      })
      .catch((cause: unknown) => alive && setError(String(cause)))
    return () => {
      alive = false
      mounted?.destroy()
    }
  }, [source, linkedKey])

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
