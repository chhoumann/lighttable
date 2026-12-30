import { FileSearch, Menu, Moon, Sun } from "lucide-react"
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Bundle, Status } from "../model.ts"
import { decodeText } from "../text.ts"
import { LtContext, type Anchor, type Content } from "./context"
import { FeedbackBar } from "./FeedbackBar"
import { components } from "./prose"
import { INDEX, ProvenanceDrawer } from "./ProvenanceDrawer"
import { useTheme } from "./theme"

export const Article = memo(function Article({ document: Document }: { document: Content }) {
  return <article className="lt-article"><Document components={components} /></article>
})

/** A sheet and a loupe over its corner. Where the loupe covers the sheet the two trade places, so the overlap shows as light. */
const Mark = () => (
  <svg className="lt-mark" viewBox="0 0 16 16" aria-hidden="true">
    <path fillRule="evenodd" d="M1 1h8v12H1zM10 5a5 5 0 1 0 0 10a5 5 0 0 0 0-10z" />
    <path opacity={0.38} d="M9 5.1A5 5 0 0 0 6 13h3z" />
  </svg>
)

/** Follows the reader: the section whose heading a link brought to rest under the bar, else the last one to pass the upper third. */
function useReading(bundle: Bundle) {
  const [active, setActive] = useState<string>()
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const bar = document.querySelector(".lt-top")!.getBoundingClientRect().bottom
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2 && scrollY > 0
      const heads = bundle.toc.filter((item) => item.depth === 2 || item.depth === 3).map(({ id }) => ({ id, top: document.getElementById(id)?.getBoundingClientRect().top ?? Infinity }))
      const rested = heads.find(({ top }) => top >= bar && top < bar + 48)
      const passed = heads.filter(({ top }) => top < (atEnd ? innerHeight : bar + innerHeight * 0.33))
      setActive((!atEnd && rested ? rested : passed.at(-1) ?? heads[0])?.id)
    }
    const later = () => { frame ||= requestAnimationFrame(read) }
    read()
    window.addEventListener("scroll", later, { passive: true })
    window.addEventListener("resize", later)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", later)
      window.removeEventListener("resize", later)
    }
  }, [bundle])
  return active
}

/** Shown only after a replay that moved something: how many claims on the page no longer hold as captured, and a way to walk through exactly those. */
function Moved({ bundle, open }: { bundle: Bundle; open: (ref: string, from: Element) => void }) {
  const cited = (status: Status) => [...document.querySelectorAll<HTMLElement>(`.lt-article [data-claim="${status}"]`)]
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({})
  const [turns, setTurns] = useState<Partial<Record<Status, number>>>({})
  const lit = useRef<Animation>(undefined)
  useLayoutEffect(() => setCounts({ stale: cited("stale").length, changed: cited("changed").length }), [])
  const jump = (status: Status, captures: string[], from: Element) => {
    const claims = cited(status)
    const turn = turns[status] ?? 0
    setCounts({ ...counts, [status]: claims.length })
    setTurns({ ...turns, [status]: turn + 1 })
    // Nothing on the page cites the moved evidence, so show the evidence itself.
    if (!claims.length) return open(`lt:${captures[turn % captures.length]!}`, from)
    const claim = claims[turn % claims.length]!
    for (let fold = claim.closest("details"); fold; fold = fold.parentElement!.closest("details")) fold.open = true
    claim.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    const [bright, gone] = [{ background: "var(--lt-changed-soft)", outline: "2px solid var(--ring)" }, { background: "transparent", outline: "2px solid transparent" }]
    // Two claims can share a line, so only the one meant is lit.
    lit.current?.cancel()
    lit.current = claim.animate([bright, { ...bright, offset: 0.6 }, gone], { duration: 2400 })
  }
  return (["stale", "changed"] as const).map((status) => {
    const captures = Object.entries(bundle.replay).filter(([, item]) => item.status === status).map(([id]) => id)
    if (!captures.length) return null
    const count = counts[status] || captures.length
    const turn = turns[status]
    return (
      <button key={status} type="button" className="lt-button lt-jump" aria-label={`Next ${status} claim, ${turn ? `${((turn - 1) % count) + 1} of ` : ""}${count} ${status}`} onClick={(event) => jump(status, captures, event.currentTarget)}><span className="lt-status" data-status={status}>{turn ? `${((turn - 1) % count) + 1} of ${count}` : count} <span>{status}</span></span></button>
    )
  })
}

/** What a note on this place in the article is about: the figure it is in, else the heading above it. */
function anchorOf(article: Element, place: Node): Anchor {
  const heading = [...article.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id]")].findLast((item) => item.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING || item.contains(place))
  const figure = (place instanceof Element ? place : place.parentElement)?.closest(".lt-figure")
  // A figure without a title follows a heading that names it.
  const name = figure?.querySelector(".lt-figure-title") ?? heading
  return { id: (figure ?? heading)?.id ?? "", label: name?.textContent ?? "Selected text" }
}

/** Where the page ends in the window: at the evidence that stands along its foot, or at the window's own. */
function footOfPage(): number {
  const drawer = document.querySelector<HTMLElement>(".lt-drawer[data-open]")
  return drawer?.offsetLeft === 0 ? drawer.offsetTop : innerHeight
}

/** Offers a note on the text the reader has selected. */
function SelectionNote({ note }: { note: (anchor: Anchor) => void }) {
  const [at, setAt] = useState<{ box: DOMRect; anchor: Anchor }>()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const changed = () => {
      const selection = getSelection()
      const quote = selection?.toString().trim() ?? ""
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
      const article = document.querySelector(".lt-article")
      if (!range || quote.length < 2 || !article?.contains(range.commonAncestorContainer)) return setAt(undefined)
      setAt({ box: range.getBoundingClientRect(), anchor: { ...anchorOf(article, range.startContainer), quote: quote.slice(0, 400) } })
    }
    document.addEventListener("selectionchange", changed)
    return () => document.removeEventListener("selectionchange", changed)
  }, [])
  // Under the selection, or over it where the page ends first. One too tall for either has the offer at the foot.
  useLayoutEffect(() => {
    if (!at) return
    const { offsetWidth: width, offsetHeight: height, style } = button.current!
    const { left, top, right, bottom } = at.box
    const head = document.querySelector(".lt-top")!.getBoundingClientRect().bottom + 8
    const foot = Math.max(head, footOfPage() - 8 - height)
    const over = top - 8 - height
    style.top = `${bottom + 8 <= foot ? Math.max(head, bottom + 8) : over >= head ? Math.min(foot, over) : foot}px`
    style.left = `${Math.max(8, Math.min(document.documentElement.clientWidth - 8 - width, (left + right - width) / 2))}px`
  }, [at])
  if (!at) return null
  // mousedown would clear the selection before the click lands.
  return <button type="button" ref={button} className="lt-button lt-selection-note" onMouseDown={(event) => event.preventDefault()} onClick={() => { note(at.anchor); getSelection()?.removeAllRanges() }}>Add note</button>
}

const topOf = (item: Element) => item.getBoundingClientRect().top

/**
 * Keeps an element where `at` says, and again after every change of height until the reader moves on: drawings measure
 * themselves and draw again, each when it gets to it, and fonts and frames come later still. Returns the way to let go.
 */
function keepAt(element: Element, at: () => number): () => void {
  const settle = () => { if (element.isConnected) scrollBy({ top: topOf(element) - at(), behavior: "instant" }) }
  settle()
  const observer = new ResizeObserver(settle)
  observer.observe(document.querySelector(".lt-article")!)
  const moves = ["wheel", "touchmove", "keydown", "pointerdown"]
  const release = () => {
    observer.disconnect()
    for (const move of moves) window.removeEventListener(move, release, { capture: true })
  }
  for (const move of moves) window.addEventListener(move, release, { passive: true, capture: true })
  return release
}

/** Where what the reader clicked comes to rest once the drawer is open: where it was, unless the drawer is there, or its panel would be out of sight with room above the drawing to spare. */
function besideDrawer(from: Element, top: number): number {
  // On a phone the drawer covers the page until it is closed.
  const scrim = document.querySelector(".lt-scrim[data-open]")
  if (scrim && getComputedStyle(scrim).pointerEvents === "auto") return top
  const bar = document.querySelector(".lt-top")!.getBoundingClientRect().bottom
  const foot = footOfPage()
  const box = from.getBoundingClientRect()
  let rest = Math.min(top, foot - box.height - 16)
  const figure = from.closest(".lt-map-body")
  const panel = figure?.querySelector("section.lt-inspector[data-docked]")
  if (figure && panel) rest -= Math.max(0, Math.min(panel.getBoundingClientRect().bottom + rest - box.top + 16 - foot, topOf(figure) + rest - box.top - bar - 8))
  return Math.max(rest, Math.min(top, bar + 16))
}

export function Shell({ bundle, document: Document }: { bundle: Bundle; document: Content }) {
  const [theme, setTheme] = useTheme()
  const [source, setSource] = useState<string>()
  const [draft, setDraft] = useState<Anchor | null>(null)
  const [menu, setMenu] = useState(false)
  const active = useReading(bundle)
  const trigger = useRef<Element>(undefined)
  // Beside the open drawer the page is narrower and wraps anew, so what the reader clicked is held where it was.
  const held = useRef<{ from: Element; top: number; rest: number }>(undefined)
  const open = useCallback((ref: string, from: Element) => {
    if (!from.closest(".lt-drawer")) {
      trigger.current = from
      // A panel moves with the window, so from there it is the part the panel is about that has a place.
      const placed = from.closest(".lt-inspector")?.closest("figure")?.querySelector("[data-picked]") ?? from
      held.current = placed.closest(".lt-top") ? undefined : { from: placed, top: topOf(placed), rest: topOf(placed) }
    }
    setSource(ref)
  }, [])
  // One context value for the page's life, so opening the drawer re-renders no figure and moves nothing in one.
  const [context] = useState(() => ({ bundle, note: setDraft, open }))
  const close = useCallback(() => {
    // Back to where it was before, or to where the reader has moved it since.
    if (held.current && Math.abs(topOf(held.current.from) - held.current.rest) > 4) held.current.top = topOf(held.current.from)
    setSource(undefined)
    ;(trigger.current as HTMLElement | undefined)?.focus({ preventScroll: true })
  }, [])
  const isOpen = source !== undefined
  useLayoutEffect(() => {
    const place = held.current
    if (!place) return
    return keepAt(place.from, () => (place.rest = isOpen ? besideDrawer(place.from, place.top) : place.top))
  }, [isOpen])
  useEffect(() => {
    if (!source && !menu) return
    const pressed = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (menu) setMenu(false)
      else close()
    }
    window.addEventListener("keydown", pressed)
    return () => window.removeEventListener("keydown", pressed)
  }, [source, menu, close])
  // The browser looked for the hash's target before this page had one, and the drawings above it have yet to find their height.
  useEffect(() => {
    const target = document.getElementById(decodeText(location.hash.slice(1)))
    if (target) return keepAt(target, () => parseFloat(getComputedStyle(target).scrollMarginTop))
  }, [])
  const contents = bundle.toc.filter((item) => item.depth === 2 || item.depth === 3)
  const captures = Object.keys(bundle.captures).length
  return (
    <LtContext value={context}>
      <div className="lt-shell" data-evidence={isOpen || undefined}>
        <header className="lt-top">
          <a className="lt-brand" href="#" onClick={() => setMenu(false)}><Mark /><span>{bundle.title}</span></a>
          {contents.length > 0 && <button type="button" className="lt-button lt-menu" aria-label="Contents" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu aria-hidden="true" /><span>{contents.find((item) => item.id === active)?.text ?? "Contents"}</span></button>}
          <Moved bundle={bundle} open={open} />
          {captures > 0 && <button type="button" className="lt-button" aria-label={`Evidence, ${captures} captures`} onClick={(event) => (source === INDEX ? close() : open(INDEX, event.currentTarget))}><FileSearch aria-hidden="true" /><span>Evidence</span> <small>{captures}</small></button>}
          <FeedbackBar bundle={bundle} draft={draft} setDraft={setDraft} />
          <button type="button" className="lt-button" aria-label={`Use the ${theme === "dark" ? "light" : "dark"} theme`} data-theme-toggle="" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}</button>
        </header>
        <nav className="lt-rail" data-open={menu || undefined} aria-label="Contents">
          <ol>{contents.map((item) => <li key={item.id} data-depth={item.depth}><a href={`#${item.id}`} aria-current={active === item.id ? "location" : undefined} onClick={() => setMenu(false)}>{item.text}</a></li>)}</ol>
        </nav>
        {menu && <div className="lt-scrim" data-menu="" onClick={() => setMenu(false)} />}
        <main><Article document={Document} /></main>
        <SelectionNote note={setDraft} />
        <div className="lt-scrim" data-open={source ? "" : undefined} onClick={close} />
        <ProvenanceDrawer source={source} close={close} browse={() => setSource(INDEX)} />
      </div>
    </LtContext>
  )
}
