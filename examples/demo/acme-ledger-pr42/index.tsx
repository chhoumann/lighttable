import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import journeys from "./data/journey-graph.json"
import core from "./data/review-core.json"
import { CommitWebhookSimulator } from "./playgrounds/CommitWebhookSimulator"
import { IdempotencyLab } from "./playgrounds/IdempotencyLab"
import { Pr42Overview } from "./playgrounds/Pr42Overview"

const data = fromDataPack({ core, architecture, implications, specimens, journeys, databaseSchema })

function Overview() {
  return <Pr42Overview meta={data.meta} subsystems={data.subsystems} implications={data.implications!} />
}

export const review = defineReview({
  ...data,
  pages: {
    overview: Overview,
  },
  subsystemPlaygrounds: {
    "reversals-core": <IdempotencyLab />,
    "http-webhooks": <CommitWebhookSimulator />,
  },
  kinds: {
    auth: { label: "Auth", tone: "info" },
    validate: { label: "Validate", tone: "info" },
    "db-read": { label: "Store read", tone: "unchanged" },
    "db-write": { label: "Store write", tone: "warn" },
    audit: { label: "Audit log", tone: "good" },
    "external-call": { label: "Signed webhook", tone: "warn" },
  },
  qaStates: [
    {
      id: "lab-commit-and-conflict",
      route: "subsystem/reversals-core",
      steps: [
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="conflict"]' },
        { scrollTo: "[data-pr42-idem-lab]" },
      ],
      expect: '[data-pr42-lab-outcome="409-IDEMPOTENCY_CONFLICT"]',
    },
    {
      id: "lab-replay-200",
      route: "subsystem/reversals-core",
      steps: [
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="replay"]' },
        { scrollTo: "[data-pr42-idem-lab]" },
      ],
      expect: '[data-pr42-lab-outcome="200-REPLAY"]',
    },
    {
      id: "sim-crash-pending",
      route: "subsystem/http-webhooks",
      steps: [
        { click: '[data-pr42-sim-btn="crash"]' },
        { click: '[data-stepper] .st-track li:last-child button' },
        { scrollTo: "[data-pr42-sim-mode]" },
      ],
      expect: '[data-pr42-sim-step="crash-1"]',
    },
    {
      id: "sim-duplicate-retry",
      route: "subsystem/http-webhooks",
      steps: [
        { click: '[data-pr42-sim-btn="dup-retry"]' },
        { click: '[data-stepper] .st-track li:last-child button' },
        { scrollTo: "[data-pr42-sim-mode]" },
      ],
      expect: '[data-pr42-sim-step="dup-retry-1"]',
    },
  ],
})
