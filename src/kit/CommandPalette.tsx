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
import { Box, Database, FileCode2, FolderTree, GitBranch, Image, Layers, ListOrdered, Scale, Search, ShieldAlert, Table2, Workflow } from "lucide-react"
import { useMemo, useState, type ComponentType } from "react"
import { anchorLabel, parseAnchor } from "./code/anchors"
import { countOf } from "./count"
import { useReview, type EvidenceTarget } from "./ReviewContext"
import type { Route } from "./router"
import { usePages } from "./pages/corePages"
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

/** Every page, subsystem, architecture node, screen, data example, decision and code hunk, one keystroke away. */
export function CommandPalette() {
  const { review, navigate, openEvidence } = useReview()
  const pages = usePages()
  const [open, setOpen] = useState(false)

  const groups = useMemo<PaletteGroup[]>(() => {
    const go = (route: Route) => () => navigate(route)
    const evidence = (target: EvidenceTarget) => () => openEvidence(target)
    const subsystemLabel = (id: string | null | undefined) => (id ? review.subsystems.find((item) => item.id === id)?.label : undefined)
    return [
      {
        label: "Pages",
        entries: pages.map((page) => ({ value: `page:${page.key}`, label: page.label, icon: page.icon, keywords: page.keywords, run: go(page.route) })),
      },
      {
        label: "Subsystems",
        entries: review.subsystems.map((item) => ({
          value: `subsystem:${item.id}`,
          label: item.label,
          detail: countOf(item.fileCount, "file"),
          icon: Layers,
          run: go({ page: "subsystem", id: item.id }),
        })),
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
      ...(review.implications
        ? [
            {
              label: "Merge risk",
              entries: [
                { value: "risk:alignment", label: "Alignment: PR description vs. diff", detail: review.implications.alignment.rating, keywords: ["omissions", "drive-by", "assumptions"], icon: ShieldAlert, run: go({ page: "implications", dimension: "alignment" }) },
                { value: "risk:impact", label: "Impact: blast radius and sensitive paths", detail: review.implications.impact.rating, keywords: ["blast radius", "sensitive paths"], icon: ShieldAlert, run: go({ page: "implications", dimension: "impact" }) },
                { value: "risk:verification", label: "Verification: proof depth vs. gaps", detail: review.implications.verification.rating, keywords: ["tests", "ci", "gaps"], icon: ShieldAlert, run: go({ page: "implications", dimension: "verification" }) },
                { value: "risk:rollback", label: "Rollback cost and 2am recovery playbook", detail: review.implications.rollbackCost.rating, keywords: ["two-way", "one-way", "playbook", "incident", "flag"], icon: ShieldAlert, run: go({ page: "implications", dimension: "rollback" }) },
                { value: "risk:detection", label: "Error detection: loud vs. blind spots", detail: review.implications.errorDetection.rating, keywords: ["observability", "blind spots", "telemetry"], icon: ShieldAlert, run: go({ page: "implications", dimension: "detection" }) },
              ],
            },
          ]
        : []),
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
          detail: subsystemLabel(specimen.subsystemId),
          icon: Database,
          run: evidence({ kind: "specimen", id: specimen.id }),
        })),
      },
      {
        label: "Decisions",
        entries: (review.decisions ?? []).map((decision) => ({
          value: `decision:${decision.id}`,
          label: decision.title,
          detail: subsystemLabel(decision.subsystemId),
          icon: Scale,
          run: go({ page: "decisions", id: decision.id }),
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
  }, [review, pages, navigate, openEvidence])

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
            <CommandInput className="cp-input" aria-label="Search this review" placeholder="Pages, subsystems, tables, decisions, code…" />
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
