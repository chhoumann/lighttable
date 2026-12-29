import { useRef, useState, type ReactNode } from "react"
import { Cell, ChangeTag, claimsOf, listOf, Prose, Refs, SIGNS, type Change, type RefsProp } from "./atlas"
import { Highlighted } from "./code"
import { Figure, fail, useLt } from "./context"
import { Erd, type DrawnRelation } from "./Erd"
import { isIn, settle, spotOf, touchedBy, valueIn, type View } from "./erd.ts"

type Text = string | string[]

interface Column {
  name: string
  type: string
  /** Such as "primary key" or "unique". A foreign key goes in `relations`. */
  constraints?: Text
  /** True reads "nullable" and false "not null". Say neither when the schema does not. */
  nullable?: boolean
  default?: string
  note?: ReactNode
  refs?: RefsProp
  change?: Change
  /** What was different before the change. */
  before?: { type?: string; constraints?: Text; nullable?: boolean; default?: string }
}

interface Rule {
  name: string
  /** What it holds, in plain words. */
  rule: ReactNode
  refs?: RefsProp
  change?: Change
}

interface Table {
  name: string
  note?: ReactNode
  columns: Column[]
  /** Indexes, checks and whatever else only the migration knows. */
  rules?: Rule[]
  refs?: RefsProp
  change?: Change
}

interface Relation {
  /** Written as SQL does: "payments(order_id)". Several columns are one key. */
  from: string
  to: string
  /** How many rows meet how many. */
  cardinality?: string
  onDelete?: string
  /** Set to false for a link that only the code keeps. */
  enforced?: boolean
  refs?: RefsProp
  change?: Change
  before?: { cardinality?: string; onDelete?: string }
}

interface Migration {
  name: string
  title?: string
  /** "orders" for a table, or "orders(total, currency)" for some of its columns or rules. */
  touches: string[]
  refs?: RefsProp
  change?: Change
}

interface Enumeration {
  name: string
  values: (string | { value: string; change?: Change })[]
  refs?: RefsProp
  change?: Change
}

interface Payload {
  name: string
  /** The shape as text, or a sample value to print as JSON. */
  shape: unknown
  note?: ReactNode
  refs?: RefsProp
  change?: Change
}

const WORDS: Record<Change, string> = { added: "New table", modified: "Altered", removed: "Dropped" }
const VIEWS: Record<View, string> = { before: "Before", after: "After", combined: "Combined" }
const LEGEND: Record<Change, string> = { added: "New", modified: "Changed", removed: "Removed" }

const textOf = ({ constraints, nullable }: { constraints?: Text; nullable?: boolean }) => [...[constraints ?? []].flat(), ...(nullable === undefined ? [] : [nullable ? "nullable" : "not null"])].join(", ")

/** The tables a system keeps: how they relate, what each migration touched, and one table at a time, column by column. */
export function SchemaView({ title, tables: given, relations: links, migrations: steps, enums: sets, payloads: shapes }: { title?: string; tables: Table[]; relations?: Relation[]; migrations?: Migration[]; enums?: Enumeration[]; payloads?: Payload[] }) {
  const { bundle } = useLt()
  const claims = (where: string, refs: RefsProp | undefined) => claimsOf(bundle, "SchemaView", where, refs)
  const written = listOf("SchemaView", "tables", given, ["name", "columns"]).map((table, i) => ({
    ...table,
    columns: listOf("SchemaView", `tables[${i}].columns`, table.columns, ["name", "type"]).map((column) => ({ ...column, isKey: /\bprimary key\b/i.test(textOf(column)), claims: claims(`column "${table.name}.${column.name}"`, column.refs) })),
    rules: listOf("SchemaView", `tables[${i}].rules`, table.rules, ["name", "rule"]).map((rule) => ({ ...rule, claims: claims(`rule "${rule.name}"`, rule.refs) })),
    claims: claims(`table "${table.name}"`, table.refs),
  }))
  if (!written.length) fail("SchemaView", "needs tables: a list of { name, columns: [{ name, type }] }")
  if (new Set(written.map((table) => table.name)).size < written.length) fail("SchemaView", "two tables share a name")
  const spot = (where: string, text: string, withRules = false) => {
    const found = spotOf(String(text))
    const table = written.find((item) => item.name === found.table)
    if (!table) fail("SchemaView", `${where} names "${text}", and there is no table "${found.table}"`)
    for (const name of found.columns) if (![...table.columns, ...(withRules ? table.rules : [])].some((part) => part.name === name)) fail("SchemaView", `${where} names "${text}", and ${table.name} has no ${withRules ? "column or rule" : "column"} "${name}"`)
    return found
  }
  const joined = listOf("SchemaView", "relations", links, ["from", "to"]).map((relation, i) => {
    const [from, to] = [spot(`relations[${i}].from`, relation.from), spot(`relations[${i}].to`, relation.to)]
    if (!from.columns.length || !to.columns.length) fail("SchemaView", `relations[${i}] needs a column at both ends, such as from: "payments(order_id)", to: "orders(id)"`)
    for (const text of [relation.cardinality, relation.before?.cardinality]) if (text !== undefined && !/^[1N]:[1N]$/.test(text)) fail("SchemaView", `relations[${i}].cardinality must be N:1, 1:1, 1:N or N:N, not "${text}"`)
    return { ...relation, from, to, cardinality: relation.cardinality ?? "N:1", claims: claims(`relation "${relation.from}"`, relation.refs) }
  })
  const migrations = listOf("SchemaView", "migrations", steps, ["name", "touches"]).map((step, i) => ({ ...step, touches: [step.touches].flat().map((text) => spot(`migrations[${i}].touches`, text, true)), claims: claims(`migration "${step.name}"`, step.refs) }))
  const { tables, relations } = settle(written, joined)
  const enums = listOf("SchemaView", "enums", sets, ["name", "values"]).map((item) => {
    const values = item.values.map((value) => (typeof value === "string" ? { value } : value)) as { value: string; change?: Change }[]
    return { ...item, values, change: item.change ?? (values.some((value) => value.change) ? "modified" as const : undefined), claims: claims(`enum "${item.name}"`, item.refs) }
  })
  const payloads = listOf("SchemaView", "payloads", shapes, ["name", "shape"]).map((item) => ({ ...item, claims: claims(`payload "${item.name}"`, item.refs) }))

  const isChanged = [...tables, ...enums, ...payloads].some((item) => item.change)
  const [chosen, setView] = useState<View>("combined")
  const [step, setStep] = useState<number>()
  const [picked, setPicked] = useState<string>()
  const detail = useRef<HTMLElement>(null)
  const view = isChanged ? chosen : "after"
  const inView = <T extends { change?: Change }>(items: T[]) => items.filter((item) => isIn(view, item.change))
  const tag = (change: Change | undefined, label?: string) => view === "combined" && change && <ChangeTag change={change} label={label} />
  const shown = inView(tables)
  const lit = step === undefined ? undefined : touchedBy(migrations.map((item) => item.touches), step, tables)
  const table = shown.find((item) => item.name === picked) ?? shown.find((item) => lit?.has(item.name)) ?? shown.find((item) => item.change) ?? shown[0]
  const marks = view === "combined" ? (["added", "modified", "removed"] as const).filter((change) => [...tables, ...tables.flatMap((item) => [...item.columns, ...item.rules]), ...relations].some((part) => part.change === change)) : []

  return (
    <Figure
      kind="schema" title={title} wide="canvas"
      tools={isChanged && <span className="lt-segments" role="group" aria-label="Schema view">{(["before", "after", "combined"] as const).map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{VIEWS[item]}</button>)}</span>}
    >
      {migrations.length > 0 && <div className="lt-migrations" role="group" aria-label="Migrations">
        <div><button type="button" aria-pressed={step === undefined} onClick={() => setStep(undefined)}><strong>All migrations</strong></button></div>
        {migrations.map((item, i) => (
          <div key={item.name}>
            <button type="button" aria-pressed={step === i} onClick={() => {
              setStep(step === i ? undefined : i)
              // The columns below the drawing are of a table it touches.
              if (step !== i && !item.touches.some((touched) => touched.table === table?.name)) setPicked(item.touches.find((touched) => shown.some(({ name }) => name === touched.table))?.table)
            }}><code>{item.name}</code>{item.title && <strong>{item.title}</strong>}{item.change && <ChangeTag change={item.change} />}</button>
            <Refs claims={item.claims} />
          </div>
        ))}
      </div>}
      {(tables.length > 1 || relations.length > 0 || migrations.length > 0) && <>
        <Erd
          name={title ?? "Schema"} tables={tables} relations={relations} view={view} named={migrations.flatMap((item) => item.touches)} lit={lit} picked={table?.name ?? ""}
          onPick={(name) => {
            setPicked(name)
            // Its columns are under the drawing. Enough of them comes into view to see that they are there.
            const by = detail.current!.getBoundingClientRect().top + 240 - innerHeight
            if (by > 0) scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
          }}
        />
        {marks.length > 0 && <ul className="lt-legend">
          {marks.map((change) => <li key={change} data-change={change}><b aria-hidden="true">{SIGNS[change]}</b>{LEGEND[change]}</li>)}
        </ul>}
      </>}
      {table && <section ref={detail} className="lt-table-detail" data-detail={table.name} aria-label={table.name}>
        <header><h4><code>{table.name}</code></h4>{tag(table.change, table.change && WORDS[table.change])}<small>{inView(table.columns).length} column{inView(table.columns).length === 1 ? "" : "s"}</small></header>
        {(table.note || table.claims.length > 0) && <div className="lt-table-note">{table.note && <p><Prose>{table.note}</Prose></p>}<Refs claims={table.claims} /></div>}
        <table className="lt-grid-table lt-columns" role="table">
          <thead><tr role="row">{["Column", "Type", "Constraints", "Default", "Meaning"].map((name) => <th key={name} role="columnheader" scope="col">{name}</th>)}</tr></thead>
          <tbody role="rowgroup">{inView(table.columns).map((column) => {
            const keys = relations.filter((relation) => isIn(view, relation.change) && relation.from.table === table.name && relation.from.columns.at(-1) === column.name)
            const constraints = valueIn(view, textOf(column), column.before && textOf({ ...column, ...column.before }))
            const fallback = valueIn(view, column.default ?? "", column.before && "default" in column.before ? column.before.default ?? "" : undefined)
            return (
              <tr key={column.name} role="row" data-change={column.change}>
                <th role="rowheader" scope="row"><code>{column.name}</code> {tag(column.change)}</th>
                <Cell label="Type"><Moved {...valueIn(view, column.type, column.before?.type)} code /></Cell>
                <Cell label="Constraints">{(constraints.value || constraints.from || keys.length > 0) && <>{(constraints.value || constraints.from) && <Moved {...constraints} />}{keys.map((relation, i) => <Key key={i} relation={relation} view={view} isFirst={!i && !constraints.value && !constraints.from} />)}</>}</Cell>
                <Cell label="Default">{(fallback.value || fallback.from) && <Moved {...fallback} code />}</Cell>
                <Cell label="Meaning">{(column.note || column.claims.length > 0) && <>{column.note && <Prose>{column.note}</Prose>}<Refs claims={column.claims} /></>}</Cell>
              </tr>
            )
          })}</tbody>
        </table>
        {inView(table.rules).length > 0 && <><h5>Indexes and rules</h5><ul className="lt-rules">{inView(table.rules).map((rule) => <li key={rule.name}><div><code>{rule.name}</code> {tag(rule.change)}</div><div><Prose>{rule.rule}</Prose><Refs claims={rule.claims} /></div></li>)}</ul></>}
      </section>}
      {inView(enums).length > 0 && <section className="lt-schema-part"><h4>Enums</h4><ul className="lt-rules">{inView(enums).map((item) => (
        <li key={item.name}><div><code>{item.name}</code> {tag(item.change)}</div><div><ul className="lt-values">{inView(item.values).map(({ value, change }) => <li key={value}><code>{value}</code>{tag(change)}</li>)}</ul><Refs claims={item.claims} /></div></li>
      ))}</ul></section>}
      {inView(payloads).length > 0 && <section className="lt-schema-part"><h4>JSON payloads</h4><div className="lt-payloads">{inView(payloads).map((item) => (
        <div key={item.name}><div className="lt-payload-name"><code>{item.name}</code> {tag(item.change)}</div>{item.note && <p><Prose>{item.note}</Prose></p>}<pre className="lt-pre" tabIndex={0}><Highlighted text={typeof item.shape === "string" ? item.shape.trim() : JSON.stringify(item.shape, null, 2)} language={typeof item.shape === "string" ? "typescript" : "json"} /></pre><Refs claims={item.claims} /></div>
      ))}</div></section>}
    </Figure>
  )
}

/** A value, and after it what it was. */
function Moved({ value, from, code = false }: { value: string; from?: string; code?: boolean }) {
  const say = (text: string) => (!text ? "none" : code ? <code>{text}</code> : text)
  return <>{say(value)}{from !== undefined && <small> (from {say(from)})</small>}</>
}

/** A foreign key, as one of the constraints of its column. */
function Key({ relation: { to, onDelete, enforced, before, claims }, view, isFirst }: { relation: DrawnRelation; view: View; isFirst: boolean }) {
  const rule = valueIn(view, onDelete ?? "", before?.onDelete)
  return (
    <>
      {!isFirst && ", "}{enforced === false ? "holds the key of" : "references"} {to.table}({to.columns.join(", ")}){enforced === false ? ", not enforced" : (rule.value || rule.from) && <>, on delete <Moved value={rule.value.toLowerCase()} from={rule.from?.toLowerCase()} /></>}
      <Refs claims={claims} />
    </>
  )
}
