import { Database, FileCode2 } from "lucide-react"
import type { ReactNode } from "react"
import type { CodeAnchor } from "../types/review"
import { useNav, type EvidenceTarget } from "./ReviewContext"

type CiteProps = { children: ReactNode } & (
  | { hunk: string; line?: number; anchor?: never; specimen?: never }
  | { anchor: CodeAnchor; title?: string; hunk?: never; specimen?: never }
  | { specimen: string; hunk?: never; anchor?: never }
)

/** An inline citation in prose. It opens the evidence drawer, so prose never carries a code wall. */
export function Cite(props: CiteProps) {
  const { openEvidence } = useNav()
  const target: EvidenceTarget =
    props.hunk !== undefined
      ? { kind: "hunk", id: props.hunk, line: props.line }
      : props.anchor !== undefined
        ? { kind: "anchors", title: props.title ?? props.anchor, anchors: [props.anchor] }
        : { kind: "specimen", id: props.specimen }
  const Icon = target.kind === "specimen" ? Database : FileCode2
  return (
    <button type="button" className="lt-cite" onClick={(event) => openEvidence(target, event.currentTarget)} data-cite="">
      {props.children}
      <Icon aria-hidden="true" />
    </button>
  )
}
