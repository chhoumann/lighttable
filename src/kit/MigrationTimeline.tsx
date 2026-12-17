import { ArrowLeft, ArrowRight, FileCode2 } from "lucide-react"
import type { DatabaseSchemaDiff, DataSpecimenItem, Json, MigrationOperationKind, RiskRating, RollbackDoor, SchemaMigrationStep, ToneName } from "../types/review"
import { DataSpecimen } from "./DataSpecimen"
import { FeedbackNotePin } from "./FeedbackNotePin"
import { useOptionalPacket, useOptionalNav } from "./ReviewContext"
import { Tone } from "./Typography"
import "./MigrationTimeline.css"

const OPERATION_LABEL: Record<MigrationOperationKind, string> = {
  "create-table": "Create table",
  "alter-table": "Alter table",
  "add-column": "Add column",
  "drop-column": "Drop column",
  "add-index": "Add index",
  "alter-fk": "Alter foreign key",
  "create-trigger": "Create trigger",
  "backfill-data": "Backfill",
  other: "Other",
}

const RISK: Record<RiskRating, { tone: ToneName; label: string }> = {
  low: { tone: "good", label: "Low risk" },
  medium: { tone: "warn", label: "Medium risk" },
  high: { tone: "bad", label: "High risk" },
}

const DOOR: Record<RollbackDoor, { tone: ToneName; label: string }> = {
  "two-way": { tone: "good", label: "Two-way" },
  partial: { tone: "warn", label: "Partial" },
  "one-way": { tone: "bad", label: "One-way" },
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

export interface MigrationTimelineProps {
  schema: DatabaseSchemaDiff
  /** The selected migration; none shows every migration at a glance. */
  activeId?: string
  onActiveChange: (id: string | undefined) => void
  /** Names of the tables a migration touches become links when given. */
  onSelectTable?: (tableId: string) => void
}

/** One real row before and after the migration rewrote it, in the data example view. */
function backfillSpecimen(migration: SchemaMigrationStep): DataSpecimenItem | null {
  const { beforeRow, afterRow } = migration.backfill ?? {}
  const scenario = (view: DataSpecimenItem["scenarios"][number]["view"]) => ({ id: `${migration.id}-backfill`, title: "Backfill", scenarios: [{ id: "row", label: "One row", view }] })
  if (beforeRow && afterRow) return scenario({ kind: "compare", before: beforeRow as Json, after: afterRow as Json, beforeLabel: "Before", afterLabel: "After" })
  if (beforeRow || afterRow) return scenario({ kind: "json", value: (beforeRow ?? afterRow) as Json, label: beforeRow ? "Before" : "After" })
  return null
}

function MigrationDetail({
  schema,
  migration,
  total,
  onSelectTable,
}: {
  schema: DatabaseSchemaDiff
  migration: SchemaMigrationStep
  total: number
  onSelectTable?: (tableId: string) => void
}) {
  const review = useOptionalNav()
  const packet = useOptionalPacket()
  const hunk = migration.hunkId ? packet?.index.hunks.get(migration.hunkId) : undefined
  const anchors = migration.anchors ?? []
  const specimen = backfillSpecimen(migration)
  const tableName = (id: string) => schema.tables.find((table) => table.id === id)?.name ?? id
  return (
    <article className="mt-detail" data-migration-detail={migration.id}>
      <header className="mt-detail-head">
        <div className="mt-detail-title">
          <p className="lt-eyebrow">
            Migration {migration.order} of {total}
          </p>
          <h3>{migration.title}</h3>
        </div>
        <div className="mt-detail-actions">
          <FeedbackNotePin
            target={{
              targetKey: `schema-migration:${migration.id}`,
              kind: "schema-migration",
              label: `Migration ${migration.order}: ${migration.title}`,
              file: migration.path,
              itemId: migration.id,
              anchor: hunk?.anchor ?? migration.anchors?.[0],
              routePath: `architecture/database/${migration.id}`,
            }}
          />
          {review && (hunk || anchors.length > 0) && (
            <button
              type="button"
              className="lt-button"
              data-variant="solid"
              data-migration-inspect=""
              onClick={(event) => review.openEvidence(hunk ? { kind: "hunk", id: hunk.id } : { kind: "anchors", title: migration.title, anchors }, event.currentTarget)}
            >
              <FileCode2 aria-hidden="true" />
              Inspect {fileName(migration.path)}
            </button>
          )}
        </div>
      </header>
      <p className="mt-summary">{migration.summary}</p>

      <dl className="mt-facts">
        <div>
          <dt>File</dt>
          <dd className="mt-path">{migration.path}</dd>
        </div>
        <div>
          <dt>Lock</dt>
          <dd>
            <span className="mt-lock">{migration.lockLevel}</span>
            <Tone tone={RISK[migration.lockRisk].tone}>{RISK[migration.lockRisk].label}</Tone>
          </dd>
        </div>
        <div>
          <dt>Rollback</dt>
          <dd>
            <Tone tone={DOOR[migration.rollback.door].tone}>{DOOR[migration.rollback.door].label}</Tone>
            <span className="mt-note">{migration.rollback.note}</span>
          </dd>
        </div>
        {migration.touchedTables.length > 0 && (
          <div>
            <dt>Tables</dt>
            <dd className="mt-tables">
              {migration.touchedTables.map((id) =>
                onSelectTable ? (
                  <button key={id} type="button" className="lt-link-button mt-table" onClick={() => onSelectTable(id)}>
                    {tableName(id)}
                  </button>
                ) : (
                  <span key={id} className="mt-table">
                    {tableName(id)}
                  </span>
                ),
              )}
            </dd>
          </div>
        )}
      </dl>

      {migration.operations.length > 0 && (
        <section className="mt-section">
          <h4>Operations</h4>
          <ol className="mt-ops">
            {migration.operations.map((operation, i) => (
              <li key={i} data-operation={operation.kind}>
                <span className="mt-op-kind">{OPERATION_LABEL[operation.kind]}</span>
                <span className="mt-op-target">{operation.target}</span>
                <span className="mt-op-detail">{operation.detail}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {migration.backfill && (
        <section className="mt-section" data-migration-backfill="">
          <h4>Backfill</h4>
          <p className="mt-backfill-summary">{migration.backfill.summary}</p>
          {specimen && <DataSpecimen specimen={specimen} showHeader={false} />}
        </section>
      )}
    </article>
  )
}

/** Every migration in run order, one row each, when none is selected. */
function MigrationIndex({ migrations, onPick }: { migrations: SchemaMigrationStep[]; onPick: (id: string) => void }) {
  return (
    <ol className="mt-index" data-migration-index="">
      {migrations.map((migration) => (
        <li key={migration.id}>
          <button type="button" className="mt-index-row" onClick={() => onPick(migration.id)}>
            <span className="mt-index-order">{migration.order}</span>
            <span className="mt-index-main">
              <span className="mt-index-title">{migration.title}</span>
              <span className="mt-index-path">{migration.path}</span>
            </span>
            <span className="mt-index-facts">
              <Tone tone={RISK[migration.lockRisk].tone}>{RISK[migration.lockRisk].label}</Tone>
              <Tone tone={DOOR[migration.rollback.door].tone}>{DOOR[migration.rollback.door].label}</Tone>
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}

/** The PR's migrations in the order they run: pick one to see what it does, how it locks, and how it rolls back. */
export function MigrationTimeline({ schema, activeId, onActiveChange, onSelectTable }: MigrationTimelineProps) {
  const migrations = [...schema.migrations].sort((a, b) => a.order - b.order)
  const index = migrations.findIndex((migration) => migration.id === activeId)
  const active = migrations[index]
  const go = (next: number) => onActiveChange(next < 0 ? undefined : migrations[Math.min(next, migrations.length - 1)]?.id)

  return (
    <section className="mt" aria-label="Migrations" data-migration-timeline="">
      <div className="mt-bar">
        <ol className="mt-steps">
          <li>
            <button type="button" className="mt-step mt-step-all" aria-current={active ? undefined : "step"} onClick={() => onActiveChange(undefined)} data-migration-step="all">
              All migrations
            </button>
          </li>
          {migrations.map((migration) => (
            <li key={migration.id}>
              <button
                type="button"
                className="mt-step"
                aria-current={migration.id === active?.id ? "step" : undefined}
                onClick={() => onActiveChange(migration.id)}
                data-migration-step={migration.id}
                title={migration.title}
              >
                <span className="mt-step-order">{migration.order}</span>
                <span className="mt-step-title">{migration.title}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-arrows">
          <button type="button" className="lt-button" data-icon-only="" onClick={() => go(index - 1)} disabled={!active} aria-label="Previous migration">
            <ArrowLeft aria-hidden="true" />
          </button>
          <button type="button" className="lt-button" data-icon-only="" onClick={() => go(index + 1)} disabled={index === migrations.length - 1} aria-label="Next migration">
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </div>
      {active ? (
        <MigrationDetail schema={schema} migration={active} total={migrations.length} onSelectTable={onSelectTable} />
      ) : (
        <MigrationIndex migrations={migrations} onPick={onActiveChange} />
      )}
    </section>
  )
}
