import { useEffect, useRef, useState } from "react"
import type { ChangeStatus, DatabaseSchemaDiff as SchemaDiff } from "../types/review"
import { ErdDiagram } from "./ErdDiagram"
import { MigrationTimeline } from "./MigrationTimeline"
import { ProjectionSource } from "./ProjectionEvidence"
import { Section } from "./Typography"
import "./DatabaseSchemaDiff.css"

/** How many items were added, modified and removed, in the diagram's +, ~ and − marks. */
function Changes({ items }: { items: { status: ChangeStatus }[] }) {
  const marks = (["added", "modified", "removed"] as const)
    .map((status) => [status, items.filter((item) => item.status === status).length] as const)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${{ added: "+", modified: "~", removed: "−" }[status]}${count}`)
  return marks.length ? <span className="dsd-fact-detail"> {marks.join(" ")}</span> : null
}

export interface DatabaseSchemaDiffProps {
  schema: SchemaDiff
  /** A table, relation or migration id, e.g. from the route. Pass it with onFocusChange to control it. */
  focusId?: string
  onFocusChange?: (id: string | undefined) => void
  /** Cap the ERD canvas auto-height (defaults to 820, useful when embedded in a lab). */
  maxHeight?: number
}

/**
 * The database side of a PR: the diagram before and after, and the
 * migrations between them. Picking a migration narrows the diagram to the
 * tables and foreign keys it touches. Works full width on the Architecture
 * page or inside a lab.
 */
export function DatabaseSchemaDiff({ schema, focusId, onFocusChange, maxHeight }: DatabaseSchemaDiffProps) {
  const [ownFocus, setOwnFocus] = useState<string>()
  const focus = onFocusChange ? focusId : ownFocus
  const setFocus = (id: string | undefined) => (onFocusChange ? onFocusChange(id) : setOwnFocus(id))
  const isMigration = (id: string | undefined) => schema.migrations.some((migration) => migration.id === id)
  // The migration stays picked while the reader inspects tables, so it lives here rather than in the focus.
  const [activeMigration, setActiveMigration] = useState(() => (isMigration(focus) ? focus : undefined))
  const diagram = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isMigration(focus)) setActiveMigration(focus)
  }, [focus, schema])

  const pickMigration = (id: string | undefined) => {
    setActiveMigration(id)
    if (id) setFocus(id)
    else if (isMigration(focus)) setFocus(undefined)
  }

  const tables = schema.tables
  const triggers = tables.flatMap((table) => table.triggers ?? [])

  return (
    <div className="dsd" data-database-schema="">
      <header className="dsd-head">
        <p className="dsd-summary">{schema.summary}</p>
        <ProjectionSource id={schema.sourceProjection} />
        <dl className="lt-facts dsd-facts">
          <div>
            <dt>Engine</dt>
            <dd>{schema.engine}</dd>
          </div>
          <div>
            <dt>Tables</dt>
            <dd>
              {tables.length}
              <Changes items={tables} />
            </dd>
          </div>
          <div>
            <dt>Foreign keys</dt>
            <dd>{schema.relations.length}</dd>
          </div>
          <div>
            <dt>Migrations</dt>
            <dd>{schema.migrations.length}</dd>
          </div>
          {triggers.length > 0 && (
            <div>
              <dt>Triggers</dt>
              <dd>
                {triggers.length}
                <Changes items={triggers} />
              </dd>
            </div>
          )}
        </dl>
      </header>

      <div ref={diagram} className="dsd-diagram">
        <ErdDiagram
          schema={schema}
          selectedId={isMigration(focus) ? undefined : focus}
          onSelect={setFocus}
          activeMigrationId={activeMigration}
          onActiveMigrationChange={pickMigration}
          maxHeight={maxHeight}
        />
      </div>

      {schema.migrations.length > 0 && (
        <Section title="Migrations">
          <MigrationTimeline
            schema={schema}
            activeId={activeMigration}
            onActiveChange={pickMigration}
            onSelectTable={(id) => {
              setFocus(id)
              diagram.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
            }}
          />
        </Section>
      )}
    </div>
  )
}
