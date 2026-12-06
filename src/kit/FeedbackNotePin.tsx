import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover"
import { MessageSquarePlus, MessageSquareText, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import type { CodeAnchor, ReviewerNoteKind } from "../types/review"
import { useOptionalReview } from "./ReviewContext"
import "./FeedbackNotePin.css"

const QUICK_STARTERS = [
  { id: "verify", label: "Verify invariant", text: "Verify invariant and boundary behavior here." },
  { id: "test", label: "Needs test", text: "Add a focused test covering this path." },
  { id: "followup", label: "Follow-up", text: "Follow up on this design choice before merge." },
] as const

export interface NoteTargetSpec {
  targetKey: string
  kind: ReviewerNoteKind
  label: string
  subsystemId?: string
  file?: string
  line?: number
  itemId?: string
  anchor?: CodeAnchor
  routePath?: string
}

export interface NoteComposerBodyProps {
  target: NoteTargetSpec
  initialText: string
  hasExisting: boolean
  onSave: (text: string) => void
  onDelete?: () => void
  onCancel: () => void
}

export function NoteComposerBody({ target, initialText, hasExisting, onSave, onDelete, onCancel }: NoteComposerBodyProps) {
  const [text, setText] = useState(initialText)

  useEffect(() => {
    setText(initialText)
  }, [initialText, target.targetKey])

  const submit = () => {
    if (!text.trim()) return
    onSave(text)
  }

  return (
    <div className="fnp-body" data-note-composer={target.targetKey}>
      <div className="fnp-starters" role="group" aria-label="Quick note templates">
        {QUICK_STARTERS.map((starter) => (
          <button
            key={starter.id}
            type="button"
            className="fnp-starter"
            data-note-starter={starter.id}
            onClick={() => setText((prev) => (prev.trim() ? `${prev.trim()} ${starter.text}` : starter.text))}
          >
            + {starter.label}
          </button>
        ))}
      </div>
      <textarea
        className="fnp-textarea"
        data-note-input=""
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Add review note (Ctrl/Cmd+Enter to save)..."
        aria-label={`Review note for ${target.label}`}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault()
            submit()
          }
        }}
      />
      <div className="fnp-actions">
        {hasExisting && onDelete && (
          <button type="button" className="lt-button fnp-delete" data-variant="ghost" data-note-delete="" onClick={onDelete}>
            <Trash2 aria-hidden="true" />
            Delete
          </button>
        )}
        <div className="fnp-actions-right">
          <button type="button" className="lt-button" data-variant="ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="lt-button" data-variant="solid" data-note-save="" disabled={!text.trim()} onClick={submit}>
            Save note
          </button>
        </div>
      </div>
    </div>
  )
}

export interface FeedbackNotePinProps {
  target: NoteTargetSpec
  /** Show only an icon until a note exists, keeping tight toolbars compact. */
  iconOnly?: boolean
  buttonLabel?: string
}

/** Subtle, unobtrusive note-pinning button and floating composer for cards, sections and inspectors. */
export function FeedbackNotePin({ target, iconOnly = false, buttonLabel = "Add note" }: FeedbackNotePinProps) {
  const reviewCtx = useOptionalReview()
  const [open, setOpen] = useState(false)
  if (!reviewCtx) return null

  const existing = reviewCtx.noteForTarget(target.targetKey)
  const hasNote = Boolean(existing)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="lt-button fnp-trigger"
        data-variant={hasNote ? undefined : "ghost"}
        data-icon-only={iconOnly && !hasNote ? "" : undefined}
        data-has-note={hasNote ? "" : undefined}
        data-note-pin={target.targetKey}
        aria-label={hasNote ? `Edit review note on ${target.label}` : `Add review note on ${target.label}`}
      >
        {hasNote ? <MessageSquareText aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />}
        {(!iconOnly || hasNote) && <span>{hasNote ? "Note pinned" : buttonLabel}</span>}
      </PopoverTrigger>
      <PopoverContent className="fnp-popover" side="bottom" align="end" sideOffset={6} collisionPadding={12}>
        <PopoverTitle className="fnp-title">{target.label}</PopoverTitle>
        <NoteComposerBody
          target={target}
          initialText={existing?.text ?? ""}
          hasExisting={hasNote}
          onSave={(text) => {
            reviewCtx.saveNote({ ...target, id: existing?.id, text })
            setOpen(false)
          }}
          onDelete={
            existing
              ? () => {
                  reviewCtx.deleteNote(existing.id)
                  setOpen(false)
                }
              : undefined
          }
          onCancel={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
