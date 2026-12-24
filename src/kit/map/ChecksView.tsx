import { ArrowRight, Check, Grid3x3, Map as MapIcon } from "lucide-react"
import { useEffect, type ReactNode } from "react"
import type { CycleFinding, DynamicBoundary, MapProjection, UnmappedFile } from "../../types/map"
import { countOf, formatCount } from "../Typography"
import { afterLayout, reveal } from "../behaviors/reveal"
import type { Jump } from "./RepoMap"

/*
  What the import structure proves, one section per check. A check with
  nothing to report is one calm row; one with findings names the exact
  modules and references, with a way to see them on the map or the matrix.
*/

export type CheckId = "dynamic" | "unmapped" | "runtime-cycles" | "type-cycles" | "chain" | "hotspots" | "orphans" | "redundant" | "indirections"

const ROLE: Record<string, string> = { foundation: "Foundation", "god-module": "God-module candidate", coupled: "Coupled" }

/** `unmapped` holds the files a conceptual projection leaves out; a folder projection, which maps every file, passes none. */
export function ChecksView({ data, boundaries, unmapped, scrollTo, onJump }: { data: MapProjection; boundaries?: DynamicBoundary[]; unmapped?: readonly UnmappedFile[]; scrollTo: CheckId | undefined; onJump: (jump: Jump) => void }) {
  const { checks } = data
  const label = (id: string) => data.graph.nodes.find((node) => node.id === id)?.label ?? id
  const edge = (id: string) => data.graph.edges.find((item) => item.id === id)!
  const loc = (id: string) => data.graph.nodes.find((node) => node.id === id)?.loc ?? 0
  const gods = checks.hotspots.filter((item) => item.role === "god-module")

  useEffect(() => {
    const section = scrollTo && document.querySelector<HTMLElement>(`[data-check-section="${scrollTo}"]`)
    if (section) return afterLayout(() => reveal(section, section))
  }, [scrollTo])

  /** A section's way to its modules: labeled buttons under it, or a finding row's icon buttons named for what they show. */
  const jumps = (ids: string[], options: { select?: string; what?: string } = {}) => {
    const compact = options.what !== undefined
    const map = () => onJump({ tab: "map", ids: options.select ? undefined : ids, select: options.select })
    const matrix = () => onJump({ tab: "matrix", ids })
    return (
      <span className="ck-jumps" data-compact={compact ? "" : undefined}>
        <button type="button" className="lt-button" data-variant={compact ? "ghost" : undefined} data-icon-only={compact ? "" : undefined} data-jump="map" onClick={map} aria-label={compact ? `Highlight ${options.what} on Map` : undefined} title={compact ? "Highlight on Map" : undefined}>
          <MapIcon aria-hidden="true" />
          {!compact && "Highlight on Map"}
        </button>
        <button type="button" className="lt-button" data-variant={compact ? "ghost" : undefined} data-icon-only={compact ? "" : undefined} data-jump="matrix" onClick={matrix} aria-label={compact ? `Show ${options.what} in Matrix` : undefined} title={compact ? "Show in Matrix" : undefined}>
          <Grid3x3 aria-hidden="true" />
          {!compact && "Show in Matrix"}
        </button>
      </span>
    )
  }
  const route = (id: string) => {
    const item = edge(id)
    return (
      <span className="ck-route">
        {label(item.source)}
        <ArrowRight aria-hidden="true" />
        {label(item.target)}
      </span>
    )
  }
  const facts = (id: string) => {
    const item = edge(id)
    return (
      <span className="ck-facts lt-parts">
        <span>{countOf(item.fileCount ?? 0, "file")}</span>
        <span>{countOf(item.symbols?.length ?? 0, "symbol")}</span>
      </span>
    )
  }
  const chips = (ids: string[]) => (
    <p className="ck-modules">
      {ids.map((id) => (
        <span key={id} className="ck-chip">
          {label(id)}
        </span>
      ))}
    </p>
  )
  const cycles = (findings: CycleFinding[], typeOnly: boolean) =>
    findings.map((finding) => {
      const removing = finding.breakEdges.length === 1 ? (typeOnly ? "Removing one type-only import" : "Removing one reference") : `Removing these ${formatCount(finding.breakEdges.length)} ${typeOnly ? "type-only imports" : "references"}, fewest files first,`
      const breaks = typeOnly ? "breaks every loop that runs through a type-only import" : "breaks it"
      return (
        <li key={finding.modules.join(" ")} className="ck-finding" data-finding={typeOnly ? "type-cycle" : "runtime-cycle"}>
          {chips(finding.modules)}
          <p className="ck-line">
            {countOf(finding.modules.length, "module")} in a loop through {countOf(finding.edges.length, "reference")}.
          </p>
          <details className="ck-more">
            <summary>
              {removing} {breaks}
            </summary>
            <ul className="ck-rows">
              {finding.breakEdges.map((id) => (
                <li key={id} className="ck-row" data-break-edge={id}>
                  {route(id)}
                  {facts(id)}
                </li>
              ))}
            </ul>
          </details>
          {jumps(finding.modules)}
        </li>
      )
    })

  const unmappedLoc = unmapped?.reduce((sum, file) => sum + file.loc, 0) ?? 0
  return (
    <div className="ck" data-checks="">
      {unmapped && (
        <Section id="unmapped" title="Unmapped files" count={unmapped.length} tone="warn" passed={`All ${countOf(data.files.length, "file")} mapped`}>
          <p className="ck-line">
            No concept claims {unmapped.length === 1 ? "this file" : `these ${countOf(unmapped.length, "file")}`}, {countOf(unmappedLoc, "line")}, so the concepts leave out {unmapped.length === 1 ? "its" : "their"} imports.
          </p>
          <ul className="ck-rows">
            {unmapped.map((file) => (
              <li key={file.path} className="ck-row" data-unmapped-file={file.path}>
                <span className="ck-path">{file.path}</span>
                <span className="ck-facts lt-parts">
                  <span>{countOf(file.loc, "line")}</span>
                  <span>{file.moduleId}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!!boundaries?.length && (
        <Section id="dynamic" title="Dynamic boundaries" count={boundaries.length} tone="warn">
          <ul className="ck-rows">
            {boundaries.map(({ file, line, kind, expression }, i) => (
              <li className="ck-row" key={i}>
                <span className="ck-path">{file}:{line}</span>
                <span className="ck-via">{kind === "escape" ? "Escaped namespace" : kind === "namespace" ? "Computed member" : kind === "worker" ? "Unresolved worker" : "Computed load"}</span>
                <code className="ck-path">{expression}</code>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section id="runtime-cycles" title="Runtime cycles" count={checks.cycles.runtime.length} tone="warn">
        <ul className="ck-findings">{cycles(checks.cycles.runtime, false)}</ul>
      </Section>
      <Section id="type-cycles" title="Type-only cycles" count={checks.cycles.typeOnly.length}>
        <ul className="ck-findings">{cycles(checks.cycles.typeOnly, true)}</ul>
      </Section>
      <Section id="chain" title="Longest dependency chain" count={checks.chain.length} status={`depth ${formatCount(checks.chain.length)}, ${countOf(Math.max(0, checks.chain.length - 1), "hop")}`}>
        <ol className="ck-chain">
          {checks.chain.map((step, i) => (
            <li key={step.join(" ")}>
              {i > 0 && <ArrowRight className="ck-step-arrow" aria-hidden="true" />}
              <span className="ck-step" data-cycle={step.length > 1 ? "" : undefined} aria-label={step.length > 1 ? `A cycle of ${countOf(step.length, "module")}` : undefined}>
                {step.map((id) => (
                  <span key={id} className="ck-chip">
                    {label(id)}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ol>
        {jumps(checks.chain.flat())}
      </Section>
      <Section id="hotspots" title="God-module candidates" count={gods.length} tone="warn">
        <div className="ck-table-scroll">
          <table className="ck-table">
            <thead>
              <tr>
                <th scope="col">Module</th>
                <th scope="col">Used by</th>
                <th scope="col">Uses</th>
                <th scope="col">Lines</th>
                <th scope="col">Instability</th>
                <th scope="col">Reading</th>
              </tr>
            </thead>
            <tbody>
              {checks.hotspots.map((item) => (
                <tr key={item.module} data-hotspot={item.module} data-role={item.role}>
                  <th scope="row">{label(item.module)}</th>
                  <td>{formatCount(item.fanIn)}</td>
                  <td>{formatCount(item.fanOut)}</td>
                  <td>
                    {formatCount(item.loc)} <span className="ck-muted">{Math.round(item.locShare * 100)}%</span>
                  </td>
                  <td>{item.instability.toFixed(2)}</td>
                  <td>{ROLE[item.role]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {jumps(gods.map((item) => item.module))}
      </Section>
      <Section id="orphans" title="Orphan modules" count={checks.orphans.modules.length} tone="warn">
        {chips(checks.orphans.modules)}
        <details className="ck-more">
          <summary>Entry rules checked</summary>
          <ul>
            {checks.orphans.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </details>
        {jumps(checks.orphans.modules)}
      </Section>
      <Section id="redundant" title="Implied references" count={checks.redundant.length}>
        <ul className="ck-rows">
          {checks.redundant.map((item) => {
            const { source, target } = edge(item.edge)
            return (
              <li key={item.edge} className="ck-row" data-finding="redundant" data-edge={item.edge}>
                {route(item.edge)}
                <span className="ck-via">also reached through {item.via.map(label).join(", ")}</span>
                {facts(item.edge)}
                {jumps([source, ...item.via, target], { select: item.edge, what: `${label(source)} to ${label(target)}` })}
              </li>
            )
          })}
        </ul>
      </Section>
      <Section id="indirections" title="Single-caller indirections" count={checks.indirections.length}>
        <ul className="ck-rows">
          {checks.indirections.map((item) => (
            <li key={item.module} className="ck-row" data-finding="indirection">
              <span className="ck-chip">{label(item.module)}</span>
              <span className="ck-via">
                {countOf(loc(item.module), "line")}, used only by {label(item.caller)}
                {item.callee ? `, uses only ${label(item.callee)}` : ", uses no other module"}
              </span>
              {jumps([item.caller, item.module, ...(item.callee ? [item.callee] : [])], { what: label(item.module) })}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}

/** One check: a calm pass row when it found nothing, saying `passed` when given, else its findings. A measure, such as the longest chain, always shows. */
function Section({ id, title, count, status, passed, tone, children }: { id: CheckId; title: string; count: number; status?: string; passed?: string; tone?: "warn"; children: ReactNode }) {
  const state = status ? "info" : count ? "finding" : "pass"
  return (
    <section className="ck-section" data-check-section={id} data-state={state} aria-labelledby={`ck-${id}`} tabIndex={-1}>
      <header className="ck-head">
        {state === "pass" && <Check className="ck-pass" aria-hidden="true" />}
        <h2 id={`ck-${id}`}>{title}</h2>
        <span className="ck-count" data-tone={state === "finding" ? tone : undefined}>
          {status ?? (state === "pass" && passed ? passed : `${formatCount(count)} found`)}
        </span>
      </header>
      {state !== "pass" && children}
    </section>
  )
}
