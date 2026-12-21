import { X } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import type { MapProjection } from "../../types/map"
import { measureLabel } from "../canvas/geometry"
import { countOf, formatCount } from "../Typography"

/** A name's side padding and the gap between segments, as .rm-group-name and .rm-groups-bar set them: a name shows only where it fits. */
const SEGMENT_PADDING = 16
const SEGMENT_GAP = 2

/**
 * Each top-level group as its share of the repo's lines. Hovering one lights
 * its modules on the map and matrix; a click keeps it lit, and a second click
 * or Escape lets go.
 */
export function GroupBreakdownBar({
  data,
  active,
  locked,
  onHover,
  onToggle,
}: {
  data: MapProjection
  /** The group lit now, hovered or kept. */
  active: string | undefined
  /** The group a click keeps lit. */
  locked: string | undefined
  onHover: (group: string | undefined) => void
  onToggle: (group: string | undefined) => void
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const total = data.files.reduce((sum, file) => sum + file.loc, 0)
  const groups = data.groups
    .map((group) => {
      const files = data.files.filter((file) => file.group === group.id)
      return { ...group, loc: files.reduce((sum, file) => sum + file.loc, 0), files: files.length, modules: data.modules.filter((module) => module.group === group.id).length }
    })
    .filter((group) => group.loc > 0)
    .sort((a, b) => b.loc - a.loc || (a.id < b.id ? -1 : 1))
  const shown = groups.find((group) => group.id === active)
  const share = (loc: number) => (total ? loc / total : 0)
  return (
    <div className="rm-groups" data-group-bar="">
      <span className="rm-groups-label" id="rm-groups-label">
        Groups
      </span>
      <div ref={bar} className="rm-groups-bar" role="group" aria-labelledby="rm-groups-label" onPointerLeave={() => onHover(undefined)}>
        {groups.map((group) => {
          // Segments share what the gaps leave, by lines.
          const room = share(group.loc) * Math.max(0, width - (groups.length - 1) * SEGMENT_GAP)
          return (
            <button
              key={group.id}
              type="button"
              className="rm-group"
              data-group={group.id}
              data-active={active === group.id ? "" : undefined}
              data-dimmed={active !== undefined && active !== group.id ? "" : undefined}
              aria-pressed={locked === group.id}
              aria-label={`${group.label}, ${countOf(group.loc, "line")}, ${Math.round(share(group.loc) * 100)}%`}
              style={{ flexGrow: group.loc }}
              onPointerEnter={(event) => event.pointerType !== "touch" && onHover(group.id)}
              onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHover(group.id)}
              onBlur={() => onHover(undefined)}
              onClick={() => onToggle(group.id)}
            >
              {room >= measureLabel(group.label) + SEGMENT_PADDING && <span className="rm-group-name">{group.label}</span>}
            </button>
          )
        })}
      </div>
      <p className="rm-groups-caption" aria-live="polite">
        {shown ? (
          <>
            <span className="rm-groups-name">{shown.label}</span>
            <span className="lt-parts">
              <span>{formatCount(shown.loc)} lines</span>
              <span>{Math.round(share(shown.loc) * 100)}%</span>
              <span>{countOf(shown.modules, "module")}</span>
            </span>
            {locked === shown.id && (
              <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Show every group" onClick={() => onToggle(undefined)}>
                <X aria-hidden="true" />
              </button>
            )}
          </>
        ) : (
          <span className="rm-groups-hint">{countOf(groups.length, "group")}</span>
        )}
      </p>
    </div>
  )
}
