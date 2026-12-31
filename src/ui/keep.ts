export const topOf = (item: Element) => item.getBoundingClientRect().top

/** Where the page ends in the window: at the evidence that stands along its foot, or at the window's own. */
export function footOfPage(): number {
  const drawer = document.querySelector<HTMLElement>(".lt-drawer[data-open]")
  return drawer?.offsetLeft === 0 ? drawer.offsetTop : innerHeight
}

/** Where what a figure shows ends in the window: over its controls, where those follow the foot of the page. */
export function footOf(part: Element): number {
  const controls = part.closest("figure")?.querySelector(":scope > .lt-toolbar")
  return footOfPage() - (controls && getComputedStyle(controls).position === "sticky" ? controls.clientHeight : 0)
}

/**
 * Keeps an element where `at` says, and again after every change of height until the reader moves on: drawings measure
 * themselves and draw again, each when it gets to it, and fonts and frames come later still. Returns the way to let go.
 */
export function keepAt(element: Element, at: () => number): () => void {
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
