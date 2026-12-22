import { Clock, Crosshair, Quote, SquareDashed, Workflow, X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { AnchorTarget } from "../types/feedback"
import { domSelector } from "./anchors"
import { useFeedback, type AnchorCandidate, type AskOutcome, type PendingAnchor } from "./feedback"
import "./AnchorPopover.css"

/*
  Pinning a note or a question to what the reviewer reads. Selecting text in
  an anchored part of the brief, clicking a diagram node, or marking a
  region of a screenshot offers a small Ask and Note pill there. Either
  opens one popover beside the spot, a sheet on a phone, that neither dims
  the page nor moves it: ask an agent about the spot, or add a note to the
  draft. A drafted note leaves a numbered pin on its spot.
*/

const STATUS: Record<string, string> = { exported: "Exported", stored: "Stored", delivered: "Delivered", failed: "Failed", queued: "Queued", answered: "Answered" }
/** A press that moves less than a native drag's threshold is a click: it marks a point, not a region. */
const DRAG_PX = 4
/** The popover's own breakpoint: under it, the popover is a sheet along the bottom edge. */
const SHEET = "(max-width: 767px)"

export const statusLabel = (status: string) => STATUS[status] ?? status

/** A video moment as m:ss. */
function formatMoment(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/** One line that says where a note points: the quote, the node and its line, the region, or the moment. */
export function Provenance({ anchor, pin }: { anchor: AnchorTarget; pin: number }) {
  let icon: ReactNode
  let body: ReactNode
  if (anchor.diagramNode) {
    icon = <Workflow aria-hidden="true" />
    body = (
      <>
        <span className="ap-prov-text">{anchor.diagramNode.nodeId}</span>
        {anchor.diagramNode.line !== undefined && <span className="ap-prov-line">L{anchor.diagramNode.line}</span>}
      </>
    )
  } else if (anchor.imageRegion) {
    icon = <SquareDashed aria-hidden="true" />
    body = <span className="ap-prov-text">Region {pin}</span>
  } else if (anchor.imageXy) {
    icon = <Crosshair aria-hidden="true" />
    body = <span className="ap-prov-text">Point {pin}</span>
  } else if (anchor.videoTimestampMs !== undefined) {
    icon = <Clock aria-hidden="true" />
    body = <span className="ap-prov-text ap-prov-num">{formatMoment(anchor.videoTimestampMs)}</span>
  } else {
    icon = <Quote aria-hidden="true" />
    body = <span className="ap-prov-text">{anchor.textQuote ? anchor.textQuote.exact.trim() : anchor.ltAnchor}</span>
  }
  return (
    <span className="ap-prov" data-provenance="">
      {icon}
      {body}
    </span>
  )
}

/** Gives focus back to where the reviewer was, making a plain element focusable for that one visit. */
function restoreFocus(el: Element | null) {
  if (!(el instanceof HTMLElement || el instanceof SVGElement) || !el.isConnected) return
  if (!el.matches("a[href], button, input, textarea, select, summary, [tabindex]")) {
    el.setAttribute("tabindex", "-1")
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true })
  }
  el.focus({ preventScroll: true })
}

const box = (rect: DOMRect | DOMRectReadOnly) => ({ top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right })

/** A text quote of the selection, with up to 32 characters of context each side, enough to find one phrase again in a paragraph. */
function quoteOf(range: Range, within: Element) {
  const before = document.createRange()
  before.setStart(within, 0)
  before.setEnd(range.startContainer, range.startOffset)
  const after = document.createRange()
  after.setStart(range.endContainer, range.endOffset)
  after.setEnd(within, within.childNodes.length)
  return { exact: range.toString(), prefix: before.toString().slice(-32), suffix: after.toString().slice(0, 32) }
}

/** Offers the pill for a text selection inside an anchored part of the page. */
function useSelectionCandidate(page: HTMLElement | null) {
  const { offer } = useFeedback()
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const selection = document.getSelection()
      const range = selection && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : null
      const start = range?.commonAncestorContainer
      const host = start && (start instanceof Element ? start : start.parentElement)
      const anchorEl = host?.closest("[data-lt-anchor]")
      const inPage = anchorEl && page?.contains(anchorEl) && !host?.closest("textarea, input, [data-ap-ui]")
      offer((current) => {
        if (!range || !anchorEl || !inPage || range.toString().trim() === "") return current?.anchor.textQuote ? null : current
        // Code lines on one side anchor to the first line, with the lines the selection covers.
        const [first, last] = [range.startContainer, range.endContainer].map((node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-lt-line]"))
        const sideOf = (el: HTMLElement) => el.getAttribute("data-lt-anchor")?.split(":").slice(0, 3).join(":")
        const lines = first && last && anchorEl.contains(first) && sideOf(first) === sideOf(last) ? ([Number(first.dataset.ltLine), Number(last.dataset.ltLine)] as [number, number]) : undefined
        const at = lines ? first! : anchorEl
        return {
          anchor: { ltAnchor: at.getAttribute("data-lt-anchor")!, domSelector: domSelector(at), textQuote: quoteOf(range, anchorEl), ...(lines && { lineRange: lines }) },
          returnFocus: at,
          rect: box(range.getBoundingClientRect()),
        }
      })
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    document.addEventListener("selectionchange", schedule)
    return () => {
      document.removeEventListener("selectionchange", schedule)
      cancelAnimationFrame(frame)
    }
  }, [offer, page])
}

/** Where a floating thing goes inside the page: centered on the spot, above it unless the top bar is in the way. */
function placeOver(rect: AnchorCandidate["rect"], page: DOMRect, width: number, height: number) {
  const topBar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--topbar-height")) || 0
  const above = rect.top - height - 8 > topBar
  const left = Math.min(Math.max((rect.left + rect.right) / 2 - width / 2, 8), window.innerWidth - width - 8)
  return { top: (above ? rect.top - height - 8 : rect.bottom + 8) - page.top, left: left - page.left }
}

/** The Ask and Note pill, which follows a new spot with no motion. */
function Pill({ page }: { page: HTMLElement | null }) {
  const feedback = useFeedback()
  const { candidate } = feedback
  const pill = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const el = pill.current
    if (!candidate || !el || !page) return setAt(null)
    setAt(placeOver(candidate.rect, page.getBoundingClientRect(), el.offsetWidth, el.offsetHeight))
  }, [candidate, page])
  if (!candidate || feedback.pending) return null
  const open = (mode: PendingAnchor["mode"]) => {
    feedback.setPending({ ...candidate, mode })
    feedback.offer(null)
  }
  return (
    <div ref={pill} className="ap-pill" role="toolbar" aria-label="Pin to this spot" data-ap-ui="" data-anchor-pill="" style={at ? { top: at.top, left: at.left } : { visibility: "hidden" }}>
      {/* A press here must not clear the selection it acts on. */}
      <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => open("ask")} data-pill-ask="">
        Ask
      </button>
      <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => open("note")} data-pill-note="">
        Note
      </button>
    </div>
  )
}

function Popover() {
  const feedback = useFeedback()
  const pending = feedback.pending!
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = useState(pending.mode)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<{ question: string; outcome: AskOutcome } | null>(null)
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  const pin = feedback.pins.length + 1

  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    if (window.matchMedia(SHEET).matches) return setAt(null)
    const { rect } = pending
    const width = el.offsetWidth
    const height = el.offsetHeight
    const below = rect.bottom + 8 + height < window.innerHeight - 8
    const left = Math.min(Math.max((rect.left + rect.right) / 2 - width / 2, 8), window.innerWidth - width - 8)
    setAt({ top: (below ? rect.bottom + 8 : Math.max(rect.top - 8 - height, 8)) + window.scrollY, left: left + window.scrollX })
  }, [pending, outcome])

  useEffect(() => field.current?.focus({ preventScroll: true }), [mode])

  const close = () => {
    feedback.setPending(null)
    restoreFocus(pending.returnFocus)
  }
  useEffect(() => {
    // A press anywhere else closes the popover without taking the press; the page keeps its scroll.
    const away = (event: globalThis.PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) feedback.setPending(null)
    }
    document.addEventListener("pointerdown", away, true)
    return () => document.removeEventListener("pointerdown", away, true)
  }, [feedback])

  const submit = async () => {
    const note = text.trim()
    if (!note || busy) return
    if (mode === "note") {
      feedback.addNote(pending, "annotation", note)
      close()
      return
    }
    setBusy(true)
    setOutcome({ question: note, outcome: await feedback.ask(pending, note) })
    setBusy(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      close()
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.stopPropagation()
      void submit()
    }
  }
  const answer = outcome?.outcome.kind === "answer" ? outcome.outcome.result : null
  const sentOut = outcome?.outcome.kind === "bundle" ? outcome.outcome.result : null

  return createPortal(
    <div
      ref={panel}
      className="ap-popover"
      role="dialog"
      aria-label={mode === "ask" ? "Ask the agent about this spot" : "Add a note to the draft"}
      data-ap-ui=""
      data-anchor-popover={mode}
      onKeyDown={onKeyDown}
      style={at ? { top: at.top, left: at.left } : undefined}
    >
      <div className="ap-head">
        <Provenance anchor={pending.anchor} pin={pin} />
        <button type="button" className="lt-button ap-close" data-variant="ghost" data-icon-only="" onClick={close} aria-label="Close">
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="ap-modes" role="group" aria-label="Mode">
        <button type="button" aria-pressed={mode === "ask"} onClick={() => setMode("ask")} data-mode="ask">
          Ask agent
        </button>
        <button type="button" aria-pressed={mode === "note"} onClick={() => setMode("note")} data-mode="note">
          Add to draft
        </button>
      </div>
      <textarea
        ref={field}
        className="ap-field"
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={mode === "ask" ? "Ask about this..." : "Add a note..."}
        aria-label={mode === "ask" ? "Question" : "Note"}
        data-anchor-field=""
      />
      {answer && (
        <div className="ap-result" role="status" data-ask-result={answer.status}>
          {answer.answer ? <p className="ap-answer">{answer.answer}</p> : <p className="ap-answer-status">{statusLabel(answer.status)}{answer.note ? `: ${answer.note}` : ""}</p>}
          {answer.status === "answered" && answer.answer && (
            <button
              type="button"
              className="lt-link-button ap-attach"
              onClick={() => {
                feedback.addNote(pending, "question", `${outcome!.question}\n\nAgent: ${answer.answer}`)
                close()
              }}
              data-attach=""
            >
              Attach to draft
            </button>
          )}
        </div>
      )}
      {sentOut && (
        <p className="ap-result ap-answer-status" role="status" data-ask-result={sentOut.status}>
          {statusLabel(sentOut.status)} as a question of its own{sentOut.note ? `. ${sentOut.note}` : ""}
        </p>
      )}
      <div className="ap-foot">
        <span className="ap-hint" aria-hidden="true">
          {/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl"} Enter
        </span>
        <button type="button" className="lt-button ap-submit" data-variant="solid" onClick={() => void submit()} disabled={busy || text.trim() === ""} data-anchor-submit="">
          {mode === "ask" ? (busy ? "Asking..." : "Ask") : "Add to draft"}
        </button>
      </div>
    </div>,
    document.body,
  )
}

interface PinSpot {
  id: string
  n: number
  top: number
  left: number
  region?: { top: number; left: number; width: number; height: number }
}

/** A numbered pin on each drafted note's spot, and a region's outline. They follow the page as it reflows. */
function Pins({ page: root }: { page: HTMLElement | null }) {
  const { pins } = useFeedback()
  const [spots, setSpots] = useState<PinSpot[]>([])
  useLayoutEffect(() => {
    if (!root) return
    const measure = () => {
      const origin = root.getBoundingClientRect()
      const next: PinSpot[] = []
      pins.forEach((item, i) => {
        const el = root.querySelector(item.anchor.domSelector)
        if (!el) return
        const rect = el.getBoundingClientRect()
        const { imageRegion, imageXy } = item.anchor
        const x = (fraction: number) => rect.left - origin.left + fraction * rect.width
        const y = (fraction: number) => rect.top - origin.top + fraction * rect.height
        if (imageRegion) {
          const [rx, ry, rw, rh] = imageRegion
          next.push({ id: item.id, n: i + 1, top: y(ry), left: x(rx), region: { top: y(ry), left: x(rx), width: rw * rect.width, height: rh * rect.height } })
        } else if (imageXy) next.push({ id: item.id, n: i + 1, top: y(imageXy[1]), left: x(imageXy[0]) })
        else next.push({ id: item.id, n: i + 1, top: y(0), left: x(1) })
      })
      setSpots(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [pins, root])
  return (
    <div className="ap-pins" aria-hidden="true">
      {spots.map((spot) => (
        <span key={spot.id}>
          {spot.region && <span className="ap-region" style={spot.region} />}
          <span className="ap-pin" style={{ top: spot.top, left: spot.left }} data-pin={spot.n}>
            {spot.n}
          </span>
        </span>
      ))}
    </div>
  )
}

/**
 * The page's annotation layer: the pill, the popover, and the pins. Lives inside the page it annotates, which it takes
 * as an element, not a ref: a draft restored on load has pins to place before a ref on the page would be set.
 */
export function AnchorLayer({ page }: { page: HTMLElement | null }) {
  const feedback = useFeedback()
  useSelectionCandidate(page)
  useEffect(() => {
    if (!feedback.candidate || feedback.candidate.anchor.textQuote) return
    // A node or region offer goes away on a press elsewhere or on Escape, the way a text selection does.
    const away = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as Element).closest("[data-ap-ui]")) feedback.offer(null)
    }
    document.addEventListener("pointerdown", away, true)
    document.addEventListener("keydown", away)
    return () => {
      document.removeEventListener("pointerdown", away, true)
      document.removeEventListener("keydown", away)
    }
  }, [feedback])
  return (
    <>
      <Pins page={page} />
      <Pill page={page} />
      {feedback.pending && <Popover key={feedback.pending.anchor.domSelector + feedback.pending.mode} />}
    </>
  )
}

/**
 * A screenshot or recording a reviewer can mark. On an image, Annotate region lets them drag a rectangle, or click a
 * point; on a recording, Note this moment takes the frame it is paused on. The wrapper is the media's anchor and box.
 */
export function MediaAnnotator({ name, path, video, children }: { name: string; path: string; video: boolean; children: ReactNode }) {
  const feedback = useFeedback()
  const host = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [marking, setMarking] = useState(false)
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const offerAt = (anchor: Partial<AnchorTarget>, rect: AnchorCandidate["rect"]) => {
    const el = host.current!
    feedback.offer({ anchor: { ltAnchor: name, domSelector: domSelector(el), ...anchor }, path, returnFocus: toggle.current, rect })
  }
  const onToggle = () => {
    if (!video) return setMarking((on) => !on)
    const player = host.current?.querySelector("video")
    if (!player) return
    player.pause()
    offerAt({ videoTimestampMs: Math.round(player.currentTime * 1000) }, box(toggle.current!.getBoundingClientRect()))
  }
  const point = (event: PointerEvent) => {
    const rect = host.current!.getBoundingClientRect()
    return { x: Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1), y: Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1) }
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const { x, y } = point(event)
    setDrag({ x0: x, y0: y, x1: x, y1: y })
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return
    const { x, y } = point(event)
    setDrag({ ...drag, x1: x, y1: y })
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return
    const rect = host.current!.getBoundingClientRect()
    const { x, y } = point(event)
    const [left, right] = [Math.min(drag.x0, x), Math.max(drag.x0, x)]
    const [top, bottom] = [Math.min(drag.y0, y), Math.max(drag.y0, y)]
    setDrag(null)
    setMarking(false)
    const round = (n: number) => Math.round(n * 10000) / 10000
    const spot = { top: rect.top + top * rect.height, left: rect.left + left * rect.width, bottom: rect.top + bottom * rect.height, right: rect.left + right * rect.width }
    if ((right - left) * rect.width < DRAG_PX && (bottom - top) * rect.height < DRAG_PX) offerAt({ imageXy: [round(x), round(y)] }, spot)
    else offerAt({ imageRegion: [round(left), round(top), round(right - left), round(bottom - top)] }, spot)
  }
  return (
    <div ref={host} className="ap-media" data-lt-anchor={name} data-marking={marking ? "" : undefined}>
      {children}
      {marking && (
        <div className="ap-capture" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} data-ap-ui="" data-region-capture="">
          {drag && (
            <span
              className="ap-drag"
              style={{ left: `${Math.min(drag.x0, drag.x1) * 100}%`, top: `${Math.min(drag.y0, drag.y1) * 100}%`, width: `${Math.abs(drag.x1 - drag.x0) * 100}%`, height: `${Math.abs(drag.y1 - drag.y0) * 100}%` }}
            />
          )}
        </div>
      )}
      <button ref={toggle} type="button" className="ap-annotate" aria-pressed={video ? undefined : marking} onClick={onToggle} data-ap-ui="" data-annotate-media={name}>
        {video ? <Clock aria-hidden="true" /> : <SquareDashed aria-hidden="true" />}
        <span className="ap-annotate-label">{video ? "Note this moment" : marking ? "Drag a region" : "Annotate region"}</span>
      </button>
    </div>
  )
}
