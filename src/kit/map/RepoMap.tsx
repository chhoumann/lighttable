import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@ui-sdk/react/drawer"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { Grid3x3, ListChecks, Menu, Network, X } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from "react"
import type { MapProjection, MapView, RepoMapData } from "../../types/map"
import { ArchitectureMap } from "../ArchitectureMap"
import { FlowBar, FlowPanel, type FlowPosition } from "../architecture/FlowPlayer"
import { afterLayout, reveal } from "../behaviors/reveal"
import { useMediaQuery } from "../behaviors/useTheme"
import { shortSha } from "../code/anchors"
import { goTo, useHash } from "../router"
import { ThemeToggle } from "../ThemeToggle"
import { countOf, formatCount, Mark } from "../Typography"
import { ChecksView, type CheckId } from "./ChecksView"
import { DependencyMatrix } from "./DependencyMatrix"
import { EdgeNote, NodeNotes } from "./Annotations"
import { FlowList } from "./FlowList"
import { GroupBreakdownBar } from "./GroupBreakdownBar"
import "./map.css"

/*
  The whole-repo map, in the shell a review has: where it comes from, its
  three views, its groups and its flows in the rail, what it counts in the
  top bar, and one view of the repo's modules in the rest of the window. Map draws the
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
  { id: "map", label: "Map", icon: Network },
  { id: "matrix", label: "Matrix", icon: Grid3x3 },
  { id: "checks", label: "Checks", icon: ListChecks },
] as const
export type MapTab = (typeof TABS)[number]["id"]

/** Below this the rail is a drawer, as in a review. */
const NARROW = "(max-width: 900px)"
/** The top bar over the map and the one-line bar of foundations under it, which with the map fill the window. */
const MAP_CHROME = 56 + 52
/** The row of switches and legend a comparison has above its canvas. */
const COMPARISON_BAR = 52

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
  const trace = useMemo(() => walked && { id: walked.id, steps: walked.steps.slice(0, flow!.step + 1).map(({ nodeId, edge }) => ({ nodeId, edges: edge ? [edge] : [] })) }, [walked, flow])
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
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const top = shell.current?.querySelector<HTMLElement>(".rm-top")
    if (!top) return
    const observer = new ResizeObserver(() => shell.current?.style.setProperty("--tf-top", `${top.offsetHeight}px`))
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

  const narrow = useMediaQuery(NARROW)
  const mapHeight = useWindowHeight() - MAP_CHROME - (data.diff ? COMPARISON_BAR : 0)
  const [menu, setMenu] = useState(false)
  const toggleGroup = (group: string) => {
    setMenu(false)
    // A selection outranks a filter on the map, so a filter the reader picks lets go of it and the map and matrix light the same modules.
    if (locked?.group !== group) setSelected(undefined)
    setLocked(locked?.group === group ? undefined : { ids: modulesOf(group), group })
  }
  const pickFlow = (next: FlowPosition | undefined) => {
    if (next?.id !== flow?.id) {
      setMenu(false)
      // An open inspector stands where the flow's steps go.
      setSelected(undefined)
    }
    setFlow(next)
  }
  const views = (
    <TabsList aria-label="Map views" className={narrow ? undefined : "rm-nav"}>
      {TABS.map(({ id, label: name, icon: Icon }) => (
        <TabsTab key={id} value={id} className={narrow ? undefined : "lt-nav-link"} data-map-tab={id}>
          {!narrow && <Icon aria-hidden="true" />}
          {name}
        </TabsTab>
      ))}
    </TabsList>
  )
  // Checks reads the whole projection, so the groups and flows wait for the views they act on.
  const lists = tab !== "checks" && (
    <>
      <GroupBreakdownBar data={projection} active={highlight?.group} locked={locked?.group} onHover={setHoverGroup} onToggle={toggleGroup} />
      {tab === "map" && flows.length > 0 && <FlowList flows={flows} value={walked && flow} onChange={pickFlow} />}
    </>
  )
  const lockedLabel = locked?.group && projection.groups.find((group) => group.id === locked.group)?.label

  return (
    <Tabs ref={root} value={tab} onValueChange={(value) => value && goTo(`#/${value}`, { replace: true })} orientation={narrow ? "horizontal" : "vertical"} className="rm lt-shell" data-narrow={narrow ? "" : undefined} data-repo-map="" data-flow-scope="" data-view={view} onFocusCapture={revealFocus}>
      {!narrow && (
        <aside className="lt-rail">
          <div className="lt-rail-inner">
            <Origin data={data} />
            <div className="lt-nav">
              {views}
              {lists}
            </div>
          </div>
        </aside>
      )}
      <div ref={shell} className="lt-main">
        <header className="lt-topbar rm-top">
          {narrow && (
            <>
              {lists && (
                <Drawer open={menu} onOpenChange={setMenu} side="left">
                  <DrawerTrigger className="lt-button lt-menu-button" data-variant="ghost" data-icon-only="" aria-label={flows.length ? "Open groups and flows" : "Open groups"} data-map-menu="">
                    <Menu aria-hidden="true" />
                  </DrawerTrigger>
                  <DrawerBackdrop className="lt-nav-backdrop" />
                  <DrawerContent className="lt-nav-sheet">
                    <div className="lt-nav-sheet-head">
                      <DrawerTitle className="lt-visually-hidden">Groups and flows</DrawerTitle>
                      <Origin data={data} />
                      <DrawerClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close">
                        <X aria-hidden="true" />
                      </DrawerClose>
                    </div>
                    <div className="lt-nav">{lists}</div>
                  </DrawerContent>
                </Drawer>
              )}
              <Mark />
              <span className="lt-rail-repo rm-title">{data.meta.name}</span>
            </>
          )}
          {!narrow && <Counts projection={projection} conceptual={projection === data.conceptual} unmapped={unmapped?.length ?? 0} onJump={jump} />}
          <div className="lt-topbar-actions">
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
            <ThemeToggle />
          </div>
        </header>
        {narrow && (
          <div className="rm-subbar">
            {views}
            <Counts projection={projection} conceptual={projection === data.conceptual} unmapped={unmapped?.length ?? 0} onJump={jump} />
            {lockedLabel && tab !== "checks" && (
              <button type="button" className="lt-button rm-filter" onClick={() => setLocked(undefined)} aria-label={`Show every group, now only ${lockedLabel}`}>
                <span>{lockedLabel}</span>
                <X aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <TabsPanel value="map" className="rm-panel" data-panel-view="map">
          {tab === "map" && (
            <>
              {narrow && <FlowBar flows={flows} label={label} value={walked && flow} onChange={setFlow} scope={root} />}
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
                panel={!narrow && walked && <FlowPanel flows={flows} label={label} value={flow} onChange={pickFlow} scope={root} />}
                {...(!narrow && { height: mapHeight, minHeight: Math.max(420, mapHeight) })}
              />
            </>
          )}
        </TabsPanel>
        <TabsPanel value="matrix" className="rm-panel">
          {tab === "matrix" && (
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
          )}
        </TabsPanel>
        <TabsPanel value="checks" className="rm-panel">
          {tab === "checks" && <ChecksView data={projection} boundaries={data.dynamicBoundaries} unmapped={unmapped} scrollTo={check} onJump={jump} />}
        </TabsPanel>
      </div>
    </Tabs>
  )
}

function useWindowHeight(): number {
  const [height, setHeight] = useState(() => window.innerHeight)
  useEffect(() => {
    const onResize = () => setHeight(window.innerHeight)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  return height
}

/** The repo's name, then the commit the map was read at. */
function Origin({ data }: { data: RepoMapData }) {
  const { meta } = data
  const date = meta.date ? new Date(meta.date) : undefined
  return (
    <div className="rm-origin">
      <div className="lt-rail-head">
        <Mark />
        <span className="lt-rail-repo" title={meta.name}>
          {meta.name}
        </span>
      </div>
      <div className="rm-provenance">
        <p className="lt-parts">
          {meta.branch && <span className="rm-branch">{meta.branch}</span>}
          {meta.head && (
            <span className="lt-mono" title={meta.head}>
              {shortSha(meta.head)}
            </span>
          )}
          {meta.dirty && (
            <span className="rm-dirty" title="The worktree has changes HEAD does not, and the map shows them">
              dirty
            </span>
          )}
        </p>
        <p className="lt-parts">
          {date && <time dateTime={meta.date!}>{date.toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })}</time>}
          {(data.conceptual || data.annotations) && (
            <span data-annotated-badge="" title="Concepts, explainers and flows come from an enrichment file; every count, edge and check comes from the imports">
              Annotated
            </span>
          )}
        </p>
      </div>
    </div>
  )
}

/** What the active projection counts. The cycle, depth and unmapped counts open their checks. */
function Counts({ projection, conceptual, unmapped, onJump }: { projection: MapProjection; conceptual: boolean; unmapped: number; onJump: (jump: Jump) => void }) {
  const { checks } = projection
  const loc = projection.files.reduce((sum, file) => sum + file.loc, 0)
  const shared = projection.graph.nodes.filter((node) => node.foundation).length
  const runtime = checks.cycles.runtime.length
  const typeOnly = checks.cycles.typeOnly.length
  return (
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
        {countOf(projection.modules.length - shared, conceptual ? "concept" : "module")}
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
  )
}
