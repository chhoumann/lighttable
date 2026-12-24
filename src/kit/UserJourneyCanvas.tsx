import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from "@ui-sdk/react/dialog"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { Toggle } from "@ui-sdk/react/toggle"
import { ArrowLeft, ArrowRight, CornerDownRight, Expand, LogOut, Play, X } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState, type Ref, type RefObject } from "react"
import type { JourneyGraph, JourneyScreen, MediaKind, TransitionKind } from "../types/review"
import { ltAnchor } from "./anchors"
import { useTheme } from "./behaviors/useTheme"
import { boundsOf, measureLabel, routeEdges } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { BADGE, LABEL_MAX_WIDTH, columnsFor, layoutJourney, placeCallouts, type JourneyLayout } from "./journeys/flow"
import { TRANSITION_LABEL } from "./labels"
import { mediaKindOf } from "./media"
import { useOptionalPacket } from "./ReviewContext"
import "./UserJourneyCanvas.css"

export type JourneyMode = "canvas" | "walkthrough"

const DASHED: ReadonlySet<TransitionKind> = new Set(["error", "recovery", "exit"])

export interface UserJourneyCanvasProps {
  graph: JourneyGraph
  /** Pass with onNavigate to keep the journey and screen in the URL. Inline, the one journey shown. */
  journeyId?: string
  screenId?: string
  onNavigate?: (journeyId: string, screenId: string | undefined) => void
  defaultMode?: JourneyMode
  /** One journey sized for the reading column, with no journey tabs, e.g. in a walkthrough block. */
  inline?: boolean
  /** Cap the canvas height in px (default 1400, or 640 inline). */
  height?: number
}

/**
 * A screenshot, or a recording that plays muted and inline. With `controls` a recording shows its player; without,
 * it is a still of its first frame, as a canvas thumbnail is. `files` maps the names in screens/ to their URLs. A
 * screenshot of `map.png` that has a `map.dark.png` or `map.light.png` beside it shows the one the page's theme asks
 * for, so a capture of a themed product never sits in the other theme's page; in a `narrow` place, `map.narrow.png` and
 * its `map.narrow.dark.png` stand in for a picture too wide to read there. Inside a review, a screenshot carries its
 * pixel size, so the page holds its place while it loads.
 */
export function ScreenMedia({
  files,
  file,
  file2x,
  kind,
  alt,
  controls = false,
  narrow = false,
  videoRef,
}: {
  files: Record<string, string> | undefined
  file: string
  file2x?: string | null
  kind?: MediaKind
  alt: string
  controls?: boolean
  narrow?: boolean
  videoRef?: Ref<HTMLVideoElement>
}) {
  const [theme] = useTheme()
  // A file missing from screens/ keeps its bare name, so it fails as a request instead of rendering nothing.
  const as = (name: string, variant: string) => name.replace(/(?=\.\w+$)/, variant)
  const small = narrow && files?.[as(file, ".narrow")] !== undefined
  const shown = (name: string) => {
    const base = small ? as(name, ".narrow") : name
    return [as(base, `.${theme}`), base].find((candidate) => files?.[candidate] !== undefined) ?? name
  }
  const url = (name: string) => files?.[shown(name)] ?? name
  const [width, height] = useOptionalPacket()?.review.screenSizes?.[shown(file)] ?? []
  return mediaKindOf(file, kind) === "video" ? (
    <video ref={videoRef} src={url(file)} controls={controls} muted playsInline preload="metadata" aria-label={alt || undefined} data-screen-video="" />
  ) : (
    <img src={url(file)} srcSet={file2x ? `${url(file)} 1x, ${url(file2x)} 2x` : undefined} width={width} height={height} alt={alt} draggable={false} data-narrow={small ? "" : undefined} />
  )
}

export function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return size
}

function TransitionList({ graph, layout, screenId, onScreen }: { graph: JourneyGraph; layout: JourneyLayout; screenId: string; onScreen?: (id: string) => void }) {
  const outgoing = layout.transitions.filter((transition) => transition.source === screenId)
  if (outgoing.length === 0) return null
  return (
    <section className="jc-section">
      <h4>Where it goes</h4>
      <ul className="jc-transitions">
        {outgoing.map((transition) => {
          const target = graph.screens.find((screen) => screen.id === transition.target)?.title
          const content = (
            <>
              <span className="jc-transition-kind">{TRANSITION_LABEL[transition.kind]}</span>
              <span className="jc-transition-label">{transition.label}</span>
              <span className="jc-transition-target">
                {target && <CornerDownRight aria-hidden="true" className="jc-inline-icon" />}
                {target ?? layout.endpoints.find((endpoint) => endpoint.id === transition.target)?.label}
              </span>
            </>
          )
          return (
            <li key={transition.id} data-kind={transition.kind}>
              {target && onScreen ? (
                <button type="button" className="jc-transition" onClick={() => onScreen(transition.target)}>
                  {content}
                </button>
              ) : (
                <div className="jc-transition" data-static="">
                  {content}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function SpatialView({
  graph,
  layout,
  selectedId,
  onSelect,
  onWalkthrough,
  journeyId,
  maxHeight,
}: {
  graph: JourneyGraph
  layout: JourneyLayout
  selectedId: string | undefined
  onSelect: (id: string | undefined) => void
  onWalkthrough: (screenId: string) => void
  journeyId: string
  maxHeight: number
}) {
  const fontsReady = useFontsReady()
  const markerId = useId().replace(/:/g, "")
  const canvas = useRef<PanZoomCanvasHandle>(null)
  const routes = useMemo(
    () => new Map(routeEdges(layout.boxes, layout.transitions, measureLabel, LABEL_MAX_WIDTH).map((route) => [route.id, route])),
    [layout, fontsReady],
  )
  const bounds = boundsOf([...layout.boxes.values(), ...[...routes.values()].map((route) => route.extent)], 8)
  const selected = layout.screens.find((screen) => screen.id === selectedId)

  useEffect(() => {
    const box = selectedId ? layout.boxes.get(selectedId) : undefined
    if (box) canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })
  }, [selectedId, layout])

  return (
    <div className="lt-canvas-stage">
      <PanZoomCanvas
        ref={canvas}
        label="Journey canvas"
        bounds={bounds}
        fitKey={`${journeyId}:${layout.columns}`}
        className="jc-canvas"
        autoHeight={{ min: 360, max: maxHeight }}
      >
        <svg className="lt-edges" width={bounds.right} height={bounds.bottom} aria-hidden="true">
          <defs>
            {(["next", "branch", "error", "recovery", "exit"] as const).map((kind) => (
              <marker key={kind} id={`${markerId}-${kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" data-kind={kind}>
                <path d="M0,0 L10,5 L0,10 z" className="lt-edge-marker" />
              </marker>
            ))}
          </defs>
          {layout.transitions.map((transition) => {
            const route = routes.get(transition.id)
            return route ? (
              <path
                key={transition.id}
                d={route.path}
                className="lt-edge"
                data-route-ends={`${transition.source} ${transition.target}`}
                data-kind={transition.kind}
                data-dashed={DASHED.has(transition.kind) ? "" : undefined}
                markerEnd={`url(#${markerId}-${transition.kind})`}
              />
            ) : null
          })}
        </svg>
        {layout.screens.map((screen, index) => {
          const box = layout.boxes.get(screen.id)
          if (!box) return null
          return (
            <button
              key={screen.id}
              type="button"
              className="jc-node"
              data-canvas-node=""
              data-node-id={screen.id}
              data-selected={selectedId === screen.id ? "" : undefined}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              onClick={() => onSelect(selectedId === screen.id ? undefined : screen.id)}
              onDoubleClick={() => onWalkthrough(screen.id)}
              onFocus={() => canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })}
              aria-pressed={selectedId === screen.id}
            >
              <span className="jc-node-head">
                <span className="jc-node-step">{index + 1}</span>
                <span className="jc-node-title">{screen.title}</span>
              </span>
              <span className="jc-node-shot" data-lt-anchor={ltAnchor.media(screen.id)}>
                <ScreenMedia files={graph.assets} file={screen.assetFile} file2x={screen.asset2xFile} kind={screen.mediaKind} alt="" />
              </span>
            </button>
          )
        })}
        {layout.endpoints.map((endpoint) => {
          const box = layout.boxes.get(endpoint.id)
          return box ? (
            <div key={endpoint.id} className="jc-endpoint" data-canvas-node="" data-node-id={endpoint.id} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
              <LogOut aria-hidden="true" />
              <span>{endpoint.label}</span>
            </div>
          ) : null
        })}
        {layout.transitions.map((transition) => {
          const label = routes.get(transition.id)?.label
          return label ? (
            <span key={transition.id} className="lt-edge-label" data-edge-label="" data-kind={transition.kind} style={{ left: label.x, top: label.y, width: label.w, height: label.h }}>
              {label.lines.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </span>
          ) : null
        })}
      </PanZoomCanvas>

      {selected && (
        <aside className="lt-canvas-inspector" aria-label="Screen details" data-inspector="">
          <div className="lt-canvas-inspector-scroll">
          <button type="button" className="lt-button lt-canvas-inspector-close" data-variant="ghost" data-icon-only="" onClick={() => onSelect(undefined)} aria-label="Close details">
            <X aria-hidden="true" />
          </button>
          <div className="jc-inspector-body">
            <p className="lt-eyebrow lt-parts">
              <span>Step {layout.screens.indexOf(selected) + 1}</span>
              {selected.actor && <span>{selected.actor}</span>}
            </p>
            <h3>{selected.title}</h3>
            <p className="jc-caption">{selected.caption}</p>
            <button type="button" className="lt-button" data-variant="solid" onClick={() => onWalkthrough(selected.id)}>
              <Play aria-hidden="true" />
              Walk through from here
            </button>
            <TransitionList graph={graph} layout={layout} screenId={selected.id} onScreen={onSelect} />
          </div>
          </div>
        </aside>
      )}
    </div>
  )
}

/** A screenshot at actual size, scrollable, over the page. */
export function ScreenLightbox({ graph, screen, open, onOpenChange }: { graph: JourneyGraph; screen: JourneyScreen; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="jc-lightbox-backdrop" />
      <DialogContent className="jc-lightbox" data-lightbox="">
        <div className="jc-lightbox-head">
          <DialogTitle className="jc-lightbox-title">{screen.title}</DialogTitle>
          <span className="lt-mono jc-lightbox-scale">Actual size</span>
          <DialogClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close">
            <X aria-hidden="true" />
          </DialogClose>
        </div>
        <div className="jc-lightbox-scroll">
          <ScreenMedia files={graph.assets} file={screen.assetFile} file2x={screen.asset2xFile} kind={screen.mediaKind} alt={screen.caption} controls />
        </div>
      </DialogContent>
    </Dialog>
  )
}

export interface ScreenShotProps {
  graph: JourneyGraph
  screen: JourneyScreen
  markers: boolean
  activePin: string | null
  onActivePin: (id: string | null) => void
  /** Opens the image at actual size. */
  onZoom: () => void
  /** Carry the screen's media anchor; off when a feedback annotator around the shot carries it. */
  anchor?: boolean
  /** Shown in a column too narrow for a desktop's picture. */
  narrow?: boolean
  videoRef?: Ref<HTMLVideoElement>
}

/** A screen as a guided view shows it: an image that opens at actual size, or a recording that plays muted inline, under its pins. */
export function ScreenShot({ graph, screen, markers, activePin, onActivePin, onZoom, anchor = true, narrow, videoRef }: ScreenShotProps) {
  return (
    <div className="jc-shot" data-lt-anchor={anchor ? ltAnchor.media(screen.id) : undefined}>
      {mediaKindOf(screen.assetFile, screen.mediaKind) === "video" ? (
        <ScreenMedia files={graph.assets} file={screen.assetFile} kind="video" alt={screen.caption} controls videoRef={videoRef} />
      ) : (
        <button type="button" className="jc-shot-zoom" onClick={onZoom} aria-label={`View ${screen.title} at actual size`}>
          <ScreenMedia files={graph.assets} file={screen.assetFile} file2x={screen.asset2xFile} kind="image" alt={screen.caption} narrow={narrow} />
        </button>
      )}
      <Callouts screen={screen} markers={markers} activePin={activePin} onActive={onActivePin} />
    </div>
  )
}

function Callouts({ screen, markers, activePin, onActive }: { screen: JourneyScreen; markers: boolean; activePin: string | null; onActive: (id: string | null) => void }) {
  const shot = useRef<HTMLDivElement>(null)
  const { width, height } = useSize(shot)
  const placed = useMemo(() => (width > 0 ? placeCallouts(screen.pins, width, height) : []), [screen, width, height])
  const leader = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
    const ux = (to.x - from.x) / length
    const uy = (to.y - from.y) / length
    return { x1: from.x + ux * (BADGE / 2), y1: from.y + uy * (BADGE / 2), x2: to.x - ux * 3, y2: to.y - uy * 3 }
  }
  return (
    <div ref={shot} className="jc-overlay" aria-hidden={!markers}>
      <svg className="jc-leaders" width={width} height={height} aria-hidden="true">
        {placed.map(({ pin, badge, point }) =>
          point && (markers || activePin === pin.id) ? (
            <line key={pin.id} {...leader(badge, point)} data-active={activePin === pin.id ? "" : undefined} />
          ) : null,
        )}
      </svg>
      {placed.map(({ pin, number, badge, point }) => {
        const active = activePin === pin.id
        if (!markers && !active) return null
        return (
          <div key={pin.id} className="jc-callout" data-active={active ? "" : undefined}>
            {pin.region && (
              <span className="jc-region" style={{ left: `${pin.region.x}%`, top: `${pin.region.y}%`, width: `${pin.region.w}%`, height: `${pin.region.h}%` }} />
            )}
            {point && active && <span className="jc-halo" style={{ left: point.x, top: point.y }} />}
            <button
              type="button"
              className="jc-marker"
              data-callout-marker=""
              style={{ left: badge.x - BADGE / 2, top: badge.y - BADGE / 2 }}
              onMouseEnter={() => onActive(pin.id)}
              onMouseLeave={() => onActive(null)}
              onFocus={() => onActive(pin.id)}
              onBlur={() => onActive(null)}
              aria-label={`${number}. ${pin.label}`}
            >
              {number}
            </button>
          </div>
        )
      })}
    </div>
  )
}

function WalkthroughView({ graph, layout, screenId, onScreen, scoped }: { graph: JourneyGraph; layout: JourneyLayout; screenId: string; onScreen: (id: string) => void; scoped: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const index = Math.max(0, layout.screens.findIndex((screen) => screen.id === screenId))
  const screen = layout.screens[index]
  const [markers, setMarkers] = useState(true)
  const [activePin, setActivePin] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const prev = layout.screens[index - 1]
  const next = layout.screens[index + 1]

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement
      if (target.closest("input, textarea, select, [contenteditable], [role=tablist], [role=radiogroup], [role=toolbar], [role=dialog]")) return
      // Inline in the reading flow, the arrows step this journey only while focus is inside it, so they still scroll the page.
      if (scoped && !root.current?.contains(target)) return
      if (event.key === "ArrowLeft" && prev) onScreen(prev.id)
      else if (event.key === "ArrowRight" && next) onScreen(next.id)
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [prev, next, onScreen, scoped])

  useEffect(() => setActivePin(null), [screenId])

  if (!screen) return null

  return (
    <div ref={root} className="jc-walk" data-journey-walkthrough="">
      <div className="jc-steps" role="group" aria-label="Steps">
        <button type="button" className="lt-button" data-icon-only="" onClick={() => prev && onScreen(prev.id)} disabled={!prev} aria-label="Previous step">
          <ArrowLeft aria-hidden="true" />
        </button>
        <ol className="jc-step-list">
          {layout.screens.map((item, itemIndex) => (
            <li key={item.id}>
              <button
                type="button"
                className="jc-step"
                aria-current={item.id === screen.id ? "step" : undefined}
                aria-label={`Step ${itemIndex + 1}: ${item.title}`}
                title={item.title}
                onClick={() => onScreen(item.id)}
              >
                {itemIndex + 1}
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="lt-button" data-icon-only="" onClick={() => next && onScreen(next.id)} disabled={!next} aria-label="Next step">
          <ArrowRight aria-hidden="true" />
        </button>
        <span className="jc-step-hint">← → to step</span>
      </div>

      <div className="jc-walk-split">
        <figure className="jc-stage">
          <header className="jc-stage-head">
            <p className="lt-eyebrow lt-parts">
              <span>
                Step {index + 1} of {layout.screens.length}
              </span>
              {screen.actor && <span>{screen.actor}</span>}
            </p>
            <h3 className="jc-stage-title">{screen.title}</h3>
            <p className="jc-caption">{screen.caption}</p>
          </header>
          <div className="jc-shot-frame">
            <ScreenShot graph={graph} screen={screen} markers={markers} activePin={activePin} onActivePin={setActivePin} onZoom={() => setZoomed(true)} />
          </div>
        </figure>

        <aside className="jc-walk-inspector" aria-label="Callouts and transitions">
          <div className="jc-walk-inspector-head">
            <h4>Callouts</h4>
            <Toggle className="jc-toggle" pressed={markers} onPressedChange={setMarkers} aria-label="Show markers on the screenshot">
              Markers
            </Toggle>
            <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={() => setZoomed(true)} aria-label="Actual size">
              <Expand aria-hidden="true" />
            </button>
          </div>
          <ol className="jc-callouts">
            {screen.pins.map((pin, pinIndex) => (
              <li key={pin.id} data-active={activePin === pin.id ? "" : undefined} onMouseEnter={() => setActivePin(pin.id)} onMouseLeave={() => setActivePin(null)}>
                <span className="jc-callout-number" aria-hidden="true">
                  {pinIndex + 1}
                </span>
                <div>
                  <p className="jc-callout-label">{pin.label}</p>
                  <p className="jc-callout-text">{pin.explanation}</p>
                </div>
              </li>
            ))}
          </ol>
          <TransitionList graph={graph} layout={layout} screenId={screen.id} onScreen={onScreen} />
          {screen.route && (
            <section className="jc-section">
              <h4>Route</h4>
              <p className="lt-mono jc-route">{screen.route}</p>
              {screen.provenance && graph.provenance?.[screen.provenance] && <p className="jc-provenance">{graph.provenance[screen.provenance]}</p>}
            </section>
          )}
        </aside>
      </div>
      <ScreenLightbox graph={graph} screen={screen} open={zoomed} onOpenChange={setZoomed} />
    </div>
  )
}

export function UserJourneyCanvas({ graph, journeyId, screenId, onNavigate, defaultMode, inline = false, height }: UserJourneyCanvasProps) {
  const [mode, setMode] = useState<JourneyMode>(defaultMode ?? (screenId ? "walkthrough" : "canvas"))
  const [own, setOwn] = useState<{ journeyId?: string; screenId?: string }>(inline ? { journeyId, screenId } : {})
  const root = useRef<HTMLDivElement>(null)
  const { width } = useSize(root)
  const columns = columnsFor(width)
  const current = onNavigate ? { journeyId, screenId } : own
  const navigate = (nextJourney: string, nextScreen: string | undefined) =>
    onNavigate ? onNavigate(nextJourney, nextScreen) : setOwn({ journeyId: nextJourney, screenId: nextScreen })
  const journey = graph.journeys.find((item) => item.id === current.journeyId) ?? graph.journeys[0]
  const layouts = useMemo(() => new Map(graph.journeys.map((item) => [item.id, layoutJourney(graph, item, columns)])), [graph, columns])
  const maxHeight = height ?? (inline ? 640 : 1400)

  const modes = (
    <SegmentedControl value={mode} onValueChange={(value) => value && setMode(value as JourneyMode)} aria-label="Journey view" className="jc-mode">
      <SegmentedControlIndicator />
      <SegmentedControlItem value="canvas" data-mode-option="canvas">
        Spatial canvas
      </SegmentedControlItem>
      <SegmentedControlItem value="walkthrough" data-mode-option="walkthrough">
        Guided walkthrough
      </SegmentedControlItem>
    </SegmentedControl>
  )
  const panel = (item: (typeof graph.journeys)[number]) => {
    const layout = layouts.get(item.id)
    if (!layout) return null
    const firstScreen = layout.screens[0]?.id ?? ""
    return (
      <>
        {item.summary && (
          <p className="jc-summary">
            {item.actors && item.actors.length > 0 && <span className="jc-actors">{item.actors.join(", ")}</span>}
            {item.summary}
          </p>
        )}
        {mode === "canvas" ? (
          <SpatialView
            graph={graph}
            layout={layout}
            journeyId={item.id}
            selectedId={current.screenId}
            onSelect={(id) => navigate(item.id, id)}
            onWalkthrough={(id) => {
              navigate(item.id, id)
              setMode("walkthrough")
            }}
            maxHeight={maxHeight}
          />
        ) : (
          <WalkthroughView graph={graph} layout={layout} screenId={current.screenId ?? firstScreen} onScreen={(id) => navigate(item.id, id)} scoped={inline} />
        )}
      </>
    )
  }

  return (
    <div ref={root} className="jc" data-journey-canvas="" data-mode={mode} data-inline={inline ? "" : undefined}>
      {journey && width > 0 && inline && (
        <div className="jc-panel">
          <div className="jc-bar">{modes}</div>
          {panel(journey)}
        </div>
      )}
      {journey && width > 0 && !inline && (
        <Tabs value={journey.id} onValueChange={(value) => value && navigate(value, undefined)} className="jc-tabs">
          <div className="jc-bar">
            <TabsList aria-label="Journeys">
              {graph.journeys.map((item) => (
                <TabsTab key={item.id} value={item.id}>
                  {item.title}
                </TabsTab>
              ))}
            </TabsList>
            {modes}
          </div>
          {graph.journeys.map((item) => (
            <TabsPanel key={item.id} value={item.id} className="jc-panel">
              {panel(item)}
            </TabsPanel>
          ))}
        </Tabs>
      )}
    </div>
  )
}
