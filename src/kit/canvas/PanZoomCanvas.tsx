import type { CanvasRect } from "@ui-sdk/core"
import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar"
import { Maximize2, Minus, Plus } from "lucide-react"
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { canvasViewport } from "../behaviors/viewport"
import "./PanZoomCanvas.css"

const PADDING = 24

export interface PanZoomCanvasHandle {
  fit: () => void
  /**
   * Pan the least distance that shows a canvas box clear of the stage's
   * floating inspector, where one covers the frame. A drawing the frame
   * shows whole stays whole: when the box cannot clear the inspector without
   * pushing the rest out, the drawing zooms out to fit beside it, down to the
   * minimum zoom.
   */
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
   * so a layout can fit the frame instead of running past its edge. With
   * autoHeight, a layout that answers always opens whole.
   */
  onFitWidth?: (width: number) => void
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

/** How far the floating inspector in the canvas's stage covers the frame from its right edge; 0 where it sits elsewhere, as under the canvas on a phone. */
function inspectorCover(el: HTMLElement): number {
  const inspector = el.parentElement?.querySelector(":scope > [data-inspector]")
  if (!inspector) return 0
  const frame = el.getBoundingClientRect()
  const box = inspector.getBoundingClientRect()
  if (box.top >= frame.bottom || box.bottom <= frame.top) return 0
  return Math.max(0, frame.left + el.clientLeft + el.clientWidth - box.left)
}

export function PanZoomCanvas({
  label,
  bounds,
  fitKey,
  fitMaxZoom = 1,
  fitMinZoom = 0.45,
  autoHeight,
  onFitWidth,
  className,
  children,
  controls,
  ref,
}: PanZoomCanvasProps) {
  const handle = usePrimitive(canvasViewport, {})
  const boundsRef = useRef(bounds)
  boundsRef.current = bounds
  const frame = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number>()
  // The inner height fit() gave an auto-height frame. A reveal that runs right after a fit,
  // before that height reaches the DOM, measures against it.
  const fitHeight = useRef<number | null>(null)
  const activeMinZoom = useRef(fitMinZoom)

  const padFor = (frameWidth: number) => (frameWidth <= 540 ? 12 : PADDING)
  const fitWidthFor = (frameWidth: number) => (frameWidth - 2 * padFor(frameWidth)) / (frameWidth <= 540 ? Math.max(fitMinZoom, 0.72) : fitMinZoom)

  const fit = () => {
    const el = frame.current
    if (!el) return
    const { left, top, right, bottom } = boundsRef.current
    const width = Math.max(1, right - left)
    const tall = Math.max(1, bottom - top)
    const frameWidth = el.clientWidth
    const pad = padFor(frameWidth)
    const above = topRoom(el)
    // One rule for both directions: the largest zoom that shows the whole drawing across the frame and within its
    // height, kept between the zoom limits. On narrow screens where a tall map stacks vertically, keep the zoom
    // legible horizontally instead of shrinking a single column down to the desktop min-zoom floor.
    const across = (frameWidth - 2 * pad) / width
    const down = ((autoHeight?.max ?? el.clientHeight) - above - pad) / tall
    const minZoom = autoHeight && frameWidth <= 540 && tall > width * 1.4 ? Math.min(across, Math.max(fitMinZoom, 0.82)) : fitMinZoom
    activeMinZoom.current = minZoom
    el.dataset.minZoom = String(minZoom)
    let zoom = clamp(Math.min(across, down), minZoom, fitMaxZoom)
    let frameHeight = el.clientHeight
    if (autoHeight) {
      frameHeight = Math.max(autoHeight.min, Math.round(tall * zoom + above + pad))
      fitHeight.current = frameHeight - (el.offsetHeight - el.clientHeight)
      setHeight(frameHeight)
    }
    const room = frameHeight - above - pad
    // The frame's height is whole pixels; a frame rounded down takes the drawing a hair smaller to match.
    zoom = Math.max(minZoom, Math.min(zoom, room / tall))
    const x = width * zoom <= frameWidth - 2 * pad ? (frameWidth - width * zoom) / 2 - left * zoom : pad - left * zoom
    const y = tall * zoom <= room ? above + (room - tall * zoom) / 2 - top * zoom : above - top * zoom
    handle.api.viewport.setViewport({ x, y, zoom })
  }

  const reveal = (rect: CanvasRect) => {
    const el = frame.current
    if (!el) return
    const pad = padFor(el.clientWidth)
    const minZoom = activeMinZoom.current
    const height = fitHeight.current ?? el.clientHeight
    const room = { left: pad, top: topRoom(el), right: el.clientWidth - inspectorCover(el) - pad, bottom: height - pad }
    const onScreen = (box: CanvasRect) => {
      const { x, y, zoom } = handle.api.viewport.get()
      return { left: x + box.left * zoom, top: y + box.top * zoom, right: x + box.right * zoom, bottom: y + box.bottom * zoom }
    }
    const drawing = boundsRef.current
    const shown = onScreen(drawing)
    const whole = shown.left >= -0.5 && shown.top >= -0.5 && shown.right <= el.clientWidth + 0.5 && shown.bottom <= height + 0.5
    const { zoom } = handle.api.viewport.get()
    const width = drawing.right - drawing.left
    const tall = drawing.bottom - drawing.top
    const fits = clamp(Math.min((room.right - room.left) / width, (room.bottom - room.top) / tall), minZoom, zoom)
    // Panning would push part of a whole drawing out of the frame: zoom it out to fit beside the inspector instead.
    if (whole && fits < zoom && onScreen(rect).right > room.right) {
      const x = room.left + (room.right - room.left - width * fits) / 2 - drawing.left * fits
      const y = room.top + Math.max(0, (room.bottom - room.top - tall * fits) / 2) - drawing.top * fits
      handle.api.viewport.setViewport({ x, y, zoom: fits })
    }
    // Then the least pan that shows the box, which a drawing zoomed out to fit needs only at the minimum zoom.
    const screen = onScreen(rect)
    const dx = screen.right > room.right ? room.right - screen.right : screen.left < room.left ? room.left - screen.left : 0
    const dy = screen.bottom > room.bottom ? room.bottom - screen.bottom : screen.top < room.top ? room.top - screen.top : 0
    if (dx || dy) handle.api.viewport.panBy(Math.max(dx, room.left - screen.left), dy)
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
    let width = el.clientWidth
    onFitWidth?.(fitWidthFor(width))
    fit()
    const observer = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) < 1) return
      width = el.clientWidth
      onFitWidth?.(fitWidthFor(width))
      fit()
    })
    observer.observe(el)
    return () => observer.disconnect()
    // Refit only when the frame, the content key or the bounds' size change.
  }, [fitKey, bounds.right - bounds.left, bounds.bottom - bounds.top])

  // The fit's limits, for lighttable qa to tell a drawing shown as large as it may be from one shown too small.
  const zoomLimits = { "data-min-zoom": fitMinZoom, "data-max-zoom": fitMaxZoom }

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
          <Toolbar className="lt-canvas-tools" aria-label={`${label} controls`}>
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
          </Toolbar>
        </>
      ),
    },
    "div",
  )
}
