import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, createPopoverController } from "@ui-sdk/react/popover"
import { Check, Copy, ExternalLink, FileCode2 } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useCopy } from "./behaviors/useCopy"
import type { AnnotationKind, CodeAnnotation, CodeHunk, CodeRange, CodeStructuralSpan } from "../types/review"
import { ltAnchor } from "./anchors"
import { githubBlobUrl, parseAnchor, shortSha } from "./code/anchors"
import { failed, locate } from "./code/lines"
import { buildRows } from "./code/rows"
import { useOptionalPacket } from "./ReviewContext"
import { STRUCTURAL_TAG_META } from "./structural"
import "./CodeViewer.css"

/*
  Hard invariant: a note never moves a code line. Every row has the same
  fixed height and never wraps; notes live in a fixed-width gutter dot, a
  top-layer popover, and the list under the code. `lighttable qa`
  measures every row before and after opening a note and fails on any shift.
*/

export const ANNOTATION_LABEL: Record<AnnotationKind, string> = {
  contract: "Contract",
  security: "Security",
  invariant: "Invariant",
  boundary: "Boundary",
  risk: "Risk",
  note: "Note",
}

interface Note extends CodeAnnotation {
  number: number
  row: number
}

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
      (hunk.annotations ?? [])
        .map((annotation) => ({ ...annotation, row: rowAt(annotation.line) }))
        .filter((note) => note.row !== -1)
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
      el.scrollTop = Math.max(0, Math.min(next, el.scrollHeight - el.clientHeight))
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
    popover.open({ payload: note, anchor: row?.querySelector("[data-note-dot]") ?? row ?? undefined })
  }

  const firstLine = rows.find((row) => row.newLine !== undefined)?.newLine ?? anchor.start
  const lastLine = rows.findLast((row) => row.newLine !== undefined)?.newLine ?? anchor.end

  return (
    <figure
      className="cv"
      data-code-viewer=""
      data-diff={isDiff ? "" : undefined}
      data-hunk={hunk.id}
      data-focus-side={focus?.side}
      data-lt-anchor={ltAnchor.hunk(hunk.id)}
    >
      <header className="cv-head">
        {showTitle && <figcaption className="cv-title">{hunk.title}</figcaption>}
        <div className="cv-file">
          <FileCode2 className="cv-file-icon" aria-hidden="true" />
          <span className="cv-path" title={anchor.path}>
            {anchor.path}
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
                data-focus={focused.has(index) ? "" : undefined}
                onMouseEnter={note ? () => setHovered(note.number) : undefined}
                onMouseLeave={note ? () => setHovered(null) : undefined}
              >
                <span className="cv-gutter">
                  {isDiff && (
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
                        aria-label={`${ANNOTATION_LABEL[note.kind]} note ${note.number}, line ${note.line}`}
                      >
                        {note.number}
                      </PopoverTrigger>
                    )}
                  </span>
                  {isDiff && <span className="cv-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}</span>}
                </span>
                <span className="cv-code" dangerouslySetInnerHTML={{ __html: row.html || " " }} />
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
                  <span>L{note.line}</span>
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
          if (!open) setOpened(null)
        }}
        onPayloadChange={(payload) => setOpened((payload as Note | undefined)?.number ?? null)}
      >
        <PopoverContent<Note> className="cv-popover" side="bottom" align="start" sideOffset={6} collisionPadding={12}>
          {({ payload }) =>
            payload && (
              <>
                <PopoverTitle className="cv-popover-title" data-kind={payload.kind}>
                  <span className="cv-popover-kind">{ANNOTATION_LABEL[payload.kind]}</span>
                  <span className="cv-popover-line">Line {payload.line}</span>
                </PopoverTitle>
                <p className="cv-popover-text">{payload.text}</p>
              </>
            )
          }
        </PopoverContent>
      </Popover>

    </figure>
  )
}
