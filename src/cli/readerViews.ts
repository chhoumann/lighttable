import type { AuthoredReview, ArchitectureGraph, ArchitectureNode, ChangeStatus, CodepathBlock, DatabaseSchemaDiff, DataSpecimenItem, ErdColumn, ErdRelation, JourneyScreen, Json, PacketTraceFlow, SchemaMigrationStep, SpecimenView, WalkthroughBlock } from "../types/review"
import { walkOf } from "../kit/architecture/flow"
import { foundationIds } from "../kit/architecture/graph"
import { DOOR, OPERATION_LABEL, RISK, TRANSITION_LABEL } from "../kit/labels"
import { tokenize } from "../kit/narrative/inline"
import type { ReviewIndex } from "../kit/ReviewContext"

/*
  What `lighttable reader-text` prints for the views a page draws: data
  examples, diagrams, the system map and its flows, the database schema,
  journeys and codepaths. Each view opens with its name in brackets, then
  says in words everything the page draws, first what is open and then,
  under a line that says so, what a reader has to open.
*/

export interface Reader {
  review: AuthoredReview
  index: ReviewIndex
  projectionFiles: Record<string, string>
  /** The views already printed in full, so a page that draws one twice says so instead of repeating it. */
  printed: Set<"system-map" | "tables" | "migrations">
}

/** Rich text as a reader sees it: a citation's label in brackets, code in backticks, the rest as written. */
export function rich(text: string): string {
  return tokenize(text)
    .map((token) => (token.kind === "code" ? `\`${token.text}\`` : token.kind === "ref" ? `[${token.label}]` : token.kind === "bad-ref" ? token.label : token.text))
    .join("")
}

const indent = (lines: string[], by = 3) => lines.map((line) => (line ? " ".repeat(by) + line : line))
const bullet = (label: string, text: string | null | undefined) => (text ? [`  - ${label}: ${rich(text)}`] : [])
/** A part the page keeps closed, or nothing when it is empty. */
const folded = (until: string, lines: string[]) => (lines.length ? [`Folded until the reader ${until}:`, "", ...lines, ""] : [])
const statusOf = (status: ChangeStatus) => `(${status})`

/* Data */

const json = (value: Json) => ["```json", JSON.stringify(value, null, 2), "```"].flatMap((part) => part.split("\n"))

export function viewText(view: SpecimenView): string[] {
  switch (view.kind) {
    case "compare":
      return [`${view.beforeLabel ?? "Before"}:`, "", ...json(view.before), "", `${view.afterLabel ?? "After"}:`, "", ...json(view.after)]
    case "json":
      return [...(view.label ? [`${view.label}:`, ""] : []), ...json(view.value)]
    case "http":
      return (["request", "response"] as const).flatMap((role, i) => {
        const message = view[role]
        const headers = Object.entries(message.headers ?? {}).map(([name, value]) => `${name}: ${value}`)
        const body = message.body === undefined ? [] : ["", ...JSON.stringify(message.body, null, 2).split("\n")]
        return [...(i ? [""] : []), `${role === "request" ? "Request" : "Response"}:`, "", "```http", message.line, ...headers, ...body, "```"]
      })
    case "table": {
      const cell = (value: Json | undefined) => (value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value)).replaceAll("|", "\\|")
      return [
        `Table ${view.table}:`,
        "",
        `| Change | ${view.columns.join(" | ")} |`,
        `| --- |${" --- |".repeat(view.columns.length)}`,
        ...view.rows.map((row) => `| ${row.change} | ${view.columns.map((column) => cell(row.cells[column])).join(" | ")} |`),
      ]
    }
  }
}

/** A data example: one named scenario, or all of them behind their tabs, the first one open. */
export function specimenText(specimen: DataSpecimenItem, scenarioId?: string): string[] {
  const scenarios = scenarioId ? specimen.scenarios.filter((scenario) => scenario.id === scenarioId) : specimen.scenarios
  return [
    ...(specimen.summary ? [specimen.summary, ""] : []),
    ...scenarios.flatMap((scenario, i) => [...(i ? [""] : []), `Scenario${i ? ", folded behind its tab" : ""}: ${scenario.label}`, "", ...viewText(scenario.view), ...(scenario.note ? ["", scenario.note] : [])]),
    ...(specimen.takeaways?.length ? ["", "What the fields mean:", ...specimen.takeaways.map((item) => `- \`${item.path}\`: ${item.text}`)] : []),
    ...(specimen.provenance ? ["", `Provenance: ${specimen.provenance}`] : []),
  ]
}

/** A diagram as its Mermaid source, without the comments and directives it does not draw. */
export function diagramText(source: string): string[] {
  return ["```mermaid", ...source.split("\n").filter((line) => line.trim() && !line.trim().startsWith("%%")), "```"]
}

/* The system map */

const nameOf = (graph: ArchitectureGraph, id: string) => graph.nodes.find((node) => node.id === id)?.label ?? id

/** A flow's numbered steps, from `from`. */
function stepsText(graph: ArchitectureGraph, flow: PacketTraceFlow, from = 0, to = flow.steps.length): string[] {
  return flow.steps.slice(from, to).map((step, i) => `${from + i + 1}. ${nameOf(graph, step.nodeId)}: ${rich(step.label)}${step.data ? ` Data: ${rich(step.data)}` : ""}`)
}

function moduleLine(node: ArchitectureNode): string {
  const churn = node.additions || node.deletions ? `, +${node.additions ?? 0} -${node.deletions ?? 0}` : ""
  return `- ${node.label} (${node.status}${churn})${node.subtitle ? `: ${node.subtitle}` : ""}`
}

export function systemMapText(reader: Reader, graph: ArchitectureGraph, block: Extract<WalkthroughBlock, { kind: "system-map" }>): string[] {
  const flows = graph.flows ?? []
  const open = flows.find((flow) => flow.id === block.flow)
  const names = (ids: readonly string[]) => ids.map((id) => nameOf(graph, id)).join(", ")
  const lines = [
    ...(flows.length ? [`Flows to pick: ${flows.map((flow) => `${flow.title}${flow === open ? " (open)" : ""}`).join("; ")}`, ""] : []),
    ...(open
      ? [
          `**Open flow: ${open.title}**${walkOf(graph, open).pictures[0] === "before" ? " (on the Before map)" : " (on the After map)"}`,
          "",
          ...(open.summary ? [rich(open.summary), ""] : []),
          ...stepsText(graph, open, 0, 1),
          "",
          ...folded("steps on", stepsText(graph, open, 1)),
        ]
      : block.focus?.length
        ? [`Lit: ${names(block.focus)}`, ""]
        : []),
  ]
  if (reader.printed.has("system-map")) return [...lines, "The modules, connections and other flows are those of the map above.", ""]
  reader.printed.add("system-map")
  const hubs = foundationIds(graph.nodes, graph.edges)
  const layers = graph.layers.map((layer) => ({ label: layer.label, nodes: graph.nodes.filter((node) => node.layer === layer.id && !hubs.has(node.id)) })).filter((layer) => layer.nodes.length)
  const facts = graph.nodes.flatMap((node) => {
    const own = [
      ...bullet("Before", node.beforeSummary),
      ...bullet("After", node.afterSummary),
      ...bullet("Owns", node.owns),
      ...(node.invariants ?? []).flatMap((text) => bullet("Invariant", text)),
      ...(node.keyTypes?.length ? [`  - Key types: ${node.keyTypes.map((name) => `\`${name}\``).join(", ")}`] : []),
    ]
    return own.length ? [`- **${node.label}**`, ...own] : []
  })
  const reasons = graph.edges.flatMap((edge) => {
    const own = [
      ...bullet("Why", edge.why),
      ...bullet("Data", edge.dataFlow),
      ...bullet("Before", edge.beforeNote),
      ...bullet("After", edge.afterNote),
      ...bullet("Data example", edge.specimenId && reader.index.specimens.get(edge.specimenId)?.title),
      ...(edge.symbols?.length ? [`  - Symbols: ${edge.symbols.map((name) => `\`${name}\``).join(", ")}`] : []),
    ]
    return own.length ? [`- **${names([edge.source])} -> ${names([edge.target])}** ${edge.label} ${statusOf(edge.status)}`, ...own] : []
  })
  return [
    ...lines,
    ...layers.flatMap((layer) => [`${layer.label}:`, "", ...layer.nodes.map(moduleLine), ""]),
    ...(hubs.size ? ["Foundation, under the map:", "", ...graph.nodes.filter((node) => hubs.has(node.id)).map(moduleLine), ""] : []),
    "Connections, each from a module to one it depends on:",
    "",
    ...graph.edges.map((edge) => `- ${names([edge.source])} -> ${names([edge.target])}: ${edge.label} ${statusOf(edge.status)}`),
    "",
    ...folded("opens a module", facts),
    ...folded("points at or opens a connection", reasons),
    ...flows.filter((flow) => flow !== open).flatMap((flow) => folded(`picks the flow "${flow.title}"`, [...(flow.summary ? [rich(flow.summary), ""] : []), ...stepsText(graph, flow)])),
  ]
}

/* The database schema */

const typeOf = (column: ErdColumn) => (column.beforeType && column.beforeType !== column.type ? `${column.beforeType} -> ${column.type}` : column.type)
const keyOf = (column: ErdColumn) => (column.isPrimaryKey ? ", primary key" : column.isForeignKey ? ", foreign key" : "")

function relationLine(schema: DatabaseSchemaDiff, relation: ErdRelation): string {
  const table = (id: string) => schema.tables.find((item) => item.id === id)?.name ?? id
  const [before, after] = [relation.onDeleteBefore, relation.onDeleteAfter]
  const rule = before && after && before !== after ? `${before} -> ${after}` : (after ?? before)
  return `- ${table(relation.fromTable)}.${relation.fromColumn} -> ${table(relation.toTable)}.${relation.toColumn} ${statusOf(relation.status)}: ${relation.cardinality}${rule ? `, on delete ${rule}` : ""}`
}

function migrationText(schema: DatabaseSchemaDiff, migration: SchemaMigrationStep): string[] {
  const { backfill } = migration
  const rows = [["Before", backfill?.beforeRow] as const, ["After", backfill?.afterRow] as const].flatMap(([label, row]) => (row ? [`  - Backfilled row ${label.toLowerCase()}: \`${JSON.stringify(row)}\``] : []))
  return [
    `- **${migration.order}. ${migration.title}** (${migration.path})`,
    `  - ${migration.summary}`,
    `  - Lock: ${migration.lockLevel}. ${RISK[migration.lockRisk].label}`,
    `  - Rollback: ${DOOR[migration.rollback.door].label}. ${migration.rollback.note}`,
    ...(migration.touchedTables.length ? [`  - Tables: ${migration.touchedTables.map((id) => schema.tables.find((table) => table.id === id)?.name ?? id).join(", ")}`] : []),
    ...migration.operations.map((operation) => `  - ${OPERATION_LABEL[operation.kind]} ${operation.target}: ${operation.detail}`),
    ...(backfill ? [`  - Backfill: ${backfill.summary}`] : []),
    ...rows,
  ]
}

export function schemaText(reader: Reader, schema: DatabaseSchemaDiff, block: Extract<WalkthroughBlock, { kind: "schema" }>): string[] {
  const { mode = "both", focus = [] } = block
  const migrations = [...schema.migrations].sort((a, b) => a.order - b.order)
  const open = migrations.find((migration) => focus.includes(migration.id))
  const lit = [...schema.tables.filter((table) => focus.includes(table.id)).map((table) => table.name), ...schema.relations.filter((relation) => focus.includes(relation.id)).map((relation) => relation.constraintName ?? relation.id)]
  const lines = lit.length ? [`Lit: ${lit.join(", ")}`, ""] : []
  // A block can draw the tables, the migrations or both, so each prints in full the first time a block draws it.
  const drawn = (["tables", "migrations"] as const).filter((part) => (part === "tables" ? mode !== "migrations" : mode !== "erd" && migrations.length > 0))
  const again = drawn.filter((part) => reader.printed.has(part))
  const fresh = drawn.filter((part) => !reader.printed.has(part))
  for (const part of fresh) reader.printed.add(part)
  if (again.length) lines.push(`The ${again.join(" and ")} are those of the schema above.${open && again.includes("migrations") ? ` Open here: ${open.order}. ${open.title}.` : ""}`, "")
  const tables = schema.tables.flatMap((table) => [
    `- **${table.name}** ${statusOf(table.status)}`,
    ...table.columns.map((column) => `  - \`${column.name}\` ${typeOf(column)}${keyOf(column)}${column.status === "unchanged" ? "" : ` ${statusOf(column.status)}`}`),
    ...(table.indexes ?? []).map((index) => `  - Index \`${index.name}\` on ${index.columns.join(", ")}${index.unique ? ", unique" : ""} ${statusOf(index.status)}`),
    ...(table.triggers ?? []).map((trigger) => `  - Trigger \`${trigger.name}\` ${trigger.timing} ${statusOf(trigger.status)}`),
  ])
  const details = [
    ...schema.tables.flatMap((table) => [
      `- **${table.name}**: ${table.summary}`,
      ...bullet("Before", table.beforeSummary),
      ...bullet("After", table.afterSummary),
      ...table.columns.flatMap((column) => {
        const parts = [column.references && `references ${column.references}`, column.nullable === false && "not null", column.nullable && "nullable", column.defaultValue !== undefined && `default ${column.defaultValue}`, column.note].filter(Boolean)
        return parts.length ? [`  - \`${column.name}\`: ${parts.join(", ")}`] : []
      }),
      ...(table.indexes ?? []).flatMap((index) => (index.note ? [`  - Index \`${index.name}\`: ${index.note}`] : [])),
      ...(table.triggers ?? []).map((trigger) => `  - Trigger \`${trigger.name}\`: ${trigger.summary}`),
    ]),
    ...schema.relations.flatMap((relation) => (relation.note ? [`- ${relation.constraintName ?? relation.label ?? relation.id}: ${relation.note}`] : [])),
  ]
  return [
    ...lines,
    ...(!fresh.includes("tables")
      ? []
      : ["Tables:", "", ...tables, "", ...(schema.relations.length ? ["Foreign keys:", "", ...schema.relations.map((relation) => relationLine(schema, relation)), ""] : []), ...folded("opens a table or foreign key", details)]),
    ...(!fresh.includes("migrations")
      ? []
      : open
        ? ["Migrations, one open:", "", ...migrationText(schema, open), "", ...folded("picks another migration", migrations.filter((migration) => migration !== open).flatMap((migration) => migrationText(schema, migration)))]
        : [
            "Migrations, in the order they run:",
            "",
            ...migrations.map((migration) => `${migration.order}. ${migration.title} (${migration.path}): ${RISK[migration.lockRisk].label}, ${DOOR[migration.rollback.door].label}`),
            "",
            ...folded("picks a migration", migrations.flatMap((migration) => migrationText(schema, migration))),
          ]),
  ]
}

/* Journeys and codepaths */

export function journeyText({ review, index }: Reader, block: Extract<WalkthroughBlock, { kind: "journey" }>): string[] {
  const graph = review.journeys
  const journey = graph?.journeys.find((item) => item.id === block.journeyId)
  if (!graph || !journey) return []
  const screens = journey.screenIds.flatMap((id) => index.screens.get(id) ?? [])
  const target = (id: string) => index.screens.get(id)?.title ?? graph.endpoints?.find((endpoint) => endpoint.id === id)?.label ?? id
  const transitions = (screen: JourneyScreen) => graph.transitions.filter((transition) => transition.source === screen.id).map((transition) => `  - ${TRANSITION_LABEL[transition.kind]}: ${transition.label} -> ${target(transition.target)}`)
  const name = (screen: JourneyScreen) => `${screens.indexOf(screen) + 1}. **${screen.title}**${screen.actor ? ` (${screen.actor})` : ""}`
  const words = (screen: JourneyScreen) => [`${name(screen)}: ${screen.caption}`, ...screen.pins.map((pin, i) => `  - Callout ${i + 1}, ${pin.label}: ${pin.explanation}`)]
  // The page says where a screen came from under its route.
  const route = (screen: JourneyScreen) => {
    const source = screen.provenance && graph.provenance?.[screen.provenance]
    return screen.route ? [`  - Route: ${screen.route}`, ...(source ? [`  - Provenance: ${source}`] : [])] : []
  }
  const detail = (screen: JourneyScreen) => [...words(screen), ...transitions(screen), ...route(screen)]
  const opened = screens.find((screen) => screen.id === block.screenId)
  return [
    ...(journey.summary ? [`${journey.actors?.length ? `${journey.actors.join(", ")}: ` : ""}${journey.summary}`, ""] : []),
    ...(opened
      ? [`Open at screen ${screens.indexOf(opened) + 1} of ${screens.length}:`, "", ...detail(opened), "", ...folded("steps to another screen", screens.filter((screen) => screen !== opened).flatMap(detail))]
      : ["Screens:", "", ...screens.flatMap((screen) => [name(screen), ...transitions(screen)]), "", ...folded("opens a screen", screens.flatMap((screen) => [...words(screen), ...route(screen)]))]),
  ]
}

/** A codepath's numbered steps, each with the screen or data beside it, its code by title and its run. The player opens at the first. */
export function codepathText({ index }: Reader, block: CodepathBlock): string[] {
  const steps = block.steps.map((step, i) => {
    const hunk = index.hunks.get(step.hunkId)
    const receipt = step.receiptId ? index.receipts.get(step.receiptId) : undefined
    const range = step.lineRange
    const shown = []
    if (step.kind === "screen") {
      const screen = index.screens.get(step.screenId)
      // The player marks each callout on the picture by its number and name; only the journey explains them.
      if (screen) shown.push(`[Screen: ${screen.title}] ${screen.caption}`, ...(screen.pins.length ? ["", ...screen.pins.map((pin, n) => `- Callout ${n + 1}: ${pin.label}`)] : []), "")
    } else {
      const specimen = index.specimens.get(step.specimenId)
      if (specimen) shown.push(`[Data example: ${specimen.title}]`, "", ...specimenText(specimen, step.scenarioId), "")
    }
    if (hunk) shown.push(`[Code: ${hunk.title}]${range ? ` ${range.start === range.end ? `line ${range.start}` : `lines ${range.start}-${range.end}`}` : ""}`, "")
    if (receipt) shown.push(`[Run: ${receipt.label ?? "Run log"}]`, "")
    return [`${i + 1}. ${step.label}`, "", ...indent(shown)]
  })
  return [...(steps[0] ?? []), ...folded("steps on", steps.slice(1).flat())]
}
