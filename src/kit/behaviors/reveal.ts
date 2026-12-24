/** The room a revealed element keeps below what sticks to the top of the page. */
const ROOM = 16

/** Where the page starts below what sticks to its top over `el`: the top bar, and the controls of a flow running on its own map. */
export function clearTop(el: Element): number {
  const bar = document.querySelector(".lt-topbar")?.getBoundingClientRect().bottom ?? 0
  return Math.max(0, bar) + (el.closest("[data-flow-scope]")?.querySelector<HTMLElement>(".tf-player")?.offsetHeight ?? 0)
}

/**
 * Scrolls the page, smoothly unless the reader asks for less motion, so `el`
 * starts just under the top bar, and under the controls of a flow running on
 * its own map, which stick beneath it, unless it is already in view; then
 * moves keyboard focus to `focus`, which may be `el`, without a second
 * scroll. `nearest` scrolls an element below the screen only until it is
 * whole, so what sat above it, such as a flow's earlier steps, stays in view.
 */
export function reveal(el: Element, focus?: HTMLElement, { nearest = false }: { nearest?: boolean } = {}): void {
  const bar = clearTop(el)
  const box = el.getBoundingClientRect()
  const above = box.top < bar + ROOM
  if (above || box.bottom > window.innerHeight) {
    const top = nearest && !above ? Math.min(box.top - bar - ROOM, box.bottom - window.innerHeight + ROOM) : box.top - bar - ROOM
    window.scrollBy({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }
  focus?.focus({ preventScroll: true })
}

/** Runs `then` once the next frame has laid out what a state change rendered. */
export function afterLayout(then: () => void): () => void {
  let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(then)))
  return () => cancelAnimationFrame(frame)
}
