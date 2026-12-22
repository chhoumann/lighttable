import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, createPopoverController } from "@ui-sdk/react/popover"
import { ArrowRight, Check, Copy, ExternalLink, FileCode2, Scale, Terminal } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useCopy } from "./behaviors/useCopy"
import type { AnnotationKind, CodeAnnotation, CodeHunk, CodeRange, CodeStructuralSpan, LineSide } from "../types/review"
import { ltAnchor } from "./anchors"
import { githubBlobUrl, parseAnchor, shortSha } from "./code/anchors"
import { failed, locate } from "./code/lines"
import { buildRows } from "./code/rows"
import { useOptionalNav, useOptionalPacket } from "./ReviewContext"
import { STRUCTURAL_TAG_META } from "./structural"
import { PathText } from "./Typography"
import "./CodeViewer.css"

/*
  Hard invariant: a note never moves a code line. Every row has the same
  fixed height and never wraps; notes live in a fixed-width gutter dot, a
  top-layer card, and the list under the code. `lighttable qa` measures
  every row before and after opening a note and fails on any shift. A note
  covers the lines it names on the side it names, resolved as verify
  resolves them, and its card offers the trace, run and decision it links.
*/

const ANNOTATION_LABEL: Record<AnnotationKind, string> = {
  contract: "Contract",
  security: "Security",
  invariant: "Invariant",
  boundary: "Boundary",
  risk: "Risk",
  note: "Note",
}

interface Note extends CodeAnnotation {
  number: number
  /** The row the note starts on, where its dot sits. */
  row: number
  rows: number[]
  /** The side its lines resolved on; none for an excerpt. */
  resolved?: LineSide
}

/** Where a note's lines are, as its card and list say: "old line 2", "lines 4-6". */
function noteSpan(note: Note): string {
  const lines = note.endLine !== undefined && note.endLine !== note.line ? `lines ${note.line}-${note.endLine}` : `line ${note.line}`
  return note.resolved === "old" ? `old ${lines}` : lines
}

const NARROW = "(max-width: 720px)"

export interface CodeViewerProps {
  hunk: CodeHunk
  /** File lines to mark, e.g. the range an anchor cites, resolved the way verify resolves them. */
  focusRange?: CodeRange
  /** Scroll the first focused line into view on mount. */
  scrollToFocus?: boolean
  /**
   * In a viewer whose rows scroll inside it, each new key brings the focused lines (or the first change) into the
   * middle of the code's own scrollport, never scrolling the page, and keeps them there while the layout settles
   * until the reader scrolls the code.
   */
  revealKey?: string
  showTitle?: boolean
}

export function CodeViewer({ hunk, focusRange, scrollToFocus = false, revealKey, showTitle = true }: CodeViewerProps) {
  const built = useMemo(() => buildRows(hunk), [hunk])
  const rows = failed(built) ? [] : built.rows
  /** The row a file line starts at, as verify resolves it, or -1. */
  const rowAt = (line: number) => {
    const at = failed(built) ? built : locate(built.read, { start: line, end: line })
    return failed(at) ? -1 : at.rows[0]!
  }
  const anchor = parseAnchor(hunk.anchor)
  const isDiff = hunk.diff !== undefined
  const repository = useOptionalPacket()?.review.meta.repository
  const notes = useMemo(
    () =>
      failed(built)
        ? []
        : (hunk.annotations ?? [])
            .flatMap((annotation) => {
              const found = locate(built.read, { start: annotation.line, end: annotation.endLine ?? annotation.line, side: annotation.side })
              return failed(found) ? [] : [{ ...annotation, row: found.rows[0]!, rows: found.rows, resolved: found.side }]
            })
            .sort((a, b) => a.row - b.row)
            .map((note, index): Note => ({ ...note, number: index + 1 })),
    [hunk, built],
  )
  const noteByRow = useMemo(() => new Map(notes.map((note) => [note.row, note])), [notes])
  const spansByRow = useMemo(() => {
    const map = new Map<number, CodeStructuralSpan[]>()
    for (const span of hunk.structuralSpans ?? []) {
      const rowIdx = rowAt(span.startLine)
      if (rowIdx !== -1) map.set(rowIdx, [...(map.get(rowIdx) ?? []), span])
    }
    return map
  }, [hunk.structuralSpans, built])
  const [popover] = useState(() => createPopoverController<Note>())
  const [hovered, setHovered] = useState<number | null>(null)
  const [opened, setOpened] = useState<number | null>(null)
  const { copied, copy } = useCopy()
  const rowEls = useRef<(HTMLDivElement | null)[]>([])
  const active = hovered ?? opened
  const activeNote = notes.find((note) => note.number === active)
  const inNote = useMemo(() => new Set(activeNote?.rows), [activeNote])
  // Read when a card opens, the only time it matters, so the viewer also renders where there is no window.
  const [narrow, setNarrow] = useState(false)
  const nav = useOptionalNav()
  const packet = useOptionalPacket()
  const sideName = (note: Note) => note.resolved ?? "excerpt"
  const dotOf = (note: Note) => rowEls.current[note.row]?.querySelector<HTMLElement>("[data-note-dot]") ?? undefined
  // The card sits beside its start line, over the code's visible width, so it flips past the code instead of covering the line.
  const openedNote = useRef<Note | undefined>(undefined)
  openedNote.current = notes.find((note) => note.number === opened)
  const [cardAnchor] = useState(() => ({
    getBoundingClientRect: () => {
      const row = openedNote.current && rowEls.current[openedNote.current.row]
      const box = scroller.current?.getBoundingClientRect()
      if (!row || !box) return { x: 0, y: 0, width: 0, height: 0 }
      const line = row.getBoundingClientRect()
      return { x: box.left, y: line.top, width: box.width, height: line.height }
    },
  }))

  const focus = useMemo(() => {
    if (!focusRange || failed(built)) return null
    const found = locate(built.read, focusRange)
    return failed(found) ? null : found
  }, [built, focusRange?.start, focusRange?.end, focusRange?.side])
  const focused = useMemo(() => new Set(focus?.rows), [focus])
  const firstFocus = focus?.rows[0] ?? -1
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollToFocus && firstFocus !== -1) rowEls.current[firstFocus]?.scrollIntoView({ block: "center" })
  }, [scrollToFocus, firstFocus])

  // Center the target lines in the code's own scrollport, or show the first when they do not fit. Only scrollTop moves,
  // so the page stays put and a sideways scroll is kept.
  useLayoutEffect(() => {
    const el = scroller.current
    if (revealKey === undefined || !el || failed(built)) return
    const change = built.rows.findIndex((row) => row.kind === "add" || row.kind === "del")
    const targets = (focus?.rows.length ? focus.rows : [Math.max(0, change)]).map((row) => rowEls.current[row]).filter((row): row is HTMLDivElement => Boolean(row))
    if (!targets.length) return
    const place = () => {
      const box = el.getBoundingClientRect()
      const top = targets[0]!.getBoundingClientRect().top - box.top + el.scrollTop
      const bottom = targets.at(-1)!.getBoundingClientRect().bottom - box.top + el.scrollTop
      const pad = parseFloat(getComputedStyle(el).paddingTop) || 0
      const next = bottom - top <= el.clientHeight - 2 * pad ? (top + bottom - el.clientHeight) / 2 : top - pad
      const scroll = Math.max(0, Math.min(next, el.scrollHeight - el.clientHeight))
      // Back up to the row edge at or above that, so the code opens on a whole line.
      const row = targets[0]!.offsetHeight
      el.scrollTop = Math.max(0, top - Math.ceil((top - scroll) / row) * row)
    }
    place()
    const observer = new ResizeObserver(place)
    const release = () => stop()
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const
    const stop = () => {
      observer.disconnect()
      for (const name of events) el.removeEventListener(name, release)
    }
    observer.observe(el)
    for (const name of events) el.addEventListener(name, release, { passive: true })
    return stop
  }, [revealKey])

  /** A row answers to the side it is read on: a removed line's old number, any other line's new one. */
  const lineAnchor = (row: (typeof rows)[number]) =>
    row.kind === "header" ? undefined : row.kind === "del" ? ltAnchor.line(hunk.id, "old", row.oldLine!) : ltAnchor.line(hunk.id, isDiff ? "new" : "excerpt", row.newLine!)

  const copyCode = () => copy(hunk.diff ?? rows.map((row) => row.text).join("\n"))

  const openNote = (note: Note) => {
    const row = rowEls.current[note.row]
    row?.scrollIntoView({ block: "nearest", inline: "nearest" })
    popover.open({ payload: note, anchor: cardAnchor })
  }
  /** A link on a card leaves the card for the drawer or the card on the brief, and comes back to the dot. */
  const follow = (note: Note, go: (dot: Element | undefined) => void) => {
    const dot = dotOf(note)
    popover.close()
    go(dot)
  }

  // Code that is all new has no old lines to number.
  const hasOld = rows.some((row) => row.oldLine !== undefined)
  const firstLine = rows.find((row) => row.newLine !== undefined)?.newLine ?? anchor.start
  const lastLine = rows.findLast((row) => row.newLine !== undefined)?.newLine ?? anchor.end

  return (
    <figure
      className="cv"
      data-code-viewer=""
      data-diff={isDiff ? "" : undefined}
      data-hunk={hunk.id}
      data-focus-side={focus?.side}
      data-focus-all={rows.every((row, i) => focused.has(i) || row.kind === "header" || (row.kind === "del") !== (focus?.side === "old")) ? "" : undefined}
      data-lt-anchor={ltAnchor.hunk(hunk.id)}
    >
      <header className="cv-head">
        {showTitle && <figcaption className="cv-title">{hunk.title}</figcaption>}
        <div className="cv-file">
          <FileCode2 className="cv-file-icon" aria-hidden="true" />
          <span className="cv-path">
            <PathText path={anchor.path} />
          </span>
          <span className="cv-range">
            L{firstLine}–{lastLine}
          </span>
          <span className="cv-sha" title={anchor.sha}>
            {shortSha(anchor.sha)}
          </span>
          <span className="cv-actions">
            <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={copyCode} aria-label={copied ? "Copied" : "Copy code"}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </button>
            {repository && (
              <a className="lt-button" data-variant="ghost" data-icon-only="" href={githubBlobUrl(repository, anchor)} target="_blank" rel="noreferrer" aria-label="Open on GitHub">
                <ExternalLink aria-hidden="true" />
              </a>
            )}
          </span>
        </div>
        {hunk.structuralTags && hunk.structuralTags.length > 0 && (
          <div className="cv-struct-bar" data-hunk-structural="">
            {hunk.structuralTags.map((tag) => (
              <span key={tag} className="cv-struct-tag" data-struct-tag={tag}>
                {STRUCTURAL_TAG_META[tag].short}
              </span>
            ))}
          </div>
        )}
      </header>

      {failed(built) && <p className="cv-error">This code does not read: {built.error}</p>}
      <div className="cv-body">
      <div ref={scroller} className="cv-scroll" tabIndex={0} role="region" aria-label={`${anchor.path}, lines ${firstLine} to ${lastLine}`}>
        <div className="cv-rows">
          {rows.map((row, index) => {
            const note = noteByRow.get(index)
            const rowSpans = spansByRow.get(index)
            return (
              <div
                key={index}
                ref={(el) => {
                  rowEls.current[index] = el
                }}
                className="cv-row"
                data-code-row=""
                data-lt-anchor={lineAnchor(row)}
                data-lt-line={row.kind === "del" ? row.oldLine : row.newLine}
                data-kind={row.kind}
                data-annotated={note ? note.kind : undefined}
                data-active={note && active === note.number ? "" : undefined}
                data-in-note={inNote.has(index) ? activeNote!.kind : undefined}
                data-focus={focused.has(index) ? "" : undefined}
                onMouseEnter={note ? () => setHovered(note.number) : undefined}
                onMouseLeave={note ? () => setHovered(null) : undefined}
              >
                <span className="cv-gutter">
                  {isDiff && hasOld && (
                    // A context line is on both sides: its row answers to the new line, its old number to the old one.
                    <span className="cv-num" data-lt-anchor={row.kind === "context" ? ltAnchor.line(hunk.id, "old", row.oldLine!) : undefined} data-lt-line={row.kind === "context" ? row.oldLine : undefined}>
                      {row.oldLine ?? ""}
                    </span>
                  )}
                  <span className="cv-num">{row.kind === "header" ? "" : (row.newLine ?? "")}</span>
                  <span className="cv-note-slot">
                    {note && (
                      <PopoverTrigger
                        controller={popover}
                        payload={note}
                        className="cv-note-dot"
                        data-note-dot=""
                        data-lt-anchor={ltAnchor.note(hunk.id, sideName(note), note.line)}
                        aria-label={`${ANNOTATION_LABEL[note.kind]} note ${note.number}, ${noteSpan(note)}`}
                      >
                        {note.number}
                      </PopoverTrigger>
                    )}
                  </span>
                  {isDiff && <span className="cv-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}</span>}
                </span>
                <span className="cv-code" dangerouslySetInnerHTML={{ __html: row.html }} />
                {rowSpans && (
                  <span className="cv-row-tags" data-row-structural="">
                    {rowSpans.map((span, spanIdx) => {
                      const meta = STRUCTURAL_TAG_META[span.tag]
                      const rangeLabel = span.endLine && span.endLine > span.startLine ? ` L${span.startLine}-${span.endLine}` : ""
                      return (
                        <span
                          key={`${span.tag}-${spanIdx}`}
                          className="cv-struct-tag"
                          data-struct-tag={span.tag}
                          title={span.detail ?? `${meta.label}${rangeLabel}`}
                        >
                          {meta.short}
                          {rangeLabel}
                        </span>
                      )
                    })}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </div>
      </div>

      {notes.length > 0 && (
        <ol className="cv-notes" aria-label="Line notes">
          {notes.map((note) => (
            <li key={note.number}>
              <button
                type="button"
                className="cv-note"
                data-kind={note.kind}
                data-active={active === note.number ? "" : undefined}
                onMouseEnter={() => setHovered(note.number)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(note.number)}
                onBlur={() => setHovered(null)}
                onClick={() => openNote(note)}
              >
                <span className="cv-note-number" aria-hidden="true">
                  {note.number}
                </span>
                <span className="cv-note-where lt-parts">
                  <span>{noteSpan(note).replace(/lines? /, "L")}</span>
                  <span>{ANNOTATION_LABEL[note.kind]}</span>
                </span>
                <span className="cv-note-text">{note.text}</span>
              </button>
            </li>
          ))}
        </ol>
      )}

      <Popover
        controller={popover}
        onOpenChange={(open) => {
          if (open) setNarrow(window.matchMedia(NARROW).matches)
          else setOpened(null)
        }}
        onPayloadChange={(payload) => setOpened((payload as Note | undefined)?.number ?? null)}
      >
        <PopoverContent<Note>
          className="cv-popover"
          side={narrow ? "bottom" : "right"}
          align="start"
          sideOffset={8}
          collisionPadding={12}
          anchor={cardAnchor}
          finalFocus={() => (openedNote.current && dotOf(openedNote.current)) ?? null}
        >
          {({ payload }) =>
            payload && (
              <div data-lt-anchor={ltAnchor.noteCard(hunk.id, sideName(payload), payload.line)} data-note-card="">
                <PopoverTitle className="cv-popover-title" data-kind={payload.kind}>
                  <span className="cv-popover-kind">{ANNOTATION_LABEL[payload.kind]}</span>
                  <span className="cv-popover-line">{noteSpan(payload).replace(/^./, (first) => first.toUpperCase())}</span>
                </PopoverTitle>
                <p className="cv-popover-text">{payload.text}</p>
                {nav && <NoteLinks note={payload} index={packet?.index} onFollow={(go) => follow(payload, go)} nav={nav} />}
              </div>
            )
          }
        </PopoverContent>
      </Popover>

    </figure>
  )
}

/** What a note links, as actions on its card: the agent session where the reason was said, the run that shows it, the decision that weighed it. */
function NoteLinks({
  note,
  index,
  nav,
  onFollow,
}: {
  note: Note
  index: NonNullable<ReturnType<typeof useOptionalPacket>>["index"] | undefined
  nav: NonNullable<ReturnType<typeof useOptionalNav>>
  onFollow: (go: (dot: Element | undefined) => void) => void
}) {
  const receipt = note.receiptId ? index?.receipts.get(note.receiptId) : undefined
  const decision = note.decisionId ? index?.decisions.get(note.decisionId) : undefined
  const trace = note.traceId && index?.traces.has(note.traceId) ? note.traceId : undefined
  if (!trace && !receipt && !decision) return null
  return (
    <div className="cv-popover-links">
      {trace && (
        <button type="button" className="lt-button" data-variant="solid" onClick={() => onFollow((dot) => nav.openEvidence({ kind: "trace", id: trace }, dot))} data-note-trace={trace}>
          View in agent session
          <ArrowRight aria-hidden="true" />
        </button>
      )}
      {receipt && (
        <button type="button" className="lt-button" onClick={() => onFollow((dot) => nav.openEvidence({ kind: "receipt", id: receipt.id }, dot))} data-note-receipt={receipt.id}>
          <Terminal aria-hidden="true" />
          {receipt.label ?? "Run log"}
        </button>
      )}
      {decision && (
        <button type="button" className="lt-button" onClick={() => onFollow((dot) => nav.go({ kind: "decision", id: decision.id }, dot))} data-note-decision={decision.id}>
          <Scale aria-hidden="true" />
          {decision.title}
        </button>
      )}
    </div>
  )
}
