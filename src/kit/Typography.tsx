import type { ReactNode } from "react"
import type { ChangeStatus, KindStyle, ToneName } from "../types/review"

/*
  Small typographic markers instead of pills: a colored dot and plain text
  for status, quiet monospace for ids and SHAs, hairlines between sections.
*/

/** The Lighttable mark: a sheet and a loupe over its corner. Where the loupe covers the sheet the two trade places, so the overlap shows as light. */
export function Mark() {
  return (
    <svg className="lt-mark" viewBox="0 0 16 16" aria-hidden="true" data-lighttable-mark="">
      <path fill="currentColor" fillRule="evenodd" d="M1 1h8v12H1zM10 5a5 5 0 1 0 0 10a5 5 0 0 0 0-10z" />
      <path fill="currentColor" opacity={0.38} d="M9 5.1A5 5 0 0 0 6 13h3z" />
    </svg>
  )
}

export const STATUS_LABEL: Record<ChangeStatus, string> = {
  added: "Added",
  modified: "Modified",
  unchanged: "Unchanged",
  removed: "Removed",
}

export function StatusMark({ status, children }: { status: ChangeStatus; children?: ReactNode }) {
  return (
    <span className="lt-status" data-tone={status}>
      {children ?? STATUS_LABEL[status]}
    </span>
  )
}

export function Tone({ tone, children }: { tone: ToneName; children: ReactNode }) {
  return (
    <span className="lt-status" data-tone={tone}>
      {children}
    </span>
  )
}

/** How a `kind` reads: the review's own `kinds` first, then the kit part's defaults, then the kind itself in words. */
export function kindStyle(kind: string, defaults: Record<string, KindStyle>, review?: Record<string, KindStyle>): Required<KindStyle> {
  const own = review?.[kind]
  const fallback = defaults[kind]
  return { label: own?.label ?? fallback?.label ?? kind.replace(/-/g, " "), tone: own?.tone ?? fallback?.tone ?? "unchanged" }
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
const full = new Intl.NumberFormat("en")

/** 68135 reads as 68.1K in tight spots; below 10,000 numbers stay exact. */
export function formatCount(value: number): string {
  return value >= 10_000 ? compact.format(value) : full.format(value)
}

export { countOf } from "./count"

export function formatNumber(value: number): string {
  return full.format(value)
}

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="lt-page-header">
      <h1>{title}</h1>
      {children}
    </header>
  )
}

export function Section({ title, aside, children, id }: { title: ReactNode; aside?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="lt-section" id={id}>
      <div className="lt-section-head">
        <h2>{title}</h2>
        {aside && <p>{aside}</p>}
      </div>
      {children}
    </section>
  )
}

export function Prose({ children }: { children: ReactNode }) {
  return <div className="lt-prose">{children}</div>
}

/** A file path that gives up its folders first when room runs out, so the start and the whole file name stay readable. */
export function PathText({ path }: { path: string }) {
  const cut = path.lastIndexOf("/") + 1
  return (
    <span className="lt-path" title={path}>
      <span className="lt-path-folders">{path.slice(0, cut)}</span>
      <span className="lt-path-file">{path.slice(cut)}</span>
    </span>
  )
}
