import { createContext, Fragment, use, type ComponentType, type FunctionComponent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react"
import { MessageSquarePlus } from "lucide-react"
import { keepAt, topOf } from "./keep.ts"
import { captureJson, claimStatus, resolveRef, TruthError, type Bundle, type Capture, type Json, type Status } from "../model.ts"

/** A compiled document. */
export type Content = ComponentType<{ components: Record<string, unknown> }>

export interface Anchor {
  /** The id of the heading or figure a note is about. */
  id: string
  label: string
  quote?: string
}

interface Lt {
  bundle: Bundle
  /** Shows the evidence an lt: reference names. Closing gives focus back to `from`. */
  open: (ref: string, from: Element) => void
  note: (anchor: Anchor) => void
  /** Given by a build, which checks what the page loads: takes the HTML of a sandboxed frame. */
  frame?: (html: string) => void
}

export const LtContext = createContext<Lt | null>(null)

export function useLt(): Lt {
  const value = use(LtContext)
  if (!value) throw new Error("This component renders inside a Lighttable document")
  return value
}

/** The id the compiler gave the figure being drawn, unique in its document. A figure inside an expression has none of its own. */
const FigureId = createContext<string | undefined>(undefined)

/** The id of what is being drawn, made from what it shows when the compiler gave none. */
export const useFigureId = (kind: string, name: string) => use(FigureId) ?? `${kind}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-")

/** Gives whatever a component throws the line of the document that asked for it, which the compiler passes as `at`. */
export function located<P extends object>(Component: (props: P) => ReactNode): FunctionComponent<P & { at?: string; anchor?: string }> {
  return function Located({ at, anchor, ...props }) {
    const { bundle } = useLt()
    try {
      return <FigureId value={anchor}>{Component(props as unknown as P)}</FigureId>
    } catch (error) {
      if (!(error instanceof Error) || !at) throw error
      const message = error instanceof TruthError ? error.message : `<${Component.name}>: ${error.message}`
      throw new TruthError(`${bundle.entry}:${at}: ${message}`)
    }
  }
}

/** Fails the build, since the page is rendered there first, with the component and prop to fix. */
export function fail(component: string, message: string): never {
  throw new TruthError(`<${component}>: ${message}`)
}

export const asRef = (value: string) => (value.startsWith("lt:") ? value : `lt:${value}`)

/** A reference with its value and what the last replay says about it. */
export function useClaim(ref: string) {
  const { bundle } = useLt()
  const found = resolveRef(bundle.captures, ref)
  return { ...found, replay: bundle.replay[found.ref.id], ...claimStatus(found.ref, bundle.replay[found.ref.id], found.value) }
}

/** The capture a figure draws from. */
export function useSource(component: string, name: string | undefined) {
  if (typeof name !== "string") fail(component, 'needs capture="<id>"')
  return useClaim(asRef(name))
}

/** A list of records at a capture's root or, as tools often print, under `key`, with the pointer of its first element's parent. */
export function rowsOf(component: string, capture: Capture, key: string, pointer = ""): { rows: Record<string, Json>[]; at: string } {
  const json = pointer ? resolveRef({ [capture.id]: capture }, `lt:${capture.id}#${pointer}`).value : captureJson(capture)
  const nested = json && typeof json === "object" && !Array.isArray(json) ? json[key] : undefined
  const rows = Array.isArray(json) ? json : nested
  if (!Array.isArray(rows) || rows.some((row) => row === null || typeof row !== "object" || Array.isArray(row))) fail(component, `capture "${capture.id}" must hold a JSON array of objects, or an object with one under "${key}"`)
  return { rows: rows as Record<string, Json>[], at: Array.isArray(json) ? pointer : `${pointer}/${key}` }
}

/** Click, Enter and Space on something that is not a <button>: inline text that wraps, or an SVG mark. */
export function act(run: (from: Element) => void) {
  return {
    role: "button",
    tabIndex: 0,
    onClick: (event: MouseEvent) => run(event.currentTarget),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return
      event.preventDefault()
      run(event.currentTarget)
    },
  }
}

export function StatusBadge({ status }: { status: Status }) {
  return <span className="lt-status" data-status={status}>{status}</span>
}

export function NoteButton({ anchor }: { anchor: Anchor }) {
  const { note } = useLt()
  return <button type="button" className="lt-note-button" aria-label={`Add a note on ${anchor.label}`} onClick={() => note(anchor)}><MessageSquarePlus aria-hidden="true" /></button>
}

export function FilePath({ path }: { path: string }) {
  const at = path.lastIndexOf("/") + 1
  return <span className="lt-path"><span>{path.slice(0, at)}</span>{path.slice(at)}</span>
}

/** Code in a sentence. A name stays on one line, and a long path breaks after what joins its parts. */
export function InlineCode({ children }: { children?: ReactNode }) {
  if (typeof children !== "string") return <code>{children}</code>
  if (children.length <= 18) return <code data-short="">{children}</code>
  // An expression breaks only when a whole line is too short for it.
  if (/[^\w/.:@#~+-]/.test(children)) return <code data-whole="">{children}</code>
  return <code>{children.split(/(?<=[/._:-])(?=[^/._:\s-])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</code>
}

/** What every visual shares: its title, a way to note it, and the capture it was drawn from, if it was. One without a title follows a heading that already names it. Its controls, `tools`, stand on a line of their own: above the drawing for a mouse, and below it where a hand would cover what they change. What the figure says of itself, `aside`, is beside its name. A table or a drawing is `wide`. */
export function Figure({ kind, title, path = false, source, status, wide, children, tools, aside }: { kind: string; title?: string; path?: boolean; source?: string; status?: Status; wide?: "table" | "canvas"; children: ReactNode; tools?: ReactNode; aside?: ReactNode }) {
  const { open } = useLt()
  const id = useFigureId(kind, `${source ?? ""}-${title ?? ""}`)
  return (
    <figure className="lt-figure" id={id} data-kind={kind} data-wide={wide} data-claim={status}>
      {(title || aside || status || source) && <figcaption>
        {title && <><span className="lt-figure-title">{path ? <FilePath path={title} /> : title}</span><NoteButton anchor={{ id, label: title }} /></>}
        {(aside || status || source) && <span className="lt-figure-end">
          {aside}
          {status && <StatusBadge status={status} />}
          {source && <button type="button" className="lt-source" onClick={(event) => open(source, event.currentTarget)}>{source}</button>}
        </span>}
      </figcaption>}
      {/* What a control does can make what stands above it taller or shorter, and it stays under the finger that is on it. */}
      {tools && <div className="lt-toolbar" onClickCapture={({ currentTarget: controls }) => { const top = topOf(controls); keepAt(controls, () => top) }}>{tools}</div>}
      {children}
    </figure>
  )
}
