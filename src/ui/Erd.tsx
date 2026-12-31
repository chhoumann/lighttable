import { ArrowRight } from "lucide-react"
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { SIGNS, type Change, type Claim } from "./atlas"
import { useLt } from "./context"
import { cardOf, endsOf, footOf, isIn, LABEL, labelOf, labelWidth, namedIn, planErd, SUB, wayOf, type Relation, type Spot, type View } from "./erd.ts"
import { roundPath } from "./graph.ts"
import { useWidth } from "./scale"

interface ErdTable extends Pick<Parameters<typeof cardOf>[0], "columns" | "rules"> {
  name: string
  change?: Change
}
export type DrawnRelation = Relation & { claims: Claim[] }

const WORDS: Record<Change, string> = { added: "new", modified: "changed", removed: "removed" }
const spoken = (parts: ReturnType<typeof labelOf>) => parts.map(({ value, from }) => (from === undefined ? value : `${from} to ${value}`)).join(", ")

const Sign = ({ change }: { change?: Change }) => change && <b className="lt-erd-sign" role="img" aria-label={WORDS[change]}>{SIGNS[change]}</b>

const Label = ({ parts }: { parts: ReturnType<typeof labelOf> }) => parts.map(({ value, from }, i) => (
  <Fragment key={i}>{i > 0 && ", "}{from !== undefined && <>{from} <ArrowRight aria-label="to" /> </>}{value}</Fragment>
))

/** The tables of a schema as boxes, joined by their foreign keys. `lit` holds what a migration touches of each table, and the rest steps back. */
export function Erd({ name, tables, relations, view, named, lit, picked, onPick }: { name: string; tables: ErdTable[]; relations: DrawnRelation[]; view: View; named: Spot[]; lit?: ReadonlyMap<string, ReadonlySet<string>>; picked: string; onPick: (table: string) => void }) {
  const { open } = useLt()
  const [frame, width, most] = useWidth<HTMLDivElement>(1200)
  const [over, setOver] = useState<string>()
  const cited = useRef<Element>(undefined)
  // The drawing follows from what the document says, which every render reads anew. Evidence that opens beside the page takes
  // width from it for a while, and moves no table: what no longer fits scrolls.
  const { plan, stack } = useMemo(() => planErd(tables, relations, named, most), [JSON.stringify([tables.map(({ name, columns, rules }) => [name, columns.map(({ name, type, isKey, change, before }) => [name, type, isKey, change, before?.type]), rules.map(({ name, change }) => [name, change])]), relations.map(({ claims: _, ...relation }) => relation), named]), most])

  useLayoutEffect(() => {
    const box = frame.current!
    if (box.scrollWidth <= box.clientWidth) return
    // Before a schema's first migration there is no table to bring into view.
    const target = cited.current?.isConnected ? cited.current : box.querySelector('[aria-pressed="true"]')
    if (!target) return
    const [own, part] = [box.getBoundingClientRect(), target.getBoundingClientRect()]
    box.scrollLeft += part.left + part.width / 2 - own.left - own.width / 2
  }, [width])

  const shown = tables.filter((table) => isIn(view, table.change))
  const cards = new Map(shown.map((table) => [table.name, cardOf(table, view, relations, namedIn(named, table.name), stack)]))
  const drawn = relations.flatMap((relation, i) => (isIn(view, relation.change) ? [{ relation, i, ends: endsOf(relation, cards), parts: labelOf(view, relation), change: view === "combined" ? relation.change : undefined }] : []))
  const isLit = ({ table, columns }: Spot) => !lit || (lit.has(table) && (!columns.length || columns.some((column) => lit.get(table)!.has(column))))
  const focus = over ?? picked
  const marks = (relation: DrawnRelation, change: Change | undefined) => ({
    "data-change": change, "data-loose": relation.enforced === false || undefined, "data-dim": !isLit(relation.from) || undefined, "data-near": (isLit(relation.from) && (relation.from.table === focus || relation.to.table === focus)) || undefined,
  })
  // What is lit, changed or picked is drawn last, so nothing plain covers it where lines join.
  const rank = ({ relation, change }: (typeof drawn)[number]) => (isLit(relation.from) ? 4 : 0) + (relation.from.table === focus || relation.to.table === focus ? 2 : 0) + (change ? 1 : 0)

  const lines = stack?.isLined === false ? [] : drawn
  const goalOf = ({ i, ends }: (typeof drawn)[number]) => `${ends.to} ${ends.end} ${plan.routes[i]!.end}`
  const shared = [...new Set(lines.map(goalOf))].map((goal) => lines.filter((item) => goalOf(item) === goal)).filter((group) => new Set(group.map(({ change }) => change)).size > 1)

  return (
    <div ref={frame} className="lt-erd" data-stacked={stack && (stack.isLined ? "lines" : "")} role="group" aria-label={name}>
      <div style={{ width: plan.width, height: plan.height, "--width": `${plan.width}px` } as CSSProperties}>
        <svg width={plan.width} height={plan.height} aria-hidden="true">
          {[...lines].sort((a, b) => rank(a) - rank(b)).map(({ relation, i, ends, change }) => {
            const way = wayOf(plan, i, ends)
            const [many, one] = labelOf(view, relation)[0]!.value.split(":")
            return (
              <Fragment key={i}>
                <path className="lt-line" {...marks(relation, change)} d={roundPath(way)} />
                <path className="lt-line" data-foot="" {...marks(relation, change)} d={`${footOf(way[0]!, plan.routes[i]!.start, many === "N")} ${footOf(way.at(-1)!, plan.routes[i]!.end, one === "N")}`} />
              </Fragment>
            )
          })}
          {/* Where lines of several kinds have become one, it has the color of none. */}
          {shared.map((group) => {
            const ways = group.map(({ i, ends }) => wayOf(plan, i, ends))
            const [[x, y], side] = [ways[0]!.at(-1)!, plan.routes[group[0]!.i]!.end]
            const near = ways.map((way) => way.at(-2)![0]).reduce((a, b) => (side === "left" ? Math.max(a, b) : Math.min(a, b)))
            const [first] = [...group].sort((a, b) => rank(b) - rank(a))
            return <path key={`${x} ${y}`} className="lt-line" data-foot="" {...marks(first!.relation, undefined)} d={`M${near},${y} H${x} ${footOf([x, y], side, false)}`} />
          })}
        </svg>
        {!stack && drawn.map(({ relation, i, ends, parts, change }) => {
          const w = labelWidth(parts)
          const props = {
            className: "lt-erd-label", ...marks(relation, change), "data-relation": `${relation.from.table} ${relation.to.table}`,
            style: { left: plan.routes[i]!.label - w / 2, top: plan.boxes.get(relation.from.table)!.y + ends.start - LABEL.height / 2, width: w, height: LABEL.height, fontSize: LABEL.size },
          }
          const about = `${relation.from.table} to ${relation.to.table}, ${spoken(parts)}${change ? `, ${WORDS[change]}` : ""}`
          return relation.claims.length
            ? <button key={i} type="button" {...props} aria-label={about} data-ref={relation.claims[0]!.ref} data-claim={relation.claims[0]!.status} onClick={(event) => { cited.current = event.currentTarget; open(relation.claims[0]!.ref, event.currentTarget) }}><Sign change={change} />{change && " "}<Label parts={parts} /></button>
            : <span key={i} {...props} role="img" aria-label={about}><Sign change={change} />{change && " "}<Label parts={parts} /></span>
        })}
        {shown.map((table) => {
          const [card, box] = [cards.get(table.name)!, plan.boxes.get(table.name)!]
          const change = view === "combined" ? table.change : undefined
          const isOn = isLit({ table: table.name, columns: [] })
          return (
            <button
              key={table.name} type="button" className="lt-erd-table" data-table={table.name} data-change={change} data-dim={!isOn || undefined} aria-pressed={picked === table.name}
              style={{ left: box.x, top: box.y, width: box.w, height: card.height, "--keys": `${card.keys}px` } as CSSProperties}
              onClick={(event) => { cited.current = event.currentTarget; onPick(table.name) }} onPointerEnter={() => setOver(table.name)} onPointerLeave={() => setOver(undefined)}
            >
              <span className="lt-erd-name" style={{ height: card.head }}><strong>{table.name}</strong><Sign change={change} /></span>
              {card.rows.map((row) => {
                const spot = isLit({ table: table.name, columns: [row.name] })
                return (
                  <span key={`${row.kind} ${row.name}`} className="lt-erd-row" data-row={row.kind} data-change={row.change} data-dim={!spot || undefined} data-tall={row.wraps !== undefined || undefined} style={{ height: row.height }}>
                    <span><Sign change={row.change} /></span>
                    <small>{row.key}</small>
                    <span className="lt-erd-column">{row.name}</span>
                    {row.type && <span className="lt-erd-type">{row.type.value}{row.type.from !== undefined && <span data-apart={(row.wraps !== undefined && row.type.value.length + row.type.from.length + 8 > row.wraps) || undefined}> (from {row.type.from})</span>}</span>}
                    {row.ties.map(({ at, lines }) => {
                      const { relation, parts, change } = drawn.find((item) => item.i === at)!
                      return <span key={at} className="lt-erd-tie" {...marks(relation, change)} style={{ height: lines * SUB }}><Sign change={change} />{!stack!.isLined && <><ArrowRight aria-label="to" /> {relation.to.table}, </>}<Label parts={parts} /></span>
                    })}
                  </span>
                )
              })}
              {card.more.length > 0 && <span className="lt-erd-more" data-dim={!isLit({ table: table.name, columns: card.more }) || undefined} data-lit={(lit && isLit({ table: table.name, columns: card.more })) || undefined}>{card.more.length} more columns</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
