import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, createPopoverController } from "@ui-sdk/react/popover"
import { Check, Copy, ExternalLink, FileCode2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { AnnotationKind, CodeAnnotation, CodeHunk, CodeStructuralSpan } from "../types/review"
import { githubBlobUrl, parseAnchor } from "./code/anchors"
import { buildRows, rowIndexForLine } from "./code/rows"
import { NoteComposerBody, type NoteTargetSpec } from "./FeedbackNotePin"
import { useOptionalReview } from "./ReviewContext"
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
  /** File lines to mark, e.g. the range an anchor cites. */
  focusRange?: { start: number; end: number }
  /** Scroll the first focused line into view on mount. */
  scrollToFocus?: boolean
  showTitle?: boolean
}

export function CodeViewer({ hunk, focusRange, scrollToFocus = false, showTitle = true }: CodeViewerProps) {
  const rows = useMemo(() => buildRows(hunk), [hunk])
  const anchor = parseAnchor(hunk.anchor)
  const isDiff = hunk.diff !== undefined
  const reviewCtx = useOptionalReview()
  const repository = reviewCtx?.review.meta.repository
  const notes = useMemo(
    () =>
      (hunk.annotations ?? [])
        .map((annotation) => ({ ...annotation, row: rowIndexForLine(rows, annotation.line) }))
        .filter((note) => note.row !== -1)
        .sort((a, b) => a.row - b.row)
        .map((note, index): Note => ({ ...note, number: index + 1 })),
    [hunk, rows],
  )
  const noteByRow = useMemo(() => new Map(notes.map((note) => [note.row, note])), [notes])
  const spansByRow = useMemo(() => {
    const map = new Map<number, CodeStructuralSpan[]>()
    for (const span of hunk.structuralSpans ?? []) {
      const rowIdx = rowIndexForLine(rows, span.startLine)
      if (rowIdx !== -1) map.set(rowIdx, [...(map.get(rowIdx) ?? []), span])
    }
    return map
  }, [hunk.structuralSpans, rows])
  const [popover] = useState(() => createPopoverController<Note>())
  const [lineNotePopover] = useState(() => createPopoverController<NoteTargetSpec>())
  const [hovered, setHovered] = useState<number | null>(null)
  const [opened, setOpened] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const rowEls = useRef<(HTMLDivElement | null)[]>([])
  const active = hovered ?? opened

  const inFocus = (line: number | undefined) =>
    focusRange !== undefined && line !== undefined && line >= focusRange.start && line <= focusRange.end
  const firstFocus = rows.findIndex((row) => inFocus(row.newLine))

  useEffect(() => {
    if (scrollToFocus && firstFocus !== -1) rowEls.current[firstFocus]?.scrollIntoView({ block: "center" })
  }, [scrollToFocus, firstFocus])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    const text = hunk.diff ?? rows.map((row) => row.text).join("\n")
    await navigator.clipboard.writeText(text)
    setCopied(true)
  }

  const openNote = (note: Note) => {
    const row = rowEls.current[note.row]
    row?.scrollIntoView({ block: "nearest", inline: "nearest" })
    popover.open({ payload: note, anchor: row?.querySelector("[data-note-dot]") ?? row ?? undefined })
  }

  const firstLine = rows.find((row) => row.newLine !== undefined)?.newLine ?? anchor.start
  const lastLine = rows.findLast((row) => row.newLine !== undefined)?.newLine ?? anchor.end

  return (
    <figure className="cv" data-code-viewer="" data-diff={isDiff ? "" : undefined}>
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
            {anchor.sha.slice(0, 9)}
          </span>
          <span className="cv-actions">
            <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={copy} aria-label={copied ? "Copied" : "Copy code"}>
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

      <div className="cv-scroll" tabIndex={0} role="region" aria-label={`${anchor.path}, lines ${firstLine} to ${lastLine}`}>
        <div className="cv-rows">
          {rows.map((row, index) => {
            const note = noteByRow.get(index)
            const rowSpans = spansByRow.get(index)
            const pinLine = row.kind === "header" ? undefined : (row.newLine ?? row.oldLine)
            const pinSide = row.newLine !== undefined ? "new" : "old"
            const lineTarget: NoteTargetSpec | undefined =
              reviewCtx && pinLine !== undefined
                ? {
                    targetKey: `code-line:${hunk.id}:${pinSide}:${pinLine}`,
                    kind: "code-line",
                    label: `${anchor.path}:${pinLine}`,
                    subsystemId: hunk.subsystemId,
                    file: anchor.path,
                    line: pinLine,
                    itemId: hunk.id,
                    anchor: hunk.anchor,
                    routePath: hunk.subsystemId ? `subsystem/${hunk.subsystemId}` : undefined,
                  }
                : undefined
            const hasUserNote = lineTarget ? Boolean(reviewCtx?.noteForTarget(lineTarget.targetKey)) : false

            return (
              <div
                key={index}
                ref={(el) => {
                  rowEls.current[index] = el
                }}
                className="cv-row"
                data-code-row=""
                data-kind={row.kind}
                data-annotated={note ? note.kind : undefined}
                data-user-noted={hasUserNote ? "" : undefined}
                data-active={note && active === note.number ? "" : undefined}
                data-focus={inFocus(row.newLine) ? "" : undefined}
                onMouseEnter={note ? () => setHovered(note.number) : undefined}
                onMouseLeave={note ? () => setHovered(null) : undefined}
              >
                <span className="cv-gutter">
                  {isDiff &&
                    (row.kind === "del" && lineTarget ? (
                      <PopoverTrigger
                        controller={lineNotePopover}
                        payload={lineTarget}
                        className="cv-num cv-num-btn"
                        data-line-pin={row.oldLine}
                        data-line-side="old"
                        data-has-review-note={hasUserNote ? "" : undefined}
                        aria-label={hasUserNote ? `Edit review note on removed line ${row.oldLine}` : `Pin review note on removed line ${row.oldLine}`}
                      >
                        {row.oldLine ?? ""}
                      </PopoverTrigger>
                    ) : (
                      <span className="cv-num">{row.oldLine ?? ""}</span>
                    ))}
                  {row.kind !== "header" && row.newLine !== undefined && lineTarget ? (
                    <PopoverTrigger
                      controller={lineNotePopover}
                      payload={lineTarget}
                      className="cv-num cv-num-btn"
                      data-line-pin={row.newLine}
                      data-has-review-note={hasUserNote ? "" : undefined}
                      aria-label={hasUserNote ? `Edit review note on line ${row.newLine}` : `Pin review note on line ${row.newLine}`}
                    >
                      {row.newLine}
                    </PopoverTrigger>
                  ) : (
                    <span className="cv-num">{row.kind === "header" ? "" : (row.newLine ?? "")}</span>
                  )}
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
                <span className="cv-note-where">
                  L{note.line} · {ANNOTATION_LABEL[note.kind]}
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

      {reviewCtx && (
        <Popover controller={lineNotePopover}>
          <PopoverContent<NoteTargetSpec> className="fnp-popover" side="bottom" align="start" sideOffset={6} collisionPadding={12}>
            {({ payload }) => {
              if (!payload) return null
              const existing = reviewCtx.noteForTarget(payload.targetKey)
              return (
                <>
                  <PopoverTitle className="fnp-title">{payload.label}</PopoverTitle>
                  <NoteComposerBody
                    target={payload}
                    initialText={existing?.text ?? ""}
                    hasExisting={Boolean(existing)}
                    onSave={(text) => {
                      reviewCtx.saveNote({ ...payload, id: existing?.id, text })
                      lineNotePopover.close()
                    }}
                    onDelete={
                      existing
                        ? () => {
                            reviewCtx.deleteNote(existing.id)
                            lineNotePopover.close()
                          }
                        : undefined
                    }
                    onCancel={() => lineNotePopover.close()}
                  />
                </>
              )
            }}
          </PopoverContent>
        </Popover>
      )}
    </figure>
  )
}
