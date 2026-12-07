import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import journeys from "./data/journey-graph.json"
import core from "./data/review-core.json"
import { CommitWebhookSimulator } from "./playgrounds/CommitWebhookSimulator"
import { IdempotencyLab } from "./playgrounds/IdempotencyLab"

export const review = defineReview({
  ...fromDataPack({ core, architecture, implications, specimens, journeys, databaseSchema }),
  extraRoutes: [
    { id: "idempotency-lab", label: "Idempotency lab", component: IdempotencyLab },
    { id: "webhook-simulator", label: "Webhook simulator", component: CommitWebhookSimulator },
  ],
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
      route: "idempotency-lab",
      steps: [
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="conflict"]' },
        { scrollTo: "[data-pr42-idem-lab]" },
      ],
      expect: '[data-pr42-lab-outcome="409-IDEMPOTENCY_CONFLICT"]',
    },
    {
      id: "lab-replay-200",
      route: "idempotency-lab",
      steps: [
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="replay"]' },
        { scrollTo: "[data-pr42-idem-lab]" },
      ],
      expect: '[data-pr42-lab-outcome="200-REPLAY"]',
    },
    {
      id: "sim-crash-pending",
      route: "webhook-simulator",
      steps: [
        { click: '[data-pr42-sim-btn="crash"]' },
        { click: '[data-stepper] .st-track li:last-child button' },
        { scrollTo: "[data-pr42-sim-mode]" },
      ],
      expect: '[data-pr42-sim-step="crash-1"]',
    },
    {
      id: "sim-duplicate-retry",
      route: "webhook-simulator",
      steps: [
        { click: '[data-pr42-sim-btn="dup-retry"]' },
        { click: '[data-stepper] .st-track li:last-child button' },
        { scrollTo: "[data-pr42-sim-mode]" },
      ],
      expect: '[data-pr42-sim-step="dup-retry-1"]',
    },
  ],
})
