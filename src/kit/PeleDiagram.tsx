import type { Mounted } from "pele/lazy"
import { useEffect, useRef, useState } from "react"
import "./PeleDiagram.css"

export interface PeleDiagramProps {
  /** Mermaid source. Pele renders it to SVG with no runtime dependencies. */
  source: string
  title?: string
  caption?: string
  /** Called with a node's Mermaid id when it is clicked. */
  onNodeClick?: (id: string) => void
}

/*
  Pele loads lazily, so pages without a diagram never download it. Colors and
  fonts come from the --pele-* tokens in tokens.css, so a theme switch
  repaints a diagram without laying it out again.
*/
export function PeleDiagram({ source, title, caption, onNodeClick }: PeleDiagramProps) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const clicks = useRef(onNodeClick)
  clicks.current = onNodeClick

  useEffect(() => {
    const el = host.current
    if (!el) return
    let alive = true
    let mounted: Mounted | undefined
    setError(null)
    import("pele/lazy")
      .then(({ mountAsync }) =>
        mountAsync(el, source, {
          autoDirection: true,
          directionBreakpoint: 640,
          zoom: false,
          monospace: ["attributes", "messages", "members", "files"],
          onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
          onRender: () => {
            for (const node of el.querySelectorAll<SVGGElement>(".pele-node[data-id]")) {
              if (!clicks.current) continue
              node.style.cursor = "pointer"
              node.addEventListener("click", () => clicks.current?.(node.dataset.id ?? ""))
            }
          },
        }),
      )
      .then((result) => {
        if (alive) mounted = result
        else result.destroy()
      })
      .catch((cause: unknown) => alive && setError(String(cause)))
    return () => {
      alive = false
      mounted?.destroy()
    }
  }, [source])

  return (
    <figure className="pd" data-pele-diagram="">
      {title && <figcaption className="pd-title">{title}</figcaption>}
      <div ref={host} className="pd-host" role="img" aria-label={title ?? caption ?? "Diagram"} />
      {error && <p className="pd-error">Diagram failed to render: {error}</p>}
      {caption && <p className="pd-caption">{caption}</p>}
    </figure>
  )
}
