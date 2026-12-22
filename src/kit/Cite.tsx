import { Database, FileCode2 } from "lucide-react"
import type { ReactNode } from "react"
import type { CodeAnchor } from "../types/review"
import { parseRef } from "./narrative/inline"
import { CiteText, RefChip } from "./narrative/RichText"
import { useNav, type EvidenceTarget } from "./ReviewContext"

type CiteProps = { children: ReactNode } & (
  | { to: string; hunk?: never; line?: never; anchor?: never; specimen?: never }
  | { hunk: string; line?: number; to?: never; anchor?: never; specimen?: never }
  | { anchor: CodeAnchor; title?: string; to?: never; hunk?: never; specimen?: never }
  | { specimen: string; to?: never; hunk?: never; anchor?: never }
)

/**
 * An inline citation in a visual's prose. `to` takes the same refs as packet JSON, e.g. `to="trace:design-call"` or
 * `to="hunk:retry-loop#13"`; `hunk`, `anchor` and `specimen` open code or data directly. Either way it opens the
 * evidence drawer or the card it names, so prose never carries a code wall.
 */
export function Cite(props: CiteProps) {
  const { openEvidence } = useNav()
  if (props.to !== undefined) {
    const ref = parseRef(props.to)
    if (!ref) throw new Error(`<Cite to="${props.to}">: not a ref.`)
    return <RefChip label={props.children} refTo={ref} />
  }
  const target: EvidenceTarget =
    props.hunk !== undefined
      ? { kind: "hunk", id: props.hunk, line: props.line }
      : props.anchor !== undefined
        ? { kind: "anchors", title: props.title ?? props.anchor, anchors: [props.anchor] }
        : { kind: "specimen", id: props.specimen }
  const Icon = target.kind === "specimen" ? Database : FileCode2
  return (
    <button type="button" className="lt-cite" onClick={(event) => openEvidence(target, event.currentTarget)} data-cite="">
      <CiteText end={<Icon aria-hidden="true" />}>{props.children}</CiteText>
    </button>
  )
}
