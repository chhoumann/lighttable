export const topOf = (item: Element) => item.getBoundingClientRect().top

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
