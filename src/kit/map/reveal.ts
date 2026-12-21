/** The room a revealed element keeps below the map's sticky top bar. */
const ROOM = 16

/**
 * Scrolls the page, smoothly unless the reader asks for less motion, so `el`
 * starts just under the map's top bar, and under a running flow's controls,
 * which stick beneath it, unless it is already in view; then moves keyboard
 * focus to `focus`, which may be `el`, without a second scroll.
 */
export function reveal(el: Element, focus?: HTMLElement): void {
  const bar = Math.max(0, ...[...document.querySelectorAll(".rm-top, [data-trace-player]")].map((sticky) => sticky.getBoundingClientRect().bottom))
  const box = el.getBoundingClientRect()
  if (box.top < bar + ROOM || box.bottom > window.innerHeight) {
    window.scrollBy({ top: box.top - bar - ROOM, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }
  focus?.focus({ preventScroll: true })
}

/** Runs `then` once the next frame has laid out what a state change rendered. */
export function afterLayout(then: () => void): () => void {
  let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(then)))
  return () => cancelAnimationFrame(frame)
}
