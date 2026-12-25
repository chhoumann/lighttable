import { ChevronRight } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Cell, ChangeTag, claimsOf, listOf, Prose, Refs, type Change, type RefsProp } from "./atlas"
import { Highlighted } from "./code"
import { Figure, fail, useLt } from "./context"

interface Column {
  name: string
  type: string
  /** Such as "primary key", "unique" or "references orders(id)". */
  constraints?: string | string[]
  /** True reads "nullable" and false "not null". Say neither when the schema does not. */
  nullable?: boolean
  default?: string
  note?: ReactNode
  change?: Change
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

/** The tables a system keeps, column by column, with what a migration changed and the rules only it knows. */
export function SchemaView({ title, tables: given, enums: sets, payloads: shapes }: { title?: string; tables: Table[]; enums?: Enumeration[]; payloads?: Payload[] }) {
  const { bundle } = useLt()
  const claims = (where: string, refs: RefsProp | undefined) => claimsOf(bundle, "SchemaView", where, refs)
  const tables = listOf("SchemaView", "tables", given, ["name", "columns"]).map((table, i) => {
    const columns = listOf("SchemaView", `tables[${i}].columns`, table.columns, ["name", "type"])
    const rules = listOf("SchemaView", `tables[${i}].rules`, table.rules, ["name", "rule"]).map((rule) => ({ ...rule, claims: claims(`rule "${rule.name}"`, rule.refs) }))
    // A table with a changed part is an altered table, whether or not the document says so.
    const change = table.change ?? ([...columns, ...rules].some((part) => part.change) ? "modified" as const : undefined)
    return { ...table, columns, rules, change, claims: claims(`table "${table.name}"`, table.refs) }
  })
  if (!tables.length) fail("SchemaView", "needs tables: a list of { name, columns: [{ name, type }] }")
  const enums = listOf("SchemaView", "enums", sets, ["name", "values"]).map((item) => {
    const values = item.values.map((value) => (typeof value === "string" ? { value } : value)) as { value: string; change?: Change }[]
    return { ...item, values, change: item.change ?? (values.some((value) => value.change) ? "modified" as const : undefined), claims: claims(`enum "${item.name}"`, item.refs) }
  })
  const payloads = listOf("SchemaView", "payloads", shapes, ["name", "shape"]).map((item) => ({ ...item, claims: claims(`payload "${item.name}"`, item.refs) }))
  const everything = [...tables, ...enums, ...payloads]
  const mixed = everything.some((item) => item.change) && everything.some((item) => !item.change || (item.change === "modified" && "columns" in item))
  const [only, setOnly] = useState(false)
  const kept = <T extends { change?: Change }>(items: T[]) => (only ? items.filter((item) => item.change) : items)
  const [open, setOpen] = useState(() => {
    const worth = tables.filter((table) => table.change || tables.length <= 3).map((table) => table.name)
    // On a phone every column is a few lines, so one table shows how they look and the rest wait.
    return new Set(typeof matchMedia !== "undefined" && matchMedia("(max-width: 760px)").matches ? worth.slice(0, 1) : worth)
  })
  return (
    <Figure
      kind="schema" title={title} wide
      tools={mixed && <span className="lt-segments" role="group" aria-label="Schema filter">{[false, true].map((value) => <button key={String(value)} type="button" aria-pressed={only === value} onClick={() => setOnly(value)}>{value ? "Changed only" : "All"}</button>)}</span>}
    >
      <div className="lt-tables">{kept(tables).map((table) => {
        // A new table is new in every part. In an altered one, only some parts moved.
        const part = <T extends { change?: Change }>(items: T[]) => (table.change === "modified" ? kept(items) : items)
        const [columns, rules] = [part(table.columns), part(table.rules)]
        return (
          <details key={table.name} data-table={table.name} open={open.has(table.name)} onToggle={(event) => {
            const next = new Set(open)
            if (event.currentTarget.open) next.add(table.name)
            else next.delete(table.name)
            if (next.size !== open.size) setOpen(next)
          }}>
            <summary><ChevronRight aria-hidden="true" /><code>{table.name}</code>{table.change ? <ChangeTag change={table.change} label={WORDS[table.change]} /> : <span className="lt-tag">Unchanged</span>}<small>{columns.length < table.columns.length && `${columns.length} of `}{table.columns.length} column{table.columns.length === 1 ? "" : "s"}</small></summary>
            <div className="lt-table-body">
              {(table.note || table.claims.length > 0) && <div className="lt-table-note">{table.note && <p><Prose>{table.note}</Prose></p>}<Refs claims={table.claims} /></div>}
              {columns.length > 0 && <table className="lt-grid-table lt-columns" role="table">
                <thead><tr role="row">{["Column", "Type", "Constraints", "Default", "Meaning"].map((name) => <th key={name} role="columnheader" scope="col">{name}</th>)}</tr></thead>
                <tbody role="rowgroup">{columns.map((column) => (
                  <tr key={column.name} role="row" data-change={column.change}>
                    <th role="rowheader" scope="row"><code>{column.name}</code> {column.change && <ChangeTag change={column.change} />}</th>
                    <Cell label="Type"><code>{column.type}</code></Cell>
                    <Cell label="Constraints">{[...[column.constraints ?? []].flat(), ...(column.nullable === undefined ? [] : [column.nullable ? "nullable" : "not null"])].join(", ")}</Cell>
                    <Cell label="Default">{column.default !== undefined && <code>{column.default}</code>}</Cell>
                    <Cell label="Meaning">{column.note && <Prose>{column.note}</Prose>}</Cell>
                  </tr>
                ))}</tbody>
              </table>}
              {rules.length > 0 && <><h5>Indexes and rules</h5><ul className="lt-rules">{rules.map((rule) => <li key={rule.name}><div><code>{rule.name}</code> {rule.change && <ChangeTag change={rule.change} />}</div><div><Prose>{rule.rule}</Prose><Refs claims={rule.claims} /></div></li>)}</ul></>}
            </div>
          </details>
        )
      })}</div>
      {kept(enums).length > 0 && <section className="lt-schema-part"><h4>Enums</h4><ul className="lt-rules">{kept(enums).map((item) => (
        <li key={item.name}><div><code>{item.name}</code> {item.change && <ChangeTag change={item.change} />}</div><div><ul className="lt-values">{item.values.map(({ value, change }) => <li key={value}><code>{value}</code>{change && <ChangeTag change={change} />}</li>)}</ul><Refs claims={item.claims} /></div></li>
      ))}</ul></section>}
      {kept(payloads).length > 0 && <section className="lt-schema-part"><h4>JSON payloads</h4><div className="lt-payloads">{kept(payloads).map((item) => (
        <div key={item.name}><div className="lt-payload-name"><code>{item.name}</code> {item.change && <ChangeTag change={item.change} />}</div>{item.note && <p><Prose>{item.note}</Prose></p>}<pre className="lt-pre" tabIndex={0}><Highlighted text={typeof item.shape === "string" ? item.shape.trim() : JSON.stringify(item.shape, null, 2)} language={typeof item.shape === "string" ? "typescript" : "json"} /></pre><Refs claims={item.claims} /></div>
      ))}</div></section>}
    </Figure>
  )
}
