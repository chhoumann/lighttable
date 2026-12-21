/** The room a revealed element keeps below the map's sticky top bar. */
const ROOM = 16

/**
 * Scrolls the page, smoothly unless the reader asks for less motion, so `el`
 * starts just under the map's top bar, unless it is already in view; then
 * moves keyboard focus to `focus`, which may be `el`, without a second scroll.
 */
export function reveal(el: Element, focus?: HTMLElement): void {
  const bar = document.querySelector(".rm-top")?.getBoundingClientRect().bottom ?? 0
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
