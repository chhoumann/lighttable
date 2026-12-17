import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ArrowRight, FileCode2, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { ChangeStatus, DatabaseSchemaDiff, ErdColumn, ErdRelation, ErdTable, SchemaMigrationStep } from "../types/review"
import { boundsOf, measureLabel } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { cardHeight, cardRows, layoutSchema, relationLabel, routeRelations, ruleChanged, VISIBLE, type ErdMode } from "./erd/layout"
import { FeedbackNotePin } from "./FeedbackNotePin"
import { useOptionalPacket, useOptionalNav } from "./ReviewContext"
import { countOf, StatusMark, STATUS_LABEL } from "./Typography"
import "./ArchitectureMap.css"
import "./ErdDiagram.css"

export type { ErdMode } from "./erd/layout"

const MODES: { value: ErdMode; label: string }[] = [
  { value: "diff", label: "Before → After" },
  { value: "after", label: "After PR" },
  { value: "before", label: "Before PR" },
]

const MARK: Record<ChangeStatus, string> = { added: "+", modified: "~", removed: "−", unchanged: "" }

export interface ErdDiagramProps {
  schema: DatabaseSchemaDiff
  /** A table or relation id. Pass it with onSelect to control the selection, e.g. from the route. */
  selectedId?: string
  onSelect?: (id: string | undefined) => void
  /** Keeps the tables and relations this migration touches crisp and dims the rest. */
  activeMigrationId?: string
  onActiveMigrationChange?: (id: string | undefined) => void
  defaultMode?: ErdMode
  /** Maximum auto-fit canvas height in px (defaults to 820). */
  maxHeight?: number
}

/** A column's type in this picture; a changed type reads `before → after` in the diff. */
function columnType(column: ErdColumn, mode: ErdMode): string {
  if (mode === "before") return column.beforeType ?? column.type
  if (mode === "diff" && column.beforeType && column.beforeType !== column.type) return `${column.beforeType} → ${column.type}`
  return column.type
}

function keyTag(column: ErdColumn): string {
  return column.isPrimaryKey ? "PK" : column.isForeignKey ? "FK" : ""
}

function migrationsTouching(schema: DatabaseSchemaDiff, ids: readonly string[]): SchemaMigrationStep[] {
  return schema.migrations.filter((migration) => ids.includes(migration.id)).sort((a, b) => a.order - b.order)
}

/** The tables and relations a migration or a selection is about. Everything else dims. */
function emphasisOf(schema: DatabaseSchemaDiff, migrationId: string | undefined, selectedId: string | undefined) {
  const migration = schema.migrations.find((item) => item.id === migrationId)
  if (migration) {
    return {
      tables: new Set([...migration.touchedTables, ...schema.tables.filter((table) => table.touchedByMigrations.includes(migration.id)).map((table) => table.id)]),
      relations: new Set([
        ...(migration.touchedRelations ?? []),
        ...schema.relations.filter((relation) => relation.touchedByMigrations?.includes(migration.id)).map((relation) => relation.id),
      ]),
    }
  }
  const relation = schema.relations.find((item) => item.id === selectedId)
  if (relation) return { tables: new Set([relation.fromTable, relation.toTable]), relations: new Set([relation.id]) }
  if (schema.tables.some((table) => table.id === selectedId)) {
    const linked = schema.relations.filter((item) => item.fromTable === selectedId || item.toTable === selectedId)
    return { tables: new Set([selectedId!, ...linked.flatMap((item) => [item.fromTable, item.toTable])]), relations: new Set(linked.map((item) => item.id)) }
  }
  return null
}

function TableCard({
  table,
  mode,
  linked,
  box,
  selected,
  dimmed,
  onSelect,
  onFocus,
}: {
  table: ErdTable
  mode: ErdMode
  linked: ReadonlySet<string>
  box: { x: number; y: number; w: number }
  selected: boolean
  dimmed: boolean
  onSelect: () => void
  onFocus: () => void
}) {
  const rows = cardRows(table, mode, linked)
  // Inside an added or removed table every column shares its status, so marking each one says nothing.
  const marked = (column: ErdColumn) => mode === "diff" && column.status !== "unchanged" && (table.status === "modified" || table.status === "unchanged")
  return (
    <button
      type="button"
      className="erd-table"
      data-canvas-node=""
      data-node-id={table.id}
      data-erd-table={table.id}
      data-status={mode === "diff" ? table.status : "neutral"}
      data-selected={selected ? "" : undefined}
      data-dimmed={dimmed ? "" : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: cardHeight(rows) }}
      onClick={onSelect}
      onFocus={onFocus}
      aria-pressed={selected}
    >
      <span className="erd-table-head">
        {mode === "diff" && <span className="erd-dot" data-tone={table.status} aria-hidden="true" />}
        <span className="erd-table-name">{table.name}</span>
        {mode === "diff" && <span className="lt-visually-hidden">{STATUS_LABEL[table.status]}</span>}
      </span>
      {rows.columns.map((column) => (
        <span key={column.name} className="erd-col" data-status={marked(column) ? column.status : undefined}>
          <span className="erd-col-mark" aria-hidden="true">
            {marked(column) ? MARK[column.status] : ""}
          </span>
          <span className="erd-col-key">{keyTag(column)}</span>
          <span className="erd-col-name">{column.name}</span>
          <span className="erd-col-type">{columnType(column, mode)}</span>
          {marked(column) && <span className="lt-visually-hidden">{STATUS_LABEL[column.status]}</span>}
        </span>
      ))}
      {rows.folded > 0 && (
        <span className="erd-folded">
          {countOf(rows.folded, "unchanged column")}
        </span>
      )}
      {rows.footer.length > 0 && (
        <span className="erd-foot">
          {rows.footer.map((item) => (
            <span key={`${item.status}-${item.noun}`} data-status={item.status}>
              {MARK[item.status]}
              {item.noun === "index" ? countOf(item.count, "index", "indexes") : countOf(item.count, "trigger")}
            </span>
          ))}
        </span>
      )}
    </button>
  )
}

function MigrationLinks({
  migrations,
  onPick,
}: {
  migrations: SchemaMigrationStep[]
  onPick?: (id: string) => void
}) {
  if (migrations.length === 0) return null
  return (
    <section className="am-inspector-section">
      <h4>Changed by</h4>
      <ul className="erd-inspector-migrations">
        {migrations.map((migration) => (
          <li key={migration.id}>
            {onPick ? (
              <button type="button" className="lt-link-button" onClick={() => onPick(migration.id)}>
                <span className="lt-mono">{migration.order}</span> {migration.title}
              </button>
            ) : (
              <span>
                <span className="lt-mono">{migration.order}</span> {migration.title}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A row's short facts, side by side; the parts left false or undefined do not apply. */
function Details({ parts }: { parts: (string | false | undefined)[] }) {
  return (
    <span className="erd-inspector-detail lt-parts">
      {parts
        .filter((part): part is string => Boolean(part))
        .map((part) => (
          <span key={part}>{part}</span>
        ))}
    </span>
  )
}

function TableInspector({ schema, table, mode, onPickMigration }: { schema: DatabaseSchemaDiff; table: ErdTable; mode: ErdMode; onPickMigration?: (id: string) => void }) {
  const review = useOptionalNav()
  const packet = useOptionalPacket()
  const columns = table.columns.filter((column) => VISIBLE[mode].has(column.status))
  const indexes = (table.indexes ?? []).filter((index) => VISIBLE[mode].has(index.status))
  const triggers = (table.triggers ?? []).filter((trigger) => VISIBLE[mode].has(trigger.status))
  const hunk = table.hunkId ? packet?.index.hunks.get(table.hunkId) : undefined
  return (
    <div className="am-inspector-body" data-inspector-kind="table">
      <p className="lt-eyebrow">{table.group ? `${table.group} table` : "Table"}</p>
      <h3 className="am-inspector-title erd-inspector-name">{table.name}</h3>
      <div className="lt-meta">
        <StatusMark status={table.status} />
        <span>
          {countOf(columns.length, "column")}
        </span>
      </div>
      <p className="erd-inspector-summary">{table.summary}</p>
      {mode !== "after" && table.beforeSummary && (
        <section className="am-inspector-section">
          <h4>Before</h4>
          <p>{table.beforeSummary}</p>
        </section>
      )}
      {mode !== "before" && table.afterSummary && (
        <section className="am-inspector-section">
          <h4>After</h4>
          <p>{table.afterSummary}</p>
        </section>
      )}
      <section className="am-inspector-section">
        <h4>Columns</h4>
        <ul className="erd-inspector-list">
          {columns.map((column) => (
            <li key={column.name} data-status={column.status}>
              <span className="erd-inspector-row">
                <span className="erd-col-mark" aria-hidden="true">
                  {MARK[column.status]}
                </span>
                <span className="erd-inspector-code">{column.name}</span>
                <span className="erd-inspector-type">{columnType(column, mode)}</span>
              </span>
              <Details
                parts={[
                  column.status !== "unchanged" && STATUS_LABEL[column.status],
                  keyTag(column) === "PK" && "Primary key",
                  column.references && `References ${column.references}`,
                  column.nullable === false && "Not null",
                  column.nullable === true && "Nullable",
                  column.defaultValue !== undefined && `Default ${column.defaultValue}`,
                ]}
              />
              {column.note && <span className="erd-inspector-note">{column.note}</span>}
            </li>
          ))}
        </ul>
      </section>
      {indexes.length > 0 && (
        <section className="am-inspector-section">
          <h4>Indexes</h4>
          <ul className="erd-inspector-list">
            {indexes.map((index) => (
              <li key={index.name} data-status={index.status}>
                <span className="erd-inspector-row">
                  <span className="erd-col-mark" aria-hidden="true">
                    {MARK[index.status]}
                  </span>
                  <span className="erd-inspector-code">{index.name}</span>
                </span>
                <Details parts={[index.status !== "unchanged" && STATUS_LABEL[index.status], index.unique && "Unique", `(${index.columns.join(", ")})`]} />
                {index.note && <span className="erd-inspector-note">{index.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {triggers.length > 0 && (
        <section className="am-inspector-section">
          <h4>Triggers</h4>
          <ul className="erd-inspector-list">
            {triggers.map((trigger) => (
              <li key={trigger.name} data-status={trigger.status}>
                <span className="erd-inspector-row">
                  <span className="erd-col-mark" aria-hidden="true">
                    {MARK[trigger.status]}
                  </span>
                  <span className="erd-inspector-code">{trigger.name}</span>
                </span>
                <Details parts={[trigger.status !== "unchanged" && STATUS_LABEL[trigger.status], trigger.timing]} />
                <span className="erd-inspector-note">{trigger.summary}</span>
                {(trigger.anchors?.length ?? 0) > 0 && review && (
                  <button type="button" className="lt-link-button" onClick={(event) => review.openEvidence({ kind: "anchors", title: trigger.name, anchors: trigger.anchors ?? [] }, event.currentTarget)}>
                    <FileCode2 aria-hidden="true" />
                    View in code
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <MigrationLinks migrations={migrationsTouching(schema, table.touchedByMigrations)} onPick={onPickMigration} />
      {review && (
        <div className="am-inspector-actions">
          {(hunk || (table.anchors?.length ?? 0) > 0) && (
            <button
              type="button"
              className="lt-button"
              data-erd-cite=""
              onClick={(event) => review.openEvidence(hunk ? { kind: "hunk", id: hunk.id } : { kind: "anchors", title: table.name, anchors: table.anchors ?? [] }, event.currentTarget)}
            >
              <FileCode2 aria-hidden="true" />
              View in code
            </button>
          )}
          <FeedbackNotePin
            target={{
              targetKey: `schema-table:${table.id}`,
              kind: "schema-table",
              label: `Table ${table.name}`,
              itemId: table.id,
              anchor: hunk?.anchor ?? table.anchors?.[0],
              routePath: `architecture/database/${table.id}`,
            }}
          />
        </div>
      )}
    </div>
  )
}

function RelationInspector({ schema, relation, mode, onPickMigration }: { schema: DatabaseSchemaDiff; relation: ErdRelation; mode: ErdMode; onPickMigration?: (id: string) => void }) {
  const name = (id: string) => schema.tables.find((table) => table.id === id)?.name ?? id
  const refLabel = (tableId: string, column: string) => (column.includes(",") ? `${name(tableId)}.(${column})` : `${name(tableId)}.${column}`)
  const changed = ruleChanged(relation)
  const rule = mode === "before" ? relation.onDeleteBefore : mode === "after" ? relation.onDeleteAfter : changed ? undefined : (relation.onDeleteAfter ?? relation.onDeleteBefore)
  return (
    <div className="am-inspector-body" data-inspector-kind="relation">
      <p className="lt-eyebrow">Foreign key</p>
      <h3 className="am-inspector-title erd-inspector-name">{relation.constraintName ?? relation.label ?? refLabel(relation.fromTable, relation.fromColumn)}</h3>
      <p className="am-inspector-route erd-inspector-code">
        {refLabel(relation.fromTable, relation.fromColumn)} <ArrowRight aria-hidden="true" /> {refLabel(relation.toTable, relation.toColumn)}
      </p>
      <div className="lt-meta">
        <StatusMark status={relation.status} />
        <span className="lt-mono">{relation.cardinality}</span>
      </div>
      {relation.label && relation.constraintName && <p className="erd-inspector-summary">{relation.label}</p>}
      {(rule || (mode === "diff" && changed)) && (
        <section className="am-inspector-section">
          <h4>On delete</h4>
          {mode === "diff" && changed ? (
            <p className="erd-rule-change" data-rule-changed="">
              <span className="erd-inspector-code">{relation.onDeleteBefore}</span> <ArrowRight aria-hidden="true" /> <span className="erd-inspector-code">{relation.onDeleteAfter}</span>
            </p>
          ) : (
            <p className="erd-inspector-code">{rule}</p>
          )}
        </section>
      )}
      {relation.note && (
        <section className="am-inspector-section">
          <h4>Note</h4>
          <p>{relation.note}</p>
        </section>
      )}
      <MigrationLinks migrations={migrationsTouching(schema, relation.touchedByMigrations ?? [])} onPick={onPickMigration} />
      <div className="am-inspector-actions">
        <FeedbackNotePin
          target={{
            targetKey: `schema-relation:${relation.id}`,
            kind: "schema-relation",
            label: `Relation ${relation.constraintName ?? relation.label ?? refLabel(relation.fromTable, relation.fromColumn)}`,
            itemId: relation.id,
            routePath: `architecture/database/${relation.id}`,
          }}
        />
      </div>
    </div>
  )
}

/**
 * An entity-relationship diagram of the tables a PR touches, before and
 * after, with each foreign key's cardinality and ON DELETE rule on its edge.
 */
export function ErdDiagram({ schema, selectedId, onSelect, activeMigrationId, onActiveMigrationChange, defaultMode = "diff", maxHeight = 820 }: ErdDiagramProps) {
  const [mode, setMode] = useState<ErdMode>(defaultMode)
  const [ownSelection, setOwnSelection] = useState<string | undefined>()
  const [hovered, setHovered] = useState<string | undefined>()
  const selected = onSelect ? selectedId : ownSelection
  const select = (id: string | undefined) => (onSelect ? onSelect(id) : setOwnSelection(id))
  const fontsReady = useFontsReady()
  const canvas = useRef<PanZoomCanvasHandle>(null)
  const [fitWidth, setFitWidth] = useState(Infinity)

  const layout = useMemo(() => layoutSchema(schema, measureLabel, fitWidth), [schema, fontsReady, fitWidth])
  const routes = useMemo(() => routeRelations(schema, layout, mode, measureLabel), [schema, layout, mode])
  const tables = schema.tables.filter((table) => VISIBLE[mode].has(table.status))
  const relations = new Map(schema.relations.map((relation) => [relation.id, relation]))
  const selectedTable = schema.tables.find((table) => table.id === selected && VISIBLE[mode].has(table.status))
  const selectedRelation = routes.some((route) => route.id === selected) ? relations.get(selected!) : undefined
  const migration = schema.migrations.find((item) => item.id === activeMigrationId)
  const emphasis = useMemo(() => emphasisOf(schema, migration?.id, selected), [schema, migration, selected])

  // Tables keep their place in every view; the camera frames the ones this view shows.
  const boxes = tables.flatMap((table) => layout.boxes.get(table.id) ?? [])
  const bounds = boundsOf([...boxes, ...routes.map((route) => route.extent)], 8)

  useEffect(() => {
    const box = selected ? layout.boxes.get(selected) : undefined
    if (box) canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })
  }, [selected, layout])

  useEffect(() => {
    if (!migration) return
    const touched = [...(emphasis?.tables ?? [])].flatMap((id) => layout.boxes.get(id) ?? [])
    if (touched.length) canvas.current?.reveal(boundsOf(touched, 8))
  }, [migration, layout])

  const pickMigration = onActiveMigrationChange ? (id: string) => onActiveMigrationChange(id) : undefined

  return (
    <div className="erd" data-erd="" data-mode={mode}>
      <div className="erd-bar">
        <SegmentedControl value={mode} onValueChange={(value) => value && setMode(value as ErdMode)} aria-label="Schema view">
          <SegmentedControlIndicator />
          {MODES.map((item) => (
            <SegmentedControlItem key={item.value} value={item.value} data-erd-mode={item.value}>
              {item.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        {mode === "diff" && (
          <ul className="am-key" aria-label="Legend">
            {(["added", "modified", "unchanged"] as const).map((status) => (
              <li key={status}>
                <StatusMark status={status} />
              </li>
            ))}
            {schema.relations.some((relation) => relation.status === "removed") && (
              <li>
                <span className="am-key-dash" aria-hidden="true" />
                {STATUS_LABEL.removed}
              </li>
            )}
          </ul>
        )}
      </div>

      {migration && (
        <div className="erd-focus" data-erd-focus={migration.id}>
          <span className="erd-focus-text lt-parts">
            <span>
              Migration <span className="lt-mono">{migration.order}</span>
            </span>
            <span>{migration.title}</span>
          </span>
          {onActiveMigrationChange && (
            <button type="button" className="erd-chip" onClick={() => onActiveMigrationChange(undefined)} data-erd-show-all="">
              Show all tables
              <X aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="lt-canvas-stage">
        <PanZoomCanvas ref={canvas} label="Entity-relationship diagram" bounds={bounds} fitKey={mode} className="erd-canvas" autoHeight={{ min: 360, max: maxHeight }} onFitWidth={setFitWidth}>
          <svg className="lt-edges" width={bounds.right} height={bounds.bottom} aria-hidden="true">
            {routes.map((route) => {
              const relation = relations.get(route.id)!
              const tone = mode === "diff" ? (ruleChanged(relation) ? "modified" : relation.status) : "neutral"
              const dimmed = emphasis !== null && !emphasis.relations.has(route.id)
              const lit = selected === route.id || hovered === route.id
              return (
                <g key={route.id} className="erd-edge" data-tone={tone} data-dimmed={dimmed ? "" : undefined} data-lit={lit ? "" : undefined}>
                  <path d={route.path} className="lt-edge" data-dashed={relation.status === "removed" && mode === "diff" ? "" : undefined} data-route-ends={`${relation.fromTable} ${relation.toTable}`} />
                  <path d={route.glyphs} className="lt-edge erd-glyph" />
                </g>
              )
            })}
          </svg>
          {tables.map((table) => {
            const box = layout.boxes.get(table.id)!
            return (
              <TableCard
                key={table.id}
                table={table}
                mode={mode}
                linked={layout.linked.get(table.id) ?? new Set()}
                box={box}
                selected={selected === table.id}
                dimmed={emphasis !== null && !emphasis.tables.has(table.id)}
                onSelect={() => select(selected === table.id ? undefined : table.id)}
                onFocus={() => canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })}
              />
            )
          })}
          {routes.map((route) => {
            const relation = relations.get(route.id)!
            const { label } = route
            return (
              <button
                key={route.id}
                type="button"
                className="lt-edge-label erd-edge-label"
                data-edge-label=""
                data-erd-relation={route.id}
                data-tone={mode === "diff" ? relation.status : "neutral"}
                data-rule-changed={mode === "diff" && ruleChanged(relation) ? "" : undefined}
                data-selected={selected === route.id ? "" : undefined}
                data-dimmed={emphasis !== null && !emphasis.relations.has(route.id) ? "" : undefined}
                style={{ left: label.x, top: label.y, width: label.w, height: label.h }}
                onClick={() => select(selected === route.id ? undefined : route.id)}
                onPointerEnter={() => setHovered(route.id)}
                onPointerLeave={() => setHovered(undefined)}
                aria-pressed={selected === route.id}
                aria-label={`${relationLabel(relation, mode)}: ${relation.fromColumn} to ${relation.toColumn}`}
              >
                {label.text}
              </button>
            )
          })}
        </PanZoomCanvas>

        {(selectedTable || selectedRelation) && (
          <aside className="lt-canvas-inspector" aria-label="Inspector" data-inspector="">
            <button type="button" className="lt-button lt-canvas-inspector-close" data-variant="ghost" data-icon-only="" onClick={() => select(undefined)} aria-label="Close inspector">
              <X aria-hidden="true" />
            </button>
            {selectedTable && <TableInspector schema={schema} table={selectedTable} mode={mode} onPickMigration={pickMigration} />}
            {selectedRelation && <RelationInspector schema={schema} relation={selectedRelation} mode={mode} onPickMigration={pickMigration} />}
          </aside>
        )}
      </div>
    </div>
  )
}
