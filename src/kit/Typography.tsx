import type { ReactNode } from "react"
import type { AuditStatus, ChangeStatus, KindStyle, ToneName, VerdictStatus } from "../types/review"

/*
  Small typographic markers instead of pills: a colored dot and plain text
  for status, quiet monospace for ids and SHAs, hairlines between sections.
*/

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

export const AUDIT_LABEL: Record<AuditStatus, string> = {
  CONFIRMED_IN_CODE: "Confirmed in code",
  PARTIALLY_MATCHES: "Partially matches",
  CONTRADICTED_IN_CODE: "Contradicted in code",
  UNVERIFIED_LIVE: "Not verified live",
}

const AUDIT_TONE: Record<AuditStatus, string> = {
  CONFIRMED_IN_CODE: "good",
  PARTIALLY_MATCHES: "warn",
  CONTRADICTED_IN_CODE: "bad",
  UNVERIFIED_LIVE: "unchanged",
}

export function AuditMark({ status }: { status: AuditStatus }) {
  return (
    <span className="lt-status" data-tone={AUDIT_TONE[status]}>
      {AUDIT_LABEL[status]}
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

export const VERDICT_TONE: Record<VerdictStatus, ToneName> = { APPROVE: "good", HOLD: "warn", BLOCK: "bad" }
const VERDICT_LABEL: Record<VerdictStatus, string> = { APPROVE: "Approve", HOLD: "Hold", BLOCK: "Block" }

export function VerdictMark({ status }: { status: VerdictStatus }) {
  return <Tone tone={VERDICT_TONE[status]}>{VERDICT_LABEL[status]}</Tone>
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

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="lt-page-header">
      {eyebrow && <p className="lt-eyebrow">{eyebrow}</p>}
      <h1>{title}</h1>
      {lead && <p className="lt-lead">{lead}</p>}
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
