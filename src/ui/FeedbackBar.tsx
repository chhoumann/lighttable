import { MessageSquare, Trash2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { Bundle } from "../model.ts"
import type { Anchor } from "./context"
import { useCopy } from "./useCopy"

interface Note extends Anchor {
  text: string
  at: string
}

function markdown(title: string, notes: Note[]): string {
  const quoted = (text: string) => text.split("\n").map((line) => `  > ${line}`).join("\n")
  return `## Critique: ${title}\n\n${notes.map((note) => `- **${note.label}**${note.id && ` (#${note.id})`}\n${note.quote ? `${quoted(note.quote)}\n\n` : ""}  ${note.text.replace(/\n/g, "\n  ")}`).join("\n")}\n`
}

/** One note being written. It holds the words, so they go with it when it is cancelled. */
function Composer({ anchor, add, cancel }: { anchor: Anchor; add: (text: string) => void; cancel: () => void }) {
  const [text, setText] = useState("")
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [anchor])
  const submit = () => {
    if (text.trim() || anchor.quote) add(text.trim())
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); submit() }}>
      <label htmlFor="lt-note">{anchor.label}</label>
      {anchor.quote && <blockquote>{anchor.quote}</blockquote>}
      <textarea id="lt-note" ref={field} rows={3} value={text} placeholder="What should change?" onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit() }} />
      <div><button type="submit" className="lt-button" data-variant="solid">Add note</button><button type="button" className="lt-button" onClick={cancel}>Cancel</button></div>
    </form>
  )
}

/** Notes pinned to headings, figures or selected text. They stay in this browser until the reader copies them out. */
export function FeedbackBar({ bundle, draft, setDraft }: { bundle: Bundle; draft: Anchor | null; setDraft: (anchor: Anchor | null) => void }) {
  // Two documents on one site can share a folder name, but not an address.
  const key = `lighttable:notes:${location.pathname}:${bundle.id}`
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]") as Note[]
    } catch {
      return []
    }
  })
  const [open, setOpen] = useState(false)
  const asMarkdown = useCopy()
  const asJson = useCopy()
  const save = (next: Note[]) => {
    setNotes(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Without storage the notes last for this visit, and can still be copied.
    }
  }
  const add = (anchor: Anchor, text: string) => {
    save([...notes, { ...anchor, text, at: new Date().toISOString() }])
    setDraft(null)
    setOpen(true)
  }
  const close = () => {
    setDraft(null)
    setOpen(false)
  }
  return (
    <div className="lt-feedback" onKeyDown={(event) => {
      if (event.key !== "Escape" || !(open || draft)) return
      event.stopPropagation()
      close()
    }}>
      <button type="button" className="lt-button" aria-label={`Notes, ${notes.length}`} aria-expanded={open || draft !== null} onClick={() => (open || draft ? close() : setOpen(true))}><MessageSquare aria-hidden="true" /><span>Notes</span>{notes.length > 0 && <small>{notes.length}</small>}</button>
      {(open || draft) && (
        <section aria-label="Notes">
          {draft && <Composer key={`${draft.id} ${draft.quote ?? ""}`} anchor={draft} add={(text) => add(draft, text)} cancel={() => setDraft(null)} />}
          {notes.length > 0 ? (
            <>
              <ul>{notes.map((note, i) => (
                <li key={note.at + i}>
                  <div>{note.id ? <a href={`#${note.id}`}>{note.label}</a> : <b>{note.label}</b>}{note.quote && <blockquote>{note.quote}</blockquote>}<p>{note.text}</p></div>
                  <button type="button" className="lt-icon" aria-label={`Delete the note on ${note.label}`} onClick={() => save(notes.filter((_, other) => other !== i))}><Trash2 aria-hidden="true" /></button>
                </li>
              ))}</ul>
              <div>
                <button type="button" className="lt-button" data-variant="sheet" onClick={() => void asMarkdown.copy(markdown(bundle.title, notes))}>{asMarkdown.copied ? "Copied" : "Copy Markdown"}</button>
                <button type="button" className="lt-button" data-variant="sheet" onClick={() => void asJson.copy(JSON.stringify({ document: bundle.id, title: bundle.title, notes }, null, 2))}>{asJson.copied ? "Copied" : "Copy JSON"}</button>
              </div>
            </>
          ) : !draft && <p>No notes yet. Select any text to add one<span className="lt-hover-only">, or use the icon beside a heading or figure</span>.</p>}
        </section>
      )}
    </div>
  )
}
