// A Projections custom extractor for acme/ledger: replays db/migrations/*.sql
// in file order and prints the resulting schema as a database/v0 extraction.
// It reads only the statements those migrations use: CREATE TABLE, CREATE
// INDEX and ALTER TABLE (ADD/DROP COLUMN, ADD/DROP CONSTRAINT, ALTER COLUMN
// SET DEFAULT/SET NOT NULL). Anything else, such as a data backfill, changes
// no schema and is skipped.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { request, result } from "@githubnext/projections-sdk/extractor"

const MIGRATIONS = "db/migrations"
const tables = new Map()

/** Splits `text` on commas outside parentheses, keeping each part's offset. */
function splitTop(text, offset) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i]
    if (ch === "(") depth++
    else if (ch === ")") depth--
    else if ((ch === "," && depth === 0) || i === text.length) {
      const raw = text.slice(start, i)
      const lead = raw.length - raw.trimStart().length
      if (raw.trim()) parts.push({ text: raw.trim().replace(/\s+/g, " "), at: offset + start + lead })
      start = i + 1
    }
  }
  return parts
}

const columnsOf = (list) => list.split(",").map((name) => name.trim().split(/\s+/)[0])

function column(table, name, def, evidence) {
  const references = /REFERENCES (\w+) \((\w+)\)(?: ON DELETE (SET NULL|RESTRICT|CASCADE|NO ACTION))?/i.exec(def)
  const fallback = /DEFAULT ('[^']*'|\S+)/i.exec(def)
  table.columns.set(name, {
    type: def.split(" ")[0].toUpperCase(),
    nullable: !/NOT NULL|PRIMARY KEY/i.test(def),
    primaryKey: /PRIMARY KEY/i.test(def),
    default: fallback ? fallback[1] : null,
    evidence,
  })
  if (/PRIMARY KEY/i.test(def)) table.constraints.set(`${table.name}_pkey`, { type: "primary-key", columns: [name], evidence })
  if (/\bUNIQUE\b/i.test(def)) table.constraints.set(`${table.name}_${name}_key`, { type: "unique", columns: [name], evidence })
  if (references) {
    table.constraints.set(`${table.name}_${name}_fkey`, { type: "foreign-key", columns: [name], target: `table:${references[1]}`, references: [references[2]], onDelete: (references[3] ?? "NO ACTION").toUpperCase(), evidence })
  }
}

function constraint(table, text, evidence) {
  const named = /^CONSTRAINT (\w+) (.*)$/i.exec(text)
  const body = named ? named[2] : text
  const pk = /^PRIMARY KEY \(([^)]*)\)/i.exec(body)
  const unique = /^UNIQUE \(([^)]*)\)/i.exec(body)
  const check = /^CHECK \((.*)\)$/i.exec(body)
  const fk = /^FOREIGN KEY \(([^)]*)\) REFERENCES (\w+) \(([^)]*)\)(?: ON DELETE (SET NULL|RESTRICT|CASCADE|NO ACTION))?/i.exec(body)
  if (pk) table.constraints.set(named?.[1] ?? `${table.name}_pkey`, { type: "primary-key", columns: columnsOf(pk[1]), evidence })
  else if (unique) table.constraints.set(named?.[1] ?? `${table.name}_${columnsOf(unique[1]).join("_")}_key`, { type: "unique", columns: columnsOf(unique[1]), evidence })
  else if (check) table.constraints.set(named[1], { type: "check", expression: check[1].replace(/\s+/g, " ").trim(), columns: [], evidence })
  else if (fk) table.constraints.set(named?.[1] ?? `${table.name}_${columnsOf(fk[1]).join("_")}_fkey`, { type: "foreign-key", columns: columnsOf(fk[1]), target: `table:${fk[2]}`, references: columnsOf(fk[3]), onDelete: (fk[4] ?? "NO ACTION").toUpperCase(), evidence })
  else throw new Error(`Unread constraint in ${table.name}: ${text}`)
}

for (const file of readdirSync(join(request.root, MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort()) {
  const source = `${MIGRATIONS}/${file}`
  const raw = readFileSync(join(request.root, source), "utf8")
  // Comments become spaces, so every offset still points into the file.
  const text = raw.replace(/--[^\n]*/g, (comment) => " ".repeat(comment.length))
  const lineAt = (offset) => raw.slice(0, offset).split("\n").length
  const evidence = (offset) => [{ kind: "sql-migration", source, location: { line: lineAt(offset) } }]
  let start = 0
  for (const statement of text.split(";")) {
    const at = start + (statement.length - statement.trimStart().length)
    start += statement.length + 1
    const sql = statement.trim()
    let match
    if ((match = /^CREATE TABLE (\w+) \(([\s\S]*)\)$/i.exec(sql))) {
      const table = { name: match[1], columns: new Map(), constraints: new Map(), evidence: evidence(at) }
      tables.set(table.name, table)
      const bodyAt = at + sql.indexOf("(") + 1
      for (const part of splitTop(match[2], bodyAt)) {
        if (/^(CONSTRAINT|PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY)\b/i.test(part.text)) constraint(table, part.text, evidence(part.at))
        else column(table, part.text.split(" ")[0], part.text.slice(part.text.indexOf(" ") + 1), evidence(part.at))
      }
    } else if ((match = /^CREATE (UNIQUE )?INDEX (\w+)\s+ON (\w+) \(([^)]*)\)$/i.exec(sql))) {
      tables.get(match[3]).constraints.set(match[2], { type: match[1] ? "unique" : "index", columns: columnsOf(match[4]), evidence: evidence(at) })
    } else if ((match = /^ALTER TABLE (\w+)\s+([\s\S]*)$/i.exec(sql))) {
      const table = tables.get(match[1])
      for (const action of splitTop(match[2], at + sql.indexOf(match[2]))) {
        let step
        if ((step = /^ADD COLUMN (\w+) (.*)$/i.exec(action.text))) column(table, step[1], step[2], evidence(action.at))
        else if ((step = /^DROP COLUMN (\w+)$/i.exec(action.text))) table.columns.delete(step[1])
        else if ((step = /^ADD (CONSTRAINT .*)$/i.exec(action.text))) constraint(table, step[1], evidence(action.at))
        else if ((step = /^DROP CONSTRAINT (\w+)$/i.exec(action.text))) table.constraints.delete(step[1])
        else if ((step = /^ALTER COLUMN (\w+) SET DEFAULT (.*)$/i.exec(action.text))) table.columns.get(step[1]).default = step[2]
        else if ((step = /^ALTER COLUMN (\w+) SET NOT NULL$/i.exec(action.text))) table.columns.get(step[1]).nullable = false
        else throw new Error(`Unread ALTER TABLE action in ${source}: ${action.text}`)
      }
    } else if (sql && !/^(UPDATE|INSERT|DELETE)\b/i.test(sql)) {
      throw new Error(`Unread statement in ${source}: ${sql.slice(0, 60)}`)
    }
  }
}

const entities = []
const relationships = []
for (const table of tables.values()) {
  const tableId = `table:${table.name}`
  entities.push({ id: tableId, kind: "table", label: table.name, data: {}, evidence: table.evidence })
  for (const [name, col] of table.columns) {
    const id = `column:${table.name}/${name}`
    const { evidence, ...data } = col
    entities.push({ id, kind: "column", label: name, data: { ...data, table: tableId }, evidence })
    relationships.push({ id: `contains:${table.name}/${name}`, kind: "contains", from: tableId, to: id })
  }
  for (const [name, con] of table.constraints) {
    const id = `constraint:${table.name}/${name}`
    const { evidence, ...data } = con
    entities.push({ id, kind: "constraint", label: name, data: { ...data, databaseName: name, table: tableId }, evidence })
    relationships.push({ id: `contains:${table.name}/${name}`, kind: "contains", from: tableId, to: id })
    for (const columnName of con.columns) relationships.push({ id: `constrains:${table.name}/${name}/${columnName}`, kind: "constrains", from: id, to: `column:${table.name}/${columnName}` })
    if (con.type === "foreign-key") {
      relationships.push({ id: `references:${table.name}/${name}`, kind: "references", from: id, to: con.target })
      con.columns.forEach((columnName, i) =>
        relationships.push({ id: `foreign-key:${table.name}/${name}/${columnName}`, kind: "foreign-key", from: `column:${table.name}/${columnName}`, to: `column:${con.target.slice("table:".length)}/${con.references[i]}`, evidence }),
      )
    }
  }
}

result({ schema: "database/v0", entities, relationships, metadata: { framework: "sql-migrations", sources: [MIGRATIONS] } })
