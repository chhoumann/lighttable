import { ConceptPrimer, DatabaseSchemaDiff, defineReview, fromDataPack, SubsystemExplainer } from "lighttable"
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
  by test/fixtures/make-screens.ts, explainers from JSON and from TSX, an
  extra page, a playground and the QA states that capture it.
*/
const data = fromDataPack({ core, architecture, implications, specimens, journeys, databaseSchema })
const schema = data.databaseSchema!
const serviceHunk = data.hunks!.find((hunk) => hunk.id === "refund-service")!

function RefundWalkthroughPage() {
  return <RefundWalkthrough hunk={serviceHunk} schema={schema} />
}

export const review = defineReview({
  ...data,
  subsystemExplainers: {
    "payments-client": (
      <SubsystemExplainer
        shift={{ before: "gateway.ts could only charge a card.", after: "client.ts charges and refunds, and sends an idempotency key with each refund." }}
        doesNotTouch={{ summary: "The charge request is byte for byte the same.", paths: ["packages/payments/src/charge.ts"] }}
        sections={[
          {
            id: "rename",
            title: "A rename with one new method",
            symbol: "PaymentsClient",
            body: "The class keeps its name; only its file moves, and index.ts re-exports it so old imports keep working.",
            refs: [{ label: "The diff", hunkId: "payments-client-diff" }],
          },
        ]}
      />
    ),
  },
  subsystemIntros: {
    "refund-ui": (
      <ConceptPrimer
        eyebrow="Background"
        title="Why the dialog keeps a request id"
        intro="A network retry can send the same refund twice. A request id lets the provider recognise the second copy and answer it without moving money again."
        goldenRule={{ text: "One attempt, one id: a new id only after a success." }}
      />
    ),
  },
  subsystemPlaygrounds: {
    "refunds-api": <RefundRace />,
    "orders-schema": <DatabaseSchemaDiff schema={schema} maxHeight={560} />,
  },
  extraRoutes: [{ id: "refund-walkthrough", label: "Refund walkthrough", icon: Calculator, component: RefundWalkthroughPage, keywords: ["lock", "sequence"] }],
  kinds: {
    "db-lock": { label: "Row lock", tone: "warn" },
    "external-call": { label: "Provider call", tone: "info" },
    endpoint: { label: "Endpoint", tone: "warn" },
  },
  qaStates: [
    {
      id: "race-locked-outcome",
      route: "subsystem/refunds-api",
      steps: [{ scrollTo: "[data-race-outcome]" }, { click: '[data-stepper] .st-controls button[data-variant="solid"]' }, { click: '[data-stepper] .st-track li:last-child button' }],
      expect: '[data-race-outcome="safe"] .st-track button[aria-current="step"]',
    },
    {
      id: "race-unlocked",
      route: "subsystem/refunds-api",
      steps: [{ click: '[data-race-mode="unlocked"]' }, { click: '[data-stepper] .st-track li:nth-child(2) button' }],
      expect: '[data-race-outcome="double"]',
    },
    {
      // Pointing at a takeaway lights its field in the http view, as it does in the compare and json views.
      id: "specimen-takeaway",
      route: "subsystem/refunds-api",
      steps: [{ click: '[data-specimen="refund-request"] .ds-takeaways li' }],
      expect: '[data-specimen="refund-request"] .ds-http .ds-json-line[data-highlight]',
    },
    {
      id: "reviewed-toggle",
      route: "subsystem/refunds-api",
      steps: [{ click: '[data-reviewed-toggle="refunds-api"]' }],
      expect: '[data-reviewed-toggle="refunds-api"][aria-pressed="true"]',
    },
    {
      id: "structural-filter-chips",
      route: "architecture/file-tree",
      steps: [{ click: '[data-struct-filter="behavioral"]' }, { scrollTo: "[data-structural-panel]" }],
      expect: '[data-struct-filter="behavioral"][aria-pressed="true"]',
    },
    {
      id: "feedback-note-drawer",
      route: "subsystem/refunds-api",
      steps: [
        { click: '[data-specimen="refund-request"] [data-note-pin="specimen:refund-request"]' },
        { click: '[data-note-starter="verify"]' },
        { click: "[data-note-save]" },
        { click: "[data-feedback-button]" },
      ],
      expect: "[data-feedback-drawer] [data-feedback-copy]",
    },
  ],
})
