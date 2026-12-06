import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from "@ui-sdk/react/drawer"
import { Check, Copy, Download, Pencil, Send, Trash2, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import type { ReviewerNote } from "../types/review"
import { countOf } from "./count"
import { useReview } from "./ReviewContext"
import { buildFeedbackPayload, formatFeedbackMarkdown } from "./reviewState"
import { parseRoute } from "./router"
import "./FeedbackDrawer.css"

export interface FeedbackDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  narrow: boolean
}

function resolveFeedbackEndpoint(configured?: string): string | null {
  try {
    const param = new URLSearchParams(window.location.search).get("feedbackEndpoint")
    if (param && /^https?:\/\//i.test(param)) return param
  } catch {
    // Ignore restricted location environments.
  }
  return configured && configured.trim().length > 0 ? configured.trim() : null
}

function NoteItem({
  note,
  onJump,
}: {
  note: ReviewerNote
  onJump: (note: ReviewerNote) => void
}) {
  const { saveNote, deleteNote } = useReview()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.text)

  useEffect(() => {
    setDraft(note.text)
  }, [note.text])

  const rawLocation =
    note.file && note.line !== undefined
      ? `${note.file}:${note.line}`
      : note.file
        ? note.file
        : note.anchor ?? note.itemId ?? null
  const locationBadge =
    rawLocation && rawLocation !== note.label
      ? rawLocation
      : note.kind === "code-line" && note.itemId
        ? `hunk ${note.itemId}`
        : null

  return (
    <li className="fbd-item" data-feedback-item={note.id}>
      <div className="fbd-item-head">
        <button type="button" className="fbd-target-link" onClick={() => onJump(note)} data-feedback-jump={note.id}>
          <span className="fbd-target-label">{note.label}</span>
          {locationBadge && <span className="fbd-target-loc lt-mono">{locationBadge}</span>}
        </button>
        <div className="fbd-item-tools">
          <button
            type="button"
            className="lt-button"
            data-variant="ghost"
            data-icon-only=""
            aria-label={`Edit note on ${note.label}`}
            data-feedback-edit={note.id}
            onClick={() => setEditing((prev) => !prev)}
          >
            <Pencil aria-hidden="true" />
          </button>
          <button
            type="button"
            className="lt-button fbd-danger-icon"
            data-variant="ghost"
            data-icon-only=""
            aria-label={`Delete note on ${note.label}`}
            data-feedback-delete={note.id}
            onClick={() => deleteNote(note.id)}
          >
            <Trash2 aria-hidden="true" />
          </button>
        </div>
      </div>

      {editing ? (
        <div className="fbd-edit-box">
          <textarea
            className="fbd-textarea"
            rows={3}
            value={draft}
            aria-label={`Edit note text for ${note.label}`}
            data-feedback-edit-input={note.id}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="fbd-edit-actions">
            <button type="button" className="lt-button" data-variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="lt-button"
              data-variant="solid"
              data-feedback-edit-save={note.id}
              disabled={!draft.trim()}
              onClick={() => {
                saveNote({ ...note, text: draft })
                setEditing(false)
              }}
            >
              Save
            </button>
          </div>
        </div>
      ) : (
        <p className="fbd-item-text">{note.text}</p>
      )}
    </li>
  )
}

export function FeedbackDrawer({ open, onOpenChange, narrow }: FeedbackDrawerProps) {
  const { review, notes, clearNotes, navigate, openEvidence } = useReview()
  const [copied, setCopied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [postStatus, setPostStatus] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const endpoint = useMemo(() => resolveFeedbackEndpoint(review.feedbackEndpoint), [review.feedbackEndpoint, open])
  const markdown = useMemo(() => formatFeedbackMarkdown(review, notes), [review, notes])
  const headShort = review.meta.headShort ?? review.meta.head.slice(0, 9)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    if (!open) {
      setConfirmClear(false)
      setPostStatus("idle")
    }
  }, [open])

  const groupedNotes = useMemo(() => {
    const subsystemLabels = new Map(review.subsystems.map((item) => [item.id, item.label]))
    const groups = new Map<string, { label: string; items: ReviewerNote[] }>()
    for (const subsystem of review.subsystems) groups.set(subsystem.id, { label: subsystem.label, items: [] })
    const GENERAL = "__general__"
    groups.set(GENERAL, { label: "Architecture & General", items: [] })
    for (const note of notes) {
      const key = note.subsystemId && subsystemLabels.has(note.subsystemId) ? note.subsystemId : GENERAL
      groups.get(key)!.items.push(note)
    }
    return [...groups.entries()].filter(([, group]) => group.items.length > 0)
  }, [notes, review.subsystems])

  const handleCopy = async () => {
    await navigator.clipboard.writeText(markdown)
    setCopied(true)
  }

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${review.id}-${headShort}-feedback.md`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handlePost = async () => {
    if (!endpoint || notes.length === 0) return
    setPostStatus("sending")
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildFeedbackPayload(review, notes)),
      })
      setPostStatus(response.ok ? "sent" : "error")
    } catch {
      setPostStatus("error")
    }
  }

  const handleJump = (note: ReviewerNote) => {
    onOpenChange(false)
    if (note.kind === "code-line" && note.itemId) {
      openEvidence({ kind: "hunk", id: note.itemId, line: note.line })
      return
    }
    if (note.routePath !== undefined) {
      navigate(parseRoute(note.routePath.split("/").filter(Boolean)))
      return
    }
    if (note.subsystemId) navigate({ page: "subsystem", id: note.subsystemId })
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} side={narrow ? "bottom" : "right"}>
      <DrawerBackdrop className="fbd-backdrop" />
      <DrawerContent className={`fbd ${narrow ? "fbd--sheet" : "fbd--right"}`} data-feedback-drawer="">
        <header className="fbd-head">
          <div className="fbd-head-main">
            <DrawerTitle className="fbd-title">Review feedback</DrawerTitle>
            <p className="fbd-subtitle">
              {countOf(notes.length, "note")} pinned to <span className="lt-mono">{headShort}</span>
            </p>
          </div>
          <DrawerClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close review feedback">
            <X aria-hidden="true" />
          </DrawerClose>
        </header>

        {notes.length > 0 && (
          <div className="fbd-toolbar">
            <button type="button" className="lt-button" data-variant="solid" data-feedback-copy="" onClick={handleCopy}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              <span>{copied ? "Copied feedback" : "Copy review feedback"}</span>
            </button>
            <button type="button" className="lt-button" data-feedback-download="" onClick={handleDownload}>
              <Download aria-hidden="true" />
              <span>Download .md</span>
            </button>
            {endpoint && (
              <button
                type="button"
                className="lt-button"
                data-feedback-post=""
                disabled={postStatus === "sending"}
                onClick={handlePost}
              >
                <Send aria-hidden="true" />
                <span>{postStatus === "sent" ? "Sent" : postStatus === "error" ? "Retry send" : "Send to agent"}</span>
              </button>
            )}
            <button
              type="button"
              className="lt-button fbd-clear"
              data-variant="ghost"
              data-feedback-clear=""
              onClick={() => {
                if (!confirmClear) setConfirmClear(true)
                else {
                  clearNotes()
                  setConfirmClear(false)
                }
              }}
            >
              {confirmClear ? "Confirm clear" : "Clear all"}
            </button>
          </div>
        )}

        <div className="fbd-body">
          {notes.length === 0 ? (
            <div className="fbd-empty" data-feedback-empty="">
              <p className="fbd-empty-title">No notes pinned yet</p>
              <p className="fbd-empty-copy">
                Click any line number in a code block or use Add note on a subsystem section, data specimen, architecture node or schema table. Notes stay saved in this browser for commit{" "}
                <code className="lt-mono">{headShort}</code> and export as structured Markdown ready to paste into your coding agent or PR review.
              </p>
            </div>
          ) : (
            <div className="fbd-groups">
              {groupedNotes.map(([groupId, group]) => (
                <section key={groupId} className="fbd-group">
                  <h3 className="fbd-group-heading">{group.label}</h3>
                  <ul className="fbd-list">
                    {group.items.map((note) => (
                      <NoteItem key={note.id} note={note} onJump={handleJump} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
