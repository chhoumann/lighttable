import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@ui-sdk/react/drawer"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover"
import { Resizable, ResizableHandle, ResizablePanel, createResizableController } from "@ui-sdk/react/resizable"
import { Check, ChevronsUpDown, FileCode2, GraduationCap, Image, LayoutDashboard, LayoutGrid, Menu, MessageSquarePlus, MessageSquareText, Network, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react"
import type { LoadedReview } from "../types/ui"
import { useMediaQuery } from "./behaviors/useTheme"
import { CommandPalette } from "./CommandPalette"
import { countOf } from "./count"
import { evidenceStore } from "./evidenceStore"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { FeedbackDrawer } from "./FeedbackDrawer"
import { sectionAnchor } from "./narrative/Walkthrough"
import { QuizDrawer } from "./QuizDrawer"
import { BriefPage } from "./pages/BriefPage"
import { ArchitecturePage, JourneysPage } from "./pages/DefaultPages"
import { buildIndex, ReviewProvider, useNav, useNotes, usePacket, type EvidenceTarget, type ReviewNav } from "./ReviewContext"
import { goTo, HUB_HREF, reviewBase, routeHref, type Route } from "./router"
import { citedPages, evidenceCount, refTarget, resolveTarget, type DeeperPage } from "./viewRefs"
import { ThemeToggle } from "./ThemeToggle"
import "./ReviewShell.css"
import { shortSha } from "./code/anchors"

const NARROW = "(max-width: 900px)"
const DEFAULT_EVIDENCE_WIDTH = 46
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"
/** The findings list's anchor on the brief (BriefPage). */
const FINDINGS_ANCHOR = "br-findings"

/** Scrolls the brief to a section, smoothly unless the reader asked for less motion. The page's scroll-padding clears the top bar. */
function scrollToAnchor(anchor: string) {
  document.getElementById(anchor)?.scrollIntoView({ block: "start", behavior: window.matchMedia(REDUCED_MOTION).matches ? "auto" : "smooth" })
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

/** The brief's walkthrough sections and its findings, nested under Brief in the rail, with the one in view marked. */
function BriefContents({ onJump }: { onJump: (anchor: string) => void }) {
  const { review } = usePacket()
  const { route, href } = useNav()
  const sections = review.walkthrough ?? []
  const entries = useMemo(
    () => [
      ...sections.map((section) => ({ id: section.id, label: section.title, anchor: sectionAnchor(section.id) })),
      ...(review.findings.length > 0 ? [{ id: "findings", label: "Findings", anchor: FINDINGS_ANCHOR }] : []),
    ],
    [sections, review.findings.length],
  )
  const active = useActiveAnchor(
    entries.map((entry) => entry.anchor),
    route.page === "brief" && sections.length > 0,
  )
  if (sections.length === 0) return null
  const follow = (event: MouseEvent<HTMLAnchorElement>, anchor: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    onJump(anchor)
  }
  return (
    <ol className="lt-toc" aria-label="On this page" data-contents="">
      {entries.map((entry) => (
        <li key={entry.id}>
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
  // In-page selection, such as an open finding or a map node, stays the same page.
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

/** The brief and its contents, then only the pages the brief or a finding cites. */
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
        <span className="lt-rail-mark" aria-hidden="true" />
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
          <span className="lt-rail-mark" aria-hidden="true" />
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

function FeedbackButton({ feedbackOpen, onFeedback, narrow }: { feedbackOpen: boolean; onFeedback: () => void; narrow: boolean }) {
  const noteCount = useNotes().notes.length
  return (
    <button
      type="button"
      className="lt-button"
      data-variant={feedbackOpen ? "solid" : noteCount > 0 ? undefined : "ghost"}
      data-icon-only={noteCount === 0 ? "" : undefined}
      onClick={onFeedback}
      aria-pressed={feedbackOpen}
      data-feedback-button=""
      aria-label={noteCount > 0 ? `Review feedback, ${countOf(noteCount, "note")}` : "Review feedback"}
    >
      {noteCount > 0 ? <MessageSquareText aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />}
      {noteCount > 0 && !narrow && <span>Feedback</span>}
      {noteCount > 0 && (
        <span className="lt-count" data-feedback-count="">
          {noteCount}
        </span>
      )}
    </button>
  )
}

function TopBar({
  narrow,
  reviews,
  onJump,
  evidenceOpen,
  onEvidence,
  feedbackOpen,
  onFeedback,
  quizOpen,
  onQuiz,
}: {
  narrow: boolean
  reviews: LoadedReview[] | null
  onJump: (anchor: string) => void
  evidenceOpen: boolean
  onEvidence: () => void
  feedbackOpen: boolean
  onFeedback: () => void
  quizOpen: boolean
  onQuiz: () => void
}) {
  const { review } = usePacket()
  // Code, runs and data examples: what the drawer's index lists. Reviewer notes have their own button.
  const evidence = evidenceCount(review)
  const head = shortSha(review.meta.head)
  return (
    <header className="lt-topbar">
      {narrow && <MobileNav reviews={reviews} onJump={onJump} />}
      <div className="lt-topbar-title">
        <span className="lt-topbar-pr" title={review.meta.title}>
          {review.meta.title}
        </span>
        <span className="lt-sha" title={`${review.meta.base}..${review.meta.head}`}>
          {head}
        </span>
      </div>
      <div className="lt-topbar-actions">
        <CommandPalette />
        {(review.conceptMap?.length ?? 0) > 0 && (
          <button
            type="button"
            className="lt-button"
            data-variant={quizOpen ? "solid" : "ghost"}
            data-icon-only={narrow ? "" : undefined}
            onClick={onQuiz}
            aria-pressed={quizOpen}
            data-quiz-button=""
            aria-label="Quiz me on this PR"
          >
            <GraduationCap aria-hidden="true" />
            {!narrow && <span>Quiz me</span>}
          </button>
        )}
        <FeedbackButton feedbackOpen={feedbackOpen} onFeedback={onFeedback} narrow={narrow} />
        {evidence > 0 && (
          <button
            type="button"
            className="lt-button"
            data-variant={evidenceOpen ? "solid" : undefined}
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
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [quizOpen, setQuizOpen] = useState(false)
  const [resizer] = useState(() => createResizableController())
  const evidenceWidth = useRef(DEFAULT_EVIDENCE_WIDTH)

  const pendingAnchor = useRef<string | null>(null)
  const keepPlace = useRef(false)
  const findingId = route.page === "brief" ? route.findingId : undefined
  useEffect(() => {
    const section = pendingAnchor.current
    pendingAnchor.current = null
    const anchor = section ?? (findingId && `finding-${findingId}`)
    if (!anchor) {
      if (!keepPlace.current) window.scrollTo(0, 0)
      keepPlace.current = false
      return
    }
    if (section) scrollToAnchor(section)
    else document.getElementById(anchor)?.scrollIntoView({ block: "start" })
    // Lazy diagrams above the target can grow after mount; keep the target pinned until layout settles or the reader interacts.
    const main = document.getElementById("main")
    if (!main || typeof ResizeObserver === "undefined") return
    let lastHeight = main.scrollHeight
    const stop = () => {
      observer.disconnect()
      for (const name of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.removeEventListener(name, stop)
    }
    const observer = new ResizeObserver(() => {
      if (main.scrollHeight === lastHeight) return
      lastHeight = main.scrollHeight
      document.getElementById(anchor)?.scrollIntoView({ block: "start", behavior: "auto" })
    })
    observer.observe(main)
    for (const name of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.addEventListener(name, stop, { passive: true, once: true })
    return stop
  }, [route.page, findingId])

  useEffect(() => {
    document.title = `${review.meta.title} · Review`
  }, [review])

  // Docking or closing the drawer reflows the reading column, and closing can clamp the scroll before any effect runs.
  // So before the state changes, note where on screen the reader's place is: the control that opened the drawer while
  // it is in view, else whatever sits mid-column. Once the layout settles, scroll it back there.
  const docked = useRef(false)
  docked.current = !narrow && evidence !== null
  const trigger = useRef<Element | null>(null)
  const held = useRef<{ anchor: Element; top: number } | null>(null)
  const changeEvidence = useCallback(
    (next: EvidenceTarget | null, anchorEl?: Element) => {
      const main = document.getElementById("main")
      if (!narrow && main && (next !== null) !== docked.current) {
        if (next) {
          const opener = anchorEl ?? document.activeElement
          trigger.current = main.contains(opener) ? opener : null
        }
        const shown = trigger.current?.isConnected ? trigger.current.getBoundingClientRect() : null
        const column = main.getBoundingClientRect()
        const anchor = shown && shown.bottom > 0 && shown.top < window.innerHeight ? trigger.current : document.elementFromPoint(column.left + column.width / 2, window.innerHeight / 2)
        held.current = anchor && main.contains(anchor) ? { anchor, top: anchor.getBoundingClientRect().top } : null
      }
      setEvidence(next)
    },
    [narrow],
  )
  useLayoutEffect(() => {
    if (narrow) return
    if (evidence) resizer.setLayout([100 - evidenceWidth.current, evidenceWidth.current])
    else resizer.setLayout([100, 0])
    const place = held.current
    held.current = null
    if (place?.anchor.isConnected) window.scrollBy(0, place.anchor.getBoundingClientRect().top - place.top)
  }, [evidence === null, narrow, resizer])

  const nav = useMemo<ReviewNav>(() => {
    const resolve: ReviewNav["resolve"] = (ref, finding) => refTarget(ref, review, packet.index, finding)
    const go: ReviewNav["go"] = (target, anchorEl, options) => {
      const destination = resolveTarget(target, resolve)
      if (!destination) return
      if ("evidence" in destination) return changeEvidence(destination.evidence, anchorEl)
      if ("section" in destination) {
        const id = destination.section
        const anchor = review.walkthrough?.some((section) => section.id === id) ? sectionAnchor(id) : id
        if (route.page === "brief") return scrollToAnchor(anchor)
        pendingAnchor.current = anchor
        goTo(href({ page: "brief" }))
        return
      }
      const to = destination.route
      if (to.page === "brief" && to.findingId && to.findingId === findingId) {
        document.getElementById(`finding-${findingId}`)?.scrollIntoView({ block: "start" })
      }
      // Collapsing a routed row clears its hash in place.
      keepPlace.current = Boolean(options?.replace && findingId && to.page === "brief" && !to.findingId)
      goTo(href(to), options)
    }
    return {
      route, href, go, resolve,
      navigate: (to, options) => go(to, undefined, options),
      showSection: (section) => go({ section }),
      openEvidence: (evidence, anchorEl) => go({ evidence }, anchorEl),
      openFeedback: () => setFeedbackOpen(true),
    }
  }, [review, packet, route, href, findingId, changeEvidence])

  return (
    <ReviewProvider packet={packet} nav={nav}>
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
            feedbackOpen={feedbackOpen}
            onFeedback={() => setFeedbackOpen((prev) => !prev)}
            quizOpen={quizOpen}
            onQuiz={() => setQuizOpen((prev) => !prev)}
          />
          {narrow ? (
            <>
              <main className="lt-content" id="main">
                <CurrentPage />
              </main>
              <EvidenceDrawer target={evidence} onTargetChange={changeEvidence} presentation="sheet" />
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
                </main>
              </ResizablePanel>
              <ResizableHandle className="lt-evidence-handle" aria-label="Resize evidence drawer" disabled={!evidence} />
              <ResizablePanel id="lt-evidence" defaultSize={0} minSize={0} maxSize={65} className="lt-evidence-panel">
                <EvidenceDrawer target={evidence} onTargetChange={changeEvidence} presentation="docked" />
              </ResizablePanel>
            </Resizable>
          )}
          <FeedbackDrawer open={feedbackOpen} onOpenChange={setFeedbackOpen} narrow={narrow} />
          {(review.conceptMap?.length ?? 0) > 0 && <QuizDrawer open={quizOpen} onOpenChange={setQuizOpen} narrow={narrow} />}
        </div>
      </div>
    </ReviewProvider>
  )
}
