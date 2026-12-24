import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@ui-sdk/react/drawer"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover"
import { Resizable, ResizableHandle, ResizablePanel, createResizableController } from "@ui-sdk/react/resizable"
import { Check, ChevronsUpDown, FileCode2, Image, LayoutDashboard, LayoutGrid, Menu, Network, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react"
import type { LoadedReview } from "../types/ui"
import { useMediaQuery } from "./behaviors/useTheme"
import { CommandPalette } from "./CommandPalette"
import { countOf } from "./count"
import { evidenceStore } from "./evidenceStore"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { BRIEF_TITLE_ID, BriefPage } from "./pages/BriefPage"
import { ArchitecturePage, JourneysPage } from "./pages/DefaultPages"
import { ReviewProvider, useNav, usePacket, type EvidenceTarget, type ReviewNav } from "./ReviewContext"
import { goTo, HUB_HREF, reviewBase, routeHref, type Route } from "./router"
import { BRIEF_ANCHORS, buildIndex, citedPages, evidenceCount, refTarget, resolveTarget, sectionAnchor, type DeeperPage } from "./viewRefs"
import { ThemeToggle } from "./ThemeToggle"
import { Mark } from "./Typography"
import { FeedbackProvider } from "./feedback"
import { FeedbackDock } from "./FeedbackDock"
import "./ReviewShell.css"

const NARROW = "(max-width: 900px)"
const DEFAULT_EVIDENCE_WIDTH = 46
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

/**
 * Scrolls the brief to a section, smoothly unless the reader asked for less
 * motion. The page's scroll-padding clears the top bar. A target in a fold,
 * such as a routine call, opens with the folds around it.
 */
function scrollToAnchor(anchor: string) {
  const target = document.getElementById(anchor)
  for (let fold = target; fold; fold = fold.parentElement) if (fold instanceof HTMLDetailsElement) fold.open = true
  target?.scrollIntoView({ block: "start", behavior: window.matchMedia(REDUCED_MOTION).matches ? "auto" : "smooth" })
}

/**
 * Runs `restore` each time the reading column's height changes, until the
 * reader scrolls, taps, clicks or types, and returns the stop. Diagrams and
 * maps size themselves a frame after mount or a width change, so a place
 * held only once drifts when one of them sits above it.
 */
function holdWhileSettling(restore: () => void): () => void {
  const main = document.getElementById("main")
  if (!main || typeof ResizeObserver === "undefined") return () => {}
  const interactions = ["wheel", "touchstart", "pointerdown", "keydown"] as const
  let lastHeight = main.scrollHeight
  const observer = new ResizeObserver(() => {
    if (main.scrollHeight === lastHeight) return
    lastHeight = main.scrollHeight
    restore()
  })
  const stop = () => {
    observer.disconnect()
    for (const name of interactions) window.removeEventListener(name, stop)
  }
  observer.observe(main)
  for (const name of interactions) window.addEventListener(name, stop, { passive: true, once: true })
  return stop
}

/**
 * The anchor whose section the reader is in: the last one whose top has
 * passed a line a quarter of the way down the viewport, or null above the
 * first. Null when the brief is not showing.
 */
function useActiveAnchor(anchors: string[], enabled: boolean): string | null {
  const [active, setActive] = useState<string | null>(null)
  const key = anchors.join(" ")
  useEffect(() => {
    if (!enabled) {
      setActive(null)
      return
    }
    let frame = 0
    const update = () => {
      frame = 0
      const line = window.innerHeight * 0.25
      let current: string | null = null
      for (const anchor of anchors) {
        const top = document.getElementById(anchor)?.getBoundingClientRect().top
        if (top !== undefined && top <= line) current = anchor
      }
      setActive(current)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
    }
    // anchors is rebuilt each render; key is its content.
  }, [key, enabled])
  return active
}

/** The brief's groups and walkthrough sections, nested under Brief in the rail, with the one in view marked. */
function BriefContents({ onJump }: { onJump: (anchor: string) => void }) {
  const { review } = usePacket()
  const { route, href } = useNav()
  const sections = review.walkthrough ?? []
  const entries = useMemo(
    () => [
      ...(review.primers?.length ? [{ id: "primers", label: "Key concepts", anchor: BRIEF_ANCHORS.primers, depth: 0 }] : []),
      ...(sections.length ? [{ id: "walkthrough", label: "How it works", anchor: BRIEF_ANCHORS.walkthrough, depth: 0 }] : []),
      ...sections.map((section) => ({ id: section.id, label: section.title, anchor: sectionAnchor(section.id), depth: 1 })),
      ...(review.decisions?.length ? [{ id: "decisions", label: "Decisions", anchor: BRIEF_ANCHORS.decisions, depth: 0 }] : []),
      ...(review.openQuestions?.length ? [{ id: "questions", label: "Open questions", anchor: BRIEF_ANCHORS.questions, depth: 0 }] : []),
    ],
    [review, sections],
  )
  const active = useActiveAnchor(
    entries.map((entry) => entry.anchor),
    route.page === "brief" && entries.length > 0,
  )
  if (entries.length === 0) return null
  const follow = (event: MouseEvent<HTMLAnchorElement>, anchor: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    onJump(anchor)
  }
  return (
    <ol className="lt-toc" aria-label="On this page" data-contents="">
      {entries.map((entry) => (
        <li key={entry.id} data-depth={entry.depth || undefined}>
          <a
            className="lt-toc-link"
            href={href({ page: "brief" })}
            aria-current={active === entry.anchor ? "location" : undefined}
            onClick={(event) => follow(event, entry.anchor)}
            data-contents-link={entry.id}
          >
            {entry.label}
          </a>
        </li>
      ))}
    </ol>
  )
}

function NavLink({
  to,
  label,
  icon: Icon,
  trailing,
  onNavigate,
}: {
  to: Route
  label: string
  icon?: ComponentType<{ size?: number; "aria-hidden"?: boolean }>
  trailing?: ReactNode
  onNavigate?: () => void
}) {
  const { route, href } = useNav()
  // In-page selection, such as an open migration or a map node, stays the same page.
  const current = route.page === to.page
  return (
    <a className="lt-nav-link" href={href(to)} aria-current={current ? "page" : undefined} onClick={onNavigate}>
      {Icon && <Icon size={15} aria-hidden={true} />}
      <span className="lt-nav-label">{label}</span>
      {trailing}
    </a>
  )
}

const DEEPER_ICON: Record<DeeperPage["kind"], ComponentType<{ size?: number }>> = { architecture: Network, journeys: Image }

/** The brief and its contents, then only the pages the brief or the reading flow cites. */
function NavRail({ onNavigate, onJump }: { onNavigate?: () => void; onJump: (anchor: string) => void }) {
  const { review, index } = usePacket()
  const pages = useMemo(() => citedPages(review, index), [review, index])
  // One rail entry per page: the architecture page holds every map tab.
  const entries = pages.filter((page, i) => page.kind !== "architecture" || pages.findIndex((other) => other.kind === "architecture") === i)
  return (
    <nav className="lt-nav" aria-label="Review">
      <ul>
        <li>
          <NavLink to={{ page: "brief" }} label="Brief" icon={LayoutDashboard} onNavigate={onNavigate} />
          <BriefContents onJump={onJump} />
        </li>
      </ul>
      {entries.length > 0 && (
        <>
          <p className="lt-nav-heading" id="lt-nav-deeper">
            Go deeper
          </p>
          <ul aria-labelledby="lt-nav-deeper">
            {entries.map((page) => (
              <li key={page.key}>
                <NavLink
                  to={page.kind === "architecture" ? { page: "architecture" } : page.route}
                  label={page.kind === "architecture" ? "Architecture" : "Screens"}
                  icon={DEEPER_ICON[page.kind]}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  )
}

function ReviewName({ review }: { review: LoadedReview }) {
  return (
    <span className="lt-rail-repo" title={review.meta.repository}>
      {review.meta.repository.split("/").pop()} <span className="lt-rail-number">#{review.meta.pullRequest}</span>
    </span>
  )
}

/** Every review in a hub build, as links, so a modifier click opens one beside this one. */
function ReviewSwitcher({ reviews }: { reviews: LoadedReview[] }) {
  const { review } = usePacket()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="lt-switcher" data-review-switcher="" aria-label={`Switch review, showing ${review.meta.repository} #${review.meta.pullRequest}`}>
        <Mark />
        <ReviewName review={review} />
        <ChevronsUpDown className="lt-switcher-chevron" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="lt-switcher-pop" side="bottom" align="start" sideOffset={6} collisionPadding={12} data-review-switcher-list="">
        <PopoverTitle className="lt-visually-hidden">Reviews</PopoverTitle>
        <a className="lt-switcher-item lt-switcher-hub" href={HUB_HREF} onClick={close}>
          <LayoutGrid aria-hidden="true" />
          <span className="lt-switcher-title">All reviews</span>
        </a>
        <ul className="lt-switcher-list">
          {reviews.map((item) => {
            const current = item.id === review.id
            return (
              <li key={item.id}>
                <a
                  className="lt-switcher-item"
                  href={routeHref(reviewBase(item.id, false), { page: "brief" })}
                  aria-current={current ? "page" : undefined}
                  onClick={close}
                  data-review-link={item.id}
                >
                  <span className="lt-switcher-text">
                    <span className="lt-switcher-repo">
                      {item.meta.repository} #{item.meta.pullRequest}
                    </span>
                    <span className="lt-switcher-title">{item.meta.title}</span>
                  </span>
                  {current && <Check className="lt-switcher-check" aria-hidden="true" />}
                </a>
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** The review's name, or in a hub build the switcher between reviews. */
function RailHeader({ reviews }: { reviews: LoadedReview[] | null }) {
  const { review } = usePacket()
  return (
    <div className="lt-rail-head">
      {reviews ? (
        <ReviewSwitcher reviews={reviews} />
      ) : (
        <>
          <Mark />
          <ReviewName review={review} />
        </>
      )}
    </div>
  )
}

function MobileNav({ reviews, onJump }: { reviews: LoadedReview[] | null; onJump: (anchor: string) => void }) {
  const [open, setOpen] = useState(false)
  const jump = (anchor: string) => {
    setOpen(false)
    onJump(anchor)
  }
  return (
    <Drawer open={open} onOpenChange={setOpen} side="left">
      <DrawerTrigger className="lt-button lt-menu-button" data-variant="ghost" data-icon-only="" aria-label="Open navigation">
        <Menu aria-hidden="true" />
      </DrawerTrigger>
      <DrawerBackdrop className="lt-nav-backdrop" />
      <DrawerContent className="lt-nav-sheet">
        <div className="lt-nav-sheet-head">
          <DrawerTitle className="lt-visually-hidden">Navigation</DrawerTitle>
          <RailHeader reviews={reviews} />
          <DrawerClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close navigation">
            <X aria-hidden="true" />
          </DrawerClose>
        </div>
        <NavRail onNavigate={() => setOpen(false)} onJump={jump} />
      </DrawerContent>
    </Drawer>
  )
}

/** True while the brief's own title is still below the top bar, so the bar need not repeat it. */
function useTitleInView(enabled: boolean): boolean {
  const [inView, setInView] = useState(enabled)
  useLayoutEffect(() => {
    const title = enabled ? document.getElementById(BRIEF_TITLE_ID) : null
    if (!title) return setInView(false)
    const bar = document.querySelector<HTMLElement>(".lt-topbar")!.offsetHeight
    setInView(title.getBoundingClientRect().bottom > bar)
    const observer = new IntersectionObserver(([entry]) => setInView(entry!.isIntersecting), { rootMargin: `-${bar}px 0px 0px 0px` })
    observer.observe(title)
    return () => observer.disconnect()
  }, [enabled])
  return inView
}

/** The change's title once the page has scrolled past its own, then search, the evidence drawer and the theme. */
function TopBar({ narrow, reviews, onJump, evidenceOpen, onEvidence }: { narrow: boolean; reviews: LoadedReview[] | null; onJump: (anchor: string) => void; evidenceOpen: boolean; onEvidence: () => void }) {
  const { review } = usePacket()
  // Code, runs, data examples and trace excerpts: what the drawer's index lists.
  const evidence = evidenceCount(review)
  const { page } = useNav().route
  const atTitle = useTitleInView(page === "brief")
  return (
    <header className="lt-topbar" data-over={narrow ? undefined : page} data-at-title={atTitle ? "" : undefined}>
      {narrow && (
        <>
          <MobileNav reviews={reviews} onJump={onJump} />
          <Mark />
        </>
      )}
      <div className="lt-topbar-title">
        <span className="lt-topbar-change" title={review.meta.title}>
          {review.meta.title}
        </span>
        {narrow && (
          <span className="lt-topbar-name">
            <ReviewName review={review} />
          </span>
        )}
      </div>
      <div className="lt-topbar-actions">
        <CommandPalette />
        {evidence > 0 && (
          <button
            type="button"
            className="lt-button"
            data-variant="ghost"
            onClick={onEvidence}
            aria-pressed={evidenceOpen}
            data-evidence-button=""
            aria-label={`Evidence, ${countOf(evidence, "item")}`}
          >
            <FileCode2 aria-hidden="true" />
            {!narrow && <span>Evidence</span>}
            <span className="lt-count" data-evidence-count="">
              {evidence}
            </span>
          </button>
        )}
        <ThemeToggle />
      </div>
    </header>
  )
}

function CurrentPage() {
  const { route } = useNav()
  switch (route.page) {
    case "brief":
      return <BriefPage />
    case "architecture":
      return <ArchitecturePage />
    case "journeys":
      return <JourneysPage />
    default:
      route satisfies never
      return null
  }
}

interface ReviewShellProps {
  review: LoadedReview
  route: Route
  /** Where this review's routes live, from reviewBase(). */
  base: string
  /** Every review in a hub build, for the switcher. Null in a standalone build. */
  reviews: LoadedReview[] | null
}

/**
 * The frame every review renders in: navigation rail, top bar, command
 * palette and evidence drawer around the current page. Pages come from the
 * review's data.
 */
export function ReviewShell({ review, route, base, reviews }: ReviewShellProps) {
  const href = useCallback((to: Route) => routeHref(base, to), [base])
  const packet = useMemo(() => ({ review, index: buildIndex(review), files: evidenceStore(review) }), [review])
  const narrow = useMediaQuery(NARROW)
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null)
  const [resizer] = useState(() => createResizableController())
  const evidenceWidth = useRef(DEFAULT_EVIDENCE_WIDTH)

  const pendingAnchor = useRef<string | null>(null)
  useEffect(() => {
    const anchor = pendingAnchor.current
    pendingAnchor.current = null
    if (!anchor) {
      window.scrollTo(0, 0)
      return
    }
    scrollToAnchor(anchor)
    return holdWhileSettling(() => document.getElementById(anchor)?.scrollIntoView({ block: "start", behavior: "auto" }))
  }, [route.page])

  useEffect(() => {
    document.title = `${review.meta.title} - Review`
  }, [review])

  // Docking or closing the drawer reflows the reading column, and closing can clamp the scroll before any effect runs.
  // So before the state changes, note where on screen the reader's place is: the control that opened the drawer while
  // it is in view, else whatever sits mid-column. Once the layout settles, scroll it back there.
  const docked = useRef(false)
  docked.current = !narrow && evidence !== null
  const shownEvidence = useRef(evidence)
  shownEvidence.current = evidence
  const trigger = useRef<Element | null>(null)
  const held = useRef<{ anchor: Element; top: number } | null>(null)
  // A link followed from inside the drawer keeps one way back: what the drawer showed, where its body was scrolled,
  // and the control that was followed. Any other change of the drawer drops it.
  const [origin, setOrigin] = useState<{ target: EvidenceTarget; top: number; control: string | null } | null>(null)
  const returning = useRef<{ top: number; control: string | null } | null>(null)
  const changeEvidence = useCallback(
    (next: EvidenceTarget | null, anchorEl?: Element) => {
      const main = document.getElementById("main")
      const opening = next !== null && shownEvidence.current === null
      if (opening) {
        const opener = anchorEl ?? document.activeElement
        trigger.current = main?.contains(opener) ? opener : null
      }
      if (!narrow && main && (next !== null) !== docked.current) {
        const shown = trigger.current?.isConnected ? trigger.current.getBoundingClientRect() : null
        const column = main.getBoundingClientRect()
        const anchor = shown && shown.bottom > 0 && shown.top < window.innerHeight ? trigger.current : document.elementFromPoint(column.left + column.width / 2, window.innerHeight / 2)
        held.current = anchor && main.contains(anchor) ? { anchor, top: anchor.getBoundingClientRect().top } : null
      }
      const drawer = document.querySelector("[data-evidence-drawer]")
      const current = shownEvidence.current
      if (next && current && anchorEl && drawer?.contains(anchorEl)) {
        const name = anchorEl.getAttribute("data-lt-anchor")
        setOrigin({ target: current, top: drawer.querySelector(".ev-body")?.scrollTop ?? 0, control: name && `[data-evidence-drawer] [data-lt-anchor="${name}"]` })
      } else setOrigin(null)
      setEvidence(next)
    },
    [narrow],
  )
  const backToOrigin = origin
    ? () => {
        returning.current = { top: origin.top, control: origin.control }
        setOrigin(null)
        setEvidence(origin.target)
      }
    : undefined
  // Back puts the drawer's content, its scroll and the followed control's focus back as they were.
  useLayoutEffect(() => {
    const back = returning.current
    returning.current = null
    if (!back) return
    const body = document.querySelector<HTMLElement>("[data-evidence-drawer] .ev-body")
    if (body) body.scrollTop = back.top
    if (!back.control) return
    // A trigger can render its element again once its popover connects, so focus lands after that frame.
    const control = back.control
    const focus = () => document.querySelector<HTMLElement>(control)?.focus({ preventScroll: true })
    focus()
    const frame = requestAnimationFrame(focus)
    return () => cancelAnimationFrame(frame)
  }, [evidence])
  useLayoutEffect(() => {
    // Closing gives focus back to what opened the drawer, without scrolling to it.
    if (!evidence && trigger.current instanceof HTMLElement && trigger.current.isConnected) trigger.current.focus({ preventScroll: true })
    if (narrow) return
    if (evidence) resizer.setLayout([100 - evidenceWidth.current, evidenceWidth.current])
    else resizer.setLayout([100, 0])
    const place = held.current
    held.current = null
    if (!place?.anchor.isConnected) return
    const restore = () => {
      if (place.anchor.isConnected) window.scrollBy(0, place.anchor.getBoundingClientRect().top - place.top)
    }
    restore()
    return holdWhileSettling(restore)
  }, [evidence === null, narrow, resizer])

  const nav = useMemo<ReviewNav>(() => {
    const resolve: ReviewNav["resolve"] = (ref) => refTarget(ref, review, packet.index)
    const go: ReviewNav["go"] = (target, anchorEl, options) => {
      const destination = resolveTarget(target, resolve)
      if (!destination) return
      if ("evidence" in destination) return changeEvidence(destination.evidence, anchorEl)
      if ("anchor" in destination) {
        if (route.page === "brief") return scrollToAnchor(destination.anchor)
        pendingAnchor.current = destination.anchor
        goTo(href({ page: "brief" }))
        return
      }
      goTo(href(destination.route), options)
    }
    return {
      route, href, go, resolve,
      navigate: (to, options) => go(to, undefined, options),
      showSection: (anchor) => go({ anchor }),
      openEvidence: (evidence, anchorEl) => go({ evidence }, anchorEl),
    }
  }, [review, packet, route, href, changeEvidence])

  return (
    <ReviewProvider packet={packet} nav={nav}>
      <FeedbackProvider key={review.id} review={review}>
        <div className="lt-shell" data-narrow={narrow ? "" : undefined}>
          {!narrow && (
            <aside className="lt-rail">
              <div className="lt-rail-inner">
                <RailHeader reviews={reviews} />
                <NavRail onJump={nav.showSection} />
              </div>
            </aside>
          )}
          <div className="lt-main">
            <TopBar
              narrow={narrow}
              reviews={reviews}
              onJump={nav.showSection}
              evidenceOpen={evidence !== null}
              onEvidence={() => changeEvidence(evidence ? null : { kind: "index" })}
            />
            {narrow ? (
              <>
                <main className="lt-content" id="main">
                  <CurrentPage />
                  <FeedbackDock />
                </main>
                <EvidenceDrawer target={evidence} onTargetChange={changeEvidence} presentation="sheet" onBack={backToOrigin} />
              </>
            ) : (
              <Resizable
                className="lt-workspace"
                controller={resizer}
                data-evidence-open={evidence ? "" : undefined}
                onLayoutCommit={(layout) => {
                  const width = layout[1] ?? 0
                  if (width > 0) evidenceWidth.current = width
                }}
              >
                <ResizablePanel id="lt-content" defaultSize={100} minSize={35} className="lt-content-panel">
                  <main className="lt-content" id="main">
                    <CurrentPage />
                    <FeedbackDock />
                  </main>
                </ResizablePanel>
                <ResizableHandle className="lt-evidence-handle" aria-label="Resize evidence drawer" disabled={!evidence} />
                <ResizablePanel id="lt-evidence" defaultSize={0} minSize={0} maxSize={65} className="lt-evidence-panel">
                  <EvidenceDrawer target={evidence} onTargetChange={changeEvidence} presentation="docked" onBack={backToOrigin} />
                </ResizablePanel>
              </Resizable>
            )}
          </div>
        </div>
      </FeedbackProvider>
    </ReviewProvider>
  )
}
