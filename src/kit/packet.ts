import type { AuthoredReview, DataPack, FileTreeNode, KindStyle, QaState, VisualSlot } from "../types/ui"
import { completeFinding, completeReceipt, parsePacket, type PacketData } from "../schema/packet.ts"
import type { Issue } from "../schema/runtime.ts"
import { annotateFileTree, hunkStructure } from "./structural.ts"

export type { DataPack } from "../types/ui"

/*
  The packet boundary. A review packet is a folder <reviews dir>/<slug>/ whose
  data/*.json files hold every fact (PACKET_DATA_FILES). lighttable loads them
  itself, through fromDataPack, which parses the closed vocabularies so a typo
  in a status fails loudly at load instead of rendering an uncolored dot. A
  packet needs an index.tsx only for what only code can say: its visuals,
  qaStates, kinds and feedbackEndpoint, as `packet = definePacket({ ... })`.
  An index.tsx that exports `review = defineReview({ ...fromDataPack(...) })`
  loads the data itself instead, and verify fails one that leaves a file out.
  Whether a finding's proof holds is `lighttable verify`'s job, not the app's.
  defineReview also fails a walkthrough visual whose slot the packet does not
  register, since the brief could not render it.
*/

/** What a packet's index.tsx adds to the data lighttable loads from data/: what only code can express. */
export interface PacketOptions {
  /** Interactive components the walkthrough places with { kind: "visual", slot }, by slot id. */
  visuals?: VisualSlot[]
  /** Interactive states lighttable qa reaches and captures. */
  qaStates?: QaState[]
  /** Names and colors for this PR's own file tree `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  /** An HTTP endpoint to POST exported reviewer feedback to. */
  feedbackEndpoint?: string
}

/** What `export const packet = definePacket({ ... })` in index.tsx declares; lighttable loads data/ itself. */
export function definePacket(options: PacketOptions): PacketOptions {
  return options
}

/** Checks what the type system cannot, then returns the packet unchanged. */
export function defineReview(review: AuthoredReview): AuthoredReview {
  const slots = new Set(review.visuals?.map((visual) => visual.id))
  for (const section of review.walkthrough ?? []) {
    for (const block of section.blocks ?? []) {
      if (block.kind === "visual" && !slots.has(block.slot)) {
        throw new Error(`Review ${review.meta.repository}#${review.meta.pullRequest}: walkthrough section "${section.id}" shows visual "${block.slot}", which defineReview({ visuals }) does not register.`)
      }
    }
  }
  return review
}

/** Each DataPack part and the file under data/ that holds it. The CLI loads, watches and verifies exactly these. */
export const PACKET_DATA_FILES = {
  core: "review-core.json",
  receipts: "receipts.json",
  walkthrough: "walkthrough.json",
  specimens: "data-specimens.json",
  architecture: "architecture-diff.json",
  databaseSchema: "database-schema.json",
  journeys: "journey-graph.json",
  fileTree: "file-tree.json",
  structural: "structural.json",
} as const satisfies Record<keyof DataPack, string>

/** A packet cannot supply structure directly. Only the pinned classification contributes tags. */
function authoredTree({ structuralTags: _tags, structuralBreakdown: _breakdown, semJiffSupported: _supported, ...node }: FileTreeNode): FileTreeNode {
  return { ...node, children: node.children.map(authoredTree) }
}

export function assembleReview(pack: PacketData, issue: Issue): AuthoredReview {
  const { core, structural, fileTree, walkthrough } = pack
  const files = structural && new Map(structural.files.map((file) => [file.path, file]))
  const review: AuthoredReview = {
    ...core,
    meta: { ...core.meta, structuralSummary: structural?.summary },
    findings: core.findings.filter((finding, i) => completeFinding(finding, i, issue)),
    receipts: pack.receipts?.receipts.filter((receipt, i) => completeReceipt(receipt, i, issue)),
    hunks: core.hunks?.map(({ structuralTags: _tags, structuralSpans: _spans, ...hunk }) => ({
      ...hunk, ...(files && hunkStructure(hunk.anchor, files)),
    })),
  }
  if (pack.architecture) review.architecture = pack.architecture
  if (pack.databaseSchema) review.databaseSchema = pack.databaseSchema
  if (fileTree) review.fileTree = files ? annotateFileTree(authoredTree(fileTree), files) : authoredTree(fileTree)
  if (pack.specimens) review.specimens = pack.specimens.specimens
  if (pack.journeys) review.journeys = pack.journeys
  if (walkthrough) {
    review.walkthrough = walkthrough.sections
    review.conceptMap = walkthrough.conceptMap
  }
  return review
}

function reject(message: string): never {
  throw new Error(message)
}

export function fromDataPack(pack: DataPack): AuthoredReview {
  const data = parsePacket(pack, reject)
  if (!data) return reject("Invalid packet")
  return assembleReview(data, reject)
}
