import { ChevronDown, FileSearch, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { claimStatus, nameOf, resolveRef, TruthError, type Bundle, type Capture, type Status } from "../model.ts"
import { asRef, fail, InlineCode, useLt } from "./context"
import { footOf, footOfPage } from "./keep.ts"

/* What the atlas components share: evidence in their data, change marks, and the panel that says more about one part. */

/** How something differs from before. Nothing said means it did not change. */
export type Change = "added" | "modified" | "removed"
export const CHANGES: Record<Change, string> = { added: "New", modified: "Changed", removed: "Removed" }
export const SIGNS: Record<Change, string> = { added: "+", modified: "~", removed: "-" }

type OneRef = string | { ref: string; label?: string }
/** Evidence for one item: an lt: reference, one with a label of its own, or a list of them. */
export type RefsProp = OneRef | OneRef[]

export interface Claim {
  ref: string
  label: string
  capture: Capture
  status?: Status
}

/** Every reference an item names, resolved as the component draws, so one in a panel nobody opened still fails the build. */
export function claimsOf(bundle: Bundle, component: string, where: string, refs: RefsProp | undefined): Claim[] {
  return (refs === undefined ? [] : Array.isArray(refs) ? refs : [refs]).map((item) => {
    const { ref, label } = typeof item === "string" ? { ref: item, label: undefined } : (item ?? {})
    if (typeof ref !== "string") fail(component, `${where}: refs takes "lt:<captureId>", { ref, label? } or a list of them`)
    try {
      const found = resolveRef(bundle.captures, asRef(ref))
      return { ref: asRef(ref), label: label ?? nameOf(found.capture), capture: found.capture, ...claimStatus(found.ref, bundle.replay[found.ref.id], found.value) }
    } catch (error) {
      if (error instanceof TruthError) fail(component, `${where}: ${error.message}`)
      throw error
    }
  })
}

/** Checks a list a component takes, since MDX has no types to do it: each item is an object with text under `needs`. */
export function listOf<T extends object>(component: string, name: string, value: T[] | undefined, needs: (keyof T & string)[] = []): T[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) fail(component, `${name} must be a list`)
  value.forEach((item, i) => {
    if (item === null || typeof item !== "object") fail(component, `${name}[${i}] must be an object`)
    for (const key of needs) if (item[key] === undefined || item[key] === "") fail(component, `${name}[${i}] needs ${key}`)
    for (const key of ["change", "since"]) {
      const change = (item as Record<string, unknown>)[key]
      if (change !== undefined && !Object.hasOwn(CHANGES, String(change))) fail(component, `${name}[${i}].${key} must be added, modified or removed, not "${String(change)}"`)
    }
  })
  return value
}

/** Text from a prop. `code` in backticks reads as it does in Markdown; anything already drawn passes through. */
export function Prose({ children }: { children: ReactNode }) {
  if (typeof children !== "string") return children
  return children.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <InlineCode key={i}>{part}</InlineCode> : part))
}

const isBlank = (node: ReactNode): boolean => node === undefined || node === null || node === false || node === "" || (Array.isArray(node) && node.every(isBlank))

/** One cell of a table that a phone shows as a list, where `label` names it. What it holds is one element there, so a sentence with code in it stays one sentence. */
export function Cell({ label, quiet, children }: { label: string; quiet?: boolean; children?: ReactNode }) {
  return <td role="cell" data-label={label} data-empty={isBlank(children) || undefined} data-quiet={quiet || undefined}><div>{children}</div></td>
}

export function ChangeTag({ change, label }: { change: Change; label?: string }) {
  return <span className="lt-tag" data-change={change}>{label ?? CHANGES[change]}</span>
}

export function Refs({ claims }: { claims: Claim[] }) {
  const { open } = useLt()
  if (!claims.length) return null
  return (
    <span className="lt-refs">{claims.map((claim, i) => (
      <button key={i} type="button" className="lt-ref" data-ref={claim.ref} data-claim={claim.status} title={claim.ref} onClick={(event) => open(claim.ref, event.currentTarget)}>
        <FileSearch aria-hidden="true" /><span>{claim.label}</span>{claim.status && claim.status !== "fresh" && <small data-status={claim.status}>({claim.status})</small>}
      </button>
    ))}</span>
  )
}

/** Which part of a figure is inspected. Closing gives focus back to the part itself. */
export function useInspected<T>() {
  const [picked, setPicked] = useState<T>()
  const trigger = useRef<Element>(undefined)
  const pick = useCallback((part: T, from: Element) => {
    trigger.current = from
    setPicked(() => part)
  }, [])
  const close = useCallback(() => {
    setPicked(undefined)
    ;(trigger.current as HTMLElement | undefined)?.focus({ preventScroll: true })
  }, [])
  return { picked, pick, close, trigger }
}

/** Whether there is more below what a scroller shows. */
function useMore(box: RefObject<HTMLElement | null>) {
  const [more, setMore] = useState(false)
  useLayoutEffect(() => {
    const element = box.current!
    const read = () => setMore(element.scrollHeight - element.scrollTop - element.clientHeight > 4)
    read()
    const observer = new ResizeObserver(read)
    for (const item of [element, ...element.children]) observer.observe(item)
    element.addEventListener("scroll", read, { passive: true })
    return () => {
      observer.disconnect()
      element.removeEventListener("scroll", read)
    }
  })
  return more
}

/**
 * Says more about the picked part. Docked, it stands under the drawing, or within it where a step is, so it covers none
 * of it. Under a list of parts, which is many screens long, it follows the foot of the window instead, and scrolls when it holds more than fits.
 */
export function Inspector({ title, meta, docked, trigger, close, children }: { title: string; meta?: ReactNode; docked: boolean; trigger: RefObject<Element | undefined>; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const more = useMore(body)
  useEffect(() => {
    box.current!.focus({ preventScroll: true })
    body.current!.scrollTop = 0
  }, [title])
  useEffect(() => {
    if (!box.current!.hasAttribute("data-docked")) return
    const [panel, part] = [box.current!.getBoundingClientRect(), trigger.current!.getBoundingClientRect()]
    const floats = getComputedStyle(box.current!).position === "sticky"
    // The part moves up out of the way of a panel that floats, with what comes next. One in its own place comes into view, as far as the part can stay there too. Controls that follow the foot of the page never hide its name and the way to close it.
    const foot = footOf(box.current!)
    const bar = document.querySelector(".lt-top")!.getBoundingClientRect().bottom + (box.current!.closest("figure")!.querySelector<HTMLElement>(".lt-actors")?.offsetHeight ?? 0)
    const least = foot < footOfPage() ? box.current!.querySelector("header")!.getBoundingClientRect().bottom + 16 - foot : 0
    const by = floats ? part.bottom + 64 - panel.top : Math.max(Math.min(panel.bottom + 16 - foot, part.top - bar - 16), least)
    if (by > 0) scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }, [title, trigger])
  return (
    <section
      ref={box} className="lt-inspector" data-docked={docked || undefined} data-more={more || undefined} tabIndex={-1} aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        close()
      }}
    >
      <header><div><h4>{title}</h4>{meta && <div className="lt-inspector-meta">{meta}</div>}</div><button type="button" className="lt-icon" aria-label="Close details" onClick={close}><X aria-hidden="true" /></button></header>
      <div ref={body} className="lt-inspector-body" {...(docked && { tabIndex: 0, role: "group", "aria-label": `About ${title}` })}>{children}</div>
      {more && <ChevronDown className="lt-more-below" aria-hidden="true" />}
    </section>
  )
}

/** One named part of an inspector. */
export function Part({ name, children }: { name: string; children: ReactNode }) {
  return <div className="lt-part" data-part={name}><h5>{name}</h5>{children}</div>
}
