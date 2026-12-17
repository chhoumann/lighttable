import { ArrowUpRight, Check, Copy, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { FeedbackDraftItem, FeedbackSubmissionResult } from "../types/feedback"
import { Provenance, statusLabel } from "./AnchorPopover"
import { useCopy } from "./behaviors/useCopy"
import { countOf } from "./count"
import { useFeedback } from "./feedback"
import { usePacket, useNav } from "./ReviewContext"
import "./FeedbackDock.css"

/*
  The draft, at the foot of the page once it holds anything: how much is
  decided and noted, a tray to review it, and one button that sends it all.
  At zero drafts there is no dock. After a send, a receipt bar says what
  became of the bundle and shows the exact payload.
*/

/** How long the dock takes to leave, in step with its CSS; the receipt takes its place after. */
const LEAVE_MS = 200
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

function scrollToAnchor(selector: string) {
  document.querySelector(selector)?.scrollIntoView({ block: "center", behavior: window.matchMedia(REDUCED_MOTION).matches ? "auto" : "smooth" })
}

function TrayItem({ item, pin, onJump }: { item: FeedbackDraftItem; pin: number; onJump: (() => void) | null }) {
  const { index } = usePacket()
  const feedback = useFeedback()
  let what
  if (item.kind === "decision") {
    const decisionId = item.anchor.ltAnchor.split(":")[1]!
    const decision = index.decisions.get(decisionId)
    const option = decision?.options?.find((entry) => entry.id === item.optionId)
    what = (
      <span className="fd-what">
        <span className="fd-what-title">{decision?.title}</span>
        <span className="fd-what-pick">{option?.label}</span>
      </span>
    )
  } else {
    what = (
      <span className="fd-what">
        <span className="fd-pin-line">
          <span className="fd-pin" aria-label={`Pin ${pin}`}>
            {pin}
          </span>
          <Provenance anchor={item.anchor} pin={pin} />
          {item.kind === "question" && <span className="fd-kind">Question</span>}
        </span>
      </span>
    )
  }
  return (
    <li className="fd-item" data-draft-item={item.kind}>
      <div className="fd-item-main">
        {what}
        {item.note && <p className="fd-note">{item.note}</p>}
      </div>
      <div className="fd-item-actions">
        {onJump && (
          <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={onJump} aria-label="Show in the review" data-draft-jump="">
            <ArrowUpRight aria-hidden="true" />
          </button>
        )}
        <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={() => feedback.remove(item.id)} aria-label="Remove from the draft" data-draft-remove="">
          <X aria-hidden="true" />
        </button>
      </div>
    </li>
  )
}

function Receipt({ result }: { result: FeedbackSubmissionResult }) {
  const feedback = useFeedback()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const { copied, copy } = useCopy()
  const json = JSON.stringify(result.payload, null, 2)
  const time = new Date(result.payload.submittedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  return (
    <section className="fd fd-receipt" aria-label="Feedback receipt" data-feedback-receipt={result.status}>
      {open && (
        <div className="fd-payload">
          <div className="fd-payload-head">
            {result.deliveryId && (
              <p className="fd-delivery">
                Delivery <code>{result.deliveryId}</code>
              </p>
            )}
            <div className="fd-payload-actions">
              <button type="button" className="lt-button" data-variant="ghost" onClick={() => copy(json)} data-receipt-copy="">
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? "Copied" : "Copy JSON"}
              </button>
              <button
                type="button"
                className="lt-button"
                data-variant="ghost"
                data-icon-only=""
                onClick={() => {
                  setOpen(false)
                  toggle.current?.focus()
                }}
                aria-label="Close payload"
                data-receipt-payload-close=""
              >
                <X aria-hidden="true" />
              </button>
            </div>
          </div>
          <pre data-receipt-payload="">{json}</pre>
        </div>
      )}
      <div className="fd-bar" role="status">
        <p className="fd-counts">
          <time dateTime={result.payload.submittedAt}>{time}</time>
          <span>{countOf(result.payload.items.length, "item")}</span>
          <span className="fd-status" data-status={result.status}>
            {statusLabel(result.status)}
          </span>
          {result.note && <span className="fd-receipt-note">{result.note}</span>}
        </p>
        <button ref={toggle} type="button" className="lt-button fd-stack" data-variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)} data-receipt-payload-toggle="">
          {/* Both labels share one cell, so the bar keeps its width as the payload opens and closes. */}
          <span data-on={open ? undefined : ""}>View payload</span>
          <span data-on={open ? "" : undefined}>Hide payload</span>
        </button>
        <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={feedback.dismissReceipt} aria-label="Dismiss">
          <X aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

export function FeedbackDock() {
  const feedback = useFeedback()
  const { route } = useNav()
  const { items, choices, pins, receipt, exports } = feedback
  const [tray, setTray] = useState(false)
  const [phase, setPhase] = useState<"draft" | "sending" | "sent">("draft")
  const [failure, setFailure] = useState<string | null>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const decided = items.filter((item) => item.kind === "decision").length
  const shown = items.length > 0 || phase !== "draft"
  const verb = exports ? "Export" : "Send"

  const send = async () => {
    if (phase !== "draft" || items.length === 0) return
    setPhase("sending")
    setFailure(null)
    const result = await feedback.send()
    if (result.status === "failed") {
      setPhase("draft")
      setFailure(result.note ?? "The bundle did not go out.")
      return
    }
    setPhase("sent")
    setTray(false)
    setTimeout(
      () => {
        feedback.settle(result)
        setPhase("draft")
      },
      window.matchMedia(REDUCED_MOTION).matches ? 0 : LEAVE_MS,
    )
  }

  useEffect(() => {
    if (!shown) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        if (tray) void send()
        else setTray(true)
      } else if (event.key === "Escape" && tray) {
        setTray(false)
        reviewButton.current?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  if (!shown) return receipt ? <Receipt result={receipt} /> : null
  const onBrief = route.page === "brief"
  return (
    <section className="fd" aria-label="Feedback draft" data-feedback-dock="" data-leaving={phase === "sent" ? "" : undefined}>
      <div className="fd-tray" data-open={tray ? "" : undefined} inert={!tray} data-feedback-tray="">
        <ul className="fd-list">
          {items.map((item) => (
            <TrayItem
              key={item.id}
              item={item}
              pin={pins.indexOf(item) + 1}
              onJump={
                onBrief
                  ? () => {
                      setTray(false)
                      scrollToAnchor(item.anchor.domSelector)
                    }
                  : null
              }
            />
          ))}
        </ul>
      </div>
      <div className="fd-bar">
        <p className="fd-counts" data-feedback-counts="">
          {choices.length > 0 && (
            <span>
              {decided} of {choices.length} decided
            </span>
          )}
          {pins.length > 0 && <span>{countOf(pins.length, "note")}</span>}
        </p>
        {failure && (
          <p className="fd-failure" role="alert">
            Not sent: {failure}
          </p>
        )}
        <button ref={reviewButton} type="button" className="lt-button" data-variant="ghost" aria-expanded={tray} onClick={() => setTray(!tray)} data-feedback-review="">
          Review
        </button>
        <button type="button" className="lt-button fd-send" data-variant="solid" onClick={() => void send()} disabled={phase !== "draft"} data-feedback-send={phase}>
          {/* Every label shares one cell, so the button keeps the width of its longest. */}
          <span data-on={phase === "draft" ? "" : undefined}>
            {verb} {items.length}
          </span>
          <span data-on={phase === "sending" ? "" : undefined}>{exports ? "Exporting..." : "Sending..."}</span>
          <span data-on={phase === "sent" ? "" : undefined}>{exports ? "Exported" : "Sent"}</span>
        </button>
      </div>
    </section>
  )
}
