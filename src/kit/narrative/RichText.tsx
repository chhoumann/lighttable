import { ArrowUpRight, Database, FileCode2, Layers, ScrollText, type LucideIcon } from "lucide-react"
import type { Finding, ViewRef } from "../../types/review"
import { useNav, type EvidenceTarget } from "../ReviewContext"
import { tokenize } from "./inline"

/** The icon an inline citation to the evidence drawer ends with; code is the rest. */
const EVIDENCE_ICON: Partial<Record<EvidenceTarget["kind"], LucideIcon>> = { receipt: ScrollText, specimen: Database, projection: Layers }

/** One inline citation: a run, code or data opens the evidence drawer, a page is a link. */
function RefChip({ label, refTo }: { label: string; refTo: ViewRef }) {
  const { href, go, resolve } = useNav()
  const target = resolve(refTo)
  const key = `${refTo.kind}:${refTo.kind === "view" ? refTo.view : refTo.id}`
  if (!target) return <>{label}</>
  if ("route" in target) {
    return (
      <a className="lt-cite" href={href(target.route)} data-ref={key}>
        {label}
        <ArrowUpRight aria-hidden="true" />
      </a>
    )
  }
  const Icon = EVIDENCE_ICON[target.evidence.kind] ?? FileCode2
  return (
    <button type="button" className="lt-cite" onClick={(event) => go(refTo, event.currentTarget)} data-ref={key}>
      {label}
      <Icon aria-hidden="true" />
    </button>
  )
}

/** Walkthrough text: `code` spans and `[label](ref)` citations inline, the rest as written. */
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
        ) : (
          token.kind === "bad-ref" ? token.label : token.text
        ),
      )}
    </>
  )
}

/** A row of links to the views a list of refs cites: a finding's `see`, or a tradeoff's or model check's `evidence`. */
export function RefLinks({ refs, label, finding }: { refs: ViewRef[]; label: string; finding?: Finding }) {
  const { go, resolve } = useNav()
  const links = refs.flatMap((ref) => {
    const target = resolve(ref, finding)
    return target ? [{ ref, label: target.label, key: `${ref.kind}:${ref.kind === "view" ? ref.view : ref.id}` }] : []
  })
  if (!links.length) return null
  return (
    <ul className="br-see" aria-label={label}>
      {links.map((link) => (
        <li key={link.key}>
          <button type="button" className="lt-link-button" onClick={(event) => go(link.ref, event.currentTarget)} data-see={link.key}>
            {link.label}
          </button>
        </li>
      ))}
    </ul>
  )
}
