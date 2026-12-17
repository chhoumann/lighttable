import { ExternalLink, FileCode2, Layers, ScrollText } from "lucide-react"
import type { Proof, Receipt } from "../types/review"
import { anchorLabel, matchesCommit, parseAnchor, shortSha } from "./code/anchors"
import { countsText } from "./ProjectionEvidence"
import { usePacket, useNav } from "./ReviewContext"
import "./proof.css"

/*
  How a claim was proven, shown quietly: a chip that names the kind of proof
  and opens it in the evidence drawer, or at its source for CI and docs.
  Only the brief's before-and-after example lays a run out in full.
*/

export const PROOF_LABEL: Record<Proof["kind"], string> = {
  executed: "Ran it",
  "static-witness": "Read in code",
  "ci-check": "CI",
  "doc-citation": "Docs",
  projection: "Extracted",
}

/** The command's first line, cut where an inline script begins, so a preview names the tool and not the script. */
export function commandHead(command: string): string {
  const line = command.split("\n")[0]!
  const script = line.search(/ -e '| -e "| <<|'/)
  return script > 0 ? `${line.slice(0, script)} ...` : line
}

/** A run's name for a reader: its plain-words label, or the head of its command. */
export function RunName({ receipt }: { receipt: Receipt }) {
  return receipt.label ? (
    <span className="lt-run-label" title={receipt.command}>
      {receipt.label}
    </span>
  ) : (
    <code className="lt-command" title={receipt.command}>
      $ {commandHead(receipt.command)}
    </code>
  )
}

/** A proof as one quiet chip. `title` names what it proves, for the drawer's heading. */
export function ProofChip({ proof, title }: { proof: Proof; title: string }) {
  const { index } = usePacket()
  const { openEvidence } = useNav()
  const label = PROOF_LABEL[proof.kind]
  switch (proof.kind) {
    case "executed": {
      const receipt = index.receipts.get(proof.receiptId)
      if (!receipt) return null
      return (
        <button type="button" className="lt-cite" data-proof-chip="executed" onClick={(event) => openEvidence({ kind: "receipt", id: receipt.id }, event.currentTarget)}>
          {label}: {receipt.label ?? commandHead(receipt.command)}
          <ScrollText aria-hidden="true" />
        </button>
      )
    }
    case "static-witness":
      return (
        <button type="button" className="lt-cite" data-proof-chip="static-witness" onClick={(event) => openEvidence({ kind: "anchors", title, anchors: [proof.anchor] }, event.currentTarget)}>
          {label}: {anchorLabel(parseAnchor(proof.anchor))}
          <FileCode2 aria-hidden="true" />
        </button>
      )
    case "ci-check":
      return (
        <a className="lt-cite" data-proof-chip="ci-check" href={proof.url} target="_blank" rel="noreferrer">
          {label}: {proof.name} {proof.conclusion === "success" ? "passed" : "failed"} at {shortSha(proof.headSha)}
          <ExternalLink aria-hidden="true" />
        </a>
      )
    case "doc-citation":
      return (
        <a className="lt-cite" data-proof-chip="doc-citation" href={proof.url} target="_blank" rel="noreferrer" title={proof.quote}>
          {label}: {proof.title ?? new URL(proof.url).hostname}
          <ExternalLink aria-hidden="true" />
        </a>
      )
    case "projection":
      return (
        <button type="button" className="lt-cite" data-proof-chip="projection" onClick={(event) => openEvidence({ kind: "projection", id: proof.id }, event.currentTarget)}>
          {label}: {proof.counts ? countsText(proof.counts) : proof.projectionId}
          <Layers aria-hidden="true" />
        </button>
      )
    default:
      proof satisfies never
      return null
  }
}

/** One run laid out in full: what ran, where, how it ended, the lines that matter, and its whole log one click away. */
export function ProofView({ receipt, side }: { receipt: Receipt; side: string }) {
  const { review } = usePacket()
  const { openEvidence } = useNav()
  const at = matchesCommit(receipt.sha, review.meta.base) ? "base" : "head"
  return (
    <figure className="lt-run" data-receipt={receipt.id}>
      <figcaption className="lt-run-head">
        <span className="lt-run-side">{side}</span>
        <span className="lt-mono lt-run-meta">
          {at} {shortSha(receipt.sha)}, exit {receipt.exitCode}
        </span>
      </figcaption>
      <RunName receipt={receipt} />
      <pre className="lt-run-excerpt">{receipt.excerpt}</pre>
      <button type="button" className="lt-link-button" onClick={(event) => openEvidence({ kind: "receipt", id: receipt.id }, event.currentTarget)} data-open-receipt={receipt.id}>
        <ScrollText aria-hidden="true" />
        Full log
      </button>
    </figure>
  )
}
