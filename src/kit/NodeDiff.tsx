import { useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react"
import { ltAnchor } from "./anchors"
import { scopeOf } from "./code/lines"
import { CodeViewer } from "./CodeViewer"
import { countOf, formatCount } from "./Typography"
import { usePacket } from "./ReviewContext"
import "./NodeDiff.css"

/*
  A node of a map, opened into its changes line by line: the hunks it maps,
  grouped by file in the order the node names them, each file's hunks in
  source order, under a breadcrumb that counts these changes, and says so when the
  module has more. It grows
  out of the node that opened it and shrinks back into it, unless the reader
  asked for less motion. The map stays mounted behind it, so Back finds it as
  it was.
*/

export interface NodeDiffProps {
  /** Where the zoom came from, e.g. "Architecture" or a diagram's title. */
  parent: string
  label: string
  hunkIds: readonly string[]
  /** All the module's changed lines, which can be more than the hunks here show. */
  whole?: { additions?: number; deletions?: number }
  /** The map's anchor host, "system" or a diagram's id, and the node's id, for `diff:<host>:<node>`. */
  host: string
  nodeId: string
  /** The element that opened the detail; it grows from there. */
  origin: Element | null
  onBack: () => void
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"
const MOTION = { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }

/** The clip that shows only `from` of `box`, as CSS inset() lengths. */
function insetOf(box: DOMRect, from: DOMRect) {
  const at = (n: number) => `${Math.max(0, Math.round(n))}px`
  return `inset(${at(from.top - box.top)} ${at(box.right - from.right)} ${at(box.bottom - from.bottom)} ${at(from.left - box.left)} round 10px)`
}

export function NodeDiff({ parent, label, hunkIds, whole, host, nodeId, origin, onBack }: NodeDiffProps) {
  const { index } = usePacket()
  const surface = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const hunks = useMemo(() => hunkIds.flatMap((id) => index.hunks.get(id) ?? []), [hunkIds, index])
  const scope = useMemo(() => scopeOf(hunks), [hunks])
  const partial = whole && ((whole.additions ?? 0) > scope.additions || (whole.deletions ?? 0) > scope.deletions)
  const reduced = () => window.matchMedia(REDUCED_MOTION).matches

  useLayoutEffect(() => {
    back.current?.focus({ preventScroll: true })
    const el = surface.current
    if (!el) return
    // The breadcrumb leads: a detail that opens with its top off screen or low on it comes up under the top bar.
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--topbar-height")) || 0
    const top = el.getBoundingClientRect().top
    if (top < bar || top > window.innerHeight / 2) window.scrollBy(0, top - bar - 12)
    if (!origin?.isConnected || reduced()) return
    el.animate([{ clipPath: insetOf(el.getBoundingClientRect(), origin.getBoundingClientRect()) }, { clipPath: "inset(0px 0px 0px 0px round 10px)" }], MOTION)
  }, [])

  const leave = () => {
    const el = surface.current
    if (!el || !origin?.isConnected || reduced()) return onBack()
    el.animate([{ clipPath: "inset(0px 0px 0px 0px round 10px)" }, { clipPath: insetOf(el.getBoundingClientRect(), origin.getBoundingClientRect()) }], { ...MOTION, fill: "forwards" }).finished.then(onBack, onBack)
  }

  // Escape goes back, unless an open card or dialog inside takes it first.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest(".cv-popover, [role=dialog]")) return
    event.preventDefault()
    leave()
  }

  return (
    <section ref={surface} className="nd" data-node-diff={nodeId} data-lt-anchor={ltAnchor.diff(host, nodeId)} aria-label={`${label}: what changed`} onKeyDown={onKeyDown}>
      <nav className="nd-crumb" aria-label="Breadcrumb">
        <button ref={back} type="button" className="lt-link-button nd-back" onClick={leave} data-node-diff-back="">
          {parent}
        </button>
        <span className="nd-sep" aria-hidden="true">
          →
        </span>
        <span className="nd-node">{label}</span>
        <span className="nd-counts" data-node-diff-counts={`${scope.files.length} ${scope.additions} ${scope.deletions}`}>
          ({countOf(scope.files.length, "file")}, <span className="lt-num-add">+{formatCount(scope.additions)}</span>/<span className="lt-num-del">−{formatCount(scope.deletions)}</span>
          {partial && (
            <>
              {" "}
              shown of <span className="lt-num-add">+{formatCount(whole.additions ?? 0)}</span>/<span className="lt-num-del">−{formatCount(whole.deletions ?? 0)}</span>
            </>
          )}
          )
        </span>
      </nav>
      <div className="nd-files">
        {scope.files.map((file) => (
          <section key={file.path} className="nd-file" data-node-diff-file={file.path}>
            {file.hunks.map((id) => (
              <CodeViewer key={id} hunk={index.hunks.get(id)!} />
            ))}
          </section>
        ))}
      </div>
    </section>
  )
}
