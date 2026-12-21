import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { useEffect, useMemo, useState } from "react"
import type { RepoMapData } from "../../types/map"
import { ArchitectureMap } from "../ArchitectureMap"
import { shortSha } from "../code/anchors"
import { goTo, useHash } from "../router"
import { ThemeToggle } from "../ThemeToggle"
import { countOf, formatCount } from "../Typography"
import { ChecksView, type CheckId } from "./ChecksView"
import { DependencyMatrix } from "./DependencyMatrix"
import { GroupBreakdownBar } from "./GroupBreakdownBar"
import { afterLayout, reveal } from "./reveal"
import "./map.css"

/*
  The whole-repo map: where it comes from and what it counts in the top bar,
  then three views of one projection of the repo into modules. Map draws the
  modules in layers, Matrix lists every dependency between them, and Checks
  states what the structure proves. A group filter, the implied-references
  switch and a highlight from Checks hold across all three.
*/

const TABS = [
  { id: "map", label: "Map" },
  { id: "matrix", label: "Matrix" },
  { id: "checks", label: "Checks" },
] as const
export type MapTab = (typeof TABS)[number]["id"]

const tabOf = (hash: string): MapTab => TABS.find((tab) => hash.replace(/^#\/?/, "").split("/")[0] === tab.id)?.id ?? "map"

/** What the map and matrix keep lit: a group the reader filters to, or the modules a check names. */
export interface Highlight {
  ids: string[]
  group?: string
}

/** A jump from one view into another: which modules to light, and which edge or node to open. */
export interface Jump {
  tab: MapTab
  ids?: string[]
  select?: string
  check?: CheckId
}

export function RepoMap({ data }: { data: RepoMapData }) {
  const tab = tabOf(useHash())
  const [showImplied, setShowImplied] = useState(false)
  const [locked, setLocked] = useState<Highlight>()
  const [hoverGroup, setHoverGroup] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const [check, setCheck] = useState<CheckId>()
  // A jump's target to bring into view once its tab has drawn it.
  const [landing, setLanding] = useState<Jump>()
  const modulesOf = (group: string) => data.modules.filter((module) => module.group === group).map((module) => module.id)
  const highlight: Highlight | undefined = hoverGroup ? { ids: modulesOf(hoverGroup), group: hoverGroup } : locked
  const typeOnly = useMemo(() => new Set(data.edgeDetails.filter((edge) => edge.typeOnly).map((edge) => edge.id)), [data])
  const implied = useMemo(() => new Set(data.checks.redundant.map((item) => item.edge)), [data])

  const jump = ({ tab: to, ids, select, check: section }: Jump) => {
    setHoverGroup(undefined)
    setLocked(ids ? { ids } : undefined)
    setSelected(select)
    if (select && implied.has(select)) setShowImplied(true)
    setCheck(section)
    setLanding({ tab: to, ids, select })
    goTo(`#/${to}`)
  }

  // On a phone the lit modules or the opened reference can sit screens below the tab's top, so the page scrolls to the first one and the keyboard lands in its view.
  useEffect(() => {
    if (!landing || landing.tab !== tab || tab === "checks") return
    return afterLayout(() => {
      setLanding(undefined)
      const map = document.querySelector("[data-architecture-map]")
      const frame = map?.querySelector<HTMLElement>(".lt-canvas") ?? undefined
      if (tab === "map" && landing.select) {
        const inspector = map?.querySelector("[data-inspector]")
        if (inspector) reveal(inspector, frame)
      } else if (tab === "map" && landing.ids?.length) {
        const lit = landing.ids.flatMap((id) => [...document.querySelectorAll(`[data-architecture-map] [data-node-id="${CSS.escape(id)}"]`)])
        const first = lit.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]
        if (first) reveal(first, frame)
      } else if (tab === "matrix" && landing.ids?.length) {
        const scroller = document.querySelector<HTMLElement>("[data-matrix] .dsm-scroll")
        const row = scroller?.querySelector<HTMLElement>("tbody th:not([data-dimmed])")
        if (!scroller || !row) return
        scroller.scrollTop = row.offsetTop - (scroller.querySelector("thead")?.getBoundingClientRect().height ?? 0)
        reveal(scroller, scroller)
      }
    })
  }, [landing, tab])
  // Escape lets go of a locked filter or highlight.
  useEffect(() => {
    if (!locked) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLocked(undefined)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [locked])

  // The Map and Matrix share one filter, so each draws the same bar.
  const groupBar = (
    <GroupBreakdownBar
      data={data}
      active={highlight?.group}
      locked={locked?.group}
      onHover={setHoverGroup}
      onToggle={(group) => {
        // A selection outranks a filter on the map, so a filter the reader picks lets go of it and the map and matrix light the same modules.
        if (group !== undefined && locked?.group !== group) setSelected(undefined)
        setLocked(group === undefined || locked?.group === group ? undefined : { ids: modulesOf(group), group })
      }}
    />
  )

  return (
    <div className="rm" data-repo-map="">
      <TopBar data={data} onJump={jump} />
      <Tabs value={tab} onValueChange={(value) => value && goTo(`#/${value}`, { replace: true })} className="rm-tabs">
        <TabsList aria-label="Map views" className="rm-tablist">
          {TABS.map((item) => (
            <TabsTab key={item.id} value={item.id} data-map-tab={item.id}>
              {item.label}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="map" className="rm-panel">
          {tab === "map" && (
            <>
              {groupBar}
              <ArchitectureMap
                graph={data.graph}
                variant="snapshot"
                defaultMode="after"
                showImplied={showImplied}
                onShowImpliedChange={setShowImplied}
                typeOnly={typeOnly}
                selectedId={selected}
                onSelect={setSelected}
                focus={highlight?.ids}
              />
            </>
          )}
        </TabsPanel>
        <TabsPanel value="matrix" className="rm-panel">
          {tab === "matrix" && (
            <>
              {groupBar}
              <DependencyMatrix data={data} typeOnly={typeOnly} implied={implied} showImplied={showImplied} onShowImpliedChange={setShowImplied} focus={highlight?.ids} onJump={jump} />
            </>
          )}
        </TabsPanel>
        <TabsPanel value="checks" className="rm-panel">
          {tab === "checks" && <ChecksView data={data} scrollTo={check} onJump={jump} />}
        </TabsPanel>
      </Tabs>
    </div>
  )
}

/** Where the map comes from, then what it counts. The cycle and depth counts open their checks. */
function TopBar({ data, onJump }: { data: RepoMapData; onJump: (jump: Jump) => void }) {
  const { meta, checks } = data
  const loc = data.files.reduce((sum, file) => sum + file.loc, 0)
  const shared = data.graph.nodes.filter((node) => node.foundation).length
  const runtime = checks.cycles.runtime.length
  const typeOnly = checks.cycles.typeOnly.length
  const date = meta.date ? new Date(meta.date) : undefined
  return (
    <header className="rm-top">
      <div className="rm-origin">
        <span className="lt-rail-mark" aria-hidden="true" />
        <span className="rm-name" title={meta.name}>
          {meta.name}
        </span>
        <span className="rm-provenance lt-parts">
          {meta.branch && <span className="rm-branch">{meta.branch}</span>}
          {meta.head && (
            <span className="lt-mono" title={meta.head}>
              {shortSha(meta.head)}
            </span>
          )}
          {date && <time dateTime={meta.date!}>{date.toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })}</time>}
          {meta.dirty && (
            <span className="rm-dirty" title="The worktree has changes HEAD does not, and the map shows them">
              dirty
            </span>
          )}
        </span>
      </div>
      <ul className="rm-kpis" aria-label="Counts">
        <li data-kpi="files">{countOf(data.files.length, "file")}</li>
        <li data-kpi="lines">{formatCount(loc)} lines</li>
        <li data-kpi="modules">
          {countOf(data.modules.length - shared, "module")}
          {shared > 0 && <span className="rm-kpi-note"> + {formatCount(shared)} shared</span>}
        </li>
        <li data-kpi="cycles">
          <button type="button" className="rm-kpi-link" data-tone={runtime ? "warn" : undefined} onClick={() => onJump({ tab: "checks", check: "runtime-cycles" })}>
            {countOf(runtime, "runtime cycle")}
            {typeOnly > 0 && <span className="rm-kpi-note"> + {formatCount(typeOnly)} type-only</span>}
          </button>
        </li>
        <li data-kpi="depth">
          <button type="button" className="rm-kpi-link" onClick={() => onJump({ tab: "checks", check: "chain" })}>
            depth {formatCount(checks.chain.length)}
          </button>
        </li>
      </ul>
      <ThemeToggle />
    </header>
  )
}
