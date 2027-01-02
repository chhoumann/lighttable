import { useEffect, useRef, useState } from "react"
import { fail, useLt } from "./context"
import { onTheme, themeTokens } from "./theme"

const CDN = "https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh"
const POLICY = `default-src 'none'; img-src data: blob:; media-src data: blob:; script-src 'unsafe-inline' ${CDN}; style-src 'unsafe-inline' ${CDN} https://fonts.googleapis.com; font-src data: ${CDN} https://fonts.gstatic.com`

/**
 * Runs in the frame: takes the theme from the page and reports how tall the content is. A browser pauses resize
 * observers and animation frames in a frame that is off screen, so the height also goes out as the page parses, when it
 * loads, and on a timer. A frame far below the fold then has its height long before a reader gets there.
 *
 * Content sized in vh grows when its frame does, and would chase it forever. So growth that only this script's own
 * request caused is followed once, in case something else arrived at the same moment, and then never again: the frame
 * keeps its height, and scrolls to what is left over.
 *
 * An endless animation waits while its frame is out of sight, and goes on from there. One that ends is left alone: held
 * at its start, what it fades in would be missing from paper.
 */
const BRIDGE = `(() => {
  let asked = 0, before = 0, [width, height] = [innerWidth, innerHeight], followed = false, chases = false
  const ask = (next) => { asked = next; parent.postMessage({ height: next }, "*") }
  const report = () => {
    if (!document.body) return
    const now = Math.ceil(Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height))
    const resized = innerHeight !== height && innerWidth === width
    ;[width, height] = [innerWidth, innerHeight]
    if (!resized) { if (now !== before) ask(asked + now - before) }
    else if (now <= asked) followed = false
    else if (followed || chases) { chases = true; document.documentElement.style.overflowY = "auto" }
    else { followed = true; ask(now) }
    before = now
  }
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data) return
    for (const [name, value] of Object.entries(event.data.tokens || {})) document.documentElement.style.setProperty(name, value)
    for (const [family, source] of event.data.fonts || []) new FontFace(family, source, { weight: "100 900" }).load().then((face) => { document.fonts.add(face); report() }, () => {})
    report()
  })
  addEventListener("DOMContentLoaded", () => { report(); new ResizeObserver(report).observe(document.body) })
  addEventListener("load", report)
  addEventListener("resize", report)
  let away = false
  const rates = new Map()
  // Its rate and not pause(), after which a browser no longer listens to the author's own animation-play-state.
  const hold = () => { for (const item of document.getAnimations()) if (!rates.has(item) && item.effect.getComputedTiming().endTime === Infinity) { rates.set(item, item.playbackRate); item.playbackRate = 0 } }
  const go = () => { for (const [item, rate] of rates) if (item.playbackRate === 0) item.playbackRate = rate; rates.clear() }
  new IntersectionObserver((entries) => {
    away = !entries.at(-1).isIntersecting
    if (away) hold()
    // The clock of a frame that comes into sight is one frame behind, which would count as time the animation ran.
    else requestAnimationFrame(() => { if (!away) go() })
  }).observe(document.documentElement)
  // Among other things for what begins while it is out of sight.
  setInterval(() => { report(); if (away) hold() }, 500)
})()`

function pageOf(html: string, tokens: Record<string, string>) {
  const theme = Object.entries(tokens).map(([name, value]) => `${name}:${value}`).join(";").replace(/&/g, "&amp;").replace(/"/g, "&quot;")
  return `<!doctype html><html style="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>*{box-sizing:border-box}html{overflow-y:hidden;scrollbar-width:thin}body{display:flow-root;margin:0;color:var(--foreground);background:transparent;font:15px/1.6 var(--font-sans);-webkit-font-smoothing:antialiased}svg,img{max-width:100%}</style><script>${BRIDGE}</script></head><body>${html}</body></html>`
}

const FONTS: Record<string, string> = { "Inter Variable": "inter-latin-opsz-normal", "JetBrains Mono Variable": "jetbrains-mono-latin-wght-normal" }
/** A page in one file holds its fonts in its own styles, and a frame reads them as they stand there. */
const heldFonts = () => [...document.styleSheets].filter((sheet) => !sheet.href).flatMap((sheet) => [...sheet.cssRules]).flatMap((rule): [string, string][] => {
  const family = rule instanceof CSSFontFaceRule && rule.style.getPropertyValue("font-family").replace(/["']/g, "")
  return family && family in FONTS ? [[family, (rule as CSSFontFaceRule).style.getPropertyValue("src")]] : []
})
/** The page's fonts, for frames that cannot load them: they have no origin. A page opened from disk may not read the files beside it, and its frames use the system's. */
let fonts: Promise<[string, ArrayBuffer | string][]> | undefined
const loadFonts = () => (fonts ??= (async () => {
  const held = heldFonts()
  if (held.length || !location.protocol.startsWith("http")) return held
  return Promise.all(Object.entries(FONTS).map(async ([family, file]): Promise<[string, ArrayBuffer]> => [family, await (await fetch(`./fonts/${file}.woff2`)).arrayBuffer()]))
})().catch(() => []))

/**
 * Author HTML in a sandbox with no origin: it can run scripts and use the theme, and it cannot reach this page, its
 * references or the network. The only thing the page takes from it is a height, so nothing inside can pass as evidence.
 */
export function HtmlFrame({ html, title = "Author HTML", caption }: { html: string; title?: string; caption?: string }) {
  if (typeof html !== "string") fail("Html", "takes its HTML as it is between <Html> and </Html> on lines of their own, or as html={`...`}")
  useLt().frame?.(html)
  const frame = useRef<HTMLIFrameElement>(null)
  // The first theme ships in the page, so nothing flashes; later ones arrive by message, so the frame keeps its state.
  const [page, setPage] = useState<string>()
  const [height, setHeight] = useState<number>()
  useEffect(() => {
    setPage(pageOf(html, themeTokens()))
    const send = (message: object) => frame.current?.contentWindow?.postMessage(message, "*")
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return
      const next = Number((event.data as { height?: unknown } | null)?.height)
      if (next > 0) setHeight(next)
    }
    window.addEventListener("message", receive)
    const stop = onTheme(() => send({ tokens: themeTokens() }))
    return () => {
      window.removeEventListener("message", receive)
      stop()
    }
  }, [html])
  const loaded = () => void loadFonts().then((list) => list.length && frame.current?.contentWindow?.postMessage({ fonts: list }, "*"))
  return (
    <figure className="lt-html">
      {/* Until the content says how tall it is, it is laid out in a frame as tall as the reader's window, which is what 100vh means to its author, and takes no room. */}
      <div style={{ height: height ?? 0, overflow: "hidden" }}>{page && <iframe ref={frame} title={title} sandbox="allow-scripts" srcDoc={page} style={{ height: height ?? window.innerHeight }} onLoad={loaded} />}</div>
      <figcaption><span>{caption}</span><span>Author HTML</span></figcaption>
    </figure>
  )
}
