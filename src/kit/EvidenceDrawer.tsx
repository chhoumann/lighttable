import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from "@ui-sdk/react/drawer"
import { ArrowLeft, ExternalLink, FileCode2, X } from "lucide-react"
import { useRef, type ReactNode } from "react"
import type { CodeAnchor } from "../types/review"
import { anchorLabel, githubBlobUrl, hunkForAnchor, parseAnchor } from "./code/anchors"
import { CodeViewer } from "./CodeViewer"
import { DataSpecimen } from "./DataSpecimen"
import { useReview, type EvidenceTarget } from "./ReviewContext"
import "./EvidenceDrawer.css"

/*
  Verbatim source and data stay one click from any page without walls of
  code in the prose. On wide screens the drawer docks beside the page in a
  resizable split (ReviewShell owns the split); on narrow screens it is a
  full-height sheet.
*/

export interface EvidenceDrawerProps {
  target: EvidenceTarget | null
  onTargetChange: (target: EvidenceTarget | null) => void
  presentation: "docked" | "sheet"
}

function titleFor(target: EvidenceTarget, review: ReturnType<typeof useReview>): string {
  switch (target.kind) {
    case "index":
      return "Evidence"
    case "hunk":
      return review.index.hunks.get(target.id)?.title ?? "Code"
    case "anchors":
      return target.title
    case "specimen":
      return review.index.specimens.get(target.id)?.title ?? "Data example"
  }
}

function AnchorEvidence({ anchor }: { anchor: CodeAnchor }) {
  const { review } = useReview()
  const parsed = parseAnchor(anchor)
  const hunk = hunkForAnchor(review.hunks ?? [], anchor)
  if (hunk) return <CodeViewer hunk={hunk} focusRange={{ start: parsed.start, end: parsed.end }} />
  return (
    <div className="ev-anchor">
      <FileCode2 aria-hidden="true" />
      <div>
        <p className="ev-anchor-path">{anchorLabel(parsed)}</p>
        <p className="ev-anchor-note">This review does not carry the excerpt. Commit {parsed.sha.slice(0, 9)}.</p>
      </div>
      <a className="lt-button" href={githubBlobUrl(review.meta.repository, parsed)} target="_blank" rel="noreferrer">
        <ExternalLink aria-hidden="true" />
        Open on GitHub
      </a>
    </div>
  )
}

function EvidenceIndex({ onOpen }: { onOpen: (target: EvidenceTarget) => void }) {
  const { review, index } = useReview()
  const hunks = review.hunks ?? []
  const groups = new Map<string, typeof hunks>()
  for (const hunk of hunks) {
    const key = hunk.subsystemId ?? ""
    groups.set(key, [...(groups.get(key) ?? []), hunk])
  }
  return (
    <div className="ev-index">
      {[...groups].map(([subsystemId, items]) => (
        <section key={subsystemId} className="ev-index-group">
          <h3 className="ev-index-heading">{index.subsystems.get(subsystemId)?.label ?? "Other"}</h3>
          <ul>
            {items.map((hunk) => {
              const anchor = parseAnchor(hunk.anchor)
              return (
                <li key={hunk.id}>
                  <button type="button" className="ev-index-item" onClick={() => onOpen({ kind: "hunk", id: hunk.id })} data-evidence-item={hunk.id}>
                    <span className="ev-index-title">{hunk.title}</span>
                    <span className="ev-index-path">{anchorLabel(anchor)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {(review.specimens?.length ?? 0) > 0 && (
        <section className="ev-index-group">
          <h3 className="ev-index-heading">Data examples</h3>
          <ul>
            {review.specimens?.map((specimen) => (
              <li key={specimen.id}>
                <button type="button" className="ev-index-item" onClick={() => onOpen({ kind: "specimen", id: specimen.id })}>
                  <span className="ev-index-title">{specimen.title}</span>
                  {specimen.subsystemId && <span className="ev-index-path">{index.subsystems.get(specimen.subsystemId)?.label}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function EvidenceBody({ target, onOpen }: { target: EvidenceTarget; onOpen: (target: EvidenceTarget) => void }) {
  const { index } = useReview()
  switch (target.kind) {
    case "index":
      return <EvidenceIndex onOpen={onOpen} />
    case "hunk": {
      const hunk = index.hunks.get(target.id)
      if (!hunk) return <p className="ev-missing">No code hunk "{target.id}" in this review.</p>
      const focus = target.line !== undefined ? { start: target.line, end: target.line } : undefined
      return <CodeViewer hunk={hunk} focusRange={focus} scrollToFocus={focus !== undefined} showTitle={false} />
    }
    case "anchors":
      return (
        <div className="ev-stack">
          {target.anchors.map((anchor) => (
            <AnchorEvidence key={anchor} anchor={anchor} />
          ))}
        </div>
      )
    case "specimen": {
      const specimen = index.specimens.get(target.id)
      if (!specimen) return <p className="ev-missing">No data example "{target.id}" in this review.</p>
      return <DataSpecimen specimen={specimen} showHeader={false} />
    }
  }
}

function Chrome({
  title,
  onBack,
  closeButton,
  children,
}: {
  title: ReactNode
  onBack?: () => void
  closeButton: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <header className="ev-head">
        {onBack && (
          <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={onBack} aria-label="All evidence">
            <ArrowLeft aria-hidden="true" />
          </button>
        )}
        {title}
        {closeButton}
      </header>
      <div className="ev-body">{children}</div>
    </>
  )
}

export function EvidenceDrawer({ target, onTargetChange, presentation }: EvidenceDrawerProps) {
  const review = useReview()
  const last = useRef<EvidenceTarget>({ kind: "index" })
  if (target) last.current = target
  const shown = target ?? last.current
  const title = titleFor(shown, review)
  const back = shown.kind === "index" ? undefined : () => onTargetChange({ kind: "index" })
  const body = <EvidenceBody key={JSON.stringify(shown)} target={shown} onOpen={onTargetChange} />

  if (presentation === "docked") {
    if (!target) return null
    return (
      <aside className="ev ev--docked" aria-label="Evidence" data-evidence-drawer="">
        <Chrome
          title={<h2 className="ev-title">{title}</h2>}
          onBack={back}
          closeButton={
            <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={() => onTargetChange(null)} aria-label="Close evidence">
              <X aria-hidden="true" />
            </button>
          }
        >
          {body}
        </Chrome>
      </aside>
    )
  }

  return (
    <Drawer open={target !== null} onOpenChange={(open) => !open && onTargetChange(null)} side="bottom">
      <DrawerBackdrop className="ev-backdrop" />
      <DrawerContent className="ev ev--sheet" data-evidence-drawer="">
        <Chrome
          title={<DrawerTitle className="ev-title">{title}</DrawerTitle>}
          onBack={back}
          closeButton={
            <DrawerClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close evidence">
              <X aria-hidden="true" />
            </DrawerClose>
          }
        >
          {body}
        </Chrome>
      </DrawerContent>
    </Drawer>
  )
}
