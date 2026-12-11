import { languageForPath, reviewSummary, semanticDiffFile, type SemanticDiffOperation } from "@plannotator/sem-jiff"
import { spawnSync } from "node:child_process"
import { normalizeTags, summarizeFiles } from "../kit/structural.ts"
import type { CodeStructuralSpan, StructuralBreakdown, StructuralFile, StructuralTag } from "../types/review"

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

function git(repo: string, args: string[]): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { maxBuffer: 256 * 1024 * 1024, encoding: "utf8" })
  return result.status === 0 ? result.stdout : null
}

/** Runs @plannotator/sem-jiff across a git base..head range without touching the working tree. */
export async function classifyGitRange(repo: string, base: string, head: string): Promise<RangeClassification> {
  const state = () => [git(repo, ["rev-parse", "HEAD"])?.trim(), git(repo, ["status", "--short"])] as const
  const before = state()
  if (!before[0]) throw new Error(`${repo} is not a git repository.`)

  const nameStatus = git(repo, ["diff", "--name-status", "--find-renames=50%", "--diff-algorithm=myers", base, head])
  const numstat = git(repo, ["diff", "--numstat", "--find-renames=50%", "--diff-algorithm=myers", base, head])
  if (nameStatus === null || numstat === null) throw new Error(`git diff ${base}..${head} failed in ${repo}.`)

  const statsByPath = new Map<string, { additions: number; deletions: number }>()
  const numRows = numstat.split("\n").filter(Boolean).map((line) => line.split("\t"))
  const statusRows = nameStatus.split("\n").filter(Boolean).map((line) => line.split("\t"))

  statusRows.forEach((parts, i) => {
    const [status = "", p1 = "", p2] = parts
    const targetPath = p2 ?? p1
    const [add = "0", del = "0"] = numRows[i] ?? []
    statsByPath.set(`${status}:${targetPath}`, {
      additions: add === "-" ? 0 : Number(add),
      deletions: del === "-" ? 0 : Number(del),
    })
  })

  const files: ClassifiedFile[] = []
  for (const parts of statusRows) {
    const [status = "", p1 = "", p2] = parts
    const oldPath = p2 ? p1 : status === "A" ? null : p1
    const newPath = p2 ? p2 : status === "D" ? null : p1
    const targetPath = newPath ?? oldPath ?? p1
    const counts = statsByPath.get(`${status}:${targetPath}`) ?? { additions: 0, deletions: 0 }
    const binary = numRows.some(([add, del, p]) => p === targetPath && (add === "-" || del === "-"))
    if (binary) {
      files.push({
        path: targetPath,
        oldPath,
        status,
        language: null,
        supported: false,
        additions: 0,
        deletions: 0,
        mechanicalLines: 0,
        behavioralLines: 0,
        tags: oldPath && newPath && oldPath !== newPath ? ["moved"] : ["edited"],
        spans: [],
        operationCounts: oldPath && newPath && oldPath !== newPath ? { moved: 1 } : { edited: 1 },
      })
      continue
    }
    const oldText = oldPath ? (git(repo, ["show", `${base}:${oldPath}`]) ?? "") : ""
    const newText = newPath ? (git(repo, ["show", `${head}:${newPath}`]) ?? "") : ""
    files.push(
      await classifyFileDiff({
        path: targetPath,
        oldPath,
        status,
        oldText,
        newText,
        additions: counts.additions,
        deletions: counts.deletions,
      }),
    )
  }

  const after = state()
  if (before[0] !== after[0] || before[1] !== after[1]) {
    throw new Error(`Target repository ${repo} changed during read-only classification.`)
  }

  return { base, head, files, summary: summarizeFiles(files) }
}
