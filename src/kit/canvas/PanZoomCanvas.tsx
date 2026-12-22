import type { CanvasRect } from "@ui-sdk/core"
import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar"
import { Maximize2, Minus, Plus } from "lucide-react"
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { canvasViewport } from "../behaviors/viewport"
import "./PanZoomCanvas.css"

const PADDING = 24
const gutterOf = (frameWidth: number) => (frameWidth <= 540 ? 12 : PADDING)

export interface PanZoomCanvasHandle {
  fit: () => void
  /** Pan the least distance that shows a canvas box, now and again once an inspector opening beside the frame has narrowed it. */
  reveal: (rect: CanvasRect) => void
  /**
   * Notes the view as it is and returns what puts it back: the same pan and zoom when the frame keeps its size, else a
   * fresh fit that reveals `rect`, the thing the reader left from.
   */
  captureView?: (rect?: CanvasRect) => () => void
}

export interface PanZoomCanvasProps {
  label: string
  /** Everything drawn, in canvas units. Fit-to-view frames this. */
  bounds: CanvasRect
  /** The boxes in it without the lines around them, which an inspector beside the frame never pushes out of it. */
  core?: CanvasRect
  /** Fit again whenever this changes, e.g. on a mode or journey switch. */
  fitKey?: string
  /** Zoom limits for fit-to-view. 1 keeps text at its designed size; below the minimum the content pans instead of shrinking. */
  fitMaxZoom?: number
  fitMinZoom?: number
  /**
   * Let the frame take the height that shows the content whole at the fit
   * zoom, so a canvas in a page reads like a figure instead of shrinking to
   * fit a fixed box. Content taller than `max` shrinks to fit it, down to the
   * minimum zoom; below that the frame grows past `max` instead, so text stays
   * legible and nothing opens cut off.
   */
  autoHeight?: { min: number; max: number }
  /**
   * Hears, on mount and whenever the frame's width changes, the widest
   * content in canvas units that the frame shows whole at the minimum zoom,
   * and the widest at full size, so a layout can fit the frame instead of
   * running past its edge. With autoHeight, a layout that answers always opens
   * whole. An inspector beside the frame narrows the view, never the layout.
   */
  onFitWidth?: (width: number, full: number) => void
  /** The drawing is a list as wide as the frame: no margin around it and nothing to zoom. */
  flush?: boolean
  className?: string
  children: ReactNode
  /** Extra controls placed beside the zoom buttons. */
  controls?: ReactNode
  ref?: Ref<PanZoomCanvasHandle>
}

function CanvasWorld({ children }: { children: ReactNode }) {
  return usePart(canvasViewport, "world", {}, { className: "lt-canvas-world", children }, "div")
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Room above the content: below the zoom toolbar, with the gap it keeps from the frame's top edge, so it never covers a node. */
function topRoom(el: HTMLElement): number {
  const tools = el.querySelector<HTMLElement>(".lt-canvas-tools")
  return tools ? Math.max(PADDING, 2 * tools.offsetTop + tools.offsetHeight) : PADDING
}

/** Beside an inspector the drawing keeps its layout and shrinks until what it is about fits: a 15px name is still 9px, and one gesture from full size. */
const BESIDE_MIN_ZOOM = 0.6

export function PanZoomCanvas({
  label,
  bounds,
  core = bounds,
  fitKey,
  fitMaxZoom = 1,
  fitMinZoom = 0.45,
  autoHeight,
  onFitWidth,
  flush = false,
  className,
  children,
  controls,
  ref,
}: PanZoomCanvasProps) {
  const handle = usePrimitive(canvasViewport, {})
  const boundsRef = useRef(bounds)
  boundsRef.current = bounds
  const coreRef = useRef(core)
  coreRef.current = core
  const frame = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number>()
  // The inner height fit() gave an auto-height frame. A reveal that runs right after a fit,
  // before that height reaches the DOM, measures against it.
  const fitHeight = useRef<number | null>(null)
  /** The view as the canvas last placed it, to tell a reader's own pan or zoom from it. */
  const fitted = useRef({ x: 0, y: 0, zoom: 1 })
  const revealed = useRef<CanvasRect>(undefined)

  const padFor = (frameWidth: number) => (flush ? 0 : gutterOf(frameWidth))
  /** The width the frame has with nothing beside it. */
  const stageWidth = (el: HTMLElement) => el.parentElement!.clientWidth
  // Says the same whether the drawing it leads to is flush or not, so a layout never argues with its own answer.
  const answerWidth = (el: HTMLElement) => {
    const width = stageWidth(el)
    onFitWidth?.((width - 2 * gutterOf(width)) / (width <= 540 ? Math.max(fitMinZoom, 0.72) : fitMinZoom), width)
  }

  const fit = () => {
    const el = frame.current
    if (!el) return
    const { left, top, right, bottom } = boundsRef.current
    const width = Math.max(1, right - left)
    const tall = Math.max(1, bottom - top)
    const above = flush ? 0 : topRoom(el)
    // One rule for both directions: the largest zoom that shows the whole drawing across the frame and within its
    // height, kept between the zoom limits. On narrow screens where a tall map stacks vertically, keep the zoom
    // legible horizontally instead of shrinking a single column down to the desktop min-zoom floor.
    const zoomIn = (frameWidth: number): { min: number; pad: number; zoom: number; across?: CanvasRect } => {
      const pad = padFor(frameWidth)
      if (flush) return { min: 1, pad, zoom: 1 }
      const across = (frameWidth - 2 * pad) / width
      const down = ((autoHeight?.max ?? el.clientHeight) - above - pad) / tall
      // Beside an inspector there may be no room for every line at a size worth reading; then the boxes fit, and the lines around them run off the edge.
      if (frameWidth < stageWidth(el) - 1 && across < fitMinZoom) {
        const { left: from, right: to } = coreRef.current
        const min = Math.min(fitMinZoom, BESIDE_MIN_ZOOM)
        return { min, pad, zoom: clamp((frameWidth - 2 * pad) / (to - from), min, fitMinZoom), across: coreRef.current }
      }
      const min = autoHeight && frameWidth <= 540 && tall > width * 1.4 ? Math.min(across, Math.max(fitMinZoom, 0.82)) : fitMinZoom
      return { min, pad, zoom: clamp(Math.min(across, down), min, fitMaxZoom) }
    }
    const frameWidth = el.clientWidth
    const { min, pad, zoom: best, across: span = boundsRef.current } = zoomIn(frameWidth)
    el.dataset.minZoom = String(min)
    let zoom = best
    let frameHeight = el.clientHeight
    if (autoHeight) {
      // An inspector beside the frame leaves its height, and the page under it, where they were.
      frameHeight = Math.max(autoHeight.min, Math.round(tall * zoomIn(stageWidth(el)).zoom + above + pad))
      fitHeight.current = frameHeight - (el.offsetHeight - el.clientHeight)
      setHeight(frameHeight)
    }
    const room = frameHeight - above - pad
    // The frame's height is whole pixels; a frame rounded down takes the drawing a hair smaller to match.
    if (span === boundsRef.current) zoom = Math.max(min, Math.min(zoom, room / tall))
    const wide = (span.right - span.left) * zoom
    const x = wide <= frameWidth - 2 * pad + 1 ? (frameWidth - wide) / 2 - span.left * zoom : pad - span.left * zoom
    const y = tall * zoom <= room ? above + (room - tall * zoom) / 2 - top * zoom : above - top * zoom
    fitted.current = { x, y, zoom }
    handle.api.viewport.setViewport(fitted.current)
  }

  /** Whether the reader has panned or zoomed since the canvas last placed the view. */
  const viewIsOwn = () => {
    const view = handle.api.viewport.get()
    return view.x !== fitted.current.x || view.y !== fitted.current.y || view.zoom !== fitted.current.zoom
  }

  const reveal = (rect: CanvasRect) => {
    const el = frame.current
    if (!el) return
    revealed.current = rect
    const pad = padFor(el.clientWidth)
    const room = { left: pad, top: flush ? 0 : topRoom(el), right: el.clientWidth - pad, bottom: (fitHeight.current ?? el.clientHeight) - pad }
    const { x, y, zoom } = handle.api.viewport.get()
    const box = { left: x + rect.left * zoom, top: y + rect.top * zoom, right: x + rect.right * zoom, bottom: y + rect.bottom * zoom }
    const dx = box.right > room.right ? room.right - box.right : box.left < room.left ? room.left - box.left : 0
    const dy = box.bottom > room.bottom ? room.bottom - box.bottom : box.top < room.top ? room.top - box.top : 0
    if (!dx && !dy) return
    const own = viewIsOwn()
    handle.api.viewport.panBy(Math.max(dx, room.left - box.left), dy)
    if (!own) fitted.current = handle.api.viewport.get()
  }

  useImperativeHandle(ref, () => ({
    fit,
    reveal,
    captureView: (rect) => {
      const view = handle.api.viewport.get()
      const size = [frame.current?.clientWidth, frame.current?.clientHeight]
      return () => {
        const el = frame.current
        if (!el) return
        if (el.clientWidth === size[0] && el.clientHeight === size[1]) return handle.api.viewport.setViewport(view)
        fit()
        if (rect) reveal(rect)
      }
    },
  }))

  // A layout effect, so a layout that answers onFitWidth is in place before the first paint.
  useLayoutEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () => ({ frame: el.clientWidth, stage: stageWidth(el) })
    let width = measure()
    answerWidth(el)
    fit()
    const observer = new ResizeObserver(() => {
      const now = measure()
      const [resized, besides] = [Math.abs(now.stage - width.stage) >= 1, Math.abs(now.frame - width.frame) >= 1]
      width = now
      if (resized) answerWidth(el)
      if (!resized && !besides) return
      // An inspector opening or closing beside a view the reader set leaves it as they set it.
      if (resized || !viewIsOwn()) fit()
      if (now.frame >= now.stage - 1) revealed.current = undefined
      else if (revealed.current) reveal(revealed.current)
    })
    observer.observe(el)
    observer.observe(el.parentElement!)
    return () => observer.disconnect()
    // Refit only when the frame, the content key or the bounds' size change.
  }, [fitKey, flush, bounds.right - bounds.left, bounds.bottom - bounds.top])

  // The fit's limits, for lighttable qa to tell a drawing shown as large as it may be from one shown too small.
  const zoomLimits = { "data-min-zoom": fitMinZoom, "data-max-zoom": fitMaxZoom, "data-flush": flush ? "" : undefined }

  return usePart(
    handle,
    "root",
    {},
    {
      ref: frame,
      className: ["lt-canvas", className].filter(Boolean).join(" "),
      style: autoHeight ? { height: height ?? autoHeight.min, minHeight: autoHeight.min } : undefined,
      ...zoomLimits,
      "aria-label": label,
      "aria-roledescription": "canvas",
      children: (
        <>
          <CanvasWorld>{children}</CanvasWorld>
          {!flush && <Toolbar className="lt-canvas-tools" aria-label={`${label} controls`}>
            {controls}
            <ToolbarButton className="lt-canvas-tool" aria-label="Zoom out" onClick={() => handle.api.viewport.zoomBy(1 / 1.25)}>
              <Minus aria-hidden="true" />
            </ToolbarButton>
            <ToolbarButton className="lt-canvas-tool" aria-label="Zoom in" onClick={() => handle.api.viewport.zoomBy(1.25)}>
              <Plus aria-hidden="true" />
            </ToolbarButton>
            <ToolbarButton className="lt-canvas-tool" aria-label="Fit to view" onClick={fit} data-canvas-fit="">
              <Maximize2 aria-hidden="true" />
            </ToolbarButton>
          </Toolbar>}
        </>
      ),
    },
    "div",
  )
}
