import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@ui-sdk/react/drawer"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover"
import { Resizable, ResizableHandle, ResizablePanel, createResizableController } from "@ui-sdk/react/resizable"
import { Check, ChevronsUpDown, FileCode2, LayoutGrid, Menu, MessageSquarePlus, MessageSquareText, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react"
import type { ReviewDefinition } from "../types/review"
import { useMediaQuery } from "./behaviors/useTheme"
import { CommandPalette } from "./CommandPalette"
import { countOf } from "./count"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { FeedbackDrawer } from "./FeedbackDrawer"
import { CORE_PAGES, SUBSYSTEM_ICON } from "./pages/corePages"
import {
  ArchitecturePage,
  DecisionsPage,
  ImplicationsPage,
  JourneysPage,
  NotFound,
  OverviewPage,
  ProofPage,
  SubsystemPage,
} from "./pages/DefaultPages"
import { ReviewProvider, useReview, type EvidenceTarget } from "./ReviewContext"
import { orderSubsystemsByUncertainty } from "./reviewState"
import { goTo, HUB_HREF, reviewBase, routeHref, samePage, type Route } from "./router"
import { ThemeToggle } from "./ThemeToggle"
import "./ReviewShell.css"

const NARROW = "(max-width: 900px)"
const DEFAULT_EVIDENCE_WIDTH = 46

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
  const { route, href } = useReview()
  const current = samePage(route, to)
  return (
    <a className="lt-nav-link" href={href(to)} aria-current={current ? "page" : undefined} onClick={onNavigate}>
      {Icon && <Icon size={15} aria-hidden={true} />}
      <span className="lt-nav-label">{label}</span>
      {trailing}
    </a>
  )
}

function NavRail({ onNavigate }: { onNavigate?: () => void }) {
  const { review, reviewedCount, isSubsystemReviewed } = useReview()
  const pages = CORE_PAGES.filter((page) => page.available(review))
  const before = pages.filter((page) => page.id === "overview" || page.id === "implications" || page.id === "architecture" || page.id === "journeys")
  const after = pages.filter((page) => page.id === "decisions" || page.id === "proof")
  const orderedSubsystems = useMemo(() => orderSubsystemsByUncertainty(review.subsystems), [review.subsystems])
  return (
    <nav className="lt-nav" aria-label="Review">
      <ul>
        {before.map((page) => (
          <li key={page.id}>
            <NavLink to={page.route} label={page.label} icon={page.icon} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      {orderedSubsystems.length > 0 && (
        <>
          <p className="lt-nav-heading" id="lt-nav-subsystems">
            <span>Subsystems</span>
            <span className="lt-nav-count" data-rail-reviewed-count="">
              {reviewedCount} / {orderedSubsystems.length} reviewed
            </span>
          </p>
          <ul aria-labelledby="lt-nav-subsystems">
            {orderedSubsystems.map((subsystem) => {
              const reviewed = isSubsystemReviewed(subsystem.id)
              return (
                <li key={subsystem.id}>
                  <NavLink
                    to={{ page: "subsystem", id: subsystem.id }}
                    label={subsystem.label}
                    icon={SUBSYSTEM_ICON}
                    onNavigate={onNavigate}
                    trailing={
                      reviewed ? (
                        <span className="lt-nav-reviewed" data-subsystem-reviewed={subsystem.id} aria-label="Reviewed">
                          <Check size={13} aria-hidden="true" />
                        </span>
                      ) : subsystem.uncertainty === "high" ? (
                        <span className="lt-nav-uncertainty" data-subsystem-uncertainty="high" title="High authoring uncertainty" aria-label="High uncertainty" />
                      ) : undefined
                    }
                  />
                </li>
              )
            })}
          </ul>
        </>
      )}
      <ul className="lt-nav-group">
        {after.map((page) => (
          <li key={page.id}>
            <NavLink to={page.route} label={page.label} icon={page.icon} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      {(review.extraRoutes?.length ?? 0) > 0 && (
        <>
          <p className="lt-nav-heading" id="lt-nav-extra">
            This PR
          </p>
          <ul aria-labelledby="lt-nav-extra">
            {review.extraRoutes?.map((extra) => (
              <li key={extra.id}>
                <NavLink to={{ page: "extra", id: extra.id }} label={extra.label} icon={extra.icon} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  )
}

function ReviewName({ review }: { review: ReviewDefinition }) {
  return (
    <span className="lt-rail-repo" title={review.meta.repository}>
      {review.meta.repository.split("/").pop()} <span className="lt-rail-number">#{review.meta.pullRequest}</span>
    </span>
  )
}

/** Every review in a hub build, as links, so a modifier click opens one beside this one. */
function ReviewSwitcher({ reviews }: { reviews: ReviewDefinition[] }) {
  const { review } = useReview()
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
                  href={routeHref(reviewBase(item.id, false), { page: "overview" })}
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
function RailHeader({ reviews }: { reviews: ReviewDefinition[] | null }) {
  const { review } = useReview()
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

function MobileNav({ reviews }: { reviews: ReviewDefinition[] | null }) {
  const [open, setOpen] = useState(false)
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
        <NavRail onNavigate={() => setOpen(false)} />
      </DrawerContent>
    </Drawer>
  )
}

function TopBar({
  narrow,
  reviews,
  evidenceOpen,
  onEvidence,
  feedbackOpen,
  onFeedback,
}: {
  narrow: boolean
  reviews: ReviewDefinition[] | null
  evidenceOpen: boolean
  onEvidence: () => void
  feedbackOpen: boolean
  onFeedback: () => void
}) {
  const { review, notes } = useReview()
  const hunkCount = review.hunks?.length ?? 0
  const hasEvidence = hunkCount > 0 || (review.specimens?.length ?? 0) > 0
  const noteCount = notes.length
  const head = review.meta.headShort ?? review.meta.head.slice(0, 9)
  return (
    <header className="lt-topbar">
      {narrow && <MobileNav reviews={reviews} />}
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
        {hasEvidence && (
          <button
            type="button"
            className="lt-button"
            data-variant={evidenceOpen ? "solid" : undefined}
            onClick={onEvidence}
            aria-pressed={evidenceOpen}
            data-evidence-button=""
            aria-label={`Evidence, ${countOf(hunkCount, "code hunk")}`}
          >
            <FileCode2 aria-hidden="true" />
            {!narrow && <span>Evidence</span>}
            <span className="lt-count">{hunkCount}</span>
          </button>
        )}
        <ThemeToggle />
      </div>
    </header>
  )
}

function ReviewedKeyboardShortcut() {
  const { route, toggleSubsystemReviewed } = useReview()
  useEffect(() => {
    if (route.page !== "subsystem") return
    const subId = route.id
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (event.key !== "r") return
      const target = event.target as HTMLElement | null
      if (target && (target.matches("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
      if (document.querySelector('[role="dialog"][data-open], [data-note-composer]')) return
      event.preventDefault()
      toggleSubsystemReviewed(subId)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [route, toggleSubsystemReviewed])
  return null
}

function CurrentPage() {
  const { review, route } = useReview()
  const pages = review.pages ?? {}
  switch (route.page) {
    case "overview": {
      const Page = pages.overview ?? OverviewPage
      return <Page />
    }
    case "implications": {
      const Page = pages.implications ?? ImplicationsPage
      return <Page />
    }
    case "architecture": {
      const Page = pages.architecture ?? ArchitecturePage
      return <Page />
    }
    case "journeys": {
      const Page = pages.journeys ?? JourneysPage
      return <Page />
    }
    case "decisions": {
      const Page = pages.decisions ?? DecisionsPage
      return <Page />
    }
    case "proof": {
      const Page = pages.proof ?? ProofPage
      return <Page />
    }
    case "subsystem":
      return <SubsystemPage key={route.id} id={route.id} />
    case "extra": {
      const extra = review.extraRoutes?.find((item) => item.id === route.id)
      return extra ? <extra.component /> : <NotFound />
    }
  }
}

interface ReviewShellProps {
  review: ReviewDefinition
  route: Route
  /** Where this review's routes live, from reviewBase(). */
  base: string
  /** Every review in a hub build, for the switcher. Null in a standalone build. */
  reviews: ReviewDefinition[] | null
}

/**
 * The frame every review renders in: navigation rail, top bar, command
 * palette and evidence drawer around the current page. Pages come from the
 * review's data, its `pages` overrides and its `extraRoutes`.
 */
export function ReviewShell({ review, route, base, reviews }: ReviewShellProps) {
  const href = useCallback((to: Route) => routeHref(base, to), [base])
  const navigate = useCallback((to: Route, options?: { replace?: boolean }) => goTo(routeHref(base, to), options), [base])
  const narrow = useMediaQuery(NARROW)
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [resizer] = useState(() => createResizableController())
  const evidenceWidth = useRef(DEFAULT_EVIDENCE_WIDTH)
  const pageKey = route.page === "subsystem" || route.page === "extra" ? `${route.page}:${route.id}` : route.page

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pageKey])

  useEffect(() => {
    document.title = `${review.meta.title} · Review`
  }, [review])

  useEffect(() => {
    if (narrow) return
    if (evidence) resizer.setLayout([100 - evidenceWidth.current, evidenceWidth.current])
    else resizer.setLayout([100, 0])
  }, [evidence === null, narrow, resizer])

  const openEvidence = useCallback((target: EvidenceTarget) => setEvidence(target), [])
  const openFeedback = useCallback(() => setFeedbackOpen(true), [])

  return (
    <ReviewProvider review={review} route={route} href={href} navigate={navigate} openEvidence={openEvidence} onOpenFeedback={openFeedback}>
      <ReviewedKeyboardShortcut />
      <div className="lt-shell" data-narrow={narrow ? "" : undefined}>
        {!narrow && (
          <aside className="lt-rail">
            <div className="lt-rail-inner">
              <RailHeader reviews={reviews} />
              <NavRail />
            </div>
          </aside>
        )}
        <div className="lt-main">
          <TopBar
            narrow={narrow}
            reviews={reviews}
            evidenceOpen={evidence !== null}
            onEvidence={() => setEvidence(evidence ? null : { kind: "index" })}
            feedbackOpen={feedbackOpen}
            onFeedback={() => setFeedbackOpen((prev) => !prev)}
          />
          {narrow ? (
            <>
              <main className="lt-content" id="main">
                <CurrentPage />
              </main>
              <EvidenceDrawer target={evidence} onTargetChange={setEvidence} presentation="sheet" />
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
                <EvidenceDrawer target={evidence} onTargetChange={setEvidence} presentation="docked" />
              </ResizablePanel>
            </Resizable>
          )}
          <FeedbackDrawer open={feedbackOpen} onOpenChange={setFeedbackOpen} narrow={narrow} />
        </div>
      </div>
    </ReviewProvider>
  )
}
