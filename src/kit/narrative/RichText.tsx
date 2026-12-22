import { ArrowDown, ArrowUpRight, Database, FileCode2, Layers, MessagesSquare, ScrollText, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { Receipt, ViewRef } from "../../types/review"
import { useNav, usePacket, type EvidenceTarget } from "../ReviewContext"
import { tokenize } from "./inline"

/** The icon an inline citation to the evidence drawer ends with; code is the rest. */
const EVIDENCE_ICON: Partial<Record<EvidenceTarget["kind"], LucideIcon>> = { receipt: ScrollText, specimen: Database, projection: Layers, trace: MessagesSquare }

const refKey = (ref: ViewRef) => `${ref.kind}:${ref.kind === "view" ? ref.view : ref.id}`

/** A run that exited non-zero says so on its chip, so a failing probe reads apart from a passing check before it opens. */
export function ExitBadge({ receipt }: { receipt: Receipt | undefined }) {
  if (!receipt || receipt.exitCode === 0) return null
  return (
    <span className="lt-cite-exit" data-exit-code={receipt.exitCode} title={`The command exited with code ${receipt.exitCode}`}>
      exit {receipt.exitCode}
    </span>
  )
}

/** A citation's words with its icon held to the last of them, so a line never starts with the icon alone. */
export function CiteText({ children, end }: { children: ReactNode; end: ReactNode }) {
  const [, head, last] = typeof children === "string" ? (/^(.*\s)?(\S+)$/s.exec(children) ?? []) : []
  // A path or another long word still has to break somewhere.
  if (!last || last.length > 24)
    return (
      <>
        {children}
        {end}
      </>
    )
  return (
    <>
      {head}
      <span className="lt-cite-end">
        {last}
        {end}
      </span>
    </>
  )
}

/** One citation: a run, code, data, an extraction or a trace opens the evidence drawer, a page is a link, a card scrolls into view. */
export function RefChip({ label, refTo }: { label?: ReactNode; refTo: ViewRef }) {
  const { href, go, resolve } = useNav()
  const { index } = usePacket()
  const target = resolve(refTo)
  const text = label ?? target?.label
  if (!target) return <>{label}</>
  if ("route" in target) {
    return (
      <a className="lt-cite" href={href(target.route)} data-ref={refKey(refTo)}>
        <CiteText end={<ArrowUpRight aria-hidden="true" />}>{text}</CiteText>
      </a>
    )
  }
  const Icon = "anchor" in target ? ArrowDown : (EVIDENCE_ICON[target.evidence.kind] ?? FileCode2)
  return (
    <button type="button" className="lt-cite" onClick={(event) => go(refTo, event.currentTarget)} data-ref={refKey(refTo)}>
      <CiteText
        end={
          <>
            {refTo.kind === "receipt" && <ExitBadge receipt={index.receipts.get(refTo.id)} />}
            <Icon aria-hidden="true" />
          </>
        }
      >
        {text}
      </CiteText>
    </button>
  )
}

/** Prose: `code` spans and `[label](ref)` citations inline, the rest as written. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {tokenize(text).map((token, i) =>
        token.kind === "code" ? (
          <code key={i} className="lt-inline-code">
            {token.text}
          </code>
        ) : token.kind === "ref" ? (
          <RefChip key={i} label={token.label} refTo={token.ref} />
        ) : token.kind === "bad-ref" ? (
          token.label
        ) : (
          token.text
        ),
      )}
    </>
  )
}

/** A quiet row of citations: a decision's or primer's evidence, an open question's `see`, or a model check's evidence. */
export function RefLinks({ refs, label }: { refs: ViewRef[]; label: string }) {
  const { resolve } = useNav()
  const shown = refs.filter((ref) => resolve(ref))
  if (!shown.length) return null
  return (
    <ul className="lt-refs" aria-label={label}>
      {shown.map((ref) => (
        <li key={refKey(ref)}>
          <RefChip refTo={ref} />
        </li>
      ))}
    </ul>
  )
}
