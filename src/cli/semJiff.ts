import { languageForPath, reviewSummary, semanticDiffFile, type SemanticDiffOperation } from "@plannotator/sem-jiff"
import { normalizeTags, summarizeFiles } from "../kit/structural.ts"
import type { CodeStructuralSpan, StructuralBreakdown, StructuralFile, StructuralTag } from "../types/review"
import { diffFiles, git, sameRepoState, snapshotRepoState } from "../git.ts"

type SemanticDiffOperationType = SemanticDiffOperation["type"]

export interface FileDiffInput {
  path: string
  oldPath?: string | null
  status: string
  oldText: string
  newText: string
  additions: number
  deletions: number
}

/** A file as classify sees it: what data/structural.json stores, plus how many sem-jiff operations gave each tag. */
export interface ClassifiedFile extends StructuralFile {
  operationCounts: Partial<Record<StructuralTag, number>>
}

export interface RangeClassification {
  base: string
  head: string
  files: ClassifiedFile[]
  summary: StructuralBreakdown
}

export function mapSemJiffOperationType(type: SemanticDiffOperationType): StructuralTag[] {
  switch (type) {
    case "moved":
    case "reordered":
      return ["moved"]
    case "movedWithEdit":
      return ["moved", "edited"]
    case "renamed":
      return ["renamed"]
    case "extractedFunction":
      return ["extracted"]
    case "inlinedFunction":
      return ["inlined"]
    case "reformatted":
      return ["reformatted"]
    case "edited":
    case "added":
    case "deleted":
    default:
      return ["edited"]
  }
}

function primarySpanTag(type: SemanticDiffOperationType): { tag: StructuralTag; detail?: string } {
  switch (type) {
    case "moved":
      return { tag: "moved" }
    case "reordered":
      return { tag: "moved", detail: "Reordered declarations or imports" }
    case "movedWithEdit":
      return { tag: "edited", detail: "Moved and edited" }
    case "renamed":
      return { tag: "renamed" }
    case "extractedFunction":
      return { tag: "extracted" }
    case "inlinedFunction":
      return { tag: "inlined" }
    case "reformatted":
      return { tag: "reformatted" }
    case "edited":
    case "added":
    case "deleted":
    default:
      return { tag: "edited" }
  }
}

function dedupeSpans(spans: CodeStructuralSpan[]): CodeStructuralSpan[] {
  const sorted = [...spans].sort((a, b) => a.startLine - b.startLine || (a.endLine ?? a.startLine) - (b.endLine ?? b.startLine))
  const merged: CodeStructuralSpan[] = []
  for (const span of sorted) {
    const prev = merged.at(-1)
    const end = span.endLine ?? span.startLine
    const prevEnd = prev ? (prev.endLine ?? prev.startLine) : -1
    if (prev && prev.tag === span.tag && span.startLine <= prevEnd + 1 && prev.detail === span.detail) {
      prev.endLine = Math.max(prevEnd, end)
    } else {
      merged.push({ ...span, endLine: end === span.startLine ? undefined : end })
    }
  }
  return merged
}

/** Classifies a single file's before/after text with @plannotator/sem-jiff, falling back cleanly when unsupported. */
export async function classifyFileDiff(input: FileDiffInput): Promise<ClassifiedFile> {
  const oldPath = input.oldPath ?? null
  const relocated = Boolean(oldPath && oldPath !== input.path)
  const language = languageForPath(input.path) ?? (oldPath ? languageForPath(oldPath) : null)
  const changedLines = input.additions + input.deletions
  const identicalMove = relocated && input.oldText === input.newText && changedLines === 0

  if (identicalMove) {
    const movedLines = input.oldText ? input.oldText.replace(/\n$/, "").split("\n").length : 0
    return {
      path: input.path,
      oldPath,
      status: input.status,
      language,
      supported: language !== null,
      additions: input.additions,
      deletions: input.deletions,
      mechanicalLines: movedLines,
      behavioralLines: 0,
      tags: ["moved"],
      spans: [],
      operationCounts: { moved: 1 },
    }
  }

  if (!language) {
    const tags = normalizeTags([
      ...(relocated ? (["moved"] as const) : []),
      ...(changedLines > 0 || input.status === "A" || input.status === "D" ? (["edited"] as const) : []),
    ])
    const operationCounts: Partial<Record<StructuralTag, number>> = {}
    if (relocated) operationCounts.moved = 1
    if (tags.includes("edited")) operationCounts.edited = 1
    return {
      path: input.path,
      oldPath,
      status: input.status,
      language: null,
      supported: false,
      additions: input.additions,
      deletions: input.deletions,
      mechanicalLines: 0,
      behavioralLines: changedLines,
      tags,
      spans: [],
      operationCounts,
    }
  }

  const diff = await semanticDiffFile(language, input.oldText, input.newText, input.path)
  const summary = reviewSummary(diff.semanticOperations)
  const tagSet = new Set<StructuralTag>()
  const operationCounts: Partial<Record<StructuralTag, number>> = {}
  const rawSpans: CodeStructuralSpan[] = []

  if (relocated) {
    tagSet.add("moved")
    operationCounts.moved = 1
  }

  for (const op of diff.semanticOperations) {
    for (const tag of mapSemJiffOperationType(op.type)) {
      tagSet.add(tag)
      operationCounts[tag] = (operationCounts[tag] ?? 0) + 1
    }
    const { tag, detail } = primarySpanTag(op.type)
    const ranges = op.lines.new.length > 0 ? op.lines.new : op.lines.old
    for (const range of ranges) {
      if (range.start >= 1 && range.end >= range.start) {
        rawSpans.push({
          startLine: range.start,
          endLine: range.end > range.start ? range.end : undefined,
          tag,
          detail,
        })
      }
    }
  }

  let mechanicalLines = summary.lines.skim
  const behavioralLines = summary.lines.read
  if (diff.semanticOperations.length === 0 && changedLines > 0) {
    tagSet.add("reformatted")
    operationCounts.reformatted = (operationCounts.reformatted ?? 0) + 1
    mechanicalLines += changedLines
  }

  return {
    path: input.path,
    oldPath,
    status: input.status,
    language,
    supported: true,
    additions: input.additions,
    deletions: input.deletions,
    mechanicalLines,
    behavioralLines,
    tags: normalizeTags(tagSet),
    spans: dedupeSpans(rawSpans),
    operationCounts,
  }
}

/** Runs @plannotator/sem-jiff across a git base..head range without touching the working tree. */
export async function classifyGitRange(repo: string, base: string, head: string): Promise<RangeClassification> {
  const before = snapshotRepoState(repo)
  if (!before.head) throw new Error(`${repo} is not a git repository.`)

  const diff = diffFiles(repo, base, head)
  if (!diff) throw new Error(`git diff ${base}..${head} failed in ${repo}.`)

  const files: ClassifiedFile[] = []
  for (const { path, oldPath, status, additions, deletions, binary } of diff) {
    if (binary) {
      const moved = oldPath && oldPath !== path
      files.push({
        path,
        oldPath,
        status,
        language: null,
        supported: false,
        additions: 0,
        deletions: 0,
        mechanicalLines: 0,
        behavioralLines: 0,
        tags: moved ? ["moved"] : ["edited"],
        spans: [],
        operationCounts: moved ? { moved: 1 } : { edited: 1 },
      })
      continue
    }
    const oldText = oldPath ? (git(repo, ["show", `${base}:${oldPath}`]) ?? "") : ""
    const newText = status === "D" ? "" : (git(repo, ["show", `${head}:${path}`]) ?? "")
    files.push(await classifyFileDiff({ path, oldPath, status, oldText, newText, additions, deletions }))
  }

  if (!sameRepoState(before, snapshotRepoState(repo))) {
    throw new Error(`Target repository ${repo} changed during read-only classification.`)
  }

  return { base, head, files, summary: summarizeFiles(files) }
}
