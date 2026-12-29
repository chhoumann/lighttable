import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import { Cell, ChangeTag, claimsOf, Inspector, listOf, Part, Prose, Refs, useInspected, type Change, type RefsProp } from "./atlas"
import { Figure, fail, useLt } from "./context"
import { Graph } from "./Graph"

interface State {
  id: string
  label?: string
  initial?: boolean
  terminal?: boolean
  detail?: ReactNode
  refs?: RefsProp
  change?: Change
}

interface Transition {
  from: string
  to: string
  /** The event that causes it. */
  on: string
  /** What must hold for it to happen. */
  guard?: string
  /** What else it does as it happens. */
  effect?: string
  detail?: ReactNode
  refs?: RefsProp
  change?: Change
}

/** What several facts decide together: one row per rule, the first that matches wins unless the document says otherwise. */
interface Matrix {
  title?: string
  /** Starts folded under its title, for a table to look things up in. */
  fold?: boolean
  axes: string[]
  outcome?: string
  /** Evidence for the table as a whole. */
  refs?: RefsProp
  groups: { label?: string; rules: { when: ReactNode[]; then: ReactNode; why?: ReactNode; refs?: RefsProp; change?: Change }[] }[]
}

/** The states something moves through and what moves it, with a table for what no single path can show. */
export function StateMachine({ title, states: given = [], transitions: moves = [], matrix }: { title?: string; states?: State[]; transitions?: Transition[]; matrix?: Matrix }) {
  const { bundle } = useLt()
  const { picked, pick, close, trigger } = useInspected<string>()
  const states = listOf("StateMachine", "states", given, ["id"]).map((state) => ({ ...state, label: state.label ?? state.id, claims: claimsOf(bundle, "StateMachine", `state "${state.id}"`, state.refs) }))
  if (new Set(states.map((state) => state.id)).size < states.length) fail("StateMachine", "two states share an id")
  const transitions = listOf("StateMachine", "transitions", moves, ["from", "to", "on"]).map((move, i) => {
    for (const end of [move.from, move.to]) if (!states.some((state) => state.id === end)) fail("StateMachine", `transitions[${i}] names "${end}", which is not a state`)
    return { ...move, claims: claimsOf(bundle, "StateMachine", `transitions[${i}]`, move.refs) }
  })
  if (!states.length && !matrix) fail("StateMachine", "needs states, a matrix or both")
  const state = states.find((item) => item.id === picked)
  const move = picked === undefined || state ? undefined : transitions[Number(picked)]
  const labelOf = (id: string) => states.find((item) => item.id === id)!.label
  const leaving = state && transitions.filter((item) => item.from === state.id)
  return (
    <Figure kind="states" title={title} wide="canvas">
      {states.length > 0 && <Graph
        name={title ?? "Lifecycle"} shape="state" signed={[...states, ...transitions].some((item) => item.change)} picked={picked}
        nodes={states.map((item) => ({ id: item.id, label: item.label, change: item.change, status: item.claims[0]?.status, start: item.initial, end: item.terminal }))}
        links={transitions.map((item) => ({ from: item.from, to: item.to, marked: item.change !== undefined, label: `${item.on}${item.guard ? ` [${item.guard}]` : ""}${item.effect ? ` / ${item.effect}` : ""}`, proven: item.claims.length > 0, change: item.change, status: item.claims[0]?.status }))}
        onNode={pick} onLink={(i) => (from) => pick(`${i}`, from)}
      />}
      {state && (
        <Inspector title={state.label} docked trigger={trigger} close={close} meta={<>{[state.initial && "Start state", state.terminal && "End state"].filter(Boolean).join(", ")}{state.change && <ChangeTag change={state.change} />}</>}>
          {state.detail && <p><Prose>{state.detail}</Prose></p>}
          {leaving!.length > 0 && <Part name="Leaves on"><ul className="lt-connections">{leaving!.map((item, i) => <li key={i}><span><b>{item.on}</b> to {labelOf(item.to)}{item.guard && <>, only when <Prose>{item.guard}</Prose></>}{item.effect && <small> <Prose>{item.effect}</Prose></small>}</span></li>)}</ul></Part>}
          <Refs claims={state.claims} />
        </Inspector>
      )}
      {move && (
        <Inspector title={move.on} docked trigger={trigger} close={close} meta={<>{labelOf(move.from)} to {labelOf(move.to)}{move.change && <ChangeTag change={move.change} />}</>}>
          {move.guard && <Part name="Only when"><p><Prose>{move.guard}</Prose></p></Part>}
          {move.effect && <Part name="Effect"><p><Prose>{move.effect}</Prose></p></Part>}
          {move.detail && <p><Prose>{move.detail}</Prose></p>}
          <Refs claims={move.claims} />
        </Inspector>
      )}
      {matrix && StandingTable(matrix)}
    </Figure>
  )
}

function StandingTable({ title, fold = false, axes, outcome = "Outcome", refs, groups }: Matrix) {
  const { bundle } = useLt()
  if (!Array.isArray(axes) || !axes.length) fail("StateMachine", "matrix.axes must name at least one column")
  const checked = listOf("StateMachine", "matrix.groups", groups).map((group, g) => ({ ...group, rules: listOf("StateMachine", `matrix.groups[${g}].rules`, group.rules, ["when", "then"]).map((rule, i) => {
    if (!Array.isArray(rule.when) || rule.when.length !== axes.length) fail("StateMachine", `matrix.groups[${g}].rules[${i}].when needs one value for each of ${axes.join(", ")}`)
    return { ...rule, claims: claimsOf(bundle, "StateMachine", `matrix.groups[${g}].rules[${i}]`, rule.refs) }
  }) }))
  const last = checked.some((group) => group.rules.some((rule) => rule.why))
  const whole = claimsOf(bundle, "StateMachine", "matrix.refs", refs)
  const columns = [...axes, outcome, ...(last ? ["Why"] : [])]
  const table = (
    <>
      {whole.length > 0 && <div className="lt-table-note"><Refs claims={whole} /></div>}
      <table className="lt-grid-table" role="table">
        <thead><tr role="row">{columns.map((name) => <th key={name} role="columnheader" scope="col">{name}</th>)}</tr></thead>
        {checked.map((group, g) => (
          <tbody key={g} role="rowgroup">
            {group.label && <tr className="lt-group" role="row"><th role="rowheader" colSpan={columns.length} scope="rowgroup">{group.label}</th></tr>}
            {group.rules.map((rule, i) => (
              <tr key={i} role="row">
                {rule.when.map((value, k) => <Cell key={k} label={axes[k]!} quiet={value === "any"}><Prose>{value}</Prose></Cell>)}
                <Cell label={outcome}><b><Prose>{rule.then}</Prose></b> {rule.change && <ChangeTag change={rule.change} />}{!last && <Refs claims={rule.claims} />}</Cell>
                {last && <Cell label="Why">{rule.why && <Prose>{rule.why}</Prose>}{rule.claims.length > 0 && <Refs claims={rule.claims} />}</Cell>}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </>
  )
  if (!fold) return <div className="lt-standing">{title && <h4>{title}</h4>}{table}</div>
  return <details className="lt-standing"><summary><ChevronRight aria-hidden="true" /><h4>{title ?? `${checked.reduce((sum, group) => sum + group.rules.length, 0)} rules`}</h4></summary>{table}</details>
}
