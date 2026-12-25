import { FileSearch, Menu, Moon, Sun } from "lucide-react"
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { shortSha, type Bundle, type Status } from "../model.ts"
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

/** Follows the reader: the section whose heading last passed under the top bar, and whether the page still shows its own title. */
function useReading(bundle: Bundle) {
  const [active, setActive] = useState<string>()
  const [titled, setTitled] = useState(true)
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const line = (document.querySelector(".lt-bars")?.getBoundingClientRect().bottom ?? 0) + 48
      const tops = bundle.toc.map((item) => ({ item, top: document.getElementById(item.id)?.getBoundingClientRect().top ?? Infinity }))
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2 && scrollY > 0
      const passed = tops.filter(({ item, top }) => item.depth > 1 && item.depth < 4 && top < (atEnd ? innerHeight : line))
      setActive(passed.at(-1)?.item.id)
      const title = tops.find(({ item }) => item.depth === 1)
      setTitled(title ? title.top > 0 : scrollY < 40)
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
  return { active, titled }
}

/** Shown only after a replay: what still holds at the newer commit, and a way to walk the claims that do not. */
function ReplayBar({ bundle, open }: { bundle: Bundle; open: (ref: string, from: Element) => void }) {
  const at = useRef<Record<string, number>>({})
  const results = Object.entries(bundle.replay)
  if (!results.length) return null
  const of = (status: Status) => results.filter(([, item]) => item.status === status)
  const jump = (status: Status, from: Element) => {
    const claims = [...document.querySelectorAll<HTMLElement>(`.lt-article [data-claim="${status}"]`)]
    const turn = at.current[status] ?? 0
    at.current[status] = turn + 1
    // Nothing on the page cites the moved evidence, so show the evidence itself.
    if (!claims.length) return open(`lt:${of(status)[turn % of(status).length]![0]}`, from)
    const claim = claims[turn % claims.length]!
    claim.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    claim.animate([{ outline: "2px solid var(--ring)", outlineOffset: "4px" }, { outline: "2px solid transparent", outlineOffset: "4px" }], { duration: 1800, easing: "ease-in" })
  }
  return (
    <div className="lt-replay-bar" role="status" aria-label="Replay">
      <span><span>Replayed at </span>{[...new Set(results.map(([, item]) => shortSha(item.targetSha)))].map((sha) => <code key={sha}>{sha}</code>)}</span>
      {(["fresh", "changed", "stale"] as const).map((status) => <span key={status} className="lt-status" data-status={status}>{of(status).length} {status}</span>)}
      <span className="lt-jumps">{(["stale", "changed"] as const).map((status) => of(status).length > 0 && <button key={status} type="button" onClick={(event) => jump(status, event.currentTarget)}>Next {status}</button>)}</span>
    </div>
  )
}

/** Offers a note on the text the reader has selected. */
function SelectionNote({ note }: { note: (anchor: Anchor) => void }) {
  const [at, setAt] = useState<{ x: number; y: number; anchor: Anchor }>()
  useEffect(() => {
    const changed = () => {
      const selection = getSelection()
      const quote = selection?.toString().trim() ?? ""
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
      const article = document.querySelector(".lt-article")
      if (!range || quote.length < 2 || !article?.contains(range.commonAncestorContainer)) return setAt(undefined)
      const box = range.getBoundingClientRect()
      const heading = [...article.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id]")].findLast((item) => item.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING || item.contains(range.startContainer))
      setAt({ x: Math.min(innerWidth - 60, Math.max(60, box.left + box.width / 2)), y: box.bottom + 8, anchor: { id: heading?.id ?? "", label: heading?.textContent ?? "Selected text", quote: quote.slice(0, 400) } })
    }
    document.addEventListener("selectionchange", changed)
    return () => document.removeEventListener("selectionchange", changed)
  }, [])
  if (!at) return null
  // mousedown would clear the selection before the click lands.
  return <button type="button" className="lt-button lt-selection-note" style={{ left: at.x, top: at.y }} onMouseDown={(event) => event.preventDefault()} onClick={() => { note(at.anchor); getSelection()?.removeAllRanges() }}>Add note</button>
}

export function Shell({ bundle, document: Document }: { bundle: Bundle; document: Content }) {
  const [theme, setTheme] = useTheme()
  const [source, setSource] = useState<string>()
  const [draft, setDraft] = useState<Anchor | null>(null)
  const [menu, setMenu] = useState(false)
  const { active, titled } = useReading(bundle)
  const bars = useRef<HTMLDivElement>(null)
  // The bars wrap on a narrow page, so a heading a link leads to stops below what they measure and not a guess.
  useLayoutEffect(() => {
    const measure = () => document.documentElement.style.setProperty("--lt-bars", `${bars.current!.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bars.current!)
    return () => observer.disconnect()
  }, [])
  const trigger = useRef<Element>(undefined)
  const open = useCallback((ref: string, from: Element) => {
    if (!from.closest(".lt-drawer")) trigger.current = from
    setSource(ref)
  }, [])
  // One context value for the page's life, so opening the drawer re-renders no figure and moves nothing in one.
  const [context] = useState(() => ({ bundle, note: setDraft, open }))
  const close = useCallback(() => {
    setSource(undefined)
    ;(trigger.current as HTMLElement | undefined)?.focus({ preventScroll: true })
  }, [])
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
  // The browser looked for the hash's target before this page had one.
  useEffect(() => document.getElementById(decodeText(location.hash.slice(1)))?.scrollIntoView(), [])
  const contents = bundle.toc.filter((item) => item.depth === 2 || item.depth === 3)
  const captures = Object.keys(bundle.captures).length
  return (
    <LtContext value={context}>
      <div className="lt-shell" data-drawer={source ? "" : undefined}>
        <nav className="lt-rail" data-open={menu || undefined} aria-label="Contents">
          <a className="lt-brand" href="#" onClick={() => setMenu(false)}><Mark /><span>{bundle.title}</span></a>
          {contents.length > 0 && <ol>{contents.map((item) => <li key={item.id} data-depth={item.depth}><a href={`#${item.id}`} aria-current={active === item.id ? "location" : undefined} onClick={() => setMenu(false)}>{item.text}</a></li>)}</ol>}
        </nav>
        {menu && <div className="lt-scrim" data-menu="" onClick={() => setMenu(false)} />}
        <div className="lt-main">
          <div ref={bars} className="lt-bars">
          <header className="lt-top">
            <button type="button" className="lt-button lt-menu" aria-label="Contents" aria-expanded={menu} onClick={() => setMenu(true)}><Menu aria-hidden="true" /></button>
            <span className="lt-top-title" data-hidden={titled || undefined}>{bundle.title}</span>
            {captures > 0 && <button type="button" className="lt-button" aria-label={`Evidence, ${captures} captures`} onClick={(event) => (source === INDEX ? close() : open(INDEX, event.currentTarget))}><FileSearch aria-hidden="true" /><span>Evidence</span> <small>{captures}</small></button>}
            <FeedbackBar bundle={bundle} draft={draft} setDraft={setDraft} />
            <button type="button" className="lt-button" aria-label={`Use the ${theme === "dark" ? "light" : "dark"} theme`} data-theme-toggle="" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}</button>
          </header>
          <ReplayBar bundle={bundle} open={open} />
          </div>
          <main><Article document={Document} /></main>
        </div>
        <SelectionNote note={setDraft} />
        <div className="lt-scrim" data-open={source ? "" : undefined} onClick={close} />
        <ProvenanceDrawer source={source} close={close} browse={() => setSource(INDEX)} />
      </div>
    </LtContext>
  )
}
