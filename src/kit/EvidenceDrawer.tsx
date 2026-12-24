import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from "@ui-sdk/react/drawer"
import { ArrowLeft, ChevronRight, ExternalLink, FileCode2, X } from "lucide-react"
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import type { CodeAnchor, Receipt, TraceExcerpt } from "../types/review"
import { ltAnchor } from "./anchors"
import { anchorLabel, githubBlobUrl, hunkForAnchor, parseAnchor, matchesCommit, shortSha } from "./code/anchors"
import { evidenceKey, useEvidence } from "./evidenceStore"
import { CodeViewer } from "./CodeViewer"
import { DataSpecimen } from "./DataSpecimen"
import { ProjectionEvidence } from "./ProjectionEvidence"
import { countsText } from "./proofText"
import { usePacket, type EvidenceTarget } from "./ReviewContext"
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
  /** Back goes here instead of the index: the drawer content a link inside the drawer was followed from. */
  onBack?: () => void
}

function titleFor(target: EvidenceTarget, review: ReturnType<typeof usePacket>): string {
  switch (target.kind) {
    case "index":
      return "Evidence"
    case "hunk":
      return review.index.hunks.get(target.id)?.title ?? "Code"
    case "anchors":
      return target.title
    case "specimen":
      return review.index.specimens.get(target.id)?.title ?? "Data example"
    case "receipt":
      return review.index.receipts.get(target.id)?.label ?? "Run log"
    case "projection":
      return `Projection ${review.index.projections.get(target.id)?.projectionId ?? target.id}`
    case "trace":
      return review.index.traces.get(target.id)?.title ?? "Trace excerpt"
  }
}

/** Two lines of the phone sheet: its 328 px of 12 px mono text hold 45 characters. A longer setup folds so the command and log lead. */
const SETUP_INLINE_CHARS = 90

/** A block folded under a "Show ..." toggle beneath the run's command, so the command and log lead. */
function Fold({ what, detail, onOpen, children, ...data }: { what: string; detail?: string; onOpen?: () => void; children: ReactNode } & Record<`data-${string}`, string>) {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="ev-setup"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
        if (event.currentTarget.open) onOpen?.()
      }}
      {...data}
    >
      <summary className="lt-link-button">
        <ChevronRight className="ev-setup-chevron" aria-hidden="true" />
        {open ? "Hide" : "Show"} {what}
        {detail && <span className="ev-fold-detail lt-mono">{detail}</span>}
      </summary>
      {children}
    </details>
  )
}

/** A probe copied into the export, by the name the command uses, its source loaded when opened. */
function ProbeSource({ receipt, file }: { receipt: Receipt; file: string }) {
  const { review, files } = usePacket()
  const [opened, setOpened] = useState(false)
  const { value: source, failed } = useEvidence(files.probe(opened && review.probeSources?.[file] ? file : undefined))
  const name = file.slice(file.lastIndexOf("/") + 1).replace(`${receipt.id}-`, "")
  return (
    <Fold what="probe source" detail={name} onOpen={() => setOpened(true)} data-probe-source={file}>
      {source !== null ? <pre className="ev-log">{source}</pre> : <p className="ev-missing">{failed ? "The probe could not be loaded." : "Loading the probe..."}</p>}
    </Fold>
  )
}

/** A run's command, where and how it ended, and its whole log with the excerpt the citation quotes marked. */
function ReceiptEvidence({ receipt }: { receipt: Receipt }) {
  const { review, files } = usePacket()
  const { value: log, failed } = useEvidence(files.text(review.receiptLogs?.[receipt.id]))
  const side = matchesCommit(receipt.sha, review.meta.base) ? "base" : "head"
  const foldSetup = receipt.setup !== undefined && (receipt.setup.length > SETUP_INLINE_CHARS || receipt.setup.includes("\n"))
  return (
    <div className="ev-receipt" data-receipt-log={receipt.id}>
      <dl className="ev-receipt-facts">
        <div>
          <dt>Exit code</dt>
          <dd>{receipt.exitCode}</dd>
        </div>
        <div>
          <dt>Ran at</dt>
          <dd className="lt-mono">
            {side} {shortSha(receipt.sha)}
          </dd>
        </div>
        <div>
          <dt>Took</dt>
          <dd>{receipt.durationMs} ms</dd>
        </div>
      </dl>
      {receipt.setup && !foldSetup && <pre className="ev-command">set up: {receipt.setup}</pre>}
      {receipt.env?.length ? <pre className="ev-command">env: {receipt.env.join(" ")}</pre> : null}
      <pre className="ev-command">$ {receipt.command}</pre>
      {receipt.setup && foldSetup && (
        <Fold what="setup command" data-receipt-setup="">
          <pre className="ev-command">{receipt.setup}</pre>
        </Fold>
      )}
      {receipt.probeFiles?.map((file) => (
        <ProbeSource key={file} receipt={receipt} file={file} />
      ))}
      {log === null ? (
        <p className="ev-missing">{failed ? "The log could not be loaded." : "Loading the log..."}</p>
      ) : (
        <pre className="ev-log">
          <Marked text={log} excerpt={receipt.excerpt} />
        </pre>
      )}
    </div>
  )
}

/** Text with one verbatim excerpt marked, or the text alone when the excerpt is not in it. */
function Marked({ text, excerpt, markRef }: { text: string; excerpt: string; markRef?: RefObject<HTMLElement | null> }) {
  const at = text.indexOf(excerpt)
  if (at === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark ref={markRef}>{excerpt}</mark>
      {text.slice(at + excerpt.length)}
    </>
  )
}

const READER_INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const

/**
 * Scrolls the drawer's body so the mark sits in its middle, or its first line at the top when it is taller, whenever
 * its text arrives, fresh or from the cache. It follows the layout while the drawer settles and stops at the reader's
 * first scroll, press or key.
 */
function useCenteredMark(mark: RefObject<HTMLElement | null>, key: unknown) {
  useLayoutEffect(() => {
    const target = mark.current
    const body = target?.closest<HTMLElement>(".ev-body")
    if (!target || !body) return
    const place = () => {
      if (!body.clientHeight) return
      const box = body.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(body).paddingTop) || 0
      const first = target.getClientRects()[0] ?? rect
      body.scrollTop += rect.height > body.clientHeight - 2 * pad ? first.top - box.top - pad : rect.top + rect.height / 2 - (box.top + body.clientHeight / 2)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(body)
    observer.observe(target.parentElement ?? target)
    const stop = () => {
      observer.disconnect()
      for (const name of READER_INPUT) body.removeEventListener(name, stop)
    }
    for (const name of READER_INPUT) body.addEventListener(name, stop, { passive: true })
    return stop
  }, [key])
}

/** A trace excerpt: where it came from and when, its digest, and the stored file with the cited lines marked. */
function TraceEvidence({ trace }: { trace: TraceExcerpt }) {
  const { review, files } = usePacket()
  const { value: text, failed } = useEvidence(files.text(review.traceFiles[trace.file]))
  const mark = useRef<HTMLElement>(null)
  useCenteredMark(mark, text)
  // The cited words are marked only where they appear once: never a different turn.
  const found = text === null ? 0 : text.split(trace.excerpt).length - 1
  return (
    <div className="ev-receipt" data-trace-evidence={trace.id}>
      <dl className="ev-receipt-facts">
        {trace.sourceLabel && (
          <div>
            <dt>Source</dt>
            <dd>{trace.sourceLabel}</dd>
          </div>
        )}
        {trace.timestamp && (
          <div>
            <dt>When</dt>
            <dd className="lt-mono">{trace.timestamp}</dd>
          </div>
        )}
        <div>
          <dt>SHA-256</dt>
          <dd className="lt-mono" title={trace.sha256} data-trace-digest="">
            {trace.sha256.slice(0, 12)}
          </dd>
        </div>
      </dl>
      {text === null ? (
        <p className="ev-missing">{failed ? "The trace excerpt could not be loaded." : "Loading the trace excerpt..."}</p>
      ) : (
        <>
          {found !== 1 && (
            <p className="ev-missing" data-trace-unmatched="">
              {found === 0 ? "The cited words are not in this excerpt." : `The cited words appear ${found} times in this excerpt, so none is marked.`}
            </p>
          )}
          <pre className="ev-log" data-lt-anchor={ltAnchor.traceExcerpt(trace.id)}>
            {found === 1 ? <Marked text={text} excerpt={trace.excerpt} markRef={mark} /> : text}
          </pre>
        </>
      )}
    </div>
  )
}

function AnchorEvidence({ anchor }: { anchor: CodeAnchor }) {
  const { review } = usePacket()
  const parsed = parseAnchor(anchor)
  const hunk = hunkForAnchor(review.hunks ?? [], anchor)
  if (hunk) {
    // The anchor can run past the lines the hunk shows; mark the part it does.
    const shown = parseAnchor(hunk.anchor)
    return <CodeViewer hunk={hunk} focusRange={{ start: Math.max(parsed.start, shown.start), end: Math.min(parsed.end, shown.end) }} />
  }
  return (
    <div className="ev-anchor">
      <FileCode2 aria-hidden="true" />
      <div>
        <p className="ev-anchor-path">{anchorLabel(parsed)}</p>
        <p className="ev-anchor-note">This review does not carry the excerpt. Commit {shortSha(parsed.sha)}.</p>
      </div>
      <a className="lt-button" href={githubBlobUrl(review.meta.repository, parsed)} target="_blank" rel="noreferrer">
        <ExternalLink aria-hidden="true" />
        Open on GitHub
      </a>
    </div>
  )
}

interface IndexItem {
  key: string
  title: string
  detail?: string
  target: EvidenceTarget
}

function IndexGroup({ title, items, onOpen }: { title: string; items: IndexItem[]; onOpen: (target: EvidenceTarget) => void }) {
  if (items.length === 0) return null
  return (
    <section className="ev-index-group">
      <h3 className="ev-index-heading">{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.key}>
            <button type="button" className="ev-index-item" onClick={() => onOpen(item.target)} data-evidence-item={item.key}>
              <span className="ev-index-title">{item.title}</span>
              {item.detail && <span className="ev-index-path">{item.detail}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function EvidenceIndex({ onOpen }: { onOpen: (target: EvidenceTarget) => void }) {
  const { review, index } = usePacket()
  return (
    <div className="ev-index">
      <IndexGroup
        title="Code"
        items={(review.hunks ?? []).map((hunk) => ({ key: hunk.id, title: hunk.title, detail: anchorLabel(parseAnchor(hunk.anchor)), target: { kind: "hunk", id: hunk.id } }))}
        onOpen={onOpen}
      />
      <IndexGroup
        title="Runs"
        items={(review.receipts ?? []).map((receipt) => ({ key: receipt.id, title: receipt.label ?? receipt.excerpt.split("\n")[0]!, detail: `exit ${receipt.exitCode}`, target: { kind: "receipt", id: receipt.id } }))}
        onOpen={onOpen}
      />
      <IndexGroup title="Data examples" items={(review.specimens ?? []).map((specimen) => ({ key: specimen.id, title: specimen.title, target: { kind: "specimen", id: specimen.id } }))} onOpen={onOpen} />
      <IndexGroup
        title="Trace"
        items={(review.traces ?? []).map((trace) => ({ key: `trace:${trace.id}`, title: trace.title, detail: trace.sourceLabel, target: { kind: "trace", id: trace.id } }))}
        onOpen={onOpen}
      />
      <IndexGroup
        title="Extractions"
        items={[...new Set([...index.projections.keys(), ...Object.keys(review.projectionFiles ?? {})])].map((id) => {
          const proof = index.projections.get(id)
          return {
            key: `projection:${id}`,
            title: proof?.projectionId ?? id,
            detail: proof && `${proof.schema}${proof.counts ? `, ${countsText(proof.counts)}` : ""}`,
            target: { kind: "projection", id },
          }
        })}
        onOpen={onOpen}
      />
    </div>
  )
}

function EvidenceBody({ target, onOpen }: { target: EvidenceTarget; onOpen: (target: EvidenceTarget) => void }) {
  const { review, index } = usePacket()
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
    case "receipt": {
      const receipt = index.receipts.get(target.id)
      if (!receipt) return <p className="ev-missing">No run "{target.id}" in this review.</p>
      return <ReceiptEvidence receipt={receipt} />
    }
    case "projection": {
      const proof = index.projections.get(target.id)
      if (!proof && !review.projectionFiles?.[target.id]) return <p className="ev-missing">No projection "{target.id}" in this review.</p>
      return <ProjectionEvidence id={target.id} proof={proof} />
    }
    case "trace": {
      const trace = index.traces.get(target.id)
      if (!trace) return <p className="ev-missing">No trace excerpt "{target.id}" in this review.</p>
      return <TraceEvidence trace={trace} />
    }
    default:
      target satisfies never
      return null
  }
}

function Chrome({
  title,
  onBack,
  backLabel,
  closeButton,
  children,
}: {
  title: ReactNode
  onBack?: () => void
  backLabel: string
  closeButton: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <header className="ev-head">
        {onBack && (
          <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={onBack} aria-label={backLabel} data-evidence-back="">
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

export function EvidenceDrawer({ target, onTargetChange, presentation, onBack }: EvidenceDrawerProps) {
  const review = usePacket()
  const last = useRef<EvidenceTarget>({ kind: "index" })
  if (target) last.current = target
  const shown = target ?? last.current
  const title = titleFor(shown, review)
  const back = onBack ?? (shown.kind === "index" ? undefined : () => onTargetChange({ kind: "index" }))
  const backLabel = onBack ? "Back" : "All evidence"
  const body = <EvidenceBody key={evidenceKey(shown)} target={shown} onOpen={onTargetChange} />

  if (presentation === "docked") {
    if (!target) return null
    return (
      <aside className="ev ev--docked" aria-label="Evidence" data-evidence-drawer="">
        <Chrome
          title={<h2 className="ev-title">{title}</h2>}
          onBack={back}
          backLabel={backLabel}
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
          backLabel={backLabel}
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
