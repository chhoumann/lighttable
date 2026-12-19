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
import { BookOpen, Box, CircleHelp, Database, FileCode2, FolderTree, GitFork, Image, LayoutDashboard, ListOrdered, MessagesSquare, ScrollText, Search, Table2 } from "lucide-react"
import { useMemo, useState, type ComponentType } from "react"
import { anchorLabel, parseAnchor } from "./code/anchors"
import { countOf } from "./count"
import { usePacket, useNav, type EvidenceTarget } from "./ReviewContext"
import type { Route } from "./router"
import { decisionAnchor, primerAnchor, questionAnchor } from "./viewRefs"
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

/** Every decision, primer, open question, map, table, screen, data example, run, trace and code hunk, one keystroke away. */
export function CommandPalette() {
  const { review } = usePacket()
  const { navigate, openEvidence, showSection } = useNav()
  const [open, setOpen] = useState(false)

  const groups = useMemo<PaletteGroup[]>(() => {
    const go = (route: Route) => () => navigate(route)
    const evidence = (target: EvidenceTarget) => () => openEvidence(target)
    return [
      {
        label: "Decisions",
        entries: (review.decisions ?? []).map((decision) => ({
          value: `decision:${decision.id}`,
          label: decision.title,
          detail: decision.kind === "judgment" ? "Judgment call" : "Routine call",
          keywords: [decision.summary],
          icon: GitFork,
          run: () => showSection(decisionAnchor(decision.id)),
        })),
      },
      {
        label: "Key concepts",
        entries: (review.primers ?? []).map((primer) => ({
          value: `primer:${primer.id}`,
          label: primer.title,
          keywords: [primer.summary],
          icon: BookOpen,
          run: () => showSection(primerAnchor(primer.id)),
        })),
      },
      {
        label: "Open questions",
        entries: (review.openQuestions ?? []).map((question) => ({
          value: `question:${question.id}`,
          label: question.title,
          keywords: [question.summary],
          icon: CircleHelp,
          run: () => showSection(questionAnchor(question.id)),
        })),
      },
      {
        label: "Pages",
        entries: [{ value: "page:brief", label: "Brief", icon: LayoutDashboard, keywords: ["judgment", "summary"], run: go({ page: "brief" }) }],
      },
      {
        label: "Maps",
        entries: [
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
        label: "Data",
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
        label: "Traces",
        entries: (review.traces ?? []).map((trace) => ({
          value: `trace:${trace.id}`,
          label: trace.title,
          detail: trace.sourceLabel,
          keywords: [trace.excerpt],
          icon: MessagesSquare,
          run: evidence({ kind: "trace", id: trace.id }),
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
  }, [review, navigate, openEvidence, showSection])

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
            <CommandInput className="cp-input" aria-label="Search this review" placeholder="Decisions, maps, tables, code…" />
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
