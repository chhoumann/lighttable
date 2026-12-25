import type { ReactNode } from "react"
import { ArrowRight } from "lucide-react"
import { ChangeTag, claimsOf, listOf, Prose, Refs, type Change, type RefsProp } from "./atlas"
import { Figure, fail, useLt } from "./context"

interface TrustHop {
  from: string
  to: string
  /** Groups the hops that cross one boundary. */
  boundary?: string
  /** What the caller shows to be let through. */
  credential: ReactNode
  /** What the target checks, and the limits it holds the caller to. */
  enforces: ReactNode | ReactNode[]
  /** What happens when a check fails. */
  rejects: ReactNode
  refs?: RefsProp
  change?: Change
}

const COLUMNS = ["Hop", "Credential", "What is checked", "When it fails"]

/** Every place one part has to trust another: what is shown, what is checked, and what a refusal looks like. */
export function TrustMatrix({ title = "Trust boundaries", hops: given }: { title?: string; hops: TrustHop[] }) {
  const { bundle } = useLt()
  const hops = listOf("TrustMatrix", "hops", given, ["from", "to", "credential", "enforces", "rejects"]).map((hop) => ({ ...hop, claims: claimsOf(bundle, "TrustMatrix", `hop "${hop.from}" to "${hop.to}"`, hop.refs) }))
  if (!hops.length) fail("TrustMatrix", "needs hops: a list of { from, to, credential, enforces, rejects }")
  const groups = [...new Set(hops.map((hop) => hop.boundary))]
  return (
    <Figure kind="trust" title={title} wide>
      <table className="lt-grid-table lt-trust" role="table">
        <thead><tr role="row">{COLUMNS.map((name) => <th key={name} role="columnheader" scope="col">{name}</th>)}</tr></thead>
        {groups.map((boundary) => (
          <tbody key={boundary ?? ""} role="rowgroup">
            {boundary && <tr className="lt-group" role="row"><th role="rowheader" colSpan={COLUMNS.length} scope="rowgroup">{boundary}</th></tr>}
            {hops.filter((hop) => hop.boundary === boundary).map((hop, i) => (
              <tr key={i} role="row">
                <th className="lt-hop" role="rowheader" scope="row"><span>{hop.from} <ArrowRight aria-label="to" /> {hop.to}</span>{hop.change && <ChangeTag change={hop.change} />}<Refs claims={hop.claims} /></th>
                <td role="cell" data-label={COLUMNS[1]}><Prose>{hop.credential}</Prose></td>
                <td role="cell" data-label={COLUMNS[2]}>{Array.isArray(hop.enforces) ? <ul>{hop.enforces.map((rule, k) => <li key={k}><Prose>{rule}</Prose></li>)}</ul> : <Prose>{hop.enforces}</Prose>}</td>
                <td role="cell" data-label={COLUMNS[3]}><Prose>{hop.rejects}</Prose></td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </Figure>
  )
}
