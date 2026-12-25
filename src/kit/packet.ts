import type { ReviewMeta } from "../types/review"
import type { AuthoredReview, FeedbackTransport, KindStyle, QaState, VisualSlot } from "../types/ui"
import { parsePacket, type PacketData } from "../schema/packet.ts"
import { annotateFileTree, hunkStructure } from "./structural.ts"

/*
  The packet boundary. A review packet is a folder <reviews dir>/<slug>/ whose
  data/*.json files hold every fact (PACKET_DATA_FILES). lighttable loads them
  itself, through one strict parser, so a typo in a field or a status fails
  loudly at load instead of rendering nothing. A packet needs an index.tsx
  only for what only code can say, its visuals, qaStates and kinds, as
  `export const packet = definePacket({ ... })`. Whether a claim's proof
  holds is `lighttable verify`'s job, not the app's.
*/

export function repositoryLabel({ repository, pullRequest }: Pick<ReviewMeta, "repository" | "pullRequest">): string {
  return pullRequest === undefined ? repository : `${repository} #${pullRequest}`
}

/** What a packet's index.tsx adds to the data lighttable loads from data/: what only code can express. */
export interface PacketOptions {
  /** Interactive components the walkthrough places with { kind: "visual", slot }, by slot id. */
  visuals?: VisualSlot[]
  /** Interactive states lighttable qa reaches and captures. */
  qaStates?: QaState[]
  /** Names and colors for this change's own file tree `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  /** Where reviewer feedback goes when no host injects window.__LIGHTTABLE_TRANSPORT__. It must hold no credential: the build is static. */
  feedbackTransport?: FeedbackTransport
}

/** What `export const packet = definePacket({ ... })` in index.tsx declares; lighttable loads data/ itself. */
export function definePacket(options: PacketOptions): PacketOptions {
  return options
}

/** Each part of a packet and the file under data/ that holds it. The CLI loads, watches and verifies exactly these. */
export const PACKET_DATA_FILES = {
  core: "review-core.json",
  receipts: "receipts.json",
  primers: "primers.json",
  decisions: "decisions.json",
  walkthrough: "walkthrough.json",
  traces: "traces.json",
  specimens: "data-specimens.json",
  architecture: "architecture-diff.json",
  databaseSchema: "database-schema.json",
  journeys: "journey-graph.json",
  fileTree: "file-tree.json",
  structural: "structural.json",
} as const satisfies Record<keyof PacketData, string>

/** The review a packet's parsed data describes, with each hunk's and file's structure taken from data/structural.json. */
export function assembleReview(pack: PacketData): AuthoredReview {
  const { core, structural, fileTree } = pack
  const files = structural && new Map(structural.files.map((file) => [file.path, file]))
  const review: AuthoredReview = {
    ...core,
    meta: { ...core.meta, structuralSummary: structural?.summary },
    hunks: core.hunks?.map((hunk) => ({ ...hunk, ...(files && hunkStructure(hunk.anchor, files)) })),
  }
  if (pack.receipts) review.receipts = pack.receipts.receipts
  if (pack.primers) review.primers = pack.primers.primers
  if (pack.decisions) review.decisions = pack.decisions.decisions
  if (pack.walkthrough) review.walkthrough = pack.walkthrough.sections
  if (pack.traces) review.traces = pack.traces.traces
  if (pack.architecture) review.architecture = pack.architecture
  if (pack.databaseSchema) review.databaseSchema = pack.databaseSchema
  if (fileTree) review.fileTree = files ? annotateFileTree(fileTree, files) : fileTree
  if (pack.specimens) review.specimens = pack.specimens.specimens
  if (pack.journeys) review.journeys = pack.journeys
  return review
}

/** Parses a packet's data files, keyed as PACKET_DATA_FILES keys them, and throws at the first bad field. */
export function fromDataPack(pack: unknown): AuthoredReview {
  const data = parsePacket(pack, (message) => {
    throw new Error(message)
  })
  if (!data) throw new Error("Invalid packet")
  return assembleReview(data)
}
