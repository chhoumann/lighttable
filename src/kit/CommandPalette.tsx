import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandItemText,
  CommandList,
} from "@ui-sdk/react/command"
import { Dialog, DialogBackdrop, DialogContent, DialogShortcut, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { BookOpen, Box, CircleDot, Database, FileCode2, FileStack, FolderTree, GitBranch, Image, LayoutDashboard, ListOrdered, ScrollText, Search, Table2, Workflow } from "lucide-react"
import { useMemo, useState, type ComponentType } from "react"
import { anchorLabel, parseAnchor } from "./code/anchors"
import { countOf } from "./count"
import { useReview, type EvidenceTarget } from "./ReviewContext"
import type { Route } from "./router"
import { PROOF_LABEL } from "./FindingRow"
import { citedPages } from "./viewRefs"
import "./CommandPalette.css"

interface PaletteEntry {
  value: string
  label: string
  detail?: string
  keywords?: string[]
  icon: ComponentType<{ size?: number }>
  run: () => void
}

interface PaletteGroup {
  label: string
  entries: PaletteEntry[]
}

/** Every finding, page, architecture node, table, screen, data example, run and code hunk, one keystroke away. */
export function CommandPalette() {
  const { review, index, navigate, openEvidence } = useReview()
  const [open, setOpen] = useState(false)

  const groups = useMemo<PaletteGroup[]>(() => {
    const go = (route: Route) => () => navigate(route)
    const evidence = (target: EvidenceTarget) => () => openEvidence(target)
    const pages = citedPages(review, index).filter((page) => page.kind === "primer" || page.kind === "extra")
    return [
      {
        label: "Findings",
        entries: review.findings.map((finding) => ({
          value: `finding:${finding.id}`,
          label: finding.title,
          detail: PROOF_LABEL[finding.proof.kind],
          keywords: [finding.severity, finding.claim],
          icon: CircleDot,
          run: go({ page: "brief", findingId: finding.id }),
        })),
      },
      {
        label: "Pages",
        entries: [
          { value: "page:brief", label: "Brief", icon: LayoutDashboard, keywords: ["verdict", "summary"], run: go({ page: "brief" }) },
          ...pages.map((page) => ({ value: `page:${page.key}`, label: page.label, icon: page.kind === "primer" ? BookOpen : FileStack, run: go(page.route) })),
        ],
      },
      {
        label: "Architecture",
        entries: [
          ...(review.uiComponentFlows?.length
            ? [
                {
                  value: "arch:ui-flow",
                  label: "UI state flow",
                  detail: countOf(review.uiComponentFlows.length, "component flow"),
                  keywords: ["ui", "components", "hooks", "props", "state", ...review.uiComponentFlows.map((f) => f.title)],
                  icon: Workflow,
                  run: go({ page: "architecture", tab: "ui-flow" }),
                },
              ]
            : []),
          ...(review.backendSideEffectPaths?.length
            ? [
                {
                  value: "arch:side-effects",
                  label: "Backend side effects",
                  detail: countOf(review.backendSideEffectPaths.length, "request path"),
                  keywords: ["backend", "pipeline", "locks", "writes", "exits", ...review.backendSideEffectPaths.map((p) => p.title)],
                  icon: GitBranch,
                  run: go({ page: "architecture", tab: "side-effects" }),
                },
              ]
            : []),
          ...(review.fileTree
            ? [
                {
                  value: "arch:file-tree",
                  label: "File tree diff",
                  detail: countOf(review.fileTree.fileCount, "file"),
                  keywords: ["refactor", "directories", "tree", "folders"],
                  icon: FolderTree,
                  run: go({ page: "architecture", tab: "file-tree" }),
                },
              ]
            : []),
          ...(review.databaseSchema
            ? [
                {
                  value: "arch:database",
                  label: "Database & schema",
                  detail: `${countOf(review.databaseSchema.tables.length, "table")}, ${countOf(review.databaseSchema.migrations.length, "migration")}`,
                  keywords: ["database", "schema", "erd", "tables", "foreign keys", "migrations", review.databaseSchema.engine],
                  icon: Database,
                  run: go({ page: "architecture", tab: "database" }),
                },
              ]
            : []),
          ...(review.architecture?.nodes ?? []).map((node) => ({
            value: `node:${node.id}`,
            label: node.label,
            detail: node.subtitle,
            icon: Box,
            run: go({ page: "architecture", tab: "system", nodeId: node.id }),
          })),
        ],
      },
      {
        label: "Database",
        entries: [
          ...(review.databaseSchema?.tables ?? []).map((table) => ({
            value: `table:${table.id}`,
            label: table.name,
            detail: table.group ? `${table.group} table` : "Table",
            keywords: table.columns.map((column) => column.name),
            icon: Table2,
            run: go({ page: "architecture", tab: "database", nodeId: table.id }),
          })),
          ...[...(review.databaseSchema?.migrations ?? [])]
            .sort((a, b) => a.order - b.order)
            .map((migration) => ({
              value: `migration:${migration.id}`,
              label: migration.title,
              detail: `Migration ${migration.order}`,
              keywords: [migration.path],
              icon: ListOrdered,
              run: go({ page: "architecture", tab: "database", nodeId: migration.id }),
            })),
        ],
      },
      {
        label: "Screens",
        entries: (review.journeys?.screens ?? []).map((screen) => ({
          value: `screen:${screen.id}`,
          label: screen.title,
          detail: review.journeys?.journeys.find((journey) => journey.id === screen.journeyId)?.title,
          keywords: screen.pins.map((pin) => pin.label),
          icon: Image,
          run: go({ page: "journeys", journeyId: screen.journeyId, screenId: screen.id }),
        })),
      },
      {
        label: "Data examples",
        entries: (review.specimens ?? []).map((specimen) => ({
          value: `specimen:${specimen.id}`,
          label: specimen.title,
          icon: Database,
          run: evidence({ kind: "specimen", id: specimen.id }),
        })),
      },
      {
        label: "Runs",
        entries: (review.receipts ?? []).map((receipt) => ({
          value: `receipt:${receipt.id}`,
          label: receipt.label ?? receipt.excerpt.split("\n")[0]!,
          detail: `exit ${receipt.exitCode}`,
          keywords: [receipt.command, receipt.excerpt],
          icon: ScrollText,
          run: evidence({ kind: "receipt", id: receipt.id }),
        })),
      },
      {
        label: "Code",
        entries: (review.hunks ?? []).map((hunk) => {
          const where = anchorLabel(parseAnchor(hunk.anchor))
          return {
            value: `hunk:${hunk.id}`,
            label: hunk.title,
            detail: where,
            keywords: [where],
            icon: FileCode2,
            run: evidence({ kind: "hunk", id: hunk.id }),
          }
        }),
      },
    ].filter((group) => group.entries.length > 0)
  }, [review, index, navigate, openEvidence])

  const byValue = useMemo(() => new Map(groups.flatMap((group) => group.entries.map((entry) => [entry.value, entry]))), [groups])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="lt-button cp-trigger" shortcut="mod+k" data-command-trigger="">
        <Search aria-hidden="true" />
        <span className="cp-trigger-label">Search</span>
        <DialogShortcut className="cp-shortcut" />
      </DialogTrigger>
      <DialogBackdrop className="cp-backdrop" />
      <DialogContent className="cp" data-command-palette="">
        <DialogTitle className="lt-visually-hidden">Search this review</DialogTitle>
        <Command
          loop
          filter="contains"
          onAction={(value) => {
            setOpen(false)
            byValue.get(value)?.run()
          }}
        >
          <div className="cp-input-row">
            <Search aria-hidden="true" />
            <CommandInput className="cp-input" aria-label="Search this review" placeholder="Findings, pages, tables, code…" />
          </div>
          <CommandEmpty className="cp-empty">Nothing matches.</CommandEmpty>
          <CommandList className="cp-list">
            {groups.map((group) => (
              <CommandGroup key={group.label} className="cp-group">
                <CommandGroupLabel className="cp-group-label">{group.label}</CommandGroupLabel>
                {group.entries.map((entry) => (
                  <CommandItem key={entry.value} value={entry.value} label={entry.label} keywords={[...(entry.keywords ?? []), entry.detail ?? ""]} className="cp-item">
                    <CommandItemIcon className="cp-item-icon">
                      <entry.icon />
                    </CommandItemIcon>
                    <CommandItemText className="cp-item-label" />
                    {entry.detail && <span className="cp-item-detail">{entry.detail}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
