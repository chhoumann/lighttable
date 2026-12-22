import type { MapProjection } from "../../types/map"
import { countOf } from "../Typography"

/**
 * Each top-level group by its share of the repo's lines, largest first, with
 * the share drawn under its name. Hovering one lights its modules on the map
 * and matrix; a click keeps it lit, and a second click or Escape lets go.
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
  onToggle: (group: string) => void
}) {
  const total = data.files.reduce((sum, file) => sum + file.loc, 0)
  const groups = data.groups
    .map((group) => ({ ...group, loc: data.files.filter((file) => file.group === group.id).reduce((sum, file) => sum + file.loc, 0) }))
    .filter((group) => group.loc > 0)
    .sort((a, b) => b.loc - a.loc || (a.id < b.id ? -1 : 1))
  // Shares read against the largest group, so the bars use the rail's whole width.
  const largest = groups[0]?.loc ?? 1
  return (
    <section className="rm-section" data-group-bar="" aria-labelledby="rm-groups-label">
      <h2 className="lt-nav-heading" id="rm-groups-label">
        Groups
      </h2>
      <ul className="rm-groups" onPointerLeave={() => onHover(undefined)}>
        {groups.map((group) => {
          const share = `${Math.round((group.loc / total) * 100)}%`
          return (
            <li key={group.id}>
              <button
                type="button"
                className="rm-group"
                data-group={group.id}
                data-active={active === group.id ? "" : undefined}
                data-dimmed={active !== undefined && active !== group.id ? "" : undefined}
                aria-pressed={locked === group.id}
                aria-label={`${group.label}, ${countOf(group.loc, "line")}, ${share}`}
                title={`${group.label}, ${countOf(group.loc, "line")}`}
                onPointerEnter={(event) => event.pointerType !== "touch" && onHover(group.id)}
                onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHover(group.id)}
                onBlur={() => onHover(undefined)}
                onClick={() => onToggle(group.id)}
              >
                <span className="rm-group-name">{group.label}</span>
                <span className="rm-group-share">{share}</span>
                <span className="rm-group-bar" aria-hidden="true">
                  <span style={{ width: `${(group.loc / largest) * 100}%` }} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
