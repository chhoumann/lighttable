import { Cite, definePacket, Prose } from "@chhoumann/lighttable"
import { useState } from "react"

/*
  The minimal fixture: a backend-only PR with no architecture map, no
  journeys and no database, so those pages and tabs must drop out. Its
  inline visual keeps its own state and cites code and the decision it
  supports, which works only when it shares one React and one lighttable
  module with the shell. Its fields and its Reset button carry no CSS of
  their own, so qa checks the look they get from
  @chhoumann/lighttable/styles.css alone.
*/
const DELAYS = [0, 1, 2, 4, 8]

// The card exists even before the click. Check that the citation actually scrolled it into view.
// The scroll that brought the citation itself on screen can still end after the click, so the first scrollend may not be the citation's.
function markArrival() {
  const check = () => {
    const card = document.querySelector('[data-decision="bounded-retries"]')
    if (!card) return
    const { top, bottom } = card.getBoundingClientRect()
    if (top < 0 || bottom > innerHeight) return
    card.setAttribute("data-arrived", "")
    document.removeEventListener("scrollend", check)
  }
  document.addEventListener("scrollend", check)
}

function BackoffPlayground() {
  const [failures, setFailures] = useState(2)
  const [invoice, setInvoice] = useState("")
  const [provider, setProvider] = useState("Postmark")
  const sent = failures < DELAYS.length
  const waited = DELAYS.slice(0, Math.min(failures, DELAYS.length) + (sent ? 1 : 0)).reduce((sum, minutes) => sum + minutes, 0)
  const reset = () => {
    setFailures(2)
    setInvoice("")
    setProvider("Postmark")
  }
  return (
    <Prose>
      <p>
        <label htmlFor="acme-invoice">Invoice </label>
        <input id="acme-invoice" type="text" placeholder="inv_2041" value={invoice} onChange={(event) => setInvoice(event.target.value)} />{" "}
        <label htmlFor="acme-provider">sent through </label>
        <select id="acme-provider" value={provider} onChange={(event) => setProvider(event.target.value)}>
          <option>Postmark</option>
          <option>SES</option>
        </select>
      </p>
      <p>
        <label htmlFor="acme-failures">Failed attempts before the provider recovers: </label>
        <input id="acme-failures" type="number" min={0} max={6} value={failures} onChange={(event) => setFailures(Number(event.target.value))} data-backoff-input="" />
      </p>
      <p data-backoff-result={sent ? "sent" : "dead-letter"}>
        {sent
          ? `${provider} took ${invoice || "inv_2041"} on attempt ${failures + 1}, after ${waited} minutes of waiting.`
          : `${invoice || "inv_2041"} dead-lettered after ${DELAYS.length} attempts.`}{" "}
        The loop is in{" "}
        <Cite hunk="retry-loop" line={13}>
          sendWithRetry
        </Cite>
        .
      </p>
      <p>
        <button type="button" className="lt-button" onClick={() => setFailures(DELAYS.length)} data-backoff-exhaust="">
          Fail every attempt
        </button>{" "}
        <button type="button" onClick={reset}>
          Reset
        </button>
      </p>
      <p data-backoff-decision="" onClick={markArrival}>
        <Cite to="decision:bounded-retries">Why it stops at five</Cite>
      </p>
    </Prose>
  )
}

export const packet = definePacket({
  visuals: [{ id: "backoff", component: BackoffPlayground }],
  qaStates: [
    { id: "backoff-exhausted", route: "", steps: [{ scrollTo: '[data-visual="backoff"]' }, { click: "[data-backoff-exhaust]" }], expect: '[data-backoff-result="dead-letter"]' },
    { id: "decision-link", route: "", steps: [{ scrollTo: '[data-visual="backoff"]' }, { click: "[data-backoff-decision] [data-ref]" }], expect: '[data-decision="bounded-retries"][data-arrived]' },
  ],
})
