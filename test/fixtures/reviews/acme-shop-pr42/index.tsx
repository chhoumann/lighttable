import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import { Calculator } from "lucide-react"
import architecture from "./data/architecture-diff.json"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import journeys from "./data/journey-graph.json"
import core from "./data/review-core.json"
import { RefundRace } from "./playgrounds/RefundRace"
import { RefundWalkthrough } from "./playgrounds/RefundWalkthrough"

/*
  The full fixture: a fictional PR that adds refunds to a shop. It has every
  change map, a database schema with migrations, a journey over screens drawn
  by test/fixtures/make-screens.ts, two extra pages and the QA states that
  capture them.
*/
const data = fromDataPack({ core, architecture, implications, specimens, journeys, databaseSchema })
const schema = data.databaseSchema!
const serviceHunk = data.hunks!.find((hunk) => hunk.id === "refund-service")!

function RefundWalkthroughPage() {
  return <RefundWalkthrough hunk={serviceHunk} schema={schema} />
}

export const review = defineReview({
  ...data,
  extraRoutes: [
    { id: "refund-race", label: "Refund race", component: RefundRace },
    { id: "refund-walkthrough", label: "Refund walkthrough", icon: Calculator, component: RefundWalkthroughPage, keywords: ["lock", "sequence"] },
  ],
  kinds: {
    "db-lock": { label: "Row lock", tone: "warn" },
    "external-call": { label: "Provider call", tone: "info" },
    endpoint: { label: "Endpoint", tone: "warn" },
  },
  qaStates: [
    {
      id: "race-locked-outcome",
      route: "refund-race",
      steps: [{ scrollTo: "[data-race-outcome]" }, { click: '[data-stepper] .st-controls button[data-variant="solid"]' }, { click: '[data-stepper] .st-track li:last-child button' }],
      expect: '[data-race-outcome="safe"] .st-track button[aria-current="step"]',
    },
    {
      id: "race-unlocked",
      route: "refund-race",
      steps: [{ click: '[data-race-mode="unlocked"]' }, { click: '[data-stepper] .st-track li:nth-child(2) button' }],
      expect: '[data-race-outcome="double"]',
    },
    {
      // Pointing at a takeaway lights its field in the http view, as it does in the compare and json views.
      id: "specimen-takeaway",
      route: "finding/one-refund-wins",
      steps: [{ click: '[data-see="specimen:refund-request"]' }, { click: '[data-evidence-drawer] [data-specimen="refund-request"] .ds-takeaways li' }],
      expect: '[data-evidence-drawer] [data-specimen="refund-request"] .ds-http .ds-json-line[data-highlight]',
    },
    {
      id: "reviewed-toggle",
      route: "",
      steps: [{ click: '[data-reviewed-toggle="backfill-locks"]' }],
      expect: '[data-reviewed-toggle="backfill-locks"][aria-pressed="true"]',
    },
    {
      id: "structural-filter-chips",
      route: "architecture/file-tree",
      steps: [{ click: '[data-struct-filter="behavioral"]' }, { scrollTo: "[data-structural-panel]" }],
      expect: '[data-struct-filter="behavioral"][aria-pressed="true"]',
    },
    {
      id: "feedback-note-drawer",
      route: "finding/backfill-locks",
      steps: [
        { click: '[data-note-pin="finding:backfill-locks"]' },
        { click: '[data-note-starter="verify"]' },
        { click: "[data-note-save]" },
        { click: "[data-feedback-button]" },
      ],
      expect: "[data-feedback-drawer] [data-feedback-copy]",
    },
  ],
})
