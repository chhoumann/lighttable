import { Cite, defineReview, fromDataPack, Prose, useReview } from "lighttable"
import { useState } from "react"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import core from "./data/review-core.json"

/*
  The minimal fixture: a backend-only PR with no architecture map, no
  journeys and no database, so those pages and tabs must drop out. Its
  playground keeps its own state, cites code and links to the decision log
  through useReview, which works only when it shares one React and one
  lighttable module with the shell, and links right only when href knows
  whether it runs in the hub or a standalone build. Its fields and its
  Reset button carry no CSS of their own, so qa checks the look they get
  from lighttable/styles.css alone.
*/
const DELAYS = [0, 1, 2, 4, 8]

function BackoffPlayground() {
  const { href } = useReview()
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
      <p>
        Why five attempts:{" "}
        <a href={href({ page: "decisions", id: "d-backoff" })} data-backoff-decision="">
          the backoff decision
        </a>
        .
      </p>
    </Prose>
  )
}

export const review = defineReview({
  ...fromDataPack({ core, implications, specimens }),
  subsystemPlaygrounds: { "invoice-mailer": <BackoffPlayground /> },
  qaStates: [
    { id: "backoff-exhausted", route: "subsystem/invoice-mailer", steps: [{ click: "[data-backoff-exhaust]" }], expect: '[data-backoff-result="dead-letter"]' },
    // Only the decisions page holds the decision list directly; the subsystem page nests it in a section.
    { id: "decision-link", route: "subsystem/invoice-mailer", steps: [{ click: "[data-backoff-decision]" }], expect: '.lt-page > [data-decision-list] [data-decision="d-backoff"]' },
  ],
})
