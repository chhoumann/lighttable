import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from "react"
import type { MapProjection, MapView, RepoMapData } from "../../types/map"
import { ArchitectureMap } from "../ArchitectureMap"
import { shortSha } from "../code/anchors"
import { goTo, useHash } from "../router"
import { ThemeToggle } from "../ThemeToggle"
import { countOf, formatCount } from "../Typography"
import { ChecksView, type CheckId } from "./ChecksView"
import { DependencyMatrix } from "./DependencyMatrix"
import { EdgeNote, NodeNotes } from "./Annotations"
import { GroupBreakdownBar } from "./GroupBreakdownBar"
import { afterLayout, reveal } from "./reveal"
import { TraceFlowBar, type FlowPosition } from "./TraceFlowBar"
import "./map.css"

/*
  The whole-repo map: where it comes from and what it counts in the top bar,
  then three views of one projection of the repo into modules. Map draws the
  modules in layers, Matrix lists every dependency between them, and Checks
  states what the structure proves. A group filter, the implied-references
  switch and a highlight from Checks hold across all three. With concepts
  from an enrichment file, Folders and Conceptual switch every view, and the
  counts, between the two projections; the file's words show as Annotated
  beside the numbers the imports prove, and its flows step through the map.
*/

const VIEWS: { value: MapView; label: string }[] = [
  { value: "folders", label: "Folders" },
  { value: "conceptual", label: "Conceptual" },
]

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
  const [view, setView] = useState<MapView>(data.conceptual ? "conceptual" : "folders")
  const projection: MapProjection = (view === "conceptual" && data.conceptual) || data
  const unmapped = view === "conceptual" ? data.conceptual?.unmappedFiles : undefined
  const [flow, setFlow] = useState<FlowPosition>()
  const [showImplied, setShowImplied] = useState(false)
  const [locked, setLocked] = useState<Highlight>()
  const [hoverGroup, setHoverGroup] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const [check, setCheck] = useState<CheckId>()
  // A jump's target to bring into view once its tab has drawn it.
  const [landing, setLanding] = useState<Jump>()
  const modulesOf = (group: string) => projection.modules.filter((module) => module.group === group).map((module) => module.id)
  const highlight: Highlight | undefined = hoverGroup ? { ids: modulesOf(hoverGroup), group: hoverGroup } : locked
  const typeOnly = useMemo(() => new Set(projection.edgeDetails.filter((edge) => edge.typeOnly).map((edge) => edge.id)), [projection])
  const implied = useMemo(() => new Set(projection.checks.redundant.map((item) => item.edge)), [projection])
  const notes = useMemo(
    () => ({ nodes: new Map(projection.annotations?.nodes.map((note) => [note.id, note])), edges: new Map(projection.annotations?.edges.map((note) => [note.edge, note])) }),
    [projection],
  )
  const flows = projection.annotations?.flows ?? []
  const walked = flow && flows.find((item) => item.id === flow.id)
  const trace = useMemo(() => walked && { steps: walked.steps.slice(0, flow!.step + 1) }, [walked, flow])
  const label = (id: string) => projection.graph.nodes.find((node) => node.id === id)?.label ?? id
  const explainEdge = (id: string) => {
    const note = notes.edges.get(id)
    return note && <EdgeNote note={note} />
  }
  const explain = { node: (id: string) => <NodeNotes key={id} note={notes.nodes.get(id)} files={projection.files.filter((file) => file.moduleId === id)} />, edge: explainEdge }

  // A switch of projection lets go of everything that names the other one's modules.
  const switchView = (next: MapView) => {
    setView(next)
    setSelected(undefined)
    setLocked(undefined)
    setHoverGroup(undefined)
    setCheck(undefined)
    setLanding(undefined)
    setFlow(undefined)
  }

  // A node, hub or edge the keyboard reaches can sit under the sticky top bar or a running flow's controls: the page scrolls it clear of both.
  const revealFocus = (event: FocusEvent<HTMLElement>) => {
    const el = event.target
    if (el.matches(":focus-visible") && el.closest("[data-architecture-map] :is([data-canvas-node], [data-foundation-hub], [data-edge-label], [data-edge-hit])")) afterLayout(() => reveal(el, undefined, { nearest: true }))
  }

  // A running flow's controls stick under the top bar, which wraps to more lines on a phone.
  const shell = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const top = shell.current?.querySelector<HTMLElement>(".rm-top")
    if (!top) return
    const observer = new ResizeObserver(() => shell.current?.style.setProperty("--rm-top-height", `${top.offsetHeight}px`))
    observer.observe(top)
    return () => observer.disconnect()
  }, [])

  const jump = ({ tab: to, ids, select, check: section }: Jump) => {
    // A jump to the map shows what it asked for, so a flow left running would dim it: the jump ends the flow.
    if (to === "map") setFlow(undefined)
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
      data={projection}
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
    <div ref={shell} className="rm" data-repo-map="" data-view={view} onFocusCapture={revealFocus}>
      <TopBar data={data} projection={projection} unmapped={unmapped?.length ?? 0} onJump={jump} />
      <Tabs value={tab} onValueChange={(value) => value && goTo(`#/${value}`, { replace: true })} className="rm-tabs">
        <div className="rm-subbar">
          <TabsList aria-label="Map views">
            {TABS.map((item) => (
              <TabsTab key={item.id} value={item.id} data-map-tab={item.id}>
                {item.label}
              </TabsTab>
            ))}
          </TabsList>
          {data.conceptual && (
            <SegmentedControl value={view} onValueChange={(value) => value && value !== view && switchView(value as MapView)} aria-label="Projection" className="rm-views">
              <SegmentedControlIndicator />
              {VIEWS.map((item) => (
                <SegmentedControlItem key={item.value} value={item.value} data-map-view={item.value}>
                  {item.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
        </div>
        <TabsPanel value="map" className="rm-panel">
          {tab === "map" && (
            <>
              {groupBar}
              {flows.length > 0 && <TraceFlowBar flows={flows} label={label} value={walked && flow} onChange={setFlow} />}
              <ArchitectureMap
                key={view}
                graph={projection.graph}
                variant={data.diff ? "comparison" : "snapshot"}
                showImplied={showImplied}
                onShowImpliedChange={setShowImplied}
                typeOnly={typeOnly}
                selectedId={selected}
                onSelect={setSelected}
                focus={highlight?.ids}
                explain={explain}
                trace={trace}
              />
            </>
          )}
        </TabsPanel>
        <TabsPanel value="matrix" className="rm-panel">
          {tab === "matrix" && (
            <>
              {groupBar}
              <DependencyMatrix
                key={view}
                data={projection}
                typeOnly={typeOnly}
                implied={implied}
                showImplied={showImplied}
                onShowImpliedChange={setShowImplied}
                focus={highlight?.ids}
                explainEdge={explainEdge}
                onJump={jump}
              />
            </>
          )}
        </TabsPanel>
        <TabsPanel value="checks" className="rm-panel">
          {tab === "checks" && <ChecksView data={projection} boundaries={data.dynamicBoundaries} unmapped={unmapped} scrollTo={check} onJump={jump} />}
        </TabsPanel>
      </Tabs>
    </div>
  )
}

/** Where the map comes from, then what the active projection counts. The cycle, depth and unmapped counts open their checks. */
function TopBar({ data, projection, unmapped, onJump }: { data: RepoMapData; projection: MapProjection; unmapped: number; onJump: (jump: Jump) => void }) {
  const { meta } = data
  const { checks } = projection
  const loc = projection.files.reduce((sum, file) => sum + file.loc, 0)
  const shared = projection.graph.nodes.filter((node) => node.foundation).length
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
          {(data.conceptual || data.annotations) && (
            <span className="rm-annotated" data-annotated-badge="" title="Concepts, explainers and flows come from an enrichment file; every count, edge and check comes from the imports">
              Annotated
            </span>
          )}
        </span>
      </div>
      <ul className="rm-kpis" aria-label="Counts">
        <li data-kpi="files">
          {countOf(projection.files.length, "file")}
          {unmapped > 0 && (
            <>
              {" "}
              <button type="button" className="rm-kpi-link" data-tone="warn" data-unmapped-link="" onClick={() => onJump({ tab: "checks", check: "unmapped" })}>
                + {formatCount(unmapped)} unmapped
              </button>
            </>
          )}
        </li>
        <li data-kpi="lines">{formatCount(loc)} lines</li>
        <li data-kpi="modules">
          {countOf(projection.modules.length - shared, projection === data.conceptual ? "concept" : "module")}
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
