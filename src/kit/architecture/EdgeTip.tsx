import { ArrowRight } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { ArchitectureEdge } from "../../types/review"
import { countOf } from "../count"
import { plainText } from "../narrative/inline"

/** A box in viewport px. */
export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Room the tip keeps from the anchor and from the viewport's edges. */
const GAP = 10
const MARGIN = 8
/** Symbols a tip shows before it counts the rest: about three rows of chips at its 340px width, a glance on a phone; the inspector lists them all. */
const TIP_SYMBOLS = 8

/**
 * Why one module depends on another: the route, the reason, what crosses, the exact symbols and how many files use them. A tip
 * shows the first symbols; `every` shows them all, as an inspector does. `note` is what someone wrote about the
 * edge, apart from what the imports prove, such as a map's annotation.
 */
export function EdgeFacts({ edge, from, to, via, every = false, note }: { edge: ArchitectureEdge; from: string; to: string; via?: string[]; every?: boolean; note?: ReactNode }) {
  // One symbol left over takes as much room as the count that would replace it, so it shows.
  const shown = every || (edge.symbols?.length ?? 0) <= TIP_SYMBOLS + 1 ? (edge.symbols?.length ?? 0) : TIP_SYMBOLS
  return (
    <>
      <p className="am-tip-label">{edge.label}</p>
      <p className="am-tip-route">
        <span>{from}</span>
        <ArrowRight aria-hidden="true" />
        <span>{to}</span>
      </p>
      {via && <p className="am-tip-via">Implied, via {via.join(" → ")}</p>}
      {note}
      {edge.why && <p className="am-tip-why">{plainText(edge.why)}</p>}
      {edge.dataFlow && (
        <p className="am-data">
          <span className="am-data-label">Data</span> {plainText(edge.dataFlow)}
        </p>
      )}
      {(edge.symbols?.length ?? 0) > 0 && (
        <ul className="am-tip-symbols" aria-label="Symbols">
          {edge.symbols!.slice(0, shown).map((symbol) => (
            <li key={symbol}>{symbol}</li>
          ))}
          {shown < edge.symbols!.length && <li className="am-tip-more">+{edge.symbols!.length - shown} more</li>}
        </ul>
      )}
      {((edge.symbols?.length ?? 0) > 0 || edge.fileCount !== undefined) && (
        <p className="am-tip-counts lt-parts">
          {(edge.symbols?.length ?? 0) > 0 && <span>{countOf(edge.symbols!.length, "symbol")}</span>}
          {edge.fileCount !== undefined && <span>{countOf(edge.fileCount, "file")}</span>}
        </p>
      )}
    </>
  )
}

/**
 * A hovered, focused or tapped edge's facts, on the page above the canvas so
 * no frame clips it. It sits above, below, right or left of what it points
 * at, or of that and `avoid` together, inside the viewport, wherever it
 * covers least of them: `avoid` holds the edge's two ends, which a reader
 * looks at the edge to see.
 */
export function EdgeTip({ id, anchor, avoid, ...facts }: Parameters<typeof EdgeFacts>[0] & { id: string; anchor: Rect; avoid: readonly Rect[] }) {
  const tip = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number }>()
  // A resize changes the room around the tip even when what it points at stays put.
  const [viewport, setViewport] = useState(() => [window.innerWidth, window.innerHeight].join("x"))
  useEffect(() => {
    const resized = () => setViewport([window.innerWidth, window.innerHeight].join("x"))
    window.addEventListener("resize", resized)
    return () => window.removeEventListener("resize", resized)
  }, [])
  useLayoutEffect(() => {
    const el = tip.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const clampX = (left: number) => Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN))
    const clampY = (top: number) => Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN))
    const centerX = (anchor.left + anchor.right) / 2
    const centerY = (anchor.top + anchor.bottom) / 2
    // Beside what it points at first; failing that, beside the whole group of it and the edge's ends.
    const group = [anchor, ...avoid].reduce((all, rect) => ({
      left: Math.min(all.left, rect.left),
      top: Math.min(all.top, rect.top),
      right: Math.max(all.right, rect.right),
      bottom: Math.max(all.bottom, rect.bottom),
    }))
    const spots = [anchor, group].flatMap((around) => [
      { left: clampX(centerX - width / 2), top: around.top - GAP - height },
      { left: clampX(centerX - width / 2), top: around.bottom + GAP },
      { left: around.right + GAP, top: clampY(centerY - height / 2) },
      { left: around.left - GAP - width, top: clampY(centerY - height / 2) },
    ])
    const fits = (spot: { left: number; top: number }) =>
      spot.left >= MARGIN - 0.5 && spot.top >= MARGIN - 0.5 && spot.left + width <= window.innerWidth - MARGIN + 0.5 && spot.top + height <= window.innerHeight - MARGIN + 0.5
    const covered = (spot: { left: number; top: number }) =>
      [anchor, ...avoid].reduce((sum, rect) => {
        const w = Math.min(spot.left + width, rect.right) - Math.max(spot.left, rect.left)
        const h = Math.min(spot.top + height, rect.bottom) - Math.max(spot.top, rect.top)
        return sum + (w > 0 && h > 0 ? w * h : 0)
      }, 0)
    // Ties keep the earlier spot, so a tip with room for it sits above what it points at.
    const best = spots.filter(fits).sort((a, b) => covered(a) - covered(b))[0] ?? { left: clampX(spots[0]!.left), top: clampY(spots[0]!.top) }
    setPlace(best)
  }, [anchor.left, anchor.top, anchor.right, anchor.bottom, facts.edge.id, viewport])
  return createPortal(
    <div ref={tip} id={id} className="am-tip" role="tooltip" data-edge-tip={facts.edge.id} style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}>
      <EdgeFacts {...facts} />
    </div>,
    document.body,
  )
}
