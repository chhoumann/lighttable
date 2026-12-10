import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import journeys from "./data/journey-graph.json"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"
import walkthrough from "./data/walkthrough.json"
import { CommitWebhookSimulator } from "./visuals/CommitWebhookSimulator"
import { IdempotencyLab } from "./visuals/IdempotencyLab"

export const review = defineReview({
  ...fromDataPack({ core, receipts, implications, specimens, journeys, databaseSchema, walkthrough }),
  visuals: [
    { id: "idempotency-lab", component: IdempotencyLab },
    { id: "webhook-simulator", component: CommitWebhookSimulator },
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
      route: "",
      steps: [
        { scrollTo: "[data-pr42-idem-lab]" },
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="conflict"]' },
      ],
      expect: '[data-pr42-lab-outcome="409-IDEMPOTENCY_CONFLICT"]',
    },
    {
      id: "lab-replay-200",
      route: "",
      steps: [
        { scrollTo: "[data-pr42-idem-lab]" },
        { click: '[data-pr42-preset="commit"]' },
        { click: '[data-pr42-preset="replay"]' },
      ],
      expect: '[data-pr42-lab-outcome="200-REPLAY"]',
    },
    {
      id: "sim-crash-pending",
      route: "",
      steps: [
        { scrollTo: "[data-pr42-sim-mode]" },
        { click: '[data-pr42-sim-btn="crash"]' },
        { click: '[data-pr42-sim-mode] [data-stepper] .st-track li:last-child button' },
      ],
      expect: '[data-pr42-sim-step="crash-1"]',
    },
    {
      id: "sim-duplicate-retry",
      route: "",
      steps: [
        { scrollTo: "[data-pr42-sim-mode]" },
        { click: '[data-pr42-sim-btn="dup-retry"]' },
        { click: '[data-pr42-sim-mode] [data-stepper] .st-track li:last-child button' },
      ],
      expect: '[data-pr42-sim-step="dup-retry-1"]',
    },
  ],
})
