import type { Proof, ProjectionProof, Receipt } from "../types/review"
import { anchorLabel, parseAnchor, shortSha } from "./code/anchors.ts"

/*
  How a proof and a run are named in words. The brief's chips and
  `lighttable reader-text` both read them from here, so the text a cold
  reader audits is the text the page shows.
*/

const PROOF_LABEL: Record<Proof["kind"], string> = {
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

export function countsText(counts: NonNullable<ProjectionProof["counts"]>): string {
  return `${counts.added} added, ${counts.removed} removed, ${counts.modified} modified${counts.breaking !== undefined ? `, ${counts.breaking} breaking` : ""}`
}

/** A proof's chip text, e.g. "Ran it: Two refunds of one order", or null for a run the packet does not have. */
export function proofText(proof: Proof, receipts: ReadonlyMap<string, Receipt>): string | null {
  const label = PROOF_LABEL[proof.kind]
  switch (proof.kind) {
    case "executed": {
      const receipt = receipts.get(proof.receiptId)
      return receipt ? `${label}: ${receipt.label ?? commandHead(receipt.command)}` : null
    }
    case "static-witness":
      return `${label}: ${anchorLabel(parseAnchor(proof.anchor))}`
    case "ci-check":
      return `${label}: ${proof.name} ${proof.conclusion === "success" ? "passed" : "failed"} at ${shortSha(proof.headSha)}`
    case "doc-citation":
      return `${label}: ${proof.title ?? new URL(proof.url).hostname}`
    case "projection":
      return `${label}: ${proof.counts ? countsText(proof.counts) : proof.projectionId}`
  }
}
