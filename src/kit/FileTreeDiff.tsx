import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Search, X } from "lucide-react"
import { useMemo, useState } from "react"
import type { FileTreeNode, KindStyle, StructuralTag } from "../types/review"
import { STRUCTURAL_TAGS } from "../types/vocab"
import { fileTreeCounts, isLeafFile, type FileTreeCounts } from "./fileTreeCounts"
import { useOptionalPacket } from "./ReviewContext"
import { formatMechanicalPercent, hasTreeStructuralData, isPurelyMechanical, STRUCTURAL_TAG_META } from "./structural"
import { countOf, formatCount, formatNumber, kindStyle, Tone } from "./Typography"
import "./FileTreeDiff.css"

const DEFAULT_KINDS: Record<string, KindStyle> = {
  "modified-shared": { label: "Modified shared", tone: "warn" },
  "new-feature": { label: "New feature", tone: "good" },
  "refactor-move": { label: "Refactor / move", tone: "info" },
  tests: { label: "Tests", tone: "unchanged" },
}

const ALL = "all"
type StructuralFilter = "all" | "behavioral" | StructuralTag

function* walkTreeNodes(node: FileTreeNode): Generator<FileTreeNode> {
  yield node
  for (const child of node.children) yield* walkTreeNodes(child)
}

function matchesStructural(node: FileTreeNode, filter: StructuralFilter): boolean {
  if (filter === "all") return true
  if (filter === "behavioral") return !isPurelyMechanical(node.structuralTags)
  return Boolean(node.structuralTags?.includes(filter))
}

function collectAllPaths(node: FileTreeNode, out = new Set<string>()): Set<string> {
  if (node.children.length > 0) out.add(node.path)
  for (const child of node.children) collectAllPaths(child, out)
  return out
}

function initialExpanded(root: FileTreeNode): Set<string> {
  const expanded = new Set<string>([root.path])
  for (const child of root.children) {
    if (child.children.length > 0 && child.fileCount >= 20) expanded.add(child.path)
  }
  return expanded
}

interface FilteredNode {
  node: FileTreeNode
  directMatch: boolean
  children: FilteredNode[]
}

function filterTree(node: FileTreeNode, query: string, kind: string, structural: StructuralFilter): FilteredNode | null {
  const q = query.trim().toLowerCase()
  const matchesKind = kind === ALL || node.kind === kind
  const matchesQuery = !q || node.path.toLowerCase().includes(q) || node.summary.toLowerCase().includes(q)
  const directMatch = matchesKind && matchesQuery && matchesStructural(node, structural)
  const children = node.children
    .map((child) => filterTree(child, query, kind, structural))
    .filter((child): child is FilteredNode => child !== null)

  if (!directMatch && children.length === 0) return null
  return { node, directMatch, children }
}

function countFilteredMatches(item: FilteredNode | null, counts: FileTreeCounts["counts"]): number {
  if (!item) return 0
  return (item.directMatch && counts(item.node) ? 1 : 0) + item.children.reduce((sum, child) => sum + countFilteredMatches(child, counts), 0)
}

function displaySegment(path: string, parentPath?: string): string {
  if (path === ".") return "./ (repository root)"
  if (parentPath && parentPath !== "." && path.startsWith(`${parentPath}/`)) {
    return path.slice(parentPath.length + 1)
  }
  return path
}

function TreeRow({
  item,
  kinds,
  depth,
  parentPath,
  expanded,
  forceExpand,
  maxChurn,
  onToggle,
}: {
  item: FilteredNode
  kinds?: Record<string, KindStyle>
  depth: number
  parentPath?: string
  expanded: Set<string>
  forceExpand: boolean
  maxChurn: number
  onToggle: (path: string) => void
}) {
  const { node, children, directMatch } = item
  const isLeaf = isLeafFile(node)
  const hasChildren = children.length > 0
  const isOpen = hasChildren && (forceExpand || expanded.has(node.path))
  const kindInfo = kindStyle(node.kind, DEFAULT_KINDS, kinds)
  const churn = node.additions + node.deletions
  const addPct = churn > 0 ? Math.max(2, Math.round((node.additions / Math.max(maxChurn, 1)) * 100)) : 0
  const delPct = churn > 0 ? Math.round((node.deletions / Math.max(maxChurn, 1)) * 100) : 0

  return (
    <li className="ftd-node" data-depth={depth} data-match={directMatch ? "direct" : "ancestor"} data-leaf={isLeaf ? "" : undefined}>
      <div className="ftd-row" style={{ paddingLeft: 10 + Math.min(depth, 6) * 20 }}>
        {hasChildren ? (
          <button
            type="button"
            className="ftd-toggle"
            onClick={() => onToggle(node.path)}
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.path}`}
          >
            {isOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          </button>
        ) : (
          <span className="ftd-toggle-spacer" aria-hidden="true" />
        )}

        <div className="ftd-main">
          <div className="ftd-top">
            <span className="ftd-path-wrap">
              {isLeaf ? (
                <FileText className="ftd-icon" aria-hidden="true" />
              ) : isOpen ? (
                <FolderOpen className="ftd-icon" aria-hidden="true" />
              ) : (
                <Folder className="ftd-icon" aria-hidden="true" />
              )}
              <span className="ftd-path lt-mono" title={node.oldPath ? `${node.oldPath} -> ${node.path}` : node.path}>
                {displaySegment(node.path, parentPath)}
              </span>
            </span>
            <span className="ftd-meta">
              {node.structuralTags && node.structuralTags.length > 0 && (
                <span className="ftd-struct-tags" data-node-structural="">
                  {node.structuralTags.map((tag) => (
                    <span key={tag} className="ftd-struct-badge" data-struct-tag={tag}>
                      {STRUCTURAL_TAG_META[tag].short}
                    </span>
                  ))}
                </span>
              )}
              <Tone tone={kindInfo.tone}>{kindInfo.label}</Tone>
              <span className="ftd-files lt-mono">
                {isLeaf ? (
                  node.status
                ) : (
                  <>
                    {countOf(node.fileCount, "file")}
                    {node.directCounts && node.directCounts.fileCount > 0 && hasChildren && ` (${node.directCounts.fileCount} direct)`}
                  </>
                )}
              </span>
              <span className="ftd-delta lt-mono">
                <span className="lt-num-add">+{formatCount(node.additions)}</span>{" "}
                <span className="lt-num-del">−{formatCount(node.deletions)}</span>
              </span>
              <span className="ftd-bar" aria-hidden="true">
                <span className="ftd-bar-add" style={{ width: `${Math.min(100, addPct)}%` }} />
                {delPct > 0 && <span className="ftd-bar-del" style={{ width: `${Math.min(100 - addPct, Math.max(3, delPct))}%` }} />}
              </span>
            </span>
          </div>
          {(node.summary || node.oldPath) && (
            <p className="ftd-summary">
              {node.oldPath ? `Renamed from ${node.oldPath}. ${node.summary}` : node.summary}
            </p>
          )}
        </div>
      </div>

      {isOpen && (
        <ul className="ftd-children">
          {children.map((child) => (
            <TreeRow
              key={child.node.path}
              item={child}
              kinds={kinds}
              depth={depth + 1}
              parentPath={node.path}
              expanded={expanded}
              forceExpand={forceExpand}
              maxChurn={maxChurn}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

export interface FileTreeDiffProps {
  root: FileTreeNode
}

/** Searchable, filterable hierarchical directory diff tree for refactor and structural scope. */
export function FileTreeDiff({ root }: FileTreeDiffProps) {
  const reviewCtx = useOptionalPacket()
  const kinds = reviewCtx?.review.kinds
  const [query, setQuery] = useState("")
  const [kind, setKind] = useState<string>(ALL)
  const [structural, setStructural] = useState<StructuralFilter>("all")
  const [expanded, setExpanded] = useState<Set<string>>(() => initialExpanded(root))

  const counts = useMemo(() => fileTreeCounts(root), [root])
  const hasLeaves = counts.unit === "file"
  const hasStructural = useMemo(() => hasTreeStructuralData(root), [root])
  const structuralCounts = useMemo(() => {
    const countedNodes = [...walkTreeNodes(root)].filter(counts.counts)
    const byTag = new Map<StructuralTag, number>()
    let behavioral = 0
    for (const item of countedNodes) {
      if (!isPurelyMechanical(item.structuralTags)) behavioral++
      for (const tag of item.structuralTags ?? []) byTag.set(tag, (byTag.get(tag) ?? 0) + 1)
    }
    return { byTag, behavioral }
  }, [root, counts])
  const breakdown = root.structuralBreakdown ?? reviewCtx?.review.meta.structuralSummary
  const allExpandable = useMemo(() => collectAllPaths(root), [root])
  const filtered = useMemo(() => filterTree(root, query, kind, structural), [root, query, kind, structural])
  const matched = useMemo(() => countFilteredMatches(filtered, counts.counts), [filtered, counts])
  const isFiltering = query.trim().length > 0 || kind !== ALL || structural !== "all"
  const maxChurn = Math.max(1, root.additions + root.deletions)

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const allOpen = expanded.size >= allExpandable.size
  // A review's own kinds come first, in the order it lists them, then the defaults, then any other kind in the tree.
  const availableKinds = [...new Set([...Object.keys(kinds ?? {}), ...Object.keys(DEFAULT_KINDS), ...counts.byKind.keys()])].filter((k) => (counts.byKind.get(k) ?? 0) > 0)

  return (
    <div className="ftd" data-file-tree-diff="">
      <div className="ftd-toolbar">
        <label className="ftd-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={hasLeaves ? "Filter files and directories by path or summary..." : "Filter directories by path or summary..."}
            aria-label={hasLeaves ? "Filter files and directories" : "Filter directories"}
          />
          {query && (
            <button type="button" className="ftd-clear" onClick={() => setQuery("")} aria-label="Clear filter">
              <X aria-hidden="true" />
            </button>
          )}
        </label>

        <div className="ftd-actions">
          <button
            type="button"
            className="lt-button"
            onClick={() => setExpanded(allOpen ? initialExpanded(root) : new Set(allExpandable))}
          >
            {allOpen ? "Collapse tree" : "Expand all"}
          </button>
        </div>
      </div>

      <div className="ftd-kinds">
        <SegmentedControl value={kind} onValueChange={(value) => setKind(value ?? ALL)} aria-label="Filter directory category">
          <SegmentedControlIndicator />
          <SegmentedControlItem value={ALL}>All ({formatNumber(counts.all)})</SegmentedControlItem>
          {availableKinds.map((k) => (
            <SegmentedControlItem key={k} value={k}>
              {kindStyle(k, DEFAULT_KINDS, kinds).label} ({formatNumber(counts.byKind.get(k) ?? 0)})
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {hasStructural && (
        <div className="ftd-structural" data-structural-panel="">
          {breakdown && (
            <p className="ftd-structural-summary" data-structural-summary="">
              <span className="ftd-structural-ratio">{formatMechanicalPercent(breakdown)}% mechanical motion</span>
              <span>{countOf(breakdown.mechanicalLines, "skim line")}</span>
              <span>{countOf(breakdown.behavioralLines, "behavioral line")}</span>
              {(breakdown.unsupportedFiles ?? 0) > 0 && <span>{countOf(breakdown.unsupportedFiles ?? 0, "plain-diff file")}</span>}
            </p>
          )}
          <div className="ftd-struct-chips" role="group" aria-label="Filter by structural change">
            <button
              type="button"
              className="ftd-chip"
              aria-pressed={structural === "all"}
              data-struct-filter="all"
              onClick={() => setStructural("all")}
            >
              All changes ({formatNumber(counts.all)})
            </button>
            {structuralCounts.behavioral > 0 && structuralCounts.behavioral < counts.all && (
              <button
                type="button"
                className="ftd-chip"
                aria-pressed={structural === "behavioral"}
                data-struct-filter="behavioral"
                onClick={() => setStructural(structural === "behavioral" ? "all" : "behavioral")}
              >
                Focus: Edited ({formatNumber(structuralCounts.behavioral)})
              </button>
            )}
            {STRUCTURAL_TAGS.filter((tag) => (structuralCounts.byTag.get(tag) ?? 0) > 0).map((tag) => (
              <button
                key={tag}
                type="button"
                className="ftd-chip"
                aria-pressed={structural === tag}
                data-struct-filter={tag}
                onClick={() => setStructural(structural === tag ? "all" : tag)}
              >
                {STRUCTURAL_TAG_META[tag].label} ({formatNumber(structuralCounts.byTag.get(tag) ?? 0)})
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="lt-meta ftd-stats">
        <span>
          {countOf(root.fileCount, "file")} <span className="lt-num-add">+{formatNumber(root.additions)}</span>{" "}
          <span className="lt-num-del">−{formatNumber(root.deletions)}</span>
        </span>
        <span>
          {isFiltering
            ? hasLeaves
              ? `${countOf(matched, "matching file")} of ${formatNumber(counts.all)}`
              : `${countOf(matched, "matching directory", "matching directories")} of ${formatNumber(counts.all)}`
            : countOf(counts.directories, "directory", "directories")}
        </span>
      </p>

      {filtered ? (
        <ul className="ftd-tree" role="tree" aria-label="Changed directories">
          <TreeRow
            item={filtered}
            kinds={kinds}
            depth={0}
            expanded={expanded}
            forceExpand={isFiltering}
            maxChurn={maxChurn}
            onToggle={toggle}
          />
        </ul>
      ) : (
        <p className="ftd-empty">
          {query ? `No entries match "${query}".` : "No entries match the active structural filter."}
        </p>
      )}
    </div>
  )
}
